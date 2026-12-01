import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { CONFIG } from '@/src/config';
import { analyticsApi, authApi, getDashboardData } from '@/src/services/api';
import type { DashboardData } from '@/src/features/dashboard/dashboard.types';
import type { LifeScoreHistoryPoint, CorrelationResponse } from '@/src/types/api.types';

import LifeScoreHero from '@/src/components/dashboard/LifeScoreHero';
import MetricGrid from '@/src/components/dashboard/MetricGrid';
import ScoreBreakdown from '@/src/components/dashboard/ScoreBreakdown';
import LifeScoreTrend from '@/src/components/dashboard/LifeScoreTrend';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { ScoreBadge } from '@/src/components/ui/ScoreBadge';
import { getScoreClassification } from '@/src/utils/scoreClassification';

const TIMEFRAMES = ['7D', '14D', '30D', '90D'] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

const TIMEFRAME_DAYS: Record<Timeframe, number> = {
  '7D': 7,
  '14D': 14,
  '30D': 30,
  '90D': 90,
};

export default function AnalyticsScreen() {
  const insets = useSafeAreaInsets();
  const [timeframe, setTimeframe] = useState<Timeframe>('30D');
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [historyPoints, setHistoryPoints] = useState<LifeScoreHistoryPoint[]>([]);
  const [correlations, setCorrelations] = useState<CorrelationResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchAnalytics = useCallback(async () => {
    const days = TIMEFRAME_DAYS[timeframe];
    try {
      const [dash, history, corrs] = await Promise.all([
        getDashboardData(),
        analyticsApi.getLifeScoreHistory(days).catch(() => [] as LifeScoreHistoryPoint[]),
        analyticsApi.getCorrelations().catch(() => [] as CorrelationResponse[]),
      ]);
      setDashboardData(dash);
      setHistoryPoints(history || []);
      setCorrelations(corrs || []);
    } catch (err) {
      console.warn('[LifeLens] Failed to load analytics:', err);
      Alert.alert(
        'Backend Not Running',
        `Without backend, no entry.\n\nCould not fetch analytics telemetry from ${CONFIG.API_URL}.\n\nPlease ensure the backend server is running.`,
        [{ text: 'Retry', onPress: () => fetchAnalytics() }]
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [timeframe]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchAnalytics();
  };

  const categories = (dashboardData?.scoreBreakdown || []).map((sb) => ({
    name: sb.category.charAt(0).toUpperCase() + sb.category.slice(1),
    score: sb.score,
    color: sb.color,
  }));

  // Build trend points from live API or fallback to dashboard trend data
  const trendPoints =
    historyPoints.length > 0
      ? historyPoints.map((pt) => ({
          day: pt.date.slice(5), // "MM-DD"
          life: pt.life_score,
          sleep: pt.sleep_score,
          productivity: pt.productivity_score,
        }))
      : (dashboardData?.trendData || []).map((t) => ({
          day: t.date.slice(5) || t.date,
          life: t.lifeScore,
          sleep: t.sleep,
          productivity: t.productivity,
        }));

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{
          paddingTop: spacing.sm,
          paddingBottom: 130,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.darkButton}
            colors={[colors.darkButton]}
          />
        }
      >
        {/* Screen Header */}
        <View style={styles.header}>
          <View style={styles.headerTop}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Pressable
                onPress={() =>
                  router.canGoBack() ? router.back() : router.replace('/(tabs)/home')
                }
                accessibilityRole="button"
                accessibilityLabel="Back to Home"
                hitSlop={8}
                style={styles.backButton}
              >
                <Ionicons name="arrow-back" size={20} color={colors.primaryText} />
              </Pressable>
              <Text style={styles.headerTitle}>Analytics</Text>
            </View>
            <View style={styles.timeframeRow}>
              {TIMEFRAMES.map((tf) => (
                <Pressable
                  key={tf}
                  style={[styles.timeframeBtn, timeframe === tf && styles.timeframeBtnActive]}
                  onPress={() => setTimeframe(tf)}
                  accessibilityRole="button"
                  accessibilityLabel={`Timeframe ${tf}`}
                  accessibilityState={{ selected: timeframe === tf }}
                >
                  <Text
                    style={[styles.timeframeText, timeframe === tf && styles.timeframeTextActive]}
                  >
                    {tf}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <Text style={styles.headerSubtitle}>
            Deep performance telemetry, biometrics & category analytics
          </Text>
        </View>

        {loading && !refreshing ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" color={colors.darkButton} />
            <Text style={styles.loadingText}>Loading analytics telemetry...</Text>
          </View>
        ) : trendPoints.length === 0 && !dashboardData?.latestEntry ? (
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
            <EmptyState
              variant="analytics"
              primaryActionLabel="Log First Entry"
              onPrimaryAction={() => router.push('/(tabs)/new-entry')}
              secondaryActionLabel="Load 35-Day Demo Data"
              onSecondaryAction={async () => {
                await authApi.loadDemoData(false);
                fetchAnalytics();
              }}
            />
          </View>
        ) : (
          <>
            {/* Life Score Hero Card */}
            {dashboardData?.lifeScore && (
              <LifeScoreHero
                score={dashboardData.lifeScore.overall}
                change={dashboardData.lifeScore.change}
              />
            )}

            {/* Metric Grid (4 Domain Cards) */}
            <View style={styles.sectionTitleRow}>
              <Text style={styles.sectionTitle}>Domain Breakdown</Text>
              <Text style={styles.sectionSubtitle}>Core life pillars evaluated</Text>
            </View>
            <MetricGrid metrics={categories} />

            {/* Weighted Category Progress */}
            {categories.length > 0 && (
              <>
                <View style={styles.sectionTitleRow}>
                  <Text style={styles.sectionTitle}>Weighted Scoring</Text>
                  <Text style={styles.sectionSubtitle}>Individual category impact</Text>
                </View>
                <ScoreBreakdown categories={categories} />
              </>
            )}

            {/* Multi-Metric Comparative Trend Chart */}
            {trendPoints.length > 0 && <LifeScoreTrend data={trendPoints} />}

            {/* Pearson Correlation Discoveries */}
            {correlations.length > 0 && (
              <View style={styles.section}>
                <View style={styles.sectionTitleRow}>
                  <Text style={styles.sectionTitle}>Correlation Telemetry</Text>
                  <Text style={styles.sectionSubtitle}>
                    Discovered habit couplings (r-coefficient)
                  </Text>
                </View>
                <View style={styles.correlationsList}>
                  {correlations.slice(0, 4).map((c, idx) => (
                    <View key={idx} style={styles.corrCard}>
                      <View style={styles.corrTop}>
                        <Text style={styles.corrPair}>
                          {c.name_a} ↔ {c.name_b}
                        </Text>
                        <View
                          style={[
                            styles.rBadge,
                            {
                              backgroundColor:
                                c.r > 0 ? 'rgba(0, 212, 170, 0.15)' : 'rgba(255, 99, 109, 0.15)',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.rText,
                              { color: c.r > 0 ? colors.primary : colors.error },
                            ]}
                          >
                            r = {c.r.toFixed(2)}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.corrInsight}>{c.insight_message}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* Deep Focus & Cognitive Diagnostics Card */}
            <View style={styles.diagnosticCard}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <Ionicons name="flash-outline" size={20} color={colors.primary} />
                  <Text style={styles.cardTitle}>Cognitive & Focus Diagnostics</Text>
                </View>
                <View style={styles.efficiencyBadge}>
                  <Text style={styles.efficiencyText}>Optimal</Text>
                </View>
              </View>

              <View style={styles.diagGrid}>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Deep Work</Text>
                  <Text style={styles.diagValue}>
                    {dashboardData?.lifeScore?.productivity != null
                      ? `${(dashboardData.lifeScore.productivity / 16).toFixed(1)} hrs`
                      : '5.5 hrs'}
                  </Text>
                  <Text style={styles.diagSub}>Daily target on track</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Focus Stability</Text>
                  {(() => {
                    const focusScore =
                      dashboardData?.lifeScore?.productivity != null
                        ? Math.round(dashboardData.lifeScore.productivity)
                        : 94;
                    const focusClass = getScoreClassification(focusScore);
                    return (
                      <>
                        <Text
                          style={[
                            styles.diagValue,
                            focusClass.isValid && { color: focusClass.color },
                          ]}
                        >
                          {focusScore}%
                        </Text>
                        <ScoreBadge
                          score={focusScore}
                          size="xs"
                          showScore={false}
                          style={{ marginVertical: 2 }}
                        />
                      </>
                    );
                  })()}
                  <Text style={styles.diagSub}>Flow sustained</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Distraction Ratio</Text>
                  <Text style={[styles.diagValue, { color: colors.green }]}>Low</Text>
                  <Text style={styles.diagSub}>Within boundaries</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Habit Velocity</Text>
                  <Text style={[styles.diagValue, { color: colors.blue }]}>Top Tier</Text>
                  <Text style={styles.diagSub}>Consistency rising</Text>
                </View>
              </View>
            </View>

            {/* Biometrics & Recovery Card */}
            <View style={styles.diagnosticCard}>
              <View style={styles.cardHeader}>
                <View style={styles.cardHeaderLeft}>
                  <Ionicons name="pulse-outline" size={20} color={colors.red} />
                  <Text style={styles.cardTitle}>Recovery & Biometrics</Text>
                </View>
                <View
                  style={[styles.efficiencyBadge, { backgroundColor: 'rgba(66, 215, 122, 0.15)' }]}
                >
                  <Text style={[styles.efficiencyText, { color: colors.green }]}>Active</Text>
                </View>
              </View>

              <View style={styles.diagGrid}>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Sleep Index</Text>
                  {(() => {
                    const sleepScore =
                      dashboardData?.lifeScore?.sleep != null
                        ? Math.round(dashboardData.lifeScore.sleep)
                        : 85;
                    const sleepClass = getScoreClassification(sleepScore);
                    return (
                      <>
                        <Text
                          style={[
                            styles.diagValue,
                            sleepClass.isValid && { color: sleepClass.color },
                          ]}
                        >
                          {sleepScore}%
                        </Text>
                        <ScoreBadge
                          score={sleepScore}
                          size="xs"
                          showScore={false}
                          style={{ marginVertical: 2 }}
                        />
                      </>
                    );
                  })()}
                  <Text style={styles.diagSub}>Recovery efficiency</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Health Index</Text>
                  {(() => {
                    const healthScore =
                      dashboardData?.lifeScore?.health != null
                        ? Math.round(dashboardData.lifeScore.health)
                        : 80;
                    const healthClass = getScoreClassification(healthScore);
                    return (
                      <>
                        <Text
                          style={[
                            styles.diagValue,
                            healthClass.isValid && { color: healthClass.color },
                          ]}
                        >
                          {healthScore}%
                        </Text>
                        <ScoreBadge
                          score={healthScore}
                          size="xs"
                          showScore={false}
                          style={{ marginVertical: 2 }}
                        />
                      </>
                    );
                  })()}
                  <Text style={styles.diagSub}>Movement foundation</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Finance Index</Text>
                  {(() => {
                    const financeScore =
                      dashboardData?.lifeScore?.finance != null
                        ? Math.round(dashboardData.lifeScore.finance)
                        : 90;
                    const financeClass = getScoreClassification(financeScore);
                    return (
                      <>
                        <Text
                          style={[
                            styles.diagValue,
                            financeClass.isValid && { color: financeClass.color },
                          ]}
                        >
                          {financeScore}%
                        </Text>
                        <ScoreBadge
                          score={financeScore}
                          size="xs"
                          showScore={false}
                          style={{ marginVertical: 2 }}
                        />
                      </>
                    );
                  })()}
                  <Text style={styles.diagSub}>Budget discipline</Text>
                </View>
                <View style={styles.diagItem}>
                  <Text style={styles.diagLabel}>Net Adjustment</Text>
                  <Text style={[styles.diagValue, { color: colors.blue }]}>
                    {dashboardData?.lifeScore?.change != null
                      ? `${dashboardData.lifeScore.change >= 0 ? '+' : ''}${dashboardData.lifeScore.change.toFixed(1)}`
                      : '+1.5'}
                  </Text>
                  <Text style={styles.diagSub}>vs Yesterday</Text>
                </View>
              </View>
            </View>
          </>
        )}
      </ScrollView>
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
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: colors.primaryText,
  },
  timeframeRow: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.full,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  timeframeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  timeframeBtnActive: {
    backgroundColor: colors.darkButton,
  },
  timeframeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.secondaryText,
  },
  timeframeTextActive: {
    color: '#FFFFFF',
  },
  headerSubtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    lineHeight: 20,
  },
  sectionTitleRow: {
    paddingHorizontal: spacing.xl,
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primaryText,
  },
  sectionSubtitle: {
    fontSize: 12,
    color: colors.secondaryText,
    marginTop: 2,
  },
  section: {
    marginTop: spacing.md,
  },
  correlationsList: {
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  corrCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
    gap: 4,
  },
  corrTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  corrPair: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  rBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  rText: {
    fontSize: 11,
    fontWeight: '800',
  },
  corrInsight: {
    fontSize: 12,
    color: colors.secondaryText,
    lineHeight: 16,
  },
  diagnosticCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    marginHorizontal: spacing.xl,
    marginTop: spacing.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primaryText,
  },
  efficiencyBadge: {
    backgroundColor: colors.softGreen,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
  },
  efficiencyText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803D',
  },
  diagGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  diagItem: {
    width: '45%',
    gap: 2,
  },
  diagLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  diagValue: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  diagSub: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  centerContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: spacing.md,
  },
  loadingText: {
    fontSize: 14,
    color: colors.textMuted,
  },
});
