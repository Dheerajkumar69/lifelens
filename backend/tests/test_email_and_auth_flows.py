"""
Comprehensive tests for transactional email delivery, HTML templates,
production password reset flow, and signup email verification.
"""

import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from httpx import AsyncClient

from app.config import Settings
from app.services import email_service
from app.services.email_service import EmailDeliveryError
from app.services.email_templates import (
    render_password_reset_email,
    render_verification_email,
)
from app.utils.token_store import TokenStore


class TestProductionEmailSettings:
    def test_production_rejects_unknown_email_provider(self):
        with pytest.raises(ValueError, match="EMAIL_PROVIDER"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="a" * 32,
                FINANCIAL_WEBHOOK_SECRET="b" * 32,
                EMAIL_PROVIDER="unknown_provider",
                EMAIL_API_KEY="re_test_123",
            )

    def test_production_rejects_missing_email_api_key(self):
        with pytest.raises(ValueError, match="EMAIL_API_KEY"):
            Settings(
                ENVIRONMENT="production",
                SECRET_KEY="a" * 32,
                FINANCIAL_WEBHOOK_SECRET="b" * 32,
                EMAIL_PROVIDER="resend",
                EMAIL_API_KEY="",
            )

    def test_production_accepts_valid_provider_and_key(self):
        s = Settings(
            ENVIRONMENT="production",
            SECRET_KEY="a" * 32,
            FINANCIAL_WEBHOOK_SECRET="b" * 32,
            EMAIL_PROVIDER="resend",
            EMAIL_API_KEY="re_live_123456",
            EMAIL_FROM="LifeLens AI <noreply@lifelens.ai>",
        )
        assert s.EMAIL_PROVIDER == "resend"
        assert s.APP_PUBLIC_URL == "https://app.lifelens.ai"


class TestTokenStore:
    @pytest.mark.asyncio
    async def test_store_hashes_key_and_consumes_once(self):
        store = TokenStore(prefix="test_tok", ttl_seconds=60)
        raw_token = "secret-raw-token-123"
        await store.store(raw_token, "user-abc")

        # Raw token must not appear as a plain key in memory
        assert raw_token not in store._mem_tokens
        assert await store.consume(raw_token) == "user-abc"
        # One-time use
        assert await store.consume(raw_token) is None

    @pytest.mark.asyncio
    async def test_expired_token_returns_none(self, monkeypatch):
        now = [1000.0]
        monkeypatch.setattr("app.utils.token_store.time.monotonic", lambda: now[0])
        store = TokenStore(prefix="test_exp", ttl_seconds=10)
        await store.store("tok-1", "user-1")
        now[0] = 1015.0
        assert await store.consume("tok-1") is None


class TestEmailTemplates:
    def test_password_reset_template_contains_url_and_escapes_html(self):
        url = "https://app.lifelens.ai/reset-password?token=abc123"
        subject, html_body, text_body = render_password_reset_email(
            reset_url=url,
            recipient_name="<script>alert(1)</script>",
        )
        assert "Reset" in subject
        assert url in html_body
        assert url in text_body
        assert "<script>" not in html_body
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html_body

    def test_verification_template_contains_url(self):
        url = "https://app.lifelens.ai/verify-email?token=ver999"
        subject, html_body, text_body = render_verification_email(
            verify_url=url,
            recipient_name="Ada",
        )
        assert "Verify" in subject
        assert url in html_body
        assert url in text_body
        assert "Ada" in html_body


@pytest.mark.asyncio
class TestEmailServiceProviders:
    @pytest.mark.parametrize(
        "provider,expected_url,auth_header",
        [
            ("resend", "https://api.resend.com/emails", "authorization"),
            ("sendgrid", "https://api.sendgrid.com/v3/mail/send", "authorization"),
            ("postmark", "https://api.postmarkapp.com/email", "x-postmark-server-token"),
        ],
    )
    async def test_provider_payloads(self, monkeypatch, provider, expected_url, auth_header):
        captured: list[httpx.Request] = []

        def handler(request: httpx.Request) -> httpx.Response:
            captured.append(request)
            return httpx.Response(200, json={"id": "msg_123"})

        fake_settings = Settings(
            ENVIRONMENT="testing",
            EMAIL_PROVIDER=provider,
            EMAIL_API_KEY="key_test_123",
            EMAIL_FROM="LifeLens AI <noreply@lifelens.ai>",
        )
        monkeypatch.setattr(email_service, "get_settings", lambda: fake_settings)

        await email_service.send_email(
            to_email="user@example.com",
            subject="Hello",
            html_body="<p>Hi</p>",
            text_body="Hi",
            transport=httpx.MockTransport(handler),
        )
        assert len(captured) == 1
        req = captured[0]
        assert str(req.url) == expected_url
        assert auth_header in req.headers
        body = json.loads(req.content.decode("utf-8"))
        assert body

    async def test_retries_on_5xx_then_succeeds(self, monkeypatch):
        attempts = [0]

        def handler(_request: httpx.Request) -> httpx.Response:
            attempts[0] += 1
            if attempts[0] < 3:
                return httpx.Response(503, text="Service Unavailable")
            return httpx.Response(202, json={"id": "ok"})

        fake_settings = Settings(
            ENVIRONMENT="testing",
            EMAIL_PROVIDER="resend",
            EMAIL_API_KEY="key_test_123",
        )
        monkeypatch.setattr(email_service, "get_settings", lambda: fake_settings)

        await email_service.send_email(
            to_email="user@example.com",
            subject="Retry test",
            html_body="<p>Hi</p>",
            text_body="Hi",
            transport=httpx.MockTransport(handler),
        )
        assert attempts[0] == 3

    async def test_raises_delivery_error_on_4xx(self, monkeypatch):
        def handler(_request: httpx.Request) -> httpx.Response:
            return httpx.Response(401, text="Invalid API key")

        fake_settings = Settings(
            ENVIRONMENT="testing",
            EMAIL_PROVIDER="resend",
            EMAIL_API_KEY="bad_key",
        )
        monkeypatch.setattr(email_service, "get_settings", lambda: fake_settings)

        with pytest.raises(EmailDeliveryError, match="401"):
            await email_service.send_email(
                to_email="user@example.com",
                subject="Fail test",
                html_body="<p>Hi</p>",
                text_body="Hi",
                transport=httpx.MockTransport(handler),
            )


@pytest.mark.asyncio
class TestProductionPasswordResetAndEmailVerification:
    async def test_forgot_password_in_production_sends_email_and_never_leaks_token(
        self, client: AsyncClient, test_user, monkeypatch
    ):
        from app.routers import auth as auth_router

        sent_emails: list[dict] = []

        async def fake_send_email(to_email: str, subject: str, html_body: str, text_body: str, **_kw):
            sent_emails.append(
                {
                    "to": to_email,
                    "subject": subject,
                    "html": html_body,
                    "text": text_body,
                }
            )

        monkeypatch.setattr(auth_router.settings, "ENVIRONMENT", "production")
        monkeypatch.setattr(email_service, "send_email", fake_send_email)

        resp = await client.post(
            "/api/auth/forgot-password",
            json={"email": test_user.email},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "reset_token" not in body
        assert len(sent_emails) == 1
        assert sent_emails[0]["to"] == test_user.email
        assert "https://app.lifelens.ai/reset-password?token=" in sent_emails[0]["text"]

        # Extract token from the delivered reset URL and complete the reset flow
        reset_line = [line for line in sent_emails[0]["text"].splitlines() if line.startswith("Reset link: ")][0]
        reset_url = reset_line.replace("Reset link: ", "").strip()
        token = parse_qs(urlparse(reset_url).query)["token"][0]

        confirm = await client.post(
            "/api/auth/reset-password",
            json={"token": token, "new_password": "ProdResetPass9!"},
        )
        assert confirm.status_code == 200

        # Login with new password succeeds
        login_resp = await client.post(
            "/api/auth/login",
            data={"username": test_user.email, "password": "ProdResetPass9!"},
        )
        assert login_resp.status_code == 200

    async def test_forgot_password_email_failure_does_not_leak_existence(
        self, client: AsyncClient, test_user, monkeypatch
    ):
        from app.routers import auth as auth_router

        async def failing_send(*_args, **_kwargs):
            raise EmailDeliveryError("Provider outage")

        monkeypatch.setattr(auth_router.settings, "ENVIRONMENT", "production")
        monkeypatch.setattr(email_service, "send_email", failing_send)

        resp = await client.post(
            "/api/auth/forgot-password",
            json={"email": test_user.email},
        )
        assert resp.status_code == 200
        assert "reset_token" not in resp.json()

    async def test_register_sends_verification_email_and_verify_email_endpoint(
        self, client: AsyncClient, monkeypatch
    ):
        sent_emails: list[dict] = []

        async def fake_send_email(to_email: str, subject: str, html_body: str, text_body: str, **_kw):
            sent_emails.append({"to": to_email, "subject": subject, "html": html_body, "text": text_body})

        monkeypatch.setattr(email_service, "send_email", fake_send_email)

        reg_resp = await client.post(
            "/api/auth/register",
            json={
                "email": "verifyme@lifelens.ai",
                "password": "StrongPassword1!",
                "full_name": "Verify Me",
            },
        )
        assert reg_resp.status_code == 201
        access_token = reg_resp.json()["access_token"]
        headers = {"Authorization": f"Bearer {access_token}"}

        me_before = await client.get("/api/auth/me", headers=headers)
        assert me_before.status_code == 200
        assert me_before.json()["is_verified"] is False

        assert len(sent_emails) == 1
        assert "https://app.lifelens.ai/verify-email?token=" in sent_emails[0]["text"]
        verify_line = [
            line for line in sent_emails[0]["text"].splitlines() if line.startswith("Verification link: ")
        ][0]
        verify_url = verify_line.replace("Verification link: ", "").strip()
        token = parse_qs(urlparse(verify_url).query)["token"][0]

        verify_resp = await client.post("/api/auth/verify-email", json={"token": token})
        assert verify_resp.status_code == 200
        assert verify_resp.json()["email_verified"] is True

        me_after = await client.get("/api/auth/me", headers=headers)
        assert me_after.status_code == 200
        assert me_after.json()["is_verified"] is True

        # Reusing the same token must fail
        reuse_resp = await client.post("/api/auth/verify-email", json={"token": token})
        assert reuse_resp.status_code == 400

        # Resend on already-verified account is idempotent
        resend_resp = await client.post("/api/auth/resend-verification", headers=headers)
        assert resend_resp.status_code == 200
        assert resend_resp.json()["email_verified"] is True

    async def test_verify_email_rejects_invalid_token(self, client: AsyncClient):
        resp = await client.post("/api/auth/verify-email", json={"token": "invalid-token"})
        assert resp.status_code == 400
