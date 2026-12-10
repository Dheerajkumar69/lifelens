import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  StatusBar,
  Alert,
  ActivityIndicator,
  Modal,
  TextInput,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { colors } from '@/src/theme/colors';
import { spacing } from '@/src/theme/spacing';
import { radius } from '@/src/theme/radius';
import { authApi, entriesApi, getDashboardData, offlineSyncService } from '@/src/services/api';
import type { User, DailyEntry } from '@/src/types/api.types';
import { ConnectorsHubModal } from '@/src/components/connectors/ConnectorsHubModal';
import { ScoreBadge, Toggle } from '@/src/components/ui';
import { getScoreClassification } from '@/src/utils/scoreClassification';
import {
  SUPPORTED_CURRENCIES,
  formatCurrency,
  getCurrencySymbol,
} from '@/src/utils/currency';
import { filterTimezones } from '@/src/utils/timezone';
import {
  getAutoTrackingStatus,
  startAutoTracking,
  stopAutoTracking,
} from '@/src/services/autoTrackingService';

const STORAGE_KEYS = {
  DAILY_INSIGHTS: '@lifelens_settings_daily_insights',
  ANOMALY_ALERTS: '@lifelens_settings_anomaly_alerts',
  FOCUS_TRACKING: '@lifelens_settings_focus_tracking',
  HAPTICS: '@lifelens_settings_haptics',
  CLOUD_SYNC: '@lifelens_settings_cloud_sync',
};

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();

  // User state
  const [user, setUser] = useState<User | null>(null);
  const [entries, setEntries] = useState<DailyEntry[]>([]);
  const [lifeScore, setLifeScore] = useState<number | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [connectorsModalVisible, setConnectorsModalVisible] = useState(false);
  const [bulkCsvModalVisible, setBulkCsvModalVisible] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [bulkImporting, setBulkImporting] = useState(false);
  const [budgetModalVisible, setBudgetModalVisible] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState('35000');
  const [currencyDraft, setCurrencyDraft] = useState('INR');
  const [savingBudget, setSavingBudget] = useState(false);

  // Goals, Timezone, Reminder & Demo Data state
  const [goalsModalVisible, setGoalsModalVisible] = useState(false);
  const [sleepTargetDraft, setSleepTargetDraft] = useState('8.0');
  const [stepGoalDraft, setStepGoalDraft] = useState('8000');
  const [reminderEnabledDraft, setReminderEnabledDraft] = useState(true);
  const [reminderTimeDraft, setReminderTimeDraft] = useState('21:00');
  const [savingGoals, setSavingGoals] = useState(false);
  const [tzModalVisible, setTzModalVisible] = useState(false);
  const [tzSearch, setTzSearch] = useState('');
  const [demoBusy, setDemoBusy] = useState(false);

  // Settings state toggles
  const [dailyInsights, setDailyInsights] = useState(true);
  const [anomalyAlerts, setAnomalyAlerts] = useState(true);
  const [focusTracking, setFocusTracking] = useState(true);
  const [haptics, setHaptics] = useState(true);
  const [cloudSync, setCloudSync] = useState(true);
  const [autoTracking, setAutoTracking] = useState(false);
  const [autoTrackingBusy, setAutoTrackingBusy] = useState(false);
  const [autoTrackingLastSync, setAutoTrackingLastSync] = useState<string | null>(null);

  // Load persisted toggle settings
  useEffect(() => {
    async function loadPreferences() {
      try {
        const [di, aa, ft, hp, cs] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.DAILY_INSIGHTS),
          AsyncStorage.getItem(STORAGE_KEYS.ANOMALY_ALERTS),
          AsyncStorage.getItem(STORAGE_KEYS.FOCUS_TRACKING),
          AsyncStorage.getItem(STORAGE_KEYS.HAPTICS),
          AsyncStorage.getItem(STORAGE_KEYS.CLOUD_SYNC),
        ]);
        if (di !== null) setDailyInsights(di === 'true');
        if (aa !== null) setAnomalyAlerts(aa === 'true');
        if (ft !== null) setFocusTracking(ft === 'true');
        if (hp !== null) setHaptics(hp === 'true');
        if (cs !== null) setCloudSync(cs === 'true');
      } catch (err) {
        console.warn('[LifeLens] Failed to load preferences:', err);
      }
    }
    loadPreferences();
  }, []);

  useEffect(() => {
    getAutoTrackingStatus()
      .then((status) => {
        setAutoTracking(status.enabled);
        setAutoTrackingLastSync(status.lastSyncAt);
      })
      .catch(() => {});
  }, []);

  const handleToggleAutoTracking = async (enabled: boolean) => {
    setAutoTracking(enabled);
    setAutoTrackingBusy(true);
    try {
      const status = enabled ? await startAutoTracking() : await stopAutoTracking();
      setAutoTracking(status.enabled);
      setAutoTrackingLastSync(status.lastSyncAt);
    } catch (err) {
      setAutoTracking(!enabled);
      const msg = err instanceof Error ? err.message : 'Could not update tracking.';
      Alert.alert('Tracking Error', msg);
    } finally {
      setAutoTrackingBusy(false);
    }
  };

  const saveToggle = async (key: string, value: boolean, setter: (v: boolean) => void) => {
    setter(value);
    try {
      await AsyncStorage.setItem(key, String(value));
    } catch (err) {
      console.warn('[LifeLens] Failed to save setting:', err);
    }
  };

  // Load real profile and data metrics
  const loadProfileData = useCallback(async () => {
    try {
      let userEntries: DailyEntry[] = [];
      let listSuccess = false;

      const [currentUser, dash] = await Promise.all([
        authApi.me().catch(() => null),
        getDashboardData().catch(() => null),
      ]);

      try {
        userEntries = await entriesApi.listAll();
        listSuccess = true;
      } catch {
        listSuccess = false;
      }

      if (currentUser) {
        setUser(currentUser);
        setBudgetDraft(String(currentUser.monthly_budget ?? 35000));
        setCurrencyDraft(currentUser.currency || 'INR');
      }
      if (listSuccess) {
        setEntries(userEntries || []);
      } else {
        setEntries([]);
      }
      if (typeof dash?.lifeScore?.overall === 'number') setLifeScore(dash.lifeScore.overall);
    } catch (err) {
      console.warn('[LifeLens] Failed to load user profile:', err);
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    loadProfileData();
  }, [loadProfileData]);

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignored
    }
    // Do not leave another account's queued mutations on the device.
    await offlineSyncService.clearAll().catch(() => {});
    router.replace('/login');
  };

  const handleClearData = () => {
    Alert.alert(
      'Clear All Data',
      'Are you sure you want to delete all daily logs? This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All Data',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            try {
              const all = await entriesApi.listAll();
              for (const e of all) {
                await entriesApi.delete(e.date);
              }
              Alert.alert('Data Cleared', 'All personal habit entries have been removed.');
              loadProfileData();
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to clear entries.';
              Alert.alert('Error', msg);
            } finally {
              setActionLoading(false);
            }
          },
        },
      ]
    );
  };

  const handleExportCsv = () => {
    if (entries.length === 0) {
      Alert.alert('No Data', 'No entries to export. Log your first day or load demo data!');
      return;
    }
    const headers =
      'date,sleep_hours,sleep_quality,screen_time_hours,steps,deep_work_hours,daily_spend,mood_score';
    const rows = entries.map(
      (e) =>
        `${e.date},${e.sleep_hours},${e.sleep_quality},${e.screen_time_hours},${e.steps},${e.deep_work_hours},${e.daily_spend},${e.mood_score ?? ''}`
    );
    const csvContent = [headers, ...rows].join('\n');
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `lifelens-history-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(`Exported ${entries.length} daily logs to CSV.`);
      }
      return;
    }
    Alert.alert(
      'Export Ready',
      `Generated CSV with ${entries.length} daily logs.\n\nFirst 200 characters:\n\n${csvContent.slice(0, 200)}...`
    );
  };

  const handlePickBulkCsvFile = () => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.csv,text/csv';
      input.onchange = (e: Event) => {
        const target = e.target as HTMLInputElement;
        const file = target?.files?.[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = (re) => {
            const text = re.target?.result as string;
            if (text) setBulkCsvText(text);
          };
          reader.readAsText(file);
        }
      };
      input.click();
    } else {
      Alert.alert('Upload File', 'On mobile, paste your CSV rows into the text box below.');
    }
  };

  const handleExecuteBulkCsv = async () => {
    if (!bulkCsvText.trim()) {
      Alert.alert('Empty CSV', 'Please enter or select a CSV file with historical logs.');
      return;
    }
    setBulkImporting(true);
    try {
      const payload =
        Platform.OS === 'web' && typeof File !== 'undefined'
          ? new File([new Blob([bulkCsvText], { type: 'text/csv' })], 'historical_entries.csv', {
              type: 'text/csv',
            })
          : {
              uri: `data:text/csv;charset=utf-8,${encodeURIComponent(bulkCsvText)}`,
              name: 'historical_entries.csv',
              type: 'text/csv',
            };
      const res = await entriesApi.uploadCsv(payload);
      Alert.alert(
        'Bulk CSV Imported',
        `Successfully imported ${res.imported} daily entries. (${res.errors.length} skipped).`
      );
      setBulkCsvText('');
      setBulkCsvModalVisible(false);
      loadProfileData();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Bulk CSV upload failed.';
      Alert.alert('Import Failed', msg);
    } finally {
      setBulkImporting(false);
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account & Purge Vault',
      'Are you completely sure? This will PERMANENTLY wipe your account, daily entries, habits, telemetry, and ML models. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Permanently Delete Account',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            try {
              await authApi.deleteAccount();
              await offlineSyncService.clearAll().catch(() => {});
              Alert.alert(
                'Account Deleted',
                'Your account and data have been wiped from LifeLens.'
              );
              router.replace('/login');
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to delete account.';
              Alert.alert('Error', msg);
            } finally {
              setActionLoading(false);
            }
          },
        },
      ]
    );
  };

  // Format member join date
  const memberSince = user?.created_at
    ? new Date(user.created_at).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      })
    : '—';

  const userDisplayName =
    user?.full_name || (user?.email ? user.email.split('@')[0] : 'LifeLens Explorer');
  const userInitials = (userDisplayName || 'LE')
    .split(' ')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase())
    .slice(0, 2)
    .join('');

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, 20),
          paddingBottom: 130,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Profile & Settings</Text>
          <Text style={styles.headerSubtitle}>
            Manage AI preferences, synchronization & account
          </Text>
        </View>

        {/* Profile Card */}
        <View style={styles.profileCard}>
          <View style={styles.profileTopRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{userInitials || 'LL'}</Text>
              <View style={styles.onlineBadge} />
            </View>

            <View style={styles.profileInfo}>
              <View style={styles.nameRow}>
                <Text style={styles.profileName}>{userDisplayName}</Text>
                <View style={styles.proBadge}>
                  <Text style={styles.proBadgeText}>PRO</Text>
                </View>
              </View>
              <Text style={styles.profileEmail}>{user?.email || 'Not signed in'}</Text>
              <Text style={styles.profileMeta}>Member since {memberSince}</Text>
            </View>
          </View>

          {/* Quick Stats Grid */}
          <View style={styles.profileStatsRow}>
            <View style={styles.profileStatItem}>
              <Text
                style={[
                  styles.profileStatValue,
                  lifeScore !== null ? { color: getScoreClassification(lifeScore).color } : null,
                ]}
              >
                {lifeScore !== null ? lifeScore.toFixed(1) : '—'}
              </Text>
              <Text style={styles.profileStatLabel}>Life Score</Text>
              <ScoreBadge score={lifeScore} size="xs" style={{ marginTop: 3 }} />
            </View>
            <View style={styles.statDivider} />
            <View style={styles.profileStatItem}>
              <Text style={styles.profileStatValue}>
                {entries.length > 0 ? `${entries.length} Days` : 'New User'}
              </Text>
              <Text style={styles.profileStatLabel}>Tracking</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.profileStatItem}>
              <Text style={[styles.profileStatValue, { color: '#C05621' }]}>
                {entries.length >= 30 ? 'Top 5%' : entries.length >= 14 ? 'Top 15%' : 'Growing'}
              </Text>
              <Text style={styles.profileStatLabel}>Consistency</Text>
            </View>
          </View>
        </View>

        {/* DATA & INTELLIGENCE MANAGEMENT */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>DATA MANAGEMENT</Text>
          <View style={styles.card}>
            <Pressable
              style={styles.actionRow}
              onPress={handleExportCsv}
              accessibilityRole="button"
              accessibilityLabel="Export historical entries as CSV"
            >
              <View style={styles.settingLeft}>
                <View
                  style={[styles.settingIconWrap, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <Ionicons name="document-text-outline" size={18} color={colors.primaryText} />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Export Historical CSV</Text>
                  <Text style={styles.settingDesc}>
                    {entries.length} daily logs available for export
                  </Text>
                </View>
              </View>
              <Ionicons name="download-outline" size={18} color={colors.textMuted} />
            </Pressable>

            <View style={styles.rowDivider} />

            <Pressable
              style={styles.actionRow}
              onPress={() => setBulkCsvModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Bulk import historical CSV daily logs"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#EFF5FA' }]}>
                  <Ionicons name="cloud-upload-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Bulk Import CSV Logs</Text>
                  <Text style={styles.settingDesc}>
                    Upload multi-day habit, sleep & spending spreadsheet
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>

            <View style={styles.rowDivider} />

            <Pressable
              style={styles.actionRow}
              onPress={handleClearData}
              disabled={actionLoading}
              accessibilityRole="button"
              accessibilityLabel="Clear all personal data"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#FDE8E8' }]}>
                  <Ionicons name="trash-outline" size={18} color={colors.error} />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={[styles.settingTitle, { color: colors.error }]}>Clear My Data</Text>
                  <Text style={styles.settingDesc}>
                    Remove all tracked entries and reset intelligence
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>

        {/* Automated Data Connectors */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>DATA SOURCES & CONNECTORS</Text>
          <View style={styles.card}>
            <Pressable
              style={styles.actionRow}
              onPress={() => setConnectorsModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Open automated data connectors hub"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#EFF5FA' }]}>
                  <Ionicons name="hardware-chip" size={18} color="#2563EB" />
                </View>
                <View style={styles.settingTextCol}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={styles.settingTitle}>Automated Device Connectors</Text>
                    <View
                      style={{
                        backgroundColor: '#F5ECE6',
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        borderRadius: 6,
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <Text style={{ fontSize: 9, fontWeight: '700', color: '#66300C' }}>
                        AUTO-SYNC
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.settingDesc}>
                    Apple Health, Google Health Connect, Screen Time & On-Device SMS Parser
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        </View>

        {/* Automatic Native Tracking */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>AUTOMATIC TRACKING</Text>
          <View style={styles.card}>
            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#E8F5E9' }]}>
                  <Ionicons name="pulse" size={18} color="#15803D" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>LifeLens Native Tracking</Text>
                  <Text style={styles.settingDesc}>
                    {autoTracking
                      ? autoTrackingLastSync
                        ? `Active · last sync ${new Date(autoTrackingLastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : 'Active · screen time and unlocks are being recorded'
                      : 'Start to record screen time, unlocks and sync sleep, steps & workouts'}
                  </Text>
                </View>
              </View>
              {autoTrackingBusy ? (
                <ActivityIndicator size="small" color={colors.darkButton} />
              ) : (
                <Toggle
                  value={autoTracking}
                  onValueChange={handleToggleAutoTracking}
                  disabled={autoTrackingBusy}
                  accessibilityLabel="Enable automatic native tracking"
                />
              )}
            </View>
            <View style={styles.rowDivider} />
            <Text style={[styles.settingDesc, { paddingHorizontal: 16, paddingBottom: 12 }]}>
              Tracks only while LifeLens is open or in memory. Logged sessions are saved on the
              device and synced when you return — no data is lost if the OS suspends the app.
            </Text>
          </View>
        </View>

        {/* AI & Intelligence Section */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>AI & INTELLIGENCE</Text>
          <View style={styles.card}>
            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#F3EDF9' }]}>
                  <Ionicons name="sparkles" size={18} color="#7C3AED" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Daily AI Synthesis</Text>
                  <Text style={styles.settingDesc}>Generate predictive insight every morning</Text>
                </View>
              </View>
              <Toggle
                value={dailyInsights}
                onValueChange={(val) =>
                  saveToggle(STORAGE_KEYS.DAILY_INSIGHTS, val, setDailyInsights)
                }
                accessibilityLabel="Daily AI Synthesis toggle"
              />
            </View>

            <View style={styles.rowDivider} />

            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#FCF6E5' }]}>
                  <Ionicons name="warning" size={18} color="#D97706" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Anomaly Alerts</Text>
                  <Text style={styles.settingDesc}>Detect irregular habits & sleep deficits</Text>
                </View>
              </View>
              <Toggle
                value={anomalyAlerts}
                onValueChange={(val) =>
                  saveToggle(STORAGE_KEYS.ANOMALY_ALERTS, val, setAnomalyAlerts)
                }
                accessibilityLabel="Anomaly Alerts toggle"
              />
            </View>

            <View style={styles.rowDivider} />

            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#EFF5FA' }]}>
                  <Ionicons name="bulb-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Deep Work Optimization</Text>
                  <Text style={styles.settingDesc}>Calculate optimal focus time windows</Text>
                </View>
              </View>
              <Toggle
                value={focusTracking}
                onValueChange={(val) =>
                  saveToggle(STORAGE_KEYS.FOCUS_TRACKING, val, setFocusTracking)
                }
                accessibilityLabel="Deep Work Optimization toggle"
              />
            </View>
          </View>
        </View>

        {/* Preferences */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>PREFERENCES & HARDWARE</Text>
          <View style={styles.card}>
            <Pressable
              style={styles.settingRow}
              onPress={() => {
                setSleepTargetDraft(String(user?.sleep_target_hours ?? 8.0));
                setStepGoalDraft(String(user?.step_goal ?? 8000));
                setReminderEnabledDraft(user?.daily_reminder_enabled ?? true);
                setReminderTimeDraft(user?.daily_reminder_time ?? '21:00');
                setGoalsModalVisible(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Configure personal goals and daily reminder"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#F3E8FF' }]}>
                  <Ionicons name="trophy-outline" size={18} color="#7C3AED" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Personal Goals & Reminder</Text>
                  <Text style={styles.settingDesc}>
                    {user?.sleep_target_hours ?? 8.0}h sleep · {(user?.step_goal ?? 8000).toLocaleString()} steps ·{' '}
                    {user?.daily_reminder_enabled !== false
                      ? `Reminder ${user?.daily_reminder_time ?? '21:00'}`
                      : 'Reminder off'}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>

            <View style={styles.rowDivider} />

            <Pressable
              style={styles.settingRow}
              onPress={() => {
                setTzSearch('');
                setTzModalVisible(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Configure timezone"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#DBEAFE' }]}>
                  <Ionicons name="globe-outline" size={18} color="#2563EB" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Timezone</Text>
                  <Text style={styles.settingDesc}>{user?.timezone || 'UTC'}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>

            <View style={styles.rowDivider} />

            <Pressable
              style={styles.settingRow}
              onPress={() => {
                Alert.alert(
                  '35-Day Demo Data',
                  'Load 35 days of realistic sample data to explore charts and ML insights, or clear existing sample entries.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Clear Entries',
                      style: 'destructive',
                      onPress: async () => {
                        setDemoBusy(true);
                        try {
                          const res = await authApi.clearDemoData();
                          Alert.alert('Cleared', res.message);
                          loadProfileData();
                        } catch (err) {
                          Alert.alert('Error', err instanceof Error ? err.message : 'Failed to clear data.');
                        } finally {
                          setDemoBusy(false);
                        }
                      },
                    },
                    {
                      text: 'Load 35-Day Demo',
                      onPress: async () => {
                        setDemoBusy(true);
                        try {
                          const res = await authApi.loadDemoData(false);
                          Alert.alert('Demo Data Loaded', res.message);
                          loadProfileData();
                        } catch (err) {
                          Alert.alert('Error', err instanceof Error ? err.message : 'Failed to load demo data.');
                        } finally {
                          setDemoBusy(false);
                        }
                      },
                    },
                  ]
                );
              }}
              disabled={demoBusy}
              accessibilityRole="button"
              accessibilityLabel="Manage 35-day demo data"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#DCFCE7' }]}>
                  <Ionicons name="sparkles-outline" size={18} color="#16A34A" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>35-Day Demo Data</Text>
                  <Text style={styles.settingDesc}>
                    {demoBusy ? 'Updating sample data...' : 'Load or clear sample lifestyle history'}
                  </Text>
                </View>
              </View>
              {demoBusy ? (
                <ActivityIndicator size="small" color={colors.darkButton} />
              ) : (
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              )}
            </Pressable>

            <View style={styles.rowDivider} />

            <Pressable
              style={styles.settingRow}
              onPress={() => {
                setBudgetDraft(String(user?.monthly_budget ?? 35000));
                setCurrencyDraft(user?.currency || 'INR');
                setBudgetModalVisible(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Configure monthly budget and currency"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#FFEAE0' }]}>
                  <Ionicons name="wallet-outline" size={18} color="#C05621" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Monthly Budget & Currency</Text>
                  <Text style={styles.settingDesc}>
                    {formatCurrency(user?.monthly_budget ?? 35000, user?.currency || 'INR')} / month (
                    {user?.currency || 'INR'})
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </Pressable>

            <View style={styles.rowDivider} />

            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#EDF5DC' }]}>
                  <Ionicons name="cloud-done-outline" size={18} color="#15803D" />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>LifeLens Cloud Sync</Text>
                  <Text style={styles.settingDesc}>
                    Auto-sync entries to secure encrypted vault
                  </Text>
                </View>
              </View>
              <Toggle
                value={cloudSync}
                onValueChange={(val) => saveToggle(STORAGE_KEYS.CLOUD_SYNC, val, setCloudSync)}
                accessibilityLabel="LifeLens Cloud Sync toggle"
              />
            </View>

            <View style={styles.rowDivider} />

            <View style={styles.settingRow}>
              <View style={styles.settingLeft}>
                <View
                  style={[styles.settingIconWrap, { backgroundColor: colors.surfaceSecondary }]}
                >
                  <Ionicons name="finger-print-outline" size={18} color={colors.primaryText} />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={styles.settingTitle}>Haptic Feedback</Text>
                  <Text style={styles.settingDesc}>
                    Tactile response on gestures & score adjustments
                  </Text>
                </View>
              </View>
              <Toggle
                value={haptics}
                onValueChange={(val) => saveToggle(STORAGE_KEYS.HAPTICS, val, setHaptics)}
                accessibilityLabel="Haptic Feedback toggle"
              />
            </View>
          </View>
        </View>

        {/* Account Security & GDPR Erasure */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>ACCOUNT PRIVACY & SECURITY</Text>
          <View style={styles.card}>
            <Pressable
              style={styles.actionRow}
              onPress={handleDeleteAccount}
              disabled={actionLoading}
              accessibilityRole="button"
              accessibilityLabel="Permanently delete account and purge all data"
            >
              <View style={styles.settingLeft}>
                <View style={[styles.settingIconWrap, { backgroundColor: '#FDE8E8' }]}>
                  <Ionicons name="trash" size={18} color={colors.error} />
                </View>
                <View style={styles.settingTextCol}>
                  <Text style={[styles.settingTitle, { color: colors.error, fontWeight: '700' }]}>
                    Delete Account & Purge Vault
                  </Text>
                  <Text style={styles.settingDesc}>
                    GDPR Article 17 erasure: permanently wipe account and all habit records
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.error} />
            </Pressable>
          </View>
        </View>

        {/* Logout Button */}
        <Pressable
          style={styles.logoutButton}
          onPress={handleLogout}
          accessibilityRole="button"
          accessibilityLabel="Sign out of LifeLens AI"
        >
          <Ionicons name="log-out-outline" size={18} color={colors.error} />
          <Text style={styles.logoutText}>Sign Out</Text>
        </Pressable>

        {/* App Version Info */}
        <View style={styles.footer}>
          <Text style={styles.versionText}>LifeLens AI Mobile • Version 1.0.0</Text>
          <Text style={styles.buildText}>Expo SDK 58 • Live API Connected</Text>
        </View>
      </ScrollView>

      <ConnectorsHubModal
        visible={connectorsModalVisible}
        onClose={() => setConnectorsModalVisible(false)}
        onSyncComplete={loadProfileData}
      />

      {/* Personal Goals & Daily Reminder Modal */}
      <Modal
        visible={goalsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setGoalsModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Goals & Daily Reminder</Text>
              <Pressable onPress={() => setGoalsModalVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.primaryText} />
              </Pressable>
            </View>

            <Text style={styles.modalLabel}>Sleep Target (hours/night, 4.0–14.0)</Text>
            <TextInput
              style={styles.modalInput}
              value={sleepTargetDraft}
              onChangeText={setSleepTargetDraft}
              keyboardType="decimal-pad"
              placeholder="8.0"
              placeholderTextColor={colors.textMuted}
            />

            <Text style={styles.modalLabel}>Daily Step Goal (1,000–50,000)</Text>
            <TextInput
              style={styles.modalInput}
              value={stepGoalDraft}
              onChangeText={setStepGoalDraft}
              keyboardType="numeric"
              placeholder="8000"
              placeholderTextColor={colors.textMuted}
            />

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
              <Text style={styles.modalLabel}>Daily Check-In Reminder</Text>
              <Toggle value={reminderEnabledDraft} onValueChange={setReminderEnabledDraft} />
            </View>

            {reminderEnabledDraft && (
              <>
                <Text style={styles.modalLabel}>Reminder Time (24h HH:MM)</Text>
                <TextInput
                  style={styles.modalInput}
                  value={reminderTimeDraft}
                  onChangeText={setReminderTimeDraft}
                  placeholder="21:00"
                  maxLength={5}
                  placeholderTextColor={colors.textMuted}
                />
              </>
            )}

            <View style={styles.modalActionRow}>
              <Pressable
                style={styles.modalBtnSecondary}
                onPress={() => setGoalsModalVisible(false)}
              >
                <Text style={styles.modalBtnSecondaryText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={styles.modalBtnPrimary}
                disabled={savingGoals}
                onPress={async () => {
                  const sleepVal = Number(sleepTargetDraft);
                  const stepVal = Number(stepGoalDraft);
                  if (!Number.isFinite(sleepVal) || sleepVal < 4 || sleepVal > 14) {
                    Alert.alert('Invalid Sleep Target', 'Enter a value between 4.0 and 14.0 hours.');
                    return;
                  }
                  if (!Number.isFinite(stepVal) || stepVal < 1000 || stepVal > 50000) {
                    Alert.alert('Invalid Step Goal', 'Enter a value between 1,000 and 50,000 steps.');
                    return;
                  }
                  if (reminderEnabledDraft && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminderTimeDraft.trim())) {
                    Alert.alert('Invalid Time', 'Enter reminder time in 24h HH:MM format (e.g. 21:00).');
                    return;
                  }
                  setSavingGoals(true);
                  try {
                    const updated = await authApi.updateSettings({
                      sleep_target_hours: sleepVal,
                      step_goal: Math.round(stepVal),
                      daily_reminder_enabled: reminderEnabledDraft,
                      daily_reminder_time: reminderTimeDraft.trim(),
                    });
                    setUser(updated);
                    setGoalsModalVisible(false);
                  } catch (err) {
                    Alert.alert('Save Error', err instanceof Error ? err.message : 'Failed to save goals.');
                  } finally {
                    setSavingGoals(false);
                  }
                }}
              >
                {savingGoals ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalBtnPrimaryText}>Save Goals</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Timezone Picker Modal */}
      <Modal
        visible={tzModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setTzModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>Select Timezone</Text>
              <Pressable onPress={() => setTzModalVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={22} color={colors.primaryText} />
              </Pressable>
            </View>
            <TextInput
              style={styles.modalInput}
              value={tzSearch}
              onChangeText={setTzSearch}
              placeholder="Search city or IANA timezone..."
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
            />
            <ScrollView style={{ maxHeight: 280 }}>
              {filterTimezones(tzSearch, user?.timezone).map((tz) => (
                <Pressable
                  key={tz.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 10,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}
                  onPress={async () => {
                    try {
                      const updated = await authApi.updateSettings({ timezone: tz.id });
                      setUser(updated);
                      setTzModalVisible(false);
                    } catch (err) {
                      Alert.alert('Timezone Error', err instanceof Error ? err.message : 'Failed to update timezone.');
                    }
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', color: colors.primaryText }}>{tz.id}</Text>
                    <Text style={{ fontSize: 12, color: colors.secondaryText }}>{tz.label}</Text>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#66300C' }}>{tz.offset}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Monthly Budget & Currency Modal */}
      <Modal
        visible={budgetModalVisible}
        animationType="fade"
        transparent
        onRequestClose={() => setBudgetModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="wallet-outline" size={18} color="#C05621" />
                <Text style={styles.modalTitle}>Monthly Budget & Currency</Text>
              </View>
              <Pressable onPress={() => setBudgetModalVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={styles.modalSubtitle}>
              Used across budget overrun forecasts, morning briefings, and expense cards.
            </Text>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingVertical: 6 }}
            >
              {SUPPORTED_CURRENCIES.map((c) => {
                const active = c.code === currencyDraft;
                return (
                  <Pressable
                    key={c.code}
                    style={[
                      styles.modalBtnSecondary,
                      active && { backgroundColor: colors.darkButton, borderColor: colors.darkButton },
                    ]}
                    onPress={() => setCurrencyDraft(c.code)}
                  >
                    <Text
                      style={[
                        styles.modalBtnSecondaryText,
                        active && { color: '#FFFFFF' },
                      ]}
                    >
                      {c.symbol} {c.code}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: radius.md,
                paddingHorizontal: spacing.md,
                height: 46,
                marginVertical: spacing.sm,
              }}
            >
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.darkButton, marginRight: 8 }}>
                {getCurrencySymbol(currencyDraft)}
              </Text>
              <TextInput
                style={{ flex: 1, fontSize: 16, fontWeight: '700', color: colors.primaryText }}
                value={budgetDraft}
                onChangeText={setBudgetDraft}
                keyboardType="numeric"
                placeholder="35000"
              />
            </View>

            <View style={styles.modalActionRow}>
              <TouchableOpacity
                style={styles.modalBtnSecondary}
                onPress={() => setBudgetModalVisible(false)}
              >
                <Text style={styles.modalBtnSecondaryText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.modalBtnPrimary}
                disabled={savingBudget}
                onPress={async () => {
                  const parsed = Number(budgetDraft.replace(/[^0-9.]/g, ''));
                  if (!Number.isFinite(parsed) || parsed <= 0) {
                    Alert.alert('Invalid Budget', 'Enter a positive monthly budget amount.');
                    return;
                  }
                  setSavingBudget(true);
                  try {
                    const updated = await authApi.updateSettings({
                      monthly_budget: parsed,
                      currency: currencyDraft,
                    });
                    setUser(updated);
                    setBudgetModalVisible(false);
                  } catch (err) {
                    const msg = err instanceof Error ? err.message : 'Failed to update budget.';
                    Alert.alert('Update Failed', msg);
                  } finally {
                    setSavingBudget(false);
                  }
                }}
              >
                {savingBudget ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.modalBtnPrimaryText}>Save Budget</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Bulk CSV Import Modal */}
      <Modal
        visible={bulkCsvModalVisible}
        animationType="fade"
        transparent
        onRequestClose={() => setBulkCsvModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="cloud-upload" size={18} color="#2563EB" />
                <Text style={styles.modalTitle}>Bulk Import Life Logs</Text>
              </View>
              <Pressable onPress={() => setBulkCsvModalVisible(false)} hitSlop={8}>
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={styles.modalSubtitle}>
              Paste CSV records or pick a file with columns: date, sleep_hours, sleep_quality,
              screen_time_hours, steps, deep_work_hours, daily_spend
            </Text>

            <TextInput
              style={styles.csvInput}
              multiline
              placeholder="date,sleep_hours,sleep_quality,screen_time_hours,steps,deep_work_hours,daily_spend&#10;2026-11-10,7.5,4,4.2,9500,5.0,35.00"
              placeholderTextColor={colors.textMuted}
              value={bulkCsvText}
              onChangeText={setBulkCsvText}
            />

            <View style={styles.modalActionRow}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={styles.modalBtnSecondary} onPress={handlePickBulkCsvFile}>
                  <Ionicons name="attach" size={16} color={colors.darkButton} />
                  <Text style={styles.modalBtnSecondaryText}>File</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.modalBtnSecondary}
                  onPress={() => {
                    setBulkCsvText(
                      `date,sleep_hours,sleep_quality,screen_time_hours,steps,deep_work_hours,daily_spend\n2026-11-10,7.8,4,3.8,9200,5.5,45.00\n2026-11-11,8.0,5,2.9,10500,6.0,22.50\n2026-11-12,6.5,3,5.1,7200,4.0,68.00\n2026-11-13,7.2,4,4.0,8800,5.0,31.00`
                    );
                  }}
                >
                  <Text style={styles.modalBtnSecondaryText}>Sample</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.modalBtnPrimary}
                onPress={handleExecuteBulkCsv}
                disabled={bulkImporting}
              >
                {bulkImporting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.modalBtnPrimaryText}>Upload & Process</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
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
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: colors.primaryText,
    marginBottom: 4,
  },
  headerSubtitle: {
    fontSize: 14,
    color: colors.secondaryText,
    lineHeight: 20,
  },
  profileCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  profileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FFEAE0',
    borderWidth: 2,
    borderColor: '#F8D2BD',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  avatarText: {
    fontSize: 20,
    fontWeight: '800',
    color: '#66300C',
  },
  onlineBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#16A34A',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  profileInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  profileName: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primaryText,
  },
  proBadge: {
    backgroundColor: '#F5ECE6',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
  },
  proBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#66300C',
  },
  profileEmail: {
    fontSize: 13,
    color: colors.secondaryText,
    marginTop: 2,
  },
  profileMeta: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: 2,
  },
  profileStatsRow: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  profileStatItem: {
    alignItems: 'center',
  },
  profileStatValue: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primaryText,
  },
  profileStatLabel: {
    fontSize: 11,
    color: colors.secondaryText,
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.secondaryText,
    letterSpacing: 0.8,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.xs,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xxl,
    marginHorizontal: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    shadowColor: colors.shadowWarm,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  settingLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    paddingRight: spacing.md,
  },
  settingIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settingTextCol: {
    flex: 1,
  },
  settingTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryText,
  },
  settingDesc: {
    fontSize: 12,
    color: colors.secondaryText,
    marginTop: 2,
  },
  rowDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginLeft: 68,
  },
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FDE8E8',
    borderRadius: radius.full,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  logoutText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.error,
  },
  footer: {
    alignItems: 'center',
    marginTop: spacing.xl,
    gap: 2,
  },
  versionText: {
    fontSize: 12,
    color: colors.textMuted,
    fontWeight: '500',
  },
  buildText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(36, 36, 36, 0.45)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.primaryText,
  },
  modalSubtitle: {
    fontSize: 12,
    color: colors.secondaryText,
    lineHeight: 16,
    marginBottom: spacing.md,
  },
  csvInput: {
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.primaryText,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    padding: spacing.md,
    height: 140,
    textAlignVertical: 'top',
    marginBottom: spacing.md,
  },
  modalActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  modalBtnSecondaryText: {
    fontSize: 13,
    color: colors.darkButton,
    fontWeight: '600',
  },
  modalBtnPrimary: {
    backgroundColor: colors.darkButton,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: radius.full,
  },
  modalBtnPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryText,
    marginTop: 8,
    marginBottom: 4,
  },
  modalInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.primaryText,
    fontSize: 14,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    marginBottom: 6,
  },
});
