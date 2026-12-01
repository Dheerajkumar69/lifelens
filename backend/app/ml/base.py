"""
Shared constants and portable model storage / versioning for all ML modules in LifeLens AI.

Import MODELS_DIR and storage helpers from here — do NOT redefine them per-module.
Absolute path ensures the Celery worker (which may run from a different CWD)
always resolves to the correct /app/models directory.
"""
from __future__ import annotations

import json
import logging
import os
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.config import get_settings

logger = logging.getLogger("lifelens.ml.storage")

# Resolves to:  <repo>/backend/models/
# Works whether running as:
#   - uvicorn (CWD = /app inside Docker)
#   - celery worker (CWD = /app inside Docker)
#   - pytest (CWD = /app/backend or wherever)
MODELS_DIR: Path = Path(__file__).resolve().parents[2] / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)


def generate_model_version(trained_at: datetime | None = None) -> str:
    """Generate a sortable, unique model version identifier."""
    ts = (trained_at or datetime.now(timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
    return f"v{ts}-{uuid.uuid4().hex[:8]}"


def _metadata_path(local_path: Path) -> Path:
    return local_path.parent / f"{local_path.name}.meta.json"


def get_model_metadata(local_path: Path) -> dict[str, Any] | None:
    """Read local sidecar metadata for a saved model file, if present."""
    meta_path = _metadata_path(local_path)
    if not meta_path.exists():
        return None
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Failed to read model metadata %s: %s", meta_path, exc)
        return None


def _is_s3_enabled() -> bool:
    settings = get_settings()
    return (
        getattr(settings, "ML_STORAGE_BACKEND", "local").strip().lower() == "s3"
        and bool(getattr(settings, "ML_S3_BUCKET", None))
    )


def _get_s3_client():
    import boto3  # Lazy import so local-only environments don't fail on import

    settings = get_settings()
    kwargs: dict[str, Any] = {
        "region_name": getattr(settings, "ML_S3_REGION", "us-east-1"),
    }
    endpoint_url = getattr(settings, "ML_S3_ENDPOINT_URL", None)
    if endpoint_url:
        kwargs["endpoint_url"] = endpoint_url
    access_key = getattr(settings, "ML_S3_ACCESS_KEY_ID", None)
    secret_key = getattr(settings, "ML_S3_SECRET_ACCESS_KEY", None)
    if access_key and secret_key:
        kwargs["aws_access_key_id"] = access_key
        kwargs["aws_secret_access_key"] = secret_key
    return boto3.client("s3", **kwargs)


def _safe_user_segment(user_id: str) -> str:
    """Validate user_id is a safe single path segment (no slashes or traversal)."""
    cleaned = str(user_id).strip()
    if not cleaned or "/" in cleaned or "\\" in cleaned or ".." in cleaned:
        raise ValueError(f"Unsafe user_id path segment: {user_id!r}")
    return cleaned


def _safe_model_dest(filename: str) -> Path:
    """Resolve a model filename strictly inside MODELS_DIR."""
    if not filename or "/" in filename or "\\" in filename or filename in (".", ".."):
        raise ValueError(f"Unsafe model filename: {filename!r}")
    dest = (MODELS_DIR / filename).resolve()
    base = MODELS_DIR.resolve()
    if not dest.is_relative_to(base) or dest == base:
        raise ValueError(f"Model path escapes MODELS_DIR: {filename!r}")
    return dest


def _file_sha256(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_write_bytes(target_path: Path, data: bytes) -> None:
    """Atomically write bytes via a sibling temp file and os.replace."""
    import os
    import tempfile
    target_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(target_path.parent), prefix=f".{target_path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def verify_model_artifact_integrity(local_path: Path) -> bool:
    """Verify artifact SHA-256 against its .meta.json sidecar if sha256 is recorded."""
    meta_path = _metadata_path(local_path)
    if not meta_path.exists():
        return True
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        expected_hash = meta.get("sha256")
        if not expected_hash:
            return True
        return _file_sha256(local_path) == expected_hash
    except Exception as exc:
        logger.warning("Model integrity check failed for %s: %s", local_path.name, exc)
        return False


def safe_joblib_dump(obj: Any, target_path: Path) -> None:
    """Atomically serialize a model artifact via temp file + os.replace."""
    import os
    import tempfile
    import joblib
    target_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(target_path.parent), prefix=f".{target_path.name}.", suffix=".tmp")
    os.close(fd)
    try:
        joblib.dump(obj, tmp_name)
        os.replace(tmp_name, target_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def safe_joblib_load(local_path: Path) -> Any:
    """Verify artifact integrity before deserializing with joblib.load."""
    if not verify_model_artifact_integrity(local_path):
        raise ValueError(f"Model artifact integrity verification failed: {local_path.name}")
    import joblib
    return joblib.load(local_path)


def _s3_key(user_id: str, filename: str, version: str | None = None) -> str:
    safe_uid = _safe_user_segment(user_id)
    prefix = getattr(get_settings(), "ML_S3_PREFIX", "lifelens-models").strip("/")
    if version:
        return f"{prefix}/{safe_uid}/versions/{version}/{filename}"
    return f"{prefix}/{safe_uid}/{filename}"


def save_model_artifact(
    local_path: Path,
    model_type: str,
    user_id: str,
    model_version: str | None = None,
    trained_at: datetime | None = None,
) -> dict[str, Any]:
    """
    Write versioned sidecar metadata alongside `local_path` and upload both
    the artifact and its metadata to S3-compatible object storage if enabled.
    """
    ts = trained_at or datetime.now(timezone.utc)
    version = model_version or generate_model_version(ts)
    sha256 = _file_sha256(local_path) if local_path.exists() else None
    meta = {
        "model_version": version,
        "trained_at": ts.isoformat(),
        "model_type": model_type,
        "user_id": str(user_id),
        "filename": local_path.name,
        "sha256": sha256,
    }

    meta_path = _metadata_path(local_path)
    atomic_write_bytes(meta_path, json.dumps(meta, indent=2).encode("utf-8"))

    if _is_s3_enabled():
        bucket = get_settings().ML_S3_BUCKET
        try:
            client = _get_s3_client()
            for file_path in (local_path, meta_path):
                latest_key = _s3_key(str(user_id), file_path.name)
                versioned_key = _s3_key(str(user_id), file_path.name, version=version)
                client.upload_file(str(file_path), bucket, latest_key)
                client.upload_file(str(file_path), bucket, versioned_key)
        except Exception as exc:
            logger.warning(
                "Failed to upload model artifact %s to S3 bucket %s: %s",
                local_path.name,
                bucket,
                exc,
            )

    return meta


def _download_s3_file(client: Any, bucket: str, key: str, dest: Path) -> bool:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(dest.parent), prefix=f".{dest.name}.")
    os.close(fd)
    try:
        client.download_file(bucket, key, tmp_name)
        os.replace(tmp_name, dest)
        return True
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def ensure_local_model(local_path: Path, user_id: str | None = None) -> bool:
    """
    Ensure `local_path` exists on disk. If missing and S3 storage is enabled,
    attempt to download the latest artifact (and its sidecar metadata) from S3.
    """
    if local_path.exists():
        return True
    if not _is_s3_enabled() or not user_id:
        return False

    bucket = get_settings().ML_S3_BUCKET
    key = _s3_key(str(user_id), local_path.name)
    try:
        client = _get_s3_client()
        _download_s3_file(client, bucket, key, local_path)
        meta_path = _metadata_path(local_path)
        meta_key = _s3_key(str(user_id), meta_path.name)
        try:
            _download_s3_file(client, bucket, meta_key, meta_path)
        except Exception:
            pass
        logger.info("Downloaded missing model %s from S3", local_path.name)
        return True
    except Exception as exc:
        logger.debug("Model %s not available in S3 (%s): %s", key, bucket, exc)
        return False


def sync_models_from_storage() -> dict[str, Any]:
    """
    Startup task: download any latest model artifacts from S3-compatible
    object storage that are missing from local MODELS_DIR.
    """
    if not _is_s3_enabled():
        return {"backend": "local", "downloaded": 0, "skipped": 0, "errors": 0}

    settings = get_settings()
    bucket = settings.ML_S3_BUCKET
    prefix = f"{settings.ML_S3_PREFIX.strip('/')}/"
    downloaded = 0
    skipped = 0
    errors = 0

    try:
        client = _get_s3_client()
        paginator = client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
            for obj in page.get("Contents", []):
                key = obj.get("Key", "")
                if not key or "/versions/" in key or key.endswith("/"):
                    continue
                filename = key.rsplit("/", 1)[-1]
                try:
                    dest = _safe_model_dest(filename)
                except ValueError as exc:
                    errors += 1
                    logger.warning("Skipping unsafe S3 model key %s: %s", key, exc)
                    continue
                if dest.exists():
                    skipped += 1
                    continue
                try:
                    _download_s3_file(client, bucket, key, dest)
                    downloaded += 1
                except Exception as exc:
                    errors += 1
                    logger.warning("Failed to download %s from S3: %s", key, exc)
    except Exception as exc:
        errors += 1
        logger.warning("Model sync from S3 bucket %s failed: %s", bucket, exc)

    return {
        "backend": "s3",
        "downloaded": downloaded,
        "skipped": skipped,
        "errors": errors,
    }
