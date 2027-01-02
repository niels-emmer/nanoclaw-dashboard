"""Contract tests: backend wire fields exist in frontend types.ts."""

import re
from pathlib import Path

from app.models import (
    ActivityEvent,
    AgentMessage,
    AgentSnapshot,
    Alert,
    DashboardSnapshot,
    DeliverySummary,
    ExposureSummary,
    InstanceInfo,
    LogLine,
    PendingDecision,
    SCHEMA_VERSION,
    SourceStatus,
    SystemHealth,
    TokenTotals,
    UnregisteredSender,
)


def test_schema_version():
    assert SCHEMA_VERSION == "1.7.0"


def test_frontend_types_match_backend_schema():
    types_file = Path(__file__).parent.parent.parent / "frontend" / "src" / "lib" / "types.ts"
    assert types_file.exists(), f"missing {types_file}"
    content = types_file.read_text(encoding="utf-8")
    assert f"'{SCHEMA_VERSION}'" in content or f'"{SCHEMA_VERSION}"' in content
    for model in (
        DashboardSnapshot,
        AgentSnapshot,
        ActivityEvent,
        Alert,
        SourceStatus,
        TokenTotals,
        LogLine,
        AgentMessage,
        PendingDecision,
        ExposureSummary,
        DeliverySummary,
        InstanceInfo,
        SystemHealth,
        UnregisteredSender,
    ):
        for field_name in model.model_fields:
            assert re.search(rf"\b{field_name}\??:\s", content), f"{model.__name__}.{field_name} missing in types.ts"
