"""
Branded, responsive HTML and plain-text email templates for LifeLens AI.
Uses table-based layout and inline CSS for broad email-client compatibility.
"""

import html


def _render_base_layout(
    *,
    preheader: str,
    heading: str,
    greeting: str,
    intro: str,
    cta_label: str,
    cta_url: str,
    expiry_note: str,
    security_note: str,
) -> str:
    safe_preheader = html.escape(preheader)
    safe_heading = html.escape(heading)
    safe_greeting = html.escape(greeting)
    safe_intro = html.escape(intro)
    safe_cta_label = html.escape(cta_label)
    safe_cta_url = html.escape(cta_url, quote=True)
    safe_expiry = html.escape(expiry_note)
    safe_security = html.escape(security_note)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_heading}</title>
</head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e2e8f0;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">{safe_preheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0f172a;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#1e293b;border-radius:16px;border:1px solid #334155;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px;background:linear-gradient(135deg,#312e81 0%,#1e1b4b 100%);border-bottom:1px solid #334155;">
              <span style="display:inline-block;font-size:20px;font-weight:700;letter-spacing:-0.02em;color:#ffffff;">
                LifeLens <span style="color:#818cf8;">AI</span>
              </span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;font-weight:700;color:#f8fafc;">
                {safe_heading}
              </h1>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">
                {safe_greeting}
              </p>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#cbd5e1;">
                {safe_intro}
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td align="center" style="border-radius:10px;background-color:#6366f1;">
                    <a href="{safe_cta_url}" target="_blank" rel="noopener noreferrer"
                       style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
                      {safe_cta_label}
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 12px 0;font-size:13px;line-height:1.5;color:#94a3b8;">
                {safe_expiry}
              </p>
              <p style="margin:0 0 20px 0;font-size:13px;line-height:1.5;color:#94a3b8;">
                {safe_security}
              </p>
              <div style="padding:14px 16px;background-color:#0f172a;border-radius:8px;border:1px solid #334155;">
                <p style="margin:0 0 6px 0;font-size:12px;color:#94a3b8;">
                  If the button above doesn't work, copy and paste this link into your browser:
                </p>
                <p style="margin:0;font-size:12px;line-height:1.4;word-break:break-all;color:#818cf8;">
                  {safe_cta_url}
                </p>
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background-color:#0f172a;border-top:1px solid #334155;text-align:center;">
              <p style="margin:0;font-size:12px;color:#64748b;">
                LifeLens AI &bull; Personal Behavioral Intelligence
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def render_password_reset_email(
    reset_url: str,
    recipient_name: str | None = None,
    ttl_minutes: int = 15,
) -> tuple[str, str, str]:
    """Return (subject, html_body, text_body) for a password reset email."""
    greeting = f"Hi {recipient_name}," if recipient_name else "Hi there,"
    subject = "Reset your LifeLens AI password"
    intro = (
        "We received a request to reset the password for your LifeLens AI account. "
        "Click the button below to choose a new password."
    )
    expiry_note = f"This link expires in {ttl_minutes} minutes and can only be used once."
    security_note = (
        "If you did not request a password reset, you can safely ignore this email. "
        "Your password will remain unchanged."
    )

    html_body = _render_base_layout(
        preheader=f"Reset your LifeLens AI password (link expires in {ttl_minutes} minutes).",
        heading="Reset your password",
        greeting=greeting,
        intro=intro,
        cta_label="Reset Password",
        cta_url=reset_url,
        expiry_note=expiry_note,
        security_note=security_note,
    )
    text_body = (
        f"{greeting}\n\n"
        f"{intro}\n\n"
        f"Reset link: {reset_url}\n\n"
        f"{expiry_note}\n"
        f"{security_note}\n"
    )
    return subject, html_body, text_body


def render_verification_email(
    verify_url: str,
    recipient_name: str | None = None,
    ttl_hours: int = 24,
) -> tuple[str, str, str]:
    """Return (subject, html_body, text_body) for an account email verification."""
    greeting = f"Hi {recipient_name}," if recipient_name else "Welcome to LifeLens AI,"
    subject = "Verify your LifeLens AI email address"
    intro = (
        "Thanks for signing up for LifeLens AI! Please confirm your email address "
        "by clicking the button below."
    )
    expiry_note = f"This verification link expires in {ttl_hours} hours."
    security_note = "If you did not create a LifeLens AI account, you can ignore this email."

    html_body = _render_base_layout(
        preheader="Verify your email address to complete your LifeLens AI setup.",
        heading="Verify your email address",
        greeting=greeting,
        intro=intro,
        cta_label="Verify Email",
        cta_url=verify_url,
        expiry_note=expiry_note,
        security_note=security_note,
    )
    text_body = (
        f"{greeting}\n\n"
        f"{intro}\n\n"
        f"Verification link: {verify_url}\n\n"
        f"{expiry_note}\n"
        f"{security_note}\n"
    )
    return subject, html_body, text_body


def render_account_lockout_email(
    reset_url: str,
    recipient_name: str | None = None,
    lockout_minutes: int = 15,
) -> tuple[str, str, str]:
    """Return (subject, html_body, text_body) for a security lockout alert email."""
    greeting = f"Hi {recipient_name}," if recipient_name else "Hi there,"
    subject = "Security Alert: Your LifeLens AI account was temporarily locked"
    intro = (
        f"We detected multiple failed login attempts on your LifeLens AI account. "
        f"For your protection, sign-in has been temporarily locked for {lockout_minutes} minutes."
    )
    expiry_note = (
        f"Your account will automatically unlock after {lockout_minutes} minutes, "
        "or you can reset your password right away using the button below."
    )
    security_note = (
        "If this wasn't you, we strongly recommend resetting your password immediately "
        "and reviewing your account security."
    )

    html_body = _render_base_layout(
        preheader=f"Security alert: LifeLens AI sign-in locked for {lockout_minutes} minutes.",
        heading="Account temporarily locked",
        greeting=greeting,
        intro=intro,
        cta_label="Reset Password",
        cta_url=reset_url,
        expiry_note=expiry_note,
        security_note=security_note,
    )
    text_body = (
        f"{greeting}\n\n"
        f"{intro}\n\n"
        f"Reset password link: {reset_url}\n\n"
        f"{expiry_note}\n"
        f"{security_note}\n"
    )
    return subject, html_body, text_body
