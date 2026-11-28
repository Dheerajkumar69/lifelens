"""
Celery application setup for LifeLens AI.
Handles async ML pipeline execution, dead-letter routing, Sentry reporting,
and structured JSON task event logging.
"""

import logging
from celery import Celery
from celery.signals import task_failure, task_postrun, task_prerun, task_retry
from kombu import Exchange, Queue

from app.config import get_settings
from app.utils.logging_config import configure_logging

settings = get_settings()
configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger("lifelens.celery")

if settings.SENTRY_DSN:
    try:
        import sentry_sdk
        from sentry_sdk.integrations.celery import CeleryIntegration

        sentry_sdk.init(
            dsn=settings.SENTRY_DSN,
            environment=settings.ENVIRONMENT,
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            integrations=[CeleryIntegration()],
        )
    except ImportError:
        logger.warning("SENTRY_DSN is set but sentry-sdk is not installed.")

default_exchange = Exchange("lifelens", type="direct")
dead_letter_exchange = Exchange("lifelens.dlx", type="direct")

celery_app = Celery(
    "lifelens",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
    include=["app.tasks.ml_tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    result_expires=settings.CELERY_RESULT_EXPIRES,
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    task_soft_time_limit=120,
    task_time_limit=180,
    worker_prefetch_multiplier=1,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_hijack_root_logger=False,
    task_default_queue="default",
    task_default_exchange="lifelens",
    task_default_routing_key="default",
    task_queues=(
        Queue(
            "default",
            default_exchange,
            routing_key="default",
            queue_arguments={
                "x-dead-letter-exchange": "lifelens.dlx",
                "x-dead-letter-routing-key": "dead_letter",
            },
        ),
        Queue(
            "dead_letter",
            dead_letter_exchange,
            routing_key="dead_letter",
        ),
    ),
    # Low-latency broker options so API dispatch never stalls HTTP requests
    broker_transport_options={
        "socket_timeout": 1.0,
        "socket_connect_timeout": 0.5,
        "max_retries": 1,
    },
    task_publish_retry=False,
    broker_connection_retry_on_startup=False,
)

# Periodic beat schedule
celery_app.conf.beat_schedule = {
    "daily-ml-refresh": {
        "task":     "app.tasks.ml_tasks.full_pipeline_for_all_users",
        "schedule": 86400,   # 24 hours
    },
    "morning-briefing-pregen": {
        "task":     "app.tasks.ml_tasks.pregenerate_morning_briefings_all_users",
        "schedule": 86400,   # Daily morning pre-generation
    },
    "weekly-review-pregen": {
        "task":     "app.tasks.ml_tasks.pregenerate_weekly_reviews_all_users",
        "schedule": 604800,  # 7 days (Sunday evening review)
    },
}


@task_prerun.connect
def _log_task_prerun(task_id=None, task=None, **kwargs):
    logger.info(
        "Celery task started",
        extra={"event": "task_prerun", "task_id": task_id, "task_name": getattr(task, "name", None)},
    )


@task_postrun.connect
def _log_task_postrun(task_id=None, task=None, state=None, **kwargs):
    logger.info(
        "Celery task finished",
        extra={
            "event": "task_postrun",
            "task_id": task_id,
            "task_name": getattr(task, "name", None),
            "state": state,
        },
    )


@task_retry.connect
def _log_task_retry(request=None, reason=None, **kwargs):
    logger.warning(
        "Celery task retrying",
        extra={
            "event": "task_retry",
            "task_id": getattr(request, "id", None),
            "task_name": getattr(request, "task", None),
            "reason": str(reason),
        },
    )


@task_failure.connect
def _log_task_failure(task_id=None, exception=None, sender=None, **kwargs):
    logger.error(
        "Celery task failed",
        extra={
            "event": "task_failure",
            "task_id": task_id,
            "task_name": getattr(sender, "name", None),
            "error": str(exception),
        },
        exc_info=exception,
    )
