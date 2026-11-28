"""
Tests for Section 8: Onboarding, First-Run Experience, Timezone Bedtime Fix,
Demo Data Endpoints, Daily Reminder, and Goal-Personalized Insights.
"""

from datetime import datetime, timezone

import pytest
from httpx import AsyncClient

from app.ml.insight_engine import run_insight_engine
from app.utils.date_utils import to_user_timezone


class TestSection8RegistrationAndSettings:
    @pytest.mark.asyncio
    async def test_register_persists_timezone_budget_goals_and_reminder(self, client: AsyncClient):
        res = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_user1@example.com",
                "password": "StrongPassword123!",
                "full_name": "Aarav Mehta",
                "timezone": "Asia/Kolkata",
                "monthly_budget": 45000,
                "currency": "INR",
                "sleep_target_hours": 7.5,
                "step_goal": 10000,
                "daily_reminder_enabled": True,
                "daily_reminder_time": "21:30",
            },
        )
        assert res.status_code == 201, res.text
        token = res.json()["access_token"]

        me_res = await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me_res.status_code == 200
        me = me_res.json()
        assert me["timezone"] == "Asia/Kolkata"
        assert me["monthly_budget"] == 45000.0
        assert me["currency"] == "INR"
        assert me["sleep_target_hours"] == 7.5
        assert me["step_goal"] == 10000
        assert me["daily_reminder_enabled"] is True
        assert me["daily_reminder_time"] == "21:30"

    @pytest.mark.asyncio
    async def test_register_rejects_invalid_timezone_and_reminder_time(self, client: AsyncClient):
        bad_tz = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_badtz@example.com",
                "password": "StrongPassword123!",
                "timezone": "Mars/Olympus_Mons",
            },
        )
        assert bad_tz.status_code == 422

        bad_time = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_badtime@example.com",
                "password": "StrongPassword123!",
                "daily_reminder_time": "25:99",
            },
        )
        assert bad_time.status_code == 422

    @pytest.mark.asyncio
    async def test_patch_settings_updates_goals_timezone_and_reminder(self, client: AsyncClient):
        reg = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_settings@example.com",
                "password": "StrongPassword123!",
            },
        )
        assert reg.status_code == 201
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        patch = await client.patch(
            "/api/auth/settings",
            headers=headers,
            json={
                "timezone": "America/New_York",
                "monthly_budget": 2500,
                "currency": "USD",
                "sleep_target_hours": 8.5,
                "step_goal": 12000,
                "daily_reminder_enabled": False,
                "daily_reminder_time": "20:15",
                "has_completed_onboarding": True,
            },
        )
        assert patch.status_code == 200, patch.text
        data = patch.json()
        assert data["timezone"] == "America/New_York"
        assert data["monthly_budget"] == 2500.0
        assert data["currency"] == "USD"
        assert data["sleep_target_hours"] == 8.5
        assert data["step_goal"] == 12000
        assert data["daily_reminder_enabled"] is False
        assert data["daily_reminder_time"] == "20:15"
        assert data["has_completed_onboarding"] is True


class TestSection8TimezoneBedtime:
    def test_to_user_timezone_converts_utc_to_local(self):
        utc_dt = datetime(2026, 11, 28, 18, 0, 0, tzinfo=timezone.utc)
        kolkata = to_user_timezone(utc_dt, "Asia/Kolkata")
        assert kolkata.hour == 23
        assert kolkata.minute == 30

        ny = to_user_timezone(utc_dt, "America/New_York")
        assert ny.hour == 13
        assert ny.minute == 0

    @pytest.mark.asyncio
    async def test_sleep_interval_bedtime_uses_user_timezone(self, client: AsyncClient):
        reg = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_bedtime@example.com",
                "password": "StrongPassword123!",
                "timezone": "Asia/Kolkata",
            },
        )
        assert reg.status_code == 201
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        # 18:00 UTC == 23:30 IST (Asia/Kolkata)
        sleep_res = await client.post(
            "/api/telemetry/sleep-intervals",
            headers=headers,
            json={
                "date": "2026-11-27",
                "start_time": "2026-11-27T18:00:00Z",
                "end_time": "2026-11-28T01:30:00Z",
                "stage": "CORE",
                "duration_minutes": 450,
            },
        )
        assert sleep_res.status_code in (200, 201), sleep_res.text

        summary_res = await client.get(
            "/api/telemetry/sleep-summary?date=2026-11-27",
            headers=headers,
        )
        assert summary_res.status_code == 200, summary_res.text
        assert summary_res.json()["bedtime"] == "23:30"


class TestSection8DemoDataAndPersonalizedInsights:
    @pytest.mark.asyncio
    async def test_demo_data_load_idempotent_and_clear(self, client: AsyncClient):
        reg = await client.post(
            "/api/auth/register",
            json={
                "email": "s8_demo@example.com",
                "password": "StrongPassword123!",
                "timezone": "Asia/Kolkata",
                "monthly_budget": 30000,
                "sleep_target_hours": 7.5,
                "step_goal": 9000,
            },
        )
        assert reg.status_code == 201
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        load1 = await client.post("/api/auth/demo-data", headers=headers)
        assert load1.status_code == 200, load1.text
        body1 = load1.json()
        assert body1["seeded_days"] == 35
        assert body1["total_days"] == 35

        # Idempotent second call should not duplicate dates
        load2 = await client.post("/api/auth/demo-data", headers=headers)
        assert load2.status_code == 200
        assert load2.json()["seeded_days"] == 0
        assert load2.json()["total_days"] == 35

        # Analytics endpoints must succeed and return valid mapped enum types & ML outputs
        dash_res = await client.get("/api/analytics/dashboard", headers=headers)
        assert dash_res.status_code == 200, dash_res.text
        assert dash_res.json()["days_tracked"] == 35

        ins_res = await client.get("/api/analytics/insights", headers=headers)
        assert ins_res.status_code == 200, ins_res.text
        for item in ins_res.json():
            assert item["insight_type"] in {"CORRELATION", "ANOMALY", "TREND", "PREDICTION"}

        cluster_res = await client.get("/api/analytics/clusters", headers=headers)
        assert cluster_res.status_code == 200, cluster_res.text
        assert cluster_res.json() is not None

        pred_res = await client.get("/api/analytics/prediction/tomorrow", headers=headers)
        assert pred_res.status_code == 200, pred_res.text
        assert pred_res.json() is not None

        # Clear removes seeded entries
        clear_res = await client.delete("/api/auth/demo-data", headers=headers)
        assert clear_res.status_code == 200
        assert clear_res.json()["deleted_entries"] == 35

    def test_insight_engine_respects_custom_sleep_and_step_goals(self):
        insights = run_insight_engine(
            {
                "days_tracked": 10,
                "sleep_hours": 7.0,
                "sleep_7d_avg": 7.0,
                "sleep_target_hours": 9.0,
                "steps": 6500,
                "step_goal": 6000,
                "screen_time_hours": 2.0,
                "deep_work_hours": 4.0,
                "daily_spend": 500.0,
            }
        )
        titles = [i.title for i in insights]
        assert "Below-Target Sleep Average" in titles
        assert "Daily Step Goal Achieved" in titles
