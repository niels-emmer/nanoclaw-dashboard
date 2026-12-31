from app.config import settings
from app.security import is_allowed_origin


def test_missing_origin_allowed_for_non_browser_clients():
    assert is_allowed_origin(None, "localhost:8000") is True


def test_lan_and_loopback_origins_allowed():
    assert is_allowed_origin("http://localhost:5173", "localhost:5173") is True
    assert is_allowed_origin("http://192.168.101.251:4173", "192.168.101.251:4173") is True
    assert is_allowed_origin("http://office-pc:4173", "office-pc:4173") is True
    assert is_allowed_origin("http://printer.local:3000", "printer.local:3000") is True


def test_public_host_rejected_even_when_host_matches():
    assert is_allowed_origin("http://evil.example", "evil.example") is False
    assert is_allowed_origin("https://attacker.test:444", "attacker.test:444") is False


def test_explicit_allowlist_overrides(monkeypatch):
    monkeypatch.setattr(settings, "allowed_origins", ["https://dash.example.com"])
    assert is_allowed_origin("https://dash.example.com", "internal:8000") is True
    assert is_allowed_origin("http://192.168.1.5:4173", "192.168.1.5:4173") is False
