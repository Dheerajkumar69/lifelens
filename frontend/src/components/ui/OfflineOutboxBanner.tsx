import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { offlineSyncService } from '@/src/services/offlineSyncService';
import { syncOfflineMutations } from '@/src/services/api';
import { colors } from '@/src/theme/colors';
import { radius } from '@/src/theme/radius';

/**
 * Displays a compact banner when offline mutations are queued in the local outbox
 * or when the device is offline, allowing one-tap manual reconciliation when online.
 */
export const OfflineOutboxBanner: React.FC = () => {
  const [pendingCount, setPendingCount] = useState(0);
  const [isOnline, setIsOnline] = useState(offlineSyncService.isOnline());
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let active = true;
    offlineSyncService
      .getPendingCount()
      .then((count) => {
        if (active) setPendingCount(count);
      })
      .catch(() => {});

    const unsubOutbox = offlineSyncService.subscribeToOutbox((count) => {
      setPendingCount(count);
    });
    const unsubConn = offlineSyncService.subscribeToConnectivity((online) => {
      setIsOnline(online);
    });

    return () => {
      active = false;
      unsubOutbox();
      unsubConn();
    };
  }, []);

  if (pendingCount === 0 && isOnline) {
    return null;
  }

  const handleSyncNow = async () => {
    if (syncing || !isOnline) return;
    setSyncing(true);
    try {
      await syncOfflineMutations();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <View
      style={[styles.banner, !isOnline && styles.bannerOffline]}
      accessibilityRole="alert"
      accessibilityLabel="Offline outbox status"
    >
      <View style={styles.left}>
        <Ionicons
          name={isOnline ? 'cloud-upload-outline' : 'cloud-offline-outline'}
          size={16}
          color={isOnline ? colors.darkButton : '#B45309'}
        />
        <Text style={[styles.text, !isOnline && styles.textOffline]}>
          {!isOnline
            ? pendingCount > 0
              ? `Offline • ${pendingCount} pending change${pendingCount === 1 ? '' : 's'} queued`
              : 'Offline • Changes will queue locally'
            : `${pendingCount} pending change${pendingCount === 1 ? '' : 's'} waiting to sync`}
        </Text>
      </View>

      {isOnline && pendingCount > 0 ? (
        <TouchableOpacity
          style={styles.syncBtn}
          onPress={handleSyncNow}
          disabled={syncing}
          accessibilityRole="button"
          accessibilityLabel="Sync pending offline changes"
        >
          {syncing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.syncBtnText}>Sync Now</Text>
          )}
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EFF5FA',
    borderBottomWidth: 1,
    borderBottomColor: '#D0E4F5',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 10,
  },
  bannerOffline: {
    backgroundColor: '#FEF3C7',
    borderBottomColor: '#FDE68A',
  },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  text: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.darkButton,
  },
  textOffline: {
    color: '#92400E',
  },
  syncBtn: {
    backgroundColor: colors.darkButton,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.full,
  },
  syncBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
