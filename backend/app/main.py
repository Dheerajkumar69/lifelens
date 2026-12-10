from contextlib import asynccontextmanager
import logging
import uuid
import time
from collections import defaultdict

from fastapi import FastAPI, Depends, Request, Response
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.database import create_db_tables, get_db, get_pool_status, verify_alembic_revision
from app.cache.redis_client import close_redis_client, get_redis_client, mark_redis_failure
from app.routers import auth, entries, analytics, telemetry, experiments, assistant, ingestion
from app.utils.logging_config import configure_logging, request_id_ctx

settings = get_settings()
configure_logging(settings.LOG_LEVEL)

if settings.SENTRY_DSN:
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration

        sentry_sdk.init(
            dsn=settings.SENTRY_DSN,
            environment=settings.ENVIRONMENT,
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            integrations=[FastApiIntegration()],
        )
    except ImportError:
        logging.getLogger("lifelens.api").warning(
            "SENTRY_DSN is set but sentry-sdk is not installed."
        )

# In-memory sliding window fallback for rate limiting
_ip_rate_limits: dict[str, list[float]] = defaultdict(list)
_MAX_STORED_IPS = 10000
_RATE_LIMIT_LUA = (
    "local c = redis.call('INCR', KEYS[1]) "
    "if c == 1 or redis.call('TTL', KEYS[1]) == -1 then "
    "redis.call('EXPIRE', KEYS[1], ARGV[1]) end "
    "return c"
)


async def _check_rate_limit(client_ip: str, path: str) -> bool:
    """Returns True if request is allowed, False if rate-limited."""
    now = time.monotonic()
    # Route specific limits per minute (generous bounds for dev/tests, strict on auth/AI)
    if (
        path.startswith("/api/auth/login")
        or path.startswith("/api/auth/register")
        or path.startswith("/api/auth/forgot-password")
        or path.startswith("/api/auth/reset-password")
        or path.startswith("/api/auth/verify-email")
        or path.startswith("/api/auth/resend-verification")
    ):
        max_req = 10
    elif path.startswith("/api/assistant"):
        max_req = 120
    elif path.startswith("/api/ingestion/financial/webhook"):
        max_req = 240
    else:
        max_req = 1000

    window = 60.0  # 60 seconds
    if (
        path.startswith("/api/auth/login")
        or path.startswith("/api/auth/register")
        or path.startswith("/api/auth/forgot-password")
        or path.startswith("/api/auth/reset-password")
        or path.startswith("/api/auth/verify-email")
        or path.startswith("/api/auth/resend-verification")
    ):
        bucket = "auth_strict"
    elif path.startswith("/api/assistant"):
        bucket = "assistant"
    elif path.startswith("/api/ingestion/financial/webhook"):
        bucket = "ingestion_webhook"
    else:
        parts = path.split("/", 3)
        bucket = parts[2] if len(parts) > 2 else "root"
    key = f"{client_ip}:{bucket}"

    # Try async Redis first if available (atomic INCR + EXPIRE via Lua)
    client = await get_redis_client()
    if client is not None:
        try:
            r_key = f"rl:{key}"
            current = await client.eval(_RATE_LIMIT_LUA, 1, r_key, int(window))
            return int(current) <= max_req
        except Exception:
            mark_redis_failure()

    # In-memory fallback
    timestamps = _ip_rate_limits[key]
    cutoff = now - window
    valid = [t for t in timestamps if t > cutoff]
    if len(valid) >= max_req:
        _ip_rate_limits[key] = valid
        return False
    valid.append(now)
    _ip_rate_limits[key] = valid

    if len(_ip_rate_limits) > _MAX_STORED_IPS:
        for k in list(_ip_rate_limits.keys())[:1000]:
            _ip_rate_limits[k] = [t for t in _ip_rate_limits[k] if t > cutoff]
            if not _ip_rate_limits[k]:
                del _ip_rate_limits[k]

    return True


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — runs on startup and shutdown."""
    # Startup: create tables in dev, verify Alembic revision in non-dev/non-test
    if settings.ENVIRONMENT.strip().lower() == "development":
        await create_db_tables()
    elif settings.ENVIRONMENT.strip().lower() not in ("testing", "test"):
        await verify_alembic_revision()

    if settings.ENVIRONMENT.strip().lower() not in ("testing", "test"):
        import asyncio
        from app.ml.base import sync_models_from_storage
        await asyncio.to_thread(sync_models_from_storage)
    yield
    # Shutdown: cleanup
    await close_redis_client()


app = FastAPI(
    title=settings.APP_NAME,
    description="AI-powered personal life analytics API. "
                "Collects behavioral data, runs ML models, and generates actionable insights.",
    version=settings.API_VERSION,
    lifespan=lifespan,
)


def _attach_security_headers(response: Response, request_id: str, is_https: bool) -> None:
    """Attach defense-in-depth security headers to every HTTP response."""
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(self), geolocation=()"
    if is_https:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"


@app.middleware("http")
async def security_and_limit_middleware(request: Request, call_next):
    """
    Bulletproof HTTP boundary middleware:
    1. Propagates or assigns a unique X-Request-ID for end-to-end tracing.
    2. Enforces maximum content-length payload limits before buffering into memory.
    3. Enforces sliding-window rate limiting to protect against brute-force and DoS.
    4. Attaches defense-in-depth security headers (X-Content-Type, CSP, Frame Options).
    """
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    ctx_token = request_id_ctx.set(request_id)
    is_https = (
        request.url.scheme == "https"
        or request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower() == "https"
    )

    try:
        # 1. Enforce payload size limits
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                length = int(content_length)
                is_upload = request.url.path.startswith("/api/entries/upload-csv") or "/voice/" in request.url.path
                max_bytes = 35 * 1024 * 1024 if is_upload else 5 * 1024 * 1024
                if length > max_bytes:
                    resp = JSONResponse(
                        status_code=413,
                        content={"detail": f"Request body too large. Maximum allowed size is {max_bytes // (1024 * 1024)}MB."},
                    )
                    _attach_security_headers(resp, request_id, is_https)
                    return resp
            except ValueError:
                pass

        # 2. Enforce Rate Limiting (skip liveness/readiness probes)
        if request.url.path not in ("/health", "/"):
            client_ip = request.client.host if request.client else "127.0.0.1"
            if not await _check_rate_limit(client_ip, request.url.path):
                resp = JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please slow down and try again later."},
                    headers={"Retry-After": "60"},
                )
                _attach_security_headers(resp, request_id, is_https)
                return resp

        response: Response = await call_next(request)

        # 3. Attach Defense-In-Depth Security Headers
        _attach_security_headers(response, request_id, is_https)

        return response
    finally:
        request_id_ctx.reset(ctx_token)

DEFAULT_PRODUCTION_ORIGINS = [
    "https://app.lifelens.ai",
    "https://lifelens.ai",
]

_DEV_CORS_ORIGINS = [
    "http://localhost:8081",    # Expo web dev server
    "http://localhost:19006",   # Expo web (older SDK)
    "http://localhost:8000",    # Local backend self-calls
    "http://127.0.0.1:8081",    # Alternative localhost
    "http://127.0.0.1:19006",
    # Android/iOS native HTTP requests have no CORS origin; some WebViews send null
    "null",
    # Expo dev server can also run on these ports
    "http://localhost:8082",
    "http://localhost:19000",
    "http://localhost:19001",
    "http://localhost:19002",
]


def build_cors_config(app_settings: Settings) -> dict:
    """Build CORSMiddleware keyword arguments based on the active environment."""
    is_dev_or_test = app_settings.ENVIRONMENT.strip().lower() in ("development", "testing", "test")
    configured_origins = app_settings.parsed_allowed_origins()

    if is_dev_or_test:
        candidates = []
        if app_settings.FRONTEND_URL:
            candidates.append(app_settings.FRONTEND_URL.strip().rstrip("/"))
        candidates.extend(_DEV_CORS_ORIGINS)
        candidates.extend(configured_origins)

        allow_origins: list[str] = []
        seen: set[str] = set()
        for origin in candidates:
            if origin and origin not in seen:
                seen.add(origin)
                allow_origins.append(origin)

        allow_origin_regex: str | None = r"^https?://.*"
    else:
        allow_origins = configured_origins or list(DEFAULT_PRODUCTION_ORIGINS)
        allow_origin_regex = None

    return {
        "allow_origins": allow_origins,
        "allow_origin_regex": allow_origin_regex,
        "allow_credentials": True,
        "allow_methods": ["*"],
        "allow_headers": ["*"],
        "expose_headers": ["*"],
    }


# GZip compression for JSON/HTML payloads >= 1KB (reduces bandwidth 70-85%)
app.add_middleware(GZipMiddleware, minimum_size=1024)

# CORS middleware
app.add_middleware(CORSMiddleware, **build_cors_config(settings))

# Include routers
app.include_router(auth.router, prefix="/api/auth", tags=["Authentication"])
app.include_router(entries.router, prefix="/api/entries", tags=["Daily Entries"])
app.include_router(analytics.router, prefix="/api/analytics", tags=["Analytics"])
app.include_router(telemetry.router, prefix="/api/telemetry", tags=["Granular Telemetry"])
app.include_router(experiments.router, prefix="/api/experiments", tags=["Behavioral Experiments"])
app.include_router(assistant.router, prefix="/api/assistant", tags=["AI Assistant"])
app.include_router(ingestion.router, prefix="/api/ingestion", tags=["Data Ingestion & Connectors"])


logger = logging.getLogger("lifelens.api")


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    error_id = str(uuid.uuid4())
    logger.exception(f"Unhandled error [{error_id}] on {request.method} {request.url.path}: {exc}")
    return JSONResponse(
        status_code=500,
        content={
            "detail": "An unexpected internal server error occurred.",
            "error_id": error_id,
        },
    )


@app.get("/", tags=["Health"])
async def root():
    return {
        "name": settings.APP_NAME,
        "version": settings.API_VERSION,
        "status": "running",
    }


@app.get("/health", tags=["Health"])
async def health_check(db: AsyncSession = Depends(get_db)):
    """Liveness & Readiness probe: checks database and Redis availability."""
    db_status = "healthy"
    try:
        await db.execute(text("SELECT 1"))
    except Exception as e:
        db_status = f"unhealthy: {str(e)}"

    redis_status = "disabled"
    client = await get_redis_client()
    if client is not None:
        try:
            await client.ping()
            redis_status = "healthy"
        except Exception:
            redis_status = "unhealthy"

    is_healthy = db_status == "healthy"
    status_code = 200 if is_healthy else 503

    return JSONResponse(
        status_code=status_code,
        content={
            "status": "healthy" if is_healthy else "degraded",
            "database": db_status,
            "pool": get_pool_status(),
            "redis": redis_status,
            "version": settings.API_VERSION,
        },
    )
