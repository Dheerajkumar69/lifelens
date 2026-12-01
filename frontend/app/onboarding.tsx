import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  TextInput,
  Switch,
  ActivityIndicator,
  Alert,
  StatusBar,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { authApi } from '@/src/services/api';
import {
  SUPPORTED_CURRENCIES,
  formatCurrency,
  getCurrencySymbol,
} from '@/src/utils/currency';
import { detectDeviceTimezone, filterTimezones } from '@/src/utils/timezone';
import {
  PERMISSION_ITEMS,
  requestHealthPermission,
  requestMicrophonePermission,
  requestSmsPermission,
  type OnboardingPermissionId,
  type PermissionOutcomeStatus,
} from '@/src/services/onboardingPermissions';

const TOTAL_STEPS = 5;
const REMINDER_PRESETS = ['19:00', '20:00', '21:00', '22:00'];
const SLEEP_PRESETS = [7.0, 7.5, 8.0, 8.5, 9.0];
const STEP_PRESETS = [6000, 8000, 10000, 12000];

const PILLARS = [
  {
    icon: 'moon' as const,
    color: '#7C3AED',
    bg: '#F3E8FF',
    title: 'Sleep & Recovery',
    desc: 'Track sleep duration, quality, and circadian drift in your local timezone.',
  },
  {
    icon: 'flash' as const,
    color: '#2563EB',
    bg: '#DBEAFE',
    title: 'Deep Work & Focus',
    desc: 'Discover which habits drive your peak cognitive output the next day.',
  },
  {
    icon: 'footsteps' as const,
    color: '#16A34A',
    bg: '#DCFCE7',
    title: 'Health & Movement',
    desc: 'Monitor daily steps, active minutes, and workout consistency.',
  },
  {
    icon: 'wallet' as const,
    color: '#C05621',
    bg: '#FFEAE0',
    title: 'Mindful Spending',
    desc: 'Compare daily outflow against your real monthly budget with overrun alerts.',
  },
];

export default function OnboardingScreen() {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  // Step 1: Permissions (Health, Microphone, SMS)
  const [permStatuses, setPermStatuses] = useState<
    Record<OnboardingPermissionId, { status: PermissionOutcomeStatus; message?: string }>
  >({
    health: { status: 'pending' },
    microphone: { status: 'pending' },
    sms: { status: 'pending' },
  });
  const [requestingPerm, setRequestingPerm] = useState<OnboardingPermissionId | null>(null);

  // Step 2: Timezone & Daily Reminder
  const [timezone, setTimezone] = useState(() => detectDeviceTimezone());
  const [tzSearch, setTzSearch] = useState('');
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [reminderTime, setReminderTime] = useState('21:00');

  // Step 3: Goals & Budget
  const [sleepTarget, setSleepTarget] = useState(8.0);
  const [stepGoal, setStepGoal] = useState(8000);
  const [currency, setCurrency] = useState('INR');
  const [budgetInput, setBudgetInput] = useState('35000');

  // Step 4: Demo Data Toggle
  const [loadDemoOnFinish, setLoadDemoOnFinish] = useState(false);

  // Pre-fill from current user profile if already set during registration
  useEffect(() => {
    authApi
      .me()
      .then((u) => {
        if (u.timezone && u.timezone !== 'UTC') setTimezone(u.timezone);
        if (u.currency) setCurrency(u.currency);
        if (u.monthly_budget) setBudgetInput(String(u.monthly_budget));
        if (u.sleep_target_hours) setSleepTarget(u.sleep_target_hours);
        if (u.step_goal) setStepGoal(u.step_goal);
        if (typeof u.daily_reminder_enabled === 'boolean') {
          setReminderEnabled(u.daily_reminder_enabled);
        }
        if (u.daily_reminder_time) setReminderTime(u.daily_reminder_time);
      })
      .catch(() => {});
  }, []);

  const filteredTimezones = useMemo(() => filterTimezones(tzSearch, timezone), [tzSearch, timezone]);

  const selectedCurrencyObj = useMemo(
    () => SUPPORTED_CURRENCIES.find((c) => c.code === currency) || SUPPORTED_CURRENCIES[0],
    [currency]
  );

  const parsedBudget = useMemo(() => {
    const cleaned = budgetInput.replace(/[^0-9.]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [budgetInput]);

  const handleSelectCurrency = (code: string) => {
    const next = SUPPORTED_CURRENCIES.find((c) => c.code === code);
    setCurrency(code);
    if (next && next.presets.length >= 2) {
      setBudgetInput(String(next.presets[1]));
    }
  };

  const handleRequestPermission = async (id: OnboardingPermissionId) => {
    setRequestingPerm(id);
    try {
      const result =
        id === 'health'
          ? await requestHealthPermission()
          : id === 'microphone'
            ? await requestMicrophonePermission()
            : await requestSmsPermission();
      setPermStatuses((prev) => ({
        ...prev,
        [id]: { status: result.status, message: result.message },
      }));
    } finally {
      setRequestingPerm(null);
    }
  };

  const handleSkipPermission = (id: OnboardingPermissionId) => {
    setPermStatuses((prev) => ({
      ...prev,
      [id]: { status: 'skipped', message: 'Skipped for now — you can enable anytime in Settings.' },
    }));
  };

  const handleNext = () => {
    if (step === 2 && reminderEnabled && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime.trim())) {
      Alert.alert('Invalid Time', 'Please enter reminder time in 24-hour HH:MM format (e.g. 21:00).');
      return;
    }
    if (step === 3 && parsedBudget <= 0) {
      Alert.alert('Invalid Budget', 'Please enter a monthly budget greater than 0.');
      return;
    }
    if (step < TOTAL_STEPS - 1) {
      setStep((s) => s + 1);
    }
  };

  const handleBack = () => {
    if (step > 0) setStep((s) => s - 1);
  };

  const completeOnboarding = async (
    destination: '/(tabs)/new-entry' | '/(tabs)/home',
    forceDemo = false
  ) => {
    const finalBudget = parsedBudget > 0 ? parsedBudget : 35000;
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTime.trim())
      ? reminderTime.trim()
      : '21:00';
    setSaving(true);
    try {
      await authApi.updateSettings({
        timezone,
        monthly_budget: finalBudget,
        currency,
        sleep_target_hours: sleepTarget,
        step_goal: stepGoal,
        daily_reminder_enabled: reminderEnabled,
        daily_reminder_time: validTime,
        has_completed_onboarding: true,
      });
      await AsyncStorage.setItem(
        '@lifelens_daily_reminder',
        JSON.stringify({ enabled: reminderEnabled, time: validTime })
      ).catch(() => {});

      if (forceDemo || loadDemoOnFinish) {
        await authApi.loadDemoData(false);
      }
      router.replace(destination);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save onboarding settings.';
      Alert.alert('Setup Error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View
      style={[
        styles.container,
        { paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) },
      ]}
    >
      <StatusBar barStyle="dark-content" />

      {/* Top progress bar */}
      <View style={styles.topBar}>
        {step > 0 ? (
          <Pressable onPress={handleBack} style={styles.backBtn} accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={20} color={colors.primaryText} />
          </Pressable>
        ) : (
          <View style={styles.backBtnPlaceholder} />
        )}

        <View style={styles.progressRow}>
          {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
            <View
              key={idx}
              style={[
                styles.progressDot,
                idx === step && styles.progressDotActive,
                idx < step && styles.progressDotDone,
              ]}
            />
          ))}
        </View>

        <Pressable
          onPress={() => completeOnboarding('/(tabs)/home')}
          disabled={saving}
          accessibilityLabel="Skip onboarding"
        >
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {step === 0 && (
          <View style={styles.stepCard}>
            <View style={styles.heroIconWrap}>
              <Ionicons name="sparkles" size={40} color={colors.darkButton} />
            </View>
            <Text style={styles.kicker}>4 CORE PILLARS</Text>
            <Text style={styles.title}>What LifeLens tracks</Text>
            <Text style={styles.subtitle}>
              Every daily check-in feeds your personal ML engine to uncover hidden patterns across
              your health, focus, and finances.
            </Text>
            <View style={styles.pillarList}>
              {PILLARS.map((p) => (
                <View key={p.title} style={styles.pillarRow}>
                  <View style={[styles.pillarIcon, { backgroundColor: p.bg }]}>
                    <Ionicons name={p.icon} size={20} color={p.color} />
                  </View>
                  <View style={styles.pillarBody}>
                    <Text style={styles.pillarTitle}>{p.title}</Text>
                    <Text style={styles.pillarDesc}>{p.desc}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {step === 1 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>PERMISSIONS & PRIVACY</Text>
            <Text style={styles.title}>Automate what you want</Text>
            <Text style={styles.subtitle}>
              We explain why each permission is needed before your device asks. Every signal is
              optional.
            </Text>

            <View style={styles.permList}>
              {PERMISSION_ITEMS.map((item) => {
                const state = permStatuses[item.id];
                const isBusy = requestingPerm === item.id;
                const badgeColor =
                  state.status === 'granted'
                    ? '#16A34A'
                    : state.status === 'unavailable' || state.status === 'blocked'
                      ? '#D97706'
                      : state.status === 'denied' || state.status === 'skipped'
                        ? colors.textSecondary
                        : '#66300C';
                return (
                  <View key={item.id} style={styles.permCard}>
                    <View style={styles.permHeader}>
                      <View style={[styles.pillarIcon, { backgroundColor: item.bg }]}>
                        <Ionicons name={item.icon} size={20} color={item.color} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.permTitle}>{item.title}</Text>
                        <Text style={styles.permSub}>{item.subtitle}</Text>
                      </View>
                      {state.status !== 'pending' && (
                        <View style={styles.statusBadge}>
                          <Text style={[styles.statusBadgeText, { color: badgeColor }]}>
                            {state.status.toUpperCase()}
                          </Text>
                        </View>
                      )}
                    </View>

                    <Text style={styles.permWhy}>{item.why}</Text>
                    <View style={styles.privacyBanner}>
                      <Ionicons name="lock-closed" size={13} color="#16A34A" />
                      <Text style={styles.privacyText}>{item.privacyNote}</Text>
                    </View>

                    {state.message ? (
                      <Text style={styles.permOutcomeMsg}>{state.message}</Text>
                    ) : null}

                    <View style={styles.permBtnRow}>
                      <Pressable
                        style={({ pressed }) => [styles.permAllowBtn, pressed && styles.btnPressed]}
                        onPress={() => handleRequestPermission(item.id)}
                        disabled={isBusy}
                        accessibilityRole="button"
                        accessibilityLabel={`Allow ${item.title}`}
                      >
                        {isBusy ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.permAllowText}>
                            {state.status === 'granted' ? 'Connected' : 'Allow Access'}
                          </Text>
                        )}
                      </Pressable>
                      <Pressable
                        style={styles.permSkipBtn}
                        onPress={() => handleSkipPermission(item.id)}
                        disabled={isBusy}
                        accessibilityRole="button"
                        accessibilityLabel={`Skip ${item.title}`}
                      >
                        <Text style={styles.permSkipText}>Not Now</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {step === 2 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>TIMEZONE & DAILY CHECK-IN</Text>
            <Text style={styles.title}>Schedule your rhythm</Text>
            <Text style={styles.subtitle}>
              Your timezone keeps bedtime & circadian drift accurate. Your reminder helps build a
              consistent streak.
            </Text>

            <Text style={styles.fieldLabel}>Local Timezone ({timezone})</Text>
            <TextInput
              style={styles.searchInput}
              value={tzSearch}
              onChangeText={setTzSearch}
              placeholder="Search city or IANA timezone..."
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
            />
            <ScrollView style={styles.tzScroll} nestedScrollEnabled>
              {filteredTimezones.slice(0, 6).map((tz) => {
                const active = tz.id === timezone;
                return (
                  <Pressable
                    key={tz.id}
                    style={[styles.tzRow, active && styles.tzRowActive]}
                    onPress={() => setTimezone(tz.id)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.tzId, active && { color: '#66300C' }]}>{tz.id}</Text>
                      <Text style={styles.tzLabel}>{tz.label}</Text>
                    </View>
                    <Text style={styles.tzOffset}>{tz.offset}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.reminderCard}>
              <View style={styles.reminderHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.permTitle}>Daily Check-In Reminder</Text>
                  <Text style={styles.permSub}>
                    What time should we remind you to log your day?
                  </Text>
                </View>
                <Switch
                  value={reminderEnabled}
                  onValueChange={setReminderEnabled}
                  trackColor={{ false: colors.border, true: colors.darkButton }}
                />
              </View>

              {reminderEnabled && (
                <>
                  <View style={styles.presetRow}>
                    {REMINDER_PRESETS.map((t) => (
                      <Pressable
                        key={t}
                        style={[styles.presetChip, reminderTime === t && styles.presetChipActive]}
                        onPress={() => setReminderTime(t)}
                      >
                        <Text
                          style={[
                            styles.presetText,
                            reminderTime === t && styles.presetTextActive,
                          ]}
                        >
                          {t}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <TextInput
                    style={styles.timeInput}
                    value={reminderTime}
                    onChangeText={setReminderTime}
                    placeholder="21:00"
                    placeholderTextColor={colors.textMuted}
                    maxLength={5}
                    accessibilityLabel="Daily reminder time HH:MM"
                  />
                </>
              )}
            </View>
          </View>
        )}

        {step === 3 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>PERSONAL GOALS & BUDGET</Text>
            <Text style={styles.title}>Set your monthly budget & goals</Text>
            <Text style={styles.subtitle}>
              Your sleep target, step goal, and monthly budget feed directly into your personalized
              AI insights and briefings.
            </Text>

            <Text style={styles.fieldLabel}>Sleep Target ({sleepTarget.toFixed(1)} hrs / night)</Text>
            <View style={styles.presetRow}>
              {SLEEP_PRESETS.map((hrs) => (
                <Pressable
                  key={hrs}
                  style={[styles.presetChip, sleepTarget === hrs && styles.presetChipActive]}
                  onPress={() => setSleepTarget(hrs)}
                >
                  <Text
                    style={[styles.presetText, sleepTarget === hrs && styles.presetTextActive]}
                  >
                    {hrs.toFixed(1)}h
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Daily Step Goal ({stepGoal.toLocaleString()} steps)</Text>
            <View style={styles.presetRow}>
              {STEP_PRESETS.map((st) => (
                <Pressable
                  key={st}
                  style={[styles.presetChip, stepGoal === st && styles.presetChipActive]}
                  onPress={() => setStepGoal(st)}
                >
                  <Text style={[styles.presetText, stepGoal === st && styles.presetTextActive]}>
                    {(st / 1000).toFixed(0)}k
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.fieldLabel}>Currency</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.currencyRow}
            >
              {SUPPORTED_CURRENCIES.map((c) => {
                const active = c.code === currency;
                return (
                  <Pressable
                    key={c.code}
                    style={[styles.currencyChip, active && styles.currencyChipActive]}
                    onPress={() => handleSelectCurrency(c.code)}
                  >
                    <Text style={[styles.currencyChipText, active && styles.currencyChipTextActive]}>
                      {c.symbol} {c.code}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.fieldLabel}>Monthly Budget</Text>
            <View style={styles.budgetInputWrap}>
              <Text style={styles.budgetSymbol}>{getCurrencySymbol(currency)}</Text>
              <TextInput
                style={styles.budgetInput}
                value={budgetInput}
                onChangeText={setBudgetInput}
                keyboardType="numeric"
                placeholder="35000"
                placeholderTextColor={colors.textMuted}
                accessibilityLabel="Monthly budget amount"
              />
            </View>

            <View style={styles.presetRow}>
              {selectedCurrencyObj.presets.map((preset) => (
                <Pressable
                  key={preset}
                  style={[styles.presetChip, parsedBudget === preset && styles.presetChipActive]}
                  onPress={() => setBudgetInput(String(preset))}
                >
                  <Text
                    style={[styles.presetText, parsedBudget === preset && styles.presetTextActive]}
                  >
                    {formatCurrency(preset, currency)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {step === 4 && (
          <View style={styles.stepCard}>
            <View style={[styles.heroIconWrap, { backgroundColor: '#DCFCE7' }]}>
              <Ionicons name="checkmark-circle" size={46} color="#16A34A" />
            </View>
            <Text style={styles.kicker}>YOU ARE ALL SET</Text>
            <Text style={styles.title}>Ready to explore LifeLens</Text>
            <Text style={styles.subtitle}>
              Goals: <Text style={styles.boldInline}>{sleepTarget.toFixed(1)}h sleep</Text> ·{' '}
              <Text style={styles.boldInline}>{stepGoal.toLocaleString()} steps</Text> ·{' '}
              <Text style={styles.boldInline}>{formatCurrency(parsedBudget || 35000, currency)}</Text>
              /mo.
            </Text>

            <View style={styles.demoCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.permTitle}>Load 35-Day Demo Data</Text>
                <Text style={styles.permSub}>
                  Want to explore charts, ML insights, and briefings right away before logging? You
                  can clear it anytime in Settings.
                </Text>
              </View>
              <Switch
                value={loadDemoOnFinish}
                onValueChange={setLoadDemoOnFinish}
                trackColor={{ false: colors.border, true: colors.darkButton }}
              />
            </View>

            <Pressable
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
              onPress={() =>
                completeOnboarding(loadDemoOnFinish ? '/(tabs)/home' : '/(tabs)/new-entry')
              }
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel={loadDemoOnFinish ? 'Load demo data and explore' : 'Log my first day'}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons
                    name={loadDemoOnFinish ? 'sparkles-outline' : 'add-circle-outline'}
                    size={20}
                    color="#FFFFFF"
                  />
                  <Text style={styles.primaryBtnText}>
                    {loadDemoOnFinish ? 'Load 35-Day Demo & Explore' : 'Log My First Day'}
                  </Text>
                </>
              )}
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.btnPressed]}
              onPress={() => completeOnboarding('/(tabs)/home')}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Explore dashboard first"
            >
              <Text style={styles.secondaryBtnText}>Explore Empty Dashboard</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>

      {step < TOTAL_STEPS - 1 && (
        <View style={styles.footer}>
          <Pressable
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
            onPress={handleNext}
            accessibilityRole="button"
            accessibilityLabel="Continue"
          >
            <Text style={styles.primaryBtnText}>{step === 0 ? 'Get Started' : 'Continue'}</Text>
            <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  backBtnPlaceholder: {
    width: 36,
    height: 36,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  progressDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  progressDotActive: {
    width: 24,
    backgroundColor: colors.darkButton,
  },
  progressDotDone: {
    backgroundColor: '#16A34A',
  },
  skipText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: spacing.xxl,
  },
  stepCard: {
    gap: spacing.md,
  },
  heroIconWrap: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#FFEAE0',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: spacing.xs,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: '#C05621',
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.primaryText,
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    lineHeight: 21,
  },
  boldInline: {
    fontWeight: '800',
    color: colors.primaryText,
  },
  pillarList: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  pillarRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillarIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillarBody: {
    flex: 1,
  },
  pillarTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.primaryText,
  },
  pillarDesc: {
    fontSize: 12.5,
    color: colors.secondaryText,
    marginTop: 2,
    lineHeight: 18,
  },
  permList: {
    gap: spacing.md,
  },
  permCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  permHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  permTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.primaryText,
  },
  permSub: {
    fontSize: 12,
    color: colors.secondaryText,
    marginTop: 2,
    lineHeight: 17,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  permWhy: {
    fontSize: 13,
    color: colors.primaryText,
    lineHeight: 19,
  },
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: '#F0FDF4',
    padding: spacing.sm,
    borderRadius: radius.md,
  },
  privacyText: {
    flex: 1,
    fontSize: 11.5,
    color: '#166534',
    lineHeight: 16,
  },
  permOutcomeMsg: {
    fontSize: 12,
    color: colors.secondaryText,
    fontStyle: 'italic',
  },
  permBtnRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: 2,
  },
  permAllowBtn: {
    flex: 1,
    backgroundColor: colors.darkButton,
    paddingVertical: 10,
    borderRadius: radius.full,
    alignItems: 'center',
  },
  permAllowText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  permSkipBtn: {
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    justifyContent: 'center',
  },
  permSkipText: {
    color: colors.secondaryText,
    fontSize: 13,
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryText,
    marginTop: spacing.xs,
  },
  searchInput: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.primaryText,
  },
  tzScroll: {
    maxHeight: 180,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xs,
  },
  tzRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  tzRowActive: {
    backgroundColor: '#FFF3EC',
  },
  tzId: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primaryText,
  },
  tzLabel: {
    fontSize: 11.5,
    color: colors.secondaryText,
  },
  tzOffset: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#66300C',
  },
  reminderCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  reminderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  timeInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '700',
    color: colors.primaryText,
  },
  currencyRow: {
    gap: spacing.sm,
    paddingVertical: 2,
  },
  currencyChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  currencyChipActive: {
    backgroundColor: colors.darkButton,
    borderColor: colors.darkButton,
  },
  currencyChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryText,
  },
  currencyChipTextActive: {
    color: '#FFFFFF',
  },
  budgetInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    height: 52,
  },
  budgetSymbol: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primaryText,
    marginRight: spacing.sm,
  },
  budgetInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: colors.primaryText,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  presetChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  presetChipActive: {
    backgroundColor: '#FFEAE0',
    borderColor: '#C05621',
  },
  presetText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.secondaryText,
  },
  presetTextActive: {
    color: '#66300C',
  },
  demoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  footer: {
    paddingTop: spacing.md,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.darkButton,
    paddingVertical: 15,
    borderRadius: radius.full,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: {
    color: colors.primaryText,
    fontSize: 14,
    fontWeight: '700',
  },
  btnPressed: {
    opacity: 0.85,
  },
});
