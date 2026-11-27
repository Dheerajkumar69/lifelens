"""
Integration tests for Briefings API (/api/analytics/briefing/*) and
Conversational Assistant API (/api/assistant/*).
"""

from datetime import date, timedelta
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
class TestBriefingsAndAssistantAPI:
    async def test_briefings_morning_weekly_and_export(
        self, client: AsyncClient, auth_headers: dict
    ):
        today = date.today()
        for i in range(5):
            r = await client.post(
                "/api/entries/",
                headers=auth_headers,
                json={
                    "date": str(today - timedelta(days=i)),
                    "sleep_hours": 7.5,
                    "sleep_quality": 4,
                    "screen_time_hours": 3.5,
                    "steps": 9000,
                    "deep_work_hours": 4.5,
                    "daily_spend": 350.0,
                    "mood_score": 8,
                    "energy_level": 4,
                },
            )
            assert r.status_code in (200, 201)

        morning = await client.get("/api/analytics/briefing/morning", headers=auth_headers)
        assert morning.status_code == 200
        assert "title" in morning.json()
        assert "greeting" in morning.json()

        weekly = await client.get("/api/analytics/briefing/weekly", headers=auth_headers)
        assert weekly.status_code == 200
        assert "title" in weekly.json()

        md_export = await client.get(
            "/api/analytics/briefing/export?briefing_type=DAILY_MORNING&export_format=markdown",
            headers=auth_headers,
        )
        assert md_export.status_code == 200
        assert md_export.text.startswith("#")

        html_export = await client.get(
            "/api/analytics/briefing/export?briefing_type=WEEKLY_REVIEW&export_format=html",
            headers=auth_headers,
        )
        assert html_export.status_code == 200
        assert "<html" in html_export.text.lower()

    async def test_assistant_session_chat_and_delete(
        self, client: AsyncClient, auth_headers: dict
    ):
        # 1. Create session
        s_resp = await client.post(
            "/api/assistant/sessions",
            headers=auth_headers,
            json={"title": "Sleep Check"},
        )
        assert s_resp.status_code in (200, 201)
        session_id = s_resp.json()["id"]

        # 2. List sessions
        list_resp = await client.get("/api/assistant/sessions", headers=auth_headers)
        assert list_resp.status_code == 200
        assert any(s["id"] == session_id for s in list_resp.json())

        # 3. Send chat message
        chat_resp = await client.post(
            "/api/assistant/chat",
            headers=auth_headers,
            json={"session_id": session_id, "message": "How is my sleep looking?"},
        )
        assert chat_resp.status_code == 200
        chat_data = chat_resp.json()
        assert chat_data["sender"] == "ASSISTANT"
        assert len(chat_data["content"]) > 0

        # 4. Fetch session detail with messages
        msgs_resp = await client.get(
            f"/api/assistant/sessions/{session_id}",
            headers=auth_headers,
        )
        assert msgs_resp.status_code == 200
        assert len(msgs_resp.json()["messages"]) >= 2

        # 5. Delete session
        del_resp = await client.delete(
            f"/api/assistant/sessions/{session_id}",
            headers=auth_headers,
        )
        assert del_resp.status_code in (200, 204)
