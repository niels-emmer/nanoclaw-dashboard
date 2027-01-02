"""Small, pure data-shaping helpers shared by live and mock sources."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, Optional


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def normalize_timestamp(value: Optional[str]) -> Optional[str]:
    """Normalize SQLite timestamp strings (nanoclaw mixes naive local and UTC) to UTC ISO."""
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.astimezone()  # naive values are host-local time
    return parsed.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


_TEXT_KEYS = ("text", "prompt", "summary", "message", "content")


def _dig_text(value: Any, depth: int = 0) -> Optional[str]:
    """Find the first human-readable string nested inside JSON envelopes."""
    if depth > 5 or value is None:
        return None
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        if stripped.startswith("{") and stripped.endswith("}"):
            try:
                return _dig_text(json.loads(stripped), depth + 1)
            except (json.JSONDecodeError, TypeError):
                return None
        return stripped
    if isinstance(value, dict):
        for key in _TEXT_KEYS:
            if key in value:
                found = _dig_text(value[key], depth + 1)
                if found:
                    return found
    return None


def extract_text(value: Any) -> str:
    """Unwrap JSON message envelopes ({"text": ...}, {"prompt": ...}) into display text.

    Handles nested nanoclaw envelopes, e.g. pending_* rows whose
    ``message.content`` is itself a JSON string holding ``{"text": ...}``.
    """
    if value is None:
        return ""
    raw = str(value).strip()
    if raw.startswith("{") and raw.endswith("}"):
        try:
            parsed = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            parsed = None
        found = _dig_text(parsed)
        if found:
            return found
    return raw


def summarize(text: Optional[str], limit: int = 200) -> str:
    """Collapse whitespace so a feed row is always one readable line."""
    if not text:
        return ""
    collapsed = " ".join(extract_text(text).split())
    return collapsed if len(collapsed) <= limit else collapsed[: limit - 1] + "…"


def empty_tokens() -> Dict[str, int]:
    return {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0}


def add_tokens(target: Dict[str, int], delta: Dict[str, int]) -> None:
    for key in ("input", "output", "cache_read", "cache_write"):
        target[key] = target.get(key, 0) + int(delta.get(key, 0))
    target["total"] = (
        target["input"] + target["output"] + target["cache_read"] + target["cache_write"]
    )


def tokens_total(tokens: Dict[str, int]) -> int:
    return sum(int(tokens.get(k, 0)) for k in ("input", "output", "cache_read", "cache_write"))


def safe_float(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default
