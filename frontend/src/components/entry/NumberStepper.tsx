import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

import { colors } from '@/src/theme/colors';
import { radius } from '@/src/theme/radius';
import { spacing } from '@/src/theme/spacing';

interface NumberStepperProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  isCurrency?: boolean;
  currencySymbol?: string;
  onChange: (val: number) => void;
  helperText?: string;
  error?: string;
  allowDirectInput?: boolean;
}

export function NumberStepper({
  label,
  value,
  min = 0,
  max = 100,
  step = 1,
  unit = '',
  isCurrency = false,
  currencySymbol = '$',
  onChange,
  helperText,
  error,
  allowDirectInput = true,
}: NumberStepperProps) {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(String(value));

  useEffect(() => {
    if (!editing) {
      setDraftText(String(value));
    }
  }, [value, editing]);

  const handleDecrement = () => {
    const base = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
    const next = Math.max(min, Math.round((base - step) * 100) / 100);
    onChange(next);
  };

  const handleIncrement = () => {
    const base = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
    const next = Math.min(max, Math.round((base + step) * 100) / 100);
    onChange(next);
  };

  const handleTextChange = (text: string) => {
    setDraftText(text);
    const cleaned = text.trim();
    if (cleaned === '' || cleaned === '-' || cleaned === '.') {
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isNaN(parsed)) {
      onChange(step < 1 || isCurrency ? Math.round(parsed * 100) / 100 : Math.round(parsed));
    }
  };

  const handleBlur = () => {
    setEditing(false);
    const parsed = Number(draftText.trim());
    if (draftText.trim() === '' || Number.isNaN(parsed)) {
      setDraftText(String(value));
    } else {
      setDraftText(String(step < 1 || isCurrency ? Math.round(parsed * 100) / 100 : Math.round(parsed)));
    }
  };

  const formatDisplay = (val: number) => {
    if (isCurrency) {
      return `${currencySymbol}${val.toFixed(2)}`;
    }
    if (step < 1) {
      return `${val.toFixed(1)} ${unit}`.trim();
    }
    return `${val.toLocaleString()} ${unit}`.trim();
  };

  return (
    <View style={styles.container}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {helperText ? <Text style={styles.helperText}>{helperText}</Text> : null}
      </View>

      <View style={[styles.controlRow, error ? styles.controlRowError : null]}>
        <Pressable
          onPress={handleDecrement}
          disabled={value <= min}
          style={({ pressed }) => [
            styles.stepButton,
            value <= min && styles.buttonDisabled,
            pressed && styles.buttonPressed,
          ]}
          accessibilityLabel={`Decrease ${label}`}
          accessibilityRole="button"
        >
          <Ionicons
            name="remove"
            size={20}
            color={value <= min ? colors.textMuted : colors.textPrimary}
          />
        </Pressable>

        {allowDirectInput ? (
          <View style={styles.valueInputWrap}>
            {editing ? (
              <TextInput
                style={styles.valueInput}
                value={draftText}
                onChangeText={handleTextChange}
                onBlur={handleBlur}
                keyboardType="decimal-pad"
                autoFocus
                selectTextOnFocus
                accessibilityLabel={`${label} value`}
              />
            ) : (
              <Pressable
                style={styles.valueDisplay}
                onPress={() => {
                  setDraftText(String(value));
                  setEditing(true);
                }}
                accessibilityLabel={`Edit ${label} value, currently ${formatDisplay(value)}`}
                accessibilityRole="button"
              >
                <Text style={[styles.valueText, error ? styles.valueTextError : null]}>
                  {formatDisplay(value)}
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.valueDisplay}>
            <Text style={[styles.valueText, error ? styles.valueTextError : null]}>
              {formatDisplay(value)}
            </Text>
          </View>
        )}

        <Pressable
          onPress={handleIncrement}
          disabled={value >= max}
          style={({ pressed }) => [
            styles.stepButton,
            value >= max && styles.buttonDisabled,
            pressed && styles.buttonPressed,
          ]}
          accessibilityLabel={`Increase ${label}`}
          accessibilityRole="button"
        >
          <Ionicons
            name="add"
            size={20}
            color={value >= max ? colors.textMuted : colors.textPrimary}
          />
        </Pressable>
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: spacing.md,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.xs,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  helperText: {
    fontSize: 12,
    color: colors.textMuted,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 3,
  },
  controlRowError: {
    borderColor: colors.red,
    backgroundColor: '#FFF5F5',
  },
  stepButton: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  buttonPressed: {
    opacity: 0.7,
    backgroundColor: '#EAE1DC',
  },
  buttonDisabled: {
    opacity: 0.35,
  },
  valueInputWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  valueDisplay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    paddingVertical: 6,
  },
  valueInput: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryText,
    textAlign: 'center',
    width: '80%',
    paddingVertical: 4,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}),
  },
  valueText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryText,
  },
  valueTextError: {
    color: colors.red,
  },
  errorText: {
    marginTop: 4,
    fontSize: 12,
    fontWeight: '600',
    color: colors.red,
    paddingHorizontal: 4,
  },
});
