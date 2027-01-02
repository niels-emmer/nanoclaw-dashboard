"""Structured logging helpers."""

from __future__ import annotations

import logging
import sys
from typing import Any

import structlog


class StderrProxy:
    """Write to whatever ``sys.stderr`` is at call time.

    Binding ``sys.stderr`` at import time breaks when the stream is swapped or
    closed later (e.g. pytest capture); resolving it per write stays correct.
    """

    def write(self, data: str) -> int:
        return sys.stderr.write(data)

    def flush(self) -> None:
        sys.stderr.flush()


def setup_logging() -> None:
    """Configure structlog for JSON output."""

    timestamper = structlog.processors.TimeStamper(fmt="iso")

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            timestamper,
            structlog.processors.JSONRenderer(),
        ],
        logger_factory=structlog.PrintLoggerFactory(file=StderrProxy()),
        wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
        cache_logger_on_first_use=True,
    )


# Configure once at import time
setup_logging()


def get_logger(*args: Any, **kwargs: Any) -> structlog.stdlib.BoundLogger:
    return structlog.get_logger(*args, **kwargs)
