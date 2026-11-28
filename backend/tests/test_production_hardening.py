"""
Tests for Section 4: Backend Hardening & Production Infrastructure.
Covers:
  4.1 Alembic startup revision guard (up-to-date, behind, missing table) & entrypoint
  4.2 Production settings validation (DEBUG=False enforced) & docker-compose.prod.yml / Dockerfile.prod
  4.3 Celery DLQ, result_expires=86400, Flower service, and structured task event logging
  4.4 SQLAlchemy pool settings & /health pool status
  4.5 Structured JSON logging & X-Request-ID ContextVar filter
  4.6 Async Redis client (get_cached, set_cached, invalidate_user_cache)
"""

import json
import logging
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.cache import redis_client as rc
from app.config import Settings
from app.database import get_pool_status, verify_alembic_revision
from app.tasks.celery_app import _log_task_failure, _log_task_prerun, celery_app
from app.utils.logging_config import RequestIdFilter, StructuredJsonFormatter, request_id_ctx


BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


class TestProductionSettingsAndDocker:
    def test_production_rejects_debug_true(self):
        with pytest.raises(ValueError, match="DEBUG must be False"):
            Settings(
                ENVIRONMENT="production",
                DEBUG=True,
                SECRET_KEY="a" * 32,
                FINANCIAL_WEBHOOK_SECRET="b" * 32,
            )

    def test_production_settings_defaults(self):
        s = Settings(
            ENVIRONMENT="production",
            SECRET_KEY="a" * 32,
            FINANCIAL_WEBHOOK_SECRET="b" * 32,
        )
        assert s.DEBUG is False
        assert s.SQLALCHEMY_POOL_SIZE == 10
        assert s.SQLALCHEMY_MAX_OVERFLOW == 20
        assert s.CELERY_RESULT_EXPIRES == 86400
        assert s.LOG_LEVEL == "INFO"

    def test_prod_docker_files_and_entrypoint_exist(self):
        dockerfile_prod = (BACKEND_DIR / "Dockerfile.prod").read_text()
        assert "--workers" in dockerfile_prod
        assert "--reload" not in dockerfile_prod
        assert "entrypoint.sh" in dockerfile_prod

        entrypoint = (BACKEND_DIR / "entrypoint.sh").read_text()
        assert "alembic upgrade head" in entrypoint

        compose_prod = (REPO_ROOT / "docker-compose.prod.yml").read_text()
        assert "ENVIRONMENT: production" in compose_prod
        assert 'DEBUG: "false"' in compose_prod
        assert "flower:" in compose_prod
        assert "api-init:" not in compose_prod

        compose_dev = (REPO_ROOT / "docker-compose.yml").read_text()
        assert "flower:" in compose_dev


class TestAlembicStartupGuard:
    @pytest.mark.asyncio
    async def test_verify_alembic_revision_warns_when_missing_table(self, caplog):
        mem_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        try:
            with caplog.at_level(logging.WARNING):
                res = await verify_alembic_revision(target_engine=mem_engine)
            assert res["status"] == "missing_table"
            assert any(r.levelno == logging.WARNING for r in caplog.records)
        finally:
            await mem_engine.dispose()

    @pytest.mark.asyncio
    async def test_verify_alembic_revision_warns_when_behind_and_passes_at_head(self, caplog):
        mem_engine = create_async_engine("sqlite+aiosqlite:///:memory:")
        try:
            async with mem_engine.begin() as conn:
                await conn.execute(text("CREATE TABLE alembic_version (version_num VARCHAR(64) NOT NULL)"))
                await conn.execute(text("INSERT INTO alembic_version (version_num) VALUES ('001_initial')"))

            with caplog.at_level(logging.WARNING):
                behind = await verify_alembic_revision(target_engine=mem_engine)
            assert behind["status"] == "behind"
            assert behind["current"] == "001_initial"
            assert len(behind["expected"]) >= 1
            assert any(r.levelno == logging.WARNING for r in caplog.records)
            assert not any(r.levelno >= logging.ERROR for r in caplog.records)

            head = behind["expected"][0]
            async with mem_engine.begin() as conn:
                await conn.execute(text("UPDATE alembic_version SET version_num = :h"), {"h": head})

            up_to_date = await verify_alembic_revision(target_engine=mem_engine)
            assert up_to_date["status"] == "up_to_date"
            assert up_to_date["current"] == head
        finally:
            await mem_engine.dispose()


class TestDatabasePoolAndHealth:
    def test_get_pool_status_returns_dict(self):
        status = get_pool_status()
        assert "pool_class" in status

    @pytest.mark.asyncio
    async def test_health_includes_pool_status(self, client: AsyncClient):
        resp = await client.get("/health")
        assert resp.status_code == 200
        body = resp.json()
        assert body["database"] == "healthy"
        assert isinstance(body["pool"], dict)
        assert "pool_class" in body["pool"]


class TestStructuredLoggingAndRequestId:
    def test_request_id_filter_and_json_formatter(self):
        formatter = StructuredJsonFormatter()
        filt = RequestIdFilter()
        token = request_id_ctx.set("req-trace-42")
        try:
            record = logging.LogRecord(
                name="lifelens.test",
                level=logging.INFO,
                pathname=__file__,
                lineno=10,
                msg="hello %s",
                args=("world",),
                exc_info=None,
            )
            assert filt.filter(record) is True
            assert record.request_id == "req-trace-42"
            parsed = json.loads(formatter.format(record))
            assert parsed["request_id"] == "req-trace-42"
            assert parsed["message"] == "hello world"
            assert parsed["level"] == "INFO"
        finally:
            request_id_ctx.reset(token)

        assert request_id_ctx.get() is None


class TestCeleryHardening:
    def test_celery_dlq_and_result_expires(self):
        assert celery_app.conf.result_expires == 86400
        queue_names = {q.name for q in celery_app.conf.task_queues}
        assert "default" in queue_names
        assert "dead_letter" in queue_names
        default_q = next(q for q in celery_app.conf.task_queues if q.name == "default")
        assert default_q.queue_arguments["x-dead-letter-exchange"] == "lifelens.dlx"

    def test_celery_signal_logging(self, caplog):
        class _DummyTask:
            name = "app.tasks.ml_tasks.run_full_pipeline"

        with caplog.at_level(logging.INFO, logger="lifelens.celery"):
            _log_task_prerun(task_id="tid-1", task=_DummyTask())
            _log_task_failure(task_id="tid-1", exception=RuntimeError("boom"), sender=_DummyTask())

        assert any(getattr(r, "event", None) == "task_prerun" for r in caplog.records)
        assert any(getattr(r, "event", None) == "task_failure" for r in caplog.records)


class TestAsyncRedisCache:
    @pytest.mark.asyncio
    async def test_async_get_set_invalidate_with_mock_client(self, monkeypatch):
        store: dict[str, str] = {}
        mock_client = AsyncMock()

        async def _get(k):
            return store.get(k)

        async def _setex(k, ttl, v):
            store[k] = v

        async def _delete(*keys):
            for k in keys:
                store.pop(k, None)

        async def _scan_iter(match=None, count=100):
            for k in list(store.keys()):
                if "user-123" in k:
                    yield k

        mock_client.get.side_effect = _get
        mock_client.setex.side_effect = _setex
        mock_client.delete.side_effect = _delete
        mock_client.scan_iter = _scan_iter

        monkeypatch.setattr(rc, "get_redis_client", AsyncMock(return_value=mock_client))

        await rc.set_cached("analytics:user-123", {"score": 88}, ttl=60)
        assert await rc.get_cached("analytics:user-123") == {"score": 88}

        await rc.invalidate_user_cache("user-123")
        assert await rc.get_cached("analytics:user-123") is None
