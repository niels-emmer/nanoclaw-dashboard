"""Host-level dashboard UI state (aliases, theme, dismissed notices) in a JSON file.

This is the dashboard's own run-state, not NanoClaw data: the NanoClaw mount
stays read-only. Storage is opt-in via ``NANOCLAW_STATE_FILE``; when unset the
endpoints report ``enabled: false`` and the frontend falls back to its
per-browser localStorage cache.
"""

from __future__ import annotations

import os
import tempfile
import threading
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .config import settings
from .logging import get_logger

log = get_logger(__name__)

Theme = Literal["light", "dark", "system"]

MAX_ALIASES = 200
MAX_ALIAS_TARGET = 200
MAX_ALIAS_LABEL = 120
MAX_DISMISSED_ALERTS = 100
MAX_ALERT_ID = 120
MAX_STATE_BYTES = 64 * 1024


class UiStateError(RuntimeError):
    """State storage is disabled or the file cannot be written."""


def _clean_aliases(value: dict[str, str]) -> dict[str, str]:
    if len(value) > MAX_ALIASES:
        raise ValueError(f"at most {MAX_ALIASES} aliases")
    cleaned: dict[str, str] = {}
    for target, alias in value.items():
        if not target or not target.strip() or len(target) > MAX_ALIAS_TARGET:
            raise ValueError(f"alias target must be 1-{MAX_ALIAS_TARGET} characters")
        label = alias.strip()
        if not label or len(label) > MAX_ALIAS_LABEL:
            raise ValueError(f"alias label must be 1-{MAX_ALIAS_LABEL} characters")
        cleaned[target] = label
    return cleaned


def _clean_dismissed_alerts(value: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in value:
        if not isinstance(raw, str):
            raise ValueError("alert id must be a string")
        alert_id = raw.strip()
        if not alert_id or len(alert_id) > MAX_ALERT_ID:
            raise ValueError(f"alert id must be 1-{MAX_ALERT_ID} characters")
        if alert_id in seen:
            continue
        seen.add(alert_id)
        cleaned.append(alert_id)
    if len(cleaned) > MAX_DISMISSED_ALERTS:
        raise ValueError(f"at most {MAX_DISMISSED_ALERTS} dismissed alerts")
    return cleaned


class UiState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    aliases: dict[str, str] = Field(default_factory=dict)
    theme: Theme | None = None
    dismissed_alerts: list[str] = Field(default_factory=list)

    @field_validator("aliases")
    @classmethod
    def _validate_aliases(cls, value: dict[str, str]) -> dict[str, str]:
        return _clean_aliases(value)

    @field_validator("dismissed_alerts")
    @classmethod
    def _validate_dismissed_alerts(cls, value: list[str]) -> list[str]:
        return _clean_dismissed_alerts(value)


class UiStatePatch(BaseModel):
    """Partial update: only fields present in the body are changed."""

    model_config = ConfigDict(extra="forbid")

    aliases: dict[str, str] | None = None
    theme: Theme | None = None
    dismissed_alerts: list[str] | None = None

    @field_validator("aliases")
    @classmethod
    def _validate_aliases(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        return None if value is None else _clean_aliases(value)

    @field_validator("dismissed_alerts")
    @classmethod
    def _validate_dismissed_alerts(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else _clean_dismissed_alerts(value)


class UiStateStore:
    """Read/modify/write the state file atomically, serialised by a lock."""

    _lock = threading.Lock()

    @property
    def path(self) -> Path | None:
        raw = settings.state_file
        return Path(raw).expanduser() if raw else None

    @property
    def enabled(self) -> bool:
        return self.path is not None

    def load(self) -> UiState:
        path = self.path
        if path is None:
            return UiState()
        try:
            raw = path.read_text(encoding="utf-8")
            if len(raw.encode("utf-8")) > MAX_STATE_BYTES:
                log.warning("ui_state_too_large", path=str(path))
                return UiState()
            return UiState.model_validate_json(raw)
        except FileNotFoundError:
            return UiState()
        except (OSError, ValueError) as exc:
            log.warning("ui_state_unreadable", path=str(path), error=str(exc))
            return UiState()

    def apply(self, patch: UiStatePatch) -> UiState:
        path = self.path
        if path is None:
            raise UiStateError("ui state storage is not configured")
        with self._lock:
            data = self.load().model_dump()
            if "aliases" in patch.model_fields_set:
                data["aliases"] = patch.aliases or {}
            if "theme" in patch.model_fields_set:
                data["theme"] = patch.theme
            if "dismissed_alerts" in patch.model_fields_set:
                data["dismissed_alerts"] = patch.dismissed_alerts or []
            updated = UiState.model_validate(data)
            payload = updated.model_dump_json()
            if len(payload.encode("utf-8")) > MAX_STATE_BYTES:
                raise UiStateError("ui state exceeds size limit")
            try:
                self._write(path, payload)
            except OSError as exc:
                log.error("ui_state_write_failed", path=str(path), error=str(exc))
                raise UiStateError("ui state storage is not writable") from exc
            return updated

    @staticmethod
    def _write(path: Path, payload: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".ui-state-", dir=str(path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(tmp, 0o600)
            os.replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
