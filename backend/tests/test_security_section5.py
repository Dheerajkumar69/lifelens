"""
Comprehensive security tests for Section 5 hardening:
5.1 RS256/HS256 JWT support & algorithm validation
5.2 Financial webhook 403 rejection & IP logging
5.3 10+ char password policy & zxcvbn-style strength estimation
5.4 Per-account failed login lockout with exponential backoff, email alert & 10/min IP rate limit
5.5 SensitiveDataFilter & Gemini URL key redaction in logs
"""

import json
import logging
import uuid

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from httpx import AsyncClient

from app.config import Settings
from app.services.gemini_service import GeminiService
from app.utils import security
from app.utils.logging_config import SensitiveDataFilter, sanitize_log_secrets
from app.utils.login_lockout import LoginLockoutTracker, login_lockout
from app.utils.password_policy import estimate_password_strength, validate_password_policy


def _generate_rsa_pem_pair() -> tuple[str, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    pub_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return priv_pem, pub_pem


class TestJWTAlgorithmHardening:
    def test_rejects_none_or_unsupported_algorithm(self):
        with pytest.raises(ValueError, match="HS256.*RS256"):
            Settings(ENVIRONMENT="testing", ALGORITHM="none")
        with pytest.raises(ValueError, match="HS256.*RS256"):
            Settings(ENVIRONMENT="testing", ALGORITHM="HS384")

    def test_production_rs256_requires_keypair(self):
        with pytest.raises(ValueError, match="JWT_PRIVATE_KEY"):
            Settings(
                ENVIRONMENT="production",
                DEBUG=False,
                ALGORITHM="RS256",
                SECRET_KEY="a" * 32,
                FINANCIAL_WEBHOOK_SECRET="b" * 32,
            )

    def test_rs256_sign_and_verify_round_trip(self, monkeypatch):
        priv_pem, pub_pem = _generate_rsa_pem_pair()
        rs256_settings = Settings(
            ENVIRONMENT="testing",
            ALGORITHM="RS256",
            JWT_PRIVATE_KEY=priv_pem,
            JWT_PUBLIC_KEY=pub_pem,
        )
        monkeypatch.setattr(security, "settings", rs256_settings)

        uid = str(uuid.uuid4())
        access = security.create_access_token(uid, token_version=2)
        refresh, jti, ttl = security.create_refresh_token(uid, token_version=2)
        assert jti and ttl > 0

        decoded_refresh = security.decode_refresh_token(refresh)
        assert decoded_refresh["sub"] == uid
        assert decoded_refresh["ver"] == 2

        decoded_access = security.jwt.decode(access, pub_pem, algorithms=["RS256"])
        assert decoded_access["sub"] == uid
        assert decoded_access["type"] == "access"


class TestWebhookSecurity:
    @pytest.mark.asyncio
    async def test_unsigned_webhook_returns_403_and_logs_ip(self, client: AsyncClient, test_user, caplog):
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [],
        }
        with caplog.at_level(logging.WARNING, logger="lifelens.ingestion"):
            res = await client.post(
                "/api/ingestion/financial/webhook",
                content=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
        assert res.status_code == 403
        assert any("missing_signature" in r.message and "ip=" in r.message for r in caplog.records)

    @pytest.mark.asyncio
    async def test_invalid_webhook_signature_returns_403_and_logs_ip(self, client: AsyncClient, test_user, caplog):
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [],
        }
        with caplog.at_level(logging.WARNING, logger="lifelens.ingestion"):
            res = await client.post(
                "/api/ingestion/financial/webhook",
                content=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "x-webhook-signature": "sha256=deadbeef",
                },
            )
        assert res.status_code == 403
        assert any("invalid_signature" in r.message and "ip=" in r.message for r in caplog.records)


class TestPasswordPolicyAndStrength:
    def test_password_policy_requires_10_chars_and_digit_or_symbol(self):
        with pytest.raises(ValueError, match="10"):
            validate_password_policy("Short1!")
        with pytest.raises(ValueError, match="digit or symbol"):
            validate_password_policy("OnlyLettersLong")
        assert validate_password_policy("ValidPass10") == "ValidPass10"
        assert validate_password_policy("ValidPass!!") == "ValidPass!!"

    def test_password_strength_estimator(self):
        weak = estimate_password_strength("password123")
        strong = estimate_password_strength("Tr0ub4dor&3#Quantum!")
        assert weak["score"] <= 2
        assert strong["score"] >= 3
        assert strong["entropy_bits"] > weak["entropy_bits"]

    @pytest.mark.asyncio
    async def test_register_rejects_weak_passwords(self, client: AsyncClient):
        res_short = await client.post(
            "/api/auth/register",
            json={"email": "weak1@lifelens.ai", "password": "Short1!"},
        )
        assert res_short.status_code == 422

        res_no_symbol = await client.post(
            "/api/auth/register",
            json={"email": "weak2@lifelens.ai", "password": "OnlyLettersHere"},
        )
        assert res_no_symbol.status_code == 422


class TestAccountLockoutAndEmailAlert:
    def test_exponential_backoff_schedule(self):
        assert LoginLockoutTracker.compute_lockout_seconds(4) is None
        assert LoginLockoutTracker.compute_lockout_seconds(5) == 900
        assert LoginLockoutTracker.compute_lockout_seconds(6) == 1800
        assert LoginLockoutTracker.compute_lockout_seconds(7) == 3600

    @pytest.mark.asyncio
    async def test_five_failed_logins_locks_account_and_sends_alert(
        self, client: AsyncClient, test_user, monkeypatch
    ):
        login_lockout.clear_memory()
        sent_alerts = []

        async def _fake_send_email(to_email, subject, html_body, text_body, **kwargs):
            sent_alerts.append({"to": to_email, "subject": subject, "text": text_body})

        monkeypatch.setattr("app.services.email_service.send_email", _fake_send_email)

        for i in range(4):
            res = await client.post(
                "/api/auth/login",
                data={"username": test_user.email, "password": f"WrongPass{i}!"},
            )
            assert res.status_code == 401

        # 5th failed attempt triggers 15-min lockout (423 Locked) + email alert
        res5 = await client.post(
            "/api/auth/login",
            data={"username": test_user.email, "password": "WrongPass5!"},
        )
        assert res5.status_code == 423
        assert int(res5.headers.get("Retry-After", "0")) >= 890
        assert len(sent_alerts) == 1
        assert sent_alerts[0]["to"] == test_user.email
        assert "locked" in sent_alerts[0]["subject"].lower()

        # Even the right password is blocked while locked
        res_locked = await client.post(
            "/api/auth/login",
            data={"username": test_user.email, "password": "TestPass1!"},
        )
        assert res_locked.status_code == 423
        login_lockout.clear_memory()


class TestLogSanitization:
    def test_sensitive_data_filter_redacts_api_keys(self):
        fake_key = "AIzaSyD" + "x" * 32
        assert f"key={fake_key}" not in sanitize_log_secrets(
            f"POST https://example.com/v1?key={fake_key}&alt=sse"
        )
        record = logging.LogRecord(
            name="test",
            level=logging.WARNING,
            pathname=__file__,
            lineno=1,
            msg=f"Request failed for https://generativelanguage.googleapis.com?key={fake_key}",
            args=None,
            exc_info=None,
        )
        filt = SensitiveDataFilter()
        assert filt.filter(record) is True
        assert fake_key not in record.msg
        assert "key=[REDACTED]" in record.msg

    @pytest.mark.asyncio
    async def test_gemini_service_never_logs_api_key_on_errors(self, monkeypatch, caplog):
        fake_key = "AIzaSySecretTestKey12345678901234567890"
        svc = GeminiService()
        monkeypatch.setattr(svc._settings, "GEMINI_API_KEY", fake_key)

        class _FailingClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, **kwargs):
                raise httpx.ConnectError(f"Failed connecting to {url}?key={fake_key}")

        monkeypatch.setattr(httpx, "AsyncClient", _FailingClient)

        with caplog.at_level(logging.WARNING, logger="lifelens.ai.gemini"):
            result = await svc.generate_lifestyle_response(
                system_prompt="sys",
                user_query="How did I sleep?",
                telemetry_context=[],
            )
        assert result is None
        for rec in caplog.records:
            assert fake_key not in rec.getMessage()
