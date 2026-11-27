"""
Hard regression tests for native sleep / step / activity tracking.

These exercise the behaviours a real device sync depends on:
- partial health payloads must never destroy unrelated daily-entry fields,
- stage durations must come from the timestamps, not a client-supplied number,
- retries must be idempotent,
- overlapping IN_BED data must not double-count time in bed,
- physically impossible sensor values must be rejected,
- native source attribution must not masquerade as Apple Health.
"""

import pytest
from datetime import date, datetime, timedelta, timezone
from httpx import AsyncClient

DAY = date(2026, 10, 20)
DAY_STR = str(DAY)


def _at(hour: int, minute: int = 0, day: date = DAY) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=timezone.utc)


async def _create_entry(client: AsyncClient, headers: dict, **overrides) -> dict:
    payload = {
        "date": DAY_STR,
        "sleep_hours": 7.5,
        "sleep_quality": 4,
        "sleep_bedtime": "23:00",
        "screen_time_hours": 3.0,
        "social_media_hours": 1.0,
        "unlock_count": 40,
        "steps": 1000,
        "active_minutes": 20,
        "calories_burned": 200,
        "resting_heart_rate": 60,
        "deep_work_hours": 4.0,
        "tasks_completed": 3,
        "daily_spend": 250.0,
        "mood_score": 7,
        "energy_level": 4,
        "notes": "baseline",
    }
    payload.update(overrides)
    res = await client.post("/api/entries/", json=payload, headers=headers)
    assert res.status_code == 201, res.text
    return payload


@pytest.mark.asyncio
class TestPartialHealthIngestion:
    async def test_steps_only_sync_preserves_sleep_and_other_fields(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        await _create_entry(client, headers)

        # A real pedometer sync only knows about steps/activity. It must not
        # claim 0 hours of sleep or quality 1.
        res = await client.post(
            "/api/ingestion/health",
            json={
                "date": DAY_STR,
                "source": "NATIVE",
                "steps": 9876,
                "active_minutes": 55,
                "calories_burned": 410,
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 200, res.text

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["sleep_hours"] == 7.5
        assert entry["sleep_quality"] == 4
        assert entry["sleep_bedtime"] == "23:00"
        assert entry["resting_heart_rate"] == 60
        assert entry["screen_time_hours"] == 3.0
        assert entry["deep_work_hours"] == 4.0
        assert entry["daily_spend"] == 250.0
        assert entry["steps"] == 9876
        assert entry["active_minutes"] == 55
        assert entry["calories_burned"] == 410

    async def test_sleep_only_sync_does_not_zero_steps(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        await _create_entry(client, headers)

        res = await client.post(
            "/api/ingestion/health",
            json={
                "date": DAY_STR,
                "source": "NATIVE",
                "sleep_hours": 8.0,
                "sleep_quality": 5,
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 200, res.text

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["sleep_hours"] == 8.0
        assert entry["sleep_quality"] == 5
        assert entry["steps"] == 1000
        assert entry["screen_time_hours"] == 3.0

    async def test_native_source_attribution_is_not_apple_health(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.post(
            "/api/ingestion/health",
            json={
                "date": DAY_STR,
                "source": "NATIVE",
                "steps": 4200,
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 200, res.text
        assert res.json()["connector_type"] == "NATIVE"

        connectors = (await client.get("/api/ingestion/connectors", headers=headers)).json()
        by_type = {c["connector_type"]: c for c in connectors}
        assert by_type["NATIVE"]["status"] == "CONNECTED"
        assert by_type["APPLE_HEALTH"]["status"] == "DISCONNECTED"
        assert by_type["GOOGLE_HEALTH_CONNECT"]["status"] == "DISCONNECTED"

    async def test_impossible_step_and_activity_values_rejected(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        base = {
            "date": DAY_STR,
            "source": "NATIVE",
            "auto_merge_daily_entry": True,
        }
        for bad in (
            {"steps": 999_999},
            {"steps": -1},
            {"steps": 100, "active_minutes": 5000},
            {"steps": 100, "calories_burned": 100_000},
        ):
            res = await client.post(
                "/api/ingestion/health", json={**base, **bad}, headers=headers
            )
            assert res.status_code == 422, f"{bad} was accepted: {res.text}"


@pytest.mark.asyncio
class TestSleepDurationAccuracy:
    async def test_duration_is_derived_from_timestamps_not_client_number(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.post(
            "/api/telemetry/sleep-intervals/batch",
            json={
                "intervals": [
                    {
                        "stage": "DEEP",
                        "start_time": _at(23, 0).isoformat(),
                        "end_time": _at(23, 30).isoformat(),
                        # Lying client says 8 hours for a 30-minute stage.
                        "duration_minutes": 480,
                        "date": DAY_STR,
                    }
                ],
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 201, res.text
        assert res.json()[0]["duration_minutes"] == 30

        summary = (
            await client.get(f"/api/telemetry/sleep-summary?date={DAY_STR}", headers=headers)
        ).json()
        assert summary["total_sleep_hours"] == 0.5
        assert summary["deep_minutes"] == 30

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["sleep_hours"] == 0.5

    async def test_zero_and_reversed_sleep_windows_rejected(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        for start, end in (
            (_at(23, 0), _at(23, 0)),
            (_at(23, 30), _at(23, 0)),
        ):
            res = await client.post(
                "/api/telemetry/sleep-intervals/batch",
                json={
                    "intervals": [
                        {
                            "stage": "CORE",
                            "start_time": start.isoformat(),
                            "end_time": end.isoformat(),
                            "duration_minutes": 30,
                            "date": DAY_STR,
                        }
                    ]
                },
                headers=headers,
            )
            assert res.status_code == 422, res.text

    async def test_light_stage_counts_towards_daily_sleep(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.post(
            "/api/telemetry/sleep-intervals/batch",
            json={
                "intervals": [
                    {
                        "stage": "LIGHT",
                        "start_time": _at(23, 0).isoformat(),
                        "end_time": (_at(1, 0) + timedelta(days=1)).isoformat(),
                        "duration_minutes": 1,
                        "date": DAY_STR,
                    },
                    {
                        "stage": "DEEP",
                        "start_time": (_at(1, 0) + timedelta(days=1)).isoformat(),
                        "end_time": (_at(2, 0) + timedelta(days=1)).isoformat(),
                        "duration_minutes": 1,
                        "date": DAY_STR,
                    },
                ],
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 201, res.text

        summary = (
            await client.get(f"/api/telemetry/sleep-summary?date={DAY_STR}", headers=headers)
        ).json()
        assert summary["total_sleep_hours"] == 3.0
        assert summary["core_minutes"] == 120

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["sleep_hours"] == 3.0

    async def test_overlapping_in_bed_does_not_double_count(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        intervals = [
            ("IN_BED", _at(22, 0), _at(7, 0) + timedelta(days=1)),
            ("CORE", _at(23, 0), _at(2, 0) + timedelta(days=1)),
            ("DEEP", _at(2, 0) + timedelta(days=1), _at(4, 0) + timedelta(days=1)),
            ("REM", _at(4, 0) + timedelta(days=1), _at(6, 0) + timedelta(days=1)),
        ]
        res = await client.post(
            "/api/telemetry/sleep-intervals/batch",
            json={
                "intervals": [
                    {
                        "stage": stage,
                        "start_time": start.isoformat(),
                        "end_time": end.isoformat(),
                        "duration_minutes": 1,
                        "date": DAY_STR,
                    }
                    for stage, start, end in intervals
                ],
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 201, res.text

        summary = (
            await client.get(f"/api/telemetry/sleep-summary?date={DAY_STR}", headers=headers)
        ).json()
        assert summary["total_sleep_hours"] == 7.0
        assert summary["in_bed_minutes"] == 540
        # 22:00 -> 07:00 is the covered window, not 540 + 420 + 0.
        assert summary["total_in_bed_hours"] == 9.0

    async def test_duplicate_batch_is_idempotent_and_still_updates_rhr(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        payload = {
            "intervals": [
                {
                    "stage": "CORE",
                    "start_time": _at(23, 0).isoformat(),
                    "end_time": (_at(3, 0) + timedelta(days=1)).isoformat(),
                    "duration_minutes": 240,
                    "date": DAY_STR,
                }
            ],
            "resting_heart_rate": 61,
            "auto_merge_daily_entry": True,
        }
        first = await client.post(
            "/api/telemetry/sleep-intervals/batch", json=payload, headers=headers
        )
        assert first.status_code == 201, first.text
        assert len(first.json()) == 1

        payload["resting_heart_rate"] = 55
        second = await client.post(
            "/api/telemetry/sleep-intervals/batch", json=payload, headers=headers
        )
        assert second.status_code == 201, second.text
        assert second.json() == []

        summary = (
            await client.get(f"/api/telemetry/sleep-summary?date={DAY_STR}", headers=headers)
        ).json()
        assert summary["total_sleep_hours"] == 4.0
        assert summary["resting_heart_rate"] == 55

    async def test_empty_sleep_summary_is_well_formed(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.get(
            "/api/telemetry/sleep-summary?date=2026-09-01", headers=headers
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["total_sleep_hours"] == 0.0
        assert data["total_in_bed_hours"] == 0.0
        assert 10 <= data["sleep_score"] <= 100
        assert data["bedtime"] is None
        assert data["stage_breakdown"] == {}


@pytest.mark.asyncio
class TestActivityRetries:
    async def test_workout_duration_is_derived_from_timestamps(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.post(
            "/api/telemetry/workouts",
            json={
                "activity_type": "Running",
                "start_time": _at(7, 0).isoformat(),
                "end_time": _at(7, 30).isoformat(),
                # Client claims two hours for a thirty-minute window.
                "duration_minutes": 120,
                "calories_burned": 300,
                "steps": 3000,
                "intensity": "MODERATE",
            },
            headers=headers,
        )
        assert res.status_code == 201, res.text
        assert res.json()["duration_minutes"] == 30

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["active_minutes"] == 30
        assert entry["steps"] == 3000

    async def test_repeated_app_usage_session_is_deduplicated(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        payload = {
            "app_name": "Instagram",
            "app_category": "Social Media",
            "duration_minutes": 30,
            "start_time": _at(23, 30).isoformat(),
            "is_late_night": True,
        }
        first = await client.post("/api/telemetry/app-usage", json=payload, headers=headers)
        assert first.status_code == 201, first.text
        second = await client.post("/api/telemetry/app-usage", json=payload, headers=headers)
        assert second.status_code == 201, second.text
        assert second.json()["id"] == first.json()["id"]

        summary = (
            await client.get(
                f"/api/telemetry/app-usage/summary?start_date={DAY_STR}&end_date={DAY_STR}",
                headers=headers,
            )
        ).json()
        assert summary["total_minutes"] == 30
        assert summary["late_night_minutes"] == 30

    async def test_batch_app_usage_deduplicates_within_payload(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        session = {
            "app_name": "YouTube",
            "app_category": "Entertainment",
            "duration_minutes": 45,
            "start_time": _at(18, 0).isoformat(),
            "is_late_night": False,
        }
        res = await client.post(
            "/api/telemetry/app-usage/batch",
            json={"sessions": [session, dict(session)]},
            headers=headers,
        )
        assert res.status_code == 201, res.text
        assert len(res.json()) == 1

        summary = (
            await client.get(
                f"/api/telemetry/app-usage/summary?start_date={DAY_STR}&end_date={DAY_STR}",
                headers=headers,
            )
        ).json()
        assert summary["total_minutes"] == 45


@pytest.mark.asyncio
class TestDailyRollupConsistency:
    async def test_health_ingest_with_intervals_rolls_up_consistently(
        self, client: AsyncClient, auth_headers: dict
    ):
        headers = auth_headers
        res = await client.post(
            "/api/ingestion/health",
            json={
                "date": DAY_STR,
                "source": "GOOGLE_HEALTH_CONNECT",
                "sleep_hours": 6.0,  # overridden by the interval data below
                "sleep_quality": 5,
                "sleep_bedtime": "21:00",
                "steps": 5000,
                "sleep_intervals": [
                    {
                        "stage": "CORE",
                        "start_time": _at(23, 0).isoformat(),
                        "end_time": (_at(2, 0) + timedelta(days=1)).isoformat(),
                    },
                    {
                        "stage": "REM",
                        "start_time": (_at(2, 0) + timedelta(days=1)).isoformat(),
                        "end_time": (_at(4, 0) + timedelta(days=1)).isoformat(),
                    },
                ],
                "auto_merge_daily_entry": True,
            },
            headers=headers,
        )
        assert res.status_code == 200, res.text

        entry = (await client.get(f"/api/entries/{DAY_STR}", headers=headers)).json()
        assert entry["sleep_hours"] == 5.0
        assert entry["sleep_bedtime"] == "23:00"
        assert entry["steps"] == 5000

        summary = (
            await client.get(f"/api/telemetry/sleep-summary?date={DAY_STR}", headers=headers)
        ).json()
        assert summary["total_sleep_hours"] == entry["sleep_hours"]
