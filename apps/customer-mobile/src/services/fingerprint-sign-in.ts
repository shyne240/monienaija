import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { SecureStorage } from './secure-storage';

/**
 * Fingerprint sign-in. The passcode is kept in the phone's own secure hardware store, which only
 * releases it after the phone has recognised the customer. The app never sees the fingerprint, and
 * the server still checks the passcode exactly as if it had been typed.
 */
const OWNER_KEY = 'fingerprint.owner';
const SECRET_KEY = 'fingerprint.passcode';
const options = { requireAuthentication: true, authenticationPrompt: 'Sign in to MonieNaija' };

/** True when this phone has a fingerprint (or face) set up that is strong enough to use. */
export function fingerprintSupported(): boolean {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return false;
  try {
    return SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
}

/** The customer who switched fingerprint sign-in on for this phone, if any. */
export async function fingerprintOwner(): Promise<string | null> {
  if (!fingerprintSupported()) return null;
  return SecureStorage.getDurable(OWNER_KEY).catch(() => null);
}

export async function enableFingerprint(customerId: string, passcode: string): Promise<void> {
  await SecureStore.setItemAsync(SECRET_KEY, JSON.stringify({ customerId, passcode }), options);
  await SecureStorage.setDurable(OWNER_KEY, customerId);
}

export async function disableFingerprint(): Promise<void> {
  await SecureStorage.removeDurable(OWNER_KEY).catch(() => undefined);
  await SecureStore.deleteItemAsync(SECRET_KEY).catch(() => undefined);
}

/**
 * Asks for the fingerprint and returns what is needed to sign in. Null means the customer
 * cancelled, or the phone's fingerprints changed and the saved passcode is gone.
 */
export async function readWithFingerprint(): Promise<{
  customerId: string;
  passcode: string;
} | null> {
  const raw = await SecureStore.getItemAsync(SECRET_KEY, options);
  if (!raw) return null;
  const value = JSON.parse(raw) as { customerId?: unknown; passcode?: unknown };
  return typeof value.customerId === 'string' && typeof value.passcode === 'string'
    ? { customerId: value.customerId, passcode: value.passcode }
    : null;
}
