import React, { useState, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Text,
  StatusBar,
  Alert,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { CONFIG } from '@/src/config';
import { DashboardData } from '@/src/features/dashboard/dashboard.types';
import { getDashboardData, authApi, briefingsApi, entriesApi } from '@/src/services/api';

import DashboardHeader from '@/src/components/dashboard/DashboardHeader';
import WeeklyDateSelector from '@/src/components/dashboard/WeeklyDateSelector';
import LifeScoreCard from '@/src/components/dashboard/LifeScoreCard';
import LifeStatsGrid from '@/src/components/dashboard/LifeStatsGrid';
import TrendCard from '@/src/components/dashboard/TrendCard';
import AlertsModal from '@/src/components/dashboard/AlertsModal';
import {
  DailyBriefingCard,
  MorningBriefingModal,
  WeeklyStoryModal,
} from '@/src/components/briefings';
import {
  WorkoutModal,
  SleepTrackerModal,
  FocusTimerModal,
  TransactionModal,
  ScreenTimeModal,
  HabitsMatrix,
} from '@/src/components/telemetry';
import type { User, WeeklyReviewStory, DailyEntry } from '@/src/types/api.types';

export default function DashboardScreen() {
  const insets = useSafeAreaInsets();
  const [data, setData] = useState<DashboardData | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendOffline, setBackendOffline] = useState(false);

  // Date selection state
  const todayStr = React.useMemo(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [selectedDateEntry, setSelectedDateEntry] = useState<DailyEntry | null>(null);

  const selectedDateLabel = React.useMemo(() => {
    if (selectedDate === todayStr) return "Today's";
    try {
      const [y, m, d] = selectedDate.split('-').map(Number);
      const dateObj = new Date(y, m - 1, d);
      return dateObj.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return selectedDate;
    }
  }, [selectedDate, todayStr]);

  const trendPoints = React.useMemo(() => {
    if (!data?.trendData) return [];
    return data.trendData.map((t, index) => ({
      day: t.date || `D${index + 1}`,
      value: t.lifeScore,
    }));
  }, [data?.trendData]);

  // Modals state
  const [showMorningBriefingModal, setShowMorningBriefingModal] = useState(false);
  const [weeklyStory, setWeeklyStory] = useState<WeeklyReviewStory | null>(null);
  const [showWeeklyStoryModal, setShowWeeklyStoryModal] = useState(false);
  const [showAlertsModal, setShowAlertsModal] = useState(false);
  const [unreadAlertCount, setUnreadAlertCount] = useState(0);

  // Telemetry modals
  const [showWorkoutModal, setShowWorkoutModal] = useState(false);
  const [showSleepModal, setShowSleepModal] = useState(false);
  const [showFocusModal, setShowFocusModal] = useState(false);
  const [showTransactionModal, setShowTransactionModal] = useState(false);
  const [showScreenTimeModal, setShowScreenTimeModal] = useState(false);

  const handleSelectDate = useCallback(
    async (dateStr: string) => {
      setSelectedDate(dateStr);
      if (dateStr === todayStr && data?.latestEntry && data.latestEntry.date === todayStr) {
        setSelectedDateEntry(data.latestEntry);
        return;
      }
      try {
        const entry = await entriesApi.getByDate(dateStr);
        setSelectedDateEntry(entry);
      } catch {
        setSelectedDateEntry(null);
      }
    },
    [todayStr, data?.latestEntry]
  );

  const handleOpenWeeklyStory = async () => {
    try {
      const story = await briefingsApi.getWeekly();
      setWeeklyStory(story);
      setShowWeeklyStoryModal(true);
    } catch {
      Alert.alert(
        'Weekly Story',
        'Weekly review is not available yet. Log a few days of data and try again.'
      );
    }
  };

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setBackendOffline(false);
      const [fetchedData, user] = await Promise.all([
        getDashboardData(),
        authApi.me().catch(() => null),
      ]);
      setData(fetchedData);
      if (user) setCurrentUser(user);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[LifeLens] Failed to load dashboard data:', msg);
      setBackendOffline(true);
      setData(null);
      Alert.alert(
        'Backend Not Running',
        `Without backend, no entry.\n\nCould not fetch dashboard telemetry from ${CONFIG.API_URL}.\n\nPlease ensure the backend server is running.`,
        [
          {
            text: 'Retry Connection',
            onPress: () => loadData(),
          },
        ]
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  if (loading) {
    return (
      <View style={[styles.container, styles.centerContent]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (backendOffline || !data) {
    return (
      <View style={[styles.container, styles.centerContent, { padding: spacing.xl }]}>
        <Ionicons
          name="cloud-offline"
          size={54}
          color="#DC2626"
          style={{ marginBottom: spacing.md }}
        />
        <Text style={[styles.sectionTitle, { color: '#DC2626', marginBottom: 4 }]}>
          BACKEND SERVER OFFLINE
        </Text>
        <Text
          style={[
            styles.errorText,
            {
              textAlign: 'center',
              marginBottom: spacing.sm,
              fontWeight: '800',
              color: colors.primaryText,
            },
          ]}
        >
          Without backend, no entry.
        </Text>
        <Text
          style={[
            styles.quickNavSubtitle,
            { textAlign: 'center', marginBottom: spacing.xl, maxWidth: 320, lineHeight: 18 },
          ]}
        >
          LifeLens strictly streams real data from your FastAPI backend server ({CONFIG.API_URL}).
          Start the backend server and tap retry.
        </Text>
        <Pressable
          style={({ pressed }) => [
            {
              backgroundColor: colors.darkButton,
              paddingHorizontal: spacing.xxl,
              paddingVertical: 14,
              borderRadius: radius.full,
            },
            pressed && { opacity: 0.85 },
          ]}
          onPress={loadData}
          accessibilityRole="button"
          accessibilityLabel="Retry backend connection"
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 14 }}>
            Retry Connection
          </Text>
        </Pressable>
      </View>
    );
  }

  const activeEntry =
    selectedDateEntry !== null
      ? selectedDateEntry
      : selectedDate === todayStr
        ? data.latestEntry
        : null;

  const daysTracked =
    data.daysTracked !== undefined
      ? data.daysTracked
      : data.trendData?.length || (data.latestEntry ? 1 : 0);
  const isFirstUseEmpty = daysTracked === 0;
  const hasTodayEntry = Boolean(data.latestEntry && data.latestEntry.date === todayStr);
  const loggedDates = (data.trendData ?? []).map((t) => t.date).filter(Boolean);
  const userCurrency = currentUser?.currency || 'INR';

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle="dark-content" />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: 130, paddingTop: spacing.xs }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header with Avatar, Greeting, Gemini AI Shortcut & Notifications */}
        <DashboardHeader
          name={currentUser?.full_name || 'LifeLens Member'}
          hasUnreadAlerts={unreadAlertCount > 0}
          onAvatarPress={() => router.push('/(tabs)/settings')}
          onAiPress={() => router.push('/chat')}
          onBellPress={() => setShowAlertsModal(true)}
        />

        {/* Persistent "Log today's entry" banner until first/today's entry is submitted */}
        {(isFirstUseEmpty || !hasTodayEntry) && (
          <Pressable
            style={({ pressed }) => [styles.logBanner, pressed && styles.cardPressed]}
            onPress={() =>
              router.push({
                pathname: '/(tabs)/new-entry',
                params: { date: todayStr },
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Log today's entry"
          >
            <View style={styles.logBannerLeft}>
              <View style={styles.logBannerIcon}>
                <Ionicons name="sunny" size={18} color={colors.darkButton} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.logBannerTitle}>
                  {isFirstUseEmpty ? "Start by logging today's entry" : "Log today's entry"}
                </Text>
                <Text style={styles.logBannerSub}>
                  {isFirstUseEmpty
                    ? 'Record your first check-in to unlock your Life Score & AI briefing.'
                    : 'Keep your streak alive — add today’s sleep, focus & spend.'}
                </Text>
              </View>
            </View>
            <View style={styles.logBannerCta}>
              <Text style={styles.logBannerCtaText}>Log</Text>
              <Ionicons name="arrow-forward" size={14} color="#FFFFFF" />
            </View>
          </Pressable>
        )}

        {/* Weekly Date Selector Strip */}
        <WeeklyDateSelector
          selectedDate={selectedDate}
          onSelectDate={handleSelectDate}
          daysTracked={daysTracked}
          loggedDates={loggedDates}
        />

        {isFirstUseEmpty ? (
          <View style={styles.emptyHeroCard}>
            <View style={styles.emptyIllustration}>
              <View style={styles.emptyOuterRing}>
                <View style={styles.emptyInnerCircle}>
                  <Ionicons name="compass-outline" size={44} color={colors.darkButton} />
                </View>
              </View>
            </View>
            <Text style={styles.emptyKicker}>YOUR JOURNEY STARTS HERE</Text>
            <Text style={styles.emptyTitle}>No days tracked yet</Text>
            <Text style={styles.emptyDesc}>
              LifeLens turns a 30-second daily check-in into sleep recovery insights, budget
              forecasts, and productivity predictions.
            </Text>

            <View style={styles.unlockList}>
              <View style={styles.unlockRow}>
                <Ionicons name="checkmark-circle" size={18} color="#16A34A" />
                <Text style={styles.unlockText}>Day 1: Instant Life Score & Morning Briefing</Text>
              </View>
              <View style={styles.unlockRow}>
                <Ionicons name="trending-up" size={18} color="#2563EB" />
                <Text style={styles.unlockText}>Day 3: Trend Charts & Circadian Drift Alerts</Text>
              </View>
              <View style={styles.unlockRow}>
                <Ionicons name="sparkles" size={18} color="#7C3AED" />
                <Text style={styles.unlockText}>Day 7: ML Correlations & Behavioral Clusters</Text>
              </View>
            </View>

            <Pressable
              style={({ pressed }) => [styles.emptyPrimaryBtn, pressed && styles.cardPressed]}
              onPress={() =>
                router.push({
                  pathname: '/(tabs)/new-entry',
                  params: { date: todayStr },
                })
              }
              accessibilityRole="button"
              accessibilityLabel="Start by logging your first day"
            >
              <Ionicons name="add-circle-outline" size={20} color="#FFFFFF" />
              <Text style={styles.emptyPrimaryBtnText}>Start by Logging Your First Day</Text>
            </Pressable>

            <Pressable
              style={styles.emptySecondaryBtn}
              onPress={() => router.push('/(tabs)/settings')}
              accessibilityRole="button"
              accessibilityLabel="Configure monthly budget"
            >
              <Text style={styles.emptySecondaryBtnText}>Adjust Monthly Budget & Currency</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Daily Morning Briefing Card (if present) */}
            {data.morningBriefing && (
              <DailyBriefingCard
                briefing={data.morningBriefing}
                userName={currentUser?.full_name || 'LifeLens Member'}
                onOpenMorningModal={() => setShowMorningBriefingModal(true)}
                onOpenWeeklyModal={handleOpenWeeklyStory}
              />
            )}

            {/* Life Score & Domain Progress Card */}
            {data.lifeScore && (
              <LifeScoreCard
                score={data.lifeScore.overall}
                change={data.lifeScore.change}
                categories={data.scoreBreakdown?.map((sb) => ({
                  name: sb.category,
                  score: sb.score,
                  color: sb.color,
                }))}
              />
            )}

            {/* Consolidated Daily Life Stats Grid (Steps, Sleep, Focus, Expenses, Screen Time, Wellbeing) */}
            <LifeStatsGrid
              entry={activeEntry}
              stepGoal={10000}
              dateLabel={selectedDateLabel}
              isToday={selectedDate === todayStr}
              currency={userCurrency}
              onOpenWorkout={() => setShowWorkoutModal(true)}
              onOpenSleep={() => setShowSleepModal(true)}
              onOpenFocus={() => setShowFocusModal(true)}
              onOpenTransaction={() => setShowTransactionModal(true)}
              onOpenScreenTime={() => setShowScreenTimeModal(true)}
              onOpenNewEntry={() =>
                router.push({
                  pathname: '/(tabs)/new-entry',
                  params: { date: selectedDate },
                })
              }
            />

            {/* Daily Habits & Recurring Rituals */}
            <HabitsMatrix onStreakUpdate={loadData} />

            {/* 7-Day / 30-Day Score Trend Card */}
            {trendPoints.length > 0 && (
              <TrendCard data={trendPoints} latestScore={data.lifeScore?.overall} />
            )}
          </>
        )}

        {/* Quick Navigation Hub */}
        <View style={styles.quickNavSection}>
          <Text style={styles.sectionTitle}>EXPLORE</Text>
          <View style={styles.quickNavGrid}>
            <Pressable
              style={({ pressed }) => [styles.quickNavCard, pressed && styles.cardPressed]}
              onPress={() => router.push('/(tabs)/new-entry')}
              accessibilityRole="button"
              accessibilityLabel="Log today's entry"
            >
              <View style={[styles.navIconWrap, { backgroundColor: '#FFEAE0' }]}>
                <Ionicons name="add-circle" size={20} color="#C05621" />
              </View>
              <Text style={styles.quickNavTitle}>Log Today</Text>
              <Text style={styles.quickNavSubtitle}>Record journal</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.quickNavCard, pressed && styles.cardPressed]}
              onPress={() => router.push('/(tabs)/analytics')}
              accessibilityRole="button"
              accessibilityLabel="View comprehensive analytics"
            >
              <View style={[styles.navIconWrap, { backgroundColor: '#E9F3FB' }]}>
                <Ionicons name="stats-chart" size={20} color="#2B6CB0" />
              </View>
              <Text style={styles.quickNavTitle}>Analytics</Text>
              <Text style={styles.quickNavSubtitle}>Correlations</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.quickNavCard, pressed && styles.cardPressed]}
              onPress={() => router.push('/(tabs)/insights')}
              accessibilityRole="button"
              accessibilityLabel="View behavioral insights"
            >
              <View style={[styles.navIconWrap, { backgroundColor: '#F3EBF9' }]}>
                <Ionicons name="bulb" size={20} color="#6B46C1" />
              </View>
              <Text style={styles.quickNavTitle}>Insights</Text>
              <Text style={styles.quickNavSubtitle}>AI patterns</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [styles.quickNavCard, pressed && styles.cardPressed]}
              onPress={() => router.push('/(tabs)/history')}
              accessibilityRole="button"
              accessibilityLabel="View history timeline"
            >
              <View style={[styles.navIconWrap, { backgroundColor: '#EFF6E6' }]}>
                <Ionicons name="calendar" size={20} color="#486B2F" />
              </View>
              <Text style={styles.quickNavTitle}>History</Text>
              <Text style={styles.quickNavSubtitle}>All logs</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Daily Morning Briefing Modal */}
      <MorningBriefingModal
        visible={showMorningBriefingModal}
        briefing={data.morningBriefing}
        userName={currentUser?.full_name || 'LifeLens Member'}
        onClose={() => setShowMorningBriefingModal(false)}
      />

      {/* Weekly Review Story Modal */}
      <WeeklyStoryModal
        visible={showWeeklyStoryModal}
        story={weeklyStory}
        onClose={() => setShowWeeklyStoryModal(false)}
      />

      {/* Lifestyle Alerts & Anomaly Center Modal */}
      <AlertsModal
        visible={showAlertsModal}
        onClose={() => setShowAlertsModal(false)}
        onAlertCountChange={setUnreadAlertCount}
      />

      {/* Telemetry Modals (Accessible directly from LifeStatsGrid) */}
      <WorkoutModal
        visible={showWorkoutModal}
        initialSteps={data?.latestEntry?.steps ?? 0}
        onClose={() => setShowWorkoutModal(false)}
        onSuccess={() => {
          setShowWorkoutModal(false);
          loadData();
        }}
      />

      <SleepTrackerModal
        visible={showSleepModal}
        onClose={() => setShowSleepModal(false)}
        onSuccess={() => {
          setShowSleepModal(false);
          loadData();
        }}
      />

      <FocusTimerModal
        visible={showFocusModal}
        onClose={() => setShowFocusModal(false)}
        onSuccess={() => {
          setShowFocusModal(false);
          loadData();
        }}
      />

      <TransactionModal
        visible={showTransactionModal}
        currency={userCurrency}
        onClose={() => setShowTransactionModal(false)}
        onSuccess={() => {
          setShowTransactionModal(false);
          loadData();
        }}
      />

      <ScreenTimeModal
        visible={showScreenTimeModal}
        onClose={() => setShowScreenTimeModal(false)}
        onSuccess={() => {
          setShowScreenTimeModal(false);
          loadData();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centerContent: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollView: {
    flex: 1,
  },
  errorText: {
    color: colors.textSecondary,
    fontSize: 15,
    fontWeight: '500',
  },
  quickNavSection: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: colors.secondaryText,
    marginBottom: spacing.md,
  },
  quickNavGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  quickNavCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.97 }],
  },
  navIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  quickNavTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  quickNavSubtitle: {
    fontSize: 10,
    fontWeight: '500',
    color: colors.textMuted,
    marginTop: 2,
    textAlign: 'center',
  },
  logBanner: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
    backgroundColor: '#FFF4EC',
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: '#F6D5BE',
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  logBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  logBannerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFE4D4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.primaryText,
  },
  logBannerSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
  },
  logBannerCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.darkButton,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.full,
  },
  logBannerCtaText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  emptyHeroCard: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
  },
  emptyIllustration: {
    marginBottom: spacing.xs,
  },
  emptyOuterRing: {
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: '#FFF4EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyInnerCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#FFE4D4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyKicker: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: colors.darkButton,
  },
  emptyTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.primaryText,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  unlockList: {
    width: '100%',
    backgroundColor: colors.background,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: spacing.sm,
  },
  unlockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  unlockText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryText,
    flex: 1,
  },
  emptyPrimaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.darkButton,
    paddingVertical: 15,
    borderRadius: radius.full,
    marginTop: spacing.xs,
  },
  emptyPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  emptySecondaryBtn: {
    paddingVertical: 6,
  },
  emptySecondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.darkButton,
  },
});
