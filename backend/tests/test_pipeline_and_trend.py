"""
Tests for ARIMA trend forecasting (app.ml.trend) and the ML pipeline runner
(app.ml.pipeline_runner) across all data maturity tiers.
"""

from datetime import date, timedelta
import numpy as np
import pandas as pd

from app.ml.trend import (
    check_stationarity,
    fit_arima,
    run_all_trend_forecasts,
    detect_burnout_risk,
    MIN_DATA_FOR_ARIMA,
)
from app.ml.pipeline_runner import run_pipeline, _should_retrain
from app.ml.feature_engineering import engineer_features
import app.ml.base as ml_base


def _make_raw_df(n_days: int, start: date = date(2026, 1, 1)) -> pd.DataFrame:
    rng = np.random.default_rng(42)
    rows = []
    for i in range(n_days):
        d = start + timedelta(days=i)
        rows.append(
            {
                "date": d,
                "sleep_hours": float(np.clip(7.2 + rng.normal(0, 0.7), 4.0, 10.0)),
                "sleep_quality": int(np.clip(round(3.5 + rng.normal(0, 0.8)), 1, 5)),
                "screen_time_hours": float(np.clip(4.0 + rng.normal(0, 1.2), 0.5, 12.0)),
                "social_media_hours": float(np.clip(1.2 + rng.normal(0, 0.5), 0.0, 5.0)),
                "steps": int(np.clip(8000 + rng.normal(0, 2200), 500, 20000)),
                "active_minutes": int(np.clip(35 + rng.normal(0, 15), 0, 120)),
                "calories_burned": int(np.clip(350 + rng.normal(0, 100), 50, 1200)),
                "deep_work_hours": float(np.clip(4.0 + rng.normal(0, 1.2), 0.0, 10.0)),
                "tasks_completed": int(np.clip(5 + rng.normal(0, 2), 0, 15)),
                "daily_spend": float(np.clip(600 + rng.normal(0, 250), 0.0, 5000.0)),
                "mood_score": int(np.clip(round(7 + rng.normal(0, 1.3)), 1, 10)),
                "energy_level": int(np.clip(round(3.5 + rng.normal(0, 0.9)), 1, 5)),
            }
        )
    return pd.DataFrame(rows)


class TestArimaTrendForecasts:
    def test_check_stationarity_short_and_normal_series(self):
        rng = np.random.default_rng(7)
        stationary = pd.Series(rng.normal(70, 3, size=45))
        assert isinstance(check_stationarity(stationary), bool)
        # Too short for adfuller -> returns False gracefully
        assert check_stationarity(pd.Series([1.0, 2.0])) is False

    def test_fit_arima_insufficient_data(self):
        res = fit_arima(pd.Series([60.0, 62.0, 61.0]))
        assert "error" in res
        assert res["trend_direction"] == "stable"
        assert str(MIN_DATA_FOR_ARIMA) in res["error"]

    def test_fit_arima_sufficient_data_returns_forecast_and_ci(self):
        rng = np.random.default_rng(11)
        series = pd.Series(np.linspace(55, 80, 40) + rng.normal(0, 1.0, 40))
        res = fit_arima(series, forecast_days=7)
        assert "error" not in res
        assert len(res["forecast"]) == 7
        assert len(res["conf_lower"]) == 7
        assert len(res["conf_upper"]) == 7
        assert res["trend_direction"] in ("improving", "declining", "stable")
        assert isinstance(res["aic"], float)

    def test_run_all_trend_forecasts_and_burnout_risk(self):
        df = pd.DataFrame(
            {
                "sleep_score": np.linspace(80, 50, 35),
                "productivity_score": np.linspace(80, 50, 35),
                "life_score": np.linspace(80, 55, 35),
            }
        )
        trends = run_all_trend_forecasts(df)
        assert set(trends.keys()) == {"sleep_score", "productivity_score", "life_score"}

        high_risk = detect_burnout_risk(
            {"trend_direction": "declining", "slope_per_day": -2.0},
            {"trend_direction": "declining", "slope_per_day": -1.0},
        )
        assert high_risk["burnout_risk"] is True
        assert high_risk["risk_level"] == "HIGH"

        med_risk = detect_burnout_risk(
            {"trend_direction": "declining", "slope_per_day": -0.8},
            {"trend_direction": "declining", "slope_per_day": -0.9},
        )
        assert med_risk["burnout_risk"] is True
        assert med_risk["risk_level"] == "MEDIUM"

        low_risk = detect_burnout_risk(
            {"trend_direction": "improving", "slope_per_day": 1.0},
            {"trend_direction": "declining", "slope_per_day": -1.0},
        )
        assert low_risk["burnout_risk"] is False
        assert low_risk["risk_level"] == "LOW"


class TestPipelineRunner:
    def test_run_pipeline_missing_entry_date_returns_empty_result(self, tmp_path, monkeypatch):
        monkeypatch.setattr(ml_base, "MODELS_DIR", tmp_path)
        raw = _make_raw_df(10)
        feat = engineer_features(raw)
        res = run_pipeline(feat, "user-missing", date(2025, 1, 1))
        assert res.ml_ran is False

    def test_run_pipeline_rule_based_tier(self, tmp_path, monkeypatch):
        monkeypatch.setattr(ml_base, "MODELS_DIR", tmp_path)
        raw = _make_raw_df(5)
        feat = engineer_features(raw)
        last_date = raw["date"].iloc[-1]
        res = run_pipeline(feat, "user-rule", last_date)
        assert res.ml_ran is True
        assert res.has_enough_data is False
        assert isinstance(res.insights, list)

    def test_run_pipeline_full_ml_tier(self, tmp_path, monkeypatch):
        monkeypatch.setattr(ml_base, "MODELS_DIR", tmp_path)
        import app.ml.clustering as ml_c
        import app.ml.regression as ml_r
        import app.ml.anomaly as ml_a

        for mod in (ml_c, ml_r, ml_a):
            if hasattr(mod, "MODELS_DIR"):
                monkeypatch.setattr(mod, "MODELS_DIR", tmp_path)

        raw = _make_raw_df(65)
        feat = engineer_features(raw)
        last_date = raw["date"].iloc[-1]
        uid = "00000000-0000-0000-0000-000000000099"

        res = run_pipeline(feat, uid, last_date, force_retrain=True)
        assert res.ml_ran is True
        assert res.has_enough_data is True
        assert res.cluster_label is not None
        assert res.predicted_productivity is not None
        assert res.anomaly_score is not None
        assert len(res.trend_results) >= 2
        assert isinstance(res.correlation_findings, list)
        assert isinstance(res.insights, list)

        # Models were just saved, so _should_retrain should be False
        assert _should_retrain(uid, "kmeans") is False
        assert _should_retrain(uid, "unknown_model") is True


class TestFullPipelineForAllUsers:
    def test_beat_schedule_task_is_registered(self):
        from app.tasks.celery_app import celery_app
        import app.tasks.ml_tasks  # noqa: F401

        task_name = celery_app.conf.beat_schedule["daily-ml-refresh"]["task"]
        assert task_name == "app.tasks.ml_tasks.full_pipeline_for_all_users"
        assert task_name in celery_app.tasks

    async def test_refresh_all_users_filters_active_and_staggers_apply_async(
        self, db, monkeypatch
    ):
        import uuid
        from app.models.user import User
        from app.utils.security import hash_password
        import app.tasks.ml_tasks as ml_tasks
        from tests.conftest import TestSessionLocal

        pw = hash_password("TestPass1!")
        active_users = [
            User(id=uuid.uuid4(), email=f"active{i}@lifelens.ai", password_hash=pw, is_active=True)
            for i in range(7)
        ]
        inactive_user = User(
            id=uuid.uuid4(), email="inactive@lifelens.ai", password_hash=pw, is_active=False
        )
        db.add_all([*active_users, inactive_user])
        await db.commit()

        monkeypatch.setattr(ml_tasks, "AsyncSessionLocal", TestSessionLocal)
        ml_tasks._pipeline_circuit_breaker.reset()

        dispatched_calls = []

        def fake_apply_async(*, args, countdown, expires):
            dispatched_calls.append({"args": args, "countdown": countdown, "expires": expires})

        monkeypatch.setattr(ml_tasks.run_full_pipeline, "apply_async", fake_apply_async)

        summary = await ml_tasks._refresh_all_users()
        assert summary["status"] == "completed"
        assert summary["total_active_users"] == 7
        assert summary["dispatched"] == 7
        assert summary["failed"] == 0
        assert summary["skipped"] == 0

        dispatched_ids = {c["args"][0] for c in dispatched_calls}
        assert str(inactive_user.id) not in dispatched_ids
        assert dispatched_ids == {str(u.id) for u in active_users}

        # Verify batch staggering: first 5 have countdown=0, next 2 have countdown=15
        countdowns = [c["countdown"] for c in dispatched_calls]
        assert countdowns[:5] == [0, 0, 0, 0, 0]
        assert countdowns[5:] == [ml_tasks.PIPELINE_BATCH_STAGGER_SEC] * 2
        assert all(c["expires"] == ml_tasks.PIPELINE_TASK_EXPIRES_SEC for c in dispatched_calls)

    async def test_refresh_all_users_circuit_breaker_trips_on_broker_failures(
        self, db, monkeypatch
    ):
        import uuid
        from app.models.user import User
        from app.utils.security import hash_password
        import app.tasks.ml_tasks as ml_tasks
        from tests.conftest import TestSessionLocal

        pw = hash_password("TestPass1!")
        users = [
            User(id=uuid.uuid4(), email=f"cb{i}@lifelens.ai", password_hash=pw, is_active=True)
            for i in range(6)
        ]
        db.add_all(users)
        await db.commit()

        monkeypatch.setattr(ml_tasks, "AsyncSessionLocal", TestSessionLocal)
        ml_tasks._pipeline_circuit_breaker.reset()

        def failing_apply_async(*, args, countdown, expires):
            raise ConnectionError("Redis broker unreachable")

        monkeypatch.setattr(ml_tasks.run_full_pipeline, "apply_async", failing_apply_async)

        summary = await ml_tasks._refresh_all_users()
        assert summary["status"] == "circuit_open"
        assert summary["total_active_users"] == 6
        assert summary["dispatched"] == 0
        assert summary["failed"] == ml_tasks.PIPELINE_CIRCUIT_BREAKER_THRESHOLD
        assert summary["skipped"] == 6 - ml_tasks.PIPELINE_CIRCUIT_BREAKER_THRESHOLD

        # Subsequent call while circuit is open skips immediately
        summary2 = await ml_tasks._refresh_all_users()
        assert summary2["status"] == "circuit_open"
        assert summary2["dispatched"] == 0
        ml_tasks._pipeline_circuit_breaker.reset()
