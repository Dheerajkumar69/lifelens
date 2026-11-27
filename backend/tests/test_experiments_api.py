"""
Integration tests for the Behavioral Experiments API (/api/experiments)
and experiment_service DB workflows.
"""

from datetime import date, timedelta
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
class TestExperimentsAPI:
    async def _seed_baseline_entries(self, client: AsyncClient, auth_headers: dict, days: int = 10):
        today = date.today()
        for i in range(days, 0, -1):
            d = today - timedelta(days=i)
            resp = await client.post(
                "/api/entries/",
                headers=auth_headers,
                json={
                    "date": str(d),
                    "sleep_hours": 6.5 + (i % 2) * 0.4,
                    "sleep_quality": 3,
                    "screen_time_hours": 5.0,
                    "steps": 6000,
                    "deep_work_hours": 3.0,
                    "daily_spend": 400.0,
                    "mood_score": 6,
                    "energy_level": 3,
                },
            )
            assert resp.status_code in (200, 201)

    async def test_experiment_templates_endpoint(self, client: AsyncClient):
        resp = await client.get("/api/experiments/templates")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert len(data) >= 1

    async def test_full_experiment_lifecycle_and_evaluation(
        self, client: AsyncClient, auth_headers: dict
    ):
        await self._seed_baseline_entries(client, auth_headers, days=10)
        today = date.today()

        # 1. Create experiment
        create_resp = await client.post(
            "/api/experiments",
            headers=auth_headers,
            json={
                "title": "Digital Sunset Before Bed",
                "hypothesis": "Stopping screens 1h before bed increases sleep duration",
                "target_metric": "sleep_hours",
                "desired_direction": "INCREASE",
                "intervention_rule": "No screens after 22:00",
                "duration_days": 7,
                "start_date": str(today - timedelta(days=4)),
            },
        )
        assert create_resp.status_code == 201
        exp = create_resp.json()
        exp_id = exp["id"]
        assert exp["status"] == "ACTIVE"
        assert exp["baseline_sample_size"] >= 1

        # 2. List & Active progress
        list_resp = await client.get("/api/experiments", headers=auth_headers)
        assert list_resp.status_code == 200
        assert any(item["id"] == exp_id for item in list_resp.json())

        active_resp = await client.get("/api/experiments/active", headers=auth_headers)
        assert active_resp.status_code == 200
        assert any(item["experiment"]["id"] == exp_id for item in active_resp.json())

        # 3. Get & Update
        get_resp = await client.get(f"/api/experiments/{exp_id}", headers=auth_headers)
        assert get_resp.status_code == 200

        upd_resp = await client.put(
            f"/api/experiments/{exp_id}",
            headers=auth_headers,
            json={"title": "Digital Sunset v2"},
        )
        assert upd_resp.status_code == 200
        assert upd_resp.json()["title"] == "Digital Sunset v2"

        # 4. Record checkins across treatment days
        for offset in range(3):
            ck_date = today - timedelta(days=offset)
            ck_resp = await client.post(
                f"/api/experiments/{exp_id}/checkin",
                headers=auth_headers,
                json={
                    "date": str(ck_date),
                    "adhered": True,
                    "metric_value": 8.0 + offset * 0.2,
                    "notes": "Followed sunset rule",
                },
            )
            assert ck_resp.status_code == 201

        cks_resp = await client.get(f"/api/experiments/{exp_id}/checkins", headers=auth_headers)
        assert cks_resp.status_code == 200
        assert len(cks_resp.json()) == 3

        # 5. Evaluate experiment
        eval_resp = await client.post(f"/api/experiments/{exp_id}/evaluate", headers=auth_headers)
        assert eval_resp.status_code == 200
        eval_data = eval_resp.json()
        assert eval_data["experiment_id"] == exp_id
        assert "outcome_verdict" in eval_data

        # 6. Complete experiment & adopt as habit
        comp_resp = await client.post(
            f"/api/experiments/{exp_id}/complete",
            headers=auth_headers,
            json={
                "user_rating": 5,
                "user_reflection": "Slept much better!",
                "adopt_as_habit": True,
                "habit_domain": "Sleep",
            },
        )
        assert comp_resp.status_code == 200
        comp_data = comp_resp.json()
        assert comp_data["status"] == "COMPLETED"
        assert comp_data["adopted_as_habit"] is True

    async def test_abandon_and_delete_and_not_found(
        self, client: AsyncClient, auth_headers: dict
    ):
        create_resp = await client.post(
            "/api/experiments",
            headers=auth_headers,
            json={
                "title": "Cold Shower Challenge",
                "hypothesis": "Improves morning energy",
                "target_metric": "energy_level",
                "desired_direction": "INCREASE",
                "intervention_rule": "2 min cold shower",
                "duration_days": 5,
            },
        )
        assert create_resp.status_code == 201
        exp_id = create_resp.json()["id"]

        ab_resp = await client.post(
            f"/api/experiments/{exp_id}/abandon?reason=Too+cold",
            headers=auth_headers,
        )
        assert ab_resp.status_code == 200
        assert ab_resp.json()["status"] == "ABANDONED"

        del_resp = await client.delete(f"/api/experiments/{exp_id}", headers=auth_headers)
        assert del_resp.status_code == 204

        missing = await client.get(f"/api/experiments/{exp_id}", headers=auth_headers)
        assert missing.status_code == 404
