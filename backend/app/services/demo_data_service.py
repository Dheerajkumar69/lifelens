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
from app.ml.insight_engine import run_insight_engine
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

    # Generate personalized rule-based insights for the latest entry
    if all_entries:
        latest = all_entries[-1]
        feat_res = await db.execute(
            select(EngineeredFeatures).where(
                EngineeredFeatures.user_id == uid,
                EngineeredFeatures.date == latest.date,
            )
        )
        feat = feat_res.scalar_one_or_none()
        insight_data = {
            "sleep_hours": float(latest.sleep_hours),
            "sleep_score": float(feat.sleep_score if feat and feat.sleep_score is not None else 70),
            "sleep_7d_avg": float(feat.sleep_7d_avg if feat and feat.sleep_7d_avg is not None else latest.sleep_hours),
            "sleep_7d_std": float(feat.sleep_7d_std if feat and feat.sleep_7d_std is not None else 0.5),
            "screen_time_hours": float(latest.screen_time_hours),
            "social_media_hours": latest.social_media_hours,
            "steps": int(latest.steps),
            "steps_7d_avg": float(feat.steps_7d_avg if feat and feat.steps_7d_avg is not None else latest.steps),
            "deep_work_hours": float(latest.deep_work_hours),
            "productivity_score": float(feat.productivity_score if feat and feat.productivity_score is not None else 65),
            "productivity_7d_avg": float(feat.productivity_7d_avg if feat and feat.productivity_7d_avg is not None else 65),
            "spend_ratio": float(feat.spend_ratio if feat and feat.spend_ratio is not None else 1.0),
            "daily_spend": float(latest.daily_spend),
            "mood_score": latest.mood_score,
            "energy_level": latest.energy_level,
            "distraction_level": float(feat.distraction_level if feat and feat.distraction_level is not None else 0),
            "distraction_7d_avg": float(feat.distraction_7d_avg if feat and feat.distraction_7d_avg is not None else 0),
            "days_tracked": len(all_entries),
            "sleep_target_hours": sleep_target,
            "step_goal": step_goal,
            "monthly_budget": float(user.monthly_budget or 35000.0),
        }
        insights = run_insight_engine(insight_data)
        await db.execute(
            delete(Insight).where(Insight.user_id == uid, Insight.date == latest.date)
        )
        await db.flush()
        for ins in insights:
            db.add(
                Insight(
                    user_id=uid,
                    date=latest.date,
                    insight_type=ins.insight_type.value,
                    severity=ins.severity.value,
                    title=ins.title,
                    message=ins.message,
                    data_payload=ins.data_payload,
                )
            )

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
