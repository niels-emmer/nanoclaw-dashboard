import asyncio

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.events import EventHub
from app.main import app


def test_health_endpoint():
    client = TestClient(app)
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["source"] == "mock"
    assert body["schema_version"] == "1.3.0"


def test_openapi_lists_websocket_and_only_ui_state_write_route():
    client = TestClient(app)
    spec = client.get("/openapi.json").json()
    assert "101" in spec["paths"]["/ws/events"]["get"]["responses"]
    write_routes = set()
    for path, methods in spec["paths"].items():
        for method in methods:
            verb = method.lower()
            assert verb in ("get", "patch", "parameters"), f"{verb} {path} should not be exposed"
            if verb == "patch":
                write_routes.add(path)
    assert write_routes == {"/api/ui-state"}


def test_read_only_endpoints():
    client = TestClient(app)
    state = client.get("/api/state")
    assert state.status_code == 200
    data = state.json()
    assert data["schema_version"] == "1.3.0"
    assert data["source"]["mode"] == "mock"
    assert len(data["agents"]) >= 2

    tree = client.get("/api/config/tree").json()
    assert len(tree["groups"]) >= 1
    first_file = tree["groups"][0]["files"][0]["path"]
    content = client.get("/api/config/file", params={"path": first_file})
    assert content.status_code == 200
    assert content.json()["path"] == first_file

    logs = client.get("/api/logs", params={"limit": 10}).json()
    assert len(logs["lines"]) >= 1

    agent = data["agents"][0]["id"]
    messages = client.get(f"/api/agents/{agent}/messages")
    assert messages.status_code == 200
    assert messages.json()["agent_id"] == agent
    assert client.get("/api/agents/does-not-exist/messages").status_code == 404


def test_foreign_origin_rejected_on_http():
    client = TestClient(app)
    resp = client.get("/api/state", headers={"origin": "http://evil.example"})
    assert resp.status_code == 403
    resp = client.get("/api/config/file", params={"path": "AGENTS.md"}, headers={"origin": "http://evil.example"})
    assert resp.status_code == 403


def test_websocket_rejects_disallowed_origin_with_4003():
    with TestClient(app) as client:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            with client.websocket_connect("/ws/events", headers={"origin": "http://evil.example"}) as ws:
                ws.receive_text()
        assert exc_info.value.code == 4003


def test_websocket_receives_snapshot_frame():
    with TestClient(app) as client:
        with client.websocket_connect("/ws/events") as ws:
            frame = ws.receive_json()
            assert frame["type"] in ("snapshot", "activity")
            seen_snapshot = frame["type"] == "snapshot"
            for _ in range(5):
                if seen_snapshot:
                    break
                frame = ws.receive_json()
                seen_snapshot = frame["type"] == "snapshot"
            assert seen_snapshot
            assert frame["data"]["schema_version"] == "1.3.0"


class _FakeWebSocket:
    def __init__(self) -> None:
        self.accepted = False
        self.closed_code = None

    async def accept(self) -> None:
        self.accepted = True

    async def close(self, code=None) -> None:
        self.closed_code = code

    async def send_json(self, payload) -> None:
        pass


def test_register_rejects_excess_clients_with_4003():
    hub = EventHub(max_clients=1, buffer_size=0)
    first = _FakeWebSocket()
    asyncio.run(hub.register(first))
    assert first.accepted is True
    second = _FakeWebSocket()
    with pytest.raises(RuntimeError):
        asyncio.run(hub.register(second))
    assert second.accepted is True
    assert second.closed_code == 4003
