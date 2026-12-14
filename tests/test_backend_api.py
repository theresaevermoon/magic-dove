from collections.abc import Iterator
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from server.database import SessionFactory
from server.main import app, manager
from server.models import Chat, User


@pytest.fixture(scope="module")
def client() -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="module")
def created_user_ids(client: TestClient) -> Iterator[list[UUID]]:
    user_ids: list[UUID] = []
    yield user_ids
    if user_ids:
        if SessionFactory is None:
            raise RuntimeError("MAGIC_DOVE_DATABASE_URL belum dikonfigurasi.")
        if client.portal is None:
            raise RuntimeError("TestClient portal is not running.")

        async def cleanup() -> None:
            async with SessionFactory() as db:
                await db.execute(delete(Chat).where(Chat.created_by.in_(user_ids)))
                await db.execute(delete(User).where(User.id.in_(user_ids)))
                await db.commit()

        client.portal.call(cleanup)


def register(client: TestClient, user_ids: list[UUID], display_name: str) -> dict:
    username = f"mdtest_{uuid4().hex[:16]}"
    response = client.post(
        "/api/auth/register",
        json={"username": username, "display_name": display_name, "password": "test-password-123"},
    )
    assert response.status_code == 201, response.text
    user = response.json()["user"]
    assert user["presence"] == "offline"
    user_ids.append(UUID(user["id"]))
    return user


def csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("magic_dove_csrf")
    assert token
    return {"X-CSRF-Token": token}


def save_cookies(client: TestClient) -> dict[str, str]:
    return {cookie.name: cookie.value for cookie in client.cookies.jar}


def restore_cookies(client: TestClient, cookies: dict[str, str]) -> None:
    client.cookies.clear()
    client.cookies.update(cookies)


def test_registration_reserves_username_case_insensitively(
    client: TestClient, created_user_ids: list[UUID]
) -> None:
    user = register(client, created_user_ids, "Akun Pertama")

    duplicate = client.post(
        "/api/auth/register",
        json={"username": user["username"].upper(), "password": "test-password-123"},
    )

    assert duplicate.status_code == 409


def test_search_matches_username_and_display_name(
    client: TestClient, created_user_ids: list[UUID]
) -> None:
    register(client, created_user_ids, "Pencari")
    searcher_cookies = save_cookies(client)
    display_name = f"Nama Unik {uuid4().hex[:16]}"
    target = register(client, created_user_ids, display_name)
    restore_cookies(client, searcher_cookies)

    by_username = client.get("/api/users/search", params={"q": target["username"]})
    by_display_name = client.get("/api/users/search", params={"q": display_name})

    assert [user["id"] for user in by_username.json()["users"]] == [target["id"]]
    assert [user["id"] for user in by_display_name.json()["users"]] == [target["id"]]


def test_chat_membership_csrf_and_websocket_delivery(
    client: TestClient, created_user_ids: list[UUID]
) -> None:
    alice = register(client, created_user_ids, "Alice")
    alice_cookies = save_cookies(client)
    bob = register(client, created_user_ids, "Bob")
    bob_cookies = save_cookies(client)
    register(client, created_user_ids, "Outsider")
    outsider_cookies = save_cookies(client)

    restore_cookies(client, alice_cookies)
    assert client.get("/api/me").json()["user"]["id"] == alice["id"]
    created_chat = client.post(
        f"/api/contacts/{bob['id']}",
        headers=csrf_headers(client),
    )
    assert created_chat.status_code == 201, created_chat.text
    chat_id = created_chat.json()["chat"]["id"]

    restore_cookies(client, bob_cookies)
    assert client.get(f"/api/chats/{chat_id}/messages").json()["messages"] == []
    restore_cookies(client, outsider_cookies)
    assert client.get(f"/api/chats/{chat_id}/messages").status_code == 404

    restore_cookies(client, alice_cookies)
    without_csrf = client.post(
        f"/api/chats/{chat_id}/messages",
        json={"content": "harus ditolak"},
    )
    assert without_csrf.status_code == 403

    with client.websocket_connect("/ws") as websocket:
        assert client.get("/api/me").json()["user"]["presence"] == "online"
        sent = client.post(
            f"/api/chats/{chat_id}/messages",
            headers=csrf_headers(client),
            json={"content": "Halo, dunia! 🕊️"},
        )
        assert sent.status_code == 201, sent.text
        event = websocket.receive_json()
        websocket.close()

    assert event["type"] == "message.new"
    assert event["message"]["content"] == "Halo, dunia! 🕊️"
    assert client.portal is not None
    assert client.portal.call(manager.online, UUID(alice["id"])) is False
    assert client.get("/api/me").json()["user"]["presence"] == "offline"
    restore_cookies(client, bob_cookies)
    assert client.get(f"/api/chats/{chat_id}/messages").json()["messages"][0]["content"] == "Halo, dunia! 🕊️"
