import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  TextInput,
  Alert,
  Platform,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@/src/theme/colors';
import { radius } from '@/src/theme/radius';
import { IconButton } from '@/src/components/ui';
import { ConnectorCard } from '@/src/components/connectors/ConnectorCard';
import {
  getConnectorsList,
  toggleConnector,
  syncAllConnectors,
  getLastSyncTimestamp,
  SyncAllSummary,
} from '@/src/services/connectorManager';
import { syncHealthMetrics, syncHealthConnectRange } from '@/src/services/healthSyncService';
import {
  getHealthConnectStatus,
  requestHealthConnectPermissions,
  openHealthConnectAppSettings,
  type HealthConnectStatusInfo,
} from '@/src/services/healthConnectBridge';
import { syncDeviceUsage } from '@/src/services/deviceUsageService';
import { uploadAndIngestStatement } from '@/src/services/statementParserService';
import {
  SMS_PERMISSION_RATIONALE,
  checkSmsPermissionStatus,
  requestSmsRuntimePermission,
  getSmsDenialExplanation,
  type SmsPermissionStatus,
} from '@/src/services/smsPermissionService';
import { ingestionApi, syncOfflineMutations } from '@/src/services/api';
import { CONFIG } from '@/src/config';
import type { DataConnector, DataConnectorType } from '@/src/types/api.types';

interface ConnectorsHubModalProps {
  visible: boolean;
  onClose: () => void;
  onSyncComplete?: () => void;
}

const EXTERNAL_PROVIDERS: Array<{
  title: string;
  note: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  url: string;
}> = [
  {
    title: 'Apple Health',
    note: 'HealthKit · iPhone — requires a native iOS build',
    icon: 'heart',
    color: '#FF4757',
    url: 'https://www.apple.com/ios/health/',
  },
  {
    title: 'Android Health Connect',
    note: 'Health Connect · Android — requires a native Android build',
    icon: 'fitness',
    color: '#15803D',
    url: 'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata',
  },
  {
    title: 'Google Fit',
    note: 'Google Fit · Android — requires a native Android build',
    icon: 'walk',
    color: '#2563EB',
    url: 'https://play.google.com/store/apps/details?id=com.google.android.apps.fitness',
  },
];

export const ConnectorsHubModal: React.FC<ConnectorsHubModalProps> = ({
  visible,
  onClose,
  onSyncComplete,
}) => {
  const [connectors, setConnectors] = useState<DataConnector[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [statementModalVisible, setStatementModalVisible] = useState(false);
  const [statementCsv, setStatementCsv] = useState('');
  const [importingStatement, setImportingStatement] = useState(false);
  const [webhookModalVisible, setWebhookModalVisible] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [healthConnectModalVisible, setHealthConnectModalVisible] = useState(false);
  const [hcStatus, setHcStatus] = useState<HealthConnectStatusInfo | null>(null);
  const [hcDays, setHcDays] = useState<1 | 7 | 30 | 'all'>(7);
  const [hcGoogleFitOnly, setHcGoogleFitOnly] = useState(true);
  const [hcSyncing, setHcSyncing] = useState(false);
  const [smsRationaleVisible, setSmsRationaleVisible] = useState(false);
  const [smsPermissionStatus, setSmsPermissionStatus] = useState<SmsPermissionStatus>('denied');
  const [smsNotice, setSmsNotice] = useState<string | null>(null);
  const [recentLogs, setRecentLogs] = useState<string[]>([]);

  useEffect(() => {
    if (visible) {
      loadConnectors();
      if (Platform.OS === 'android') {
        checkSmsPermissionStatus()
          .then((status) => setSmsPermissionStatus(status))
          .catch(() => {});
      }
    }
  }, [visible]);

  const loadConnectors = async () => {
    setLoading(true);
    try {
      const list = await getConnectorsList();
      setConnectors(list);
      const ts = await getLastSyncTimestamp();
      if (ts) setLastSyncTime(ts);
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = async (type: string, isEnabled: boolean) => {
    if (type === 'SMS_PARSER' && isEnabled) {
      if (Platform.OS !== 'android') {
        setSmsNotice(getSmsDenialExplanation('unavailable'));
        Alert.alert('Android Only', getSmsDenialExplanation('unavailable'));
        return;
      }
      const status = await checkSmsPermissionStatus();
      setSmsPermissionStatus(status);
      if (status !== 'granted') {
        setSmsRationaleVisible(true);
        return;
      }
    }
    try {
      const updated = await toggleConnector(type as DataConnectorType, isEnabled);
      setConnectors((prev) => prev.map((c) => (c.connector_type === type ? updated : c)));
      if (type === 'SMS_PARSER' && !isEnabled) {
        setSmsNotice(null);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to update connector status';
      Alert.alert('Error', msg);
    }
  };

  const handleConfirmSmsRationale = async () => {
    setSmsRationaleVisible(false);
    const result = await requestSmsRuntimePermission();
    setSmsPermissionStatus(result.status);
    if (result.granted) {
      setSmsNotice(null);
      try {
        const updated = await toggleConnector('SMS_PARSER', true);
        setConnectors((prev) => prev.map((c) => (c.connector_type === 'SMS_PARSER' ? updated : c)));
        Alert.alert('SMS Access Granted', result.message);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : 'Failed to enable SMS connector';
        Alert.alert('Error', msg);
      }
      return;
    }

    // Permission denied or blocked: ensure SMS connector stays disabled with explanation
    setSmsNotice(result.message);
    try {
      const updated = await toggleConnector('SMS_PARSER', false);
      setConnectors((prev) => prev.map((c) => (c.connector_type === 'SMS_PARSER' ? updated : c)));
    } catch {
      // Ignore if offline; local state still explains denial
    }
    if (result.status === 'blocked') {
      Alert.alert('SMS Permission Blocked', result.message, [
        { text: 'Use CSV Instead', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) },
      ]);
    } else {
      Alert.alert('SMS Permission Declined', result.message);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const summary: SyncAllSummary = await syncAllConnectors();
      setLastSyncTime(summary.syncedAt);
      if (summary.totalIngested > 0) {
        setRecentLogs((prev) => [
          `Synced ${summary.totalIngested} new data points across all sources • Just now`,
          ...prev.slice(0, 4),
        ]);
      }
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      if (summary.errors.length > 0) {
        Alert.alert(
          'Sync Incomplete',
          `${summary.totalIngested} records synced. ${summary.errors.join('\n')}`
        );
        return;
      }
      Alert.alert(
        'Sync Complete',
        `Successfully synced ${summary.totalIngested} records. (${summary.totalDeduplicated} duplicates ignored).`
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Synchronization failed.';
      Alert.alert('Sync Notice', msg);
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSyncHealth = async () => {
    setSyncingKey('health');
    try {
      const res = await syncHealthMetrics();
      setRecentLogs((prev) => [
        `Imported sleep & activity from your health provider • Just now`,
        ...prev.slice(0, 4),
      ]);
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      Alert.alert('Health Sync', `Imported health metrics for ${res.details?.date || 'today'}.`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Health sync failed';
      Alert.alert('Health Sync Unavailable', msg);
    } finally {
      setSyncingKey(null);
    }
  };

  const openHealthConnectModal = async () => {
    setHealthConnectModalVisible(true);
    const statusInfo = await getHealthConnectStatus();
    setHcStatus(statusInfo);
  };

  const handleGrantHealthConnect = async () => {
    try {
      const res = await requestHealthConnectPermissions();
      const statusInfo = await getHealthConnectStatus();
      setHcStatus(statusInfo);
      Alert.alert(res.granted ? 'Permissions Granted' : 'Permissions Notice', res.message);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Could not request Health Connect permissions.';
      Alert.alert('Health Connect Unavailable', msg);
    }
  };

  const handleLoadFromHealthConnect = async () => {
    setHcSyncing(true);
    try {
      const res = await syncHealthConnectRange({
        days: hcDays,
        googleFitOnly: hcGoogleFitOnly,
      });
      const sourceLabel = hcGoogleFitOnly ? 'Google Fit via Health Connect' : 'Health Connect';
      setRecentLogs((prev) => [
        `Loaded ${res.daily_entries_updated} day(s) from ${sourceLabel} (${res.records_ingested} records) • Just now`,
        ...prev.slice(0, 4),
      ]);
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      setHealthConnectModalVisible(false);
      Alert.alert(
        'Health Connect Sync Complete',
        `Loaded ${res.daily_entries_updated} day(s) from ${sourceLabel}. (${res.records_deduplicated} duplicate sleep intervals skipped).`
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to load data from Health Connect.';
      Alert.alert('Health Connect Sync', msg);
    } finally {
      setHcSyncing(false);
    }
  };

  const handleSyncUsage = async () => {
    setSyncingKey('usage');
    try {
      const res = await syncDeviceUsage();
      setRecentLogs((prev) => [
        `Imported ${res.records_ingested} app usage sessions • Just now`,
        ...prev.slice(0, 4),
      ]);
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      Alert.alert('Device Usage Sync', `Imported ${res.records_ingested} app foreground sessions.`);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Usage sync failed';
      Alert.alert('Device Usage Unavailable', msg);
    } finally {
      setSyncingKey(null);
    }
  };

  const handleSyncNative = async () => {
    setSyncingKey('native');
    try {
      const result = await syncOfflineMutations();
      if (result.succeeded > 0) {
        setRecentLogs((prev) => [
          `Synced ${result.succeeded} queued native sessions • Just now`,
          ...prev.slice(0, 4),
        ]);
      }
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      Alert.alert(
        'Native Sync',
        result.totalProcessed === 0
          ? 'Nothing is queued. Open the sleep, workout or step log to record a new session.'
          : `Synced ${result.succeeded} of ${result.totalProcessed} queued changes.`
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Native sync failed';
      Alert.alert('Native Sync Error', msg);
    } finally {
      setSyncingKey(null);
    }
  };

  const handleImportStatement = async () => {
    if (!statementCsv.trim()) {
      Alert.alert('Empty Statement', 'Please paste CSV bank statement data.');
      return;
    }
    setImportingStatement(true);
    try {
      const res = await uploadAndIngestStatement(statementCsv);
      setRecentLogs((prev) => [
        `Imported ${res.records_ingested} transactions from CSV statement • Just now`,
        ...prev.slice(0, 4),
      ]);
      setStatementCsv('');
      setStatementModalVisible(false);
      await loadConnectors();
      if (onSyncComplete) onSyncComplete();
      Alert.alert(
        'Statement Ingested',
        `Successfully imported ${res.records_ingested} transactions (${res.records_deduplicated} duplicates skipped).`
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to parse CSV statement.';
      Alert.alert('Import Failed', msg);
    } finally {
      setImportingStatement(false);
    }
  };

  const loadSampleStatement = () => {
    const sample = `Date,Narration,Withdrawal Amount,Deposit Amount,Closing Balance
04/11/2026,UPI-SWIGGY-REST-12938,450.00,,14500.00
05/11/2026,UBER TRIP BANGALORE,280.00,,14220.00
06/11/2026,AMAZON INDIA RETAIL,1299.00,,12921.00
07/11/2026,NETFLIX.COM SUBSCRIPTION,649.00,,12272.00
07/11/2026,SHELL PETROL PUMP,400.00,,11872.00`;
    setStatementCsv(sample);
  };

  const handlePickCsvFile = () => {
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
            if (text) setStatementCsv(text);
          };
          reader.readAsText(file);
        }
      };
      input.click();
    } else {
      Alert.alert(
        'Upload Statement File',
        'On mobile devices, paste bank CSV rows into the box below or copy from your banking app.'
      );
    }
  };

  const handleSendTestWebhook = async () => {
    setTestingWebhook(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      const res = await ingestionApi.testWebhook({
        provider: 'PLAID',
        event_type: 'TRANSACTIONS_SYNC',
        transactions: [
          {
            amount: 450.0,
            merchant_name: 'Test Swiggy / Dining',
            date: today,
            category: 'Food & Dining',
          },
        ],
      });
      setRecentLogs((prev) => [
        `Received webhook event from PLAID (${res.records_ingested} records) • Just now`,
        ...prev.slice(0, 4),
      ]);
      Alert.alert(
        'Webhook Verified (200 OK)',
        `FastAPI webhook receiver validated and processed payload. Ingested ${res.records_ingested} records (${res.records_deduplicated} duplicates).`
      );
      if (onSyncComplete) onSyncComplete();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Webhook ping failed.';
      Alert.alert('Webhook Notice', msg);
    } finally {
      setTestingWebhook(false);
    }
  };

  const getConnector = (type: string) => connectors.find((c) => c.connector_type === type);
  const isEnabled = (type: string) => getConnector(type)?.is_enabled ?? false;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>Data Sources</Text>
            <Text style={styles.headerSubtitle}>Automated Device Connectors</Text>
          </View>
          <IconButton
            icon="close"
            size={22}
            onPress={onClose}
            accessibilityLabel="Close connectors hub"
          />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Master Sync Banner */}
          <View style={styles.syncBanner}>
            <View style={styles.syncBannerLeft}>
              <Text style={styles.syncBannerTitle}>Unified Data Ingestion</Text>
              <Text style={styles.syncBannerSubtitle}>
                {lastSyncTime
                  ? `Last synced: ${new Date(lastSyncTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : 'Syncing from this device — no third-party account required'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.syncAllBtn}
              onPress={handleSyncAll}
              disabled={syncingAll}
            >
              {syncingAll ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="cloud-download" size={16} color="#FFFFFF" />
                  <Text style={styles.syncAllBtnText}>Sync All</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          {/* Privacy Guarantee Pill */}
          <View style={styles.privacyCard}>
            <Ionicons name="shield-checkmark" size={20} color="#2D5016" />
            <Text style={styles.privacyText}>
              <Text style={styles.privacyBold}>100% On-Device Privacy: </Text>
              Zero raw SMS texts, passwords, or personal messages ever leave your phone. Only
              sanitized amounts & merchant tags are ingested.
            </Text>
          </View>

          {/* Standalone Autonomy Pill */}
          <View
            style={[styles.privacyCard, { backgroundColor: '#EFF5FA', borderColor: '#D0E4F5' }]}
          >
            <Ionicons name="hardware-chip-outline" size={20} color={colors.darkButton} />
            <Text style={[styles.privacyText, { color: '#1E3A8A' }]}>
              <Text style={[styles.privacyBold, { color: colors.darkButton }]}>
                Zero 3rd-Party Requirement:{' '}
              </Text>
              LifeLens features native on-device trackers for Sleep Stages, Circadian Drift,
              Workouts, Screen Unlocks, Deep Work, and Expenses — fully functional without Google
              Fit or Apple Health.
            </Text>
          </View>

          {/* Connectors Section */}
          <Text style={styles.sectionHeader}>CONNECTED SENSORS & LOGGERS</Text>

          {loading ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 20 }} />
          ) : (
            <>
              {/* 0. LifeLens native tracker */}
              <ConnectorCard
                title="LifeLens Native Tracking"
                subtitle="Sleep sessions, workouts, steps, screen time & unlocks — recorded inside the app"
                iconName="pulse"
                iconColor="#15803D"
                badgeText="Built-in"
                connector={getConnector('NATIVE')}
                isEnabled={isEnabled('NATIVE')}
                onToggle={(val) => handleToggle('NATIVE', val)}
                onPressSync={handleSyncNative}
                isSyncing={syncingKey === 'native'}
              />

              {/* 1. Android Health Connect (Google Fit) */}
              <ConnectorCard
                title="Health Connect (Google Fit)"
                subtitle="Load steps, sleep stages, workouts, calories & resting HR from Google Fit via Health Connect"
                iconName="fitness"
                iconColor="#15803D"
                badgeText="Android"
                connector={getConnector('GOOGLE_HEALTH_CONNECT')}
                isEnabled={isEnabled('GOOGLE_HEALTH_CONNECT')}
                onToggle={(val) => handleToggle('GOOGLE_HEALTH_CONNECT', val)}
                onPressSync={openHealthConnectModal}
                isSyncing={hcSyncing}
              />

              {/* 2. Apple HealthKit */}
              <ConnectorCard
                title="Apple Health"
                subtitle="Sleep stages (Core, Deep, REM), steps, active minutes & resting heart rate"
                iconName="heart"
                iconColor="#FF4757"
                badgeText="iOS"
                connector={getConnector('APPLE_HEALTH')}
                isEnabled={isEnabled('APPLE_HEALTH')}
                onToggle={(val) => handleToggle('APPLE_HEALTH', val)}
                onPressSync={handleSyncHealth}
                isSyncing={syncingKey === 'health'}
              />

              {/* 2. Device Usage & Screen Time */}
              <ConnectorCard
                title="Screen Time & App Usage"
                subtitle="Foreground app sessions, unlock count, and late-night circadian tracking"
                iconName="phone-portrait"
                iconColor="#4A9EFF"
                badgeText="UsageStats"
                connector={getConnector('DEVICE_USAGE')}
                isEnabled={isEnabled('DEVICE_USAGE')}
                onToggle={(val) => handleToggle('DEVICE_USAGE', val)}
                onPressSync={handleSyncUsage}
                isSyncing={syncingKey === 'usage'}
              />

              {/* 3. On-Device SMS Transaction Parser */}
              <ConnectorCard
                title="On-Device SMS Financial Parser"
                subtitle="Instant UPI & bank debit alerts (HDFC, SBI, ICICI, Google Pay, PhonePe, Paytm)"
                iconName="chatbubble-ellipses"
                iconColor={colors.darkButton}
                badgeText="On-Device"
                connector={getConnector('SMS_PARSER')}
                isEnabled={
                  isEnabled('SMS_PARSER') &&
                  (Platform.OS !== 'android' || smsPermissionStatus === 'granted')
                }
                onToggle={(val) => handleToggle('SMS_PARSER', val)}
                onPressSync={
                  Platform.OS === 'android' && smsPermissionStatus !== 'granted'
                    ? () => setSmsRationaleVisible(true)
                    : undefined
                }
              />
              {smsNotice ? (
                <View
                  style={{
                    backgroundColor: '#FEF2F2',
                    borderWidth: 1,
                    borderColor: '#FECACA',
                    borderRadius: radius.md,
                    padding: 10,
                    marginTop: -6,
                    marginBottom: 12,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Ionicons name="warning-outline" size={16} color="#B91C1C" />
                  <Text style={{ flex: 1, fontSize: 12, color: '#991B1B', lineHeight: 16 }}>
                    {smsNotice}
                  </Text>
                </View>
              ) : null}

              {/* 4. Bank Statement & Institutional Sync */}
              <ConnectorCard
                title="Bank Statements & Direct Feeds"
                subtitle="Plaid & Finvu Account Aggregator webhook or direct CSV statement import"
                iconName="receipt"
                iconColor="#FFA502"
                badgeText="CSV / Webhook"
                connector={getConnector('CSV_STATEMENT')}
                isEnabled={isEnabled('CSV_STATEMENT')}
                onToggle={(val) => handleToggle('CSV_STATEMENT', val)}
                onPressSync={() => setStatementModalVisible(true)}
              />
            </>
          )}

          {/* External provider guidance — honest about Expo Go limits */}
          <Text style={[styles.sectionHeader, { marginTop: 24 }]}>EXTERNAL HEALTH APPS</Text>
          <View style={styles.externalCard}>
            <Text style={styles.externalNote}>
              HealthKit, Health Connect and Google Fit need a native build with the matching bridge.
              This Expo Go build cannot read or write them, so it will not pretend to sync. The
              built-in LifeLens tracker above is the working alternative.
            </Text>
            {EXTERNAL_PROVIDERS.map((provider) => (
              <TouchableOpacity
                key={provider.title}
                style={styles.providerRow}
                onPress={() => Linking.openURL(provider.url).catch(() => {})}
                accessibilityRole="link"
                accessibilityLabel={`Open ${provider.title}`}
              >
                <View style={[styles.providerIconWrap, { backgroundColor: `${provider.color}18` }]}>
                  <Ionicons name={provider.icon} size={18} color={provider.color} />
                </View>
                <View style={styles.providerTextWrap}>
                  <Text style={styles.providerTitle}>{provider.title}</Text>
                  <Text style={styles.providerSubtitle}>{provider.note}</Text>
                </View>
                <Ionicons name="open-outline" size={16} color={colors.textMuted} />
              </TouchableOpacity>
            ))}
          </View>

          {/* Quick Statement Upload & Webhooks CTA */}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
            <TouchableOpacity
              style={[styles.uploadStatementCta, { flex: 1, marginTop: 0 }]}
              onPress={() => setStatementModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Import Bank Statement"
            >
              <Ionicons name="document-text-outline" size={16} color={colors.darkButton} />
              <Text style={styles.uploadStatementText}>CSV Statement</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.uploadStatementCta, { flex: 1, marginTop: 0 }]}
              onPress={() => setWebhookModalVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Configure Fintech Webhooks"
            >
              <Ionicons name="globe-outline" size={16} color="#1D4ED8" />
              <Text style={[styles.uploadStatementText, { color: '#1D4ED8' }]}>
                Fintech Webhook
              </Text>
            </TouchableOpacity>
          </View>

          {/* Recent Sync Audit Log */}
          <Text style={[styles.sectionHeader, { marginTop: 24 }]}>RECENT SYNC ACTIVITY</Text>
          <View style={styles.auditLogCard}>
            {recentLogs.length === 0 ? (
              <View style={styles.logRow}>
                <Ionicons
                  name="time-outline"
                  size={16}
                  color={colors.secondaryText}
                  style={{ marginTop: 2 }}
                />
                <Text style={styles.logText}>No sync activity yet.</Text>
              </View>
            ) : (
              recentLogs.map((log, index) => (
                <View
                  key={index}
                  style={[
                    styles.logRow,
                    index === recentLogs.length - 1 && { borderBottomWidth: 0 },
                  ]}
                >
                  <Ionicons
                    name="checkmark-circle"
                    size={16}
                    color="#2E7D32"
                    style={{ marginTop: 2 }}
                  />
                  <Text style={styles.logText}>{log}</Text>
                </View>
              ))
            )}
          </View>
        </ScrollView>

        {/* Health Connect / Google Fit Loader Modal */}
        <Modal
          visible={healthConnectModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setHealthConnectModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.statementModalCard}>
              <View style={styles.modalHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="fitness" size={18} color="#15803D" />
                  <Text style={styles.modalTitle}>Health Connect & Google Fit</Text>
                </View>
                <IconButton
                  icon="close"
                  size={18}
                  onPress={() => setHealthConnectModalVisible(false)}
                  accessibilityLabel="Close Health Connect modal"
                />
              </View>
              <Text style={styles.modalSubtitle}>
                Load your Google Fit steps, sleep stages, workouts, calories, and resting heart rate
                synced via Android Health Connect.
              </Text>

              <View
                style={{
                  backgroundColor: colors.secondary,
                  padding: 12,
                  borderRadius: radius.md,
                  marginBottom: 12,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: colors.secondaryText,
                    marginBottom: 4,
                  }}
                >
                  DEVICE STATUS
                </Text>
                <Text style={{ fontSize: 12, color: colors.primaryText, lineHeight: 17 }}>
                  {hcStatus?.message || 'Checking Health Connect availability...'}
                </Text>
              </View>

              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color: colors.secondaryText,
                  marginBottom: 6,
                }}
              >
                DATE RANGE TO LOAD
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                {([1, 7, 30, 'all'] as const).map((d) => {
                  const active = hcDays === d;
                  const label = d === 1 ? 'Today' : d === 'all' ? 'All Time' : `Last ${d} Days`;
                  return (
                    <TouchableOpacity
                      key={String(d)}
                      onPress={() => setHcDays(d)}
                      style={{
                        minWidth: '47%',
                        flexGrow: 1,
                        paddingVertical: 8,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: active ? colors.darkButton : colors.border,
                        backgroundColor: active ? colors.darkButton : colors.surface,
                        alignItems: 'center',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: active ? '#FFFFFF' : colors.primaryText,
                        }}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                onPress={() => setHcGoogleFitOnly((prev) => !prev)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: colors.secondary,
                  padding: 12,
                  borderRadius: radius.md,
                  marginBottom: 14,
                }}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primaryText }}>
                    Google Fit data only
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.secondaryText, marginTop: 2 }}>
                    {hcGoogleFitOnly
                      ? 'Filtering to com.google.android.apps.fitness'
                      : 'Reading all Health Connect apps'}
                  </Text>
                </View>
                <Ionicons
                  name={hcGoogleFitOnly ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={hcGoogleFitOnly ? '#15803D' : colors.textMuted}
                />
              </TouchableOpacity>

              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                <TouchableOpacity
                  onPress={handleGrantHealthConnect}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: colors.border,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryText }}>
                    Grant Permissions
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    openHealthConnectAppSettings().then((opened) => {
                      if (!opened) {
                        Linking.openURL(
                          'https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata'
                        ).catch(() => {});
                      }
                    });
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: colors.border,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryText }}>
                    HC Settings
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.modalActionRow}>
                <TouchableOpacity
                  style={styles.sampleBtn}
                  onPress={() => setHealthConnectModalVisible(false)}
                >
                  <Text style={styles.sampleBtnText}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.importBtn, { backgroundColor: '#15803D' }]}
                  onPress={handleLoadFromHealthConnect}
                  disabled={hcSyncing}
                >
                  {hcSyncing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.importBtnText}>Load Health Data</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* CSV Statement Import Sub-Modal */}
        <Modal
          visible={statementModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setStatementModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.statementModalCard}>
              <View style={styles.modalHeaderRow}>
                <Text style={styles.modalTitle}>Import Bank Statement</Text>
                <IconButton
                  icon="close"
                  size={18}
                  onPress={() => setStatementModalVisible(false)}
                  accessibilityLabel="Close statement import modal"
                />
              </View>
              <Text style={styles.modalSubtitle}>
                Paste bank CSV statement rows (supports HDFC, SBI, ICICI, Chase, and generic
                formats):
              </Text>

              <TextInput
                style={styles.csvInput}
                multiline
                placeholder="Date,Narration,Withdrawal Amount,Deposit Amount..."
                placeholderTextColor={colors.textMuted}
                value={statementCsv}
                onChangeText={setStatementCsv}
              />

              <View style={styles.modalActionRow}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity style={styles.sampleBtn} onPress={handlePickCsvFile}>
                    <Ionicons name="attach" size={14} color={colors.darkButton} />
                    <Text style={styles.sampleBtnText}>File</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.sampleBtn} onPress={loadSampleStatement}>
                    <Text style={styles.sampleBtnText}>Sample</Text>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  style={styles.importBtn}
                  onPress={handleImportStatement}
                  disabled={importingStatement}
                >
                  {importingStatement ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.importBtnText}>Parse & Ingest</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Fintech Webhook Setup Modal */}
        <Modal
          visible={webhookModalVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setWebhookModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.statementModalCard}>
              <View style={styles.modalHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="globe" size={18} color="#1D4ED8" />
                  <Text style={styles.modalTitle}>Fintech Webhook Ingestion</Text>
                </View>
                <IconButton
                  icon="close"
                  size={18}
                  onPress={() => setWebhookModalVisible(false)}
                  accessibilityLabel="Close webhook modal"
                />
              </View>
              <Text style={styles.modalSubtitle}>
                Stream real-time debit alerts & transactions directly from Plaid, Finvu Account
                Aggregator, or Zapier:
              </Text>

              <View
                style={{
                  backgroundColor: colors.secondary,
                  padding: 12,
                  borderRadius: radius.md,
                  marginBottom: 12,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: colors.secondaryText,
                    marginBottom: 4,
                  }}
                >
                  INCOMING WEBHOOK URL
                </Text>
                <Text
                  style={{ fontSize: 12, fontFamily: 'monospace', color: colors.primaryText }}
                  selectable
                >
                  {CONFIG.API_URL}/api/ingestion/financial/webhook
                </Text>
              </View>

              <View
                style={{
                  backgroundColor: colors.secondary,
                  padding: 12,
                  borderRadius: radius.md,
                  marginBottom: 14,
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: colors.secondaryText,
                    marginBottom: 4,
                  }}
                >
                  REQUIRED HEADERS & HMAC SIGNATURE
                </Text>
                <Text style={{ fontSize: 11, color: colors.secondaryText, lineHeight: 16 }}>
                  • Content-Type: application/json{'\n'}• X-Webhook-Signature: HMAC-SHA256 (optional
                  in development){'\n'}• Payload provider: &quot;PLAID&quot; | &quot;FINVU&quot; |
                  &quot;OPEN_BANKING&quot;
                </Text>
              </View>

              <View style={styles.modalActionRow}>
                <TouchableOpacity
                  style={[styles.sampleBtn, { flexDirection: 'row', alignItems: 'center', gap: 4 }]}
                  onPress={() => {
                    Alert.alert(
                      'Webhook Docs',
                      `Endpoint accepts standard transaction JSON with merchant_name, amount, date, and category. Transactions automatically merge into daily_spend telemetry.`
                    );
                  }}
                >
                  <Ionicons name="information-circle-outline" size={14} color={colors.darkButton} />
                  <Text style={styles.sampleBtnText}>Spec</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.importBtn, { backgroundColor: '#1D4ED8' }]}
                  onPress={handleSendTestWebhook}
                  disabled={testingWebhook}
                >
                  {testingWebhook ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.importBtnText}>⚡ Send Test Ping</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Android READ_SMS Privacy-First Permission Rationale Modal */}
        <Modal
          visible={smsRationaleVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setSmsRationaleVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.statementModalCard}>
              <View style={styles.modalHeaderRow}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="shield-checkmark" size={18} color="#2D5016" />
                  <Text style={styles.modalTitle}>{SMS_PERMISSION_RATIONALE.title}</Text>
                </View>
                <IconButton
                  icon="close"
                  size={18}
                  onPress={() => setSmsRationaleVisible(false)}
                  accessibilityLabel="Close SMS permission rationale"
                />
              </View>
              <Text style={styles.modalSubtitle}>{SMS_PERMISSION_RATIONALE.summary}</Text>

              <View
                style={{
                  backgroundColor: colors.secondary,
                  padding: 12,
                  borderRadius: radius.md,
                  marginBottom: 14,
                  gap: 8,
                }}
              >
                {SMS_PERMISSION_RATIONALE.privacyBullets.map((bullet, idx) => (
                  <View key={idx} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                    <Ionicons
                      name="checkmark-circle"
                      size={14}
                      color="#2D5016"
                      style={{ marginTop: 2 }}
                    />
                    <Text style={{ flex: 1, fontSize: 12, color: colors.primaryText, lineHeight: 16 }}>
                      {bullet}
                    </Text>
                  </View>
                ))}
              </View>

              <View style={styles.modalActionRow}>
                <TouchableOpacity
                  style={styles.sampleBtn}
                  onPress={() => {
                    setSmsRationaleVisible(false);
                    setSmsNotice(getSmsDenialExplanation('denied'));
                  }}
                >
                  <Text style={styles.sampleBtnText}>Not Now</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.importBtn} onPress={handleConfirmSmsRationale}>
                  <Text style={styles.importBtnText}>Allow SMS Access</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.primaryText,
  },
  headerSubtitle: {
    fontSize: 12,
    color: colors.darkButton,
    fontWeight: '600',
    marginTop: 2,
  },
  closeBtn: {
    padding: 6,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  syncBanner: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  syncBannerLeft: {
    flex: 1,
    marginRight: 12,
  },
  syncBannerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.primaryText,
    marginBottom: 4,
  },
  syncBannerSubtitle: {
    fontSize: 12,
    color: colors.secondaryText,
  },
  syncAllBtn: {
    backgroundColor: colors.darkButton,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.full,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  syncAllBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  privacyCard: {
    backgroundColor: '#EDF5DC',
    borderRadius: radius.lg,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#D4E8B8',
  },
  privacyText: {
    flex: 1,
    fontSize: 12,
    color: '#2D5016',
    lineHeight: 18,
  },
  privacyBold: {
    fontWeight: '700',
    color: '#1E380E',
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.secondaryText,
    letterSpacing: 1,
    marginBottom: 12,
  },
  uploadStatementCta: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    borderRadius: radius.xl,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  uploadStatementText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.darkButton,
  },
  auditLogCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  logText: {
    flex: 1,
    fontSize: 12,
    color: colors.secondaryText,
    lineHeight: 17,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(36, 36, 36, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  statementModalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 20,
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
    marginBottom: 14,
  },
  csvInput: {
    backgroundColor: colors.secondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    color: colors.primaryText,
    fontSize: 12,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    padding: 12,
    height: 140,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
  modalActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sampleBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  sampleBtnText: {
    fontSize: 13,
    color: colors.darkButton,
    fontWeight: '600',
  },
  importBtn: {
    backgroundColor: colors.darkButton,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: radius.full,
  },
  importBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  externalCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  externalNote: {
    fontSize: 12,
    color: colors.secondaryText,
    lineHeight: 17,
    marginBottom: 6,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  providerIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  providerTextWrap: {
    flex: 1,
  },
  providerTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primaryText,
  },
  providerSubtitle: {
    fontSize: 11,
    color: colors.secondaryText,
    marginTop: 1,
  },
});
