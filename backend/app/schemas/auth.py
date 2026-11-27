from pydantic import BaseModel, EmailStr, Field
from uuid import UUID
from datetime import datetime


class UserRegister(BaseModel):
    """Request body for user registration."""
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128, description="Password (min 8 chars)")
    full_name: str | None = Field(None, max_length=100)


class UserLogin(BaseModel):
    """Request body for user login (used with OAuth2PasswordRequestForm too)."""
    email: EmailStr
    password: str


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
    created_at: datetime

    class Config:
        from_attributes = True


class UserSettingsUpdate(BaseModel):
    """Request body for updating user profile, onboarding, and budget settings."""
    full_name: str | None = Field(None, max_length=100)
    timezone: str | None = Field(None, max_length=50)
    monthly_budget: float | None = Field(None, gt=0, le=100_000_000)
    currency: str | None = Field(None, min_length=3, max_length=10, pattern=r"^[A-Za-z]{3}$")
    has_completed_onboarding: bool | None = None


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
