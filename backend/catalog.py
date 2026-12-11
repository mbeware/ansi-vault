"""Catalog management, format detection, and validation for ANSI Vault."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from typing import Any

from backend.sauce import parse_sauce, strip_sauce

DOS_EXTENSIONS = {".ans", ".ice", ".asc"}
UTF8_EXTENSIONS = {".ansi", ".utf8ans", ".txt"}
ALLOWED_EXTENSIONS = DOS_EXTENSIONS | UTF8_EXTENSIONS

DEFAULT_MAX_BYTES = 2 * 1024 * 1024  # 2 MiB
FRAME_MARKER_RE = re.compile(rb"(?:^|\n)---FRAME(?:\s+\d+)?---\r?\n")
ANSI_CLEAR_HOME_RE = re.compile(rb"\x1b\[(?:[23]J\x1b\[(?:1;1)?[Hf]|(?:1;1)?[Hf]\x1b\[(?:[023])?J)")
ANSI_HOME_RE = re.compile(rb"\x1b\[(?:1;1)?[Hf]")


def slugify(value: str) -> str:
    """Convert an arbitrary title or filename stem into a safe URL/file slug."""
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", value.strip().lower()).strip("-")
    return cleaned[:64] or "untitled-ansi"


def detect_encoding(filename: str, raw_bytes: bytes, has_sauce: bool) -> str:
    """Heuristically classify an animation payload as 'cp437' or 'utf-8'."""
    ext = Path(filename).suffix.lower()
    if ext in {".ansi", ".utf8ans"}:
        return "utf-8"

    payload = strip_sauce(raw_bytes)
    if has_sauce and ext in DOS_EXTENSIONS:
        return "cp437"

    try:
        decoded = payload.decode("utf-8")
    except UnicodeDecodeError:
        return "cp437"

    # Multi-byte UTF-8 characters (e.g. Unicode block elements, emojis, box chars)
    if any(ord(ch) > 0x7F for ch in decoded):
        return "utf-8"

    return "cp437" if ext in DOS_EXTENSIONS else "utf-8"


def detect_playback_mode(raw_bytes: bytes, encoding: str) -> tuple[str, int, int]:
    """Infer playback mode ('stream' or 'frames'), default baud rate, and default FPS."""
    payload = strip_sauce(raw_bytes)
    if FRAME_MARKER_RE.search(payload):
        return "frames", 38400, 12

    clear_homes = len(ANSI_CLEAR_HOME_RE.findall(payload))
    home_resets = len(ANSI_HOME_RE.findall(payload))
    if clear_homes >= 2 or home_resets >= 3:
        return "frames", 57600, 12

    return "stream", 14400 if encoding == "cp437" else 38400, 12


def validate_animation_bytes(
    filename: str,
    raw_bytes: bytes,
    max_bytes: int = DEFAULT_MAX_BYTES,
) -> None:
    """Validate uploaded animation filename and binary payload."""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_EXTENSIONS))
        raise ValueError(f"Unsupported file extension '{ext}'. Allowed: {allowed}")

    if not raw_bytes:
        raise ValueError("Uploaded file is empty.")

    if len(raw_bytes) > max_bytes:
        raise ValueError(f"File exceeds maximum allowed size ({max_bytes} bytes).")

    payload = strip_sauce(raw_bytes)
    if not payload.strip(b"\x00\r\n\t "):
        raise ValueError("Animation payload contains no visible characters or escape sequences.")


def sidecar_path_for(anim_path: Path) -> Path:
    """Return the sidecar metadata JSON path corresponding to an animation file."""
    return anim_path.with_name(f"{anim_path.stem}.meta.json")


def load_sidecar(anim_path: Path) -> dict[str, Any]:
    """Load optional sidecar metadata JSON if present."""
    meta_path = sidecar_path_for(anim_path)
    if not meta_path.exists():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_sidecar(anim_path: Path, metadata: dict[str, Any]) -> Path:
    """Write sidecar metadata JSON next to an animation file."""
    meta_path = sidecar_path_for(anim_path)
    meta_path.write_text(
        json.dumps(metadata, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return meta_path


def build_entry(
    anim_path: Path,
    *,
    github_repo: str = "",
    github_branch: str = "main",
) -> dict[str, Any]:
    """Inspect an animation file + sidecar and return its normalized catalog entry."""
    raw_bytes = anim_path.read_bytes()
    sauce, payload_end = parse_sauce(raw_bytes)
    sidecar = load_sidecar(anim_path)

    encoding = sidecar.get("encoding") or detect_encoding(
        anim_path.name, raw_bytes, has_sauce=sauce is not None
    )
    inferred_mode, inferred_baud, inferred_fps = detect_playback_mode(raw_bytes, encoding)

    playback_mode = sidecar.get("playback_mode") or inferred_mode
    baud_rate = int(sidecar.get("baud_rate") or inferred_baud)
    fps = int(sidecar.get("fps") or inferred_fps)

    columns = int(sidecar.get("columns") or (sauce.columns if sauce else 80))
    lines = int(sidecar.get("lines") or (sauce.lines if sauce else 25))
    ice_color = bool(
        sidecar["ice_color"]
        if "ice_color" in sidecar
        else (sauce.ice_color if sauce else anim_path.suffix.lower() == ".ice")
    )

    title = (
        sidecar.get("title")
        or (sauce.title if sauce and sauce.title else "")
        or anim_path.stem.replace("-", " ").replace("_", " ").title()
    )
    author = sidecar.get("author") or (sauce.author if sauce and sauce.author else "Anonymous")
    group = sidecar.get("group") or (sauce.group if sauce and sauce.group else "")
    created_at = (
        sidecar.get("created_at")
        or (sauce.formatted_date if sauce and sauce.formatted_date else "")
        or datetime.fromtimestamp(anim_path.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%d")
    )

    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    rel_file = f"animations/{anim_path.name}"

    github_raw_url = sidecar.get("github_raw_url", "")
    if not github_raw_url and github_repo:
        github_raw_url = f"https://raw.githubusercontent.com/{github_repo}/{github_branch}/{rel_file}"

    entry: dict[str, Any] = {
        "id": sidecar.get("id") or slugify(anim_path.stem),
        "filename": anim_path.name,
        "path": rel_file,
        "extension": anim_path.suffix.lower(),
        "title": title,
        "author": author,
        "group": group,
        "description": sidecar.get("description", ""),
        "tags": sidecar.get("tags", []),
        "encoding": encoding,
        "format_label": "DOS CP437" if encoding == "cp437" else "UTF-8 ANSI",
        "playback_mode": playback_mode,
        "baud_rate": baud_rate,
        "fps": fps,
        "columns": columns,
        "lines": lines,
        "ice_color": ice_color,
        "size_bytes": len(raw_bytes),
        "payload_bytes": payload_end,
        "sha256": sha256,
        "created_at": created_at,
        "sauce": sauce.to_dict() if sauce else None,
        "github_raw_url": github_raw_url,
        "archive_item_id": sidecar.get("archive_item_id", ""),
        "archive_url": sidecar.get("archive_url", ""),
        "archive_download_url": sidecar.get("archive_download_url", ""),
    }
    return entry


def build_catalog(
    animations_dir: Path,
    catalog_path: Path,
    *,
    github_repo: str = "",
    github_branch: str = "main",
) -> dict[str, Any]:
    """Scan animations_dir and write catalog.json."""
    animations_dir.mkdir(parents=True, exist_ok=True)
    entries: list[dict[str, Any]] = []

    for path in sorted(animations_dir.iterdir()):
        if not path.is_file():
            continue
        if path.name.endswith(".meta.json"):
            continue
        if path.suffix.lower() not in ALLOWED_EXTENSIONS:
            continue
        entries.append(
            build_entry(path, github_repo=github_repo, github_branch=github_branch)
        )

    entries.sort(key=lambda item: (item.get("created_at", ""), item.get("title", "")), reverse=True)

    catalog = {
        "version": 1,
        "generated_at": datetime.now(tz=timezone.utc).isoformat(),
        "count": len(entries),
        "animations": entries,
    }
    catalog_path.write_text(
        json.dumps(catalog, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return catalog
