"""Tests for the FastAPI endpoints."""

from pathlib import Path
import shutil
import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.sauce import build_sauce_record


def test_api_list_and_upload(tmp_path: Path) -> None:
    (tmp_path / "animations").mkdir()
    (tmp_path / "frontend").mkdir()
    (tmp_path / "frontend" / "index.html").write_text("<html><body>OK</body></html>", encoding="utf-8")

    app = create_app(tmp_path)
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    sample_bytes = build_sauce_record(
        b"\x1b[2J\x1b[H\x1b[1;36mTEST ANIM\x1b[0m",
        title="Unit Test Anim",
        author="Tester",
        group="QA",
        ice_color=True,
    )
    upload = client.post(
        "/api/upload",
        files={"file": ("unit-test.ans", sample_bytes, "application/octet-stream")},
        data={"tags": "bbs, test", "baud_rate": "19200"},
    )
    assert upload.status_code == 200
    body = upload.json()
    assert body["status"] == "uploaded"
    anim = body["animation"]
    assert anim["title"] == "Unit Test Anim"
    assert anim["author"] == "Tester"
    assert anim["ice_color"] is True
    assert anim["baud_rate"] == 19200

    listing = client.get("/api/animations", params={"q": "Unit Test"})
    assert listing.status_code == 200
    assert listing.json()["count"] == 1

    raw = client.get(f"/api/animations/{anim['id']}/raw")
    assert raw.status_code == 200
    assert raw.content == sample_bytes


def test_api_rejects_invalid_extension(tmp_path: Path) -> None:
    (tmp_path / "animations").mkdir()
    app = create_app(tmp_path)
    client = TestClient(app)

    resp = client.post(
        "/api/upload",
        files={"file": ("bad.sh", b"#!/bin/sh\necho hi", "text/plain")},
    )
    assert resp.status_code == 400
