"""
In-App Demo Data Service for LifeLens AI (Section 8).

Allows first-time users to load or clear 35 days of realistic synthetic
lifestyle data from within the app so they can explore Dashboard, Insights,
and Analytics before committing to daily logging.
"""

from __future__ import annotations

import logging
import random
import uuid
from datetime import date, timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import invalidate_user_cache
from app.models.briefing import Briefing
from app.models.daily_entry import DailyEntry
from app.models.engineered_features import EngineeredFeatures
from app.models.insight import Insight
from app.models.user import User
from app.services.analytics_service import compute_and_store_features

logger = logging.getLogger("lifelens.demo_data")


async def seed_demo_data_for_user(
    db: AsyncSession,
    user_id: str,
    days: int = 35,
    reset: bool = False,
) -> dict:
    """
    Generate up to `days` (default 35) of realistic synthetic DailyEntry rows
    for the authenticated user, compute EngineeredFeature + Life Score for each
    day, and generate initial personalized Insight rows for the latest day.
    Idempotent: skips dates that already have entries unless `reset=True`.
    """
    uid = uuid.UUID(str(user_id))
    user_res = await db.execute(select(User).where(User.id == uid))
    user = user_res.scalar_one_or_none()
    if not user:
        raise ValueError("User not found.")

    if reset:
        await clear_demo_data_for_user(db, user_id)

    existing_res = await db.execute(
        select(DailyEntry.date).where(DailyEntry.user_id == uid)
    )
    existing_dates = set(existing_res.scalars().all())

    rng = random.Random(42)
    today = date.today()
    n_seeded = 0

    daily_budget = max(100.0, float(user.monthly_budget or 35000.0) / 30.0)
    sleep_target = float(getattr(user, "sleep_target_hours", 8.0) or 8.0)
    step_goal = int(getattr(user, "step_goal", 8000) or 8000)

    for i in range(days, 0, -1):
        entry_date = today - timedelta(days=i)
        if entry_date in existing_dates:
            continue

        t = i / max(1, days)
        is_anomaly_day = (i == 20)

        sleep_base = (sleep_target - 1.5) + 1.8 * (1 - t)
        sleep_hours = round(max(4.0, min(9.5, sleep_base + rng.gauss(0, 0.7))), 1)
        sleep_quality = max(
            1, min(5, round((sleep_hours / max(6.0, sleep_target)) * 4 + rng.randint(-1, 1)))
        )

        screen_time = round(
            max(0.5, min(10.0, (3.2 if not is_anomaly_day else 8.0) + rng.gauss(0, 0.9))),
            1,
        )
        social_media = round(
            min(screen_time * 0.7, max(0.0, screen_time * 0.4 + rng.gauss(0, 0.3))),
            1,
        )

        steps = max(
            500,
            int((step_goal if not is_anomaly_day else 1400) + rng.gauss(0, step_goal * 0.28)),
        )
        active_min = max(0, int(steps / 100 + rng.gauss(0, 10)))

        deep_work = round(
            max(0.0, min(10.0, (4.0 if not is_anomaly_day else 0.5) + rng.gauss(0, 1.1))),
            1,
        )
        tasks_done = max(0, int(deep_work * 1.5 + rng.randint(-2, 3)))

        base_spend = daily_budget * 0.65
        daily_spend = round(
            max(0.0, (base_spend * 3.5 if is_anomaly_day else base_spend) + rng.gauss(0, base_spend * 0.3)),
            0,
        )

        mood = max(
            1,
            min(
                10,
                round(
                    5
                    + (sleep_hours - 6.0) * 0.8
                    + rng.gauss(0, 1.3)
                    - (screen_time - 3.0) * 0.3
                ),
            ),
        )
        energy = max(1, min(5, round(mood / 2)))

        entry = DailyEntry(
            user_id=uid,
            date=entry_date,
            sleep_hours=sleep_hours,
            sleep_quality=sleep_quality,
            screen_time_hours=screen_time,
            social_media_hours=social_media,
            steps=steps,
            active_minutes=active_min,
            deep_work_hours=deep_work,
            tasks_completed=tasks_done,
            daily_spend=daily_spend,
            spend_category="Food & Dining" if i % 2 == 0 else "Transport",
            mood_score=mood,
            energy_level=energy,
        )
        db.add(entry)
        n_seeded += 1

    await db.commit()

    # Compute features + life scores for all user entries
    all_res = await db.execute(
        select(DailyEntry).where(DailyEntry.user_id == uid).order_by(DailyEntry.date.asc())
    )
    all_entries = list(all_res.scalars().all())
    for entry in all_entries:
        try:
            await compute_and_store_features(db, str(uid), entry.date)
        except Exception as exc:
            logger.warning("Feature compute failed for %s: %s", entry.date, exc)

    # Run the full ML pipeline (clustering, RF, anomaly, ARIMA, and enum-safe insights)
    # on the latest seeded day so dashboard, insights, clusters, and forecasts work immediately.
    if all_entries:
        from app.tasks.ml_tasks import run_pipeline_with_session
        latest = all_entries[-1]
        await run_pipeline_with_session(db, str(uid), str(latest.date))

    await db.commit()
    await invalidate_user_cache(str(uid))

    return {
        "seeded_days": n_seeded,
        "total_days": len(all_entries),
        "message": f"Loaded {n_seeded} demo days ({len(all_entries)} total days tracked).",
    }


async def clear_demo_data_for_user(db: AsyncSession, user_id: str) -> dict:
    """Clear daily entries, engineered features, insights, and briefings for a user."""
    uid = uuid.UUID(str(user_id))
    await db.execute(delete(Insight).where(Insight.user_id == uid))
    await db.execute(delete(Briefing).where(Briefing.user_id == uid))
    await db.execute(delete(EngineeredFeatures).where(EngineeredFeatures.user_id == uid))
    res = await db.execute(delete(DailyEntry).where(DailyEntry.user_id == uid))
    deleted_count = int(res.rowcount or 0)
    await db.commit()
    await invalidate_user_cache(str(uid))
    return {
        "deleted_entries": deleted_count,
        "message": f"Cleared {deleted_count} entries and associated insights.",
    }
