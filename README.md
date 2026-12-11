# ANSI Vault

A community archive and CRT web player for **Classic DOS CP437 ANSI animations** (`.ans`, `.ice`, `.asc` with SAUCE00 metadata & modem baud-rate playback) and **Modern UTF-8 ANSI animations** (`.ansi`, `.utf8ans`, `.txt` with 24-bit TrueColor & frame-based playback).

Every uploaded animation lives in the Git repository (`animations/`) and can be automatically mirrored to **Archive.org** via GitHub Actions while the frontend runs either via the **Python FastAPI** backend or as a static **GitHub Pages** site.

## Features

- **Dual ANSI Engine (`frontend/js/ansi-player.js`)**:
  - **Classic DOS CP437**: Full 256-glyph CP437 table, authentic IBM VGA 16-color palette, `SAUCE00` + `COMNT` parsing, iCE color (16 background colors), and simulated modem baud rates (`300` bps to `115.2k` bps or Instant).
  - **Modern UTF-8 ANSI**: Full Unicode glyphs, 256-color (`38;5;n`) and 24-bit TrueColor (`38;2;r;g;b`), and frame-based (`\x1b[2J\x1b[H` or `---FRAME---`) FPS playback.
  - **CRT Controls**: Play/pause, timeline scrubber, loop, 80/132 column toggle, scanlines toggle, plain-text copy, PNG snapshot export, and drag-and-drop local playback.
- **FastAPI Backend (`backend/`)**:
  - `GET /api/animations` with search and format/mode filtering.
  - `POST /api/upload` with validation, SAUCE auto-extraction, sidecar `.meta.json` creation, automatic `catalog.json` rebuild, optional GitHub Pull Request creation, and optional immediate Archive.org mirroring.
- **GitHub + Archive.org Automation (`.github/workflows/`)**:
  - `validate-and-catalog.yml`: Validates uploads, runs tests, and rebuilds `catalog.json` on `main`.
  - `archive-to-ia.yml`: Uploads newly merged animations to Archive.org using `IAS3_ACCESS_KEY` / `IAS3_SECRET_KEY` and writes `archive_url` + `archive_download_url` back to `catalog.json`.
  - `deploy-pages.yml`: Publishes `frontend/`, `animations/`, and `catalog.json` to GitHub Pages.

## Quick Start (Local FastAPI Server)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

uvicorn backend.main:app --reload
```

Then open [http://127.0.0.1:8000](http://127.0.0.1:8000).

## Configuring GitHub & Archive.org

Copy `.env.example` to `.env` (for local FastAPI integration) or configure **Repository Secrets** in GitHub Settings → Secrets and variables → Actions:

- `IAS3_ACCESS_KEY` & `IAS3_SECRET_KEY`: Obtained from [https://archive.org/account/s3.php](https://archive.org/account/s3.php). Enables automatic permanent mirroring to Archive.org.
- `IA_COLLECTION` (optional GitHub variable): Target Archive.org collection (defaults to `opensource_media`).
- `GITHUB_TOKEN` & `GITHUB_REPO` (optional for FastAPI server): Allows the upload form to open Pull Requests directly against your repo.

## CLI Maintenance Commands

```bash
# Validate all files in animations/
python -m backend.cli validate

# Rebuild catalog.json
python -m backend.cli catalog

# Archive unarchived items to Archive.org
python -m backend.cli archive
```

## Running Tests

```bash
pytest -v
```
