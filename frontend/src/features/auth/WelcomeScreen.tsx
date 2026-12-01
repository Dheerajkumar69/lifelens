import React from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';

interface WelcomeScreenProps {
  onGetStarted: () => void;
  onSignIn: () => void;
}

const VALUE_PROPS = [
  {
    icon: 'moon' as const,
    color: '#7C3AED',
    bg: '#F3E8FF',
    title: 'Sleep & Circadian Drift',
    desc: 'Spot sleep debt and bedtime drift in your local timezone before burnout hits.',
  },
  {
    icon: 'flash' as const,
    color: '#2563EB',
    bg: '#DBEAFE',
    title: 'Focus & N-of-1 Trials',
    desc: 'Run personal experiments and discover which habits actually boost your deep work.',
  },
  {
    icon: 'wallet' as const,
    color: '#C05621',
    bg: '#FFEAE0',
    title: 'Mindful Budget Pacing',
    desc: 'Track daily outflow against your real monthly budget with proactive overrun alerts.',
  },
  {
    icon: 'shield-checkmark' as const,
    color: '#16A34A',
    bg: '#DCFCE7',
    title: 'Private & Personalized AI',
    desc: 'Morning briefings, risk forecasts, and a data-grounded AI coach tailored to your goals.',
  },
];

export function WelcomeScreen({ onGetStarted, onSignIn }: WelcomeScreenProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: Math.max(insets.top, 20),
          paddingBottom: Math.max(insets.bottom, 20),
        },
      ]}
    >
      <StatusBar barStyle="dark-content" />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Brand Header */}
        <View style={styles.brandRow}>
          <View style={styles.logoCircle}>
            <Ionicons name="pulse" size={24} color="#66300C" />
          </View>
          <View style={styles.titleRow}>
            <Text style={styles.brandMain}>Life</Text>
            <Text style={styles.brandAccent}>Lens</Text>
            <View style={styles.aiPill}>
              <Text style={styles.aiPillText}>AI</Text>
            </View>
          </View>
        </View>

        {/* Hero Vector Illustration */}
        <View style={styles.heroBox}>
          <Svg width={220} height={130} viewBox="0 0 220 130">
            <Rect x={14} y={18} width={192} height={96} rx={22} fill="#FFF7F2" stroke="#F8D2BD" strokeWidth={1.5} />
            <Circle cx={62} cy={66} r={26} fill="#FFEAE0" />
            <Circle cx={62} cy={66} r={17} fill="#C05621" opacity={0.18} />
            <Path
              d="M42 78 L58 62 L74 70 L94 46 L114 58 L138 38 L166 50 L186 32"
              stroke="#C05621"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <Circle cx={94} cy={46} r={4} fill="#2563EB" />
            <Circle cx={138} cy={38} r={4} fill="#16A34A" />
            <Circle cx={186} cy={32} r={4.5} fill="#C05621" />
          </Svg>
        </View>

        <Text style={styles.kicker}>PERSONAL TELEMETRY & AI COACH</Text>
        <Text style={styles.heroTitle}>Understand what drives your best days.</Text>
        <Text style={styles.heroSubtitle}>
          Connect sleep, focus, movement, and spending into one clear Life Score — with a 35-day
          interactive demo mode if you want to explore before logging.
        </Text>

        {/* Value Proposition Cards */}
        <View style={styles.grid}>
          {VALUE_PROPS.map((item) => (
            <View key={item.title} style={styles.propCard}>
              <View style={[styles.propIcon, { backgroundColor: item.bg }]}>
                <Ionicons name={item.icon} size={18} color={item.color} />
              </View>
              <View style={styles.propBody}>
                <Text style={styles.propTitle}>{item.title}</Text>
                <Text style={styles.propDesc}>{item.desc}</Text>
              </View>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Bottom CTAs */}
      <View style={styles.footer}>
        <Pressable
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
          onPress={onGetStarted}
          accessibilityRole="button"
          accessibilityLabel="Get started and create account"
        >
          <Text style={styles.primaryBtnText}>Get Started</Text>
          <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.btnPressed]}
          onPress={onSignIn}
          accessibilityRole="button"
          accessibilityLabel="Sign in to existing account"
        >
          <Text style={styles.secondaryBtnText}>I already have an account — Sign In</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.xl,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: spacing.lg,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  logoCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFEAE0',
    borderWidth: 1,
    borderColor: '#F8D2BD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandMain: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.primaryText,
    letterSpacing: -0.6,
  },
  brandAccent: {
    fontSize: 26,
    fontWeight: '800',
    color: '#C05621',
    letterSpacing: -0.6,
  },
  aiPill: {
    marginLeft: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: '#F5ECE6',
    borderWidth: 1,
    borderColor: colors.border,
  },
  aiPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#66300C',
  },
  heroBox: {
    alignItems: 'center',
    marginVertical: spacing.sm,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: '#C05621',
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  heroTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.primaryText,
    textAlign: 'center',
    lineHeight: 32,
    letterSpacing: -0.5,
    marginBottom: spacing.sm,
  },
  heroSubtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: spacing.lg,
  },
  grid: {
    gap: spacing.sm,
  },
  propCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  propIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  propBody: {
    flex: 1,
  },
  propTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
    marginBottom: 2,
  },
  propDesc: {
    fontSize: 12.5,
    color: colors.secondaryText,
    lineHeight: 18,
  },
  footer: {
    paddingTop: spacing.md,
    gap: spacing.sm,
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
    paddingVertical: 12,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: {
    color: colors.primaryText,
    fontSize: 13.5,
    fontWeight: '700',
  },
  btnPressed: {
    opacity: 0.85,
  },
});
