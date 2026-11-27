import json
import pytest
from datetime import date


@pytest.mark.asyncio
async def test_experiment_templates_include_difficulty_and_commitment(client, auth_headers):
    res = await client.get("/api/experiments/templates", headers=auth_headers)
    assert res.status_code == 200
    templates = res.json()
    assert len(templates) >= 6
    for tpl in templates:
        assert tpl.get("difficulty") in ("Easy", "Moderate", "Challenging")
        assert tpl.get("estimated_time_commitment")
        assert tpl.get("what_it_tracks")


@pytest.mark.asyncio
async def test_duplicate_entry_returns_409_and_put_updates(client, auth_headers):
    today_str = date.today().isoformat()
    payload = {
        "date": today_str,
        "sleep_hours": 7.5,
        "sleep_quality": 4,
        "screen_time_hours": 4.0,
        "social_media_hours": 1.0,
        "steps": 8000,
        "deep_work_hours": 3.5,
        "daily_spend": 25.0,
        "spend_category": "Food & Dining",
        "mood_score": 7,
        "energy_level": 4,
    }
    first = await client.post("/api/entries/", json=payload, headers=auth_headers)
    assert first.status_code == 201

    dup = await client.post("/api/entries/", json=payload, headers=auth_headers)
    assert dup.status_code == 409

    upd = await client.put(
        f"/api/entries/{today_str}",
        json={"sleep_hours": 8.0, "steps": 12000},
        headers=auth_headers,
    )
    assert upd.status_code == 200
    assert upd.json()["sleep_hours"] == 8.0
    assert upd.json()["steps"] == 12000


@pytest.mark.asyncio
async def test_assistant_stream_emits_status_and_tool_events(client, auth_headers):
    res = await client.get(
        "/api/assistant/chat/stream",
        params={"message": "Why am I tired today? Check my sleep."},
        headers=auth_headers,
    )
    assert res.status_code == 200
    body = res.text
    assert "event: start" in body
    assert "event: status" in body
    assert "Analyzing your data" in body
    assert "event: tool" in body
    assert "get_sleep_analysis" in body
    assert "event: token" in body
    assert "event: done" in body
