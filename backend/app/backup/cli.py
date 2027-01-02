"""Host-side backup/restore CLI for nanoclaw config.

Run from the backend virtualenv on the nanoclaw host (read access to the
nanoclaw checkout, write access to the backup folder):

    python -m app.backup.cli create --root ~/nanoclaw --backup-dir ~/nanoclaw-backups \
        --categories agents,memory

Nothing here is exposed over HTTP.
"""

from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
from pathlib import Path
from typing import List, Optional

from .archive import create_backup, list_backups, resolve_backup
from .manifest import CATEGORIES, CATEGORY_LABELS
from .restore import compute_plan, plan_to_text


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m app.backup.cli", description=__doc__)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--root", default=os.environ.get("NANOCLAW_ROOT", str(Path.home() / "nanoclaw")))
    common.add_argument(
        "--backup-dir",
        default=os.environ.get("NANOCLAW_BACKUP_DIR", str(Path.home() / "nanoclaw-backups")),
    )
    sub = parser.add_subparsers(dest="command", required=True)

    create = sub.add_parser("create", parents=[common], help="create a backup archive + restore script")
    create.add_argument("--categories", required=True, help="comma-separated: " + ", ".join(CATEGORIES))
    create.add_argument("--agent-id", action="append", default=None)
    create.add_argument("--orchestrator-hint", default=None)
    create.add_argument(
        "--passphrase-env",
        default="NANOCLAW_BACKUP_PASSPHRASE",
        help="env var holding the passphrase for the env category (prompted when unset)",
    )

    sub.add_parser("list", parents=[common], help="list existing backups, newest first")

    plan = sub.add_parser("plan", parents=[common], help="dry-run restore plan for a backup")
    plan.add_argument("backup_id")

    script = sub.add_parser("restore-script", parents=[common], help="print the host-side restore script for a backup")
    script.add_argument("backup_id")
    script.add_argument("--output", default=None, help="write to this path instead of stdout")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    import logging

    import structlog

    from ..logging import StderrProxy

    structlog.configure(
        logger_factory=structlog.PrintLoggerFactory(file=StderrProxy()),
        wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING),
        cache_logger_on_first_use=False,
    )
    args = _parser().parse_args(argv)
    root = Path(args.root).expanduser()
    backup_dir = Path(args.backup_dir).expanduser()

    if args.command == "create":
        categories = [c.strip() for c in args.categories.split(",") if c.strip()]
        for category in categories:
            if category not in CATEGORY_LABELS:
                print(f"error: unknown category {category!r}; valid: {', '.join(CATEGORIES)}", file=sys.stderr)
                return 2
        passphrase = None
        if "env" in categories:
            passphrase = os.environ.get(args.passphrase_env or "")
            if not passphrase:
                if not sys.stdin.isatty():
                    print(
                        f"error: env category needs {args.passphrase_env} or an interactive terminal",
                        file=sys.stderr,
                    )
                    return 2
                passphrase = getpass.getpass("Backup passphrase for .env: ")
                if not passphrase:
                    print("error: passphrase must not be empty", file=sys.stderr)
                    return 2
        try:
            result = create_backup(
                backup_dir=backup_dir,
                root=root,
                categories=categories,
                agent_ids=args.agent_id,
                passphrase=passphrase,
                orchestrator_hint=args.orchestrator_hint,
            )
        except (ValueError, FileNotFoundError) as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        print(json.dumps(result, indent=2))
        return 0

    if args.command == "list":
        print(json.dumps({"backups": list_backups(backup_dir)}, indent=2))
        return 0

    if args.command == "plan":
        try:
            plan = compute_plan(backup_dir, args.backup_id, root)
        except (ValueError, FileNotFoundError) as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        print(plan_to_text(plan))
        return 0

    if args.command == "restore-script":
        try:
            resolve_backup(backup_dir, args.backup_id)
        except FileNotFoundError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 1
        script_path = backup_dir / f"{args.backup_id}.sh"
        if not script_path.is_file():
            print(f"error: restore script not found: {script_path}", file=sys.stderr)
            return 1
        content = script_path.read_text(encoding="utf-8")
        if args.output:
            out = Path(args.output).expanduser()
            out.write_text(content, encoding="utf-8")
            out.chmod(0o755)
            print(str(out))
        else:
            print(content, end="")
        return 0

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
