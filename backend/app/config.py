"""Application settings loaded from environment variables prefixed NANOCLAW_."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal, Optional

from pydantic import Field, field_validator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    EnvSettingsSource,
    SettingsConfigDict,
)


class LenientEnvSource(EnvSettingsSource):
    """Env source that falls back to raw strings when JSON parsing fails."""

    def decode_complex_value(self, field_name, field, value):  # type: ignore[override]
        if isinstance(value, str):
            try:
                return json.loads(value)
            except json.JSONDecodeError:
                return value
        return super().decode_complex_value(field_name, field, value)


class LenientDotEnvSource(DotEnvSettingsSource):
    def decode_complex_value(self, field_name, field, value):  # type: ignore[override]
        if isinstance(value, str):
            try:
                return json.loads(value)
            except json.JSONDecodeError:
                return value
        return super().decode_complex_value(field_name, field, value)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="NANOCLAW_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        env_ignore_empty=True,
    )

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls,
        init_settings,
        env_settings,
        dotenv_settings,
        file_secret_settings,
    ):
        return (
            init_settings,
            LenientEnvSource(settings_cls),
            LenientDotEnvSource(settings_cls),
            file_secret_settings,
        )

    app_name: str = Field(default="Nanoclaw Dashboard Backend")
    enabled: bool = Field(default=False)
    root: str = Field(default=str(Path.home() / "nanoclaw"))
    mock_profile: Literal["default", "demo"] = Field(default="default")
    poll_interval_ms: int = Field(default=1000, ge=200, le=10_000)
    backup_stale_days: int = Field(default=7, ge=1)
    max_clients: int = Field(default=50, ge=1)
    event_buffer_size: int = Field(default=100, ge=0, le=500)
    allowed_origins: list[str] = Field(default_factory=list)
    pricing_file: Optional[str] = Field(default=None)
    logs_file: Optional[str] = Field(default=None)
    # Dashboard-owned UI state (aliases + theme). Unset = disabled (client-only).
    state_file: Optional[str] = Field(default=None)

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _parse_origins(cls, value: object) -> object:
        if isinstance(value, str):
            items = [item.strip().rstrip("/") for item in value.split(",") if item.strip()]
            return items
        return value

    @property
    def root_path(self) -> Path:
        return Path(self.root).expanduser()

    @property
    def logs_path(self) -> Path:
        if self.logs_file:
            return Path(self.logs_file).expanduser()
        return self.root_path / "logs" / "nanoclaw.log"


settings = Settings()
