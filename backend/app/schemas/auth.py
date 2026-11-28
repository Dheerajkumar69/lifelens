import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import BaseModel, EmailStr, Field, field_validator
from uuid import UUID
from datetime import datetime

from app.utils.password_policy import MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, validate_password_policy

_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def _validate_iana_timezone(v: str | None) -> str | None:
    if v is None:
        return None
    cleaned = v.strip()
    if not cleaned:
        raise ValueError("Timezone cannot be empty.")
    try:
        ZoneInfo(cleaned)
    except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
        raise ValueError(f"Invalid IANA timezone: {cleaned}") from exc
    return cleaned


def _validate_hhmm_time(v: str | None) -> str | None:
    if v is None:
        return None
    cleaned = v.strip()
    if not _HHMM_RE.match(cleaned):
        raise ValueError("Time must be in 24-hour HH:MM format (e.g. 21:00).")
    return cleaned


class UserRegister(BaseModel):
    """Request body for user registration."""
    email: EmailStr
    password: str = Field(
        ...,
        min_length=MIN_PASSWORD_LENGTH,
        max_length=MAX_PASSWORD_LENGTH,
        description="Password (min 10 chars, with at least one digit or symbol)",
    )
    full_name: str | None = Field(None, max_length=100)
    timezone: str | None = Field(None, max_length=50)
    monthly_budget: float | None = Field(None, gt=0, le=100_000_000)
    currency: str | None = Field(None, min_length=3, max_length=10, pattern=r"^[A-Za-z]{3}$")
    sleep_target_hours: float | None = Field(None, ge=4.0, le=14.0)
    step_goal: int | None = Field(None, ge=1000, le=50000)
    daily_reminder_enabled: bool | None = None
    daily_reminder_time: str | None = Field(None, max_length=5)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: EmailStr) -> str:
        return str(v).strip().lower()

    @field_validator("password")
    @classmethod
    def check_password_policy(cls, v: str) -> str:
        return validate_password_policy(v)

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, v: str | None) -> str | None:
        return _validate_iana_timezone(v)

    @field_validator("daily_reminder_time")
    @classmethod
    def check_reminder_time(cls, v: str | None) -> str | None:
        return _validate_hhmm_time(v)


class UserLogin(BaseModel):
    """Request body for user login (used with OAuth2PasswordRequestForm too)."""
    email: EmailStr
    password: str

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: EmailStr) -> str:
        return str(v).strip().lower()


class UserResponse(BaseModel):
    """Response body for user data."""
    id: UUID
    email: str
    full_name: str | None
    timezone: str
    is_verified: bool = False
    has_completed_onboarding: bool = False
    monthly_budget: float = 35000.0
    currency: str = "INR"
    sleep_target_hours: float = 8.0
    step_goal: int = 8000
    daily_reminder_enabled: bool = True
    daily_reminder_time: str = "21:00"
    created_at: datetime

    class Config:
        from_attributes = True


class UserSettingsUpdate(BaseModel):
    """Request body for updating user profile, onboarding, goals, reminder, and budget settings."""
    full_name: str | None = Field(None, max_length=100)
    timezone: str | None = Field(None, max_length=50)
    monthly_budget: float | None = Field(None, gt=0, le=100_000_000)
    currency: str | None = Field(None, min_length=3, max_length=10, pattern=r"^[A-Za-z]{3}$")
    has_completed_onboarding: bool | None = None
    sleep_target_hours: float | None = Field(None, ge=4.0, le=14.0)
    step_goal: int | None = Field(None, ge=1000, le=50000)
    daily_reminder_enabled: bool | None = None
    daily_reminder_time: str | None = Field(None, max_length=5)

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, v: str | None) -> str | None:
        return _validate_iana_timezone(v)

    @field_validator("daily_reminder_time")
    @classmethod
    def check_reminder_time(cls, v: str | None) -> str | None:
        return _validate_hhmm_time(v)


class VerifyEmailRequest(BaseModel):
    """Request body for verifying a user's email address."""
    token: str = Field(..., min_length=1, max_length=512)


class TokenResponse(BaseModel):
    """Response body for JWT access + refresh tokens."""
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user_id: UUID


class RefreshTokenRequest(BaseModel):
    """Optional JSON body for refresh/logout when not using HttpOnly cookie."""
    refresh_token: str | None = None
