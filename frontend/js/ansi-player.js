// Dual-mode ANSI Animation Engine (Classic DOS CP437 + Modern UTF-8 ANSI)

import { CP437_TO_UNICODE, VGA_PALETTE, rgbToHex, xterm256ToHex } from "./cp437.js";
import { parseSauceFromBytes } from "./sauce-client.js";

const DEFAULT_FG_INDEX = 7;
const DEFAULT_BG_INDEX = 0;

function makeCell(ch = " ", fg = VGA_PALETTE[DEFAULT_FG_INDEX], bg = VGA_PALETTE[DEFAULT_BG_INDEX], attrs = 0) {
  return { ch, fg, bg, attrs }; // attrs bitmask: 1=bold, 2=dim, 4=italic, 8=underline, 16=blink, 32=reverse
}

export class AnsiTerminalEmulator {
  constructor({ cols = 80, rows = 25, iceColor = false } = {}) {
    this.cols = cols;
    this.rows = rows;
    this.iceColor = iceColor;
    this.reset();
  }

  reset() {
    this.grid = [];
    for (let r = 0; r < this.rows; r += 1) {
      this.grid.push(this._blankRow());
    }
    this.row = 0;
    this.col = 0;
    this.savedRow = 0;
    this.savedCol = 0;
    this.cursorVisible = true;
    this.pendingWrap = false;
    this._resetSgr();
  }

  _resetSgr() {
    this.fgIndex = DEFAULT_FG_INDEX;
    this.bgIndex = DEFAULT_BG_INDEX;
    this.fgCustom = null;
    this.bgCustom = null;
    this.bold = false;
    this.dim = false;
    this.italic = false;
    this.underline = false;
    this.blink = false;
    this.reverse = false;
  }

  _blankRow() {
    const row = new Array(this.cols);
    for (let c = 0; c < this.cols; c += 1) {
      row[c] = makeCell();
    }
    return row;
  }

  _resolvedColors() {
    let fg = this.fgCustom;
    if (!fg) {
      const idx = this.bold && this.fgIndex < 8 ? this.fgIndex + 8 : this.fgIndex;
      fg = VGA_PALETTE[idx] ?? VGA_PALETTE[DEFAULT_FG_INDEX];
    }

    let bg = this.bgCustom;
    if (!bg) {
      const idx = this.iceColor && this.blink && this.bgIndex < 8 ? this.bgIndex + 8 : this.bgIndex;
      bg = VGA_PALETTE[idx] ?? VGA_PALETTE[DEFAULT_BG_INDEX];
    }

    if (this.reverse) {
      return { fg: bg, bg: fg };
    }
    return { fg, bg };
  }

  _currentAttrsMask() {
    return (
      (this.bold ? 1 : 0) |
      (this.dim ? 2 : 0) |
      (this.italic ? 4 : 0) |
      (this.underline ? 8 : 0) |
      (!this.iceColor && this.blink ? 16 : 0) |
      (this.reverse ? 32 : 0)
    );
  }

  _scrollUp(lines = 1) {
    for (let i = 0; i < lines; i += 1) {
      this.grid.shift();
      this.grid.push(this._blankRow());
    }
  }

  _scrollDown(lines = 1) {
    for (let i = 0; i < lines; i += 1) {
      this.grid.pop();
      this.grid.unshift(this._blankRow());
    }
  }

  _newLine() {
    this.pendingWrap = false;
    if (this.row + 1 >= this.rows) {
      this._scrollUp(1);
    } else {
      this.row += 1;
    }
  }

  putChar(ch) {
    if (this.pendingWrap) {
      this.col = 0;
      this._newLine();
    }
    const { fg, bg } = this._resolvedColors();
    const attrs = this._currentAttrsMask();
    this.grid[this.row][this.col] = makeCell(ch, fg, bg, attrs);
    if (this.col + 1 >= this.cols) {
      this.pendingWrap = true;
    } else {
      this.col += 1;
    }
  }

  applyToken(tok) {
    if (tok.type === "char") {
      this.putChar(tok.ch);
      return;
    }

    if (tok.type === "ctrl") {
      switch (tok.code) {
        case "\r":
          this.col = 0;
          this.pendingWrap = false;
          break;
        case "\n":
          this._newLine();
          // Classic BBS ANSI often uses LF alone or CRLF; treat bare LF as CRLF only if col == 0? No, standard CRLF sends \r\n,
          // wait: many Unix UTF-8 ANSI files use bare \n! Reset col to 0 if needed? Let's keep Unix-friendly behavior:
          // Actually in DOS ANSI, \n moves down and \r returns to col 0; in UTF-8 files bare \n expects col=0.
          if (tok.unixNewline) {
            this.col = 0;
          }
          break;
        case "\b":
          this.pendingWrap = false;
          if (this.col > 0) this.col -= 1;
          break;
        case "\t": {
          const nextTab = Math.min(this.cols - 1, (Math.floor(this.col / 8) + 1) * 8);
          while (this.col < nextTab) {
            this.putChar(" ");
          }
          break;
        }
        case "\f":
          this._clearScreen(2);
          this.row = 0;
          this.col = 0;
          this.pendingWrap = false;
          break;
        default:
          break;
      }
      return;
    }

    if (tok.type === "esc") {
      if (tok.code === "7") {
        this.savedRow = this.row;
        this.savedCol = this.col;
      } else if (tok.code === "8") {
        this.row = Math.min(this.rows - 1, this.savedRow);
        this.col = Math.min(this.cols - 1, this.savedCol);
        this.pendingWrap = false;
      }
      return;
    }

    if (tok.type === "csi") {
      this._handleCsi(tok);
    }
  }

  _clearScreen(mode) {
    const { bg } = this._resolvedColors();
    const blank = () => makeCell(" ", VGA_PALETTE[DEFAULT_FG_INDEX], bg, 0);

    if (mode === 2 || mode === 3) {
      for (let r = 0; r < this.rows; r += 1) {
        for (let c = 0; c < this.cols; c += 1) {
          this.grid[r][c] = blank();
        }
      }
      if (mode === 2) {
        this.row = 0;
        this.col = 0;
        this.pendingWrap = false;
      }
      return;
    }

    if (mode === 0) {
      for (let c = this.col; c < this.cols; c += 1) {
        this.grid[this.row][c] = blank();
      }
      for (let r = this.row + 1; r < this.rows; r += 1) {
        for (let c = 0; c < this.cols; c += 1) {
          this.grid[r][c] = blank();
        }
      }
    } else if (mode === 1) {
      for (let r = 0; r < this.row; r += 1) {
        for (let c = 0; c < this.cols; c += 1) {
          this.grid[r][c] = blank();
        }
      }
      for (let c = 0; c <= this.col; c += 1) {
        this.grid[this.row][c] = blank();
      }
    }
  }

  _clearLine(mode) {
    const { bg } = this._resolvedColors();
    const blank = () => makeCell(" ", VGA_PALETTE[DEFAULT_FG_INDEX], bg, 0);
    if (mode === 2) {
      for (let c = 0; c < this.cols; c += 1) this.grid[this.row][c] = blank();
    } else if (mode === 1) {
      for (let c = 0; c <= this.col; c += 1) this.grid[this.row][c] = blank();
    } else {
      for (let c = this.col; c < this.cols; c += 1) this.grid[this.row][c] = blank();
    }
  }

  _handleCsi({ params, privatePrefix, final }) {
    const p0 = (def = 1) => (params.length > 0 && params[0] > 0 ? params[0] : def);
    const pZero = (idx = 0, def = 0) => (params.length > idx && params[idx] !== null ? params[idx] : def);

    if (privatePrefix === "?") {
      if (final === "h" && params.includes(25)) this.cursorVisible = true;
      if (final === "l" && params.includes(25)) this.cursorVisible = false;
      return;
    }

    switch (final) {
      case "A":
        this.pendingWrap = false;
        this.row = Math.max(0, this.row - p0(1));
        break;
      case "B":
        this.pendingWrap = false;
        this.row = Math.min(this.rows - 1, this.row + p0(1));
        break;
      case "C":
        this.pendingWrap = false;
        this.col = Math.min(this.cols - 1, this.col + p0(1));
        break;
      case "D":
        this.pendingWrap = false;
        this.col = Math.max(0, this.col - p0(1));
        break;
      case "E":
        this.pendingWrap = false;
        this.row = Math.min(this.rows - 1, this.row + p0(1));
        this.col = 0;
        break;
      case "F":
        this.pendingWrap = false;
        this.row = Math.max(0, this.row - p0(1));
        this.col = 0;
        break;
      case "G":
        this.pendingWrap = false;
        this.col = Math.max(0, Math.min(this.cols - 1, p0(1) - 1));
        break;
      case "H":
      case "f": {
        this.pendingWrap = false;
        const targetRow = (params.length > 0 && params[0] > 0 ? params[0] : 1) - 1;
        const targetCol = (params.length > 1 && params[1] > 0 ? params[1] : 1) - 1;
        this.row = Math.max(0, Math.min(this.rows - 1, targetRow));
        this.col = Math.max(0, Math.min(this.cols - 1, targetCol));
        break;
      }
      case "J":
        this._clearScreen(pZero(0, 0));
        break;
      case "K":
        this._clearLine(pZero(0, 0));
        break;
      case "S":
        this._scrollUp(p0(1));
        break;
      case "T":
        this._scrollDown(p0(1));
        break;
      case "s":
        this.savedRow = this.row;
        this.savedCol = this.col;
        break;
      case "u":
        this.row = Math.min(this.rows - 1, this.savedRow);
        this.col = Math.min(this.cols - 1, this.savedCol);
        this.pendingWrap = false;
        break;
      case "m":
        this._handleSgr(params);
        break;
      default:
        break;
    }
  }

  _handleSgr(params) {
    const list = params.length === 0 ? [0] : params;
    for (let i = 0; i < list.length; i += 1) {
      const code = list[i] ?? 0;
      if (code === 0) {
        this._resetSgr();
      } else if (code === 1) {
        this.bold = true;
      } else if (code === 2) {
        this.dim = true;
      } else if (code === 3) {
        this.italic = true;
      } else if (code === 4) {
        this.underline = true;
      } else if (code === 5 || code === 6) {
        this.blink = true;
      } else if (code === 7) {
        this.reverse = true;
      } else if (code === 22) {
        this.bold = false;
        this.dim = false;
      } else if (code === 23) {
        this.italic = false;
      } else if (code === 24) {
        this.underline = false;
      } else if (code === 25) {
        this.blink = false;
      } else if (code === 27) {
        this.reverse = false;
      } else if (code >= 30 && code <= 37) {
        this.fgIndex = code - 30;
        this.fgCustom = null;
      } else if (code === 39) {
        this.fgIndex = DEFAULT_FG_INDEX;
        this.fgCustom = null;
      } else if (code >= 40 && code <= 47) {
        this.bgIndex = code - 40;
        this.bgCustom = null;
      } else if (code === 49) {
        this.bgIndex = DEFAULT_BG_INDEX;
        this.bgCustom = null;
      } else if (code >= 90 && code <= 97) {
        this.fgIndex = code - 90 + 8;
        this.fgCustom = null;
      } else if (code >= 100 && code <= 107) {
        this.bgIndex = code - 100 + 8;
        this.bgCustom = null;
      } else if (code === 38 || code === 48) {
        const isFg = code === 38;
        const mode = list[i + 1];
        if (mode === 5 && i + 2 < list.length) {
          const hex = xterm256ToHex(list[i + 2]);
          if (isFg) this.fgCustom = hex;
          else this.bgCustom = hex;
          i += 2;
        } else if (mode === 2 && i + 4 < list.length) {
          const hex = rgbToHex(list[i + 2], list[i + 3], list[i + 4]);
          if (isFg) this.fgCustom = hex;
          else this.bgCustom = hex;
          i += 4;
        }
      }
    }
  }

  getPlainText() {
    return this.grid
      .map((row) => row.map((cell) => cell.ch).join("").replace(/\s+$/, ""))
      .join("\n")
      .replace(/\n+$/, "");
  }
}

export function tokenizeAnsi(bytes, encoding = "cp437") {
  const tokens = [];
  let hasCR = false;
  for (let k = 0; k < bytes.length; k += 1) {
    if (bytes[k] === 0x0d) {
      hasCR = true;
      break;
    }
  }
  const unixNewline = encoding === "utf-8" || !hasCR;

  let units;
  if (encoding === "utf-8") {
    const decoder = new TextDecoder("utf-8", { fatal: false });
    units = Array.from(decoder.decode(bytes));
  } else {
    units = bytes;
  }

  const len = units.length;
  let i = 0;

  const isEsc = (idx) =>
    encoding === "utf-8" ? units[idx] === "\x1b" : units[idx] === 0x1b;

  const unitChar = (idx) =>
    encoding === "utf-8" ? units[idx] : String.fromCharCode(units[idx]);

  while (i < len) {
    if (isEsc(i)) {
      if (i + 1 < len && unitChar(i + 1) === "[") {
        // Parse CSI sequence: ESC [ [private] params final
        let j = i + 2;
        let privatePrefix = "";
        if (j < len && (unitChar(j) === "?" || unitChar(j) === ">" || unitChar(j) === "=")) {
          privatePrefix = unitChar(j);
          j += 1;
        }
        let paramBuf = "";
        while (j < len) {
          const ch = unitChar(j);
          const code = ch.charCodeAt(0);
          if (code >= 0x40 && code <= 0x7e) {
            const params = paramBuf.length
              ? paramBuf.split(/[;:]/).map((s) => (s === "" ? 0 : parseInt(s, 10) || 0))
              : [];
            tokens.push({ type: "csi", params, privatePrefix, final: ch });
            j += 1;
            break;
          }
          paramBuf += ch;
          j += 1;
        }
        i = j;
        continue;
      }

      if (i + 1 < len) {
        const next = unitChar(i + 1);
        if (next === "7" || next === "8") {
          tokens.push({ type: "esc", code: next });
          i += 2;
          continue;
        }
      }
      i += 1;
      continue;
    }

    if (encoding === "cp437") {
      const b = units[i];
      if (b === 0x1a) break; // EOF / SAUCE boundary
      if (b === 0x0d) {
        tokens.push({ type: "ctrl", code: "\r", unixNewline: false });
      } else if (b === 0x0a) {
        tokens.push({ type: "ctrl", code: "\n", unixNewline });
      } else if (b === 0x08) {
        tokens.push({ type: "ctrl", code: "\b" });
      } else if (b === 0x09) {
        tokens.push({ type: "ctrl", code: "\t" });
      } else if (b === 0x0c) {
        tokens.push({ type: "ctrl", code: "\f" });
      } else if (b !== 0x07 && b !== 0x00) {
        tokens.push({ type: "char", ch: CP437_TO_UNICODE[b] ?? " " });
      }
      i += 1;
    } else {
      const ch = units[i];
      if (ch === "\r" || ch === "\b" || ch === "\t" || ch === "\f") {
        tokens.push({ type: "ctrl", code: ch, unixNewline });
      } else if (ch === "\n") {
        tokens.push({ type: "ctrl", code: "\n", unixNewline: true });
      } else if (ch !== "\x07" && ch !== "\x00") {
        tokens.push({ type: "char", ch });
      }
      i += 1;
    }
  }

  return tokens;
}

export function splitTokenFrames(tokens, encoding = "cp437") {
  // Check for explicit ---FRAME--- markers first
  const textReconstructed = tokens
    .map((t) => (t.type === "char" ? t.ch : t.type === "ctrl" && t.code === "\n" ? "\n" : ""))
    .join("");

  if (/---FRAME(?:\s+\d+)?---/.test(textReconstructed)) {
    const frames = [[]];
    let lineBuf = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      lineBuf.push(tok);
      if (tok.type === "ctrl" && tok.code === "\n") {
        const lineText = lineBuf
          .filter((t) => t.type === "char")
          .map((t) => t.ch)
          .join("")
          .trim();
        if (/^---FRAME(?:\s+\d+)?---$/.test(lineText)) {
          if (frames[frames.length - 1].length > 0) {
            frames.push([]);
          }
        } else {
          frames[frames.length - 1].push(...lineBuf);
        }
        lineBuf = [];
      }
    }
    if (lineBuf.length > 0) {
      const lineText = lineBuf
        .filter((t) => t.type === "char")
        .map((t) => t.ch)
        .join("")
        .trim();
      if (!/^---FRAME(?:\s+\d+)?---$/.test(lineText)) {
        frames[frames.length - 1].push(...lineBuf);
      }
    }
    return frames.filter((f) => f.length > 0);
  }

  const isHomeToken = (tok) =>
    tok &&
    tok.type === "csi" &&
    (tok.final === "H" || tok.final === "f") &&
    (tok.params.length === 0 || (tok.params[0] <= 1 && (tok.params[1] ?? 1) <= 1));

  const isClearToken = (tok) =>
    tok &&
    tok.type === "csi" &&
    tok.final === "J" &&
    (tok.params.length === 0 || tok.params[0] === 0 || tok.params[0] === 2 || tok.params[0] === 3);

  // Split on CSI 2J+H or CSI H+J (e.g. \x1b[2J\x1b[H or \x1b[H\x1b[J)
  const clearFrames = [];
  let current = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const next = tokens[i + 1];
    const clearThenHome =
      tok.type === "csi" &&
      tok.final === "J" &&
      (tok.params[0] === 2 || tok.params[0] === 3) &&
      isHomeToken(next);
    const homeThenClear = isHomeToken(tok) && isClearToken(next);

    if ((clearThenHome || homeThenClear) && current.length > 0) {
      clearFrames.push(current);
      current = [tok, next];
      i += 1;
      continue;
    }
    current.push(tok);
  }
  if (current.length > 0) {
    clearFrames.push(current);
  }
  if (clearFrames.length >= 2) {
    return clearFrames;
  }

  // Fallback: split on repeated top-left Home (\x1b[H or \x1b[1;1H) when used as frame boundaries
  const homeFrames = [];
  let chunk = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (isHomeToken(tok) && chunk.length > 0) {
      homeFrames.push(chunk);
      chunk = [tok];
      continue;
    }
    chunk.push(tok);
  }
  if (chunk.length > 0) {
    homeFrames.push(chunk);
  }
  if (homeFrames.length >= 3) {
    const substantial = homeFrames.filter((f) => f.length >= 40).length;
    if (substantial >= 2) {
      return homeFrames;
    }
  }

  return clearFrames.length > 0 ? clearFrames : [tokens];
}

export class AnsiAnimationPlayer {
  constructor(canvas, { onProgress, onStateChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onProgress = onProgress || (() => {});
    this.onStateChange = onStateChange || (() => {});

    this.cols = 80;
    this.rows = 25;
    this.encoding = "cp437";
    this.playbackMode = "stream";
    this.baudRate = 14400;
    this.fps = 12;
    this.iceColor = false;
    this.scanlines = true;
    this.loop = false;

    this.tokens = [];
    this.frames = [];
    this.cursorIndex = 0;
    this.playing = false;
    this.rafId = null;
    this.lastTickTime = 0;
    this.accumulator = 0;
    this.blinkPhase = true;
    this.lastBlinkTime = 0;

    this.emulator = new AnsiTerminalEmulator({
      cols: this.cols,
      rows: this.rows,
      iceColor: this.iceColor,
    });
  }

  load(bytes, options = {}) {
    this.pause();
    const { sauce, payload } = parseSauceFromBytes(bytes);

    this.encoding = options.encoding || (sauce ? "cp437" : "utf-8");
    this.cols = options.columns || (sauce ? sauce.columns : 80) || 80;
    this.rows = options.lines || (sauce ? sauce.lines : 25) || 25;
    if (this.rows < 25) this.rows = 25;
    if (this.rows > 60) this.rows = 60;

    this.iceColor =
      options.iceColor !== undefined
        ? Boolean(options.iceColor)
        : sauce
        ? sauce.ice_color
        : false;
    this.tokens = tokenizeAnsi(payload, this.encoding);
    this.frames = splitTokenFrames(this.tokens, this.encoding);

    this.playbackMode =
      options.playbackMode || (this.frames.length >= 2 ? "frames" : "stream");
    this.baudRate = Number(options.baudRate) || (this.encoding === "cp437" ? 14400 : 38400);
    this.fps = Number(options.fps) || 12;

    if (this.playbackMode === "frames" && this.frames.length <= 1) {
      // Fallback to stream if there's only 1 frame
      this.playbackMode = "stream";
    }

    this.emulator = new AnsiTerminalEmulator({
      cols: this.cols,
      rows: this.rows,
      iceColor: this.iceColor,
    });

    this.restart(false);
    return {
      sauce,
      tokenCount: this.tokens.length,
      frameCount: this.frames.length,
      encoding: this.encoding,
      playbackMode: this.playbackMode,
      cols: this.cols,
      rows: this.rows,
      iceColor: this.iceColor,
    };
  }

  setBaudRate(baudRate) {
    this.baudRate = Number(baudRate) || 14400;
  }

  setFps(fps) {
    this.fps = Math.max(1, Math.min(60, Number(fps) || 12));
  }

  setPlaybackMode(mode) {
    const nextMode = mode === "frames" && this.frames.length > 1 ? "frames" : "stream";
    if (nextMode !== this.playbackMode) {
      const wasPlaying = this.playing;
      this.playbackMode = nextMode;
      this.restart(wasPlaying);
    }
    return this.playbackMode;
  }

  setIceColor(enabled) {
    this.iceColor = Boolean(enabled);
    const pos = this.cursorIndex;
    this.seekToUnit(pos);
  }

  setScanlines(enabled) {
    this.scanlines = Boolean(enabled);
    this.render();
  }

  setLoop(enabled) {
    this.loop = Boolean(enabled);
  }

  setColumns(cols) {
    const newCols = Number(cols) || 80;
    if (newCols !== this.cols) {
      this.cols = newCols;
      const pos = this.cursorIndex;
      this.seekToUnit(pos);
    }
  }

  totalUnits() {
    return this.playbackMode === "frames" ? this.frames.length : this.tokens.length;
  }

  play() {
    if (this.totalUnits() === 0) return;
    if (this.cursorIndex >= this.totalUnits()) {
      this.restart(false);
    }
    this.playing = true;
    this.lastTickTime = performance.now();
    this.accumulator = 0;
    this.onStateChange(true);
    this._scheduleLoop();
  }

  pause() {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.onStateChange(false);
  }

  togglePlay() {
    if (this.playing) this.pause();
    else this.play();
  }

  restart(autoPlay = true) {
    this.pause();
    this.cursorIndex = 0;
    this.emulator = new AnsiTerminalEmulator({
      cols: this.cols,
      rows: this.rows,
      iceColor: this.iceColor,
    });
    if (this.playbackMode === "frames" && this.frames.length > 0) {
      this._applyFrame(0);
      this.cursorIndex = 1;
    }
    this.render();
    this._emitProgress();
    if (autoPlay) this.play();
  }

  seekToFraction(fraction) {
    const clamped = Math.max(0, Math.min(1, fraction));
    const target = Math.round(clamped * this.totalUnits());
    this.seekToUnit(target);
  }

  seekToUnit(targetUnit) {
    const total = this.totalUnits();
    const clamped = Math.max(0, Math.min(total, targetUnit));
    this.emulator = new AnsiTerminalEmulator({
      cols: this.cols,
      rows: this.rows,
      iceColor: this.iceColor,
    });

    if (this.playbackMode === "frames") {
      const count = Math.max(1, clamped);
      for (let f = 0; f < count && f < this.frames.length; f += 1) {
        this._applyFrame(f);
      }
      this.cursorIndex = Math.min(this.frames.length, count);
    } else {
      for (let i = 0; i < clamped && i < this.tokens.length; i += 1) {
        this.emulator.applyToken(this.tokens[i]);
      }
      this.cursorIndex = clamped;
    }

    this.render();
    this._emitProgress();
  }

  _applyFrame(frameIndex) {
    const frameTokens = this.frames[frameIndex] || [];
    for (let i = 0; i < frameTokens.length; i += 1) {
      this.emulator.applyToken(frameTokens[i]);
    }
  }

  _scheduleLoop() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const step = (now) => {
      const dt = Math.min(100, now - this.lastTickTime);
      this.lastTickTime = now;

      if (now - this.lastBlinkTime >= 530) {
        this.blinkPhase = !this.blinkPhase;
        this.lastBlinkTime = now;
      }

      if (this.playing) {
        this._advance(dt);
      }
      this.render();

      if (this.playing) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  _advance(dtMs) {
    const total = this.totalUnits();
    if (this.cursorIndex >= total) {
      if (this.loop) {
        this.cursorIndex = 0;
        this.emulator.reset();
        if (this.playbackMode === "frames" && this.frames.length > 0) {
          this._applyFrame(0);
          this.cursorIndex = 1;
        }
      } else {
        this.pause();
      }
      this._emitProgress();
      return;
    }

    if (this.playbackMode === "frames") {
      const frameDurationMs = 1000 / this.fps;
      this.accumulator += dtMs;
      while (this.accumulator >= frameDurationMs && this.cursorIndex < total) {
        this.accumulator -= frameDurationMs;
        this._applyFrame(this.cursorIndex);
        this.cursorIndex += 1;
      }
    } else {
      if (this.baudRate <= 0) {
        // Instant mode
        while (this.cursorIndex < total) {
          this.emulator.applyToken(this.tokens[this.cursorIndex]);
          this.cursorIndex += 1;
        }
      } else {
        const bytesPerSec = this.baudRate / 10;
        this.accumulator += (bytesPerSec * dtMs) / 1000;
        const steps = Math.floor(this.accumulator);
        if (steps > 0) {
          this.accumulator -= steps;
          const end = Math.min(total, this.cursorIndex + steps);
          for (let i = this.cursorIndex; i < end; i += 1) {
            this.emulator.applyToken(this.tokens[i]);
          }
          this.cursorIndex = end;
        }
      }
    }

    this._emitProgress();
    if (this.cursorIndex >= total && !this.loop) {
      this.pause();
    }
  }

  _emitProgress() {
    const total = this.totalUnits();
    const pct = total > 0 ? (this.cursorIndex / total) * 100 : 0;
    const label =
      this.playbackMode === "frames"
        ? `Frame ${this.cursorIndex} / ${total}`
        : `${this.cursorIndex.toLocaleString()} / ${total.toLocaleString()} ops`;
    this.onProgress({
      current: this.cursorIndex,
      total,
      percent: pct,
      mode: this.playbackMode,
      label,
    });
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;

    const cellW = 10;
    const cellH = 20;
    const width = this.cols * cellW;
    const height = this.rows * cellH;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (this.canvas.width !== width * dpr || this.canvas.height !== height * dpr) {
      this.canvas.width = width * dpr;
      this.canvas.height = height * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = "#06080d";
    ctx.fillRect(0, 0, width, height);

    ctx.textBaseline = "top";
    const fontFamily = '"Cascadia Mono", "JetBrains Mono", "IBM Plex Mono", "DejaVu Sans Mono", monospace';

    for (let r = 0; r < this.rows; r += 1) {
      const rowCells = this.emulator.grid[r];
      const y = r * cellH;
      for (let c = 0; c < this.cols; c += 1) {
        const cell = rowCells[c];
        const x = c * cellW;

        if (cell.bg !== "#000000") {
          ctx.fillStyle = cell.bg;
          ctx.fillRect(x, y, cellW + 0.35, cellH + 0.35);
        }

        const isBlinkHidden = (cell.attrs & 16) !== 0 && !this.blinkPhase;
        if (cell.ch !== " " && !isBlinkHidden) {
          const isBold = (cell.attrs & 1) !== 0;
          const isItalic = (cell.attrs & 4) !== 0;
          const isDim = (cell.attrs & 2) !== 0;

          ctx.font = `${isItalic ? "italic " : ""}${isBold ? "bold " : ""}16px ${fontFamily}`;
          ctx.fillStyle = cell.fg;
          if (isDim) ctx.globalAlpha = 0.6;
          ctx.fillText(cell.ch, x + 0.5, y + 2);
          if (isDim) ctx.globalAlpha = 1;

          if (cell.attrs & 8) {
            ctx.fillRect(x, y + cellH - 2, cellW, 1.5);
          }
        }
      }
    }

    // Active cursor underline when playing or paused mid-stream
    if (this.emulator.cursorVisible && this.blinkPhase && this.playing) {
      const cx = this.emulator.col * cellW;
      const cy = this.emulator.row * cellH + cellH - 3;
      ctx.fillStyle = "#55ff55";
      ctx.fillRect(cx, cy, cellW, 2.5);
    }

    // Optional subtle CRT scanlines
    if (this.scanlines) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
      for (let y = 0; y < height; y += 3) {
        ctx.fillRect(0, y, width, 1);
      }
    }

    ctx.restore();
  }

  getPlainText() {
    return this.emulator.getPlainText();
  }

  exportPngDataUrl() {
    return this.canvas.toDataURL("image/png");
  }
}
