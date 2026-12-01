/**
 * Safe cross-platform runtime environment detection.
 * Works seamlessly in React Native (iOS/Android), Metro Web, and Node.js test runner.
 */

export type PlatformOS = 'ios' | 'android' | 'web';

export function isNativePlatform(): boolean {
  // Pure Node.js / test runner environment
  if (typeof process !== 'undefined' && process.versions?.node && !process.env.EXPO_NATIVE) {
    return false;
  }
  try {
    // In React Native mobile runtime
    const rn = require('react-native');
    return rn?.Platform?.OS === 'ios' || rn?.Platform?.OS === 'android';
  } catch {
    return false;
  }
}

export function getPlatformOS(): PlatformOS {
  if (typeof process !== 'undefined' && process.versions?.node && !process.env.EXPO_NATIVE) {
    return 'web';
  }
  try {
    // In Metro / React Native runtime
    const rn = require('react-native');
    if (rn?.Platform?.OS) {
      return rn.Platform.OS as PlatformOS;
    }
  } catch {
    // In Node.js or non-RN environment
  }

  if (typeof window !== 'undefined') {
    return 'web';
  }

  return 'android';
}

export function isTestEnvironment(): boolean {
  return (
    typeof process !== 'undefined' &&
    (process.env.NODE_ENV === 'test' ||
      process.env.npm_lifecycle_event === 'test' ||
      Boolean(process.env.NODE_TEST_CONTEXT) ||
      Boolean(process.env.JEST_WORKER_ID) ||
      (Array.isArray(process.argv) && process.argv.some((arg) => arg.includes('test'))))
  );
}
