# LifeLens Datasets Catalog & Guide

This directory houses the benchmark and research datasets imported for **LifeLens AI** to train, validate, and benchmark models for behavioral clustering, circadian rhythm tracking, productivity prediction, mental health indicators, and sleep/stress correlation.

---

## 1. Social Media Usage, Sleep & Stress Impact Dataset
* **Source:** Kaggle (`onlinemad/social-media-usage-its-sleep-and-stress-impact`)
* **Local Location:** `datasets/social_media_sleep_stress/`
* **Format:** Excel (`.xlsx`) & CSV (`.csv`)
* **Size:** 7,500 records, 12 features

### Features
| Feature | Type | Description |
| :--- | :--- | :--- |
| `transaction_id` | String | Unique record identifier |
| `user_id` | String | Unique user ID |
| `age` | Integer | User age |
| `Age_group` | Categorical | Age bracket |
| `gender` | Categorical | User gender |
| `daily_screen_time_hours` | Float | Daily phone screen time in hours |
| `social_media_hours` | Float | Daily time spent on social media apps |
| `gaming_hours` | Float | Daily gaming time |
| `Screen_time_category` | Categorical | Usage level (Low, Moderate, High, Extreme) |
| `sleep_hours` | Float | Average sleep duration per night |
| `Sleep_Health` | Categorical | Sleep status (Healthy Sleep, Poor Sleep, Oversleep) |
| `stress_level` | Categorical | Self-reported stress level (Low, Medium, High) |

### How to Load
```python
from datasets.loader import load_social_media_dataset

df = load_social_media_dataset()
print(df.head())
```

Or using KaggleHub directly:
```python
import kagglehub
from kagglehub import KaggleDatasetAdapter

df = kagglehub.load_dataset(
    KaggleDatasetAdapter.PANDAS,
    "onlinemad/social-media-usage-its-sleep-and-stress-impact",
    "Smartphone_Usage_And_Addiction_Analysis.xlsx"
)
print("First 5 records:", df.head())
```

---

## 2. Human Rhythms Dataset
* **Source:** UVA HAI Lab (University of Virginia)
* **Citation:** Zhao, Chong and Cardei, Maria and Clark, Matthew and Yan, Runze and Doryab, Afsaneh. *"Biobehavioral Rhythms in Everyday Life: Data and Models for Capturing Cyclic Behavior in Naturalistic Settings"*, IMWUT/UbiComp 2025. DOI: [10.1145/3770698](https://doi.org/10.1145/3770698)
* **Local Location:** `datasets/human_rhythms/`
* **Participants:** 166 college students tracked over up to 16 months (August 2021 – January 2023)
* **Key Components:**
  * **Surveys:**
    * `Participant_Demographics.csv`: Demographics, sleep habits, disability status, academic details.
    * `Daily_Surveys/`: Daily ecological momentary assessments of sleep quality, cognitive energy (1-5), physical energy (1-5), emotional energy (1-5), professional/social activity levels, mental demands, time pressure.
    * `Pre-Study_Baselines/` & `Post-Study_Baselines/`: Baseline personality, chronotype, lifestyle profiles.
  * **Fitbit Wearable Data:**
    * Steps (Intraday & Daily Summary)
    * Sleep (Intraday stages & Summary)
    * Heart Rate (Intraday & Summary)
    * Activity levels (Very Active, Fairly Active, Lightly Active, Sedentary Minutes)
  * **AWARE Smartphone Sensing:**
    * Screen on/off state events
    * Activity recognition (iOS & Google)
    * Battery charges/discharges and calls
  * **Processed Data & Features:**
    * Cosinor rhythm parameters (`rhythms_consinor.py`)
    * RAPIDS extracted digital biomarker features

### How to Load
```python
from datasets.loader import (
    load_human_rhythms_demographics,
    load_human_rhythms_daily_survey,
    load_human_rhythms_fitbit,
    load_human_rhythms_screen_time
)

# 1. Load demographics
demographics_df = load_human_rhythms_demographics()

# 2. Load daily surveys for a participant
survey_df = load_human_rhythms_daily_survey(pid="a48")

# 3. Load Fitbit sleep summary for a participant
sleep_summary = load_human_rhythms_fitbit(category="Sleep_Summary", pid="a48")
```

---

## 3. StudentLife Dataset
* **Source:** Dartmouth College StudentLife Study (Wang et al., UbiComp 2014) & Zenodo (DOI: [10.5281/zenodo.3529253](https://doi.org/10.5281/zenodo.3529253))
* **Local Location:** `datasets/studentlife/dataset_rds/`
* **Format:** RData / RDS (optimally compressed, read with `pyreadr` in Python or `studentlife` package in R)
* **Schemas & Tables:**
  * **`survey`:** `PHQ-9` (Depression screener), `PerceivedStressScale`, `BigFive`, `FlourishingScale`, `LonelinessScale`, `panas`, `psqi` (Pittsburgh Sleep Quality Index), `vr_12`
  * **`EMA` (Ecological Momentary Assessment):** `PAM` (Photographic Affect Meter), `Sleep`, `Stress`, `Mood`, `Activity`, `Exercise`, `Social`
  * **`sensing`:** `activity`, `audio`, `bluetooth`, `conversation`, `dark`, `gps`, `phonelock`, `phonecharge`, `wifi`, `wifi_location`
  * **`other`:** `app_usage`, `call_log`, `sms`, `calendar`, `dining`

### How to Load in Python
```python
from datasets.loader import list_studentlife_tables, load_studentlife_table

# List all available schemas and tables
tables = list_studentlife_tables()
print(tables)

# Load PHQ-9 depression survey responses
phq9_df = load_studentlife_table(schema="survey", table="PHQ-9")

# Load Photographic Affect Meter (PAM) EMA records
pam_df = load_studentlife_table(schema="EMA", table="PAM")

# Load sleep EMA responses
sleep_df = load_studentlife_table(schema="EMA", table="Sleep")
```

---

## Quick Verification Script
Run the built-in loader summary to test all three datasets:
```bash
backend/.venv/bin/python datasets/loader.py
```
