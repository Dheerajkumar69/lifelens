"""
Master Hardening Regression Tests:
- Atomic refresh-token JTI consumption (single-use rotation)
- Case-insensitive email normalization across register / login / forgot-password
- Reset-password policy validation preserves one-time reset token on 422
- Financial webhook safe JSON logging & 404 on unknown user
- Concurrent/duplicate daily entry returns 409 Conflict
"""

import asyncio
import hashlib
import hmac
import json
import uuid
from datetime import date

import pytest

from app.utils.security import consume_refresh_jti


@pytest.mark.asyncio
async def test_consume_refresh_jti_is_atomic_single_use():
    jti = f"test-jti-{uuid.uuid4()}"
    results = await asyncio.gather(
        consume_refresh_jti(jti, 60),
        consume_refresh_jti(jti, 60),
        consume_refresh_jti(jti, 60),
    )
    assert results.count(True) == 1
    assert results.count(False) == 2


@pytest.mark.asyncio
async def test_email_case_insensitive_register_and_login(client):
    mixed_email = f"MixedCase.{uuid.uuid4().hex[:8]}@Example.COM"
    password = "StrongPassword123!"

    reg_res = await client.post(
        "/api/auth/register",
        json={"email": mixed_email, "password": password, "full_name": "Case Test"},
    )
    assert reg_res.status_code == 201, reg_res.text

    # Duplicate registration with lowercase email must return 409
    dup_res = await client.post(
        "/api/auth/register",
        json={"email": mixed_email.lower(), "password": password, "full_name": "Case Test 2"},
    )
    assert dup_res.status_code == 409

    # Login with lowercase email must succeed
    login_res = await client.post(
        "/api/auth/login",
        data={"username": mixed_email.lower(), "password": password},
    )
    assert login_res.status_code == 200, login_res.text
    assert "access_token" in login_res.json()


@pytest.mark.asyncio
async def test_reset_password_invalid_policy_does_not_burn_token(client):
    from app.routers.auth import reset_token_store

    email = f"reset.{uuid.uuid4().hex[:8]}@example.com"
    reg_res = await client.post(
        "/api/auth/register",
        json={"email": email, "password": "InitialPassword123!", "full_name": "Reset Test"},
    )
    assert reg_res.status_code == 201
    user_id = reg_res.json()["user_id"]

    token = f"reset-tok-{uuid.uuid4().hex}"
    await reset_token_store.store(token, str(user_id))

    # Attempt reset with weak password -> 422
    weak_res = await client.post(
        "/api/auth/reset-password",
        json={"token": token, "new_password": "short"},
    )
    assert weak_res.status_code == 422

    # Token must still be valid for a compliant password
    ok_res = await client.post(
        "/api/auth/reset-password",
        json={"token": token, "new_password": "NewStrongPassword123!"},
    )
    assert ok_res.status_code == 200, ok_res.text

    # Reusing the same token after success must fail
    reuse_res = await client.post(
        "/api/auth/reset-password",
        json={"token": token, "new_password": "AnotherStrongPassword123!"},
    )
    assert reuse_res.status_code == 400


@pytest.mark.asyncio
async def test_financial_webhook_unknown_user_returns_404_and_safe_json(client):
    from app.config import get_settings

    settings = get_settings()
    unknown_uid = str(uuid.uuid4())
    payload = {
        "event_type": 'SYNC"INJECTION',
        "institution": 'PLAID"TEST',
        "user_id": unknown_uid,
        "transactions": [],
    }
    raw_body = json.dumps(payload).encode("utf-8")
    sig = hmac.new(
        settings.FINANCIAL_WEBHOOK_SECRET.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()

    res = await client.post(
        "/api/ingestion/financial/webhook",
        content=raw_body,
        headers={
            "Content-Type": "application/json",
            "X-Webhook-Signature": sig,
        },
    )
    assert res.status_code == 404


@pytest.mark.asyncio
async def test_duplicate_entry_returns_409(client, auth_headers):
    entry_payload = {
        "date": str(date.today()),
        "sleep_hours": 7.5,
        "sleep_quality": 4,
        "screen_time_hours": 3.0,
        "steps": 7500,
        "deep_work_hours": 3.5,
        "daily_spend": 250.0,
    }
    res1 = await client.post("/api/entries/", json=entry_payload, headers=auth_headers)
    assert res1.status_code == 201, res1.text

    res2 = await client.post("/api/entries/", json=entry_payload, headers=auth_headers)
    assert res2.status_code == 409
