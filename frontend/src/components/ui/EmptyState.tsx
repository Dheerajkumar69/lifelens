import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';

export type EmptyStateVariant = 'dashboard' | 'insights' | 'experiments' | 'analytics';

export interface EmptyStateConfig {
  variant: EmptyStateVariant;
  kicker: string;
  defaultTitle: string;
  defaultDescription: string;
  accentColor: string;
  bgTint: string;
}

export const EMPTY_STATE_CONFIGS: Record<EmptyStateVariant, EmptyStateConfig> = {
  dashboard: {
    variant: 'dashboard',
    kicker: 'YOUR JOURNEY STARTS HERE',
    defaultTitle: 'No days tracked yet',
    defaultDescription:
      'Log your first 30-second daily check-in or load 35 days of demo data to explore Life Score, briefings, and forecasts.',
    accentColor: '#C05621',
    bgTint: '#FFF7F2',
  },
  insights: {
    variant: 'insights',
    kicker: 'PERSONALIZED ML INSIGHTS',
    defaultTitle: 'No insights generated yet',
    defaultDescription:
      'As you log sleep, focus, steps, and spending, LifeLens synthesizes tailored recommendations around your personal goals.',
    accentColor: '#7C3AED',
    bgTint: '#F5F3FF',
  },
  experiments: {
    variant: 'experiments',
    kicker: 'N-OF-1 CLINICAL TRIALS',
    defaultTitle: 'No active experiments',
    defaultDescription:
      'Pick a protocol like a 10 PM Screen Curfew or Morning Sunlight and measure its real statistical impact on your Life Score.',
    accentColor: '#1D4ED8',
    bgTint: '#EFF6FF',
  },
  analytics: {
    variant: 'analytics',
    kicker: 'DEEP TELEMETRY & CORRELATIONS',
    defaultTitle: 'Analytics awaiting your first entry',
    defaultDescription:
      'Track your first day (or load 35-day demo data) to unlock Life Score trends, domain breakdowns, and Pearson correlations.',
    accentColor: '#16A34A',
    bgTint: '#F0FDF4',
  },
};

interface EmptyStateProps {
  variant: EmptyStateVariant;
  title?: string;
  description?: string;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  secondaryLoading?: boolean;
  compact?: boolean;
}

function VariantIllustration({ variant }: { variant: EmptyStateVariant }) {
  const cfg = EMPTY_STATE_CONFIGS[variant];
  if (variant === 'dashboard') {
    return (
      <Svg width={150} height={110} viewBox="0 0 150 110">
        <Rect x={10} y={14} width={130} height={82} rx={20} fill={cfg.bgTint} stroke="#F8D2BD" strokeWidth={1.5} />
        <Circle cx={75} cy={55} r={26} fill="#FFEAE0" />
        <Circle cx={75} cy={55} r={16} fill="#C05621" opacity={0.18} />
        <Path d="M75 37 L82 55 L75 73 L68 55 Z" fill="#C05621" />
        <Circle cx={75} cy={55} r={3.5} fill="#FFFFFF" />
      </Svg>
    );
  }
  if (variant === 'insights') {
    return (
      <Svg width={150} height={110} viewBox="0 0 150 110">
        <Rect x={10} y={14} width={130} height={82} rx={20} fill={cfg.bgTint} stroke="#DDD6FE" strokeWidth={1.5} />
        <Circle cx={48} cy={60} r={12} fill="#EDE9FE" stroke="#7C3AED" strokeWidth={2} />
        <Circle cx={78} cy={42} r={14} fill="#EDE9FE" stroke="#7C3AED" strokeWidth={2} />
        <Circle cx={106} cy={64} r={10} fill="#EDE9FE" stroke="#7C3AED" strokeWidth={2} />
        <Path d="M58 54 L67 47 M90 48 L98 58" stroke="#7C3AED" strokeWidth={2} strokeLinecap="round" />
      </Svg>
    );
  }
  if (variant === 'experiments') {
    return (
      <Svg width={150} height={110} viewBox="0 0 150 110">
        <Rect x={10} y={14} width={130} height={82} rx={20} fill={cfg.bgTint} stroke="#BFDBFE" strokeWidth={1.5} />
        <Path
          d="M65 30 H85 M69 30 V48 L54 74 C52 78 55 82 59 82 H91 C95 82 98 78 96 74 L81 48 V30"
          stroke="#1D4ED8"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          fill="#DBEAFE"
        />
        <Circle cx={70} cy={68} r={3} fill="#1D4ED8" />
        <Circle cx={81} cy={72} r={2.5} fill="#1D4ED8" />
      </Svg>
    );
  }
  return (
    <Svg width={150} height={110} viewBox="0 0 150 110">
      <Rect x={10} y={14} width={130} height={82} rx={20} fill={cfg.bgTint} stroke="#BBF7D0" strokeWidth={1.5} />
      <Path
        d="M32 76 L54 58 L72 66 L94 40 L118 48"
        stroke="#16A34A"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <Circle cx={54} cy={58} r={4} fill="#16A34A" />
      <Circle cx={94} cy={40} r={4} fill="#16A34A" />
      <Circle cx={118} cy={48} r={4} fill="#16A34A" />
    </Svg>
  );
}

export function EmptyState({
  variant,
  title,
  description,
  primaryActionLabel,
  onPrimaryAction,
  secondaryActionLabel,
  onSecondaryAction,
  secondaryLoading = false,
  compact = false,
}: EmptyStateProps) {
  const cfg = EMPTY_STATE_CONFIGS[variant];

  return (
    <View style={[styles.card, compact && styles.cardCompact]}>
      <View style={styles.illustrationWrap}>
        <VariantIllustration variant={variant} />
      </View>

      <Text style={[styles.kicker, { color: cfg.accentColor }]}>{cfg.kicker}</Text>
      <Text style={styles.title}>{title || cfg.defaultTitle}</Text>
      <Text style={styles.description}>{description || cfg.defaultDescription}</Text>

      {primaryActionLabel && onPrimaryAction ? (
        <Pressable
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          onPress={onPrimaryAction}
          accessibilityRole="button"
          accessibilityLabel={primaryActionLabel}
        >
          <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
          <Text style={styles.primaryBtnText}>{primaryActionLabel}</Text>
        </Pressable>
      ) : null}

      {secondaryActionLabel && onSecondaryAction ? (
        <Pressable
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          onPress={onSecondaryAction}
          disabled={secondaryLoading}
          accessibilityRole="button"
          accessibilityLabel={secondaryActionLabel}
        >
          {secondaryLoading ? (
            <ActivityIndicator size="small" color={colors.darkButton} />
          ) : (
            <Text style={styles.secondaryBtnText}>{secondaryActionLabel}</Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardCompact: {
    padding: spacing.lg,
  },
  illustrationWrap: {
    marginBottom: spacing.xs,
  },
  kicker: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.primaryText,
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  description: {
    fontSize: 13.5,
    color: colors.secondaryText,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
    marginBottom: spacing.xs,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.darkButton,
    paddingHorizontal: spacing.xl,
    paddingVertical: 13,
    borderRadius: radius.full,
    width: '100%',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: 11,
    borderRadius: radius.full,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    width: '100%',
  },
  secondaryBtnText: {
    color: colors.primaryText,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.85,
  },
});
