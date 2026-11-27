# LifeLens AI — Future Roadmap & Completion Audit

> **Audit Date:** November 2026  
> **Auditor:** Full codebase review (backend + frontend, every router, service, ML module, test suite, infra config)  
> **Verdict:** The 7-phase feature implementation is architecturally sound and passes 304/307 pytest tests (3 failures are a test-ordering isolation bug in the full suite — all pass individually). Frontend: 262/262 Node tests pass. TypeScript: 0 errors. ESLint: 0 errors.  
>
> However, **"all 7 phases complete"** ≠ **"user ready"**. This document is a no-bullshit audit of everything that needs to exist before a real human can download this app, use it daily, and trust it with their life data.

---

## Table of Contents

1. [The Honest Summary](#1-the-honest-summary)
2. [Critical Blockers — Nothing Works Without These](#2-critical-blockers--nothing-works-without-these)
3. [Core User Experience Gaps](#3-core-user-experience-gaps)
4. [Backend Hardening & Production Infrastructure](#4-backend-hardening--production-infrastructure)
5. [Security Vulnerabilities](#5-security-vulnerabilities)
6. [Data Integrity & ML Reliability](#6-data-integrity--ml-reliability)
7. [Mobile Native Integration Gaps](#7-mobile-native-integration-gaps)
8. [Missing Onboarding & First-Run Experience](#8-missing-onboarding--first-run-experience)
9. [Notification & Engagement Layer](#9-notification--engagement-layer)
10. [Monetization & Distribution](#10-monetization--distribution)
11. [Documentation & Operational Gaps](#11-documentation--operational-gaps)
12. [Test Quality Issues](#12-test-quality-issues)
13. [Priority Matrix](#13-priority-matrix)

---

## 1. The Honest Summary

The codebase contains a genuinely impressive and architecturally complete backend. The 7-phase ML pipeline, conversational AI, guardrails, and behavioral experiment engine are all real and working. What it **does not have** is the scaffolding that makes it **user-ready**:

| Category | Status |
|---|---|
| Feature completeness (7-phase backend) | ✅ Architecturally complete |
| Test suite (backend) | ⚠️ 304/307 — 3 ordering-sensitive integration failures |
| Test suite (frontend) | ✅ 262/262 |
| Email delivery (password reset) | ❌ **Hardcoded dev-only stub** — tokens leak in JSON |
| Push notifications | ❌ **Not implemented** |
| App Store / Play Store build | ❌ **Not configured** — no EAS build profile |
| Onboarding flow | ❌ **Missing** — new users land on empty dashboard |
| Real HealthKit / Health Connect wiring | ⚠️ **Partial** — service exists, `react-native-health` not in package.json |
| SMS permission + parsing (Android) | ⚠️ Permissions declared, but runtime grant flow absent |
| CORS in production | ❌ **Wildcard regex** `^https?://.*` accepts any origin |
| Budget hardcoded (₹35,000/month) | ❌ **Never user-configurable** |
| Multi-user Celery briefings | ❌ `full_pipeline_for_all_users` task **not defined** |
| Token refresh | ❌ **No refresh token flow** — 7-day JWTs, then forced logout |
| Rate limits (auth endpoints) | ⚠️ 60 req/min on login — generous for a bruteforce vector |
| Data export (GDPR) | ❌ **Missing** — no `/export` user data endpoint |
| Account deletion cascade verification | ⚠️ Cascade is set up in ORM but not integration-tested |

---

## 2. Critical Blockers — Nothing Works Without These

These are the things that will cause the app to be **completely broken or dangerous** for a real user.

### 2.1 Password Reset Email — Tokens Leak in Dev Mode

**File:** [`backend/app/routers/auth.py:160–167`](backend/app/routers/auth.py)

```python
if settings.ENVIRONMENT == "development":
    return {
        "message": "Password reset token generated (dev mode).",
        "reset_token": token,   # ← TOKEN IS IN THE JSON RESPONSE
    }
# Production: send email here        ← This is a TODO comment, not code
return {"message": "If that email exists, a reset link has been sent."}
```

**Problem:** In production (`ENVIRONMENT=production`), the token is generated and stored in Redis but **never delivered to the user** — the response just says "If that email exists…" with no mechanism to actually receive it. Password reset is entirely broken in production.

**Fix required:**
- [x] Integrate an email provider (Resend, SendGrid, Postmark, or AWS SES)
- [x] Add `EMAIL_FROM`, `EMAIL_PROVIDER`, `EMAIL_API_KEY` to `Settings`
- [x] Send a reset link: `https://app.lifelens.ai/reset-password?token=<TOKEN>`
- [x] Add an HTML email template (branded, responsive)
- [x] Add `POST /api/auth/verify-email` endpoint for email verification on signup

### 2.2 CORS Wildcard — Accepts All Origins in Production

**File:** [`backend/app/main.py:160`](backend/app/main.py)

```python
allow_origin_regex=r"^https?://.*",   # ← This matches EVERYTHING
```

**Problem:** This regex allows any website on earth to make authenticated cross-origin requests to the backend. Combined with `allow_credentials=True`, this is a **critical CSRF and data-theft vulnerability** in production.

**Fix required:**
- [ ] Remove `allow_origin_regex` in `ENVIRONMENT=production`
- [ ] Replace with explicit allowlist: `["https://app.lifelens.ai", "https://lifelens.ai"]`
- [ ] Keep the broad regex only for `development` and `testing` environments
- [ ] Add `ALLOWED_ORIGINS` to `Settings` as a comma-separated env var

### 2.3 No Refresh Token — Forced Logout After 7 Days

**File:** [`backend/app/config.py:31`](backend/app/config.py)

```python
ACCESS_TOKEN_EXPIRE_MINUTES: int = 10080  # 7 days
```

**Problem:** The app uses a single access token with no refresh mechanism. After 7 days, users are silently logged out. The frontend has no token refresh interceptor — it will just start returning 401s. There is no `GET /api/auth/refresh` endpoint.

**Fix required:**
- [ ] Add `POST /api/auth/refresh` endpoint that issues a new access token against a valid long-lived refresh token
- [ ] Store refresh tokens in an `HttpOnly` cookie or secure storage with 30-day TTL
- [ ] Add a 401 interceptor in `frontend/src/api/client.ts` that attempts token refresh before propagating the error
- [ ] Reduce access token TTL to 15–60 minutes once refresh flow exists

### 2.4 `full_pipeline_for_all_users` Celery Task Not Defined

**File:** [`backend/app/tasks/celery_app.py:41–43`](backend/app/tasks/celery_app.py)

```python
"daily-ml-refresh": {
    "task": "app.tasks.ml_tasks.full_pipeline_for_all_users",   # ← Does not exist
    "schedule": 86400,
},
```

**File:** [`backend/app/tasks/ml_tasks.py`](backend/app/tasks/ml_tasks.py) — only defines `run_full_pipeline` (single user) and `pregenerate_morning_briefings_all_users` / `pregenerate_weekly_reviews_all_users`. The beat task `full_pipeline_for_all_users` will throw a `NotRegistered` error every 24 hours in production.

**Fix required:**
- [ ] Implement `full_pipeline_for_all_users` Celery task that queries all active users and dispatches `run_full_pipeline.apply_async` for each
- [ ] Add a circuit breaker / concurrency limit so it doesn't overwhelm the worker pool

### 2.5 No App Store Build Configuration

The app has no EAS (Expo Application Services) build configuration (`eas.json`) and no CI/CD pipeline. It cannot be distributed to real users.

**Fix required:**
- [x] Create `frontend/eas.json` with `development`, `preview`, and `production` build profiles
- [ ] Configure Android keystore and iOS signing certificates in EAS *(repo config & `docs/eas-release-setup.md` ready; requires one-time interactive `eas credentials` login with Expo/Apple/Google accounts)*
- [x] Add GitHub Actions (or equivalent) CI pipeline: test → build → submit
- [x] Configure `app.json` `"runtimeVersion"` and `"updates"` for OTA updates

---

## 3. Core User Experience Gaps

### 3.1 Empty Dashboard on First Use — No Onboarding

**Problem:** A new user creates an account and lands on the Home dashboard. The dashboard immediately calls `/api/analytics/dashboard` which returns empty arrays. There is no onboarding flow, no empty-state illustrations, no "Start by logging your first day" CTA, no walkthrough of what LifeLens does.

**Fix required:**
- [ ] Build a 3–5 step onboarding flow: welcome → what LifeLens tracks → permissions request → budget setup → first entry nudge
- [ ] Add `has_completed_onboarding: bool` to the `User` model and API
- [ ] Show a full-screen empty state on the dashboard when `days_tracked === 0`
- [ ] Add a persistent "Log today's entry" banner until the first entry is submitted
- [ ] The `WeeklyDateSelector` renders incorrectly with no data — it needs an empty state

### 3.2 Budget is Hardcoded at ₹35,000/month

**Files:** [`backend/app/services/briefing_service.py:189`](backend/app/services/briefing_service.py), [`backend/app/ml/risk_forecaster.py`](backend/app/ml/risk_forecaster.py)

```python
monthly_budget = 35000.0   # ← Hardcoded, never user-configurable
```

**Problem:** Every budget overrun forecast and briefing compares spending against ₹35,000 regardless of who the user is. A user in the US earning in dollars, or a student with a ₹10,000 budget, gets meaningless risk alerts.

**Fix required:**
- [ ] Add `monthly_budget` and `currency` fields to the `User` model (with Alembic migration)
- [ ] Add a `PATCH /api/auth/settings` endpoint for user preferences
- [ ] Add a "Set your monthly budget" step in onboarding
- [ ] Thread the user's real budget through `BriefingService`, `risk_forecaster`, and all analytics

### 3.3 No "Today's Entry" Submission Confirmation or Validation UX

**Problem:** The daily entry form in `new-entry.tsx` is functional but has no:
- Duplicate submission guard (submitting twice on the same date creates a database conflict error that surfaces as a raw `422`)
- Confirmation animation or success state after submission
- Field validation feedback inline (e.g., sleep hours > 24 is accepted silently)
- Pre-fill from yesterday's entry for fields like `spend_category`

**Fix required:**
- [ ] Add client-side form validation before submission
- [ ] Handle `409 Conflict` on duplicate date gracefully — offer to edit existing entry
- [ ] Add a success animation + redirect after submission
- [ ] Cap field ranges (sleep 0–24, mood 1–10, steps 0–100,000) with inline error messages

### 3.4 Experiment Hub Has No Template Preview or Search

The `ExperimentHubModal` exists but the templates library is static text with no filtering, search, or detail preview before launch.

**Fix required:**
- [ ] Add a search bar and category filter to the templates list
- [ ] Add a "Preview" sheet that shows what the experiment tracks before launch
- [ ] Show template difficulty level and estimated time commitment

### 3.5 Chat Assistant Has No Typing Indicator During Tool Execution

The SSE streaming endpoint simulates token streaming but the tool execution (which can take 1–2 seconds) shows no progress to the user.

**Fix required:**
- [ ] Show a "Analyzing your data…" indicator while tool calls execute
- [ ] Show each tool name as it's called (e.g., "🔍 Reading sleep data…")
- [ ] Handle the case where the SSE connection drops — show a retry button

### 3.6 Voice Mode Falls Back Silently — No User Feedback

**File:** [`backend/app/services/voice_service.py:162–176`](backend/app/services/voice_service.py)

When no `OPENAI_API_KEY` or `GEMINI_API_KEY` is set, the STT fallback returns a hardcoded question:

```python
fallback_text = (
    "Why am I tired today? Can you analyze my recent sleep duration..."
)
```

The user speaks into the microphone, hears something unrelated to what they said, and has no idea transcription failed.

**Fix required:**
- [ ] Return a clear error state when no STT provider is configured
- [ ] Show a UI toast: "Voice transcription requires an API key — configure it in Settings"
- [ ] Similarly, the TTS fallback returns a silent WAV tone — the app should show "Voice synthesis unavailable" instead of playing silence

---

## 4. Backend Hardening & Production Infrastructure

### 4.1 No Database Migration Guard on Production Startup

**File:** [`backend/app/main.py:76–78`](backend/app/main.py)

```python
if settings.ENVIRONMENT == "development":
    await create_db_tables()
```

In production, tables are never created automatically. The assumption is that `alembic upgrade head` is run before deployment. There is no startup check that verifies the DB schema is current, so a failed or skipped migration causes cryptic errors at runtime.

**Fix required:**
- [ ] Add a startup health check that runs `SELECT version_num FROM alembic_version` and validates against the expected head revision
- [ ] Add an `alembic upgrade head` step to the Docker entrypoint before starting uvicorn
- [ ] Log a startup warning (not an error) if alembic version is ahead of DB

### 4.2 Docker Compose Sets `ENVIRONMENT=development` Everywhere

**File:** [`docker-compose.yml:46`](docker-compose.yml)

```yaml
ENVIRONMENT: development
```

The `api`, `worker`, and `beat` containers all run with `ENVIRONMENT=development`. This means:
- `DEBUG=True` is active (stack traces leak in HTTP responses)
- `create_db_tables()` runs on every restart (auto-migration, not safe for production schemas)
- The dev JWT secret validation bypass is active

**Fix required:**
- [ ] Create a separate `docker-compose.prod.yml` with `ENVIRONMENT=production`
- [ ] Add a production Dockerfile with `CMD ["uvicorn", "app.main:app", "--workers", "4", "--host", "0.0.0.0", "--port", "8000"]` (no `--reload`)
- [ ] Strip `DEBUG=True` from production configuration

### 4.3 Celery Worker Has No Dead-Letter Queue or Alerting

**File:** [`backend/app/tasks/celery_app.py`](backend/app/tasks/celery_app.py)

Failed Celery tasks are retried up to 2 times then silently dropped. There is no:
- Dead-letter queue to inspect failed tasks
- Alerting (Sentry, email, Slack) when tasks fail
- Flower dashboard for Celery task monitoring

**Fix required:**
- [ ] Add `CELERY_RESULT_EXPIRES=86400` and configure a dead-letter exchange
- [ ] Integrate Sentry SDK (`sentry-sdk[celery,fastapi]`) for error tracking
- [ ] Add a `flower` service to `docker-compose.yml` on internal port
- [ ] Add structured logging (JSON format) for all Celery task events

### 4.4 No Database Connection Pooling Configuration

**File:** [`backend/app/database.py`](backend/app/database.py)

The async SQLAlchemy engine uses default pool settings. Under load, this will exhaust database connections.

**Fix required:**
- [ ] Configure `pool_size=10`, `max_overflow=20`, `pool_pre_ping=True`, `pool_recycle=3600`
- [ ] Add `SQLALCHEMY_POOL_SIZE` and `SQLALCHEMY_MAX_OVERFLOW` env vars to `Settings`
- [ ] Add a readiness check to `/health` that verifies pool status

### 4.5 No Structured Logging or Request Tracing

The app assigns a `X-Request-ID` to every request but never logs it alongside errors. `logging.getLogger(__name__)` is used inconsistently — some modules use `print()`, others use the logger.

**Fix required:**
- [ ] Configure `structlog` or `python-json-logger` to output structured JSON logs
- [ ] Inject `request_id` into every log record via a logging filter
- [ ] Add log levels from env var: `LOG_LEVEL=INFO`

### 4.6 Redis Is Used Synchronously in an Async App

**File:** [`backend/app/cache/redis_client.py`](backend/app/cache/redis_client.py)

The Redis client is synchronous (`redis.Redis`), called from async request handlers. This blocks the event loop on every cache read/write.

**Fix required:**
- [ ] Replace with `redis.asyncio.Redis` (or `aioredis`)
- [ ] Convert all `get_cached`, `set_cached`, `invalidate_user_cache` calls to `await`

---

## 5. Security Vulnerabilities

### 5.1 JWT Algorithm Is HS256 — Weak for Multi-Service Architecture

**File:** [`backend/app/config.py:31`](backend/app/config.py)

```python
ALGORITHM: str = "HS256"
```

HS256 uses a shared secret — if any service has the secret, it can mint tokens. For a production app with Celery workers, this means any compromised worker can forge user tokens.

**Fix required (or at minimum, document the risk):**
- [ ] Consider RS256 (asymmetric): API signs with private key, services verify with public key
- [ ] At minimum, ensure `SECRET_KEY` is never shared with any third-party service or logged

### 5.2 Webhook Endpoint Accepts Unauthenticated Requests

**File:** [`backend/app/routers/ingestion.py:181–210`](backend/app/routers/ingestion.py)

The `/api/ingestion/financial/webhook` endpoint accepts requests without a Bearer token. It relies solely on HMAC-SHA256 signature verification. The `x_webhook_signature` header is optional in the type signature and the HMAC verification logic must be verified to actually reject unsigned requests.

**Fix required:**
- [ ] Verify that `ingestion_service.process_financial_webhook` raises 403 when `x_webhook_signature` is `None` or invalid
- [ ] Add an integration test that sends an unsigned webhook and expects 403
- [ ] Log all webhook rejection events with IP address

### 5.3 Password Minimum Requirement Is Only 8 Characters

**Files:** [`backend/app/services/auth_service.py:100`](backend/app/services/auth_service.py), [`backend/app/routers/auth.py:187`](backend/app/routers/auth.py)

8 characters with no complexity requirement (no uppercase, no digit, no symbol) is weak for a health and financial data app.

**Fix required:**
- [ ] Require 10+ characters with at least one digit or symbol
- [ ] Add `zxcvbn`-style password strength estimation
- [ ] Show a strength meter in the signup UI

### 5.4 No Account Lockout After Failed Login Attempts

The rate limiter allows 60 login attempts per minute per IP. An attacker from a single IP can try 3,600 passwords per hour against an account.

**Fix required:**
- [ ] Add per-account failed login tracking in Redis with exponential backoff (5 fails → 15 min lockout)
- [ ] Send an email alert to the user when an account is locked out
- [ ] Reduce the IP-level auth rate limit from 60/min to 10/min

### 5.5 Sensitive Data in Log Output

The `gemini_service.py` logs the full Gemini model URL including the API key in the query string on 503/404 errors (via `logger.warning(f"...{url}...")` in the loop). This leaks the API key to log aggregators.

**Fix required:**
- [ ] Strip the `?key=` query parameter from all log messages in `gemini_service.py`
- [ ] Add a log sanitizer filter that redacts any string matching `key=[A-Za-z0-9_-]{30,}`

---

## 6. Data Integrity & ML Reliability

### 6.1 ML Models Are Stored on the Local Filesystem — Not Portable

**File:** [`backend/app/ml/base.py`](backend/app/ml/base.py)

```python
MODELS_DIR = Path(__file__).parent.parent.parent / "models"
```

ML models (sklearn joblib files) are written to a local `models/` directory. In a Docker or Kubernetes deployment, this directory is ephemeral — models are **lost on container restart** unless mounted. The docker-compose mounts `model_data` volume, but the volume is never backed up.

**Fix required:**
- [ ] Add model storage to S3-compatible object storage (AWS S3, GCS, MinIO)
- [ ] Add model versioning — store `model_version` and `trained_at` alongside each file
- [ ] Add a startup task that downloads the latest model from object storage if the local file is missing

### 6.2 ARIMA Trend Model Has Convergence Failures

**File:** [`backend/app/ml/trend.py`](backend/app/ml/trend.py)

The pytest suite generates `ConvergenceWarning: Maximum Likelihood optimization failed to converge` from statsmodels ARIMA. The `FutureWarning` about `adfuller` indicates the API will break in statsmodels 0.16.

**Fix required:**
- [ ] Catch `ConvergenceWarning` and fall back to simpler linear trend when ARIMA fails
- [ ] Pin statsmodels version and add a warning to `requirements.txt` about the 0.16 API change
- [ ] Update `adfuller` call to use `result_object=True` now to avoid the future breaking change

### 6.3 Life Score Calculation Uses Hardcoded ₹1,000 Budget Reference

**File:** [`backend/app/services/briefing_service.py:360`](backend/app/services/briefing_service.py)

```python
f_sc = compute_finance_score(float(r.daily_spend), 1000.0)   # ← Hardcoded daily budget
```

This uses ₹1,000/day (₹30,000/month) as the finance score reference, independent of the user's actual budget setting. The life score's finance component is therefore meaningless for anyone spending in a different currency or with a different budget.

**Fix required:**
- [ ] Thread `user.monthly_budget / days_in_month` through all score calculations
- [ ] After implementing user budget settings (see §3.2), use the actual per-user budget here

### 6.4 Insight Engine Runs On Every Entry — No Deduplication

**File:** [`backend/app/ml/insight_engine.py`](backend/app/ml/insight_engine.py)

The insight engine generates new `Insight` rows every time an entry is submitted or updated. There is no check for whether an identical insight already exists for the same date. After a week of daily entries with similar patterns, the insights table fills with duplicate rows.

**Fix required:**
- [ ] Add a unique constraint on `(user_id, date, insight_type, title)` in the `insights` table
- [ ] Add a migration `010_add_insight_dedup_constraint.py`
- [ ] Delete existing insights for the date before regenerating

### 6.5 Test Ordering Bug — 3 Integration Tests Fail in Full Suite

The backend integration tests `test_briefings_and_assistant_api.py` and `test_experiments_api.py` **pass individually** but fail when the full test suite runs sequentially. This indicates shared state contamination (likely a SQLite in-memory DB or a singleton being mutated by another test module).

**Fix required:**
- [ ] Isolate each test module with its own `pytest-asyncio` event loop fixture
- [ ] Add `pytest-randomly` to randomize test order and catch ordering dependencies
- [ ] Add `scope="function"` to all database fixtures to guarantee clean state per test

---

## 7. Mobile Native Integration Gaps

### 7.1 `react-native-health` Is Not in `package.json`

**File:** [`frontend/package.json`](frontend/package.json)

The iOS HealthKit integration is documented in the ROADMAP and there are `NSHealthShareUsageDescription` permissions in `app.json`, but `react-native-health` (the iOS HealthKit bridge) is **not listed as a dependency**. The service file `healthSyncService.ts` dynamically `require()`s it and falls back gracefully, so it doesn't crash — but HealthKit sync **never actually works on iOS**.

**Fix required:**
- [ ] Add `react-native-health` to `package.json` dependencies
- [ ] Add the Expo config plugin declaration in `app.json`
- [ ] Build a development build (not Expo Go) to test native module linking
- [ ] Write an integration test on a physical iPhone to verify HealthKit data flows through

### 7.2 SMS Permission Grant Flow Is Not Implemented

The Android `READ_SMS` permission is declared in `app.json` and the SMS parser service exists, but there is no runtime permission request flow in the UI. Android 6+ requires explicit runtime permission grants — the user will never be asked.

**Fix required:**
- [ ] Add `expo-permissions` (or `expo-modules-core` permission API) to request `READ_SMS` at runtime
- [ ] Show a permission rationale sheet explaining why SMS access is needed (privacy-first framing)
- [ ] Handle permission denial gracefully — disable SMS connector with explanation
- [ ] Android 11+ SMS restrictions (READ_SMS is a restricted permission requiring Play Store approval) must be addressed in Play Store submission

### 7.3 `expo-av` Audio Recording Requires a Development Build

The voice recording UI uses `expo-av` for audio capture. This native API **does not work in Expo Go**. The app's README instructs users to scan a QR code with Expo Go, which means the voice feature is completely inaccessible during development without a custom development build.

**Fix required:**
- [ ] Document this limitation prominently in `README.md` and the voice feature UI
- [ ] Add a development build workflow: `eas build --profile development --platform android`
- [ ] Add a web-compatible fallback using the browser's `MediaRecorder` API for the web platform

### 7.4 Background Sync Scheduler Is a `setInterval` That Dies With the App

**File:** [`frontend/src/services/healthSyncService.ts`](frontend/src/services/healthSyncService.ts)

The background sync is implemented as a JavaScript `setInterval` or `setTimeout`. On iOS and Android, background JavaScript execution is killed by the OS after ~30 seconds when the app is backgrounded.

**Fix required:**
- [ ] Implement background fetch using `expo-background-fetch` and `expo-task-manager`
- [ ] Register a background task that syncs health data when the OS grants background time
- [ ] On iOS, request `UIBackgroundModes: ["fetch"]` in `app.json`

### 7.5 Offline SQLite Outbox Uses AsyncStorage as Fallback on Web

**File:** [`frontend/src/services/offlineSyncService.ts`](frontend/src/services/offlineSyncService.ts)

The offline outbox uses `expo-sqlite` on native and `AsyncStorage` on web. `AsyncStorage` has a default 6MB storage limit on some browsers, is not durable (can be cleared by the browser), and is synchronous-API-wrapped in async promises. For a user with weeks of queued mutations, this will silently fail.

**Fix required:**
- [ ] Use `IndexedDB` (via `idb` library) as the web storage backend
- [ ] Add a storage quota check before writing to the outbox
- [ ] Add a visual indicator in the UI when the outbox has pending mutations

---

## 8. Missing Onboarding & First-Run Experience

- [ ] **Welcome screen** with LifeLens value proposition (not just a login form)
- [ ] **Permissions onboarding flow**: Health, Microphone, SMS — explain why before requesting
- [ ] **Budget setup step** during registration (see §3.2)
- [ ] **Timezone selection** — the `User.timezone` field exists but is never set during registration; it defaults to `"UTC"` which makes all bedtime analysis wrong for non-UTC users
- [ ] **Demo data toggle** — ability to load the 35-day seed data from within the app for first-time users who want to explore before committing to logging
- [ ] **Empty state illustrations** for all screens: Dashboard, Insights, Experiments, Analytics
- [ ] **Daily reminder setup** — ask user what time they want to log their daily entry
- [ ] **Goal setting** — sleep target hours, step goal, budget — feeds into personalized insights

---

## 9. Notification & Engagement Layer

The app has zero push notification infrastructure. This is a **major engagement gap** — the core product loop (morning briefing, experiment reminders, risk alerts) requires timely notifications to be meaningful.

### 9.1 Push Notifications

- [ ] Integrate `expo-notifications` with `expo-push-token` registration
- [ ] Store push tokens in the database (`user_push_tokens` table)
- [ ] Add Celery tasks to send:
  - **Morning briefing notification** at the user's preferred wake time
  - **Daily entry reminder** at the user's configured logging time
  - **Experiment check-in reminder** when an active experiment exists
  - **Budget alert** when spending crosses 80% and 100% of monthly budget
  - **Risk alert** when workout skip risk or circadian drift hits `HIGH`

### 9.2 In-App Notification Bell

- [ ] The `unreadAlertCount` state exists in `home.tsx` but the alerts system only reads from ML `Insight` rows
- [ ] Add a notifications center screen that shows all unread insights + push notification history
- [ ] Add `is_read` to `Insight` model (exists) and a `PATCH /api/analytics/insights/{id}/read` endpoint (missing)
- [ ] Add a `GET /api/analytics/insights/unread-count` endpoint

### 9.3 Weekly Review Push

- [ ] Send a Sunday evening push: "Your weekly LifeLens review is ready"
- [ ] Deep-link the notification directly to the Weekly Story modal

---

## 10. Monetization & Distribution

### 10.1 No Privacy Policy or Terms of Service

The app collects health data, SMS content (financial), microphone audio, and behavioral patterns. It **cannot legally be submitted to the App Store or Play Store** without:
- [ ] A hosted Privacy Policy URL (required by Apple and Google)
- [ ] Terms of Service URL
- [ ] Data retention and deletion policy
- [ ] GDPR/DPDP Act compliance statement (Indian users)
- [ ] CCPA notice (US users)

### 10.2 No User Data Export (GDPR Right of Access)

Under GDPR and India's DPDP Act 2023, users have the right to export all their data.

- [ ] Add `GET /api/auth/data-export` endpoint that returns a ZIP with:
  - All daily entries as CSV
  - All financial transactions as CSV  
  - All chat history as JSON
  - All experiment data as JSON
  - All insights as JSON
- [ ] Show "Download My Data" button in Settings screen
- [ ] The export should be async (Celery task) with an email delivery for large datasets

### 10.3 App Store Metadata

- [ ] App name, subtitle, description, keywords for App Store / Play Store
- [ ] Screenshots for all device sizes (iPhone 6.7", iPhone 6.1", iPad, Pixel 7)
- [ ] App Store categories: Health & Fitness (primary), Productivity (secondary)
- [ ] Age rating: 17+ (financial data, mental health adjacent)
- [ ] Content advisory: no medical claims in store listing text

---

## 11. Documentation & Operational Gaps

### 11.1 `README.md` Has a Wrong Model Name

**File:** [`README.md:70`](README.md)

```
LLM_MODEL=gemini-3.1-flash-lite
```

**File:** [`backend/app/config.py:47`](backend/app/config.py)

```python
LLM_MODEL: str = "gemini-3.5-flash-lite"
```

**File:** [`backend/app/services/gemini_service.py:27`](backend/app/services/gemini_service.py)

```python
DEFAULT_MODEL = "gemini-3.5-flash-lite"
```

The README documents `gemini-3.1-flash-lite` but the code uses `gemini-3.5-flash-lite`. Neither model identifier is correct for the current Gemini API — the model names as of late 2026 are `gemini-1.5-flash`, `gemini-1.5-pro`, `gemini-2.0-flash`. The fallback logic tries non-existent model names.

- [ ] Update all model name references to real, available Gemini API model identifiers
- [ ] Add a startup check: call `GET https://generativelanguage.googleapis.com/v1beta/models?key=...` and validate the configured model exists

### 11.2 No Runbook for Production Incidents

- [ ] Write an ops runbook: how to restart services, check Celery worker health, roll back a migration
- [ ] Add a `CONTRIBUTING.md` with branch naming and PR checklist
- [ ] Add `.env.example` for the frontend (only `LifeLens-AI/.env.example` exists, not `frontend/.env.example`)

### 11.3 Docker Compose Has No `.env` Validation

The `docker-compose.yml` uses `${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}` correctly for mandatory secrets, but `GEMINI_API_KEY` and `OPENAI_API_KEY` are optional (`:-`). There is no documentation of what happens without them (voice fails silently, chat falls back to deterministic synthesis).

- [ ] Add a `docker-compose.override.yml.example` with all variables documented
- [ ] Add a startup banner that lists which AI features are enabled vs degraded based on configured keys

---

## 12. Test Quality Issues

### 12.1 Backend Tests Share SQLite State Across Modules

The 3 failing integration tests reveal that the test database is leaking state between test modules when run in the full suite. This creates non-deterministic failures that only appear in CI.

- [ ] Add `pytest-xdist` for parallel, isolated test execution
- [ ] Add a `conftest.py` module-level fixture that explicitly drops and recreates tables

### 12.2 Frontend Tests Are Unit Tests Only — No E2E Tests

All 262 frontend tests are Node.js unit tests (`.test.mjs`) that mock API calls. There are no:
- Expo/React Native component render tests (no `@testing-library/react-native`)
- End-to-end tests (Detox, Maestro, or Playwright for web)
- API integration tests that test the full frontend → backend round trip

- [ ] Add `@testing-library/react-native` and write component tests for the 5 core screens
- [ ] Add Maestro or Detox E2E tests for the critical happy path: register → log entry → view dashboard → chat with AI

### 12.3 No Load / Performance Tests

- [ ] Add `locust` or `k6` load tests for the most expensive endpoints: `/api/analytics/dashboard`, `/api/assistant/chat`, `/api/analytics/correlations`
- [ ] Define SLA targets: `p99 < 500ms` for dashboard, `p99 < 3s` for chat

---

## 13. Priority Matrix

| Priority | Item | Effort | Impact |
|---|---|---|---|
| 🔴 P0 | Email delivery for password reset | Medium | Breaks core auth flow |
| 🔴 P0 | CORS wildcard in production | Low | Critical security vulnerability |
| 🔴 P0 | `full_pipeline_for_all_users` task missing | Low | Celery beat crashes daily |
| 🔴 P0 | `react-native-health` missing dependency | Low | iOS Health sync never works |
| 🔴 P0 | Onboarding flow + empty state UX | High | Zero usability for new users |
| 🔴 P0 | Privacy Policy + ToS (legal requirement) | Medium | Cannot ship to stores |
| 🟠 P1 | Token refresh endpoint + interceptor | Medium | Forced logout every 7 days |
| 🟠 P1 | User-configurable budget | Medium | Finance features meaningless |
| 🟠 P1 | Timezone set during registration | Low | All time-based analysis is wrong |
| 🟠 P1 | Account lockout after failed logins | Low | Brute force vulnerability |
| 🟠 P1 | Push notifications (morning briefing) | High | Core engagement loop broken |
| 🟠 P1 | EAS build + App Store submission | Medium | App cannot be distributed |
| 🟠 P1 | Redis async client | Medium | Blocks event loop on every request |
| 🟡 P2 | Fix ARIMA convergence warnings | Low | ML output unreliable |
| 🟡 P2 | Insight deduplication constraint | Low | Insight table bloat |
| 🟡 P2 | Fix API key leak in Gemini logs | Low | Security hygiene |
| 🟡 P2 | Background fetch (expo-task-manager) | Medium | Sync stops when app backgrounds |
| 🟡 P2 | User data export (GDPR) | Medium | Legal compliance |
| 🟡 P2 | Fix test ordering bug in full suite | Low | CI reliability |
| 🟡 P2 | Sentry error tracking | Low | Ops visibility |
| 🟢 P3 | SMS runtime permission flow | Medium | Financial tracking on Android |
| 🟢 P3 | Development build documentation | Low | Developer experience |
| 🟢 P3 | Load testing | Medium | Unknown capacity ceiling |
| 🟢 P3 | E2E tests (Maestro/Detox) | High | Regression safety net |
| 🟢 P3 | App Store screenshots + metadata | Medium | Store listing |

---

## Quick Start Minimum Viable Launch Checklist

Before this app can be handed to a single real user:

```
[ ] 1. Email provider integrated → password reset works in production
[ ] 2. CORS restricted to actual production domains
[ ] 3. full_pipeline_for_all_users Celery task implemented
[ ] 4. Onboarding flow (3 screens minimum) + empty state
[ ] 5. User budget configuration (settings screen + DB field)
[ ] 6. Timezone collected at registration
[ ] 7. Privacy Policy and Terms of Service live at a URL
[ ] 8. EAS build configured and a TestFlight/internal track build working
[ ] 9. Push notification for daily entry reminder
[ ] 10. Token refresh endpoint + 401 interceptor in frontend
```

None of the above requires changing any of the excellent ML, analytics, or AI architecture. These are all infrastructure and UX gaps around an otherwise solid core.
