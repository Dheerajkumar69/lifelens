# Architecture

## Overview

LifeLens AI is an AI-powered life tracking and behavioral intelligence application built with Expo (SDK ~58.0.25) and React Native (0.88.1) using TypeScript, connected to a FastAPI backend powered by Google Gemini AI. The application runs natively in Expo Go during development and does not require custom native modules or development builds.

## Technology Stack

### Mobile Frontend

| Layer | Technology | Version |
|-------|------------|---------|
| Framework | Expo | ~58.0.25 |
| UI Library | React Native | 0.88.1 |
| Language | TypeScript | ~5.9.3 |
| Navigation | Expo Router | ~58.0.31 |
| Animations | React Native Reanimated | ^3.16.1 |
| Icons | @expo/vector-icons | ^14.0.4 (Ionicons) |
| Styling | React Native StyleSheet with Centralized Tokens | Standard |

### Backend & AI

| Layer | Technology | Description |
|-------|------------|-------------|
| Framework | FastAPI | 0.111.0 Async REST API |
| AI Integration | Google Gemini API | REST service via `GeminiService` using `gemini-1.5-pro` / `gemini-1.5-flash` |
| Verification & Tests | Pytest | 277 unit, regression & guardrail tests |
| Data Layer | SQLAlchemy 2.0 + SQLite / PostgreSQL | Async ORM persistence |
| Session & Rate Cache | Redis | Invalidation and token version caching |

## Application Structure

```
lifelens/
├── app/                        # Expo Router routes
│   ├── _layout.tsx             # Root layout (Stack + Auth context)
│   ├── login.tsx               # Sign In route
│   ├── signup.tsx              # Registration route
│   ├── chat.tsx                # LifeLens AI Assistant (Gemini) route
│   ├── (tabs)/                 # Tab navigation group
│   │   ├── _layout.tsx         # Floating bottom bar (Home, Log, Insights, Profile)
│   │   ├── home.tsx            # Consolidated Life Dashboard (First Screen)
│   │   ├── new-entry.tsx       # Daily Manual Entry
│   │   ├── insights.tsx        # AI Insights & Anomalies
│   │   ├── settings.tsx        # Settings & Biometrics Profile
│   │   ├── history.tsx         # Historical timeline with Back navigation
│   │   └── analytics.tsx       # Domain analytics with Back navigation
│   ├── modal.tsx
│   └── +not-found.tsx
├── backend/
│   ├── app/
│   │   ├── ai/                 # Agent loop, deterministic synthesis, guardrails
│   │   ├── cache/              # Redis session and rate limit caches
│   │   ├── config.py           # Configuration, security, JWT
│   │   ├── database.py         # DB sessions and tables
│   │   ├── models/             # SQLAlchemy ORM models
│   │   ├── routers/            # FastAPI endpoints (auth, entries, assistant, telemetry)
│   │   └── services/           # Backend services:
│   │       └── gemini_service.py # Official Google Gemini AI service
│   └── tests/                  # 277 Pytest tests
├── src/
│   ├── components/
│   │   ├── dashboard/          # LifeStatsGrid, LifeScoreCard, TrendCard, AlertsModal
│   │   ├── telemetry/          # WorkoutModal, SleepTrackerModal, FocusTimerModal, TransactionModal, ScreenTimeModal
│   │   ├── assistant/          # ChatModal, ChatMessageBubble, VoiceModeModal
│   │   ├── briefings/          # DailyBriefingCard, MorningBriefingModal, WeeklyStoryModal
│   │   ├── navigation/         # FloatingTabBar (SDK 58 compatible)
│   │   └── ui/                 # Reusable Button, Card, Input, Text, Screen
│   ├── features/
│   │   ├── auth/               # Login, SignUp screens
│   │   └── dashboard/          # Types and mock fallbacks
│   ├── services/
│   │   └── api.ts              # Centralized API client
│   └── theme/
│       ├── colors.ts           # Color tokens
│       ├── spacing.ts          # Spacing tokens
│       ├── typography.ts       # Typography tokens
│       └── radius.ts           # Radius tokens
```

## Theme Architecture

### Color Tokens (`src/theme/colors.ts`)

| Token | Hex Value | Usage |
|-------|-----------|-------|
| `background` | `#111214` | Primary app canvas |
| `surface` | `#292C31` | Cards and secondary panels |
| `surfaceElevated` | `#3A3F45` | Floating bars, modals, highlighted cards |
| `border` | `#2A2D2F` | Subtle dividing lines and borders |
| `primary` | `#B8FF3D` | Neon lime accent (LifeLens green) |
| `textPrimary` | `#FFFFFF` | Primary headers and high-contrast labels |
| `textSecondary` | `#A8ACAE` | Metric units, timestamps, subtitles |
| `textMuted` | `#6F7476` | Inactive icons, subtle footnotes |
| `scoreHealthy` | `#F4C542` | Healthy score band (0–30) |
| `scoreModerate` | `#55B96B` | Moderate score band (31–50) |
| `scoreUnhealthy` | `#315A91` | Unhealthy score band (51–70) |
| `scoreSevere` | `#E55353` | Severe score band (71–100) |

## Score Classification & Health Indicators System

A standardized, centralized score classification system (`src/utils/scoreClassification.ts`) ensures uniform presentation of every 0–100 metric across the application.

### Classification Rules & Color Mapping

| Score Range | Category | Color Hex | Color Name | Meaning / Application |
|---|---|---|---|---|
| **0–30** | **Healthy** | `#F4C542` | Warm Yellow | Low risk, healthy baseline |
| **31–50** | **Moderate** | `#55B96B` | Mint Green | Balanced, moderate level |
| **51–70** | **Unhealthy** | `#315A91` | Navy Blue | Elevated stress/sub-optimal |
| **71–100** | **Severe** | `#E55353` | Alert Red | High risk, acute focus needed |

### Core System Principles

1. **Deterministic Single Mapping:** Every integer score from 0 to 100 maps to exactly one category.
2. **Mandatory Co-Display:** Numerical scores on a 0–100 scale must always be accompanied by their category name and matching category color. Numerical scores are never shown in isolation without their category label.
3. **Safe Missing/Invalid Handling:** Values `< 0`, `> 100`, `null`, `undefined`, or `NaN` safely resolve to `Not available` with `category: null` and neutral gray `#8E8E93`. No category is ever assigned to missing or invalid data.
4. **Boundary Rounding:** Decimals are rounded consistently via `Math.round()` at boundaries (e.g., 30.4 -> Healthy, 30.5 -> Moderate).
5. **No Formula Modification:** The underlying mathematical calculation formulas for LifeScore and domain indices remain untouched; only presentation and classification are layered on top.
6. **Reusable Visual Primitives:**
   - `src/utils/scoreClassification.ts`: Central function `getScoreClassification(score)` returning `{ category, name, color, minScore, maxScore, isValid }`, along with `SCORE_COLORS`, `SCORE_CATEGORIES`, and `formatScoreWithCategory()`.
   - `src/components/ui/ScoreBadge.tsx`: Reusable pill component rendering status dot, category name, matching color, and optional score prefix.
   - Applied across: `LifeScoreCard`, `LifeScoreHero`, `ScoreBreakdown`, `MetricGrid`, `LiveScoreCard`, `ProductivityPrediction`, `ProductivityCard`, `TrendCard`, `LifeScoreTrend`, `MoodSlider`, `LifeStatsGrid`, `RiskForecastCards`, `ChatDataCard`, `DailyBriefingCard`, `MorningBriefingModal`, `WeeklyStoryModal`, `analytics.tsx`, `history.tsx`, and `settings.tsx`.

## Consolidated Life Dashboard Architecture

The primary first screen (`app/(tabs)/home.tsx`) presents a clean, consolidated view of the user's daily life telemetry:

1. **DashboardHeader**: Displays user avatar, greeting, interactive "Ask AI" Gemini pill button, and notification bell with an unread badge indicator.
2. **DailyBriefingCard**: Summarizes morning physiological readiness, recovery score, and day outlook.
3. **LifeScoreCard**: Displays the overall normalized composite Life Score (0-100), daily change delta, and domain progress bars (Health, Focus, Sleep, Mind).
4. **LifeStatsGrid**: 6 vital metric cards displaying:
   - **Daily Steps & Locomotion**: Step count vs goal (default 10,000), percentage progress bar, tap to open Workout modal.
   - **Sleep Duration & Circadian Quality**: Hours slept, 5-star quality rating, bedtime timestamp, tap to open Sleep Tracker modal.
   - **Productivity & Focus**: Deep work hours, completed tasks count, tap to open Focus Timer modal.
   - **Daily Spending & Expenses**: Total daily expenditure, primary merchant category, discretionary ratio, tap to open Transaction modal.
   - **Screen Time & Digital Habits**: Total screen hours, social media hours, late night flag, tap to open Screen Time modal.
   - **Subjective Wellbeing**: Mood rating (out of 10), energy stars, tap to open Daily Entry logger.
5. **TrendCard**: 7-day and 30-day score trajectories.
6. **Explore Quick Actions Hub**: Direct access cards to Log Today, Analytics, Insights, and History.

### Data Flow & Fallback Guarantee

```
Backend API (FastAPI) ───► getDashboardData() [api.ts] ───► Dashboard Screen
                                     │
                             (on network error)
                                     ▼
                           Offline Fallback Cache
```

- When telemetry data is missing, cards display `--` and a "+ Log" prompt.
- Fictional or synthetic statistics are NEVER displayed as real user data.
- Returning to the Home tab triggers `useFocusEffect`, automatically executing `loadData()` to reflect any new entries.

## Gemini AI Integration Architecture

### Backend Service: `GeminiService`

- Located at `backend/app/services/gemini_service.py`.
- Authenticates with Google Generative Language REST API (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`).
- Reads configuration from `GEMINI_API_KEY` and `LLM_MODEL` (default: `gemini-1.5-pro` or `gemini-1.5-flash`).
- **Telemetry Grounding**: Converts user biometrics, sleep, transactions, focus sessions, and journal entries into structured facts in the system prompt.
- **Strict Non-Hallucination Mandate**: The AI model is strictly instructed to reference verified data points and refrain from speculating when data is absent.
- **Resilience**: Enforces a 20-second timeout, handles 401/403/429/400 HTTP statuses, and falls back to deterministic rule-based synthesis without blocking user workflows.
- **Status Endpoint**: `GET /api/assistant/gemini/status` exposes `{ configured, provider, model, status }`.

## Native Tracking & Background Lifecycle

LifeLens records sleep, workouts, steps, screen time and unlocks without third-party health SDKs.

- **Sleep**: `nativeSleepService` validates HH:MM ranges (maximum 16 hours), synthesizes stage intervals, and derives asleep hours excluding `AWAKE`/`IN_BED`. Backend durations always come from timestamps, never the client's `duration_minutes`.
- **Activity**: `nativeActivityService.updateDailySteps` sends only `steps`/activity fields with `source: "NATIVE"`, so a pedometer sync cannot zero out sleep or other daily fields.
- **Screen time**: `nativeScreenTracker` listens to `AppState`, persists per-day state, and flushes foreground duration on background transitions.
- **Automatic tracking**: `autoTrackingService` persists the user's choice (`settings.tsx` switch), starts the screen tracker, flushes the offline queue every five minutes and on foreground return. React Native cannot keep a JS timer alive after the OS suspends the process; persisted sessions are replayed on the next launch. True OS-level background execution would require a native background task, which is outside the Expo Go constraint.
- **External providers**: Apple Health/HealthKit, Android Health Connect and Google Fit require native bridges and are therefore not readable in Expo Go. The connectors hub states this plainly and links to the provider apps instead of fabricating sync results.
- **Backend invariants**: health ingestion merges only supplied fields, maps native/manual sources to the `NATIVE` connector, derives sleep/workout durations from timestamps, counts `LIGHT` as sleep, deduplicates app-usage sessions, and computes total time in bed as the union of interval windows.

## Testing & Quality Assurance

- **Frontend Tests**: 246 unit & integration tests passing (`npm test`, including native tracking hardening and score classification).
- **TypeScript**: Complete zero-error type safety (`npm run typecheck`).
- **Linting**: Clean ESLint run with 0 errors and 0 warnings (`npm run lint`).
- **Expo Web Production Bundling**: Export succeeds with 0 errors (`npm run build:web`).
- **Expo Dependencies**: `Dependencies are up to date` (`npx expo install --check`).
- **Backend Tests**: 291 Pytest tests passing, including `test_native_tracking_hardening.py` (`backend/.venv/bin/pytest backend/tests/ -v`).
