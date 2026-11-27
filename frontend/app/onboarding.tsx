import React, { useMemo, useState } from 'react';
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
import { Ionicons } from '@expo/vector-icons';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { authApi } from '@/src/services/api';
import {
  SUPPORTED_CURRENCIES,
  formatCurrency,
  getCurrencySymbol,
} from '@/src/utils/currency';
import { startAutoTracking } from '@/src/services/autoTrackingService';

const TOTAL_STEPS = 5;

const PILLARS = [
  {
    icon: 'moon' as const,
    color: '#7C3AED',
    bg: '#F3E8FF',
    title: 'Sleep & Recovery',
    desc: 'Track sleep duration, quality, and circadian drift to spot fatigue early.',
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

  // Step 3: Permissions & Auto-tracking preferences
  const [enableAutoTracking, setEnableAutoTracking] = useState(false);
  const [enableSmartAlerts, setEnableSmartAlerts] = useState(true);

  // Step 4: Budget & Currency
  const [currency, setCurrency] = useState('INR');
  const [budgetInput, setBudgetInput] = useState('35000');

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

  const handleNext = () => {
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

  const completeOnboarding = async (destination: '/(tabs)/new-entry' | '/(tabs)/home') => {
    const finalBudget = parsedBudget > 0 ? parsedBudget : 35000;
    setSaving(true);
    try {
      await authApi.updateSettings({
        monthly_budget: finalBudget,
        currency,
        has_completed_onboarding: true,
      });
      if (enableAutoTracking) {
        await startAutoTracking().catch(() => {});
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
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 20) }]}>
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
              <Ionicons name="sparkles" size={44} color={colors.darkButton} />
            </View>
            <Text style={styles.kicker}>WELCOME TO LIFELENS</Text>
            <Text style={styles.title}>See what actually drives your best days.</Text>
            <Text style={styles.subtitle}>
              LifeLens connects your sleep, focus, movement, and spending into one clear Life Score
              and personalized daily briefings.
            </Text>
            <View style={styles.highlightBox}>
              <Ionicons name="time-outline" size={18} color={colors.darkButton} />
              <Text style={styles.highlightText}>Takes less than 60 seconds to personalize.</Text>
            </View>
          </View>
        )}

        {step === 1 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>4 CORE PILLARS</Text>
            <Text style={styles.title}>What LifeLens tracks</Text>
            <Text style={styles.subtitle}>
              Every daily check-in feeds your personal ML engine to uncover hidden patterns.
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

        {step === 2 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>PERMISSIONS & SIGNALS</Text>
            <Text style={styles.title}>Automate what you want</Text>
            <Text style={styles.subtitle}>
              You stay in control. Enable optional background signals or log manually anytime.
            </Text>

            <View style={styles.permCard}>
              <View style={styles.permRow}>
                <View style={styles.permInfo}>
                  <Text style={styles.permTitle}>Device Activity & Health Sync</Text>
                  <Text style={styles.permDesc}>
                    Sync steps, sleep intervals, and screen-time estimates when supported on your device.
                  </Text>
                </View>
                <Switch
                  value={enableAutoTracking}
                  onValueChange={setEnableAutoTracking}
                  trackColor={{ false: colors.border, true: colors.darkButton }}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.permRow}>
                <View style={styles.permInfo}>
                  <Text style={styles.permTitle}>Morning Briefings & Risk Alerts</Text>
                  <Text style={styles.permDesc}>
                    Receive daily recovery scores, workout risk, and budget pacing insights.
                  </Text>
                </View>
                <Switch
                  value={enableSmartAlerts}
                  onValueChange={setEnableSmartAlerts}
                  trackColor={{ false: colors.border, true: colors.darkButton }}
                />
              </View>
            </View>
          </View>
        )}

        {step === 3 && (
          <View style={styles.stepCard}>
            <Text style={styles.kicker}>FINANCIAL BASELINE</Text>
            <Text style={styles.title}>Set your monthly budget</Text>
            <Text style={styles.subtitle}>
              Used to calibrate your Finance Score, daily safe spend cap, and overrun forecasts.
            </Text>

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
                  style={[
                    styles.presetChip,
                    parsedBudget === preset && styles.presetChipActive,
                  ]}
                  onPress={() => setBudgetInput(String(preset))}
                >
                  <Text
                    style={[
                      styles.presetText,
                      parsedBudget === preset && styles.presetTextActive,
                    ]}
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
            <Text style={styles.title}>Log your first day</Text>
            <Text style={styles.subtitle}>
              Your monthly budget is set to{' '}
              <Text style={{ fontWeight: '800', color: colors.primaryText }}>
                {formatCurrency(parsedBudget || 35000, currency)}
              </Text>
              . Logging Day 1 unlocks your Life Score and Morning Briefing right away.
            </Text>

            <Pressable
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
              onPress={() => completeOnboarding('/(tabs)/new-entry')}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Log my first day"
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>Log My First Day</Text>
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
              <Text style={styles.secondaryBtnText}>Explore Dashboard First</Text>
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
            <Text style={styles.primaryBtnText}>
              {step === 0 ? 'Get Started' : 'Continue'}
            </Text>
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
    backgroundColor: colors.primary,
  },
  skipText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: spacing.md,
  },
  stepCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.border,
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
    letterSpacing: 1.2,
    color: colors.darkButton,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.primaryText,
    lineHeight: 30,
  },
  subtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    lineHeight: 20,
  },
  highlightBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: '#FFF7F2',
    padding: spacing.md,
    borderRadius: radius.lg,
    marginTop: spacing.xs,
  },
  highlightText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primaryText,
  },
  pillarList: {
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  pillarRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  pillarIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillarBody: {
    flex: 1,
    gap: 2,
  },
  pillarTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primaryText,
  },
  pillarDesc: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  permCard: {
    backgroundColor: colors.background,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: spacing.md,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  permInfo: {
    flex: 1,
    gap: 3,
  },
  permTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  permDesc: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryText,
    marginTop: spacing.xs,
  },
  currencyRow: {
    gap: spacing.sm,
    paddingVertical: 4,
  },
  currencyChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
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
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    height: 52,
  },
  budgetSymbol: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.darkButton,
    marginRight: spacing.sm,
  },
  budgetInput: {
    flex: 1,
    fontSize: 20,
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
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  presetChipActive: {
    backgroundColor: '#FFEAE0',
    borderColor: colors.darkButton,
  },
  presetText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  presetTextActive: {
    color: colors.darkButton,
    fontWeight: '700',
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
    borderRadius: radius.full,
    paddingVertical: 15,
    paddingHorizontal: spacing.xl,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  secondaryBtnText: {
    color: colors.primaryText,
    fontSize: 14,
    fontWeight: '600',
  },
  btnPressed: {
    opacity: 0.85,
  },
});
