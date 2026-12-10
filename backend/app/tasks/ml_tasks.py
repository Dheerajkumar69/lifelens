"""
ML Celery Tasks for LifeLens AI.

Full pipeline triggered when a user submits a new daily entry:
  1. Feature engineering + Life Score (sync, already done in request)
  2. Retrain or run clustering inference
  3. Retrain or run RF regression inference
  4. Run Isolation Forest anomaly detection
  5. Run ARIMA trend forecasting
  6. Run correlation analysis
  7. Run insight engine → persist insights to DB
  8. Invalidate Redis cache
"""

import asyncio
import logging
import uuid
from datetime import date, datetime, timezone

import pandas as pd
from sqlalchemy import select, and_

from app.tasks.celery_app import celery_app
from app.database import AsyncSessionLocal
from app.models.daily_entry import DailyEntry
from app.models.engineered_features import EngineeredFeatures
from app.models.insight import Insight, InsightTypeEnum, SeverityEnum
from app.models.ml_model_metadata import MLModelMetadata
from app.ml.feature_engineering import engineer_features, validate_min_data
from app.ml.life_score import compute_life_score
from app.ml.base import MODELS_DIR
from app.ml.clustering import (
    train_clustering_pipeline, predict_cluster,
    model_exists as cluster_model_exists,
)
from app.ml.regression import (
    train_regression_pipeline, predict_tomorrow,
    model_exists as rf_model_exists,
)
from app.ml.anomaly import (
    train_anomaly_detector, detect_anomaly,
    model_exists as anomaly_model_exists,
)
from app.ml.insight_engine import run_insight_engine, Severity, InsightType
from app.cache.redis_client import invalidate_user_cache

logger = logging.getLogger(__name__)


def run_async(coro):
    """Helper to run async code from sync Celery tasks with clean engine connection teardown."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        return loop.run_until_complete(coro)
    finally:
        try:
            from app.database import engine
            loop.run_until_complete(engine.dispose())
        except Exception:
            pass
        loop.close()


RETRAIN_INTERVAL_DAYS = 7   # Retrain models weekly


@celery_app.task(name="app.tasks.ml_tasks.run_full_pipeline", bind=True, max_retries=2)
def run_full_pipeline(self, user_id: str, entry_date_str: str):
    """
    Full ML pipeline for one user after a new entry is submitted.
    Runs training OR inference depending on model age and data volume.
    """
    import random
    try:
        run_async(_async_full_pipeline(user_id, entry_date_str))
    except ValueError as exc:
        logger.error("Permanent ValueError in run_full_pipeline for user_id=%s: %s", user_id, exc)
        return
    except Exception as exc:
        delay = min(300, (30 * (2 ** self.request.retries)) + random.randint(0, 15))
        raise self.retry(countdown=delay, exc=exc)


async def _async_full_pipeline(user_id: str, entry_date_str: str):
    """Core async ML pipeline logic with its own DB session."""
    async with AsyncSessionLocal() as db:
        await run_pipeline_with_session(db, user_id, entry_date_str)
        await db.commit()

    # Invalidate Redis cache
    await invalidate_user_cache(user_id)


async def run_pipeline_with_session(
    db, user_id: str, entry_date_str: str
) -> None:
    """Run the full ML pipeline (clustering, RF, anomaly, ARIMA, insights) using an active session."""
    uid = uuid.UUID(str(user_id))
    entry_date = date.fromisoformat(entry_date_str)

    # ── Load all entries ──────────────────────────────────────────────
    stmt = select(DailyEntry).where(DailyEntry.user_id == uid).order_by(DailyEntry.date.asc())
    result = await db.execute(stmt)
    entries = result.scalars().all()

    if not entries:
        return

    # Convert to DataFrame
    records = [_entry_to_dict(e) for e in entries]
    df_raw = pd.DataFrame(records)
    df = engineer_features(df_raw)

    has_enough = validate_min_data(df)
    today_row = df[df['date'] == pd.Timestamp(entry_date).date()]
    if today_row.empty:
        return

    # ── Life Score (already computed by request, just ensure up-to-date) ─
    row = today_row.iloc[0]
    def _opt_num(val):
        if val is None or pd.isna(val):
            return None
        return float(val)

    life_data = compute_life_score(
        sleep_score=float(row.get('sleep_score', 0)),
        productivity_score=float(row.get('productivity_score', 0)),
        activity_index=float(row.get('activity_index', 0)),
        finance_score=float(row.get('finance_score', 0)),
        mood_score=_opt_num(row.get('mood_score')),
    )

    # ── Get or create EngineeredFeatures row ─────────────────────────
    feat_stmt = select(EngineeredFeatures).where(
        and_(EngineeredFeatures.user_id == uid, EngineeredFeatures.date == entry_date)
    )
    feat_result = await db.execute(feat_stmt)
    feat_obj = feat_result.scalar_one_or_none()

    if feat_obj is None:
        feat_obj = EngineeredFeatures(user_id=uid, date=entry_date)
        db.add(feat_obj)

    # Write base features
    _write_features_to_obj(feat_obj, row, life_data)

    # ── Clustering ───────────────────────────────────────────────────
    if has_enough:
        try:
            needs_retrain = _should_retrain(user_id, 'kmeans')
            if needs_retrain or not cluster_model_exists(user_id):
                metrics = train_clustering_pipeline(df, user_id)
                await _save_model_metadata(db, uid, 'kmeans', len(df), metrics)

            if cluster_model_exists(user_id):
                cluster_id, cluster_name = predict_cluster(today_row, user_id)
                feat_obj.cluster_label = cluster_id
                feat_obj.cluster_name = cluster_name
        except Exception as exc:
            logger.warning("Clustering step skipped for user_id=%s: %s", user_id, exc)

    # ── Regression ───────────────────────────────────────────────────
    if has_enough:
        try:
            needs_retrain = _should_retrain(user_id, 'rf_regressor')
            if needs_retrain or not rf_model_exists(user_id):
                metrics = train_regression_pipeline(df, user_id)
                await _save_model_metadata(db, uid, 'rf_regressor', len(df), metrics)

            if rf_model_exists(user_id):
                pred = predict_tomorrow(today_row, user_id)
                if pred:
                    feat_obj.predicted_productivity = pred.get('predicted_productivity')
                    feat_obj.pred_confidence_lower = pred.get('confidence_interval', {}).get('lower')
                    feat_obj.pred_confidence_upper = pred.get('confidence_interval', {}).get('upper')
        except Exception as exc:
            logger.warning("Regression step skipped for user_id=%s: %s", user_id, exc)

    # ── Anomaly Detection ────────────────────────────────────────────
    if has_enough:
        try:
            needs_retrain = _should_retrain(user_id, 'isolation_forest')
            if needs_retrain or not anomaly_model_exists(user_id):
                metrics = train_anomaly_detector(df, user_id)
                await _save_model_metadata(db, uid, 'isolation_forest', len(df), metrics)

            if anomaly_model_exists(user_id):
                anomaly_result = detect_anomaly(today_row, user_id, df)
                feat_obj.anomaly_score = anomaly_result.get('anomaly_score')
                feat_obj.is_anomaly = anomaly_result.get('is_anomaly', False)
                feat_obj.anomaly_details = anomaly_result.get('feature_deviations') or {}
                feat_obj.primary_anomaly_feature = anomaly_result.get('primary_anomaly_feature')
        except Exception as exc:
            logger.warning("Anomaly detection step skipped for user_id=%s: %s", user_id, exc)

    feat_obj.computed_at = datetime.now(timezone.utc)

    from app.models.user import User
    user_goals_res = await db.execute(
        select(User.sleep_target_hours, User.step_goal, User.monthly_budget).where(User.id == uid)
    )
    user_goals_row = user_goals_res.first()
    sleep_target_hours = float(user_goals_row[0]) if user_goals_row and user_goals_row[0] else 8.0
    step_goal = int(user_goals_row[1]) if user_goals_row and user_goals_row[1] else 8000
    monthly_budget = float(user_goals_row[2]) if user_goals_row and user_goals_row[2] else 35000.0

    # ── Build insight engine input dict ──────────────────────────────
    insight_data = {
        'sleep_hours': float(row.get('sleep_hours', 0)),
        'sleep_score': float(row.get('sleep_score', 0)),
        'sleep_7d_avg': float(row.get('sleep_hours_7d_avg', row.get('sleep_hours', sleep_target_hours))),
        'sleep_7d_std': float(row.get('sleep_hours_7d_std', 0)),
        'screen_time_hours': float(row.get('screen_time_hours', 0)),
        'social_media_hours': _opt_num(row.get('social_media_hours')),
        'steps': int(row.get('steps', 0)),
        'steps_7d_avg': float(row.get('steps_7d_avg', step_goal)),
        'deep_work_hours': float(row.get('deep_work_hours', 0)),
        'productivity_score': float(row.get('productivity_score', 0)),
        'productivity_7d_avg': float(row.get('productivity_7d_avg', 50)),
        'productivity_score_lag1': _opt_num(row.get('productivity_score_lag1')),
        'spend_ratio': float(row.get('spend_ratio', 1.0)),
        'daily_spend': float(row.get('daily_spend', 0)),
        'mood_score': _opt_num(row.get('mood_score')),
        'mood_score_lag1': _opt_num(row.get('mood_score_lag1')),
        'energy_level': _opt_num(row.get('energy_level')),
        'distraction_level': float(row.get('distraction_level', 0)),
        'distraction_7d_avg': float(row.get('distraction_7d_avg', 0)),
        'is_anomaly': feat_obj.is_anomaly or False,
        'anomaly_score': feat_obj.anomaly_score or 0,
        'primary_anomaly_feature': feat_obj.primary_anomaly_feature,
        'days_tracked': len(df),
        'sleep_target_hours': sleep_target_hours,
        'step_goal': step_goal,
        'monthly_budget': monthly_budget,
    }

    # ── Run Insight Engine ────────────────────────────────────────────
    insight_results = run_insight_engine(insight_data)

    # Persist insights (delete today's first to avoid dupes)
    from sqlalchemy import delete as sa_delete
    await db.execute(
        sa_delete(Insight).where(
            and_(Insight.user_id == uid, Insight.date == entry_date)
        )
    )
    await db.flush()

    # Persist ARIMA trend forecast results to MLModelMetadata
    if has_enough:
        try:
            from app.ml.trend import run_all_trend_forecasts
            trend_results = run_all_trend_forecasts(df)
            if trend_results:
                await _save_model_metadata(db, uid, 'arima', len(df), trend_results)
        except Exception as e:
            import logging
            logging.getLogger(__name__).warning(f'ARIMA forecast failed: {e}')

    insight_type_map = {
        InsightType.SLEEP: InsightTypeEnum.TREND,
        InsightType.DIGITAL: InsightTypeEnum.TREND,
        InsightType.HEALTH: InsightTypeEnum.TREND,
        InsightType.PRODUCTIVITY: InsightTypeEnum.TREND,
        InsightType.FINANCE: InsightTypeEnum.TREND,
        InsightType.CORRELATION: InsightTypeEnum.CORRELATION,
        InsightType.ANOMALY: InsightTypeEnum.ANOMALY,
        InsightType.TREND: InsightTypeEnum.TREND,
        InsightType.PREDICTION: InsightTypeEnum.PREDICTION,
    }
    severity_map = {
        Severity.INFO: SeverityEnum.INFO,
        Severity.WARNING: SeverityEnum.WARNING,
        Severity.CRITICAL: SeverityEnum.CRITICAL,
    }

    seen_insight_keys: set[tuple[InsightTypeEnum, str]] = set()
    for ins in insight_results:
        mapped_type = insight_type_map.get(ins.insight_type, InsightTypeEnum.TREND)
        dedup_key = (mapped_type, ins.title)
        if dedup_key in seen_insight_keys:
            continue
        seen_insight_keys.add(dedup_key)
        new_insight = Insight(
            user_id=uid,
            date=entry_date,
            insight_type=mapped_type,
            severity=severity_map[ins.severity],
            title=ins.title,
            message=ins.message,
            data_payload=ins.data_payload,
        )
        db.add(new_insight)

    await db.flush()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _entry_to_dict(e: DailyEntry) -> dict:
    return {
        'user_id':           str(e.user_id),
        'date':              e.date,
        'sleep_hours':       float(e.sleep_hours),
        'sleep_quality':     e.sleep_quality,
        'screen_time_hours': float(e.screen_time_hours),
        'social_media_hours': float(e.social_media_hours) if e.social_media_hours is not None else None,
        'steps':             e.steps,
        'active_minutes':    e.active_minutes,
        'deep_work_hours':   float(e.deep_work_hours),
        'tasks_completed':   e.tasks_completed,
        'daily_spend':       float(e.daily_spend),
        'mood_score':        e.mood_score,
        'energy_level':      e.energy_level,
    }


def _write_features_to_obj(feat_obj: EngineeredFeatures, row: pd.Series, life_data: dict):
    feat_obj.sleep_score           = row.get('sleep_score')
    feat_obj.distraction_level     = row.get('distraction_level')
    feat_obj.activity_index        = row.get('activity_index')
    feat_obj.productivity_score    = row.get('productivity_score')
    feat_obj.finance_score         = row.get('finance_score')
    feat_obj.spend_ratio           = row.get('spend_ratio')
    feat_obj.sleep_7d_avg          = row.get('sleep_7d_avg')
    feat_obj.sleep_7d_std          = row.get('sleep_7d_std')
    feat_obj.productivity_7d_avg   = row.get('productivity_7d_avg')
    feat_obj.distraction_7d_avg    = row.get('distraction_7d_avg')
    feat_obj.steps_7d_avg          = row.get('steps_7d_avg')
    feat_obj.sleep_score_lag1         = row.get('sleep_score_lag1')
    feat_obj.screen_time_lag1         = row.get('screen_time_lag1')
    feat_obj.activity_index_lag1      = row.get('activity_index_lag1')
    feat_obj.mood_score_lag1          = row.get('mood_score_lag1')
    feat_obj.productivity_score_lag1  = row.get('productivity_score_lag1')   # FIX: was missing
    feat_obj.life_score               = life_data['life_score']
    feat_obj.life_score_sleep      = life_data['life_score_sleep']
    feat_obj.life_score_productivity = life_data['life_score_productivity']
    feat_obj.life_score_health     = life_data['life_score_health']
    feat_obj.life_score_finance    = life_data['life_score_finance']


def _should_retrain(user_id: str, model_type: str) -> bool:
    """
    Time-gate retrain: only retrain if model file doesn't exist OR older than 7 days.
    Prevents retraining on EVERY entry submission (catastrophic for performance).
    """
    from datetime import datetime, timezone

    model_file_map = {
        'kmeans':           MODELS_DIR / f'kmeans_{user_id}.joblib',
        'rf_regressor':     MODELS_DIR / f'rf_{user_id}.joblib',
        'isolation_forest': MODELS_DIR / f'isolation_forest_{user_id}.joblib',
    }
    model_path = model_file_map.get(model_type)
    if model_path is None or not model_path.exists():
        return True

    age = datetime.now(timezone.utc).timestamp() - model_path.stat().st_mtime
    return age > RETRAIN_INTERVAL_DAYS * 86400


async def _save_model_metadata(db, uid, model_type: str, n_samples: int, metrics: dict):
    """Upsert model metadata — update existing row if found, insert if new."""
    from sqlalchemy import and_
    stmt = (
        select(MLModelMetadata)
        .where(and_(
            MLModelMetadata.user_id    == uid,
            MLModelMetadata.model_type == model_type,
            MLModelMetadata.is_active.is_(True),
        ))
    )
    result = await db.execute(stmt)
    existing = result.scalar_one_or_none()

    clean_metrics = {k: v for k, v in metrics.items() if k != 'model_path'}

    if existing:
        existing.trained_at = datetime.now(timezone.utc)
        existing.n_samples  = n_samples
        existing.metrics    = clean_metrics
    else:
        meta = MLModelMetadata(
            user_id    = uid,
            model_type = model_type,
            n_samples  = n_samples,
            metrics    = clean_metrics,
            is_active  = True,
        )
        db.add(meta)


PIPELINE_BATCH_SIZE = 5
PIPELINE_BATCH_STAGGER_SEC = 15
PIPELINE_TASK_EXPIRES_SEC = 82800  # 23 hours (expire before next daily beat)
PIPELINE_CIRCUIT_BREAKER_THRESHOLD = 3
PIPELINE_CIRCUIT_COOLDOWN_SEC = 300


class _PipelineCircuitBreaker:
    """Thread-safe circuit breaker protecting the Celery broker/worker pool during fan-out."""

    def __init__(self, failure_threshold: int, cooldown_seconds: float):
        import threading
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self._consecutive_failures = 0
        self._opened_at: float | None = None
        self._lock = threading.Lock()

    @property
    def is_open(self) -> bool:
        import time
        with self._lock:
            if self._opened_at is None:
                return False
            if time.monotonic() - self._opened_at >= self.cooldown_seconds:
                self._opened_at = None
                self._consecutive_failures = 0
                return False
            return True

    def record_success(self) -> None:
        with self._lock:
            self._consecutive_failures = 0
            self._opened_at = None

    def record_failure(self) -> bool:
        """Record a dispatch failure. Returns True if the circuit breaker just tripped."""
        import time
        with self._lock:
            self._consecutive_failures += 1
            if self._consecutive_failures >= self.failure_threshold:
                self._opened_at = time.monotonic()
                return True
            return False

    def reset(self) -> None:
        with self._lock:
            self._consecutive_failures = 0
            self._opened_at = None


_pipeline_circuit_breaker = _PipelineCircuitBreaker(
    failure_threshold=PIPELINE_CIRCUIT_BREAKER_THRESHOLD,
    cooldown_seconds=PIPELINE_CIRCUIT_COOLDOWN_SEC,
)


@celery_app.task(name="app.tasks.ml_tasks.full_pipeline_for_all_users")
def full_pipeline_for_all_users() -> dict:
    """Daily beat task — retrain/refresh all active users with bounded concurrency & circuit breaker."""
    return run_async(_refresh_all_users())


async def _refresh_all_users() -> dict:
    import logging
    from app.models.user import User

    logger = logging.getLogger(__name__)

    if _pipeline_circuit_breaker.is_open:
        logger.warning("full_pipeline_for_all_users skipped: circuit breaker is open")
        return {
            "status": "circuit_open",
            "total_active_users": 0,
            "dispatched": 0,
            "failed": 0,
            "skipped": 0,
        }

    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User.id).where(User.is_active.is_(True)))
        user_ids = [str(row[0]) for row in result.fetchall()]

    today = date.today().isoformat()
    dispatched = 0
    failed = 0
    skipped = 0

    for idx, uid in enumerate(user_ids):
        if _pipeline_circuit_breaker.is_open:
            skipped = len(user_ids) - idx
            break

        countdown = (dispatched // PIPELINE_BATCH_SIZE) * PIPELINE_BATCH_STAGGER_SEC
        try:
            run_full_pipeline.apply_async(
                args=(uid, today),
                countdown=countdown,
                expires=PIPELINE_TASK_EXPIRES_SEC,
            )
            _pipeline_circuit_breaker.record_success()
            dispatched += 1
        except Exception as exc:
            failed += 1
            tripped = _pipeline_circuit_breaker.record_failure()
            logger.error(f"Failed to dispatch run_full_pipeline for user {uid}: {exc}")
            if tripped:
                logger.error(
                    f"Circuit breaker tripped after {PIPELINE_CIRCUIT_BREAKER_THRESHOLD} "
                    "consecutive dispatch failures; aborting remaining users."
                )
                skipped = len(user_ids) - (idx + 1)
                break

    status_str = "circuit_open" if _pipeline_circuit_breaker.is_open else "completed"
    return {
        "status": status_str,
        "total_active_users": len(user_ids),
        "dispatched": dispatched,
        "failed": failed,
        "skipped": skipped,
    }


# ---------------------------------------------------------------------------
# Phase 7: Background AI Briefing Pre-Generation Tasks
# ---------------------------------------------------------------------------

@celery_app.task(name="app.tasks.ml_tasks.pregenerate_morning_briefings_all_users")
def pregenerate_morning_briefings_all_users():
    """Pre-generates morning briefings for all users so cold-start latency is 0ms."""
    run_async(_pregenerate_briefings_async())


async def _pregenerate_briefings_async():
    from app.models.user import User
    from app.services.briefing_service import BriefingService
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User.id).where(User.is_active == True))  # noqa: E712
        user_ids = [row[0] for row in result.fetchall()]

        today = date.today()
        for uid in user_ids:
            try:
                await BriefingService.get_or_create_morning_briefing(db=db, user_id=uid, target_date=today)
            except Exception:
                await db.rollback()
                continue


@celery_app.task(name="app.tasks.ml_tasks.pregenerate_weekly_reviews_all_users")
def pregenerate_weekly_reviews_all_users():
    """Pre-generates Sunday evening review stories for all users."""
    run_async(_pregenerate_weekly_reviews_async())


async def _pregenerate_weekly_reviews_async():
    from app.models.user import User
    from app.services.briefing_service import BriefingService
    async with AsyncSessionLocal() as db:
        result = await db.execute(select(User.id).where(User.is_active == True))  # noqa: E712
        user_ids = [row[0] for row in result.fetchall()]

        today = date.today()
        for uid in user_ids:
            try:
                await BriefingService.get_or_create_weekly_review(db=db, user_id=uid, target_date=today)
            except Exception:
                await db.rollback()
                continue
