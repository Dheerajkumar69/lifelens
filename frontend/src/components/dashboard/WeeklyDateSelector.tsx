/**
 * WeeklyDateSelector – LifeLens Dashboard Component
 *
 * Horizontal 7-day strip inspired by the reference design:
 * Rounded pill buttons displaying day initial and date number,
 * with active day highlighted in warm peach / dark brown.
 */

import React, { useState, useMemo } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Platform } from 'react-native';

import { colors } from '@/src/theme/colors';
import { radius } from '@/src/theme/radius';
import { spacing } from '@/src/theme/spacing';

interface DayItem {
  date: Date;
  dayName: string;
  dayNumber: number;
  dateStr: string;
  isToday: boolean;
}

export interface WeeklyDateSelectorProps {
  selectedDate?: string;
  onSelectDate?: (dateStr: string) => void;
  daysTracked?: number;
  loggedDates?: string[];
}

export default function WeeklyDateSelector({
  selectedDate,
  onSelectDate,
  daysTracked,
  loggedDates,
}: WeeklyDateSelectorProps) {
  const days: DayItem[] = useMemo(() => {
    const list: DayItem[] = [];
    const today = new Date();
    // Generate 7 days centered on today (-3 to +3)
    for (let offset = -3; offset <= 3; offset++) {
      const d = new Date(today);
      d.setDate(today.getDate() + offset);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;
      const dayName = d.toLocaleDateString('en-US', { weekday: 'narrow' });
      list.push({
        date: d,
        dayName,
        dayNumber: d.getDate(),
        dateStr,
        isToday: offset === 0,
      });
    }
    return list;
  }, []);

  const todayDateStr = useMemo(
    () => days.find((d) => d.isToday)?.dateStr || days[3]?.dateStr || '',
    [days]
  );

  // Maintain internal fallback state so pills are immediately interactive even uncontrolled
  const [internalSelected, setInternalSelected] = useState<string>(todayDateStr);

  const currentSelected = selectedDate !== undefined ? selectedDate : internalSelected;

  const handleDayPress = (dateStr: string) => {
    setInternalSelected(dateStr);
    onSelectDate?.(dateStr);
  };

  const loggedSet = useMemo(() => new Set(loggedDates ?? []), [loggedDates]);
  const isEmpty = daysTracked === 0;

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled={true}
        contentContainerStyle={styles.scrollContent}
      >
        {days.map((item) => {
          const isSelected = item.dateStr === currentSelected;
          const hasLog = loggedSet.has(item.dateStr);
          return (
            <Pressable
              key={item.dateStr}
              style={({ pressed }) => [
                styles.dayPill,
                isEmpty && !item.isToday && styles.dayPillEmpty,
                isSelected && styles.dayPillActive,
                pressed && styles.dayPillPressed,
              ]}
              onPress={() => handleDayPress(item.dateStr)}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
              pressRetentionOffset={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${item.dayName} ${item.dayNumber}${isSelected ? ', selected' : ''}`}
            >
              <Text
                style={[
                  styles.dayName,
                  isEmpty && !item.isToday && styles.dayTextMuted,
                  isSelected && styles.dayNameActive,
                ]}
                selectable={false}
              >
                {item.dayName}
              </Text>
              <View style={[styles.numberCircle, isSelected && styles.numberCircleActive]}>
                <Text
                  style={[
                    styles.dayNumber,
                    isEmpty && !item.isToday && styles.dayTextMuted,
                    isSelected && styles.dayNumberActive,
                  ]}
                  selectable={false}
                >
                  {item.dayNumber}
                </Text>
              </View>
              {(hasLog || (item.isToday && !isSelected)) && (
                <View style={[styles.todayDot, isSelected && styles.dotOnActive]} />
              )}
            </Pressable>
          );
        })}
      </ScrollView>
      {isEmpty && (
        <View style={styles.emptyHintRow}>
          <Text style={styles.emptyHintText}>
            No days logged yet — select Today to record your first entry
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginVertical: spacing.sm,
  },
  scrollContent: {
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
    flexDirection: 'row',
  },
  dayPill: {
    width: 44,
    height: 70,
    borderRadius: radius.xxl,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    ...Platform.select({
      web: {
        cursor: 'pointer',
        userSelect: 'none',
      },
    }),
  },
  dayPillActive: {
    backgroundColor: colors.darkButton, // #66300C Signature warm dark brown
    borderColor: colors.darkButton,
    shadowColor: colors.darkButton,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  dayPillPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.94 }],
  },
  dayPillEmpty: {
    borderStyle: 'dashed',
    backgroundColor: 'transparent',
    opacity: 0.65,
  },
  dayTextMuted: {
    color: colors.textMuted,
  },
  dotOnActive: {
    backgroundColor: '#FFFFFF',
  },
  emptyHintRow: {
    alignItems: 'center',
    marginTop: 6,
    paddingHorizontal: spacing.xl,
  },
  emptyHintText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
  },
  dayName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  dayNameActive: {
    color: 'rgba(255, 255, 255, 0.75)',
  },
  numberCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberCircleActive: {
    backgroundColor: '#FFB98E', // Warm peach circle for active day number
  },
  dayNumber: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  dayNumberActive: {
    color: colors.darkButton,
  },
  todayDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.primary,
    marginTop: -2,
  },
});
