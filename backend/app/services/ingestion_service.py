import uuid
import hashlib
import json
import logging
import math
from datetime import date, datetime, time, timezone
from sqlalchemy import select, and_, func, desc
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException, status

from app.config import get_settings
from app.models.daily_entry import DailyEntry
from app.models.telemetry import FinancialTransaction, AppUsageSession, SleepInterval
from app.utils.date_utils import ensure_utc, utc_date
from app.models.connector import (
    DataConnector,
    ConnectorSyncLog,
    DataConnectorType,
    DataConnectorStatus,
    SyncLogStatus,
)
from app.utils.ingestion_utils import (
    parse_bedtime_string as _parse_bedtime,
    categorize_merchant,
    parse_csv_statement as parse_csv_statement_rows,
    verify_hmac_sha256,
)
from app.services import telemetry_service
from app.schemas.ingestion import (
    HealthIngestPayload,
    HealthBatchIngestPayload,
    UsageIngestPayload,
    SmsIngestPayload,
    StatementIngestPayload,
    WebhookPayload,
    SyncResultResponse,
)

settings = get_settings()
logger = logging.getLogger("lifelens.ingestion")

DEFAULT_CONNECTORS = [
    DataConnectorType.NATIVE.value,
    DataConnectorType.APPLE_HEALTH.value,
    DataConnectorType.GOOGLE_HEALTH_CONNECT.value,
    DataConnectorType.DEVICE_USAGE.value,
    DataConnectorType.SMS_PARSER.value,
    DataConnectorType.PLAID.value,
    DataConnectorType.FINVU_AA.value,
    DataConnectorType.CSV_STATEMENT.value,
]


def _to_uuid(val: str | uuid.UUID) -> uuid.UUID:
    return val if isinstance(val, uuid.UUID) else uuid.UUID(val)


# ============================================================================
# 1. Connector Management Service
# ============================================================================

async def get_or_create_connectors(db: AsyncSession, user_id: str) -> list[DataConnector]:
    """Retrieve all connectors for a user, provisioning defaults if not present."""
    uid = _to_uuid(user_id)
    stmt = select(DataConnector).where(DataConnector.user_id == uid).order_by(DataConnector.connector_type)
    result = await db.execute(stmt)
    existing = {c.connector_type: c for c in result.scalars().all()}

    missing = [c_type for c_type in DEFAULT_CONNECTORS if c_type not in existing]
    if missing:
        for c_type in missing:
            conn = DataConnector(
                id=uuid.uuid4(),
                user_id=uid,
                connector_type=c_type,
                status=DataConnectorStatus.DISCONNECTED.value,
                is_enabled=False,
                sync_frequency_minutes=360,
                total_records_synced=0,
            )
            db.add(conn)
            existing[c_type] = conn
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            res = await db.execute(stmt)
            existing = {c.connector_type: c for c in res.scalars().all()}

    return list(existing.values())


async def toggle_connector(
    db: AsyncSession, user_id: str, connector_type: str, is_enabled: bool
) -> DataConnector:
    """Enable or disable a specific connector."""
    uid = _to_uuid(user_id)
    c_type_upper = connector_type.upper()
    stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == c_type_upper)
    )
    result = await db.execute(stmt)
    connector = result.scalar_one_or_none()

    if not connector:
        connector = DataConnector(
            id=uuid.uuid4(),
            user_id=uid,
            connector_type=c_type_upper,
            status=DataConnectorStatus.CONNECTED.value if is_enabled else DataConnectorStatus.DISCONNECTED.value,
            is_enabled=is_enabled,
            sync_frequency_minutes=360,
            total_records_synced=0,
        )
        db.add(connector)
    else:
        connector.is_enabled = is_enabled
        if not is_enabled:
            connector.status = DataConnectorStatus.DISCONNECTED.value
        elif connector.status == DataConnectorStatus.DISCONNECTED.value:
            connector.status = DataConnectorStatus.CONNECTED.value

    await db.commit()
    await db.refresh(connector)
    return connector


# ============================================================================
# 2. HealthKit & Health Connect Ingestion
# ============================================================================

async def _apply_health_record(
    db: AsyncSession, uid: uuid.UUID, payload: HealthIngestPayload
) -> tuple[str, int, int, int]:
    """
    Applies a single HealthIngestPayload to DailyEntry and SleepInterval without
    committing or writing connector logs. Returns (source_type, entries_updated,
    stored_intervals, dedup_intervals).
    """
    bedtime = _parse_bedtime(payload.sleep_bedtime)
    entries_updated = 0

    source_type = payload.source.upper()
    if source_type not in (
        DataConnectorType.NATIVE.value,
        DataConnectorType.APPLE_HEALTH.value,
        DataConnectorType.GOOGLE_HEALTH_CONNECT.value,
    ):
        # MANUAL and unknown sources belong to LifeLens' own tracker. Never
        # report them as Apple Health.
        source_type = DataConnectorType.NATIVE.value

    if payload.auto_merge_daily_entry:
        stmt = select(DailyEntry).where(
            and_(DailyEntry.user_id == uid, DailyEntry.date == payload.date)
        )
        result = await db.execute(stmt)
        entry = result.scalar_one_or_none()

        if entry:
            if payload.sleep_hours is not None:
                entry.sleep_hours = payload.sleep_hours
            if payload.sleep_quality is not None:
                entry.sleep_quality = payload.sleep_quality
            if bedtime is not None:
                entry.sleep_bedtime = bedtime
            if payload.steps is not None:
                entry.steps = payload.steps
            if payload.active_minutes is not None:
                entry.active_minutes = payload.active_minutes
            if payload.calories_burned is not None:
                entry.calories_burned = payload.calories_burned
            if payload.resting_heart_rate is not None:
                entry.resting_heart_rate = int(round(payload.resting_heart_rate))
        else:
            entry = DailyEntry(
                id=uuid.uuid4(),
                user_id=uid,
                date=payload.date,
                sleep_hours=payload.sleep_hours if payload.sleep_hours is not None else 0.0,
                sleep_quality=payload.sleep_quality if payload.sleep_quality is not None else 3,
                sleep_bedtime=bedtime,
                steps=payload.steps if payload.steps is not None else 0,
                active_minutes=payload.active_minutes,
                calories_burned=payload.calories_burned,
                resting_heart_rate=(
                    int(round(payload.resting_heart_rate))
                    if payload.resting_heart_rate is not None
                    else None
                ),
                screen_time_hours=0.0,
                deep_work_hours=0.0,
                daily_spend=0.0,
            )
            db.add(entry)
        entries_updated = 1

    # Granular sleep intervals: derive duration from the timestamps, dedupe
    # retries, then roll up so DailyEntry agrees with the sleep summary.
    stored_intervals = 0
    dedup_intervals = 0
    if payload.sleep_intervals:
        min_start = min(ensure_utc(i.start_time) for i in payload.sleep_intervals)
        max_start = max(ensure_utc(i.start_time) for i in payload.sleep_intervals)
        existing_res = await db.execute(
            select(SleepInterval).where(
                and_(
                    SleepInterval.user_id == uid,
                    SleepInterval.start_time >= min_start,
                    SleepInterval.start_time <= max_start,
                )
            )
        )
        existing_keys = {
            (ensure_utc(i.start_time), ensure_utc(i.end_time), i.stage.upper())
            for i in existing_res.scalars().all()
        }
        for interval in payload.sleep_intervals:
            start_dt = ensure_utc(interval.start_time)
            end_dt = ensure_utc(interval.end_time)
            stage = interval.stage.upper()
            key = (start_dt, end_dt, stage)
            if key in existing_keys:
                dedup_intervals += 1
                continue
            dur_mins = int((end_dt - start_dt).total_seconds() // 60)
            if dur_mins <= 0:
                continue
            db.add(
                SleepInterval(
                    id=uuid.uuid4(),
                    user_id=uid,
                    date=payload.date,
                    stage=stage,
                    start_time=start_dt,
                    end_time=end_dt,
                    duration_minutes=dur_mins,
                )
            )
            existing_keys.add(key)
            stored_intervals += 1

        if stored_intervals and payload.auto_merge_daily_entry:
            await db.flush()
            await telemetry_service._rollup_sleep_intervals(
                db,
                uid,
                payload.date,
                resting_hr=(
                    int(round(payload.resting_heart_rate))
                    if payload.resting_heart_rate is not None
                    else None
                ),
            )
            entries_updated = 1

    return source_type, entries_updated, stored_intervals, dedup_intervals


async def _upsert_connector_and_log(
    db: AsyncSession,
    uid: uuid.UUID,
    source_type: str,
    synced_at: datetime,
    records_ingested: int,
    dedup_count: int,
    details: dict,
) -> None:
    c_stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == source_type)
    )
    c_res = await db.execute(c_stmt)
    connector = c_res.scalar_one_or_none()
    if not connector:
        connector = DataConnector(
            id=uuid.uuid4(),
            user_id=uid,
            connector_type=source_type,
            status=DataConnectorStatus.CONNECTED.value,
            is_enabled=True,
            sync_frequency_minutes=360,
            total_records_synced=0,
        )
        db.add(connector)
    connector.status = DataConnectorStatus.CONNECTED.value
    connector.last_sync_at = synced_at
    connector.total_records_synced += records_ingested
    connector.error_message = None

    # A zero-record sync is a successful no-op, not a failure.
    log = ConnectorSyncLog(
        id=uuid.uuid4(),
        connector_id=connector.id,
        user_id=uid,
        connector_type=source_type,
        status=SyncLogStatus.SUCCESS.value,
        records_ingested=records_ingested,
        records_deduplicated=dedup_count,
        details_json=json.dumps(details),
    )
    db.add(log)


async def ingest_health_data(
    db: AsyncSession, user_id: str, payload: HealthIngestPayload
) -> SyncResultResponse:
    """
    Ingests normalized sleep, activity, and vital metrics from a device tracker.

    Every metric is optional, so a payload only touches the fields it actually
    carries: a pedometer sync must not erase sleep, and a sleep sync must not
    erase steps. Granular sleep intervals always win over a scalar
    ``sleep_hours`` because their durations are derived from timestamps.
    """
    uid = _to_uuid(user_id)
    from app.models.user import User
    user_exists = await db.execute(select(User.id).where(User.id == uid))
    if user_exists.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    synced_at = datetime.now(timezone.utc)
    source_type, entries_updated, stored_intervals, dedup_intervals = await _apply_health_record(
        db, uid, payload
    )
    records_ingested = entries_updated + stored_intervals
    details = {
        "date": str(payload.date),
        "source_app": payload.source_app,
        "sleep_hours": payload.sleep_hours,
        "steps": payload.steps,
        "resting_heart_rate": payload.resting_heart_rate,
        "sleep_intervals": stored_intervals,
    }
    await _upsert_connector_and_log(
        db, uid, source_type, synced_at, records_ingested, dedup_intervals, details
    )
    await db.commit()

    return SyncResultResponse(
        success=records_ingested > 0,
        connector_type=source_type,
        records_ingested=records_ingested,
        records_deduplicated=dedup_intervals,
        daily_entries_updated=entries_updated,
        details=details,
        synced_at=synced_at,
    )


async def ingest_health_batch(
    db: AsyncSession, user_id: str, payload: HealthBatchIngestPayload
) -> SyncResultResponse:
    """
    Batch-ingests multiple daily HealthIngestPayload records (e.g. 7 or 30 days
    from Android Health Connect / Google Fit) in a single transaction.
    """
    uid = _to_uuid(user_id)
    from app.models.user import User
    user_exists = await db.execute(select(User.id).where(User.id == uid))
    if user_exists.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    synced_at = datetime.now(timezone.utc)
    total_entries = 0
    total_intervals = 0
    total_dedup = 0
    primary_source = DataConnectorType.GOOGLE_HEALTH_CONNECT.value
    source_apps: set[str] = set()
    dates: list[str] = []

    for idx, record in enumerate(payload.records):
        src, entries_updated, stored_intervals, dedup_intervals = await _apply_health_record(
            db, uid, record
        )
        if idx == 0:
            primary_source = src
        total_entries += entries_updated
        total_intervals += stored_intervals
        total_dedup += dedup_intervals
        if record.source_app:
            source_apps.add(record.source_app)
        dates.append(str(record.date))

    records_ingested = total_entries + total_intervals
    details = {
        "days_processed": len(payload.records),
        "date_range": [min(dates), max(dates)] if dates else [],
        "source_apps": sorted(source_apps),
        "sleep_intervals": total_intervals,
    }
    await _upsert_connector_and_log(
        db, uid, primary_source, synced_at, records_ingested, total_dedup, details
    )
    await db.commit()

    return SyncResultResponse(
        success=records_ingested > 0 or total_dedup > 0,
        connector_type=primary_source,
        records_ingested=records_ingested,
        records_deduplicated=total_dedup,
        daily_entries_updated=total_entries,
        details=details,
        synced_at=synced_at,
    )


# ============================================================================
# 3. Device Usage & Screen Time Ingestion
# ============================================================================

async def ingest_device_usage_data(
    db: AsyncSession, user_id: str, payload: UsageIngestPayload
) -> SyncResultResponse:
    """
    Ingests per-app foreground intervals from Android UsageStatsManager or iOS Screen Time.
    Deduplicates sessions, identifies circadian late-night screen time, and updates DailyEntry.
    """
    uid = _to_uuid(user_id)
    from app.models.user import User
    user_exists = await db.execute(select(User.id).where(User.id == uid))
    if user_exists.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    synced_at = datetime.now(timezone.utc)
    ingested_count = 0
    dedup_count = 0
    entries_updated = 0

    # Process app sessions
    for item in payload.sessions:
        # Check duplicate by (user_id, app_name, start_time)
        dup_stmt = select(AppUsageSession).where(
            and_(
                AppUsageSession.user_id == uid,
                AppUsageSession.app_name == item.app_name.strip(),
                AppUsageSession.start_time == item.start_time,
            )
        )
        dup_res = await db.execute(dup_stmt)
        if dup_res.scalar_one_or_none():
            dedup_count += 1
            continue

        # Derive late night if None (22:00 to 05:59)
        is_late = item.is_late_night
        if is_late is None:
            hr = item.start_time.hour
            is_late = hr >= 22 or hr < 6

        session = AppUsageSession(
            id=uuid.uuid4(),
            user_id=uid,
            app_name=item.app_name.strip(),
            app_category=item.app_category.strip(),
            duration_minutes=item.duration_minutes,
            start_time=item.start_time,
            is_late_night=is_late,
        )
        db.add(session)
        ingested_count += 1

    # Merge into DailyEntry if requested
    if payload.auto_merge_daily_entry:
        stmt = select(DailyEntry).where(
            and_(DailyEntry.user_id == uid, DailyEntry.date == payload.date)
        )
        result = await db.execute(stmt)
        entry = result.scalar_one_or_none()

        social_hrs = payload.social_media_hours
        if social_hrs is None and payload.sessions:
            social_mins = sum(
                s.duration_minutes
                for s in payload.sessions
                if s.app_category.lower() in ("social media", "social", "networking")
            )
            social_hrs = round(social_mins / 60.0, 2)

        if entry:
            entry.screen_time_hours = payload.total_screen_time_hours
            if social_hrs is not None:
                entry.social_media_hours = social_hrs
            if payload.unlock_count is not None:
                entry.unlock_count = payload.unlock_count
        else:
            entry = DailyEntry(
                id=uuid.uuid4(),
                user_id=uid,
                date=payload.date,
                sleep_hours=0.0,
                sleep_quality=3,
                steps=0,
                screen_time_hours=payload.total_screen_time_hours,
                social_media_hours=social_hrs,
                unlock_count=payload.unlock_count,
                deep_work_hours=0.0,
                daily_spend=0.0,
            )
            db.add(entry)
        entries_updated = 1

    # Update connector state
    c_stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == DataConnectorType.DEVICE_USAGE.value)
    )
    c_res = await db.execute(c_stmt)
    connector = c_res.scalar_one_or_none()
    if connector:
        connector.status = DataConnectorStatus.CONNECTED.value
        connector.last_sync_at = synced_at
        connector.total_records_synced += ingested_count
        connector.error_message = None

    log = ConnectorSyncLog(
        id=uuid.uuid4(),
        connector_id=connector.id if connector else None,
        user_id=uid,
        connector_type=DataConnectorType.DEVICE_USAGE.value,
        status=SyncLogStatus.SUCCESS.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        details_json=f'{{"date":"{payload.date}","screen_time_hours":{payload.total_screen_time_hours},"sessions":{len(payload.sessions)}}}',
    )
    db.add(log)
    await db.commit()

    return SyncResultResponse(
        success=True,
        connector_type=DataConnectorType.DEVICE_USAGE.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        daily_entries_updated=entries_updated,
        details={
            "date": str(payload.date),
            "screen_time_hours": payload.total_screen_time_hours,
            "social_media_hours": payload.social_media_hours,
            "sessions_ingested": ingested_count,
        },
        synced_at=synced_at,
    )


# ============================================================================
# 4. Financial SMS Ingestion & Aggregation
# ============================================================================

async def ingest_sms_transactions(
    db: AsyncSession, user_id: str, payload: SmsIngestPayload
) -> SyncResultResponse:
    """
    Ingests on-device parsed SMS transactions (UPI, Debit cards, Netbanking).
    Deduplicates via deterministic external_id, saves individual records to
    financial_transactions, and recalculates DailyEntry.daily_spend for all affected dates.
    """
    uid = _to_uuid(user_id)
    from app.models.user import User
    user_exists = await db.execute(select(User.id).where(User.id == uid))
    if user_exists.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    synced_at = datetime.now(timezone.utc)
    ingested_count = 0
    dedup_count = 0
    affected_dates: set[date] = set()
    seen_ext_ids: set[str] = set()

    candidate_ext_ids = {item.external_id.strip() for item in payload.transactions}
    existing_ext_ids: set[str] = set()
    if candidate_ext_ids:
        existing_res = await db.execute(
            select(FinancialTransaction.external_id).where(
                and_(
                    FinancialTransaction.user_id == uid,
                    FinancialTransaction.external_id.in_(candidate_ext_ids),
                )
            )
        )
        existing_ext_ids = {r[0] for r in existing_res.all()}

    for item in payload.transactions:
        ext_id = item.external_id.strip()
        if ext_id in seen_ext_ids or ext_id in existing_ext_ids:
            dedup_count += 1
            continue
        seen_ext_ids.add(ext_id)

        tx = FinancialTransaction(
            id=uuid.uuid4(),
            user_id=uid,
            amount=round(item.amount, 2),
            category=item.category.strip(),
            merchant=item.merchant.strip(),
            timestamp=ensure_utc(item.timestamp),
            is_discretionary=item.is_discretionary,
            external_id=ext_id,
            source="SMS_PARSER",
            notes=item.notes.strip() if item.notes else None,
        )
        db.add(tx)
        ingested_count += 1
        affected_dates.add(utc_date(item.timestamp))

    # Auto merge into DailyEntry.daily_spend for affected dates
    entries_updated = 0
    if payload.auto_merge_daily_entry and affected_dates:
        # Flush pending tx to DB so aggregation includes newly added records
        await db.flush()

        for d in affected_dates:
            start_dt = datetime.combine(d, time.min).replace(tzinfo=timezone.utc)
            end_dt = datetime.combine(d, time.max).replace(tzinfo=timezone.utc)

            sum_stmt = select(func.sum(FinancialTransaction.amount)).where(
                and_(
                    FinancialTransaction.user_id == uid,
                    FinancialTransaction.timestamp >= start_dt,
                    FinancialTransaction.timestamp <= end_dt,
                )
            )
            sum_res = await db.execute(sum_stmt)
            total_day_spend = float(sum_res.scalar() or 0.0)

            # Update or create DailyEntry
            de_stmt = select(DailyEntry).where(
                and_(DailyEntry.user_id == uid, DailyEntry.date == d)
            )
            de_res = await db.execute(de_stmt)
            entry = de_res.scalar_one_or_none()

            if entry:
                entry.daily_spend = round(total_day_spend, 2)
            else:
                entry = DailyEntry(
                    id=uuid.uuid4(),
                    user_id=uid,
                    date=d,
                    sleep_hours=0.0,
                    sleep_quality=3,
                    steps=0,
                    screen_time_hours=0.0,
                    deep_work_hours=0.0,
                    daily_spend=round(total_day_spend, 2),
                )
                db.add(entry)
            entries_updated += 1

    # Update connector state
    c_stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == DataConnectorType.SMS_PARSER.value)
    )
    c_res = await db.execute(c_stmt)
    connector = c_res.scalar_one_or_none()
    if connector:
        connector.status = DataConnectorStatus.CONNECTED.value
        connector.last_sync_at = synced_at
        connector.total_records_synced += ingested_count
        connector.error_message = None

    log = ConnectorSyncLog(
        id=uuid.uuid4(),
        connector_id=connector.id if connector else None,
        user_id=uid,
        connector_type=DataConnectorType.SMS_PARSER.value,
        status=SyncLogStatus.SUCCESS.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        details_json=f'{{"transactions_received":{len(payload.transactions)},"ingested":{ingested_count},"dedup":{dedup_count},"affected_dates":{len(affected_dates)}}}',
    )
    db.add(log)
    await db.commit()

    return SyncResultResponse(
        success=True,
        connector_type=DataConnectorType.SMS_PARSER.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        daily_entries_updated=entries_updated,
        details={
            "transactions_processed": len(payload.transactions),
            "new_transactions_ingested": ingested_count,
            "duplicates_ignored": dedup_count,
            "days_recalculated": len(affected_dates),
        },
        synced_at=synced_at,
    )


# ============================================================================
# 5. Bank Statement CSV Parser & Ingestion
# ============================================================================

async def ingest_statement_data(
    db: AsyncSession, user_id: str, payload: StatementIngestPayload
) -> SyncResultResponse:
    """Ingests bank statement CSV or pre-parsed raw transactions."""
    uid = _to_uuid(user_id)
    items = []

    if payload.csv_content:
        parsed_dicts = parse_csv_statement_rows(payload.csv_content)
        for p in parsed_dicts:
            items.append(FinancialTransaction(
                id=uuid.uuid4(),
                user_id=uid,
                amount=p["amount"],
                category=p["category"],
                merchant=p["merchant"],
                timestamp=p["timestamp"],
                is_discretionary=p["is_discretionary"],
                external_id=p["external_id"],
                source="CSV_STATEMENT",
                notes=p["notes"],
            ))
    elif payload.raw_transactions:
        for r in payload.raw_transactions:
            items.append(FinancialTransaction(
                id=uuid.uuid4(),
                user_id=uid,
                amount=round(r.amount, 2),
                category=r.category.strip(),
                merchant=r.merchant.strip(),
                timestamp=ensure_utc(r.timestamp),
                is_discretionary=r.is_discretionary,
                external_id=r.external_id.strip(),
                source="CSV_STATEMENT",
                notes=r.notes,
            ))

    if not items:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No valid debit transactions found in bank statement."
        )

    synced_at = datetime.now(timezone.utc)
    ingested_count = 0
    dedup_count = 0
    affected_dates: set[date] = set()
    seen_ext_ids: set[str] = set()

    candidate_ext_ids = {item.external_id for item in items}
    existing_ext_ids: set[str] = set()
    if candidate_ext_ids:
        existing_res = await db.execute(
            select(FinancialTransaction.external_id).where(
                and_(
                    FinancialTransaction.user_id == uid,
                    FinancialTransaction.external_id.in_(candidate_ext_ids),
                )
            )
        )
        existing_ext_ids = {r[0] for r in existing_res.all()}

    for item in items:
        if item.external_id in seen_ext_ids or item.external_id in existing_ext_ids:
            dedup_count += 1
            continue
        seen_ext_ids.add(item.external_id)

        db.add(item)
        ingested_count += 1
        affected_dates.add(utc_date(item.timestamp))

    entries_updated = 0
    if payload.auto_merge_daily_entry and affected_dates:
        await db.flush()
        for d in affected_dates:
            start_dt = datetime.combine(d, time.min).replace(tzinfo=timezone.utc)
            end_dt = datetime.combine(d, time.max).replace(tzinfo=timezone.utc)
            sum_stmt = select(func.sum(FinancialTransaction.amount)).where(
                and_(
                    FinancialTransaction.user_id == uid,
                    FinancialTransaction.timestamp >= start_dt,
                    FinancialTransaction.timestamp <= end_dt,
                )
            )
            sum_res = await db.execute(sum_stmt)
            total_day_spend = float(sum_res.scalar() or 0.0)

            de_stmt = select(DailyEntry).where(
                and_(DailyEntry.user_id == uid, DailyEntry.date == d)
            )
            de_res = await db.execute(de_stmt)
            entry = de_res.scalar_one_or_none()
            if entry:
                entry.daily_spend = round(total_day_spend, 2)
            else:
                entry = DailyEntry(
                    id=uuid.uuid4(),
                    user_id=uid,
                    date=d,
                    sleep_hours=0.0,
                    sleep_quality=3,
                    steps=0,
                    screen_time_hours=0.0,
                    deep_work_hours=0.0,
                    daily_spend=round(total_day_spend, 2),
                )
                db.add(entry)
            entries_updated += 1

    # Update connector state
    c_stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == DataConnectorType.CSV_STATEMENT.value)
    )
    c_res = await db.execute(c_stmt)
    connector = c_res.scalar_one_or_none()
    if connector:
        connector.status = DataConnectorStatus.CONNECTED.value
        connector.last_sync_at = synced_at
        connector.total_records_synced += ingested_count

    log = ConnectorSyncLog(
        id=uuid.uuid4(),
        connector_id=connector.id if connector else None,
        user_id=uid,
        connector_type=DataConnectorType.CSV_STATEMENT.value,
        status=SyncLogStatus.SUCCESS.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        details_json=f'{{"total_rows_parsed":{len(items)},"ingested":{ingested_count},"dedup":{dedup_count}}}',
    )
    db.add(log)
    await db.commit()

    return SyncResultResponse(
        success=True,
        connector_type=DataConnectorType.CSV_STATEMENT.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        daily_entries_updated=entries_updated,
        details={
            "institution": payload.institution,
            "transactions_parsed": len(items),
            "new_transactions_ingested": ingested_count,
            "duplicates_ignored": dedup_count,
        },
        synced_at=synced_at,
    )


# ============================================================================
# 6. Webhook Processing (Plaid / Finvu Account Aggregator)
# ============================================================================

def verify_webhook_signature(payload_bytes: bytes, signature_header: str | None) -> bool:
    """Verifies HMAC-SHA256 signature against settings.FINANCIAL_WEBHOOK_SECRET."""
    return verify_hmac_sha256(payload_bytes, signature_header, settings.FINANCIAL_WEBHOOK_SECRET)


_WEBHOOK_REPLAY_TTL_SEC = 600
_mem_webhook_nonces: dict[str, float] = {}
_MAX_MEM_WEBHOOK_NONCES = 5000


async def _claim_webhook_delivery(raw_body: bytes, signature_header: str | None) -> bool:
    """Claim a webhook delivery atomically to prevent replay attacks within the TTL window."""
    import time
    from app.cache.redis_client import get_redis_client, mark_redis_failure

    digest = hashlib.sha256(raw_body + b"|" + (signature_header or "").encode("utf-8")).hexdigest()
    client = await get_redis_client()
    if client is not None:
        try:
            acquired = await client.set(f"webhook_replay:{digest}", "1", ex=_WEBHOOK_REPLAY_TTL_SEC, nx=True)
            return bool(acquired)
        except Exception:
            mark_redis_failure()

    now = time.monotonic()
    expired = [k for k, exp in _mem_webhook_nonces.items() if exp < now]
    for k in expired:
        _mem_webhook_nonces.pop(k, None)
    if digest in _mem_webhook_nonces:
        return False
    if len(_mem_webhook_nonces) >= _MAX_MEM_WEBHOOK_NONCES:
        oldest = min(_mem_webhook_nonces, key=lambda k: _mem_webhook_nonces[k])
        _mem_webhook_nonces.pop(oldest, None)
    _mem_webhook_nonces[digest] = now + _WEBHOOK_REPLAY_TTL_SEC
    return True


async def process_financial_webhook(
    db: AsyncSession,
    user_id: str,
    payload: WebhookPayload,
    raw_body: bytes,
    signature_header: str | None,
    client_ip: str = "unknown",
    timestamp_header: str | None = None,
) -> SyncResultResponse:
    """
    Validates webhook signature, optional timestamp skew, replay protection, and ingests
    institutional transactions from Plaid or Finvu AA.
    """
    if not verify_webhook_signature(raw_body, signature_header):
        reason = "missing_signature" if not signature_header else "invalid_signature"
        logger.warning(
            "Webhook signature rejected (reason=%s, ip=%s, user_id=%s)",
            reason,
            client_ip,
            user_id,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing webhook signature."
        )

    if timestamp_header is not None:
        try:
            ts = int(timestamp_header.strip())
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid X-Webhook-Timestamp header.",
            )
        if abs(int(datetime.now(timezone.utc).timestamp()) - ts) > 300:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Webhook timestamp outside allowed 300s clock-skew window.",
            )
    elif settings.ENVIRONMENT.strip().lower() == "production":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing X-Webhook-Timestamp header.",
        )

    if not await _claim_webhook_delivery(raw_body, signature_header):
        logger.warning("Duplicate webhook replay blocked (ip=%s, user_id=%s)", client_ip, user_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate webhook delivery rejected.",
        )

    try:
        uid = _to_uuid(user_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid target user ID format.",
        )
    from app.models.user import User
    user_exists = await db.execute(select(User.id).where(User.id == uid))
    if user_exists.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user not found.",
        )

    synced_at = datetime.now(timezone.utc)
    ingested_count = 0
    dedup_count = 0
    affected_dates: set[date] = set()
    seen_ext_ids: set[str] = set()

    for item in payload.transactions:
        raw_amount = item.get("amount", 0.0)
        try:
            amt = float(raw_amount) if raw_amount is not None else 0.0
        except (TypeError, ValueError):
            continue
        if not math.isfinite(amt) or amt <= 0:
            continue
        ext_id = str(item.get("transaction_id") or item.get("id") or "")
        if not ext_id:
            canonical = json.dumps(item, sort_keys=True, default=str)
            ext_id = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:32]

        if ext_id in seen_ext_ids:
            dedup_count += 1
            continue
        seen_ext_ids.add(ext_id)

        dup_stmt = select(FinancialTransaction).where(
            and_(FinancialTransaction.user_id == uid, FinancialTransaction.external_id == ext_id)
        )
        dup_res = await db.execute(dup_stmt)
        if dup_res.scalar_one_or_none():
            dedup_count += 1
            continue

        raw_dt = item.get("date") or item.get("timestamp")
        parsed_dt = None
        if raw_dt:
            try:
                parsed_dt = ensure_utc(datetime.fromisoformat(str(raw_dt)))
            except ValueError:
                pass
        if not parsed_dt:
            parsed_dt = datetime.now(timezone.utc)

        merchant = str(item.get("merchant_name") or item.get("name") or "Institutional Payee")[:100]
        cat, is_disc = categorize_merchant(merchant)

        tx = FinancialTransaction(
            id=uuid.uuid4(),
            user_id=uid,
            amount=round(amt, 2),
            category=str(item.get("category") or cat)[:50],
            merchant=merchant,
            timestamp=parsed_dt,
            is_discretionary=item.get("is_discretionary", is_disc),
            external_id=ext_id,
            source=f"WEBHOOK_{payload.institution.upper() if payload.institution else 'PLAID'}",
            notes=f"Auto-synced via webhook {payload.event_type}",
        )
        db.add(tx)
        ingested_count += 1
        affected_dates.add(utc_date(parsed_dt))

    entries_updated = 0
    if affected_dates:
        await db.flush()
        for d in affected_dates:
            start_dt = datetime.combine(d, time.min).replace(tzinfo=timezone.utc)
            end_dt = datetime.combine(d, time.max).replace(tzinfo=timezone.utc)
            sum_stmt = select(func.sum(FinancialTransaction.amount)).where(
                and_(
                    FinancialTransaction.user_id == uid,
                    FinancialTransaction.timestamp >= start_dt,
                    FinancialTransaction.timestamp <= end_dt,
                )
            )
            sum_res = await db.execute(sum_stmt)
            total_day_spend = float(sum_res.scalar() or 0.0)

            de_stmt = select(DailyEntry).where(
                and_(DailyEntry.user_id == uid, DailyEntry.date == d)
            )
            de_res = await db.execute(de_stmt)
            entry = de_res.scalar_one_or_none()
            if entry:
                entry.daily_spend = round(total_day_spend, 2)
            else:
                entry = DailyEntry(
                    id=uuid.uuid4(),
                    user_id=uid,
                    date=d,
                    sleep_hours=0.0,
                    sleep_quality=3,
                    steps=0,
                    screen_time_hours=0.0,
                    deep_work_hours=0.0,
                    daily_spend=round(total_day_spend, 2),
                )
                db.add(entry)
            entries_updated += 1

    c_type = DataConnectorType.PLAID.value if (payload.institution or "").upper() == "PLAID" else DataConnectorType.FINVU_AA.value
    c_stmt = select(DataConnector).where(
        and_(DataConnector.user_id == uid, DataConnector.connector_type == c_type)
    )
    c_res = await db.execute(c_stmt)
    connector = c_res.scalar_one_or_none()
    if connector:
        connector.status = DataConnectorStatus.CONNECTED.value
        connector.last_sync_at = synced_at
        connector.total_records_synced += ingested_count

    log = ConnectorSyncLog(
        id=uuid.uuid4(),
        connector_id=connector.id if connector else None,
        user_id=uid,
        connector_type=c_type,
        status=SyncLogStatus.SUCCESS.value,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        details_json=json.dumps({
            "event_type": payload.event_type,
            "institution": payload.institution,
            "received": len(payload.transactions),
        }),
    )
    db.add(log)
    await db.commit()

    return SyncResultResponse(
        success=True,
        connector_type=c_type,
        records_ingested=ingested_count,
        records_deduplicated=dedup_count,
        daily_entries_updated=entries_updated,
        details={
            "event_type": payload.event_type,
            "institution": payload.institution,
            "ingested": ingested_count,
            "deduplicated": dedup_count,
        },
        synced_at=synced_at,
    )


# ============================================================================
# 7. Sync Logs Retrieval
# ============================================================================

async def get_sync_logs(
    db: AsyncSession, user_id: str, limit: int = 20
) -> list[ConnectorSyncLog]:
    uid = _to_uuid(user_id)
    stmt = (
        select(ConnectorSyncLog)
        .where(ConnectorSyncLog.user_id == uid)
        .order_by(desc(ConnectorSyncLog.created_at))
        .limit(limit)
    )
    res = await db.execute(stmt)
    return list(res.scalars().all())
