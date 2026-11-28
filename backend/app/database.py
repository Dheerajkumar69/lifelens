import logging
from pathlib import Path
from fastapi import Request
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase
from app.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

_BACKEND_DIR = Path(__file__).resolve().parent.parent

db_url = settings.DATABASE_URL
if db_url.startswith("sqlite+aiosqlite:///./"):
    rel_path = db_url[len("sqlite+aiosqlite:///./"):]
    db_url = f"sqlite+aiosqlite:///{(_BACKEND_DIR / rel_path).resolve()}"
elif db_url.startswith("sqlite:///./"):
    rel_path = db_url[len("sqlite:///./"):]
    db_url = f"sqlite:///{(_BACKEND_DIR / rel_path).resolve()}"

is_sqlite = db_url.startswith("sqlite")
engine_kwargs = {
    "echo": settings.DEBUG,
    "pool_pre_ping": True,
}
if not is_sqlite:
    engine_kwargs["pool_size"] = settings.SQLALCHEMY_POOL_SIZE
    engine_kwargs["max_overflow"] = settings.SQLALCHEMY_MAX_OVERFLOW
    engine_kwargs["pool_recycle"] = 3600

engine = create_async_engine(
    db_url,
    **engine_kwargs
)

# Bulletproof SQLite concurrency & data integrity invariants
if is_sqlite:
    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, connection_record):
        """Enforces foreign keys, WAL mode, and busy timeout on all SQLite connections."""
        cursor = dbapi_connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys = ON;")
            cursor.execute("PRAGMA journal_mode = WAL;")
            cursor.execute("PRAGMA busy_timeout = 10000;")
        finally:
            cursor.close()

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""
    pass


async def get_db(request: Request = None):
    """FastAPI dependency that yields an async database session.

    The session is exposed on ``request.state`` so ``CommitRoute`` can commit
    before the response is sent. The fallback commit in the cleanup path stays
    for routes that do not use ``CommitRoute`` (e.g. test dependency overrides).
    """
    async with AsyncSessionLocal() as session:
        if request is not None and hasattr(request, "state"):
            request.state.db = session
        try:
            yield session
            if session.is_active:
                await session.commit()
        except Exception:
            if session.is_active:
                await session.rollback()
            raise
        finally:
            await session.close()


async def create_db_tables():
    """Create all tables (for development only — use Alembic in production)."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


def get_pool_status() -> dict:
    """Return current SQLAlchemy connection pool metrics for readiness checks."""
    pool = engine.pool
    status: dict = {
        "pool_class": type(pool).__name__,
    }
    for attr, key in (
        ("size", "pool_size"),
        ("checkedin", "checked_in"),
        ("checkedout", "checked_out"),
        ("overflow", "overflow"),
    ):
        fn = getattr(pool, attr, None)
        if callable(fn):
            try:
                status[key] = fn()
            except Exception:
                pass
    return status


def _get_expected_alembic_heads() -> list[str]:
    """Read expected Alembic head revision(s) from backend/alembic.ini."""
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    alembic_ini = _BACKEND_DIR / "alembic.ini"
    cfg = Config(str(alembic_ini))
    cfg.set_main_option("script_location", str(_BACKEND_DIR / "migrations"))
    script = ScriptDirectory.from_config(cfg)
    return list(script.get_heads())


async def verify_alembic_revision(target_engine=None) -> dict:
    """Verify DB alembic_version matches expected head revision; log a warning if behind."""
    check_engine = target_engine or engine
    try:
        expected_heads = _get_expected_alembic_heads()
    except Exception as exc:
        logger.warning("Unable to determine expected Alembic head revision: %s", exc)
        return {"status": "unknown", "current": None, "expected": []}

    try:
        async with check_engine.connect() as conn:
            result = await conn.execute(text("SELECT version_num FROM alembic_version"))
            rows = [row[0] for row in result.fetchall()]
    except Exception as exc:
        logger.warning(
            "Alembic version check could not read alembic_version table (expected head=%s): %s",
            expected_heads,
            exc,
        )
        return {"status": "missing_table", "current": None, "expected": expected_heads}

    current = rows[0] if rows else None
    if current is None or current not in expected_heads:
        logger.warning(
            "Database Alembic revision (%s) is behind expected head (%s). Run 'alembic upgrade head'.",
            current,
            expected_heads,
        )
        return {"status": "behind", "current": current, "expected": expected_heads}

    logger.info("Database Alembic revision verified at head: %s", current)
    return {"status": "up_to_date", "current": current, "expected": expected_heads}
