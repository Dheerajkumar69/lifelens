"""
LifeLens Unified Dataset Loader
================================
Provides unified access to research datasets used for LifeLens behavioral,
circadian rhythm, mental health, and digital wellbeing modeling:

1. Social Media Usage, Sleep & Stress Impact (Kaggle: onlinemad/social-media-usage-its-sleep-and-stress-impact)
   - Features: screen time, social media hours, gaming, sleep duration, sleep health, stress level
2. Human Rhythms Dataset (UVA HAI Lab / ACM IMWUT 2025: DOI 10.1145/3770698)
   - Longitudinal passive sensing (Fitbit wearable + AWARE smartphone) & daily ecological surveys (160+ participants)
3. StudentLife Dataset (Dartmouth College / UbiComp 2014 & Zenodo 3529253)
   - Smartphone passive sensing, EMA (PAM affect, sleep, stress), and clinical mental health surveys (PHQ-9, PSS)
"""

from pathlib import Path
from typing import Dict, List, Optional, Union
import os
import pandas as pd

DATASETS_DIR = Path(__file__).resolve().parent

# Paths to datasets
SOCIAL_MEDIA_DIR = DATASETS_DIR / "social_media_sleep_stress"
HUMAN_RHYTHMS_DIR = DATASETS_DIR / "human_rhythms"
STUDENTLIFE_DIR = DATASETS_DIR / "studentlife" / "dataset_rds"


# ---------------------------------------------------------------------------
# 1. Social Media Usage, Sleep & Stress Impact Dataset
# ---------------------------------------------------------------------------
def load_social_media_dataset(use_kagglehub: bool = False) -> pd.DataFrame:
    """
    Load the Social Media Usage, Sleep and Stress Impact dataset.
    Returns a pandas DataFrame with 7,500 records and 12 columns:
    ['transaction_id', 'user_id', 'age', 'Age_group', 'gender',
     'daily_screen_time_hours', 'social_media_hours', 'gaming_hours',
     'Screen_time_category', 'sleep_hours', 'Sleep_Health', 'stress_level']
    """
    if use_kagglehub:
        try:
            import kagglehub
            from kagglehub import KaggleDatasetAdapter

            return kagglehub.load_dataset(
                KaggleDatasetAdapter.PANDAS,
                "onlinemad/social-media-usage-its-sleep-and-stress-impact",
                "Smartphone_Usage_And_Addiction_Analysis.xlsx",
            )
        except Exception:
            pass

    csv_path = SOCIAL_MEDIA_DIR / "Smartphone_Usage_And_Addiction_Analysis.csv"
    if csv_path.exists():
        return pd.read_csv(csv_path)

    xlsx_path = SOCIAL_MEDIA_DIR / "Smartphone_Usage_And_Addiction_Analysis.xlsx"
    if xlsx_path.exists():
        return pd.read_excel(xlsx_path)

    raise FileNotFoundError(f"Social media dataset not found in {SOCIAL_MEDIA_DIR}")


# ---------------------------------------------------------------------------
# 2. Human Rhythms Dataset
# ---------------------------------------------------------------------------
def load_human_rhythms_demographics() -> pd.DataFrame:
    """Load demographics of all participants in Human Rhythms dataset."""
    path = HUMAN_RHYTHMS_DIR / "Cleaned_Raw_Data" / "Surveys" / "Participant_Demographics.csv"
    if not path.exists():
        raise FileNotFoundError(f"Demographics file not found: {path}")
    return pd.read_csv(path)


def list_human_rhythms_participants() -> List[str]:
    """List participant IDs (PIDs) from the demographics survey."""
    df = load_human_rhythms_demographics()
    return df["PID"].dropna().tolist()


def load_human_rhythms_daily_survey(pid: Optional[str] = None) -> Union[pd.DataFrame, Dict[str, pd.DataFrame]]:
    """
    Load daily survey responses.
    If `pid` is provided (e.g. 'w47'), returns that participant's DataFrame.
    If `pid` is None, returns a dictionary of {pid: DataFrame} for all available participants.
    """
    survey_dir = HUMAN_RHYTHMS_DIR / "Cleaned_Raw_Data" / "Surveys" / "Daily_Surveys"
    if not survey_dir.exists():
        raise FileNotFoundError(f"Daily surveys folder not found: {survey_dir}")

    if pid:
        file_path = survey_dir / f"{pid}.csv"
        if not file_path.exists():
            raise FileNotFoundError(f"Daily survey for participant '{pid}' not found at {file_path}")
        return pd.read_csv(file_path)

    results = {}
    for f in survey_dir.glob("*.csv"):
        results[f.stem] = pd.read_csv(f)
    return results


def load_human_rhythms_fitbit(category: str, pid: str) -> pd.DataFrame:
    """
    Load Fitbit data for a specific participant and category.
    Available categories in Cleaned_Raw_Data/Fitbit:
      - 'Steps', 'Sleep_Summary', 'Sleep_Intraday', 'Heart_Rate_Summary',
        'Minutes_Very_Active', 'Minutes_Fairly_Active', 'Minutes_Lightly_Active',
        'Minutes_Sedentary', 'Heart_Rate_Intraday', 'Floors'
    """
    cat_dir = HUMAN_RHYTHMS_DIR / "Cleaned_Raw_Data" / "Fitbit" / category
    if not cat_dir.exists():
        raise FileNotFoundError(f"Fitbit category '{category}' not found in {cat_dir}")

    file_path = cat_dir / f"{pid}.csv"
    if not file_path.exists():
        raise FileNotFoundError(f"Fitbit file for PID '{pid}' not found: {file_path}")
    return pd.read_csv(file_path)


def load_human_rhythms_screen_time(pid: str) -> pd.DataFrame:
    """Load Aware screen on/off events for a participant."""
    screen_dir = HUMAN_RHYTHMS_DIR / "Cleaned_Raw_Data" / "Aware" / "Screen"
    file_path = screen_dir / f"{pid}.csv"
    if not file_path.exists():
        raise FileNotFoundError(f"Screen data for PID '{pid}' not found: {file_path}")
    return pd.read_csv(file_path)


# ---------------------------------------------------------------------------
# 3. StudentLife Dataset (RData / RDS format)
# ---------------------------------------------------------------------------
def list_studentlife_tables() -> Dict[str, List[str]]:
    """List all available schemas and tables in the StudentLife dataset."""
    if not STUDENTLIFE_DIR.exists():
        raise FileNotFoundError(f"StudentLife RDS directory not found: {STUDENTLIFE_DIR}")

    catalog = {}
    for schema_dir in filter(lambda p: p.is_dir(), STUDENTLIFE_DIR.iterdir()):
        tables = [f.stem for f in schema_dir.glob("*.Rds")]
        catalog[schema_dir.name] = sorted(tables)
    return catalog


def load_studentlife_table(schema: str, table: str) -> pd.DataFrame:
    """
    Load a specific table from the StudentLife dataset using pyreadr.
    
    Common Schemas and Tables:
      - schema='survey': 'PHQ-9', 'PerceivedStressScale', 'BigFive', 'FlourishingScale',
                         'LonelinessScale', 'panas', 'psqi', 'vr_12'
      - schema='EMA':    'PAM', 'Sleep', 'Stress', 'Mood', 'Activity', 'Exercise', 'Social'
      - schema='sensing': 'activity', 'conversation', 'dark', 'gps', 'phonelock', 'phonecharge', 'audio', 'wifi'
      - schema='other':   'app_usage', 'call_log', 'sms', 'calendar'
    """
    try:
        import pyreadr
    except ImportError:
        raise ImportError("Please install pyreadr: pip install pyreadr")

    target_file = STUDENTLIFE_DIR / schema / f"{table}.Rds"
    if not target_file.exists():
        raise FileNotFoundError(f"StudentLife table '{table}' in schema '{schema}' not found at {target_file}")

    result = pyreadr.read_r(str(target_file))
    return result[None]


# ---------------------------------------------------------------------------
# Summary / Verification
# ---------------------------------------------------------------------------
def print_datasets_summary():
    """Print an overview of all 3 imported datasets."""
    print("=" * 65)
    print(" LIFELENS RESEARCH DATASETS OVERVIEW")
    print("=" * 65)

    # 1. Social Media
    try:
        sm_df = load_social_media_dataset()
        print(f"\n[1] Social Media, Sleep & Stress Impact")
        print(f"    - Path: {SOCIAL_MEDIA_DIR}")
        print(f"    - Shape: {sm_df.shape} (rows, cols)")
        print(f"    - Columns: {sm_df.columns.tolist()[:6]} ...")
    except Exception as e:
        print(f"\n[1] Social Media: Error loading ({e})")

    # 2. Human Rhythms
    try:
        dem_df = load_human_rhythms_demographics()
        print(f"\n[2] Human Rhythms Dataset")
        print(f"    - Path: {HUMAN_RHYTHMS_DIR}")
        print(f"    - Demographics Shape: {dem_df.shape}")
        print(f"    - Total Participants: {len(dem_df)}")
    except Exception as e:
        print(f"\n[2] Human Rhythms: Error loading ({e})")

    # 3. StudentLife
    try:
        sl_tables = list_studentlife_tables()
        print(f"\n[3] Dartmouth StudentLife Dataset")
        print(f"    - Path: {STUDENTLIFE_DIR}")
        for s, tbls in sl_tables.items():
            print(f"    - Schema '{s}' ({len(tbls)} tables): {', '.join(tbls[:6])}...")
    except Exception as e:
        print(f"\n[3] StudentLife: Error loading ({e})")

    print("\n" + "=" * 65)


if __name__ == "__main__":
    print_datasets_summary()
