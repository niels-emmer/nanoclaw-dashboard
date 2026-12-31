"""Read-only access to nanoclaw configuration markdown (for the Operations browser)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Dict, List, Optional

EXCLUDED_DIRS = frozenset(
    {
        ".git",
        "node_modules",
        "venv",
        ".venv",
        "__pycache__",
        "dist",
        "build",
        "data",
        "agent-runner",
        "conversations",
    }
)
MAX_FILES = 600
MAX_DEPTH = 5
MAX_CONTENT = 20_000
ROOT_DOCS = {"AGENTS.md", "CLAUDE.md", "README.md"}


def _allowed_relative(path: str) -> bool:
    if not path or path.startswith("/") or ".." in path.split("/") or not path.endswith(".md"):
        return False
    parts = path.split("/")
    if len(parts) == 1:
        return parts[0] in ROOT_DOCS
    if parts[0] == "groups":
        return len(parts) >= 3 and not any(p in EXCLUDED_DIRS for p in parts[2:])
    if parts[0] == "container":
        return not any(p in EXCLUDED_DIRS for p in parts[1:])
    return False


def collect_config_groups(root: Path) -> List[Dict]:
    groups: Dict[str, Dict] = {}

    def add(group_id: str, label: str, file_path: Path) -> None:
        rel = file_path.relative_to(root).as_posix()
        if not _allowed_relative(rel):
            return
        group = groups.setdefault(group_id, {"id": group_id, "label": label, "files": []})
        if len(group["files"]) >= 200:
            return
        group["files"].append({"path": rel, "name": file_path.name})

    total = 0
    if root.is_dir():
        for doc in ROOT_DOCS:
            candidate = root / doc
            if candidate.is_file():
                add("root", "Install root", candidate)
                total += 1
        for base_id, base_label, skip_children in (
            ("groups", "Agents", None),
            ("container", "Shared runtime", "agent-runner"),
        ):
            base = root / base_id
            if not base.is_dir():
                continue
            for dirpath, dirnames, filenames in os.walk(base):
                rel_dir = Path(dirpath).relative_to(root)
                depth = len(rel_dir.parts)
                dirnames[:] = [
                    d
                    for d in dirnames
                    if d not in EXCLUDED_DIRS and d != skip_children and not d.startswith(".")
                ]
                if depth > MAX_DEPTH or total >= MAX_FILES:
                    dirnames[:] = []
                    continue
                for filename in sorted(filenames):
                    if not filename.endswith(".md"):
                        continue
                    if total >= MAX_FILES:
                        break
                    full = Path(dirpath) / filename
                    if base_id == "groups" and len(rel_dir.parts) >= 2:
                        folder = rel_dir.parts[1]
                        add(f"groups/{folder}", f"Agent · {folder}", full)
                    elif base_id == "groups":
                        add("groups", "Agents", full)
                    else:
                        add("container", base_label, full)
                    total += 1

    def sort_key(group: Dict) -> tuple:
        order = {"groups": 0, "container": 1, "root": 2}
        gid = group["id"]
        top = gid.split("/")[0]
        return (order.get(top, 3), gid == "groups", group["label"].lower())

    return sorted(groups.values(), key=sort_key)


def read_config_file(root: Path, rel_path: str) -> Optional[Dict]:
    if not _allowed_relative(rel_path):
        return None
    resolved_root = root.resolve()
    candidate = (resolved_root / rel_path).resolve()
    if not candidate.is_relative_to(resolved_root) or not candidate.is_file():
        return None
    try:
        content = candidate.read_text(encoding="utf-8", errors="replace")[:MAX_CONTENT]
    except OSError:
        return None
    return {"path": rel_path, "name": candidate.name, "content": content}


MOCK_CONFIG_GROUPS: List[Dict] = [
    {
        "id": "groups/assistant",
        "label": "Agent · assistant",
        "files": [
            {"path": "groups/assistant/instructions.prepend.md", "name": "instructions.prepend.md"},
            {"path": "groups/assistant/memory/README.md", "name": "README.md"},
        ],
    },
    {
        "id": "container",
        "label": "Shared runtime",
        "files": [{"path": "container/CLAUDE.md", "name": "CLAUDE.md"}],
    },
    {"id": "root", "label": "Install root", "files": [{"path": "AGENTS.md", "name": "AGENTS.md"}]},
]

MOCK_CONFIG_FILES: Dict[str, str] = {
    "groups/assistant/instructions.prepend.md": (
        "# Assistant\n\nYou are the primary human-facing agent. Route specialist work "
        "to the connected agents and summarize results back to the user.\n"
    ),
    "groups/assistant/memory/README.md": (
        "# Memory map\n\n- preferences.md — durable user preferences\n- projects.md — active initiatives\n"
    ),
    "container/CLAUDE.md": "# Shared runtime\n\nCommon instructions mounted into every agent container.\n",
    "AGENTS.md": "# NanoClaw\n\nThis is demo configuration shown by the mock source.\n",
}
