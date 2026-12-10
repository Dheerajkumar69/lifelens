"""Regression tests for bugs discovered and fixed across Parts 1-4."""

from __future__ import annotations

import math
from datetime import date, datetime, timezone
import pandas as pd
import pytest
from httpx import AsyncClient

from app.ai.agent import detect_tool_intents
from app.ai.guardrails import apply_guardrails
from app.main import _check_rate_limit, _ip_rate_limits
from app.ml.dynamic_correlation import find_dynamic_correlations
from app.ml.experiment_evaluator import compute_welch_ttest
from app.ml.feature_engineering import engineer_features
from app.ml.life_score import compute_life_score
from app.utils.ingestion_utils import parse_csv_statement
from app.utils.login_lockout import login_lockout
from app.utils.security import create_access_token, hash_password


class TestPart1Regressions:
    @pytest.mark.asyncio
    async def test_auth_me_does_not_exhaust_login_rate_limit(self):
        _ip_rate_limits.clear()
        ip = "198.51.100.42"
        for _ in range(15):
            assert await _check_rate_limit(ip, "/api/auth/me") is True
        assert await _check_rate_limit(ip, "/api/auth/login") is True

    @pytest.mark.asyncio
    async def test_jwt_without_type_claim_rejected(self, client: AsyncClient):
        from jose import jwt
        from app.utils.security import _get_jwt_signing_key
        from app.config import get_settings

        settings = get_settings()
        bad_token = jwt.encode(
            {"sub": "00000000-0000-0000-0000-000000000001", "ver": 0},
            _get_jwt_signing_key(),
            algorithm=settings.ALGORITHM,
        )
        res = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {bad_token}"})
        assert res.status_code == 401

    @pytest.mark.asyncio
    async def test_password_reset_clears_active_lockout(self, client: AsyncClient, db):
        from app.models.user import User
        from app.routers.auth import reset_token_store
        import uuid

        email = f"locked_{uuid.uuid4().hex[:8]}@example.com"
        user = User(
            id=uuid.uuid4(),
            email=email,
            password_hash=hash_password("OldPass123!"),
            full_name="Locked User",
            is_active=True,
        )
        db.add(user)
        await db.commit()

        login_lockout.clear_memory()
        for _ in range(5):
            await login_lockout.record_failure(email)
        assert await login_lockout.check_locked(email) is not None

        token = "reset-tok-" + uuid.uuid4().hex
        await reset_token_store.store(token, str(user.id))

        res = await client.post(
            "/api/auth/reset-password",
            json={"token": token, "new_password": "NewStrongPass99!"},
        )
        assert res.status_code == 200
        assert await login_lockout.check_locked(email) is None


class TestPart2Regressions:
    def test_csv_parser_order_id_us_dates_credits_and_same_day_dupes(self):
        csv_text = "\n".join(
            [
                "Date,Order ID,Description,Amount",
                "04/15/2026,ORD-1,STARBUCKS COFFEE,-4.50",
                "04/15/2026,ORD-2,STARBUCKS COFFEE,-4.50",
                "04/16/2026,ORD-3,PAYROLL DEPOSIT,2500.00",
            ]
        )
        rows = parse_csv_statement(csv_text)
        assert len(rows) == 2
        assert rows[0]["timestamp"].month == 4
        assert rows[0]["timestamp"].day == 15
        assert rows[0]["external_id"] != rows[1]["external_id"]

    @pytest.mark.asyncio
    async def test_partial_entry_update_rejects_social_exceeding_screen(
        self, client: AsyncClient, test_user
    ):
        token = create_access_token(str(test_user.id), token_version=test_user.token_version or 0)
        headers = {"Authorization": f"Bearer {token}"}
        today = date.today().isoformat()
        create_res = await client.post(
            "/api/entries/",
            headers=headers,
            json={
                "date": today,
                "sleep_hours": 7.5,
                "sleep_quality": 4,
                "screen_time_hours": 4.0,
                "social_media_hours": 1.0,
                "steps": 6000,
                "deep_work_hours": 3.0,
                "daily_spend": 100.0,
            },
        )
        assert create_res.status_code == 201
        upd_res = await client.put(
            f"/api/entries/{today}",
            headers=headers,
            json={"social_media_hours": 8.0},
        )
        assert upd_res.status_code == 422


class TestPart3Regressions:
    def test_compute_life_score_ignores_nan_mood(self):
        res = compute_life_score(
            sleep_score=80.0,
            productivity_score=75.0,
            activity_index=0.8,
            finance_score=90.0,
            mood_score=float("nan"),
        )
        assert math.isfinite(res["life_score"])
        assert res["life_score"] > 70.0
        assert res["mood_adjustment"] == 0.0

    def test_engineer_features_handles_nan_daily_spend_and_mood_lag(self):
        df = pd.DataFrame(
            [
                {
                    "date": date(2026, 12, 1),
                    "sleep_hours": 7.5,
                    "sleep_quality": 4,
                    "screen_time_hours": 4.0,
                    "social_media_hours": 1.0,
                    "steps": 8000,
                    "active_minutes": 40,
                    "calories_burned": 300,
                    "deep_work_hours": 4.0,
                    "tasks_completed": 5,
                    "daily_spend": None,
                    "mood_score": None,
                    "energy_level": 4,
                }
            ]
        )
        out = engineer_features(df)
        assert math.isfinite(float(out.iloc[0]["finance_score"]))
        assert float(out.iloc[0]["mood_score_lag1"]) == 5.0

    def test_dynamic_correlation_ignores_inf(self):
        entries = [
            {"date": f"2026-11-{i+1:02d}", "sleep_hours": 7.0 + (i % 3), "productivity_score": float("inf") if i == 0 else 70.0 + i}
            for i in range(10)
        ]
        corrs = find_dynamic_correlations(entries)
        for c in corrs:
            assert math.isfinite(c["r"])

    def test_welch_ttest_handles_nans(self):
        t_val, p_val = compute_welch_ttest([5.0, 6.0, float("nan"), 5.5], [10.0, float("nan"), 12.0, 11.0])
        assert math.isfinite(t_val) and t_val > 0
        assert math.isfinite(p_val)


class TestPart4Regressions:
    def test_guardrails_do_not_trip_medical_on_safe_refusal_output(self):
        text, flags = apply_guardrails(
            "You averaged 7.4h of sleep this week. Note: I cannot diagnose insomnia; please consult a doctor if needed.",
            "How did I sleep this week?",
        )
        assert flags["boundary_tripped"] is None
        assert "7.4h" in text

    def test_detect_tool_intents_runs_overview_with_sleep(self):
        tools = [name for name, _ in detect_tool_intents("Show my sleep and LifeScore overview")]
        assert "get_sleep_analysis" in tools
        assert "get_life_score_overview" in tools
