"""Tests for environment-aware CORS configuration and enforcement."""

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.main import DEFAULT_PRODUCTION_ORIGINS, build_cors_config


_PROD_SECRETS = {
    "SECRET_KEY": "p" * 40,
    "FINANCIAL_WEBHOOK_SECRET": "w" * 40,
}


def _make_prod_app(allowed_origins: str = "", environment: str = "production") -> FastAPI:
    prod_settings = Settings(
        ENVIRONMENT=environment,
        ALLOWED_ORIGINS=allowed_origins,
        **_PROD_SECRETS,
    )
    test_app = FastAPI()
    test_app.add_middleware(CORSMiddleware, **build_cors_config(prod_settings))

    @test_app.get("/ping")
    async def ping():
        return {"ok": True}

    return test_app


class TestCorsConfig:
    def test_production_defaults_to_explicit_allowlist_without_regex(self):
        prod_settings = Settings(ENVIRONMENT="production", **_PROD_SECRETS)
        cfg = build_cors_config(prod_settings)

        assert cfg["allow_origin_regex"] is None
        assert cfg["allow_origins"] == DEFAULT_PRODUCTION_ORIGINS
        assert cfg["allow_origins"] == ["https://app.lifelens.ai", "https://lifelens.ai"]
        assert "null" not in cfg["allow_origins"]
        assert "http://localhost:5173" not in cfg["allow_origins"]
        assert cfg["allow_credentials"] is True

    def test_production_parses_comma_separated_allowed_origins(self):
        prod_settings = Settings(
            ENVIRONMENT="production",
            ALLOWED_ORIGINS=" https://web.lifelens.ai/ , https://admin.lifelens.ai , , https://web.lifelens.ai ",
            **_PROD_SECRETS,
        )
        cfg = build_cors_config(prod_settings)

        assert cfg["allow_origin_regex"] is None
        assert cfg["allow_origins"] == ["https://web.lifelens.ai", "https://admin.lifelens.ai"]

    def test_staging_also_disables_wildcard_regex(self):
        staging_settings = Settings(ENVIRONMENT="staging", **_PROD_SECRETS)
        cfg = build_cors_config(staging_settings)

        assert cfg["allow_origin_regex"] is None
        assert cfg["allow_origins"] == DEFAULT_PRODUCTION_ORIGINS

    def test_production_rejects_wildcard_star_in_allowed_origins(self):
        with pytest.raises(ValueError, match="ALLOWED_ORIGINS cannot contain '\\*'"):
            Settings(
                ENVIRONMENT="production",
                ALLOWED_ORIGINS="https://app.lifelens.ai, *",
                **_PROD_SECRETS,
            )

    @pytest.mark.parametrize("env", ["development", "testing", "test"])
    def test_dev_and_testing_keep_regex_and_local_origins(self, env: str):
        dev_settings = Settings(ENVIRONMENT=env)
        cfg = build_cors_config(dev_settings)

        assert cfg["allow_origin_regex"] == r"^https?://.*"
        assert "http://localhost:8081" in cfg["allow_origins"]
        assert "null" in cfg["allow_origins"]


class TestCorsHttpEnforcement:
    async def test_production_allows_explicit_origins(self):
        prod_app = _make_prod_app()
        async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as client:
            for origin in ("https://app.lifelens.ai", "https://lifelens.ai"):
                preflight = await client.options(
                    "/ping",
                    headers={
                        "Origin": origin,
                        "Access-Control-Request-Method": "GET",
                    },
                )
                assert preflight.status_code == 200
                assert preflight.headers.get("access-control-allow-origin") == origin
                assert preflight.headers.get("access-control-allow-credentials") == "true"

                resp = await client.get("/ping", headers={"Origin": origin})
                assert resp.status_code == 200
                assert resp.headers.get("access-control-allow-origin") == origin
                assert resp.headers.get("access-control-allow-credentials") == "true"

    @pytest.mark.parametrize(
        "blocked_origin",
        [
            "https://evil.com",
            "https://app.lifelens.ai.evil.com",
            "http://app.lifelens.ai",
            "http://localhost:5173",
            "http://localhost:8081",
            "null",
        ],
    )
    async def test_production_blocks_unlisted_origins(self, blocked_origin: str):
        prod_app = _make_prod_app()
        async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as client:
            preflight = await client.options(
                "/ping",
                headers={
                    "Origin": blocked_origin,
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert preflight.status_code == 400
            assert "access-control-allow-origin" not in preflight.headers

            resp = await client.get("/ping", headers={"Origin": blocked_origin})
            assert resp.status_code == 200
            assert "access-control-allow-origin" not in resp.headers

    async def test_production_respects_custom_allowed_origins_over_http(self):
        prod_app = _make_prod_app(allowed_origins="https://portal.lifelens.ai")
        async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="http://test") as client:
            allowed_resp = await client.get("/ping", headers={"Origin": "https://portal.lifelens.ai"})
            assert allowed_resp.headers.get("access-control-allow-origin") == "https://portal.lifelens.ai"

            default_resp = await client.get("/ping", headers={"Origin": "https://app.lifelens.ai"})
            assert "access-control-allow-origin" not in default_resp.headers
