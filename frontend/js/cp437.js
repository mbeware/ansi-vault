// Complete IBM Code Page 437 character table & VGA/xterm color helpers

export const CP437_TO_UNICODE = [
  " ", "☺", "☻", "♥", "♦", "♣", "♠", "•", "◘", "○", "◙", "♂", "♀", "♪", "♫", "☼",
  "►", "◄", "↕", "‼", "¶", "§", "▬", "↨", "↑", "↓", "→", "←", "∟", "↔", "▲", "▼",
  " ", "!", "\"", "#", "$", "%", "&", "'", "(", ")", "*", "+", ",", "-", ".", "/",
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ":", ";", "<", "=", ">", "?",
  "@", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O",
  "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "[", "\\", "]", "^", "_",
  "`", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o",
  "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z", "{", "|", "}", "~", "⌂",
  "Ç", "ü", "é", "â", "ä", "à", "å", "ç", "ê", "ë", "è", "ï", "î", "ì", "Ä", "Å",
  "É", "æ", "Æ", "ô", "ö", "ò", "û", "ù", "ÿ", "Ö", "Ü", "¢", "£", "¥", "₧", "ƒ",
  "á", "í", "ó", "ú", "ñ", "Ñ", "ª", "º", "¿", "⌐", "¬", "½", "¼", "¡", "«", "»",
  "░", "▒", "▓", "│", "┤", "╡", "╢", "╖", "╕", "╣", "║", "╗", "╝", "╜", "╛", "┐",
  "└", "┴", "┬", "├", "─", "┼", "╞", "╟", "╚", "╔", "╩", "╦", "╠", "═", "╬", "╧",
  "╨", "╤", "╥", "╙", "╘", "╒", "╓", "╫", "╪", "┘", "┌", "█", "▄", "▌", "▐", "▀",
  "α", "ß", "Γ", "π", "Σ", "σ", "µ", "τ", "Φ", "Θ", "Ω", "δ", "∞", "φ", "ε", "∩",
  "≡", "±", "≥", "≤", "⌠", "⌡", "÷", "≈", "°", "∙", "·", "√", "ⁿ", "²", "■", " "
];

// Authentic IBM VGA 16-color palette (index 3 is CGA brown #aa5500)
export const VGA_PALETTE = [
  "#000000", // 0 Black
  "#aa0000", // 1 Red
  "#00aa00", // 2 Green
  "#aa5500", // 3 Brown / Yellow
  "#0000aa", // 4 Blue
  "#aa00aa", // 5 Magenta
  "#00aaaa", // 6 Cyan
  "#aaaaaa", // 7 Light Gray
  "#555555", // 8 Dark Gray
  "#ff5555", // 9 Bright Red
  "#55ff55", // 10 Bright Green
  "#ffff55", // 11 Bright Yellow
  "#5555ff", // 12 Bright Blue
  "#ff55ff", // 13 Bright Magenta
  "#55ffff", // 14 Bright Cyan
  "#ffffff", // 15 White
];

const CUBE_STEPS = [0, 95, 135, 175, 215, 255];

export function xterm256ToHex(index) {
  const n = Math.max(0, Math.min(255, index | 0));
  if (n < 16) {
    return VGA_PALETTE[n];
  }
  if (n < 232) {
    const c = n - 16;
    const r = CUBE_STEPS[Math.floor(c / 36)];
    const g = CUBE_STEPS[Math.floor((c % 36) / 6)];
    const b = CUBE_STEPS[c % 6];
    return rgbToHex(r, g, b);
  }
  const gray = 8 + (n - 232) * 10;
  return rgbToHex(gray, gray, gray);
}

export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}
