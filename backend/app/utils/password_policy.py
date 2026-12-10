"""
Password policy validation and zxcvbn-style strength estimation.
"""

from __future__ import annotations

import math
import re

MIN_PASSWORD_LENGTH = 10
MAX_PASSWORD_LENGTH = 72

_COMMON_PASSWORDS = frozenset(
    {
        "1234567890",
        "12345678901",
        "password123",
        "password1234",
        "qwerty12345",
        "letmein1234",
        "welcome1234",
        "admin123456",
        "iloveyou123",
        "lifelens123",
    }
)

_STRENGTH_LABELS = ("Very Weak", "Weak", "Fair", "Strong", "Very Strong")


def validate_password_policy(password: str) -> str:
    """
    Enforce the application password policy:
    - 10 to 128 characters
    - At least one digit or symbol
    Returns the validated password or raises ValueError.
    """
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > MAX_PASSWORD_LENGTH or len(password.encode("utf-8")) > 72:
        raise ValueError(f"Password must be at most {MAX_PASSWORD_LENGTH} bytes.")
    if not any(ch.isdigit() or not ch.isalnum() for ch in password):
        raise ValueError("Password must include at least one digit or symbol.")
    return password


def estimate_password_strength(password: str) -> dict:
    """
    Estimate password strength (zxcvbn-style 0-4 score) using character-class diversity,
    length, entropy, and pattern/dictionary penalties.
    """
    if not password:
        return {
            "score": 0,
            "label": _STRENGTH_LABELS[0],
            "entropy_bits": 0.0,
            "feedback": ["Enter a password of at least 10 characters."],
        }

    has_lower = any(c.islower() for c in password)
    has_upper = any(c.isupper() for c in password)
    has_digit = any(c.isdigit() for c in password)
    has_symbol = any(not c.isalnum() for c in password)

    charset_size = (
        (26 if has_lower else 0)
        + (26 if has_upper else 0)
        + (10 if has_digit else 0)
        + (32 if has_symbol else 0)
    )
    charset_size = max(charset_size, 1)
    unique_chars = len(set(password))
    effective_len = len(password) * (0.5 + 0.5 * (unique_chars / max(len(password), 1)))
    entropy_bits = round(effective_len * math.log2(charset_size), 1)

    feedback: list[str] = []
    penalty = 0.0

    lowered = password.lower()
    if lowered in _COMMON_PASSWORDS or any(common in lowered for common in ("password", "qwerty", "123456")):
        penalty += 25.0
        feedback.append("Avoid common words or predictable sequences.")
    if re.search(r"(.)\1{2,}", password):
        penalty += 12.0
        feedback.append("Avoid repeated characters.")
    if len(password) < MIN_PASSWORD_LENGTH:
        feedback.append(f"Use at least {MIN_PASSWORD_LENGTH} characters.")
    if not (has_digit or has_symbol):
        feedback.append("Add at least one number or symbol.")
    if not (has_lower and has_upper):
        feedback.append("Mix uppercase and lowercase letters for extra strength.")

    adjusted = max(0.0, entropy_bits - penalty)
    if len(password) < MIN_PASSWORD_LENGTH or adjusted < 28:
        score = 0
    elif adjusted < 42:
        score = 1
    elif adjusted < 58:
        score = 2
    elif adjusted < 75:
        score = 3
    else:
        score = 4

    return {
        "score": score,
        "label": _STRENGTH_LABELS[score],
        "entropy_bits": entropy_bits,
        "feedback": feedback,
    }
