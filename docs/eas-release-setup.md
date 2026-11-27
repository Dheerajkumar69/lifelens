# EAS Build, Signing & Store Release Setup

LifeLens uses **Expo Application Services (EAS)** and **GitHub Actions** ([`.github/workflows/build.yml`](../.github/workflows/build.yml)) for automated testing, native builds, OTA updates, and App Store / Google Play submissions.

## 1. Configured Files

- [`frontend/eas.json`](../frontend/eas.json): Defines `development` (dev client), `preview` (internal APK / ad-hoc iOS), and `production` (Play Store AAB / App Store IPA with `autoIncrement`) profiles, each bound to a matching OTA `channel`, plus `submit.production`.
- [`frontend/app.json`](../frontend/app.json): Configures `ios.bundleIdentifier` (`ai.lifelens.app`), `android.package` (`ai.lifelens.app`), `runtimeVersion` (`policy: "appVersion"`), and `updates.url` (`https://u.expo.dev/692739d0-4df3-424d-8dcf-b450bfccebc7`).
- [`frontend/android/app/src/main/AndroidManifest.xml`](../frontend/android/app/src/main/AndroidManifest.xml) & [`strings.xml`](../frontend/android/app/src/main/res/values/strings.xml): Synchronized for `expo-updates` (`ENABLED=true`).

## 2. One-Time Signing Setup (Android Keystore & iOS Certificates)

Signing credentials are managed remotely on EAS servers and are **never** committed to git. Run these once from `frontend/`:

```bash
cd frontend
npx eas-cli login
```

### Android Keystore
```bash
npx eas-cli credentials -p android
```
Select **production** → **Keystore: Manage everything needed to build your project** → **Set up a new keystore** (EAS generates and stores the upload keystore securely).

### iOS Distribution Certificate & Provisioning Profile
```bash
npx eas-cli credentials -p ios
```
Sign in with your Apple Developer account (`ai.lifelens.app` Bundle ID) and let EAS generate and manage the distribution certificate and provisioning profile.

## 3. GitHub Actions CI/CD (`test → build → submit`)

Add the following secrets in **GitHub Repository → Settings → Secrets and variables → Actions**:

| Secret / Variable | Type | Purpose |
|---|---|---|
| `EXPO_TOKEN` | Secret | Expo access token for `eas build`, `eas submit`, and `eas update` |
| `EAS_ENABLED` | Variable (optional) | Set to `true` to trigger `eas-build` automatically on every push to `main`/`master` |

For fully unattended `eas submit` in CI:
- **Android**: Upload your Google Play Service Account JSON key in `eas credentials -p android` (or set `submit.production.android.serviceAccountKeyPath`).
- **iOS**: Configure an App Store Connect API Key in `eas credentials -p ios`.

### Triggering Builds & Releases
- **Pull Requests / Pushes**: Always run `backend-ci`, `frontend-ci`, and `build-web`.
- **Manual Dispatch (`workflow_dispatch`)**: Choose `eas_profile` (`development` | `preview` | `production`), `eas_platform` (`all` | `android` | `ios`), `submit_to_store`, or `publish_ota_update`.
- **Release Tags (`v*`, e.g. `v1.0.1`)**: Automatically runs `backend-ci` + `frontend-ci` → `eas-build` (`production`) → `eas-submit`.
