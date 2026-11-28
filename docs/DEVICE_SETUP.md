how to connect and run 
# 1. Kill the ADB server to start fresh
adb kill-server
adb start-server

# 2. Pair the device (look at your phone's screen for the IP, Port, and 6-digit code)
# Example: adb pair 192.168.1.34:39273
adb pair <IP>:<PORT>

# 3. Connect to the device (this port is DIFFERENT from the pairing port, check your phone's "IP address & Port" section)
# Example: adb connect 192.168.1.34:41234
adb connect <IP>:<PORT>

# 4. Verify it's connected
adb devices

cd /home/dheeraj/Code/actualproject/LifeLens-AI/mobile/LifeLensApp/android

# Clean previous failed builds
./gradlew clean

# Build the APK
./gradlew assembleDebug


cd /home/dheeraj/Code/actualproject/LifeLens-AI/mobile/LifeLensApp

# Install the APK to your wirelessly connected phone
adb install android/app/build/outputs/apk/debug/app-debug.apk

# Start the Metro Bundler
npx react-native start
```

---

## EAS Development Build Workflow (Native Modules)

Native integrations (`expo-av` voice recording, `react-native-health` iOS HealthKit, `react-native-health-connect`, Android `READ_SMS`, and `expo-background-fetch`) **require a custom Development Build** and will not function in Expo Go.

```bash
cd frontend
# Android internal APK development build
npm run build:dev:android   # eas build --profile development --platform android

# iOS simulator/device development build
npm run build:dev:ios       # eas build --profile development --platform ios
```

---

## Physical iPhone HealthKit Verification Checklist

1. Build and install the iOS development client (`eas build --profile development --platform ios` with `simulator: false` or Xcode on macOS).
2. Open **Settings → Connectors Hub → Apple Health**.
3. Tap **Sync Now** and approve all HealthKit read categories (`StepCount`, `SleepAnalysis`, `ActiveEnergyBurned`, `AppleExerciseTime`, `RestingHeartRate`).
4. Confirm the backend receives `POST /api/ingestion/health/batch` with `source: "APPLE_HEALTH"`.

---

## Google Play Store `READ_SMS` Compliance (Android 11+)

`android.permission.READ_SMS` is a **Google Play restricted permission**. Before submitting a production Android App Bundle:
1. Complete the **Permissions Declaration Form** in Google Play Console under *App content → SMS and Call Log permissions*.
2. Declare **Financial transaction parsing (on-device expense tracking)** or remove `READ_SMS` from `app.json` if distributing without Play Store SMS approval.
3. Users who decline `READ_SMS` in the in-app privacy rationale sheet automatically fall back to **CSV Bank Statement** or **Fintech Webhook** ingestion.
