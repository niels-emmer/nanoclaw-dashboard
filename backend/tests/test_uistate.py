import json
import os

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.uistate import UiState, UiStatePatch, UiStateStore, _clean_aliases


@pytest.fixture
def state_path(tmp_path, monkeypatch):
    path = tmp_path / "state" / "ui-state.json"
    monkeypatch.setattr(settings, "state_file", str(path))
    return path


def test_disabled_without_state_file(monkeypatch):
    monkeypatch.setattr(settings, "state_file", None)
    client = TestClient(app)
    resp = client.get("/api/ui-state")
    assert resp.status_code == 200
    assert resp.json() == {"enabled": False, "aliases": {}, "theme": None, "dismissed_alerts": []}
    patch = client.patch("/api/ui-state", json={"theme": "light"})
    assert patch.status_code == 503


def test_patch_round_trip_and_file_format(state_path):
    client = TestClient(app)
    resp = client.patch("/api/ui-state", json={"aliases": {"Check email": "  Email check  "}})
    assert resp.status_code == 200
    assert resp.json() == {
        "enabled": True,
        "aliases": {"Check email": "Email check"},
        "theme": None,
        "dismissed_alerts": [],
    }

    stored = json.loads(state_path.read_text("utf-8"))
    assert stored == {"aliases": {"Check email": "Email check"}, "theme": None, "dismissed_alerts": []}
    assert (os.stat(state_path).st_mode & 0o777) == 0o600

    assert client.get("/api/ui-state").json() == {
        "enabled": True,
        "aliases": {"Check email": "Email check"},
        "theme": None,
        "dismissed_alerts": [],
    }


def test_partial_patches_preserve_other_fields(state_path):
    client = TestClient(app)
    client.patch("/api/ui-state", json={"aliases": {"A": "B"}})
    body = client.patch("/api/ui-state", json={"theme": "dark"}).json()
    assert body == {"enabled": True, "aliases": {"A": "B"}, "theme": "dark", "dismissed_alerts": []}

    body = client.patch("/api/ui-state", json={"aliases": {}}).json()
    assert body == {"enabled": True, "aliases": {}, "theme": "dark", "dismissed_alerts": []}

    body = client.patch("/api/ui-state", json={"theme": None}).json()
    assert body == {"enabled": True, "aliases": {}, "theme": None, "dismissed_alerts": []}


def test_validation_rejects_bad_payloads(state_path):
    client = TestClient(app)
    assert client.patch("/api/ui-state", json={"bogus": 1}).status_code == 422
    assert client.patch("/api/ui-state", json={"theme": "neon"}).status_code == 422
    assert client.patch("/api/ui-state", json={"aliases": {"x": "   "}}).status_code == 422
    assert client.patch("/api/ui-state", json={"aliases": {"x": "y" * 121}}).status_code == 422
    assert client.patch("/api/ui-state", json={"aliases": {"": "y"}}).status_code == 422
    assert client.patch("/api/ui-state", json={"aliases": {"k" * 201: "y"}}).status_code == 422
    too_many = {f"k{i}": "v" for i in range(201)}
    assert client.patch("/api/ui-state", json={"aliases": too_many}).status_code == 422
    assert not state_path.exists()
    assert _clean_aliases({"Pad": " Padded "}) == {"Pad": "Padded"}


def test_write_requires_json_content_type(state_path):
    client = TestClient(app)
    resp = client.patch("/api/ui-state", content="{}", headers={"content-type": "text/plain"})
    assert resp.status_code == 415
    resp = client.patch(
        "/api/ui-state",
        content="theme=light",
        headers={"content-type": "application/x-www-form-urlencoded"},
    )
    assert resp.status_code == 415


def test_origin_checked_on_read_and_write(state_path):
    client = TestClient(app)
    evil = {"origin": "http://evil.example"}
    assert client.get("/api/ui-state", headers=evil).status_code == 403
    assert client.patch("/api/ui-state", json={"theme": "light"}, headers=evil).status_code == 403

    lan = {"origin": "http://192.168.101.251:4173"}
    assert client.patch("/api/ui-state", json={"theme": "light"}, headers=lan).status_code == 200


def test_corrupt_file_reads_as_defaults_and_is_replaced(state_path):
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text("{not json", encoding="utf-8")
    client = TestClient(app)
    assert client.get("/api/ui-state").json() == {"enabled": True, "aliases": {}, "theme": None, "dismissed_alerts": []}
    body = client.patch("/api/ui-state", json={"theme": "system"}).json()
    assert body == {"enabled": True, "aliases": {}, "theme": "system", "dismissed_alerts": []}


def test_unwritable_path_returns_503(tmp_path, monkeypatch):
    blocker = tmp_path / "blocker"
    blocker.write_text("file, not a directory", encoding="utf-8")
    monkeypatch.setattr(settings, "state_file", str(blocker / "ui-state.json"))
    client = TestClient(app)
    assert client.patch("/api/ui-state", json={"theme": "light"}).status_code == 503


def test_store_ignores_oversized_file(tmp_path, monkeypatch):
    path = tmp_path / "ui-state.json"
    path.write_text(json.dumps({"aliases": {"A": "B"}}) + " " * (64 * 1024), encoding="utf-8")
    monkeypatch.setattr(settings, "state_file", str(path))
    store = UiStateStore()
    assert store.load() == UiState()
    assert store.apply(UiStatePatch(theme="light")).theme == "light"


def test_dismissed_alerts_round_trip_and_partial_preserve(state_path):
    client = TestClient(app)
    body = client.patch(
        "/api/ui-state",
        json={"dismissed_alerts": [" pending-decisions ", "pending-decisions", "unregistered-senders"]},
    ).json()
    assert body == {
        "enabled": True,
        "aliases": {},
        "theme": None,
        "dismissed_alerts": ["pending-decisions", "unregistered-senders"],
    }
    assert json.loads(state_path.read_text("utf-8"))["dismissed_alerts"] == [
        "pending-decisions",
        "unregistered-senders",
    ]

    body = client.patch("/api/ui-state", json={"theme": "dark"}).json()
    assert body["theme"] == "dark"
    assert body["dismissed_alerts"] == ["pending-decisions", "unregistered-senders"]

    body = client.patch("/api/ui-state", json={"dismissed_alerts": []}).json()
    assert body["dismissed_alerts"] == []
    assert json.loads(state_path.read_text("utf-8"))["dismissed_alerts"] == []


def test_dismissed_alerts_validation(state_path):
    client = TestClient(app)
    assert client.patch("/api/ui-state", json={"dismissed_alerts": [""]}).status_code == 422
    assert client.patch("/api/ui-state", json={"dismissed_alerts": ["   "]}).status_code == 422
    assert client.patch("/api/ui-state", json={"dismissed_alerts": ["x" * 121]}).status_code == 422
    assert client.patch("/api/ui-state", json={"dismissed_alerts": [1]}).status_code == 422
    too_many = [f"alert-{i}" for i in range(101)]
    assert client.patch("/api/ui-state", json={"dismissed_alerts": too_many}).status_code == 422
    assert not state_path.exists()


def test_legacy_state_file_without_dismissed_alerts_loads(state_path):
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps({"aliases": {"A": "B"}, "theme": "dark"}), encoding="utf-8")
    client = TestClient(app)
    assert client.get("/api/ui-state").json() == {
        "enabled": True,
        "aliases": {"A": "B"},
        "theme": "dark",
        "dismissed_alerts": [],
    }
