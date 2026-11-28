import { Tabs } from 'expo-router';
import { useEffect } from 'react';
import FloatingTabBar from '@/src/components/navigation/FloatingTabBar';
import { OfflineOutboxBanner } from '@/src/components/ui/OfflineOutboxBanner';
import { restoreAutoTracking } from '@/src/services/autoTrackingService';

export default function TabLayout() {
  // Resume the user's tracking choice after a relaunch.
  useEffect(() => {
    restoreAutoTracking().catch(() => {});
  }, []);

  return (
    <>
      <OfflineOutboxBanner />
      <Tabs
      screenOptions={{
        headerShown: false,
      }}
      tabBar={(props) => <FloatingTabBar {...props} />}
    >
      <Tabs.Screen
        name="home"
        options={{
          title: 'Home',
        }}
      />
      <Tabs.Screen
        name="new-entry"
        options={{
          title: 'Log',
        }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: 'Insights',
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Profile',
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          tabBarItemStyle: { display: 'none' },
        }}
      />
      <Tabs.Screen
        name="analytics"
        options={{
          tabBarItemStyle: { display: 'none' },
        }}
      />
    </Tabs>
    </>
  );
}
