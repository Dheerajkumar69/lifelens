"""
Transactional email delivery service for LifeLens AI.
Supports Resend, SendGrid, Postmark, and a local console provider for dev/test.
"""

import asyncio
import logging
from email.utils import parseaddr
from urllib.parse import quote

import httpx

from app.config import get_settings
from app.services.email_templates import (
    render_account_lockout_email,
    render_password_reset_email,
    render_verification_email,
)

logger = logging.getLogger("lifelens.email")


class EmailDeliveryError(Exception):
    """Raised when an email provider fails to deliver a message."""


def _build_provider_request(
    provider: str,
    api_key: str,
    from_email: str,
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
) -> tuple[str, dict[str, str], dict]:
    """Build (url, headers, json_payload) for the configured email provider."""
    normalized = provider.lower().strip()
    if normalized == "resend":
        return (
            "https://api.resend.com/emails",
            {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            {
                "from": from_email,
                "to": [to_email],
                "subject": subject,
                "html": html_body,
                "text": text_body,
            },
        )
    if normalized == "sendgrid":
        sender_name, sender_addr = parseaddr(from_email)
        from_obj = {"email": sender_addr or from_email}
        if sender_name:
            from_obj["name"] = sender_name
        return (
            "https://api.sendgrid.com/v3/mail/send",
            {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            {
                "personalizations": [{"to": [{"email": to_email}]}],
                "from": from_obj,
                "subject": subject,
                "content": [
                    {"type": "text/plain", "value": text_body},
                    {"type": "text/html", "value": html_body},
                ],
            },
        )
    if normalized == "postmark":
        return (
            "https://api.postmarkapp.com/email",
            {
                "X-Postmark-Server-Token": api_key,
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            {
                "From": from_email,
                "To": to_email,
                "Subject": subject,
                "HtmlBody": html_body,
                "TextBody": text_body,
                "MessageStream": "outbound",
            },
        )
    raise EmailDeliveryError(f"Unsupported email provider: {provider}")


async def send_email(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> None:
    """
    Send a transactional email using the configured EMAIL_PROVIDER.
    Retries transient 5xx/network errors up to 2 times.
    """
    settings = get_settings()
    provider = (settings.EMAIL_PROVIDER or "console").lower().strip()

    if provider == "console":
        logger.info("Email [console] to=%s subject=%r", to_email, subject)
        return

    api_key = settings.EMAIL_API_KEY
    if not api_key:
        raise EmailDeliveryError(
            f"EMAIL_API_KEY is required when EMAIL_PROVIDER={provider!r}."
        )

    url, headers, payload = _build_provider_request(
        provider=provider,
        api_key=api_key,
        from_email=settings.EMAIL_FROM,
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )

    last_error: Exception | None = None
    async with httpx.AsyncClient(timeout=10.0, transport=transport) as client:
        for attempt in range(3):
            try:
                resp = await client.post(url, headers=headers, json=payload)
                if 200 <= resp.status_code < 300:
                    return
                if resp.status_code >= 500 and attempt < 2:
                    await asyncio.sleep(0.2 * (attempt + 1))
                    continue
                raise EmailDeliveryError(
                    f"{provider} returned HTTP {resp.status_code}: {resp.text[:200]}"
                )
            except httpx.HTTPError as exc:
                last_error = exc
                if attempt < 2:
                    await asyncio.sleep(0.2 * (attempt + 1))
                    continue
                raise EmailDeliveryError(
                    f"{provider} request failed: {exc}"
                ) from exc

    if last_error:
        raise EmailDeliveryError(f"{provider} delivery failed: {last_error}")


async def send_password_reset_email(
    to_email: str,
    token: str,
    recipient_name: str | None = None,
) -> None:
    """Send a branded password reset email containing the reset link."""
    settings = get_settings()
    base_url = settings.APP_PUBLIC_URL.rstrip("/")
    reset_url = f"{base_url}/reset-password?token={quote(token, safe='')}"
    subject, html_body, text_body = render_password_reset_email(
        reset_url=reset_url,
        recipient_name=recipient_name,
    )
    await send_email(to_email, subject, html_body, text_body)


async def send_verification_email(
    to_email: str,
    token: str,
    recipient_name: str | None = None,
) -> None:
    """Send a branded signup email verification link."""
    settings = get_settings()
    base_url = settings.APP_PUBLIC_URL.rstrip("/")
    verify_url = f"{base_url}/verify-email?token={quote(token, safe='')}"
    subject, html_body, text_body = render_verification_email(
        verify_url=verify_url,
        recipient_name=recipient_name,
    )
    await send_email(to_email, subject, html_body, text_body)


async def send_account_lockout_email(
    to_email: str,
    recipient_name: str | None = None,
    lockout_minutes: int = 15,
) -> None:
    """Send a security alert email when an account is temporarily locked due to failed logins."""
    settings = get_settings()
    base_url = settings.APP_PUBLIC_URL.rstrip("/")
    reset_url = f"{base_url}/forgot-password"
    subject, html_body, text_body = render_account_lockout_email(
        reset_url=reset_url,
        recipient_name=recipient_name,
        lockout_minutes=lockout_minutes,
    )
    await send_email(to_email, subject, html_body, text_body)
