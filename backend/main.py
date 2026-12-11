"""FastAPI application for ANSI Vault."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from backend.catalog import build_catalog
from backend.storage import (
    VaultConfig,
    store_upload,
    submit_to_github_pr,
    upload_to_archive_org,
)


def create_app(root_dir: Path | None = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    config = VaultConfig.from_env(root_dir)
    config.animations_dir.mkdir(parents=True, exist_ok=True)
    if not config.catalog_path.exists():
        build_catalog(
            config.animations_dir,
            config.catalog_path,
            github_repo=config.github_repo,
            github_branch=config.github_branch,
        )

    app = FastAPI(
        title="ANSI Vault API",
        description="Community archive and player for Classic DOS & Modern UTF-8 ANSI animations.",
        version="1.0.0",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def _load_catalog() -> dict[str, Any]:
        if not config.catalog_path.exists():
            return build_catalog(
                config.animations_dir,
                config.catalog_path,
                github_repo=config.github_repo,
                github_branch=config.github_branch,
            )
        return json.loads(config.catalog_path.read_text(encoding="utf-8"))

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        catalog = _load_catalog()
        return {
            "status": "ok",
            "mode": "fastapi",
            "count": catalog.get("count", 0),
            "github_configured": bool(config.github_token and config.github_repo),
            "archive_org_configured": bool(config.ias3_access_key and config.ias3_secret_key),
        }

    @app.get("/api/animations")
    def list_animations(
        q: str = Query(default="", description="Search title, author, group, or tags"),
        encoding: str = Query(default="", description="Filter by 'cp437' or 'utf-8'"),
        mode: str = Query(default="", description="Filter by 'stream' or 'frames'"),
        tag: str = Query(default="", description="Filter by tag"),
    ) -> dict[str, Any]:
        catalog = _load_catalog()
        items = catalog.get("animations", [])
        query = q.strip().lower()
        tag_filter = tag.strip().lower()

        filtered = []
        for item in items:
            if encoding and item.get("encoding") != encoding:
                continue
            if mode and item.get("playback_mode") != mode:
                continue
            if tag_filter and tag_filter not in [t.lower() for t in item.get("tags", [])]:
                continue
            if query:
                haystack = " ".join(
                    [
                        item.get("title", ""),
                        item.get("author", ""),
                        item.get("group", ""),
                        item.get("description", ""),
                        " ".join(item.get("tags", [])),
                    ]
                ).lower()
                if query not in haystack:
                    continue
            filtered.append(item)

        return {
            "version": catalog.get("version", 1),
            "generated_at": catalog.get("generated_at"),
            "count": len(filtered),
            "animations": filtered,
        }

    @app.get("/api/animations/{anim_id}")
    def get_animation(anim_id: str) -> dict[str, Any]:
        catalog = _load_catalog()
        for item in catalog.get("animations", []):
            if item.get("id") == anim_id:
                return item
        raise HTTPException(status_code=404, detail="Animation not found")

    @app.get("/api/animations/{anim_id}/raw")
    def get_animation_raw(anim_id: str) -> Response:
        item = get_animation(anim_id)
        local_file = config.root_dir / item["path"]
        if local_file.exists():
            return FileResponse(local_file, media_type="application/octet-stream", filename=item["filename"])
        if item.get("archive_download_url"):
            return RedirectResponse(item["archive_download_url"])
        if item.get("github_raw_url"):
            return RedirectResponse(item["github_raw_url"])
        raise HTTPException(status_code=404, detail="Animation file missing")

    @app.post("/api/catalog/rebuild")
    def rebuild_catalog() -> dict[str, Any]:
        return build_catalog(
            config.animations_dir,
            config.catalog_path,
            github_repo=config.github_repo,
            github_branch=config.github_branch,
        )

    @app.post("/api/upload")
    async def upload_animation(
        file: UploadFile = File(...),
        title: str = Form(default=""),
        author: str = Form(default=""),
        group: str = Form(default=""),
        description: str = Form(default=""),
        encoding: str = Form(default=""),
        playback_mode: str = Form(default=""),
        baud_rate: int | None = Form(default=None),
        fps: int | None = Form(default=None),
        ice_color: bool | None = Form(default=None),
        tags: str = Form(default=""),
        submit_github_pr: bool = Form(default=False),
        archive_to_ia: bool = Form(default=False),
    ) -> dict[str, Any]:
        raw_bytes = await file.read()
        tag_list = [t.strip() for t in tags.split(",") if t.strip()]
        try:
            entry = store_upload(
                config,
                filename=file.filename or "upload.ans",
                raw_bytes=raw_bytes,
                title=title,
                author=author,
                group=group,
                description=description,
                encoding=encoding,
                playback_mode=playback_mode,
                baud_rate=baud_rate,
                fps=fps,
                ice_color=ice_color,
                tags=tag_list,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        anim_path = config.root_dir / entry["path"]
        github_result = None
        archive_result = None

        if submit_github_pr:
            try:
                github_result = await submit_to_github_pr(config, anim_path=anim_path, entry=entry)
            except Exception as exc:  # pragma: no cover - network dependent
                github_result = {"submitted": False, "error": str(exc)}

        if archive_to_ia:
            try:
                archive_result = upload_to_archive_org(config, anim_path)
                if archive_result.get("archived"):
                    build_catalog(
                        config.animations_dir,
                        config.catalog_path,
                        github_repo=config.github_repo,
                        github_branch=config.github_branch,
                    )
                    entry = get_animation(entry["id"])
            except Exception as exc:  # pragma: no cover - network dependent
                archive_result = {"archived": False, "error": str(exc)}

        return {
            "status": "uploaded",
            "animation": entry,
            "github": github_result,
            "archive_org": archive_result,
        }

    @app.get("/catalog.json")
    def serve_catalog_json() -> FileResponse:
        if not config.catalog_path.exists():
            build_catalog(
                config.animations_dir,
                config.catalog_path,
                github_repo=config.github_repo,
                github_branch=config.github_branch,
            )
        return FileResponse(config.catalog_path, media_type="application/json")

    app.mount("/animations", StaticFiles(directory=str(config.animations_dir)), name="animations")
    if config.frontend_dir.exists():
        app.mount("/", StaticFiles(directory=str(config.frontend_dir), html=True), name="frontend")

    return app


app = create_app()
