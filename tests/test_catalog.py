"""Tests for catalog building, encoding detection, and upload validation."""

from pathlib import Path
import pytest

from backend.catalog import (
    build_catalog,
    detect_encoding,
    detect_playback_mode,
    validate_animation_bytes,
)
from backend.sauce import build_sauce_record


def test_detect_encoding_cp437_vs_utf8() -> None:
    cp437_payload = build_sauce_record("░▒▓█".encode("cp437"), title="DOS Art")
    assert detect_encoding("demo.ans", cp437_payload, has_sauce=True) == "cp437"

    utf8_payload = "\x1b[38;2;0;255;128m✨█▓▒░\x1b[0m".encode("utf-8")
    assert detect_encoding("demo.ansi", utf8_payload, has_sauce=False) == "utf-8"
    assert detect_encoding("demo.txt", utf8_payload, has_sauce=False) == "utf-8"


def test_detect_playback_mode_frames() -> None:
    framed = (b"\x1b[2J\x1b[Hframe1" * 4)
    mode, _, fps = detect_playback_mode(framed, "utf-8")
    assert mode == "frames"
    assert fps == 12

    home_framed = b"\x1b[H\x1b[Jframe1\n" + (b"\x1b[Hframe2\n" * 4)
    mode_cp437, _, fps_cp437 = detect_playback_mode(home_framed, "cp437")
    assert mode_cp437 == "frames"
    assert fps_cp437 == 12


def test_validate_animation_bytes_rejects_bad_extensions_and_empty() -> None:
    with pytest.raises(ValueError, match="Unsupported file extension"):
        validate_animation_bytes("evil.exe", b"MZ...")

    with pytest.raises(ValueError, match="empty"):
        validate_animation_bytes("empty.ans", b"")

    with pytest.raises(ValueError, match="exceeds maximum"):
        validate_animation_bytes("big.ans", b"A" * 200, max_bytes=100)


def test_build_catalog_indexes_files(tmp_path: Path) -> None:
    anims = tmp_path / "animations"
    anims.mkdir()
    (anims / "hello.ans").write_bytes(build_sauce_record(b"\x1b[1;32mHI\x1b[0m", title="Hello"))
    (anims / "neon.ansi").write_text("\x1b[38;2;10;20;30m██\x1b[0m", encoding="utf-8")

    catalog_path = tmp_path / "catalog.json"
    catalog = build_catalog(anims, catalog_path, github_repo="user/repo")

    assert catalog["count"] == 2
    assert catalog_path.exists()
    ids = {item["id"]: item for item in catalog["animations"]}
    assert ids["hello"]["encoding"] == "cp437"
    assert ids["hello"]["github_raw_url"] == "https://raw.githubusercontent.com/user/repo/main/animations/hello.ans"
    assert ids["neon"]["encoding"] == "utf-8"
