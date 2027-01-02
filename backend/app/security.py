"""Shared request-security helpers: strict origin validation for HTTP and WS."""

from __future__ import annotations

import ipaddress
from urllib.parse import urlparse

from .config import settings


def _is_lan_host(hostname: str) -> bool:
    name = hostname.lower().rstrip(".")
    if name in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return True
    if name.endswith(".local") or "." not in name:
        return True
    try:
        ip = ipaddress.ip_address(name)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False


def is_allowed_origin(origin: str | None, host_header: str | None = None) -> bool:
    """Allow same-host LAN origins and explicit NANOCLAW_ALLOWED_ORIGINS only.

    Non-browser clients (no Origin header) are allowed: the only write route
    (``PATCH /api/ui-state``) stores the dashboard's own UI preferences, and
    cross-origin browser writes always carry an ``Origin`` that is checked
    here (plus a JSON-only content-type requirement). Public hostnames are
    rejected even when Origin equals Host, which blocks DNS-rebinding pages.
    """
    if not origin:
        return True
    try:
        parsed = urlparse(origin)
        hostname = (parsed.hostname or "").lower()
        if not hostname:
            return False
        normalized = origin.rstrip("/")

        if settings.allowed_origins:
            allowed = {o.rstrip("/").lower() for o in settings.allowed_origins}
            if normalized.lower() in allowed or hostname in allowed:
                return True
            return False

        if _is_lan_host(hostname):
            return True

        if host_header:
            request_host = host_header.split(":")[0].lower()
            if hostname == request_host and _is_lan_host(hostname):
                return True
        return False
    except Exception:
        return False
