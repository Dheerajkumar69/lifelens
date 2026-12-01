"""
Isolation Forest Anomaly Detection for LifeLens AI.

Fixes applied:
  - MODELS_DIR is now absolute
  - contamination is dynamic: min(0.05, 3/n_samples) to avoid false positives
    on small datasets (14 days → at most 0.21 contamination)
"""

from app.ml.base import (
    MODELS_DIR,
    _safe_model_dest,
    _safe_user_segment,
    ensure_local_model,
    generate_model_version,
    safe_joblib_dump,
    safe_joblib_load,
    save_model_artifact,
)

import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler


ANOMALY_FEATURES = [
    'sleep_score',
    'distraction_level',
    'activity_index',
    'productivity_score',
    'spend_ratio',
]

ANOMALY_THRESHOLD = 0.65   # normalized score above this → anomaly




def train_anomaly_detector(df: pd.DataFrame, user_id: str) -> dict:
    """
    Train Isolation Forest.
    FIX: contamination = min(0.05, 3/n) so small datasets don't force-flag entries.
    """
    X = df[ANOMALY_FEATURES].dropna()

    if len(X) < 14:
        raise ValueError(f"Need at least 14 data points. Got {len(X)}.")

    # FIX: dynamic contamination avoids false positives on small datasets
    contamination = min(0.05, 3 / len(X))

    scaler   = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    model = IsolationForest(
        n_estimators=100,
        contamination=contamination,
        random_state=42,
        n_jobs=1,
    )
    model.fit(X_scaled)

    safe_uid = _safe_user_segment(user_id)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    model_path = _safe_model_dest(f"isolation_forest_{safe_uid}.joblib")
    scaler_path = _safe_model_dest(f"anomaly_scaler_{safe_uid}.joblib")
    safe_joblib_dump(model, model_path)
    safe_joblib_dump(scaler, scaler_path)

    version = generate_model_version()
    meta = save_model_artifact(model_path, "isolation_forest", user_id, model_version=version)
    save_model_artifact(scaler_path, "anomaly_scaler", user_id, model_version=version)

    return {
        'model_path':    str(model_path),
        'model_version': meta['model_version'],
        'trained_at':    meta['trained_at'],
        'n_samples':     len(X),
        'contamination': round(contamination, 4),
        'n_estimators':  100,
    }


def detect_anomaly(
    df_row: pd.DataFrame,
    user_id: str,
    df_history: pd.DataFrame,
) -> dict:
    """
    Score a single day. Returns anomaly_score (0–1), is_anomaly, feature_deviations.
    """
    safe_uid = _safe_user_segment(user_id)
    model_path = _safe_model_dest(f"isolation_forest_{safe_uid}.joblib")
    scaler_path = _safe_model_dest(f"anomaly_scaler_{safe_uid}.joblib")

    if not ensure_local_model(model_path, user_id=safe_uid) or not ensure_local_model(scaler_path, user_id=safe_uid):
        return {'anomaly_score': 0.0, 'is_anomaly': False, 'feature_deviations': {}}

    model = safe_joblib_load(model_path)
    scaler = safe_joblib_load(scaler_path)

    X        = df_row[ANOMALY_FEATURES]
    X_scaled = scaler.transform(X)

    raw_score     = float(model.decision_function(X_scaled)[0])
    anomaly_score = round(max(0.0, min(1.0, -raw_score + 0.5)), 4)
    is_anomaly    = anomaly_score > ANOMALY_THRESHOLD

    feature_deviations: dict  = {}
    primary_feature: str | None = None

    if is_anomaly and len(df_history) >= 7:
        history_stats = df_history[ANOMALY_FEATURES].agg(['mean', 'std'])
        max_z = 0.0

        for feat in ANOMALY_FEATURES:
            val  = float(df_row[feat].values[0])
            mean = float(history_stats.loc['mean', feat])
            std  = float(history_stats.loc['std', feat]) or 0.001
            z    = abs((val - mean) / std)

            if z > 2.0:
                direction = "above" if val > mean else "below"
                feature_deviations[feat] = {
                    'value':     round(val, 2),
                    'user_avg':  round(mean, 2),
                    'z_score':  round(z, 2),
                    'direction': direction,
                    'magnitude': f"{round(abs(val - mean) / max(mean, 0.01) * 100, 0):.0f}% {direction} average",
                }
                if z > max_z:
                    max_z           = z
                    primary_feature = feat

    return {
        'anomaly_score':           anomaly_score,
        'is_anomaly':              is_anomaly,
        'feature_deviations':      feature_deviations,
        'primary_anomaly_feature': primary_feature,
    }


def model_exists(user_id: str) -> bool:
    return ensure_local_model(MODELS_DIR / f"isolation_forest_{user_id}.joblib", user_id=user_id)
