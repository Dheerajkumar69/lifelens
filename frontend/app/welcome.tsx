import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';

import { WelcomeScreen } from '@/src/features/auth/WelcomeScreen';

export const HAS_SEEN_WELCOME_KEY = '@lifelens_has_seen_welcome';

export default function WelcomeRoute() {
  const handleGetStarted = async () => {
    await AsyncStorage.setItem(HAS_SEEN_WELCOME_KEY, 'true').catch(() => {});
    router.push('/signup');
  };

  const handleSignIn = async () => {
    await AsyncStorage.setItem(HAS_SEEN_WELCOME_KEY, 'true').catch(() => {});
    router.push('/login');
  };

  return <WelcomeScreen onGetStarted={handleGetStarted} onSignIn={handleSignIn} />;
}
