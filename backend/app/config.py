from pathlib import Path
from functools import lru_cache

try:
    from pydantic_settings import BaseSettings
except ImportError:
    class BaseSettings:  # type: ignore
        def __init__(self, **kwargs):
            for k, v in kwargs.items():
                setattr(self, k, v)

_BACKEND_DIR = Path(__file__).resolve().parent.parent
_ENV_FILE = _BACKEND_DIR / ".env"

_DEV_JWT_SECRET = "change-this-to-a-256-bit-random-string"
_DEV_WEBHOOK_SECRET = "lifelens_webhook_secret_key_2026"


class Settings(BaseSettings):
    """Application settings loaded from environment variables / .env file."""

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://lifelens:lifelens_secret@localhost:5432/lifelens_db"
    SQLALCHEMY_POOL_SIZE: int = 10
    SQLALCHEMY_MAX_OVERFLOW: int = 20

    # Redis & Celery
    REDIS_URL: str = "redis://localhost:6379/0"
    CELERY_RESULT_EXPIRES: int = 86400

    # Auth
    # HS256 uses a shared SECRET_KEY; for multi-service architectures (API + Celery workers),
    # prefer RS256 with JWT_PRIVATE_KEY (API signing) and JWT_PUBLIC_KEY (service verification)
    # so compromised workers cannot mint tokens. Never log or share SECRET_KEY / JWT_PRIVATE_KEY.
    SECRET_KEY: str = _DEV_JWT_SECRET
    ALGORITHM: str = "HS256"
    JWT_PRIVATE_KEY: str | None = None
    JWT_PUBLIC_KEY: str | None = None
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30  # Short-lived access token; refreshed via /api/auth/refresh
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    REFRESH_COOKIE_NAME: str = "lifelens_refresh_token"

    # App
    ENVIRONMENT: str = "development"
    APP_NAME: str = "LifeLens AI"
    API_VERSION: str = "1.0.0"
    DEBUG: bool = False
    LOG_LEVEL: str = "INFO"

    # Observability
    SENTRY_DSN: str | None = None
    SENTRY_TRACES_SAMPLE_RATE: float = 0.1

    # CORS
    FRONTEND_URL: str = "http://localhost:5173"
    APP_PUBLIC_URL: str = "https://app.lifelens.ai"

    # Transactional Email
    EMAIL_PROVIDER: str = "console"  # console | resend | sendgrid | postmark
    EMAIL_FROM: str = "LifeLens AI <noreply@lifelens.ai>"
    EMAIL_API_KEY: str | None = None
    ALLOWED_ORIGINS: str = ""  # Comma-separated explicit origins for production

    # AI & LLM Companion Settings
    GEMINI_API_KEY: str | None = None
    OPENAI_API_KEY: str | None = None
    ANTHROPIC_API_KEY: str | None = None
    LLM_PROVIDER: str = "auto"
    LLM_MODEL: str = "gemini-3.5-flash-lite"

    # Automated Ingestion & Webhooks
    FINANCIAL_WEBHOOK_SECRET: str = _DEV_WEBHOOK_SECRET

    # ML Model Object Storage (local | s3)
    ML_STORAGE_BACKEND: str = "local"
    ML_S3_BUCKET: str | None = None
    ML_S3_ENDPOINT_URL: str | None = None
    ML_S3_REGION: str = "us-east-1"
    ML_S3_ACCESS_KEY_ID: str | None = None
    ML_S3_SECRET_ACCESS_KEY: str | None = None
    ML_S3_PREFIX: str = "lifelens-models"

    def parsed_allowed_origins(self) -> list[str]:
        """Parse comma-separated ALLOWED_ORIGINS into normalized unique origin strings."""
        origins: list[str] = []
        seen: set[str] = set()
        for raw in self.ALLOWED_ORIGINS.split(","):
            cleaned = raw.strip().rstrip("/")
            if cleaned and cleaned not in seen:
                seen.add(cleaned)
                origins.append(cleaned)
        return origins

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        normalized_alg = (self.ALGORITHM or "").strip().upper()
        if normalized_alg not in ("HS256", "RS256"):
            raise ValueError("ALGORITHM must be 'HS256' or 'RS256'.")
        self.ALGORITHM = normalized_alg

        # Development/test may use the documented placeholder; any deployed
        # environment must supply real secrets explicitly.
        if self.ENVIRONMENT.strip().lower() not in ("development", "testing", "test"):
            if self.DEBUG:
                raise ValueError(
                    "DEBUG must be False when ENVIRONMENT is not development/testing."
                )
            if self.ALGORITHM == "RS256":
                if not (self.JWT_PRIVATE_KEY and self.JWT_PRIVATE_KEY.strip()):
                    raise ValueError(
                        "JWT_PRIVATE_KEY must be set when ALGORITHM is 'RS256' "
                        "and ENVIRONMENT is not development/testing."
                    )
                if not (self.JWT_PUBLIC_KEY and self.JWT_PUBLIC_KEY.strip()):
                    raise ValueError(
                        "JWT_PUBLIC_KEY must be set when ALGORITHM is 'RS256' "
                        "and ENVIRONMENT is not development/testing."
                    )
            if self.SECRET_KEY in ("", _DEV_JWT_SECRET) or len(self.SECRET_KEY) < 32:
                raise ValueError(
                    "SECRET_KEY must be set to a random value of at least 32 characters "
                    "when ENVIRONMENT is not development/testing."
                )
            if self.FINANCIAL_WEBHOOK_SECRET in ("", _DEV_WEBHOOK_SECRET) or len(self.FINANCIAL_WEBHOOK_SECRET) < 32:
                raise ValueError(
                    "FINANCIAL_WEBHOOK_SECRET must be set to a random value of at least "
                    "32 characters when ENVIRONMENT is not development/testing."
                )
            supported_providers = ("console", "resend", "sendgrid", "postmark")
            if self.EMAIL_PROVIDER.lower() not in supported_providers:
                raise ValueError(
                    f"EMAIL_PROVIDER must be one of {supported_providers}."
                )
            if self.EMAIL_PROVIDER.lower() != "console" and not (
                self.EMAIL_API_KEY and self.EMAIL_API_KEY.strip()
            ):
                raise ValueError(
                    "EMAIL_API_KEY must be set when EMAIL_PROVIDER is not 'console'."
                )
            if "*" in self.parsed_allowed_origins():
                raise ValueError(
                    "ALLOWED_ORIGINS cannot contain '*' when ENVIRONMENT is not "
                    "development/testing because allow_credentials=True."
                )
            if self.ML_STORAGE_BACKEND.strip().lower() == "s3" and not (
                self.ML_S3_BUCKET and self.ML_S3_BUCKET.strip()
            ):
                raise ValueError(
                    "ML_S3_BUCKET must be set when ML_STORAGE_BACKEND is 's3'."
                )

    model_config = {
        "env_file": (str(_ENV_FILE), ".env"),
        "env_file_encoding": "utf-8",
        "extra": "ignore"
    }


@lru_cache()
def get_settings() -> Settings:
    return Settings()
