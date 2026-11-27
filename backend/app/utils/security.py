from datetime import datetime, timedelta, timezone
import time
import uuid
from jose import JWTError, jwt
from passlib.context import CryptContext
from fastapi import HTTPException, status, Depends
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.config import get_settings
from app.database import get_db

settings = get_settings()

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)

# Bounded in-memory fallback for revoked refresh token JTIs when Redis is unavailable
_mem_revoked_refresh: dict[str, float] = {}
_MAX_MEM_REVOKED_REFRESH = 5000


def hash_password(password: str) -> str:
    """Hash a plain-text password using bcrypt."""
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain-text password against its bcrypt hash."""
    return pwd_context.verify(plain_password, hashed_password)


def create_access_token(user_id: str, token_version: int = 0) -> str:
    """
    Create a short-lived JWT access token with user_id as subject.
    token_version is embedded so that password changes invalidate old tokens.
    """
    expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode = {
        "sub": str(user_id),
        "ver": token_version,   # P7: version field
        "type": "access",
        "exp": expire,
    }
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def create_refresh_token(user_id: str, token_version: int = 0) -> tuple[str, str, int]:
    """
    Create a long-lived JWT refresh token with a unique JTI for rotation/revocation.
    Returns (encoded_token, jti, ttl_seconds).
    """
    jti = str(uuid.uuid4())
    ttl_seconds = settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    expire = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
    to_encode = {
        "sub": str(user_id),
        "ver": token_version,
        "type": "refresh",
        "jti": jti,
        "exp": expire,
    }
    token = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    return token, jti, ttl_seconds


def decode_refresh_token(token: str) -> dict:
    """Decode and validate a refresh token's signature, expiry, type, sub, and jti."""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired refresh token.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError:
        raise credentials_exception

    if payload.get("type") != "refresh":
        raise credentials_exception
    if not payload.get("sub") or not payload.get("jti"):
        raise credentials_exception
    return payload


def revoke_refresh_jti(jti: str, ttl_seconds: int) -> None:
    """Mark a refresh token JTI as revoked for its remaining lifetime."""
    from app.cache.redis_client import redis_client, REDIS_AVAILABLE

    ttl = max(int(ttl_seconds), 1)
    if REDIS_AVAILABLE and redis_client:
        try:
            redis_client.setex(f"revoked_refresh:{jti}", ttl, "1")
            return
        except Exception:
            pass

    now = time.monotonic()
    expired = [k for k, exp in _mem_revoked_refresh.items() if exp < now]
    for k in expired:
        _mem_revoked_refresh.pop(k, None)
    if len(_mem_revoked_refresh) >= _MAX_MEM_REVOKED_REFRESH:
        oldest = min(_mem_revoked_refresh, key=lambda k: _mem_revoked_refresh[k])
        _mem_revoked_refresh.pop(oldest, None)
    _mem_revoked_refresh[jti] = now + ttl


def is_refresh_jti_revoked(jti: str) -> bool:
    """Return True if a refresh token JTI has been rotated or logged out."""
    from app.cache.redis_client import redis_client, REDIS_AVAILABLE

    if REDIS_AVAILABLE and redis_client:
        try:
            if redis_client.get(f"revoked_refresh:{jti}") is not None:
                return True
        except Exception:
            pass

    exp = _mem_revoked_refresh.get(jti)
    if exp is not None:
        if exp >= time.monotonic():
            return True
        _mem_revoked_refresh.pop(jti, None)
    return False


async def get_current_user(
    token: str | None = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> str:
    """
    FastAPI dependency: extract, authenticate and fully validate user session.
    Verifies signature, expiration, user existence, active status, and token_version
    to ensure password resets, revocations, and account deletions immediately
    invalidate all previous sessions.
    In development mode, falls back to demo user if unauthenticated.
    """
    from app.models.user import User
    from app.cache.redis_client import redis_client, REDIS_AVAILABLE
    import uuid

    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials or session expired.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if not token:
        raise credentials_exception

    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        if payload.get("type", "access") != "access":
            raise credentials_exception
        user_id: str | None = payload.get("sub")
        token_ver: int = payload.get("ver", 0)
        if user_id is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    try:
        user_uuid = uuid.UUID(user_id)
    except ValueError:
        raise credentials_exception

    # Fast-path: Check Redis session cache if available
    cache_key = f"user_sess:{user_id}"
    if REDIS_AVAILABLE and redis_client:
        try:
            cached_val = redis_client.get(cache_key)
            if cached_val is not None:
                parts = cached_val.split(":")
                if len(parts) == 2:
                    cached_ver = int(parts[0])
                    cached_active = parts[1] == "1"
                    if cached_active and cached_ver == token_ver:
                        return user_id
                    raise credentials_exception
        except HTTPException:
            raise
        except Exception:
            pass

    # Database validation of active user and token_version
    stmt = select(User.token_version, User.is_active).where(User.id == user_uuid)
    result = await db.execute(stmt)
    user_row = result.one_or_none()
    if not user_row or not user_row[1]:  # User missing or inactive
        raise credentials_exception

    db_ver = user_row[0]
    if db_ver != token_ver:
        raise credentials_exception

    # Populate cache (5 minute TTL)
    if REDIS_AVAILABLE and redis_client:
        try:
            redis_client.setex(cache_key, 300, f"{db_ver}:1")
        except Exception:
            pass

    return user_id


async def get_current_user_verified(
    token: str = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> str:
    """Backwards-compatible alias for get_current_user."""
    return await get_current_user(token=token, db=db)
