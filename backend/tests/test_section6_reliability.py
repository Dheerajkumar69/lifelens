"""
Tests for Section 6 (Data Integrity & ML Reliability):
  6.1 Portable ML model storage (S3-compatible) & versioning
  6.2 ARIMA convergence fallback & adfuller result_object=True
  6.3 Per-user monthly_budget / days_in_month in life_score calculation
  6.4 Insight deduplication unique constraint
"""

from __future__ import annotations

import uuid
import warnings
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import pandas as pd
import pytest
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.ml import base as ml_base
from app.ml.trend import check_stationarity, fit_arima
from app.models.daily_entry import DailyEntry
from app.models.insight import Insight, InsightTypeEnum, SeverityEnum
from app.models.user import User
from app.services.briefing_service import BriefingService
from app.utils.security import hash_password


# ── 6.1 Portable ML Model Storage & Versioning ───────────────────────────────


def test_model_versioning_sidecar_and_s3_sync(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(ml_base, "MODELS_DIR", tmp_path)

    # Create a dummy model file
    model_file = tmp_path / "rf_user123.joblib"
    model_file.write_bytes(b"dummy-joblib-bytes")

    meta = ml_base.save_model_artifact(model_file, "rf_regressor", "user123")
    assert meta["model_version"].startswith("v")
    assert meta["trained_at"]
    assert meta["model_type"] == "rf_regressor"

    loaded_meta = ml_base.get_model_metadata(model_file)
    assert loaded_meta is not None
    assert loaded_meta["model_version"] == meta["model_version"]
    assert loaded_meta["trained_at"] == meta["trained_at"]

    # Test S3 upload + ensure_local_model + startup sync with mocked boto3 client
    stored_objects: dict[str, bytes] = {}

    class FakePaginator:
        def paginate(self, Bucket, Prefix):
            contents = [
                {"Key": k}
                for k in stored_objects
                if k.startswith(Prefix)
            ]
            return [{"Contents": contents}]

    fake_s3 = MagicMock()

    def fake_upload(filename, bucket, key):
        stored_objects[key] = Path(filename).read_bytes()

    def fake_download(bucket, key, dest):
        if key not in stored_objects:
            raise FileNotFoundError(key)
        Path(dest).write_bytes(stored_objects[key])

    fake_s3.upload_file.side_effect = fake_upload
    fake_s3.download_file.side_effect = fake_download
    fake_s3.get_paginator.return_value = FakePaginator()

    monkeypatch.setenv("ML_STORAGE_BACKEND", "s3")
    monkeypatch.setenv("ML_S3_BUCKET", "test-lifelens-bucket")
    get_settings.cache_clear()
    monkeypatch.setattr(ml_base, "_get_s3_client", lambda: fake_s3)

    try:
        meta_s3 = ml_base.save_model_artifact(model_file, "rf_regressor", "user123")
        prefix = "lifelens-models/user123"
        assert f"{prefix}/rf_user123.joblib" in stored_objects
        assert f"{prefix}/rf_user123.joblib.meta.json" in stored_objects
        assert f"{prefix}/versions/{meta_s3['model_version']}/rf_user123.joblib" in stored_objects

        # Delete local files and verify ensure_local_model restores them
        model_file.unlink()
        (tmp_path / "rf_user123.joblib.meta.json").unlink()
        assert not model_file.exists()

        assert ml_base.ensure_local_model(model_file, user_id="user123") is True
        assert model_file.read_bytes() == b"dummy-joblib-bytes"
        assert ml_base.get_model_metadata(model_file)["model_version"] == meta_s3["model_version"]

        # Delete again and verify startup sync_models_from_storage restores them
        model_file.unlink()
        (tmp_path / "rf_user123.joblib.meta.json").unlink()
        summary = ml_base.sync_models_from_storage()
        assert summary["backend"] == "s3"
        assert summary["downloaded"] == 2
        assert summary["errors"] == 0
        assert model_file.exists()
    finally:
        monkeypatch.delenv("ML_STORAGE_BACKEND", raising=False)
        monkeypatch.delenv("ML_S3_BUCKET", raising=False)
        get_settings.cache_clear()


# ── 6.2 ARIMA Convergence Fallback & adfuller FutureWarning Fix ──────────────


def test_adfuller_no_future_warning():
    rng = np.random.default_rng(7)
    series = pd.Series(50 + rng.normal(0, 2, size=40))
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        res = check_stationarity(series)
    assert isinstance(res, bool)
    future_warnings = [w for w in caught if issubclass(w.category, FutureWarning)]
    assert future_warnings == []


def test_fit_arima_convergence_warning_falls_back_to_linear(monkeypatch):
    from statsmodels.tools.sm_exceptions import ConvergenceWarning
    from statsmodels.tsa.arima.model import ARIMA

    series = pd.Series([60.0 + i * 0.8 for i in range(35)])

    def failing_fit(self, *args, **kwargs):
        warnings.warn("Simulated MLE convergence failure", ConvergenceWarning)
        return MagicMock()

    monkeypatch.setattr(ARIMA, "fit", failing_fit)

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        res = fit_arima(series, forecast_days=7)

    conv_warnings = [w for w in caught if issubclass(w.category, ConvergenceWarning)]
    assert conv_warnings == []
    assert res["method"] == "linear_fallback"
    assert len(res["forecast"]) == 7
    assert res["trend_direction"] == "improving"
    assert res["slope_per_day"] > 0.5


# ── 6.3 Per-User Budget in Weekly Review Life Score ──────────────────────────


@pytest.mark.asyncio
async def test_weekly_review_uses_user_monthly_budget(db):
    today = date.today()
    pw = hash_password("TestPass1!")

    # User A: tight budget (₹15,000/month -> ~₹500/day); spending ₹2,000/day should penalize finance score
    user_low = User(
        id=uuid.uuid4(),
        email="lowbudget@lifelens.ai",
        full_name="Low Budget",
        password_hash=pw,
        is_active=True,
        monthly_budget=15000.0,
    )
    # User B: high budget (₹90,000/month -> ~₹3,000/day); spending ₹2,000/day is within budget -> 100 finance score
    user_high = User(
        id=uuid.uuid4(),
        email="highbudget@lifelens.ai",
        full_name="High Budget",
        password_hash=pw,
        is_active=True,
        monthly_budget=90000.0,
    )
    db.add_all([user_low, user_high])
    await db.flush()

    for u in (user_low, user_high):
        for offset in range(3):
            db.add(
                DailyEntry(
                    user_id=u.id,
                    date=today - timedelta(days=offset),
                    sleep_hours=7.5,
                    sleep_quality=4,
                    screen_time_hours=3.0,
                    steps=8500,
                    deep_work_hours=5.0,
                    daily_spend=2000.0,
                    mood_score=7,
                    energy_level=4,
                )
            )
    await db.commit()

    rev_low = await BriefingService.get_or_create_weekly_review(db, str(user_low.id), target_date=today)
    rev_high = await BriefingService.get_or_create_weekly_review(db, str(user_high.id), target_date=today)

    assert rev_high["avg_life_score"] > rev_low["avg_life_score"]


# ── 6.4 Insight Deduplication Unique Constraint ──────────────────────────────


@pytest.mark.asyncio
async def test_insight_unique_constraint_prevents_duplicates(db, test_user):
    today = date.today()
    i1 = Insight(
        user_id=test_user.id,
        date=today,
        insight_type=InsightTypeEnum.TREND,
        severity=SeverityEnum.WARNING,
        title="Low Physical Activity",
        message="First message",
    )
    db.add(i1)
    await db.commit()

    i2 = Insight(
        user_id=test_user.id,
        date=today,
        insight_type=InsightTypeEnum.TREND,
        severity=SeverityEnum.WARNING,
        title="Low Physical Activity",
        message="Duplicate message",
    )
    db.add(i2)
    with pytest.raises(IntegrityError):
        await db.commit()
    await db.rollback()
