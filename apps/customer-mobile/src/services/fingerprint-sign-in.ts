import { Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import { SecureStorage } from './secure-storage';

/**
 * Fingerprint sign-in. The passcode is kept encrypted in the phone's secure store. The app never
 * sees the fingerprint, and the server still checks the passcode exactly as if it had been typed.
 *
 * Two ways of locking it, because phones differ:
 * - `key`: the phone's security chip itself releases the passcode only after the fingerprint.
 * - `prompt`: the app asks for the fingerprint first, then reads the encrypted passcode. Used on
 *   phones that accept the fingerprint but then refuse to use the chip's key, which several
 *   popular models do.
 */
const OWNER_KEY = 'fingerprint.owner';
const MODE_KEY = 'fingerprint.mode';
const SECRET_KEY = 'fingerprint.passcode';
const PROMPT_SECRET_KEY = 'fingerprint.passcode.prompt';
const PROMPT = 'Sign in to MonieNaija';
const options = { requireAuthentication: true, authenticationPrompt: PROMPT };

/** The customer closed the fingerprint question, or their finger was not recognised. */
export class FingerprintDeclined extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const wasCancelled = (error: unknown) => /cancel/i.test(messageOf(error));
const wasRefused = (error: unknown) => /could not authenticate/i.test(messageOf(error));

async function askForFingerprint(): Promise<void> {
  const answer = await LocalAuthentication.authenticateAsync({
    promptMessage: PROMPT,
    cancelLabel: 'Cancel',
    disableDeviceFallback: true,
    biometricsSecurityLevel: 'strong',
  });
  if (!answer.success) throw new FingerprintDeclined(answer.error);
}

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
  const secret = JSON.stringify({ customerId, passcode });
  let mode = (await SecureStorage.getDurable(MODE_KEY).catch(() => null)) ?? 'key';
  if (mode === 'key') {
    try {
      await SecureStore.setItemAsync(SECRET_KEY, secret, options);
    } catch (error) {
      if (wasCancelled(error)) throw new FingerprintDeclined(messageOf(error));
      // The chip would not use its key. If the finger was already accepted, do not ask again.
      if (wasRefused(error)) await askForFingerprint();
      mode = 'prompt';
      await SecureStore.setItemAsync(PROMPT_SECRET_KEY, secret);
    }
  } else {
    await askForFingerprint();
    await SecureStore.setItemAsync(PROMPT_SECRET_KEY, secret);
  }
  await SecureStorage.setDurable(MODE_KEY, mode);
  await SecureStorage.setDurable(OWNER_KEY, customerId);
}

export async function disableFingerprint(): Promise<void> {
  await SecureStorage.removeDurable(OWNER_KEY).catch(() => undefined);
  await SecureStore.deleteItemAsync(SECRET_KEY).catch(() => undefined);
  await SecureStore.deleteItemAsync(PROMPT_SECRET_KEY).catch(() => undefined);
}

/**
 * Asks for the fingerprint and returns what is needed to sign in. Null means the customer
 * the saved passcode is gone or cannot be read. Throws `FingerprintDeclined` when they cancelled.
 */
export async function readWithFingerprint(): Promise<{
  customerId: string;
  passcode: string;
} | null> {
  const mode = await SecureStorage.getDurable(MODE_KEY).catch(() => null);
  let raw: string | null;
  if (mode === 'prompt') {
    await askForFingerprint();
    raw = await SecureStore.getItemAsync(PROMPT_SECRET_KEY);
  } else {
    try {
      raw = await SecureStore.getItemAsync(SECRET_KEY, options);
    } catch (error) {
      if (wasCancelled(error) || wasRefused(error)) throw new FingerprintDeclined(messageOf(error));
      // This phone's chip key does not work. Turning it on again will use the other way.
      await SecureStorage.setDurable(MODE_KEY, 'prompt').catch(() => undefined);
      return null;
    }
  }
  if (!raw) return null;
  const value = JSON.parse(raw) as { customerId?: unknown; passcode?: unknown };
  return typeof value.customerId === 'string' && typeof value.passcode === 'string'
    ? { customerId: value.customerId, passcode: value.passcode }
    : null;
}
