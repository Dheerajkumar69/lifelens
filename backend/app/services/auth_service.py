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
    hash_password_async,
    verify_password,
    verify_password_async,
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    consume_refresh_jti,
    revoke_refresh_jti,
)
from app.utils.login_lockout import login_lockout
from app.utils.password_policy import validate_password_policy
from app.utils.token_store import TokenStore
from app.services.email_service import (
    EmailDeliveryError,
    send_account_lockout_email,
    send_verification_email,
)
from app.cache.redis_client import invalidate_user_cache, get_redis_client, mark_redis_failure

logger = logging.getLogger("lifelens.auth")
settings = get_settings()

# Pre-computed dummy bcrypt hash used when email does not exist to prevent timing user-enumeration
_DUMMY_BCRYPT_HASH = hash_password("lifelens-dummy-timing-guard-0000")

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
    normalized_email = str(data.email).strip().lower()
    # Check if email already exists
    stmt = select(User).where(User.email == normalized_email)
    result = await db.execute(stmt)
    existing_user = result.scalar_one_or_none()

    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists."
        )

    # Create user (token_version defaults to 0)
    user = User(
        email=normalized_email,
        password_hash=await hash_password_async(data.password),
        full_name=data.full_name,
        timezone=(data.timezone.strip() if data.timezone else "UTC"),
        monthly_budget=(round(float(data.monthly_budget), 2) if data.monthly_budget is not None else 35000.0),
        currency=(data.currency.strip().upper() if data.currency else "INR"),
        sleep_target_hours=(round(float(data.sleep_target_hours), 1) if data.sleep_target_hours is not None else 8.0),
        step_goal=(int(data.step_goal) if data.step_goal is not None else 8000),
        daily_reminder_enabled=(data.daily_reminder_enabled if data.daily_reminder_enabled is not None else True),
        daily_reminder_time=(data.daily_reminder_time.strip() if data.daily_reminder_time else "21:00"),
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
    await verify_token_store.store(verify_token, str(user.id))
    try:
        await send_verification_email(user.email, verify_token, user.full_name)
    except EmailDeliveryError as exc:
        logger.error("Failed to send verification email to user_id=%s: %s", user.id, exc)

    # Generate access + refresh token pair with version=0
    return _issue_token_pair(user)


async def authenticate_user(db: AsyncSession, email: str, password: str) -> TokenResponse:
    """Authenticate a user by email and password. Enforces per-account lockout and raises 401/423 on failure."""
    normalized_email = (email or "").strip().lower()
    remaining_lock = await login_lockout.check_locked(normalized_email)
    if remaining_lock is not None:
        minutes = max(1, (remaining_lock + 59) // 60)
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail=f"Account temporarily locked due to too many failed login attempts. Try again in {minutes} minute(s).",
            headers={"Retry-After": str(remaining_lock)},
        )

    stmt = select(User).where(User.email == normalized_email)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    password_ok = False
    if user is not None:
        password_ok = await verify_password_async(password, user.password_hash)
    else:
        await verify_password_async(password, _DUMMY_BCRYPT_HASH)

    if not user or not password_ok:
        _, lock_seconds = await login_lockout.record_failure(normalized_email)
        if lock_seconds is not None:
            lock_minutes = max(1, (lock_seconds + 59) // 60)
            if user:
                try:
                    await send_account_lockout_email(
                        user.email,
                        recipient_name=user.full_name,
                        lockout_minutes=lock_minutes,
                    )
                except EmailDeliveryError as exc:
                    logger.error("Failed to send lockout alert email to user_id=%s: %s", user.id, exc)
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Account temporarily locked due to too many failed login attempts. Try again in {lock_minutes} minute(s).",
                headers={"Retry-After": str(lock_seconds)},
            )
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

    await login_lockout.reset(normalized_email)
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

    # Atomically consume/revoke the refresh token JTI before minting a new pair
    exp = payload.get("exp")
    remaining_ttl = int(exp - time.time()) if isinstance(exp, (int, float)) else settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    if not await consume_refresh_jti(jti, remaining_ttl):
        raise credentials_exception

    return _issue_token_pair(user)


async def revoke_refresh_token(refresh_token: str | None) -> None:
    """Best-effort revocation of a refresh token on logout."""
    if not refresh_token:
        return
    try:
        payload = decode_refresh_token(refresh_token)
    except HTTPException:
        return
    exp = payload.get("exp")
    remaining_ttl = int(exp - time.time()) if isinstance(exp, (int, float)) else settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    await revoke_refresh_jti(payload["jti"], remaining_ttl)


async def get_user_by_id(db: AsyncSession, user_id: str) -> User:
    """Get a user by their UUID. Raises 400/404 if invalid or not found."""
    try:
        user_uuid = uuid.UUID(str(user_id))
    except (ValueError, AttributeError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid user identifier.",
        )
    stmt = select(User).where(User.id == user_uuid)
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

    if not await verify_password_async(current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Current password is incorrect.",
        )

    try:
        validate_password_policy(new_password)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        )

    user.password_hash = await hash_password_async(new_password)
    # P7: Increment version to invalidate all existing sessions
    user.token_version = (user.token_version or 0) + 1
    await db.commit()
    await db.refresh(user)
    client = await get_redis_client()
    if client is not None:
        try:
            await client.delete(f"user_sess:{user_id}")
        except Exception:
            mark_redis_failure()
    await invalidate_user_cache(user_id)


async def delete_user(db: AsyncSession, user_id: str) -> None:
    """
    Permanently delete a user account and all associated data (P1).
    Cascade deletion handles: daily_entries, insights, telemetry, and experiments.
    """
    user = await get_user_by_id(db, user_id)
    await db.delete(user)
    await db.commit()
    client = await get_redis_client()
    if client is not None:
        try:
            await client.delete(f"user_sess:{user_id}")
        except Exception:
            mark_redis_failure()
    await invalidate_user_cache(user_id)


async def verify_user_email(db: AsyncSession, token: str) -> User:
    """Consume a one-time email verification token and mark the user as verified."""
    user_id = await verify_token_store.consume(token)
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
        await invalidate_user_cache(user_id)
    return user


async def resend_verification_email(db: AsyncSession, user_id: str) -> bool:
    """Issue and send a fresh email verification link if the user is not yet verified."""
    user = await get_user_by_id(db, user_id)
    if user.is_verified:
        return False

    verify_token = secrets.token_urlsafe(32)
    await verify_token_store.store(verify_token, str(user.id))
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
    if data.sleep_target_hours is not None:
        user.sleep_target_hours = round(float(data.sleep_target_hours), 1)
    if data.step_goal is not None:
        user.step_goal = int(data.step_goal)
    if data.daily_reminder_enabled is not None:
        user.daily_reminder_enabled = data.daily_reminder_enabled
    if data.daily_reminder_time is not None:
        user.daily_reminder_time = data.daily_reminder_time.strip()

    goals_changed = (
        data.sleep_target_hours is not None
        or data.step_goal is not None
        or data.monthly_budget is not None
    )

    await db.commit()
    await db.refresh(user)

    if goals_changed:
        try:
            from app.models.daily_entry import DailyEntry
            from app.tasks.ml_tasks import run_pipeline_with_session
            latest_entry_res = await db.execute(
                select(DailyEntry.date)
                .where(DailyEntry.user_id == user.id)
                .order_by(DailyEntry.date.desc())
                .limit(1)
            )
            latest_date = latest_entry_res.scalar_one_or_none()
            if latest_date is not None:
                await run_pipeline_with_session(db, str(user.id), str(latest_date))
                await db.commit()
        except Exception as exc:
            await db.rollback()
            logger.warning("Failed to refresh insights after goal update for user_id=%s: %s", user.id, exc)

    await invalidate_user_cache(str(user.id))
    return user
