import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  TextInput,
  Alert,
  StatusBar,
  Platform,
  Animated,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { CONFIG } from '@/src/config';
import { authApi, entriesApi } from '@/src/services/api';
import { getCurrencySymbol } from '@/src/utils/currency';
import type { DailyEntry, DailyEntryCreate } from '@/src/types/api.types';
import { calculateEstimatedLifeScore } from '@/src/utils/lifeScore';
import {
  DAILY_ENTRY_BOUNDS,
  validateDailyEntryForm,
  type DailyEntryFormValues,
} from '@/src/utils/entryValidation';
import { NumberStepper } from '@/src/components/entry/NumberStepper';
import { StarRating } from '@/src/components/entry/StarRating';
import { MoodSlider } from '@/src/components/entry/MoodSlider';
import { LiveScoreCard } from '@/src/components/entry/LiveScoreCard';
import { Button } from '@/src/components/ui';

const SPEND_CATEGORIES = [
  'Food & Dining',
  'Groceries',
  'Transport',
  'Shopping',
  'Entertainment',
  'Health',
  'Utilities',
  'Work & Tools',
  'Other',
];

function getFormattedDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export default function NewEntryScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ date?: string }>();

  // Date selection (default today, or param from Dashboard)
  const todayStr = useMemo(() => getFormattedDate(new Date()), []);
  const yesterdayStr = useMemo(() => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return getFormattedDate(yesterday);
  }, []);

  const [date, setDate] = useState(() =>
    typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayStr
  );

  useEffect(() => {
    if (typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      setDate(params.date);
    }
  }, [params.date]);

  // Sleep
  const [sleepHours, setSleepHours] = useState(7.5);
  const [sleepQuality, setSleepQuality] = useState(4);
  const [sleepBedtime, setSleepBedtime] = useState('23:00');
  const [restingHeartRate, setRestingHeartRate] = useState(65);

  // Digital
  const [screenTimeHours, setScreenTimeHours] = useState(5.0);
  const [socialMediaHours, setSocialMediaHours] = useState(1.5);
  const [unlockCount, setUnlockCount] = useState(45);

  // Health
  const [steps, setSteps] = useState(8500);
  const [activeMinutes, setActiveMinutes] = useState(45);
  const [caloriesBurned, setCaloriesBurned] = useState(400);

  // Productivity
  const [deepWorkHours, setDeepWorkHours] = useState(4.0);
  const [tasksCompleted, setTasksCompleted] = useState(6);

  // Finance
  const [dailySpend, setDailySpend] = useState(35.0);
  const [spendCategory, setSpendCategory] = useState<string>('Food & Dining');

  // Subjective
  const [moodScore, setMoodScore] = useState(7);
  const [energyLevel, setEnergyLevel] = useState(4);
  const [notes, setNotes] = useState('');

  // UI state
  const [submitting, setSubmitting] = useState(false);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [existingEntry, setExistingEntry] = useState<DailyEntry | null>(null);
  const [prefilledFromYesterday, setPrefilledFromYesterday] = useState(false);
  const [hasEditedCategory, setHasEditedCategory] = useState(false);
  const hasEditedCategoryRef = useRef(false);
  const [hasSubmittedOnce, setHasSubmittedOnce] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [conflictVisible, setConflictVisible] = useState(false);
  const [pendingPayload, setPendingPayload] = useState<DailyEntryCreate | null>(null);
  const [successInfo, setSuccessInfo] = useState<{ mode: 'created' | 'updated'; score: number } | null>(null);
  const [userCurrency, setUserCurrency] = useState<string>('INR');

  const successScale = useRef(new Animated.Value(0.7)).current;
  const successOpacity = useRef(new Animated.Value(0)).current;
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    authApi
      .me()
      .then((u) => {
        if (u?.currency) setUserCurrency(u.currency);
      })
      .catch(() => {});
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const populateFromEntry = useCallback((entry: DailyEntry) => {
    setSleepHours(entry.sleep_hours);
    setSleepQuality(entry.sleep_quality);
    setSleepBedtime(entry.sleep_bedtime || '23:00');
    setRestingHeartRate(entry.resting_heart_rate ?? 65);
    setScreenTimeHours(entry.screen_time_hours);
    setSocialMediaHours(entry.social_media_hours ?? 0);
    setUnlockCount(entry.unlock_count ?? 45);
    setSteps(entry.steps);
    setActiveMinutes(entry.active_minutes ?? 45);
    setCaloriesBurned(entry.calories_burned ?? 400);
    setDeepWorkHours(entry.deep_work_hours);
    setTasksCompleted(entry.tasks_completed ?? 6);
    setDailySpend(entry.daily_spend);
    if (entry.spend_category && SPEND_CATEGORIES.includes(entry.spend_category)) {
      setSpendCategory(entry.spend_category);
    }
    setMoodScore(entry.mood_score ?? 7);
    setEnergyLevel(entry.energy_level ?? 4);
    setNotes(entry.notes ?? '');
    setIsEditingExisting(true);
    setExistingEntry(entry);
    setFieldErrors({});
  }, []);

  // Check for existing entry on selected date + pre-fill spend_category from yesterday
  useEffect(() => {
    let cancelled = false;
    setIsEditingExisting(false);
    setExistingEntry(null);
    setPrefilledFromYesterday(false);

    (async () => {
      try {
        const existing = await entriesApi.getByDate(date);
        if (!cancelled && existing) {
          setExistingEntry(existing);
        }
      } catch {
        // No existing entry for selected date (404) or offline — check yesterday for pre-fill
        if (!cancelled && date === todayStr && !hasEditedCategoryRef.current) {
          try {
            const yesterdayEntry = await entriesApi.getByDate(yesterdayStr);
            if (
              !cancelled &&
              yesterdayEntry?.spend_category &&
              SPEND_CATEGORIES.includes(yesterdayEntry.spend_category)
            ) {
              setSpendCategory(yesterdayEntry.spend_category);
              setPrefilledFromYesterday(true);
            }
          } catch {
            // Yesterday entry not found or offline; keep default
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [date, todayStr, yesterdayStr]);

  const currentFormValues: DailyEntryFormValues = useMemo(
    () => ({
      date,
      todayStr,
      sleep_hours: sleepHours,
      sleep_quality: sleepQuality,
      sleep_bedtime: sleepBedtime.trim() || null,
      resting_heart_rate: restingHeartRate > 0 ? restingHeartRate : null,
      screen_time_hours: screenTimeHours,
      social_media_hours: socialMediaHours,
      unlock_count: unlockCount >= 0 ? unlockCount : null,
      steps,
      active_minutes: activeMinutes,
      calories_burned: caloriesBurned,
      deep_work_hours: deepWorkHours,
      tasks_completed: tasksCompleted,
      daily_spend: dailySpend,
      mood_score: moodScore,
      energy_level: energyLevel,
      notes,
    }),
    [
      date,
      todayStr,
      sleepHours,
      sleepQuality,
      sleepBedtime,
      restingHeartRate,
      screenTimeHours,
      socialMediaHours,
      unlockCount,
      steps,
      activeMinutes,
      caloriesBurned,
      deepWorkHours,
      tasksCompleted,
      dailySpend,
      moodScore,
      energyLevel,
      notes,
    ]
  );

  // Live re-validation after user has attempted submit or when values go out of range
  useEffect(() => {
    const result = validateDailyEntryForm(currentFormValues);
    if (hasSubmittedOnce) {
      setFieldErrors(result.errors);
    } else {
      // Surface out-of-range errors immediately if user typed an invalid number
      const rangeKeys = [
        'sleep_hours',
        'steps',
        'mood_score',
        'social_media_hours',
        'screen_time_hours',
        'deep_work_hours',
        'sleep_bedtime',
        'resting_heart_rate',
      ];
      const immediate: Record<string, string> = {};
      for (const k of rangeKeys) {
        if (result.errors[k]) immediate[k] = result.errors[k];
      }
      setFieldErrors(immediate);
    }
  }, [currentFormValues, hasSubmittedOnce]);

  // Live Life Score Calculation
  const estimatedScore = useMemo(() => {
    return calculateEstimatedLifeScore({
      sleep_hours: sleepHours,
      sleep_quality: sleepQuality,
      screen_time_hours: screenTimeHours,
      steps,
      active_minutes: activeMinutes,
      deep_work_hours: deepWorkHours,
      tasks_completed: tasksCompleted,
      daily_spend: dailySpend,
      mood_score: moodScore,
    });
  }, [
    sleepHours,
    sleepQuality,
    screenTimeHours,
    steps,
    activeMinutes,
    deepWorkHours,
    tasksCompleted,
    dailySpend,
    moodScore,
  ]);

  const triggerSuccessAndRedirect = useCallback(
    (mode: 'created' | 'updated') => {
      setSuccessInfo({ mode, score: Math.round(estimatedScore.life_score) });
      successScale.setValue(0.7);
      successOpacity.setValue(0);
      const useNativeDriver = Platform.OS !== 'web';
      Animated.parallel([
        Animated.spring(successScale, {
          toValue: 1,
          friction: 6,
          tension: 70,
          useNativeDriver,
        }),
        Animated.timing(successOpacity, {
          toValue: 1,
          duration: 240,
          useNativeDriver,
        }),
      ]).start();

      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
      redirectTimerRef.current = setTimeout(() => {
        setSuccessInfo(null);
        router.replace('/(tabs)/home');
      }, 1500);
    },
    [estimatedScore.life_score, successOpacity, successScale]
  );

  const buildPayload = (): DailyEntryCreate => ({
    date,
    sleep_hours: sleepHours,
    sleep_quality: sleepQuality,
    sleep_bedtime: sleepBedtime.trim() || null,
    resting_heart_rate: restingHeartRate > 0 ? restingHeartRate : null,
    screen_time_hours: screenTimeHours,
    social_media_hours: socialMediaHours,
    unlock_count: unlockCount >= 0 ? unlockCount : null,
    steps,
    active_minutes: activeMinutes,
    calories_burned: caloriesBurned,
    deep_work_hours: deepWorkHours,
    tasks_completed: tasksCompleted,
    daily_spend: dailySpend,
    spend_category: spendCategory,
    mood_score: moodScore,
    energy_level: energyLevel,
    notes: notes.trim() || null,
  });

  const handleLoadExistingEntry = async () => {
    setConflictVisible(false);
    if (existingEntry) {
      populateFromEntry(existingEntry);
      return;
    }
    try {
      const fetched = await entriesApi.getByDate(date);
      populateFromEntry(fetched);
    } catch {
      Alert.alert('Error', `Could not load existing entry for ${date}.`);
    }
  };

  const handleOverwriteExisting = async () => {
    const payload = pendingPayload ?? buildPayload();
    setConflictVisible(false);
    setSubmitting(true);
    try {
      await entriesApi.update(date, payload);
      triggerSuccessAndRedirect('updated');
    } catch (updateErr) {
      const uMsg = updateErr instanceof Error ? updateErr.message : 'Update failed.';
      Alert.alert('Update Failed', uMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    setHasSubmittedOnce(true);
    const validation = validateDailyEntryForm(currentFormValues);
    setFieldErrors(validation.errors);

    if (!validation.valid) {
      const firstError = Object.values(validation.errors)[0];
      Alert.alert('Please Check Your Entry', firstError);
      return;
    }

    const payload = buildPayload();
    setSubmitting(true);
    try {
      if (isEditingExisting) {
        await entriesApi.update(date, payload);
        triggerSuccessAndRedirect('updated');
      } else {
        await entriesApi.create(payload);
        triggerSuccessAndRedirect('created');
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const isNetwork =
        errMsg.includes('Network') ||
        errMsg.includes('Failed to fetch') ||
        errMsg.includes('fetch failed') ||
        errMsg.includes('timeout') ||
        errMsg.includes('ECONNREFUSED');

      if (isNetwork) {
        Alert.alert(
          'Backend Not Running',
          `Without backend, no entry.\n\nCould not save daily log to the backend server at ${CONFIG.API_URL}.\n\nPlease ensure the backend is running.`
        );
      } else if (errMsg.includes('409') || errMsg.toLowerCase().includes('already exists')) {
        setPendingPayload(payload);
        setConflictVisible(true);
      } else {
        Alert.alert('Save Failed', errMsg || 'Could not save entry. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, 20),
          paddingBottom: 140,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Log Daily Life</Text>
          <Text style={styles.headerSubtitle}>
            Track your habits, evaluate your metrics, and build self-awareness
          </Text>
        </View>

        {/* Date Selector Row */}
        <View style={styles.dateSelectorContainer}>
          <Text style={styles.sectionHeader}>LOGGING DATE</Text>
          <View style={styles.datePillsRow}>
            <Pressable
              onPress={() => setDate(todayStr)}
              style={[styles.datePill, date === todayStr && styles.datePillActive]}
              accessibilityRole="button"
              accessibilityLabel={`Select today's date ${todayStr}`}
              accessibilityState={{ selected: date === todayStr }}
            >
              <Ionicons
                name="today"
                size={16}
                color={date === todayStr ? '#FFFFFF' : colors.primaryText}
              />
              <Text style={[styles.datePillText, date === todayStr && styles.datePillTextActive]}>
                Today ({todayStr})
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setDate(yesterdayStr)}
              style={[styles.datePill, date === yesterdayStr && styles.datePillActive]}
              accessibilityRole="button"
              accessibilityLabel={`Select yesterday's date ${yesterdayStr}`}
              accessibilityState={{ selected: date === yesterdayStr }}
            >
              <Ionicons
                name="time"
                size={16}
                color={date === yesterdayStr ? '#FFFFFF' : colors.primaryText}
              />
              <Text
                style={[styles.datePillText, date === yesterdayStr && styles.datePillTextActive]}
              >
                Yesterday
              </Text>
            </Pressable>
          </View>
          {fieldErrors.date ? <Text style={styles.inlineError}>{fieldErrors.date}</Text> : null}

          {existingEntry && !isEditingExisting ? (
            <View style={styles.existingBanner}>
              <View style={styles.existingBannerContent}>
                <Ionicons name="information-circle" size={18} color="#9A3412" />
                <Text style={styles.existingBannerText}>
                  An entry for {date} already exists.
                </Text>
              </View>
              <Pressable
                style={styles.existingBannerBtn}
                onPress={handleLoadExistingEntry}
                accessibilityRole="button"
                accessibilityLabel="Load and edit existing entry"
              >
                <Text style={styles.existingBannerBtnText}>Load & Edit</Text>
              </Pressable>
            </View>
          ) : null}

          {isEditingExisting ? (
            <View style={styles.editingBanner}>
              <Ionicons name="create-outline" size={16} color="#15803D" />
              <Text style={styles.editingBannerText}>
                Editing existing entry for {date}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Live Score Preview */}
        <View style={styles.previewContainer}>
          <LiveScoreCard breakdown={estimatedScore} />
        </View>

        {/* SECTION 1: SLEEP */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#F3EDF9' }]}>
              <Ionicons name="moon" size={18} color="#7C3AED" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Sleep & Recovery</Text>
              <Text style={styles.sectionDesc}>30% contribution to Life Score</Text>
            </View>
          </View>

          <View style={styles.card}>
            <NumberStepper
              label="Sleep Duration"
              value={sleepHours}
              min={DAILY_ENTRY_BOUNDS.sleep_hours.min}
              max={DAILY_ENTRY_BOUNDS.sleep_hours.max}
              step={0.5}
              unit="hrs"
              onChange={setSleepHours}
              helperText="Target: 7–9 hrs (0–24)"
              error={fieldErrors.sleep_hours}
            />

            <StarRating
              label="Sleep Quality"
              value={sleepQuality}
              onChange={setSleepQuality}
              labels={{
                1: 'Poor / Restless',
                2: 'Light / Interrupted',
                3: 'Moderate',
                4: 'Restful',
                5: 'Deep / Optimal',
              }}
            />

            <View style={styles.bedtimeRow}>
              <Text style={styles.inputLabel}>Bedtime (HH:MM)</Text>
              <TextInput
                style={[styles.timeInput, fieldErrors.sleep_bedtime ? styles.inputErrorBorder : null]}
                value={sleepBedtime}
                onChangeText={setSleepBedtime}
                placeholder="23:00"
                placeholderTextColor={colors.textMuted}
                maxLength={5}
              />
            </View>
            {fieldErrors.sleep_bedtime ? (
              <Text style={styles.inlineError}>{fieldErrors.sleep_bedtime}</Text>
            ) : null}

            <NumberStepper
              label="Resting Heart Rate"
              value={restingHeartRate}
              min={DAILY_ENTRY_BOUNDS.resting_heart_rate.min}
              max={DAILY_ENTRY_BOUNDS.resting_heart_rate.max}
              step={1}
              unit="bpm"
              onChange={setRestingHeartRate}
              helperText="Resting pulse on waking (normal: 50–80 bpm)"
              error={fieldErrors.resting_heart_rate}
            />
          </View>
        </View>

        {/* SECTION 2: DIGITAL */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#EFF5FA' }]}>
              <Ionicons name="phone-portrait-outline" size={18} color="#2563EB" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Digital & Distraction</Text>
              <Text style={styles.sectionDesc}>Tracks focus drain & attention limits</Text>
            </View>
          </View>

          <View style={styles.card}>
            <NumberStepper
              label="Total Screen Time"
              value={screenTimeHours}
              min={DAILY_ENTRY_BOUNDS.screen_time_hours.min}
              max={DAILY_ENTRY_BOUNDS.screen_time_hours.max}
              step={0.5}
              unit="hrs"
              onChange={(val) => {
                setScreenTimeHours(val);
                if (socialMediaHours > val) setSocialMediaHours(val);
              }}
              error={fieldErrors.screen_time_hours}
            />

            <NumberStepper
              label="Social Media Usage"
              value={socialMediaHours}
              min={0}
              max={Math.max(0, Math.min(24, screenTimeHours))}
              step={0.5}
              unit="hrs"
              onChange={setSocialMediaHours}
              helperText={`Cannot exceed ${screenTimeHours} hrs`}
              error={fieldErrors.social_media_hours}
            />

            <NumberStepper
              label="Device Unlocks"
              value={unlockCount}
              min={0}
              max={DAILY_ENTRY_BOUNDS.unlock_count.max}
              step={5}
              unit="times"
              onChange={setUnlockCount}
              helperText="Phone pickups / unlocks today"
              error={fieldErrors.unlock_count}
            />
          </View>
        </View>

        {/* SECTION 3: HEALTH */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#EDF5DC' }]}>
              <Ionicons name="fitness" size={18} color="#15803D" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Physical Activity</Text>
              <Text style={styles.sectionDesc}>25% contribution to Life Score</Text>
            </View>
          </View>

          <View style={styles.card}>
            <NumberStepper
              label="Daily Steps"
              value={steps}
              min={DAILY_ENTRY_BOUNDS.steps.min}
              max={DAILY_ENTRY_BOUNDS.steps.max}
              step={500}
              unit="steps"
              onChange={setSteps}
              helperText="Target: 10,000 steps (0–100,000)"
              error={fieldErrors.steps}
            />

            <NumberStepper
              label="Active Workout Time"
              value={activeMinutes}
              min={0}
              max={DAILY_ENTRY_BOUNDS.active_minutes.max}
              step={5}
              unit="mins"
              onChange={setActiveMinutes}
              error={fieldErrors.active_minutes}
            />

            <NumberStepper
              label="Estimated Calories Burned"
              value={caloriesBurned}
              min={0}
              max={DAILY_ENTRY_BOUNDS.calories_burned.max}
              step={50}
              unit="kcal"
              onChange={setCaloriesBurned}
              error={fieldErrors.calories_burned}
            />
          </View>
        </View>

        {/* SECTION 4: PRODUCTIVITY */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#EAF0F6' }]}>
              <Ionicons name="briefcase" size={18} color="#2B6CB0" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Deep Work & Output</Text>
              <Text style={styles.sectionDesc}>25% contribution to Life Score</Text>
            </View>
          </View>

          <View style={styles.card}>
            <NumberStepper
              label="Deep Work Duration"
              value={deepWorkHours}
              min={DAILY_ENTRY_BOUNDS.deep_work_hours.min}
              max={DAILY_ENTRY_BOUNDS.deep_work_hours.max}
              step={0.5}
              unit="hrs"
              onChange={setDeepWorkHours}
              helperText="Uninterrupted high-focus hours"
              error={fieldErrors.deep_work_hours}
            />

            <NumberStepper
              label="Tasks Completed"
              value={tasksCompleted}
              min={0}
              max={DAILY_ENTRY_BOUNDS.tasks_completed.max}
              step={1}
              unit="tasks"
              onChange={setTasksCompleted}
              error={fieldErrors.tasks_completed}
            />
          </View>
        </View>

        {/* SECTION 5: FINANCE */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#FFF1E8' }]}>
              <Ionicons name="wallet" size={18} color="#C05621" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Financial Wellbeing</Text>
              <Text style={styles.sectionDesc}>20% contribution to Life Score</Text>
            </View>
          </View>

          <View style={styles.card}>
            <NumberStepper
              label="Total Daily Spend"
              value={dailySpend}
              min={0}
              max={1000000}
              step={5.0}
              isCurrency
              currencySymbol={getCurrencySymbol(userCurrency)}
              onChange={setDailySpend}
              error={fieldErrors.daily_spend}
            />

            <View style={styles.categoryLabelRow}>
              <Text style={styles.inputLabel}>Primary Spending Category</Text>
              {prefilledFromYesterday ? (
                <Text style={styles.prefillBadge}>Pre-filled from yesterday</Text>
              ) : null}
            </View>
            <View style={styles.categoryWrap}>
              {SPEND_CATEGORIES.map((cat) => {
                const isSelected = cat === spendCategory;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => {
                      setSpendCategory(cat);
                      hasEditedCategoryRef.current = true;
                      setHasEditedCategory(true);
                      setPrefilledFromYesterday(false);
                    }}
                    style={[styles.categoryPill, isSelected && styles.categoryPillSelected]}
                    accessibilityRole="button"
                    accessibilityLabel={`Spend category ${cat}`}
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text style={[styles.categoryText, isSelected && styles.categoryTextSelected]}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        {/* SECTION 6: SUBJECTIVE */}
        <View style={styles.section}>
          <View style={styles.sectionTitleRow}>
            <View style={[styles.sectionIconWrap, { backgroundColor: '#FCF6E5' }]}>
              <Ionicons name="heart" size={18} color="#D97706" />
            </View>
            <View>
              <Text style={styles.sectionTitle}>Mindset & Reflection</Text>
              <Text style={styles.sectionDesc}>Adjusts Life Score by up to ±5 pts</Text>
            </View>
          </View>

          <View style={styles.card}>
            <MoodSlider label="Mood State" value={moodScore} onChange={setMoodScore} />
            {fieldErrors.mood_score ? (
              <Text style={styles.inlineError}>{fieldErrors.mood_score}</Text>
            ) : null}

            <StarRating
              label="Energy Level"
              value={energyLevel}
              onChange={setEnergyLevel}
              labels={{
                1: 'Exhausted',
                2: 'Low',
                3: 'Moderate',
                4: 'High Energy',
                5: 'Peak Performance',
              }}
            />

            <View style={styles.notesContainer}>
              <View style={styles.notesLabelRow}>
                <Text style={styles.inputLabel}>Daily Reflection Notes</Text>
                <Text style={styles.charCount}>{notes.length}/1000</Text>
              </View>
              <TextInput
                style={styles.notesInput}
                multiline
                numberOfLines={3}
                placeholder="What went well today? What drained your energy?"
                placeholderTextColor={colors.textMuted}
                value={notes}
                onChangeText={(text) => {
                  if (text.length <= 1000) setNotes(text);
                }}
              />
            </View>
          </View>
        </View>

        {/* Submit Button */}
        <View style={styles.submitContainer}>
          <Button
            title={isEditingExisting ? 'Update Daily Entry' : 'Save Daily Entry'}
            onPress={handleSubmit}
            size="lg"
            variant="primary"
            loading={submitting}
            accessibilityLabel={isEditingExisting ? 'Update daily habit entry' : 'Save daily habit entry'}
          />
        </View>
      </ScrollView>

      {/* 409 Conflict Modal */}
      <Modal
        visible={conflictVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConflictVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.conflictCard}>
            <View style={styles.conflictIconCircle}>
              <Ionicons name="calendar-outline" size={26} color="#9A3412" />
            </View>
            <Text style={styles.conflictTitle}>Entry Already Exists</Text>
            <Text style={styles.conflictBody}>
              You already logged an entry for {date}. Would you like to load it into the form to
              edit, or overwrite it with these values?
            </Text>
            <Pressable
              style={styles.conflictPrimaryBtn}
              onPress={handleLoadExistingEntry}
              accessibilityRole="button"
            >
              <Text style={styles.conflictPrimaryText}>Load & Edit Existing Entry</Text>
            </Pressable>
            <Pressable
              style={styles.conflictSecondaryBtn}
              onPress={handleOverwriteExisting}
              accessibilityRole="button"
            >
              <Text style={styles.conflictSecondaryText}>Overwrite with Current Values</Text>
            </Pressable>
            <Pressable
              style={styles.conflictCancelBtn}
              onPress={() => setConflictVisible(false)}
              accessibilityRole="button"
            >
              <Text style={styles.conflictCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Animated Success Confirmation Overlay */}
      <Modal
        visible={successInfo !== null}
        transparent
        animationType="none"
        onRequestClose={() => {
          if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
          setSuccessInfo(null);
        }}
      >
        <View style={styles.modalOverlay}>
          <Animated.View
            style={[
              styles.successCard,
              {
                opacity: successOpacity,
                transform: [{ scale: successScale }],
              },
            ]}
          >
            <View style={styles.successIconCircle}>
              <Ionicons name="checkmark" size={34} color="#FFFFFF" />
            </View>
            <Text style={styles.successTitle}>
              {successInfo?.mode === 'updated' ? 'Entry Updated!' : 'Entry Saved!'}
            </Text>
            <Text style={styles.successSubtitle}>
              Estimated Life Score: {successInfo?.score ?? 0}/100
            </Text>
            <Text style={styles.successRedirectHint}>Redirecting to dashboard…</Text>
            <Pressable
              style={styles.successActionBtn}
              onPress={() => {
                if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
                setSuccessInfo(null);
                router.replace('/(tabs)/home');
              }}
              accessibilityRole="button"
            >
              <Text style={styles.successActionText}>View Dashboard Now</Text>
            </Pressable>
          </Animated.View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollView: {
    flex: 1,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    fontSize: 32,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  dateSelectorContainer: {
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: spacing.xs,
  },
  datePillsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  datePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  datePillActive: {
    backgroundColor: colors.darkButton,
    borderColor: colors.darkButton,
  },
  datePillText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.secondaryText,
  },
  datePillTextActive: {
    color: '#FFFFFF',
  },
  previewContainer: {
    paddingHorizontal: spacing.lg,
  },
  section: {
    marginBottom: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  sectionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryText,
  },
  sectionDesc: {
    fontSize: 12,
    color: colors.secondaryText,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
    marginBottom: spacing.xs,
  },
  bedtimeRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeInput: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.primaryText,
    fontSize: 15,
    fontWeight: '700',
    width: 90,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
  },
  categoryPillSelected: {
    backgroundColor: colors.darkButton,
    borderColor: colors.darkButton,
  },
  categoryText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.secondaryText,
  },
  categoryTextSelected: {
    color: '#FFFFFF',
  },
  notesContainer: {
    marginTop: spacing.sm,
  },
  notesLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  charCount: {
    fontSize: 11,
    color: colors.textMuted,
  },
  notesInput: {
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    color: colors.primaryText,
    fontSize: 14,
    minHeight: 70,
    textAlignVertical: 'top',
    marginTop: spacing.xs,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
  },
  submitContainer: {
    paddingHorizontal: spacing.lg,
    marginTop: spacing.sm,
  },
  inlineError: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.red,
    marginTop: 4,
  },
  inputErrorBorder: {
    borderColor: colors.red,
    backgroundColor: '#FFF5F5',
  },
  existingBanner: {
    marginTop: spacing.sm,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  existingBannerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flex: 1,
  },
  existingBannerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#9A3412',
    flex: 1,
  },
  existingBannerBtn: {
    backgroundColor: '#9A3412',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  existingBannerBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  editingBanner: {
    marginTop: spacing.sm,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  editingBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  categoryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  prefillBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: '#C05621',
    backgroundColor: '#FFF1E8',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(36, 36, 36, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  conflictCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  conflictIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FFF7ED',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  conflictTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primaryText,
    marginBottom: spacing.xs,
  },
  conflictBody: {
    fontSize: 13,
    color: colors.secondaryText,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: spacing.lg,
  },
  conflictPrimaryBtn: {
    width: '100%',
    backgroundColor: colors.darkButton,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  conflictPrimaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  conflictSecondaryBtn: {
    width: '100%',
    backgroundColor: colors.surfaceSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  conflictSecondaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  conflictCancelBtn: {
    paddingVertical: spacing.sm,
  },
  conflictCancelText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  successCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    padding: spacing.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  successIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#15803D',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  successTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.primaryText,
    marginBottom: 4,
  },
  successSubtitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
    marginBottom: 4,
  },
  successRedirectHint: {
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: spacing.md,
  },
  successActionBtn: {
    backgroundColor: colors.darkButton,
    borderRadius: radius.full,
    paddingHorizontal: spacing.xl,
    paddingVertical: 10,
  },
  successActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
