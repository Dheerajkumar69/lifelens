import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Screen, Button, Input } from '@/src/components/ui';
import { estimatePasswordStrength, validatePasswordPolicy } from '@/src/utils/passwordStrength';
import { detectDeviceTimezone, filterTimezones } from '@/src/utils/timezone';
import { SUPPORTED_CURRENCIES, getCurrencySymbol } from '@/src/utils/currency';
import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';

export type SignUpRegistrationExtras = {
  timezone: string;
  currency: string;
  monthly_budget?: number;
};

type SignUpScreenProps = {
  onSignUp?: (
    name: string,
    email: string,
    password: string,
    extras?: SignUpRegistrationExtras
  ) => Promise<void> | void;
  onSignIn?: () => void;
};

export function SignUpScreen({ onSignUp, onSignIn }: SignUpScreenProps) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [timezone, setTimezone] = useState(() => detectDeviceTimezone());
  const [tzModalVisible, setTzModalVisible] = useState(false);
  const [tzSearch, setTzSearch] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [budgetInput, setBudgetInput] = useState('35000');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [nameFocused, setNameFocused] = useState(false);
  const [emailFocused, setEmailFocused] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [confirmPasswordFocused, setConfirmPasswordFocused] = useState(false);

  const filteredTimezones = useMemo(() => filterTimezones(tzSearch, timezone), [tzSearch, timezone]);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(24)).current;
  const cardFadeAnim = useRef(new Animated.Value(0)).current;
  const cardSlideAnim = useRef(new Animated.Value(20)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 500,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 500,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(cardFadeAnim, {
        toValue: 1,
        duration: 500,
        delay: 150,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(cardSlideAnim, {
        toValue: 0,
        duration: 500,
        delay: 150,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSignUp = async () => {
    if (!name.trim() || !email.trim() || !password.trim() || !confirmPassword.trim()) return;
    if (!passwordPolicy.valid) return;
    if (password !== confirmPassword) return;
    const parsedBudget = Number(budgetInput.replace(/[^0-9.]/g, ''));
    setLoading(true);
    try {
      await onSignUp?.(name.trim(), email.trim(), password, {
        timezone,
        currency,
        monthly_budget: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : 35000,
      });
    } finally {
      setLoading(false);
    }
  };

  const passwordPolicy = validatePasswordPolicy(password);
  const passwordStrength = estimatePasswordStrength(password);
  const passwordMismatch = confirmPassword.length > 0 && password !== confirmPassword;
  const isFormValid =
    name.trim() &&
    email.trim() &&
    passwordPolicy.valid &&
    confirmPassword.trim() &&
    password === confirmPassword;

  return (
    <Screen keyboardAvoid scroll={true} style={{ backgroundColor: colors.background }}>
      <View style={[styles.container, { paddingTop: Math.max(insets.top, spacing.xl) }]}>
        {/* Branding (Top Section) */}
        <Animated.View
          style={[
            styles.brandingContainer,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }],
            },
          ]}
        >
          <View style={styles.branding}>
            <View style={styles.logoContainer}>
              <View style={styles.iconCircle}>
                <Ionicons name="sparkles" size={26} color="#66300C" />
              </View>
            </View>
            <View style={styles.titleRow}>
              <Text style={styles.titleWhite}>Life</Text>
              <Text style={styles.titleGreen}>Lens</Text>
              <View style={styles.aiBadge}>
                <Text style={styles.aiBadgeText}>AI</Text>
              </View>
            </View>
            <Text style={styles.subtitle}>Begin your personalized telemetry journey</Text>
          </View>
        </Animated.View>

        {/* SignUp Form Sheet */}
        <Animated.View
          style={[
            styles.sheet,
            {
              opacity: cardFadeAnim,
              transform: [{ translateY: cardSlideAnim }],
              paddingBottom: Math.max(insets.bottom, spacing.xxl) + spacing.lg,
            },
          ]}
        >
          {/* Header */}
          <View style={styles.welcomeSection}>
            <Text style={styles.welcomeTitle}>Create Account</Text>
            <Text style={styles.welcomeSubtitle}>
              Unlock automated correlation discovery & behavioral insights
            </Text>
          </View>

          {/* Full Name */}
          <Input
            label="Full Name"
            variant="default"
            icon={
              <Ionicons
                name="person-outline"
                size={20}
                color={nameFocused ? '#66300C' : colors.textSecondary}
              />
            }
            placeholder="e.g. Priya Sharma"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            autoComplete="name"
            accessibilityLabel="Full name"
            onFocus={() => setNameFocused(true)}
            onBlur={() => setNameFocused(false)}
          />

          {/* Email */}
          <Input
            label="Email Address"
            variant="default"
            icon={
              <Ionicons
                name="mail-outline"
                size={20}
                color={emailFocused ? '#66300C' : colors.textSecondary}
              />
            }
            placeholder="you@example.com"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            accessibilityLabel="Email address"
            onFocus={() => setEmailFocused(true)}
            onBlur={() => setEmailFocused(false)}
          />

          {/* Password */}
          <Input
            label="Password"
            variant="default"
            icon={
              <Ionicons
                name="lock-closed-outline"
                size={20}
                color={passwordFocused ? '#66300C' : colors.textSecondary}
              />
            }
            rightIcon={
              <Pressable
                onPress={() => setShowPassword(!showPassword)}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            }
            placeholder="10+ chars with a number or symbol"
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!showPassword}
            accessibilityLabel="Password"
            onFocus={() => setPasswordFocused(true)}
            onBlur={() => setPasswordFocused(false)}
          />

          {/* Password Strength Meter */}
          {password.length > 0 && (
            <View style={styles.strengthContainer} accessibilityLabel={`Password strength: ${passwordStrength.label}`}>
              <View style={styles.strengthBars}>
                {[0, 1, 2, 3].map((segment) => (
                  <View
                    key={segment}
                    style={[
                      styles.strengthBar,
                      {
                        backgroundColor:
                          passwordStrength.score > segment ? passwordStrength.color : colors.border,
                      },
                    ]}
                  />
                ))}
              </View>
              <View style={styles.strengthMetaRow}>
                <Text style={[styles.strengthLabel, { color: passwordStrength.color }]}>
                  {passwordStrength.label}
                </Text>
                {!passwordPolicy.valid && passwordPolicy.error ? (
                  <Text style={styles.strengthHint}>{passwordPolicy.error}</Text>
                ) : passwordStrength.feedback[0] ? (
                  <Text style={styles.strengthHint}>{passwordStrength.feedback[0]}</Text>
                ) : null}
              </View>
            </View>
          )}

          {/* Confirm Password */}
          <Input
            label="Confirm Password"
            variant="default"
            error={passwordMismatch ? 'Passwords do not match' : undefined}
            icon={
              <Ionicons
                name="shield-checkmark-outline"
                size={20}
                color={confirmPasswordFocused ? '#66300C' : colors.textSecondary}
              />
            }
            rightIcon={
              <Pressable
                onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                accessibilityLabel={showConfirmPassword ? 'Hide password' : 'Show password'}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Ionicons
                  name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            }
            placeholder="Re-enter password"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry={!showConfirmPassword}
            accessibilityLabel="Confirm Password"
            onFocus={() => setConfirmPasswordFocused(true)}
            onBlur={() => setConfirmPasswordFocused(false)}
          />

          {/* Timezone & Initial Monthly Budget */}
          <View style={styles.setupRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.setupLabel}>Timezone</Text>
              <Pressable
                style={styles.tzPickerBtn}
                onPress={() => setTzModalVisible(true)}
                accessibilityRole="button"
                accessibilityLabel="Select timezone"
              >
                <Ionicons name="globe-outline" size={16} color="#66300C" />
                <Text style={styles.tzPickerText} numberOfLines={1}>
                  {timezone}
                </Text>
                <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
              </Pressable>
            </View>

            <View style={{ flex: 1 }}>
              <Text style={styles.setupLabel}>Monthly Budget</Text>
              <View style={styles.budgetRow}>
                <Pressable
                  style={styles.currencyBtn}
                  onPress={() => {
                    const idx = SUPPORTED_CURRENCIES.findIndex((c) => c.code === currency);
                    const next = SUPPORTED_CURRENCIES[(idx + 1) % SUPPORTED_CURRENCIES.length];
                    setCurrency(next.code);
                    if (next.presets[1]) setBudgetInput(String(next.presets[1]));
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Cycle currency"
                >
                  <Text style={styles.currencyBtnText}>{getCurrencySymbol(currency)}</Text>
                </Pressable>
                <TextInput
                  style={styles.budgetSmallInput}
                  value={budgetInput}
                  onChangeText={setBudgetInput}
                  keyboardType="numeric"
                  placeholder="35000"
                  placeholderTextColor={colors.textMuted}
                  accessibilityLabel="Monthly budget"
                />
              </View>
            </View>
          </View>

          {/* Create Account Button */}
          <Button
            title="Create Account"
            onPress={handleSignUp}
            variant="primary"
            size="lg"
            loading={loading}
            disabled={!isFormValid}
            accessibilityLabel="Create your LifeLens account"
            fullWidth
          />

          <Modal
            visible={tzModalVisible}
            transparent
            animationType="slide"
            onRequestClose={() => setTzModalVisible(false)}
          >
            <View style={styles.tzModalBackdrop}>
              <View style={styles.tzModalCard}>
                <View style={styles.tzModalHeader}>
                  <Text style={styles.tzModalTitle}>Select Your Timezone</Text>
                  <Pressable onPress={() => setTzModalVisible(false)} hitSlop={8}>
                    <Ionicons name="close" size={22} color={colors.primaryText} />
                  </Pressable>
                </View>
                <TextInput
                  style={styles.tzSearchInput}
                  value={tzSearch}
                  onChangeText={setTzSearch}
                  placeholder="Search city or timezone (e.g. Kolkata, New_York)..."
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                />
                <ScrollView style={{ maxHeight: 280 }}>
                  {filteredTimezones.map((tz) => {
                    const active = tz.id === timezone;
                    return (
                      <Pressable
                        key={tz.id}
                        style={[styles.tzOptionRow, active && styles.tzOptionActive]}
                        onPress={() => {
                          setTimezone(tz.id);
                          setTzModalVisible(false);
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.tzOptionId}>{tz.id}</Text>
                          <Text style={styles.tzOptionLabel}>{tz.label}</Text>
                        </View>
                        <Text style={styles.tzOptionOffset}>{tz.offset}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          </Modal>

          {/* Sign In Link */}
          <View style={styles.signInSection}>
            <Text style={styles.signInText}>Already have an account? </Text>
            <Pressable
              onPress={onSignIn}
              accessibilityLabel="Sign in to existing account"
              accessibilityRole="button"
              hitSlop={8}
            >
              <Text style={styles.signInLink}>Sign In</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'space-between',
  },
  brandingContainer: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    alignItems: 'center',
  },
  branding: {
    alignItems: 'center',
    gap: spacing.xs,
  },
  logoContainer: {
    marginBottom: spacing.xs,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FFEAE0',
    borderWidth: 1.5,
    borderColor: '#F8D2BD',
    justifyContent: 'center',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  titleWhite: {
    fontSize: 32,
    fontWeight: '800',
    color: colors.primaryText,
    letterSpacing: -0.8,
  },
  titleGreen: {
    fontSize: 32,
    fontWeight: '800',
    color: '#C05621',
    letterSpacing: -0.8,
  },
  aiBadge: {
    marginLeft: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: '#F5ECE6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  aiBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#66300C',
    letterSpacing: 0.5,
  },
  subtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl,
    gap: spacing.lg,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 8,
  },
  welcomeSection: {
    gap: 4,
    marginBottom: spacing.xs,
  },
  welcomeTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.primaryText,
    letterSpacing: -0.4,
  },
  welcomeSubtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    lineHeight: 20,
  },
  signInSection: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  signInText: {
    fontSize: 14,
    color: colors.secondaryText,
  },
  signInLink: {
    fontSize: 14,
    color: '#66300C',
    fontWeight: '800',
  },
  strengthContainer: {
    gap: 6,
    marginTop: -spacing.sm,
  },
  strengthBars: {
    flexDirection: 'row',
    gap: 6,
  },
  strengthBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
  },
  strengthMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  strengthLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  strengthHint: {
    flex: 1,
    fontSize: 11,
    color: colors.secondaryText,
    textAlign: 'right',
  },
  setupRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  setupLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryText,
    marginBottom: 6,
  },
  tzPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  tzPickerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.primaryText,
  },
  budgetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    overflow: 'hidden',
  },
  currencyBtn: {
    paddingHorizontal: 10,
    height: '100%',
    justifyContent: 'center',
    backgroundColor: '#FFEAE0',
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  currencyBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#66300C',
  },
  budgetSmallInput: {
    flex: 1,
    paddingHorizontal: 10,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primaryText,
  },
  tzModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  tzModalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
  },
  tzModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tzModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.primaryText,
  },
  tzSearchInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.primaryText,
    backgroundColor: colors.background,
  },
  tzOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  tzOptionActive: {
    backgroundColor: '#FFF3EC',
  },
  tzOptionId: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  tzOptionLabel: {
    fontSize: 12,
    color: colors.secondaryText,
  },
  tzOptionOffset: {
    fontSize: 12,
    fontWeight: '700',
    color: '#66300C',
  },
});
