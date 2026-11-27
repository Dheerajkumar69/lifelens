import logging
import secrets
import time
import uuid
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException, status

from app.config import get_settings
from app.models.user import User
from app.schemas.auth import UserRegister, TokenResponse, UserSettingsUpdate
from app.utils.security import (
    hash_password,
    verify_password,
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    revoke_refresh_jti,
    is_refresh_jti_revoked,
)
from app.utils.token_store import TokenStore
from app.services.email_service import EmailDeliveryError, send_verification_email
from app.cache.redis_client import invalidate_user_cache, redis_client, REDIS_AVAILABLE

logger = logging.getLogger("lifelens.auth")
settings = get_settings()

EMAIL_VERIFY_TOKEN_TTL = 86400  # 24 hours
verify_token_store = TokenStore(prefix="email_verify", ttl_seconds=EMAIL_VERIFY_TOKEN_TTL)


def _issue_token_pair(user: User) -> TokenResponse:
    """Issue a short-lived access token and a long-lived refresh token for a user."""
    version = user.token_version or 0
    access_token = create_access_token(str(user.id), token_version=version)
    refresh_token, _, _ = create_refresh_token(str(user.id), token_version=version)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user_id=user.id,
    )


async def register_user(db: AsyncSession, data: UserRegister) -> TokenResponse:
    """Register a new user. Raises 409 if email already exists."""
    # Check if email already exists
    stmt = select(User).where(User.email == data.email)
    result = await db.execute(stmt)
    existing_user = result.scalar_one_or_none()

    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists."
        )

    # Create user (token_version defaults to 0)
    user = User(
        email=data.email,
        password_hash=hash_password(data.password),
        full_name=data.full_name,
    )
    db.add(user)
    try:
        await db.commit()  # Persist user immediately
    except IntegrityError:
        # Another request created this email between the check and the insert.
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists."
        )
    await db.refresh(user)

    # Dispatch signup verification email (do not fail registration if email provider errors)
    verify_token = secrets.token_urlsafe(32)
    verify_token_store.store(verify_token, str(user.id))
    try:
        await send_verification_email(user.email, verify_token, user.full_name)
    except EmailDeliveryError as exc:
        logger.error("Failed to send verification email to user_id=%s: %s", user.id, exc)

    # Generate access + refresh token pair with version=0
    return _issue_token_pair(user)


async def authenticate_user(db: AsyncSession, email: str, password: str) -> TokenResponse:
    """Authenticate a user by email and password. Raises 401 on failure."""
    stmt = select(User).where(User.email == email)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    if not user or not verify_password(password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account is inactive.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Embed current token_version so tokens can be invalidated on password change (P7)
    return _issue_token_pair(user)


async def refresh_user_session(db: AsyncSession, refresh_token: str) -> TokenResponse:
    """
    Validate a refresh token, rotate it (single-use JTI revocation), and issue a new
    access + refresh token pair.
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired refresh token.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    payload = decode_refresh_token(refresh_token)
    user_id = payload["sub"]
    jti = payload["jti"]
    token_ver = payload.get("ver", 0)

    if is_refresh_jti_revoked(jti):
        raise credentials_exception

    try:
        user_uuid = uuid.UUID(user_id)
    except ValueError:
        raise credentials_exception

    stmt = select(User).where(User.id == user_uuid)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    if not user or not user.is_active:
        raise credentials_exception
    if (user.token_version or 0) != token_ver:
        raise credentials_exception

    # Rotate: revoke the consumed refresh token JTI for its remaining TTL
    exp = payload.get("exp")
    remaining_ttl = int(exp - time.time()) if isinstance(exp, (int, float)) else settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    revoke_refresh_jti(jti, remaining_ttl)

    return _issue_token_pair(user)


def revoke_refresh_token(refresh_token: str | None) -> None:
    """Best-effort revocation of a refresh token on logout."""
    if not refresh_token:
        return
    try:
        payload = decode_refresh_token(refresh_token)
    except HTTPException:
        return
    exp = payload.get("exp")
    remaining_ttl = int(exp - time.time()) if isinstance(exp, (int, float)) else settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    revoke_refresh_jti(payload["jti"], remaining_ttl)


async def get_user_by_id(db: AsyncSession, user_id: str) -> User:
    """Get a user by their UUID. Raises 404 if not found."""
    stmt = select(User).where(User.id == uuid.UUID(user_id))
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found."
        )

    return user


async def change_password(
    db: AsyncSession,
    user_id: str,
    current_password: str,
    new_password: str,
) -> None:
    """
    Change a user's password and bump token_version (P7).
    Bumping token_version immediately invalidates all existing JWTs for this user.
    """
    user = await get_user_by_id(db, user_id)

    if not verify_password(current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect.",
        )

    if len(new_password) < 8:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="New password must be at least 8 characters.",
        )

    user.password_hash = hash_password(new_password)
    # P7: Increment version to invalidate all existing sessions
    user.token_version = (user.token_version or 0) + 1
    if REDIS_AVAILABLE and redis_client:
        try:
            redis_client.delete(f"user_sess:{user_id}")
        except Exception:
            pass
    invalidate_user_cache(user_id)


async def delete_user(db: AsyncSession, user_id: str) -> None:
    """
    Permanently delete a user account and all associated data (P1).
    Cascade deletion handles: daily_entries, insights, telemetry, and experiments.
    """
    user = await get_user_by_id(db, user_id)
    await db.delete(user)
    await db.flush()
    if REDIS_AVAILABLE and redis_client:
        try:
            redis_client.delete(f"user_sess:{user_id}")
        except Exception:
            pass
    invalidate_user_cache(user_id)


async def verify_user_email(db: AsyncSession, token: str) -> User:
    """Consume a one-time email verification token and mark the user as verified."""
    user_id = verify_token_store.consume(token)
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification token.",
        )

    user = await get_user_by_id(db, user_id)
    if not user.is_verified:
        user.is_verified = True
        await db.commit()
        await db.refresh(user)
        invalidate_user_cache(user_id)
    return user


async def resend_verification_email(db: AsyncSession, user_id: str) -> bool:
    """Issue and send a fresh email verification link if the user is not yet verified."""
    user = await get_user_by_id(db, user_id)
    if user.is_verified:
        return False

    verify_token = secrets.token_urlsafe(32)
    verify_token_store.store(verify_token, str(user.id))
    await send_verification_email(user.email, verify_token, user.full_name)
    return True


async def update_user_settings(
    db: AsyncSession, user_id: str, data: UserSettingsUpdate
) -> User:
    """Update user profile, onboarding status, monthly budget, and currency preferences."""
    user = await get_user_by_id(db, user_id)

    if data.full_name is not None:
        user.full_name = data.full_name.strip() or None
    if data.timezone is not None:
        user.timezone = data.timezone.strip() or "UTC"
    if data.monthly_budget is not None:
        user.monthly_budget = round(float(data.monthly_budget), 2)
    if data.currency is not None:
        user.currency = data.currency.strip().upper()
    if data.has_completed_onboarding is not None:
        user.has_completed_onboarding = data.has_completed_onboarding

    await db.commit()
    await db.refresh(user)
    invalidate_user_cache(str(user.id))
    return user
