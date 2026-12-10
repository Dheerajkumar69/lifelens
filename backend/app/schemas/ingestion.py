from datetime import date as date_type, datetime, timedelta, timezone
from typing import Optional, Any
from uuid import UUID
from pydantic import BaseModel, Field, field_validator, model_validator


def _max_client_local_date() -> date_type:
    """Return the furthest valid local calendar date on Earth (UTC+14)."""
    return (datetime.now(timezone.utc) + timedelta(hours=14)).date()


class HealthSleepInterval(BaseModel):
    start_time: datetime
    end_time: datetime
    stage: str = Field("ASLEEP", min_length=1, max_length=20, description="Stage: CORE, LIGHT, DEEP, REM, AWAKE, IN_BED")

    @model_validator(mode="after")
    def validate_window(self):
        start = self.start_time
        end = self.end_time
        # Compare after normalising offsets so 23:00+05:30 vs 17:30Z is not
        # mistaken for a reversed window.
        if start.tzinfo is not None and end.tzinfo is not None:
            duration = (end - start).total_seconds()
        else:
            duration = (end.replace(tzinfo=None) - start.replace(tzinfo=None)).total_seconds()
        if duration <= 0:
            raise ValueError("end_time must be after start_time")
        if duration > 24 * 3600:
            raise ValueError("sleep interval cannot exceed 24 hours")
        return self


class HealthIngestPayload(BaseModel):
    date: date_type
    source: str = Field(
        "APPLE_HEALTH",
        description="APPLE_HEALTH | GOOGLE_HEALTH_CONNECT | NATIVE | MANUAL",
    )
    source_app: Optional[str] = Field(
        None,
        max_length=120,
        description="Optional originating app/package (e.g. com.google.android.apps.fitness)",
    )
    # Every metric is optional so a step-only pedometer sync cannot zero out
    # sleep, and a sleep-only sync cannot zero out steps.
    sleep_hours: Optional[float] = Field(None, ge=0.0, le=24.0, description="Total sleep hours (0 - 24)")
    sleep_quality: Optional[int] = Field(None, ge=1, le=5, description="Sleep quality rating (1 - 5)")
    sleep_bedtime: Optional[str] = Field(None, description="Bedtime in HH:MM or HH:MM:SS format")
    sleep_intervals: Optional[list[HealthSleepInterval]] = Field(None, max_length=500)
    steps: Optional[int] = Field(None, ge=0, le=200_000, description="Total step count (max 200k/day)")
    active_minutes: Optional[int] = Field(None, ge=0, le=1440, description="Active workout / exercise minutes")
    calories_burned: Optional[int] = Field(None, ge=0, le=20_000, description="Active or total calories burned")
    resting_heart_rate: Optional[float] = Field(None, ge=30.0, le=220.0, allow_inf_nan=False, description="Resting heart rate in bpm")
    auto_merge_daily_entry: bool = Field(True, description="Automatically merge metrics into DailyEntry")

    @field_validator("date")
    @classmethod
    def date_not_in_future(cls, v: date_type) -> date_type:
        if v > _max_client_local_date():
            raise ValueError("date cannot be in the future")
        return v


class HealthBatchIngestPayload(BaseModel):
    records: list[HealthIngestPayload] = Field(..., min_length=1, max_length=90)


class UsageSessionItem(BaseModel):
    app_name: str = Field(..., min_length=1, max_length=100)
    app_category: str = Field(..., min_length=1, max_length=50)
    duration_minutes: int = Field(..., gt=0, le=1440)
    start_time: datetime
    is_late_night: Optional[bool] = Field(None, description="Derived from start_time if None (22:00 - 05:00)")


class UsageIngestPayload(BaseModel):
    date: date_type
    device_platform: str = Field("ANDROID", min_length=1, max_length=20, description="ANDROID | IOS | WEB")
    total_screen_time_hours: float = Field(..., ge=0.0, le=24.0, allow_inf_nan=False)
    social_media_hours: Optional[float] = Field(None, ge=0.0, le=24.0, allow_inf_nan=False)
    unlock_count: Optional[int] = Field(None, ge=0, le=5000)
    sessions: list[UsageSessionItem] = Field(default_factory=list, max_length=1000)
    auto_merge_daily_entry: bool = Field(True, description="Automatically update DailyEntry screen time metrics")

    @field_validator("date")
    @classmethod
    def date_not_in_future(cls, v: date_type) -> date_type:
        if v > _max_client_local_date():
            raise ValueError("date cannot be in the future")
        return v


class SmsTransactionItem(BaseModel):
    amount: float = Field(..., gt=0, le=10_000_000, allow_inf_nan=False, description="Amount debited")
    merchant: str = Field(..., min_length=1, max_length=100)
    category: str = Field(..., min_length=1, max_length=50)
    timestamp: datetime
    is_discretionary: bool = True
    external_id: str = Field(..., min_length=1, max_length=128, description="Deterministic deduplication hash")
    currency: str = Field("INR", max_length=10)
    notes: Optional[str] = Field(None, max_length=500)


class SmsIngestPayload(BaseModel):
    transactions: list[SmsTransactionItem] = Field(..., min_length=1, max_length=1000)
    device_platform: str = Field("ANDROID", min_length=1, max_length=20, description="Device platform (ANDROID / IOS)")
    auto_merge_daily_entry: bool = Field(True, description="Automatically sum transactions into DailyEntry.daily_spend")


class StatementIngestPayload(BaseModel):
    institution: str = Field("GENERIC", max_length=100)
    csv_content: Optional[str] = Field(None, max_length=5_000_000, description="Raw CSV bank statement data")
    raw_transactions: Optional[list[SmsTransactionItem]] = Field(None, max_length=1000)
    auto_merge_daily_entry: bool = Field(True)


class WebhookPayload(BaseModel):
    user_id: Optional[UUID | str] = None
    event_type: str = Field(..., min_length=1, max_length=50, description="TRANSACTIONS_SYNC | DEFAULT_UPDATE | HISTORICAL_UPDATE")
    institution: Optional[str] = Field("PLAID", max_length=50)
    transactions: list[dict[str, Any]] = Field(default_factory=list, max_length=1000)
    raw_payload: Optional[dict[str, Any]] = None


class ConnectorResponse(BaseModel):
    id: UUID
    user_id: UUID
    connector_type: str
    status: str
    is_enabled: bool
    last_sync_at: Optional[datetime] = None
    sync_frequency_minutes: int
    total_records_synced: int
    error_message: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ConnectorToggleRequest(BaseModel):
    is_enabled: bool


class SyncResultResponse(BaseModel):
    success: bool
    connector_type: str
    records_ingested: int
    records_deduplicated: int
    daily_entries_updated: int
    details: Optional[dict[str, Any]] = None
    synced_at: datetime

