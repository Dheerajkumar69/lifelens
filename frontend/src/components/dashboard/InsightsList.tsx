import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';

interface InsightItem {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
}

interface InsightsListProps {
  insights?: InsightItem[];
}

export default function InsightsList({ insights = [] }: InsightsListProps) {
  if (insights.length === 0) {
    return (
      <View style={styles.card}>
        <Text style={styles.title}>All Insights</Text>
        <Text style={styles.emptyText}>
          No insights available yet. Continue logging your daily activities to generate personalized
          insights.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>All Insights</Text>
      {insights.map((item, index) => (
        <Pressable
          key={item.id}
          style={[styles.row, index === insights.length - 1 && styles.lastRow]}
        >
          <View style={styles.iconContainer}>
            <Ionicons
              name={item.icon as React.ComponentProps<typeof Ionicons>['name']}
              size={18}
              color="#66300C"
            />
          </View>
          <View style={styles.content}>
            <Text style={styles.itemTitle}>{item.title}</Text>
            <Text style={styles.itemSubtitle}>{item.subtitle}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  title: {
    color: colors.primaryText,
    fontSize: 16,
    fontWeight: '800',
    marginBottom: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.md,
  },
  lastRow: {
    borderBottomWidth: 0,
  },
  iconContainer: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceSecondary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    flex: 1,
  },
  itemTitle: {
    color: colors.primaryText,
    fontSize: 14,
    fontWeight: '700',
  },
  itemSubtitle: {
    color: colors.secondaryText,
    fontSize: 12,
    marginTop: 2,
  },
  emptyText: {
    fontSize: 13,
    color: colors.secondaryText,
    lineHeight: 19,
  },
});
