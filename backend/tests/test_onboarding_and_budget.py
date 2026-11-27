"""
Tests for Section 3.1 (Onboarding Flag & Empty Dashboard) and
Section 3.2 (User-Configurable Monthly Budget & Currency).
"""

from datetime import date, datetime, timezone
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.daily_entry import DailyEntry
from app.models.telemetry import FinancialTransaction
from app.models.user import User
from app.services.briefing_service import BriefingService
from app.services.telemetry_service import get_transaction_summary
from app.ml.risk_forecaster import forecast_budget_overrun, BudgetRiskStatus


@pytest.mark.asyncio
async def test_user_defaults_on_register(client: AsyncClient):
    """Newly registered users start with has_completed_onboarding=False, budget=35000, currency=INR."""
    res = await client.post(
        "/api/auth/register",
        json={
            "email": "newuser@lifelens.ai",
            "password": "Password123!",
            "full_name": "New User",
        },
    )
    assert res.status_code == 201
    token = res.json()["access_token"]

    me_res = await client.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert me_res.status_code == 200
    body = me_res.json()
    assert body["has_completed_onboarding"] is False
    assert body["monthly_budget"] == 35000.0
    assert body["currency"] == "INR"


@pytest.mark.asyncio
async def test_patch_settings_requires_auth(client: AsyncClient):
    """PATCH /api/auth/settings rejects unauthenticated requests."""
    res = await client.patch(
        "/api/auth/settings",
        json={"monthly_budget": 2000.0, "currency": "USD"},
    )
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_patch_settings_updates_and_validates(
    client: AsyncClient, auth_headers: dict
):
    """PATCH /api/auth/settings persists budget, currency (normalized), and onboarding flag."""
    res = await client.patch(
        "/api/auth/settings",
        headers=auth_headers,
        json={
            "monthly_budget": 2400.5,
            "currency": "usd",
            "has_completed_onboarding": True,
            "full_name": "Alex Rivera",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["monthly_budget"] == 2400.5
    assert data["currency"] == "USD"
    assert data["has_completed_onboarding"] is True
    assert data["full_name"] == "Alex Rivera"

    # Reject non-positive budget
    bad_budget = await client.patch(
        "/api/auth/settings",
        headers=auth_headers,
        json={"monthly_budget": -100},
    )
    assert bad_budget.status_code == 422

    # Reject invalid currency format
    bad_curr = await client.patch(
        "/api/auth/settings",
        headers=auth_headers,
        json={"currency": "INVALID"},
    )
    assert bad_curr.status_code == 422


@pytest.mark.asyncio
async def test_empty_dashboard_returns_zero_days_tracked(
    client: AsyncClient, auth_headers: dict
):
    """GET /api/analytics/dashboard returns days_tracked == 0 for a user with no entries."""
    res = await client.get("/api/analytics/dashboard", headers=auth_headers)
    assert res.status_code == 200
    data = res.json()
    assert data["days_tracked"] == 0
    assert data["trend_data"] == []
    assert data["top_insights"] == []


@pytest.mark.asyncio
async def test_risk_forecaster_uses_custom_currency_and_budget():
    """forecast_budget_overrun formats advice with the user's currency and compares against their budget."""
    res = forecast_budget_overrun(
        current_spend=1500.0,
        current_discretionary_spend=500.0,
        monthly_budget=1000.0,
        as_of_date=date(2026, 11, 15),
        currency="USD",
    )
    assert res.monthly_budget == 1000.0
    assert res.currency == "USD"
    assert res.risk_status == BudgetRiskStatus.DEFICIT_EXCEEDED
    assert "$1,000" in res.actionable_advice
    assert "₹" not in res.actionable_advice


@pytest.mark.asyncio
async def test_briefing_and_risk_service_thread_user_budget(
    db: AsyncSession, test_user: User
):
    """BriefingService.compute_risk_forecasts and morning briefing use User.monthly_budget & currency."""
    test_user.monthly_budget = 2000.0
    test_user.currency = "USD"
    db.add(
        DailyEntry(
            user_id=test_user.id,
            date=date.today(),
            sleep_hours=7.5,
            sleep_quality=4,
            screen_time_hours=3.0,
            steps=8500,
            deep_work_hours=4.0,
            daily_spend=2500.0,
            mood_score=4,
            energy_level=4,
        )
    )
    await db.commit()

    risk = await BriefingService.get_composite_risk_forecasts(
        db, str(test_user.id), target_date=date.today()
    )
    assert risk.budget_overrun.monthly_budget == 2000.0
    assert risk.budget_overrun.currency == "USD"
    assert risk.budget_overrun.risk_status == BudgetRiskStatus.DEFICIT_EXCEEDED
    assert "$" in risk.budget_overrun.actionable_advice

    briefing = await BriefingService.get_or_create_morning_briefing(
        db, str(test_user.id), target_date=date.today()
    )
    budget_alerts = [a for a in briefing["risk_alerts"] if a["type"] == "BUDGET"]
    assert len(budget_alerts) == 1
    assert "$" in budget_alerts[0]["title"]
    assert "₹" not in budget_alerts[0]["title"]


@pytest.mark.asyncio
async def test_telemetry_summary_uses_user_budget(
    db: AsyncSession, test_user: User
):
    """telemetry_service.get_transaction_summary uses User.monthly_budget & currency."""
    test_user.monthly_budget = 10000.0
    test_user.currency = "EUR"
    db.add(
        FinancialTransaction(
            user_id=test_user.id,
            amount=12000.0,
            category="Dining",
            merchant="Bistro",
            is_discretionary=True,
            timestamp=datetime.now(timezone.utc),
        )
    )
    await db.commit()

    summary = await get_transaction_summary(db, str(test_user.id))
    assert summary.monthly_budget == 10000.0
    assert summary.currency == "EUR"
    assert summary.budget_remaining == 0.0
    assert summary.budget_run_rate_status == "DEFICIT_EXCEEDED"
