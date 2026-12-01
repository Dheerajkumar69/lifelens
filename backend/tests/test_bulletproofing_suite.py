"""
Comprehensive bulletproofing test suite verifying security, input validation,
replay protection, AI output guardrails, ML artifact integrity, and error boundaries.
"""

import hashlib
import hmac
import json
import logging
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient

from app.ai.guardrails import apply_guardrails
from app.ai.tools import execute_tool
from app.config import get_settings
from app.ml.base import (
    _safe_model_dest,
    _safe_user_segment,
    safe_joblib_dump,
    safe_joblib_load,
    save_model_artifact,
)
from app.utils.logging_config import SensitiveDataFilter


def _sign_body(raw_body: bytes) -> str:
    secret = get_settings().FINANCIAL_WEBHOOK_SECRET
    return "sha256=" + hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


@pytest.mark.asyncio
class TestWebhookBulletproofing:
    async def test_cross_user_webhook_override_blocked_with_403(
        self, client: AsyncClient, test_user
    ):
        victim_id = str(uuid.uuid4())
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [],
        }
        raw_body = json.dumps(payload).encode("utf-8")
        res = await client.post(
            f"/api/ingestion/financial/webhook?user_id={victim_id}",
            content=raw_body,
            headers={
                "Content-Type": "application/json",
                "X-Webhook-Signature": _sign_body(raw_body),
            },
        )
        assert res.status_code == 403
        assert "mismatch" in res.json()["detail"].lower()

    async def test_webhook_replay_blocked_with_409(
        self, client: AsyncClient, test_user
    ):
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [
                {
                    "transaction_id": f"replay-{uuid.uuid4()}",
                    "amount": 42.5,
                    "merchant_name": "Coffee Shop",
                    "date": datetime.now(timezone.utc).isoformat(),
                }
            ],
        }
        raw_body = json.dumps(payload).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "X-Webhook-Signature": _sign_body(raw_body),
        }
        res1 = await client.post("/api/ingestion/financial/webhook", content=raw_body, headers=headers)
        assert res1.status_code == 200

        res2 = await client.post("/api/ingestion/financial/webhook", content=raw_body, headers=headers)
        assert res2.status_code == 409

    async def test_webhook_stale_timestamp_rejected_with_403(
        self, client: AsyncClient, test_user
    ):
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [],
        }
        raw_body = json.dumps(payload).encode("utf-8")
        stale_ts = str(int(time.time()) - 600)
        res = await client.post(
            "/api/ingestion/financial/webhook",
            content=raw_body,
            headers={
                "Content-Type": "application/json",
                "X-Webhook-Signature": _sign_body(raw_body),
                "X-Webhook-Timestamp": stale_ts,
            },
        )
        assert res.status_code == 403

    async def test_webhook_malformed_amount_does_not_500(
        self, client: AsyncClient, test_user
    ):
        payload = {
            "event_type": "TRANSACTIONS_SYNC",
            "institution": "PLAID",
            "user_id": str(test_user.id),
            "transactions": [
                {"transaction_id": f"bad-amt-{uuid.uuid4()}", "amount": None, "merchant_name": "X"},
                {"transaction_id": f"bad-amt2-{uuid.uuid4()}", "amount": "not-a-number", "merchant_name": "Y"},
            ],
        }
        raw_body = json.dumps(payload).encode("utf-8")
        res = await client.post(
            "/api/ingestion/financial/webhook",
            content=raw_body,
            headers={
                "Content-Type": "application/json",
                "X-Webhook-Signature": _sign_body(raw_body),
            },
        )
        assert res.status_code == 200
        assert res.json()["records_ingested"] == 0


@pytest.mark.asyncio
class TestEndpointValidationAndIDOR:
    async def test_experiment_rejects_invalid_target_metric(
        self, client: AsyncClient, auth_headers: dict
    ):
        res = await client.post(
            "/api/experiments",
            headers=auth_headers,
            json={
                "title": "Bad Metric Test",
                "hypothesis": "Testing attribute injection",
                "target_metric": "password_hash",
                "desired_direction": "INCREASE",
                "intervention_rule": "Do something",
                "duration_days": 7,
            },
        )
        assert res.status_code == 422

    async def test_experiment_malformed_uuid_returns_422_not_500(
        self, client: AsyncClient, auth_headers: dict
    ):
        res = await client.get("/api/experiments/not-a-uuid", headers=auth_headers)
        assert res.status_code == 422

    async def test_connector_toggle_rejects_unknown_type(
        self, client: AsyncClient, auth_headers: dict
    ):
        res = await client.post(
            "/api/ingestion/connectors/ARBITRARY_BOGUS_TYPE/toggle",
            headers=auth_headers,
            json={"is_enabled": True},
        )
        assert res.status_code == 422

    async def test_workout_under_one_minute_rejected_with_422(
        self, client: AsyncClient, auth_headers: dict
    ):
        now = datetime.now(timezone.utc)
        res = await client.post(
            "/api/telemetry/workouts",
            headers=auth_headers,
            json={
                "activity_type": "Running",
                "start_time": now.isoformat(),
                "end_time": (now + timedelta(seconds=20)).isoformat(),
                "duration_minutes": 1,
            },
        )
        assert res.status_code == 422


class TestAIGuardrailsAndMLIntegrity:
    def test_output_guardrail_catches_llm_medical_or_financial_leak(self):
        benign_query = "Tell me a story about my week."
        unsafe_llm_output = "You have clinical depression and should take 50mg sertraline daily."
        filtered, flags = apply_guardrails(unsafe_llm_output, benign_query)
        assert flags["boundary_tripped"] == "MEDICAL"
        assert "licensed" in filtered.lower() or "physician" in filtered.lower()

    @pytest.mark.asyncio
    async def test_execute_tool_strips_reserved_keys(self, db, test_user):
        res = await execute_tool(
            "get_life_score_overview",
            {"user_id": str(uuid.uuid4()), "db": "malicious"},
            db=db,
            user_id=test_user.id,
        )
        assert "error" not in res

    def test_ml_path_traversal_rejected(self):
        with pytest.raises(ValueError):
            _safe_user_segment("../evil")
        with pytest.raises(ValueError):
            _safe_model_dest("../../etc/passwd")

    def test_ml_artifact_integrity_check_detects_tampering(self, tmp_path, monkeypatch):
        import app.ml.base as ml_base

        monkeypatch.setattr(ml_base, "MODELS_DIR", tmp_path)
        uid = str(uuid.uuid4())
        model_path = tmp_path / f"test_{uid}.joblib"
        safe_joblib_dump({"ok": True}, model_path)
        save_model_artifact(model_path, "test_model", uid)

        assert safe_joblib_load(model_path) == {"ok": True}

        # Tamper with artifact bytes after metadata hash was recorded
        model_path.write_bytes(b"corrupted-tampered-bytes")
        with pytest.raises(ValueError, match="integrity"):
            safe_joblib_load(model_path)

    def test_logging_filter_redacts_bearer_and_key(self):
        flt = SensitiveDataFilter()
        rec = logging.LogRecord(
            name="test",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="Calling url?key=AIzaSyDummyKey1234567890 with Bearer secret.jwt.token",
            args=(),
            exc_info=None,
        )
        flt.filter(rec)
        assert "AIzaSyDummyKey1234567890" not in rec.msg
        assert "secret.jwt.token" not in rec.msg
