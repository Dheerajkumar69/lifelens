"""
Integration tests for authentication endpoints.
"""

import pytest
from httpx import AsyncClient


pytestmark = pytest.mark.asyncio


class TestRegister:
    async def test_register_creates_user_and_returns_token(self, client: AsyncClient):
        resp = await client.post("/api/auth/register", json={
            "email": "new@lifelens.ai",
            "password": "StrongPass1!",
            "full_name": "New User",
        })
        assert resp.status_code == 201, f"Expected 201, got {resp.status_code}: {resp.text}"
        data = resp.json()
        assert "access_token" in data
        assert data["token_type"] == "bearer"

    async def test_duplicate_email_returns_409(self, client: AsyncClient):
        payload = {"email": "dup@lifelens.ai", "password": "StrongPass1!", "full_name": "Dup"}
        await client.post("/api/auth/register", json=payload)
        resp = await client.post("/api/auth/register", json=payload)
        assert resp.status_code == 409

    async def test_register_invalid_email_rejected(self, client: AsyncClient):
        resp = await client.post("/api/auth/register", json={
            "email": "notanemail",
            "password": "StrongPass1!",
        })
        assert resp.status_code == 422



class TestLogin:
    async def test_login_returns_token(self, client: AsyncClient, test_user):
        resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        assert resp.status_code == 200
        assert "access_token" in resp.json()

    async def test_wrong_password_returns_401(self, client: AsyncClient, test_user):
        resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "WrongPassword!",
        })
        assert resp.status_code == 401

    async def test_wrong_email_returns_401(self, client: AsyncClient):
        resp = await client.post("/api/auth/login", data={
            "username": "nobody@lifelens.ai",
            "password": "StrongPass1!",
        })
        assert resp.status_code == 401


class TestGetMe:
    async def test_get_me_returns_user_info(self, client: AsyncClient, auth_headers: dict, test_user):
        resp = await client.get("/api/auth/me", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["email"] == test_user.email

    async def test_get_me_requires_auth(self, client: AsyncClient):
        resp = await client.get("/api/auth/me")
        assert resp.status_code in (401, 403)

    async def test_get_me_invalid_token_returns_401(self, client: AsyncClient):
        resp = await client.get("/api/auth/me", headers={"Authorization": "Bearer fake.token.here"})
        assert resp.status_code == 401



class TestPasswordAndAccountLifecycle:
    async def test_change_password_invalidates_old_token(
        self, client: AsyncClient, auth_headers: dict, test_user
    ):
        resp = await client.patch(
            "/api/auth/password",
            headers=auth_headers,
            json={
                "current_password": "TestPass1!",
                "new_password": "NewStrongPass2!",
            },
        )
        assert resp.status_code == 200

        # Old JWT must be rejected immediately because token_version incremented
        me_old = await client.get("/api/auth/me", headers=auth_headers)
        assert me_old.status_code == 401

        # New password works
        login_resp = await client.post(
            "/api/auth/login",
            data={"username": test_user.email, "password": "NewStrongPass2!"},
        )
        assert login_resp.status_code == 200

    async def test_forgot_and_reset_password_flow(
        self, client: AsyncClient, test_user, monkeypatch
    ):
        from app.routers import auth as auth_router

        monkeypatch.setattr(auth_router.settings, "ENVIRONMENT", "development")

        # Non-existent email returns 200 without leaking existence
        unknown_resp = await client.post(
            "/api/auth/forgot-password",
            json={"email": "doesnotexist@lifelens.ai"},
        )
        assert unknown_resp.status_code == 200
        assert "reset_token" not in unknown_resp.json()

        # Existing email in development returns reset_token
        forgot_resp = await client.post(
            "/api/auth/forgot-password",
            json={"email": test_user.email},
        )
        assert forgot_resp.status_code == 200
        token = forgot_resp.json()["reset_token"]

        # Short password rejected
        short_resp = await client.post(
            "/api/auth/reset-password",
            json={"token": token, "new_password": "short"},
        )
        assert short_resp.status_code == 422

        # Re-request since token was consumed above, then reset validly
        forgot_resp2 = await client.post(
            "/api/auth/forgot-password",
            json={"email": test_user.email},
        )
        token2 = forgot_resp2.json()["reset_token"]
        reset_resp = await client.post(
            "/api/auth/reset-password",
            json={"token": token2, "new_password": "ResetStrongPass3!"},
        )
        assert reset_resp.status_code == 200

        # Reusing consumed token fails with 400
        reuse_resp = await client.post(
            "/api/auth/reset-password",
            json={"token": token2, "new_password": "AnotherPass4!"},
        )
        assert reuse_resp.status_code == 400

    async def test_delete_account_removes_user(
        self, client: AsyncClient, auth_headers: dict
    ):
        del_resp = await client.delete("/api/auth/me", headers=auth_headers)
        assert del_resp.status_code == 200

        me_after = await client.get("/api/auth/me", headers=auth_headers)
        assert me_after.status_code == 401


class TestRefreshTokens:
    async def test_access_and_refresh_ttl_config(self):
        from app.config import get_settings

        s = get_settings()
        assert 15 <= s.ACCESS_TOKEN_EXPIRE_MINUTES <= 60
        assert s.REFRESH_TOKEN_EXPIRE_DAYS == 30

    async def test_login_returns_refresh_token_and_sets_httponly_cookie(
        self, client: AsyncClient, test_user
    ):
        resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        assert resp.status_code == 200
        data = resp.json()
        assert "access_token" in data
        assert "refresh_token" in data
        assert data["expires_in"] == 30 * 60
        set_cookie = resp.headers.get("set-cookie", "")
        assert "lifelens_refresh_token=" in set_cookie
        assert "httponly" in set_cookie.lower()

    async def test_refresh_via_body_rotates_and_rejects_replay(
        self, client: AsyncClient, test_user
    ):
        login_resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        refresh_1 = login_resp.json()["refresh_token"]

        refresh_resp = await client.post(
            "/api/auth/refresh",
            json={"refresh_token": refresh_1},
        )
        assert refresh_resp.status_code == 200
        rotated = refresh_resp.json()
        assert "access_token" in rotated
        assert rotated["refresh_token"] != refresh_1

        # New access token works on protected endpoint
        me_resp = await client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {rotated['access_token']}"},
        )
        assert me_resp.status_code == 200

        # Replaying consumed refresh token must fail with 401
        replay_resp = await client.post(
            "/api/auth/refresh",
            json={"refresh_token": refresh_1},
        )
        assert replay_resp.status_code == 401

    async def test_refresh_via_httponly_cookie(self, client: AsyncClient, test_user):
        login_resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        assert login_resp.status_code == 200

        # AsyncClient stores cookies automatically; empty body uses HttpOnly cookie
        refresh_resp = await client.post("/api/auth/refresh")
        assert refresh_resp.status_code == 200
        assert "access_token" in refresh_resp.json()

    async def test_refresh_token_rejected_as_bearer_access_token(
        self, client: AsyncClient, test_user
    ):
        login_resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        refresh_tok = login_resp.json()["refresh_token"]

        me_resp = await client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {refresh_tok}"},
        )
        assert me_resp.status_code == 401

    async def test_change_password_invalidates_refresh_token(
        self, client: AsyncClient, test_user
    ):
        login_resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        access_tok = login_resp.json()["access_token"]
        refresh_tok = login_resp.json()["refresh_token"]

        pwd_resp = await client.patch(
            "/api/auth/password",
            headers={"Authorization": f"Bearer {access_tok}"},
            json={"current_password": "TestPass1!", "new_password": "NewStrongPass2!"},
        )
        assert pwd_resp.status_code == 200

        refresh_resp = await client.post(
            "/api/auth/refresh",
            json={"refresh_token": refresh_tok},
        )
        assert refresh_resp.status_code == 401

    async def test_logout_revokes_refresh_token(self, client: AsyncClient, test_user):
        login_resp = await client.post("/api/auth/login", data={
            "username": test_user.email,
            "password": "TestPass1!",
        })
        refresh_tok = login_resp.json()["refresh_token"]

        logout_resp = await client.post(
            "/api/auth/logout",
            json={"refresh_token": refresh_tok},
        )
        assert logout_resp.status_code == 200

        refresh_resp = await client.post(
            "/api/auth/refresh",
            json={"refresh_token": refresh_tok},
        )
        assert refresh_resp.status_code == 401

    async def test_missing_or_invalid_refresh_token_returns_401(self, client: AsyncClient):
        missing_resp = await client.post("/api/auth/refresh")
        assert missing_resp.status_code == 401

        bad_resp = await client.post(
            "/api/auth/refresh",
            json={"refresh_token": "not.a.valid.jwt"},
        )
        assert bad_resp.status_code == 401
