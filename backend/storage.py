"""Storage, GitHub PR/commit submission, and Archive.org mirroring helpers."""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any

import httpx

from backend.catalog import (
    build_catalog,
    build_entry,
    load_sidecar,
    save_sidecar,
    slugify,
    validate_animation_bytes,
)
from backend.sauce import parse_sauce


@dataclass(slots=True)
class VaultConfig:
    """Runtime configuration loaded from environment variables."""

    root_dir: Path
    animations_dir: Path
    catalog_path: Path
    frontend_dir: Path
    max_upload_bytes: int = 2 * 1024 * 1024
    github_token: str = ""
    github_repo: str = ""
    github_branch: str = "main"
    ias3_access_key: str = ""
    ias3_secret_key: str = ""
    ia_item_prefix: str = "ansi-vault"
    ia_collection: str = "opensource_media"

    @classmethod
    def from_env(cls, root_dir: Path | None = None) -> VaultConfig:
        base = (root_dir or Path(__file__).resolve().parent.parent).resolve()
        return cls(
            root_dir=base,
            animations_dir=base / "animations",
            catalog_path=base / "catalog.json",
            frontend_dir=base / "frontend",
            max_upload_bytes=int(os.getenv("ANSI_VAULT_MAX_UPLOAD_BYTES", str(2 * 1024 * 1024))),
            github_token=os.getenv("GITHUB_TOKEN", "").strip(),
            github_repo=os.getenv("GITHUB_REPO", "").strip(),
            github_branch=os.getenv("GITHUB_BRANCH", "main").strip() or "main",
            ias3_access_key=os.getenv("IAS3_ACCESS_KEY", "").strip(),
            ias3_secret_key=os.getenv("IAS3_SECRET_KEY", "").strip(),
            ia_item_prefix=os.getenv("IA_ITEM_PREFIX", "ansi-vault").strip() or "ansi-vault",
            ia_collection=os.getenv("IA_COLLECTION", "opensource_media").strip() or "opensource_media",
        )


def _unique_target_path(animations_dir: Path, stem: str, ext: str) -> Path:
    """Return a non-colliding animation file path inside animations_dir."""
    candidate = animations_dir / f"{stem}{ext}"
    counter = 2
    while candidate.exists():
        candidate = animations_dir / f"{stem}-{counter}{ext}"
        counter += 1
    return candidate


def store_upload(
    config: VaultConfig,
    *,
    filename: str,
    raw_bytes: bytes,
    title: str = "",
    author: str = "",
    group: str = "",
    description: str = "",
    encoding: str = "",
    playback_mode: str = "",
    baud_rate: int | None = None,
    fps: int | None = None,
    ice_color: bool | None = None,
    tags: list[str] | None = None,
) -> dict[str, Any]:
    """Validate and save an uploaded animation plus its sidecar metadata."""
    validate_animation_bytes(filename, raw_bytes, max_bytes=config.max_upload_bytes)
    config.animations_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(filename).suffix.lower()
    sauce, _ = parse_sauce(raw_bytes)
    base_name = title.strip() or (sauce.title if sauce and sauce.title else "") or Path(filename).stem
    stem = slugify(base_name)
    target_path = _unique_target_path(config.animations_dir, stem, ext)
    target_path.write_bytes(raw_bytes)

    sidecar: dict[str, Any] = {
        "id": target_path.stem,
        "title": title.strip() or (sauce.title if sauce and sauce.title else "") or target_path.stem.replace("-", " ").title(),
        "author": author.strip() or (sauce.author if sauce and sauce.author else "Anonymous"),
        "group": group.strip() or (sauce.group if sauce and sauce.group else ""),
        "description": description.strip(),
        "tags": [t.strip() for t in (tags or []) if t.strip()],
        "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }
    if encoding in {"cp437", "utf-8"}:
        sidecar["encoding"] = encoding
    if playback_mode in {"stream", "frames"}:
        sidecar["playback_mode"] = playback_mode
    if baud_rate and baud_rate > 0:
        sidecar["baud_rate"] = int(baud_rate)
    if fps and fps > 0:
        sidecar["fps"] = int(fps)
    if ice_color is not None:
        sidecar["ice_color"] = bool(ice_color)

    save_sidecar(target_path, sidecar)
    build_catalog(
        config.animations_dir,
        config.catalog_path,
        github_repo=config.github_repo,
        github_branch=config.github_branch,
    )
    return build_entry(
        target_path,
        github_repo=config.github_repo,
        github_branch=config.github_branch,
    )


async def submit_to_github_pr(
    config: VaultConfig,
    *,
    anim_path: Path,
    entry: dict[str, Any],
) -> dict[str, Any]:
    """Create a branch + commit animation & sidecar + open a PR on GitHub.

    Requires GITHUB_TOKEN and GITHUB_REPO to be configured.
    """
    if not config.github_token or not config.github_repo:
        return {"submitted": False, "reason": "GITHUB_TOKEN or GITHUB_REPO not configured"}

    api_base = f"https://api.github.com/repos/{config.github_repo}"
    headers = {
        "Authorization": f"Bearer {config.github_token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    branch_name = f"upload/{entry['id']}-{int(datetime.now(timezone.utc).timestamp())}"
    meta_path = anim_path.with_name(f"{anim_path.stem}.meta.json")

    async with httpx.AsyncClient(timeout=30.0) as client:
        ref_resp = await client.get(f"{api_base}/git/ref/heads/{config.github_branch}", headers=headers)
        ref_resp.raise_for_status()
        base_sha = ref_resp.json()["object"]["sha"]

        create_ref = await client.post(
            f"{api_base}/git/refs",
            headers=headers,
            json={"ref": f"refs/heads/{branch_name}", "sha": base_sha},
        )
        create_ref.raise_for_status()

        for file_path in (anim_path, meta_path):
            if not file_path.exists():
                continue
            rel_path = f"animations/{file_path.name}"
            encoded = base64.b64encode(file_path.read_bytes()).decode("ascii")
            put_resp = await client.put(
                f"{api_base}/contents/{rel_path}",
                headers=headers,
                json={
                    "message": f"Add ANSI animation: {entry['title']}",
                    "content": encoded,
                    "branch": branch_name,
                },
            )
            put_resp.raise_for_status()

        pr_resp = await client.post(
            f"{api_base}/pulls",
            headers=headers,
            json={
                "title": f"Add ANSI animation: {entry['title']}",
                "head": branch_name,
                "base": config.github_branch,
                "body": (
                    f"Community upload via ANSI Vault.\n\n"
                    f"- **Title**: {entry['title']}\n"
                    f"- **Author**: {entry['author']}\n"
                    f"- **Format**: {entry['format_label']}\n"
                    f"- **SHA-256**: `{entry['sha256']}`\n"
                ),
            },
        )
        pr_resp.raise_for_status()
        pr_data = pr_resp.json()
        return {
            "submitted": True,
            "pr_number": pr_data.get("number"),
            "pr_url": pr_data.get("html_url"),
            "branch": branch_name,
        }


def upload_to_archive_org(config: VaultConfig, anim_path: Path) -> dict[str, Any]:
    """Upload a single animation + sidecar to Archive.org using internetarchive SDK."""
    if not config.ias3_access_key or not config.ias3_secret_key:
        return {"archived": False, "reason": "IAS3_ACCESS_KEY or IAS3_SECRET_KEY not configured"}

    try:
        import internetarchive as ia  # type: ignore[import-not-found]
    except ImportError:
        return {"archived": False, "reason": "internetarchive package is not installed"}

    entry = build_entry(
        anim_path,
        github_repo=config.github_repo,
        github_branch=config.github_branch,
    )
    item_id = f"{config.ia_item_prefix}-{entry['id']}-{entry['sha256'][:8]}"
    metadata = {
        "title": f"{entry['title']} (ANSI Animation)",
        "creator": entry["author"],
        "mediatype": "texts",
        "collection": config.ia_collection,
        "description": entry.get("description") or f"ANSI text animation archived by ANSI Vault ({entry['format_label']}).",
        "subject": ";".join(["ansi", "ansi-art", "text-animation", entry["encoding"], *entry.get("tags", [])]),
        "date": entry["created_at"],
    }

    files = [str(anim_path)]
    meta_path = anim_path.with_name(f"{anim_path.stem}.meta.json")
    if meta_path.exists():
        files.append(str(meta_path))

    ia.upload(
        item_id,
        files=files,
        metadata=metadata,
        access_key=config.ias3_access_key,
        secret_key=config.ias3_secret_key,
        verify=True,
    )

    archive_url = f"https://archive.org/details/{item_id}"
    archive_download_url = f"https://archive.org/download/{item_id}/{anim_path.name}"

    sidecar = load_sidecar(anim_path)
    sidecar["archive_item_id"] = item_id
    sidecar["archive_url"] = archive_url
    sidecar["archive_download_url"] = archive_download_url
    save_sidecar(anim_path, sidecar)

    return {
        "archived": True,
        "archive_item_id": item_id,
        "archive_url": archive_url,
        "archive_download_url": archive_download_url,
    }


def archive_pending_animations(config: VaultConfig) -> list[dict[str, Any]]:
    """Archive all animations in animations/ that do not yet have an Archive.org URL."""
    results: list[dict[str, Any]] = []
    if not config.animations_dir.exists():
        return results

    for anim_path in sorted(config.animations_dir.iterdir()):
        if not anim_path.is_file() or anim_path.name.endswith(".meta.json"):
            continue
        sidecar = load_sidecar(anim_path)
        if sidecar.get("archive_download_url"):
            continue
        res = upload_to_archive_org(config, anim_path)
        res["file"] = anim_path.name
        results.append(res)

    build_catalog(
        config.animations_dir,
        config.catalog_path,
        github_repo=config.github_repo,
        github_branch=config.github_branch,
    )
    return results
