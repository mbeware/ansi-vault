"""CLI commands for validating animations, rebuilding catalog.json, and archiving to Archive.org."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from backend.catalog import ALLOWED_EXTENSIONS, build_catalog, validate_animation_bytes
from backend.storage import VaultConfig, archive_pending_animations


def cmd_validate(config: VaultConfig) -> int:
    """Validate all animation files inside animations/."""
    if not config.animations_dir.exists():
        print("No animations directory found.", file=sys.stderr)
        return 1

    checked = 0
    errors = 0
    for path in sorted(config.animations_dir.iterdir()):
        if not path.is_file() or path.name.endswith(".meta.json"):
            continue
        if path.suffix.lower() not in ALLOWED_EXTENSIONS:
            print(f"ERROR: Unsupported file in animations/: {path.name}", file=sys.stderr)
            errors += 1
            continue
        try:
            validate_animation_bytes(path.name, path.read_bytes(), max_bytes=config.max_upload_bytes)
            checked += 1
        except ValueError as exc:
            print(f"ERROR: {path.name}: {exc}", file=sys.stderr)
            errors += 1

    print(f"Validated {checked} animation(s) with {errors} error(s).")
    return 1 if errors else 0


def cmd_catalog(config: VaultConfig) -> int:
    """Rebuild catalog.json from animations/."""
    catalog = build_catalog(
        config.animations_dir,
        config.catalog_path,
        github_repo=config.github_repo,
        github_branch=config.github_branch,
    )
    print(f"Wrote {config.catalog_path} with {catalog['count']} animation(s).")
    return 0


def cmd_archive(config: VaultConfig) -> int:
    """Upload unarchived animations to Archive.org and refresh catalog.json."""
    results = archive_pending_animations(config)
    print(json.dumps(results, indent=2))
    failed = [r for r in results if not r.get("archived")]
    return 1 if failed else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ANSI Vault maintenance CLI")
    parser.add_argument(
        "command",
        choices=["validate", "catalog", "archive"],
        help="Action to perform",
    )
    parser.add_argument(
        "--root",
        type=Path,
        default=None,
        help="Repository root directory",
    )
    args = parser.parse_args(argv)
    config = VaultConfig.from_env(args.root)

    if args.command == "validate":
        return cmd_validate(config)
    if args.command == "catalog":
        return cmd_catalog(config)
    return cmd_archive(config)


if __name__ == "__main__":
    raise SystemExit(main())
