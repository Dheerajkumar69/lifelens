"""
Structured JSON logging and per-request correlation ID tracking.
"""

from contextvars import ContextVar
from datetime import datetime, timezone
import json
import logging
import re
import sys

request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)

_API_KEY_PATTERN = re.compile(r"key=[A-Za-z0-9_-]{12,}")
_AUTH_HEADER_PATTERN = re.compile(r"(Bearer\s+)[A-Za-z0-9._-]+", re.IGNORECASE)


def sanitize_log_secrets(text: str) -> str:
    """Redact API keys, bearer tokens, and query-string secrets from log text."""
    cleaned = _API_KEY_PATTERN.sub("key=[REDACTED]", text)
    return _AUTH_HEADER_PATTERN.sub(r"\1[REDACTED]", cleaned)


class SensitiveDataFilter(logging.Filter):
    """Redacts API keys (e.g. key=...) and Bearer tokens from log records before emission."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = sanitize_log_secrets(record.msg)
        if record.args:
            if isinstance(record.args, dict):
                record.args = {
                    k: sanitize_log_secrets(str(v)) if isinstance(v, str) or "URL" in type(v).__name__ else v
                    for k, v in record.args.items()
                }
            elif isinstance(record.args, tuple):
                record.args = tuple(
                    sanitize_log_secrets(str(a)) if isinstance(a, str) or "URL" in type(a).__name__ else a
                    for a in record.args
                )
        if record.exc_text:
            record.exc_text = sanitize_log_secrets(record.exc_text)
        return True

_STANDARD_LOG_ATTRS = frozenset(
    {
        "args",
        "asctime",
        "created",
        "exc_info",
        "exc_text",
        "filename",
        "funcName",
        "levelname",
        "levelno",
        "lineno",
        "module",
        "msecs",
        "message",
        "msg",
        "name",
        "pathname",
        "process",
        "processName",
        "relativeCreated",
        "stack_info",
        "thread",
        "threadName",
        "taskName",
        "request_id",
    }
)


class RequestIdFilter(logging.Filter):
    """Injects the active request_id from ContextVar into every log record."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id") or record.request_id is None:
            record.request_id = request_id_ctx.get()
        return True


class StructuredJsonFormatter(logging.Formatter):
    """Formats log records as single-line JSON with timestamp, level, logger, message, and request_id."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": sanitize_log_secrets(record.getMessage()),
            "request_id": getattr(record, "request_id", None),
        }

        for key, value in record.__dict__.items():
            if key not in _STANDARD_LOG_ATTRS and not key.startswith("_"):
                payload[key] = sanitize_log_secrets(value) if isinstance(value, str) else value

        if record.exc_info:
            payload["exc_info"] = sanitize_log_secrets(self.formatException(record.exc_info))
        if record.stack_info:
            payload["stack_info"] = sanitize_log_secrets(self.formatStack(record.stack_info))

        return json.dumps(payload, default=str)


def _build_json_formatter() -> logging.Formatter:
    try:
        from pythonjsonlogger.jsonlogger import JsonFormatter  # type: ignore

        class SanitizingJsonFormatter(JsonFormatter):
            def format(self, record: logging.LogRecord) -> str:
                return sanitize_log_secrets(super().format(record))

        return SanitizingJsonFormatter(
            "%(timestamp)s %(level)s %(name)s %(message)s %(request_id)s",
            rename_fields={"levelname": "level", "name": "logger"},
            timestamp=True,
        )
    except Exception:
        return StructuredJsonFormatter()


def configure_logging(log_level: str = "INFO") -> None:
    """Configure root logging with structured JSON output and RequestIdFilter."""
    normalized = (log_level or "INFO").strip().upper()
    level = getattr(logging, normalized, logging.INFO)

    root_logger = logging.getLogger()
    root_logger.setLevel(level)

    handler = logging.StreamHandler(sys.stdout)
    handler.setLevel(level)
    handler.setFormatter(_build_json_formatter())
    handler.addFilter(RequestIdFilter())
    handler.addFilter(SensitiveDataFilter())

    root_logger.handlers.clear()
    root_logger.addHandler(handler)
