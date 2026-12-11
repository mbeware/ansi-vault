// Main UI controller for ANSI Vault (supports both FastAPI live backend and static GitHub Pages)

import { AnsiAnimationPlayer } from "./ansi-player.js";
import { parseSauceFromBytes } from "./sauce-client.js";

const state = {
  backendLive: false,
  githubConfigured: false,
  archiveConfigured: false,
  catalog: [],
  activeId: null,
  hasLoadedAnimation: false,
  activeFilter: "all",
  searchQuery: "",
  pendingFileBytes: null,
  pendingFileName: "",
};

const els = {
  backendBadge: document.getElementById("backend-badge"),
  canvas: document.getElementById("ansi-canvas"),
  crtStage: document.getElementById("crt-stage"),
  dropOverlay: document.getElementById("drop-overlay"),
  playerTitle: document.getElementById("player-title"),
  playerFormatBadge: document.getElementById("player-format-badge"),
  playerSauceBadge: document.getElementById("player-sauce-badge"),
  playerMeta: document.getElementById("player-meta"),
  linkGithub: document.getElementById("link-github"),
  linkArchive: document.getElementById("link-archive"),
  linkDownload: document.getElementById("link-download"),
  techMetaGrid: document.getElementById("tech-meta-grid"),
  btnPlay: document.getElementById("btn-play"),
  btnRestart: document.getElementById("btn-restart"),
  btnLoop: document.getElementById("btn-loop"),
  slider: document.getElementById("timeline-slider"),
  progressLabel: document.getElementById("progress-label"),
  modeSelect: document.getElementById("mode-select"),
  baudControl: document.getElementById("baud-control"),
  baudSelect: document.getElementById("baud-select"),
  fpsControl: document.getElementById("fps-control"),
  fpsSelect: document.getElementById("fps-select"),
  btnIce: document.getElementById("btn-ice"),
  btnScanlines: document.getElementById("btn-scanlines"),
  btnCols: document.getElementById("btn-cols"),
  btnCopyText: document.getElementById("btn-copy-text"),
  btnExportPng: document.getElementById("btn-export-png"),
  searchInput: document.getElementById("search-input"),
  filterPills: Array.from(document.querySelectorAll(".pill")),
  galleryGrid: document.getElementById("gallery-grid"),
  quickPreviewInput: document.getElementById("quick-preview-input"),
  openUploadBtn: document.getElementById("open-upload-btn"),
  uploadModal: document.getElementById("upload-modal"),
  closeUploadBtn: document.getElementById("close-upload-btn"),
  uploadForm: document.getElementById("upload-form"),
  uploadFile: document.getElementById("upload-file"),
  uploadTitle: document.getElementById("upload-title"),
  uploadAuthor: document.getElementById("upload-author"),
  uploadGroup: document.getElementById("upload-group"),
  uploadTags: document.getElementById("upload-tags"),
  uploadEncoding: document.getElementById("upload-encoding"),
  uploadMode: document.getElementById("upload-mode"),
  uploadBaud: document.getElementById("upload-baud"),
  uploadFps: document.getElementById("upload-fps"),
  uploadDescription: document.getElementById("upload-description"),
  uploadIce: document.getElementById("upload-ice"),
  integrationsBox: document.getElementById("server-integrations-box"),
  githubPrOption: document.getElementById("github-pr-option"),
  iaArchiveOption: document.getElementById("ia-archive-option"),
  uploadGithubPr: document.getElementById("upload-github-pr"),
  uploadIaArchive: document.getElementById("upload-ia-archive"),
  uploadStatus: document.getElementById("upload-status"),
  btnPreviewUpload: document.getElementById("btn-preview-upload"),
  btnExportMeta: document.getElementById("btn-export-meta"),
  btnSubmitUpload: document.getElementById("btn-submit-upload"),
};

const player = new AnsiAnimationPlayer(els.canvas, {
  onProgress({ percent, label }) {
    els.slider.value = String(Math.round(percent * 10));
    els.progressLabel.textContent = label;
  },
  onStateChange(isPlaying) {
    els.btnPlay.textContent = isPlaying ? "Pause" : "Play";
  },
});

async function detectBackend() {
  try {
    const resp = await fetch("/api/health");
    if (resp.ok) {
      const info = await resp.json();
      state.backendLive = info.mode === "fastapi";
      state.githubConfigured = Boolean(info.github_configured);
      state.archiveConfigured = Boolean(info.archive_org_configured);
    }
  } catch {
    state.backendLive = false;
  }

  if (state.backendLive) {
    els.backendBadge.textContent = "FastAPI Live";
    els.backendBadge.classList.add("live");
    els.btnSubmitUpload.textContent = "Upload to Archive";
    if (state.githubConfigured || state.archiveConfigured) {
      els.integrationsBox.hidden = false;
      els.githubPrOption.hidden = !state.githubConfigured;
      els.iaArchiveOption.hidden = !state.archiveConfigured;
    }
  } else {
    els.backendBadge.textContent = "Static / GitHub Pages Mode";
    els.btnSubmitUpload.textContent = "Download PR Bundle";
  }
}

async function loadCatalog() {
  const url = state.backendLive ? "/api/animations" : "./catalog.json";
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`Failed to fetch catalog (${resp.status})`);
  }
  const data = await resp.json();
  state.catalog = data.animations || [];
  renderGallery();

  if (state.catalog.length > 0 && !state.activeId) {
    await playCatalogEntry(state.catalog[0]);
  }
}

function renderGallery() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.catalog.filter((item) => {
    if (state.activeFilter === "cp437" && item.encoding !== "cp437") return false;
    if (state.activeFilter === "utf-8" && item.encoding !== "utf-8") return false;
    if (state.activeFilter === "stream" && item.playback_mode !== "stream") return false;
    if (state.activeFilter === "frames" && item.playback_mode !== "frames") return false;
    if (q) {
      const hay = [
        item.title,
        item.author,
        item.group,
        item.description,
        ...(item.tags || []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    els.galleryGrid.innerHTML = `<div class="anim-card"><p class="card-desc">No matching animations found.</p></div>`;
    return;
  }

  els.galleryGrid.innerHTML = "";
  for (const item of filtered) {
    const card = document.createElement("article");
    card.className = `anim-card${item.id === state.activeId ? " active" : ""}`;
    card.tabIndex = 0;

    const badgeClass = item.encoding === "cp437" ? "badge-cp437" : "badge-utf8";
    const archiveTag = item.archive_url ? "Archive.org ✓" : "Git Repo";
    const sizeKb = (item.size_bytes / 1024).toFixed(1);

    card.innerHTML = `
      <div class="card-top">
        <h3 class="card-title"></h3>
        <span class="badge ${badgeClass}">${item.format_label}</span>
      </div>
      <div class="card-author"></div>
      <p class="card-desc"></p>
      <div class="card-footer">
        <span>${item.playback_mode === "frames" ? `${item.fps} fps` : `${item.baud_rate} bps`} · ${sizeKb} KB</span>
        <span>${archiveTag}</span>
      </div>
    `;
    card.querySelector(".card-title").textContent = item.title;
    card.querySelector(".card-author").textContent = item.group
      ? `${item.author} · ${item.group}`
      : item.author;
    card.querySelector(".card-desc").textContent =
      item.description || `${item.columns}x${item.lines} ${item.extension} animation`;

    const activate = () => playCatalogEntry(item);
    card.addEventListener("click", activate);
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        activate();
      }
    });
    els.galleryGrid.appendChild(card);
  }
}

async function fetchAnimationBytes(item) {
  const candidates = [];
  if (state.backendLive) candidates.push(`/api/animations/${encodeURIComponent(item.id)}/raw`);
  if (item.path) candidates.push(`./${item.path}`);
  if (item.archive_download_url) candidates.push(item.archive_download_url);
  if (item.github_raw_url) candidates.push(item.github_raw_url);

  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (resp.ok) {
        const buf = await resp.arrayBuffer();
        return new Uint8Array(buf);
      }
    } catch {
      // Try next mirror
    }
  }
  throw new Error("Could not load animation bytes from local repo, Archive.org, or GitHub.");
}

async function playCatalogEntry(item) {
  state.activeId = item.id;
  renderGallery();

  try {
    const bytes = await fetchAnimationBytes(item);
    loadBytesIntoPlayer(bytes, item);
  } catch (err) {
    els.playerTitle.textContent = item.title;
    els.playerMeta.textContent = err.message;
  }
}

function detectClientEncoding(filename, bytes, sauce) {
  const lower = (filename || "").toLowerCase();
  if (lower.endsWith(".ansi") || lower.endsWith(".utf8ans")) {
    return "utf-8";
  }
  if (sauce && (lower.endsWith(".ans") || lower.endsWith(".ice") || lower.endsWith(".asc"))) {
    return "cp437";
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    for (let i = 0; i < decoded.length; i += 1) {
      if (decoded.charCodeAt(i) > 0x7f) {
        return "utf-8";
      }
    }
  } catch {
    return "cp437";
  }
  return lower.endsWith(".ans") || lower.endsWith(".ice") || lower.endsWith(".asc")
    ? "cp437"
    : "utf-8";
}

function loadBytesIntoPlayer(bytes, meta = {}) {
  const { sauce: parsedSauce, payload } = parseSauceFromBytes(bytes);
  const resolvedEncoding =
    meta.encoding || detectClientEncoding(meta.filename, payload, parsedSauce);

  state.hasLoadedAnimation = true;
  els.dropOverlay.hidden = true;

  const info = player.load(bytes, {
    encoding: resolvedEncoding,
    playbackMode: meta.playback_mode,
    baudRate: meta.baud_rate,
    fps: meta.fps,
    columns: meta.columns,
    lines: meta.lines,
    iceColor: meta.ice_color,
  });

  const sauce = info.sauce;
  els.playerTitle.textContent = meta.title || (sauce && sauce.title) || meta.filename || "Local Preview";

  const isCp437 = info.encoding === "cp437";
  els.playerFormatBadge.textContent = isCp437 ? "DOS CP437" : "UTF-8 ANSI";
  els.playerFormatBadge.className = `badge ${isCp437 ? "badge-cp437" : "badge-utf8"}`;

  els.playerSauceBadge.hidden = !sauce;

  const author = meta.author || (sauce && sauce.author) || "Anonymous";
  const group = meta.group || (sauce && sauce.group) || "";
  const created = meta.created_at || (sauce && sauce.formatted_date) || "";
  els.playerMeta.textContent = [
    `By ${author}`,
    group ? `[${group}]` : "",
    created,
    meta.description || "",
  ]
    .filter(Boolean)
    .join(" · ");

  // External archival links
  if (meta.github_raw_url) {
    els.linkGithub.href = meta.github_raw_url;
    els.linkGithub.hidden = false;
  } else {
    els.linkGithub.hidden = true;
  }

  if (meta.archive_url) {
    els.linkArchive.href = meta.archive_url;
    els.linkArchive.hidden = false;
  } else {
    els.linkArchive.hidden = true;
  }

  if (meta.path) {
    els.linkDownload.href = `./${meta.path}`;
    els.linkDownload.download = meta.filename || "animation.ans";
    els.linkDownload.hidden = false;
  } else {
    els.linkDownload.hidden = true;
  }

  // Sync control bar state
  const isFrames = info.playbackMode === "frames";
  els.modeSelect.value = info.playbackMode;
  const framesOption = els.modeSelect.querySelector('option[value="frames"]');
  if (framesOption) framesOption.disabled = info.frameCount <= 1;
  els.baudControl.hidden = isFrames;
  els.fpsControl.hidden = !isFrames;
  els.baudSelect.value = String(player.baudRate);
  els.fpsSelect.value = String(player.fps);
  els.btnIce.setAttribute("aria-pressed", String(info.iceColor));
  els.btnIce.classList.toggle("active", info.iceColor);
  els.btnCols.textContent = `${info.cols}c`;

  renderTechMetadata(meta, sauce, info);
  player.play();
}

function renderTechMetadata(meta, sauce, info) {
  const fields = [
    ["Encoding", info.encoding.toUpperCase()],
    ["Playback", info.playbackMode === "frames" ? `Frames (${info.frameCount} @ ${player.fps} fps)` : `Stream (${player.baudRate} bps)`],
    ["Dimensions", `${info.cols} x ${info.rows}`],
    ["iCE Color", info.iceColor ? "Enabled (16 bg)" : "Standard (8 bg + blink)"],
    ["SAUCE Font", (sauce && sauce.font_name) || "IBM VGA (default)"],
    ["File Size", meta.size_bytes ? `${meta.size_bytes.toLocaleString()} bytes` : "Local buffer"],
    ["SHA-256", meta.sha256 ? `${meta.sha256.slice(0, 16)}…` : "—"],
    ["Archive.org ID", meta.archive_item_id || "Pending GitHub Action"],
  ];

  els.techMetaGrid.innerHTML = fields
    .map(
      ([label, val]) =>
        `<div class="tech-item"><span>${label}</span><strong>${escapeHtml(String(val))}</strong></div>`
    )
    .join("");
}

function escapeHtml(str) {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showUploadStatus(msg, isError = false) {
  els.uploadStatus.textContent = msg;
  els.uploadStatus.hidden = false;
  els.uploadStatus.className = `upload-status ${isError ? "err" : "ok"}`;
}

async function handleLocalFileSelection(file, openModal = false) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  state.pendingFileBytes = bytes;
  state.pendingFileName = file.name;

  const { sauce } = parseSauceFromBytes(bytes);
  if (openModal) {
    if (sauce) {
      if (sauce.title && !els.uploadTitle.value) els.uploadTitle.value = sauce.title;
      if (sauce.author && !els.uploadAuthor.value) els.uploadAuthor.value = sauce.author;
      if (sauce.group && !els.uploadGroup.value) els.uploadGroup.value = sauce.group;
      els.uploadIce.checked = Boolean(sauce.ice_color);
      if (sauce.comments && sauce.comments.length && !els.uploadDescription.value) {
        els.uploadDescription.value = sauce.comments.join(" ");
      }
    }
    showUploadStatus(
      sauce
        ? `Detected SAUCE00 record (${sauce.columns}x${sauce.lines}, iCE: ${sauce.ice_color ? "on" : "off"}).`
        : `Loaded ${file.name} (${bytes.length.toLocaleString()} bytes).`
    );
  } else {
    state.activeId = null;
    renderGallery();
    loadBytesIntoPlayer(bytes, { filename: file.name, size_bytes: bytes.length });
  }
}

function buildSidecarObject() {
  const tags = els.uploadTags.value
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const obj = {
    title: els.uploadTitle.value.trim() || state.pendingFileName,
    author: els.uploadAuthor.value.trim() || "Anonymous",
    group: els.uploadGroup.value.trim(),
    description: els.uploadDescription.value.trim(),
    tags,
    ice_color: els.uploadIce.checked,
  };
  if (els.uploadEncoding.value) obj.encoding = els.uploadEncoding.value;
  if (els.uploadMode.value) obj.playback_mode = els.uploadMode.value;
  if (els.uploadBaud.value) obj.baud_rate = Number(els.uploadBaud.value);
  if (els.uploadFps.value) obj.fps = Number(els.uploadFps.value);
  return obj;
}

// Event Wiring
els.btnPlay.addEventListener("click", () => player.togglePlay());
els.crtStage.addEventListener("click", () => player.togglePlay());
els.btnRestart.addEventListener("click", () => player.restart(true));

els.btnLoop.addEventListener("click", () => {
  const next = !player.loop;
  player.setLoop(next);
  els.btnLoop.setAttribute("aria-pressed", String(next));
  els.btnLoop.textContent = next ? "Loop: On" : "Loop: Off";
});

els.slider.addEventListener("input", () => {
  const frac = Number(els.slider.value) / 1000;
  player.seekToFraction(frac);
});

els.modeSelect.addEventListener("change", () => {
  const activeMode = player.setPlaybackMode(els.modeSelect.value);
  els.modeSelect.value = activeMode;
  const isFrames = activeMode === "frames";
  els.baudControl.hidden = isFrames;
  els.fpsControl.hidden = !isFrames;
});

els.baudSelect.addEventListener("change", () => {
  player.setBaudRate(Number(els.baudSelect.value));
});

els.fpsSelect.addEventListener("change", () => {
  player.setFps(Number(els.fpsSelect.value));
});

els.btnIce.addEventListener("click", () => {
  const next = !player.iceColor;
  player.setIceColor(next);
  els.btnIce.setAttribute("aria-pressed", String(next));
  els.btnIce.classList.toggle("active", next);
});

els.btnScanlines.addEventListener("click", () => {
  const next = !player.scanlines;
  player.setScanlines(next);
  els.btnScanlines.setAttribute("aria-pressed", String(next));
  els.btnScanlines.classList.toggle("active", next);
});

els.btnCols.addEventListener("click", () => {
  const nextCols = player.cols === 80 ? 132 : 80;
  player.setColumns(nextCols);
  els.btnCols.textContent = `${nextCols}c`;
});

els.btnCopyText.addEventListener("click", async () => {
  const text = player.getPlainText();
  await navigator.clipboard.writeText(text);
  const orig = els.btnCopyText.textContent;
  els.btnCopyText.textContent = "Copied!";
  setTimeout(() => {
    els.btnCopyText.textContent = orig;
  }, 1200);
});

els.btnExportPng.addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = player.exportPngDataUrl();
  a.download = `${state.activeId || "ansi-snapshot"}.png`;
  a.click();
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  renderGallery();
});

for (const pill of els.filterPills) {
  pill.addEventListener("click", () => {
    for (const p of els.filterPills) p.classList.remove("active");
    pill.classList.add("active");
    state.activeFilter = pill.dataset.filter || "all";
    renderGallery();
  });
}

els.quickPreviewInput.addEventListener("change", async (ev) => {
  const file = ev.target.files?.[0];
  if (file) await handleLocalFileSelection(file, false);
  ev.target.value = "";
});

// Drag & Drop onto CRT stage
els.crtStage.addEventListener("dragover", (ev) => {
  ev.preventDefault();
  els.dropOverlay.hidden = false;
});
els.crtStage.addEventListener("dragleave", (ev) => {
  if (!els.crtStage.contains(ev.relatedTarget)) {
    els.dropOverlay.hidden = state.hasLoadedAnimation;
  }
});
els.crtStage.addEventListener("drop", async (ev) => {
  ev.preventDefault();
  els.dropOverlay.hidden = state.hasLoadedAnimation;
  const file = ev.dataTransfer?.files?.[0];
  if (file) await handleLocalFileSelection(file, false);
});

// Upload Modal
els.openUploadBtn.addEventListener("click", () => {
  els.uploadStatus.hidden = true;
  els.uploadModal.showModal();
});
els.closeUploadBtn.addEventListener("click", () => els.uploadModal.close());

els.uploadFile.addEventListener("change", async (ev) => {
  const file = ev.target.files?.[0];
  if (file) await handleLocalFileSelection(file, true);
});

els.btnPreviewUpload.addEventListener("click", () => {
  if (!state.pendingFileBytes) {
    showUploadStatus("Select an animation file first to preview it.", true);
    return;
  }
  const meta = buildSidecarObject();
  meta.filename = state.pendingFileName;
  loadBytesIntoPlayer(state.pendingFileBytes, meta);
  els.uploadModal.close();
});

els.btnExportMeta.addEventListener("click", () => {
  const meta = buildSidecarObject();
  const baseName = (state.pendingFileName || "animation.ans").replace(/\.[^.]+$/, "");
  const blob = new Blob([JSON.stringify(meta, null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${baseName}.meta.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showUploadStatus(`Downloaded ${baseName}.meta.json — commit both files under animations/ via a GitHub PR.`);
});

els.uploadForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const file = els.uploadFile.files?.[0];
  if (!file) {
    showUploadStatus("Please choose an animation file.", true);
    return;
  }

  if (!state.backendLive) {
    els.btnExportMeta.click();
    return;
  }

  const formData = new FormData(els.uploadForm);
  if (!els.uploadIce.checked) {
    formData.set("ice_color", "false");
  } else {
    formData.set("ice_color", "true");
  }

  els.btnSubmitUpload.disabled = true;
  showUploadStatus("Uploading and indexing animation...");

  try {
    const resp = await fetch("/api/upload", {
      method: "POST",
      body: formData,
    });
    const payload = await resp.json();
    if (!resp.ok) {
      throw new Error(payload.detail || "Upload failed");
    }

    const extra = [];
    if (payload.github?.pr_url) extra.push(`PR opened: ${payload.github.pr_url}`);
    if (payload.archive_org?.archive_url) extra.push(`Archived: ${payload.archive_org.archive_url}`);

    showUploadStatus(
      `Uploaded "${payload.animation.title}"!${extra.length ? " " + extra.join(" · ") : ""}`
    );
    await loadCatalog();
    await playCatalogEntry(payload.animation);
  } catch (err) {
    showUploadStatus(err.message, true);
  } finally {
    els.btnSubmitUpload.disabled = false;
  }
});

// Boot
(async () => {
  await detectBackend();
  await loadCatalog();
})();
