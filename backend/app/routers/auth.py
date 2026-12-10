import logging
import secrets
import uuid

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache.redis_client import get_redis_client, invalidate_user_cache, mark_redis_failure
from app.config import get_settings
from app.database import get_db
from app.models.user import User
from app.schemas.auth import (
    RefreshTokenRequest,
    TokenResponse,
    UserRegister,
    UserResponse,
    UserSettingsUpdate,
    VerifyEmailRequest,
)
from app.services.auth_service import (
    authenticate_user,
    change_password,
    delete_user,
    get_user_by_id,
    refresh_user_session,
    register_user,
    resend_verification_email,
    revoke_refresh_token,
    update_user_settings,
    verify_user_email,
)
from app.services.email_service import EmailDeliveryError, send_password_reset_email
from app.utils.db_route import CommitRoute
from app.utils.login_lockout import login_lockout
from app.utils.password_policy import validate_password_policy
from app.utils.security import get_current_user, hash_password_async
from app.utils.token_store import TokenStore

logger = logging.getLogger("lifelens.auth")

router = APIRouter(route_class=CommitRoute)
settings = get_settings()

RESET_TOKEN_TTL = 900  # 15 minutes
reset_token_store = TokenStore(prefix="pwd_reset", ttl_seconds=RESET_TOKEN_TTL)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    token: str
    new_password: str


def _is_secure_cookie() -> bool:
    return settings.ENVIRONMENT.lower() not in ("development", "testing", "test")


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    """Store the long-lived refresh token in an HttpOnly cookie (30-day TTL)."""
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        httponly=True,
        secure=_is_secure_cookie(),
        samesite="lax",
        path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    """Clear the HttpOnly refresh token cookie on logout."""
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        httponly=True,
        secure=_is_secure_cookie(),
        samesite="lax",
        path="/api/auth",
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    data: UserRegister,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """Register a new user account and return access + refresh tokens."""
    tokens = await register_user(db, data)
    _set_refresh_cookie(response, tokens.refresh_token)
    return tokens


@router.post("/login", response_model=TokenResponse)
async def login(
    response: Response,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    """Login with email and password using OAuth2 password flow."""
    tokens = await authenticate_user(db, form_data.username, form_data.password)
    _set_refresh_cookie(response, tokens.refresh_token)
    return tokens


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(
    request: Request,
    response: Response,
    body: RefreshTokenRequest | None = Body(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Issue a new access token (and rotated refresh token) against a valid refresh token.
    Accepts the refresh token from either the HttpOnly cookie (web) or JSON body (native).
    """
    token = (body.refresh_token if body else None) or request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token missing.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    tokens = await refresh_user_session(db, token)
    _set_refresh_cookie(response, tokens.refresh_token)
    return tokens


@router.post("/logout", status_code=status.HTTP_200_OK)
async def logout(
    request: Request,
    response: Response,
    body: RefreshTokenRequest | None = Body(default=None),
):
    """Revoke the active refresh token (if provided) and clear the HttpOnly cookie."""
    token = (body.refresh_token if body else None) or request.cookies.get(settings.REFRESH_COOKIE_NAME)
    await revoke_refresh_token(token)
    _clear_refresh_cookie(response)
    return {"message": "Logged out successfully."}


@router.get("/me", response_model=UserResponse)
async def get_me(
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Get the current authenticated user's profile."""
    return await get_user_by_id(db, user_id)


@router.patch("/settings", response_model=UserResponse)
async def update_settings(
    body: UserSettingsUpdate,
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Update the authenticated user's onboarding, budget, currency, and profile settings."""
    return await update_user_settings(db, user_id, body)


@router.post("/demo-data", status_code=status.HTTP_200_OK)
async def load_demo_data(
    reset: bool = False,
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Load 35 days of realistic sample data for first-time exploration."""
    from app.services.demo_data_service import seed_demo_data_for_user
    return await seed_demo_data_for_user(db, user_id, days=35, reset=reset)


@router.delete("/demo-data", status_code=status.HTTP_200_OK)
async def delete_demo_data(
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Clear sample/demo entries and insights for the authenticated user."""
    from app.services.demo_data_service import clear_demo_data_for_user
    return await clear_demo_data_for_user(db, user_id)


@router.patch("/password", status_code=status.HTTP_200_OK)
async def update_password(
    body: ChangePasswordRequest,
    response: Response,
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Change the authenticated user's password.
    P7: Also increments token_version so all existing sessions are invalidated.
    """
    await change_password(db, user_id, body.current_password, body.new_password)
    _clear_refresh_cookie(response)
    return {"message": "Password updated successfully. Please log in again on all devices."}


@router.delete("/me", status_code=status.HTTP_200_OK)
async def delete_account(
    response: Response,
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    P1: Permanently delete the authenticated user's account and ALL associated data.
    This action is irreversible. Cascade deletion removes entries, insights, etc.
    """
    await delete_user(db, user_id)
    _clear_refresh_cookie(response)
    return {"message": "Your account and all data have been permanently deleted."}


@router.post("/forgot-password", status_code=status.HTTP_200_OK)
async def forgot_password(
    body: PasswordResetRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Request a password reset token.
    P6: Token is stored in Redis with 15-min TTL (falls back to in-memory if Redis down).
    Dev mode: returns the token directly in the response body.
    Production: would send an email instead.
    """
    stmt = select(User).where(User.email == str(body.email).strip().lower())
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    # Always return 200 to avoid email enumeration attacks
    if not user:
        return {"message": "If that email exists, a reset link has been sent."}

    token = secrets.token_urlsafe(32)
    await reset_token_store.store(token, str(user.id))

    try:
        await send_password_reset_email(user.email, token, user.full_name)
    except EmailDeliveryError as exc:
        # Log failure without returning a different status code so email existence is not leaked
        logger.error("Failed to send password reset email to user_id=%s: %s", user.id, exc)

    if settings.ENVIRONMENT.strip().lower() == "development":
        return {
            "message": "Password reset token generated (dev mode).",
            "reset_token": token,
        }

    return {"message": "If that email exists, a reset link has been sent."}


@router.post("/reset-password", status_code=status.HTTP_200_OK)
async def reset_password(
    body: PasswordResetConfirm,
    db: AsyncSession = Depends(get_db),
):
    """
    Confirm a password reset using the token from forgot-password.
    P6: Consumes the token from Redis (one-time use, 15-min expiry).
    P7: Also bumps token_version to invalidate all existing sessions.
    """
    try:
        validate_password_policy(body.new_password)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        )

    user_id = await reset_token_store.consume(body.token)
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset token. Please request a new one.",
        )

    try:
        user_uuid = uuid.UUID(user_id)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset token. Please request a new one.",
        )

    stmt = select(User).where(User.id == user_uuid)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    user.password_hash = await hash_password_async(body.new_password)
    # P7: Bump token_version to invalidate any existing sessions
    user.token_version = (user.token_version or 0) + 1
    await db.commit()
    await db.refresh(user)
    await login_lockout.reset(user.email)
    client = await get_redis_client()
    if client is not None:
        try:
            await client.delete(f"user_sess:{user_id}")
        except Exception:
            mark_redis_failure()
    await invalidate_user_cache(user_id)
    return {"message": "Password reset successfully. You can now log in."}


@router.post("/verify-email", status_code=status.HTTP_200_OK)
async def verify_email(
    body: VerifyEmailRequest,
    db: AsyncSession = Depends(get_db),
):
    """Verify a user's email address using the one-time token sent on signup."""
    await verify_user_email(db, body.token)
    return {"message": "Email verified successfully.", "email_verified": True}


@router.post("/resend-verification", status_code=status.HTTP_200_OK)
async def resend_verification(
    user_id: str = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Resend the email verification link for the authenticated user."""
    try:
        sent = await resend_verification_email(db, user_id)
    except EmailDeliveryError as exc:
        logger.error("Failed to resend verification email to user_id=%s: %s", user_id, exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to send verification email right now. Please try again later.",
        )
    if not sent:
        return {"message": "Email is already verified.", "email_verified": True}
    return {"message": "Verification email sent.", "email_verified": False}
