"""
ARIMA Time-Series Trend Prediction for LifeLens AI.

Forecasts 7-day ahead trends for sleep_score, productivity_score, life_score.
Uses ARIMA(1,1,1) — suitable for daily behavioral series (30+ data points),
with deterministic linear-regression fallback on convergence failure.
Upgrades to LSTM in Phase 3 (90+ days).
"""

import logging
import math
import warnings

import numpy as np
import pandas as pd
from statsmodels.tools.sm_exceptions import ConvergenceWarning, EstimationWarning
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.stattools import adfuller

logger = logging.getLogger("lifelens.ml.trend")

TREND_METRICS = ['sleep_score', 'productivity_score', 'life_score']
MIN_DATA_FOR_ARIMA = 30
FORECAST_DAYS = 7


def check_stationarity(series: pd.Series) -> bool:
    """ADF test: p < 0.05 → stationary."""
    try:
        result = adfuller(series.dropna(), result_object=True)
        return bool(result.pvalue < 0.05)
    except Exception:
        return False


def _fit_linear_trend(series: pd.Series, forecast_days: int, reason: str) -> dict:
    """Deterministic linear trend fallback when ARIMA fails to converge."""
    y = series.astype(float).to_numpy()
    x = np.arange(len(y), dtype=float)
    slope, intercept = np.polyfit(x, y, 1)

    residuals = y - (slope * x + intercept)
    std_err = float(np.std(residuals, ddof=2)) if len(y) > 2 else 0.0
    # 80% prediction interval z-score (~1.2816)
    margin = 1.2816 * std_err

    future_x = np.arange(len(y), len(y) + forecast_days, dtype=float)
    forecast_vals = slope * future_x + intercept

    trend_direction = (
        'declining' if slope < -0.5 else
        'improving' if slope > 0.5 else
        'stable'
    )

    return {
        'forecast':        [round(float(v), 2) for v in forecast_vals.tolist()],
        'conf_lower':      [round(float(v - margin), 2) for v in forecast_vals.tolist()],
        'conf_upper':      [round(float(v + margin), 2) for v in forecast_vals.tolist()],
        'slope_per_day':   round(float(slope), 4),
        'trend_direction': trend_direction,
        'method':          'linear_fallback',
        'fallback_reason': reason,
    }


def fit_arima(series: pd.Series, forecast_days: int = FORECAST_DAYS) -> dict:
    """
    Fit ARIMA(1,1,1) on a time series, falling back to linear trend if MLE
    fails to converge.
    Returns 7-day forecast, confidence intervals, slope, and trend direction.
    """
    series = series.dropna()

    if len(series) < MIN_DATA_FOR_ARIMA:
        return {
            'error': f'Need {MIN_DATA_FOR_ARIMA} data points. Got {len(series)}.',
            'trend_direction': 'stable',
        }

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            warnings.simplefilter("ignore", EstimationWarning)
            warnings.simplefilter("error", ConvergenceWarning)
            model = ARIMA(series, order=(1, 1, 1))
            result = model.fit()

        mle_retvals = getattr(result, "mle_retvals", None)
        if isinstance(mle_retvals, dict) and not mle_retvals.get("converged", True):
            logger.info("ARIMA MLE did not converge; using linear trend fallback.")
            return _fit_linear_trend(series, forecast_days, "ARIMA MLE did not converge")

        forecast = result.forecast(steps=forecast_days)
        conf_int = result.get_forecast(steps=forecast_days).conf_int(alpha=0.2)

        slope = float((forecast.iloc[-1] - forecast.iloc[0]) / max(1, forecast_days - 1))

        trend_direction = (
            'declining'  if slope < -0.5 else
            'improving'  if slope > 0.5  else
            'stable'
        )

        forecast_list = [float(v) for v in forecast.tolist()]
        conf_lower_list = [float(v) for v in conf_int.iloc[:, 0].tolist()]
        conf_upper_list = [float(v) for v in conf_int.iloc[:, 1].tolist()]
        aic_val = float(result.aic)
        if not (
            math.isfinite(slope)
            and math.isfinite(aic_val)
            and all(math.isfinite(v) for v in forecast_list + conf_lower_list + conf_upper_list)
        ):
            return _fit_linear_trend(series, forecast_days, "ARIMA produced non-finite values")

        return {
            'forecast':        [round(v, 2) for v in forecast_list],
            'conf_lower':      [round(v, 2) for v in conf_lower_list],
            'conf_upper':      [round(v, 2) for v in conf_upper_list],
            'slope_per_day':   round(slope, 4),
            'trend_direction': trend_direction,
            'aic':             round(aic_val, 2),
            'method':          'arima',
        }
    except ConvergenceWarning as cw:
        logger.info("ARIMA ConvergenceWarning (%s); using linear trend fallback.", cw)
        return _fit_linear_trend(series, forecast_days, f"ConvergenceWarning: {cw}")
    except Exception as e:
        logger.warning("ARIMA failed (%s); using linear trend fallback.", e)
        return _fit_linear_trend(series, forecast_days, str(e))


def run_all_trend_forecasts(df: pd.DataFrame) -> dict:
    """Run ARIMA for each tracked metric. Returns dict keyed by metric name."""
    results: dict = {}
    for metric in TREND_METRICS:
        if metric in df.columns:
            results[metric] = fit_arima(df[metric])
    return results


def detect_burnout_risk(
    sleep_trend: dict,
    productivity_trend: dict,
) -> dict:
    """
    Burnout risk = both sleep AND productivity are declining simultaneously.
    Risk level: HIGH if sleep slope < -1.5, else MEDIUM.
    """
    sleep_declining       = sleep_trend.get('trend_direction') == 'declining'
    productivity_declining = productivity_trend.get('trend_direction') == 'declining'

    if sleep_declining and productivity_declining:
        sleep_slope = abs(float(sleep_trend.get('slope_per_day', 0)))
        risk_level  = 'HIGH' if sleep_slope > 1.5 else 'MEDIUM'
        return {
            'burnout_risk': True,
            'risk_level':   risk_level,
            'message': (
                f"Both sleep and productivity have been declining. "
                f"Burnout risk is {risk_level}. Consider taking a rest day."
            ),
        }
    return {'burnout_risk': False, 'risk_level': 'LOW'}
