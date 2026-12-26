import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * The phone's secure store only takes letters, digits, dots, dashes and underscores in a name. A
 * name with a colon in it was refused, so an unfinished bank transfer could not be saved and the
 * transfer itself was stopped.
 */
export const phoneKey = (key: string): string => key.replace(/[^\w.-]/g, '.');

/**
 * Web fallback for `expo-secure-store`, which is unavailable on web.
 *
 * The three methods keep `async` even though the body is synchronous: they are drop-in
 * replacements for `SecureStore.getItemAsync/setItemAsync/deleteItemAsync`, and every caller
 * already awaits them. Dropping `async` to satisfy the linter would change the public shape and
 * force call sites to branch on platform. The rule is disabled per-method, below, instead of
 * pretending there is work to await.
 *
 * This store is intentionally ephemeral: nothing here survives a reload, which is why the app
 * treats web as a review surface rather than a supported credential store.
 */
class InMemorySecureStore {
  private store = new Map<string, string>();

  // eslint-disable-next-line @typescript-eslint/require-await -- signature parity with SecureStore
  async getItemAsync(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- signature parity with SecureStore
  async setItemAsync(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- signature parity with SecureStore
  async deleteItemAsync(key: string): Promise<void> {
    this.store.delete(key);
  }
}

class SecureStorageAbstraction {
  private fallback = new InMemorySecureStore();

  private isAvailable(): boolean {
    // expo-secure-store is generally available on iOS/Android native platforms and not web/tests
    if (process.env.NODE_ENV === 'test') {
      return false;
    }
    return Platform.OS === 'ios' || Platform.OS === 'android';
  }

  // Cash-out must not silently fall back to volatile memory after a storage failure.
  async getDurable(key: string): Promise<string | null> {
    if (process.env.NODE_ENV === 'test') return this.fallback.getItemAsync(key);
    if (!this.isAvailable()) throw new Error('Durable storage unavailable');
    return SecureStore.getItemAsync(phoneKey(key));
  }

  async setDurable(key: string, value: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return this.fallback.setItemAsync(key, value);
    if (!this.isAvailable()) throw new Error('Durable storage unavailable');
    await SecureStore.setItemAsync(phoneKey(key), value);
  }

  async removeDurable(key: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return this.fallback.deleteItemAsync(key);
    if (!this.isAvailable()) throw new Error('Durable storage unavailable');
    await SecureStore.deleteItemAsync(phoneKey(key));
  }

  async set(key: string, value: string): Promise<void> {
    try {
      if (this.isAvailable()) {
        await SecureStore.setItemAsync(phoneKey(key), value);
      } else {
        await this.fallback.setItemAsync(key, value);
      }
    } catch (e) {
      console.warn('SecureStore set error, falling back to in-memory', e);
      await this.fallback.setItemAsync(key, value);
    }
  }

  async get(key: string): Promise<string | null> {
    try {
      if (this.isAvailable()) {
        return await SecureStore.getItemAsync(phoneKey(key));
      } else {
        return await this.fallback.getItemAsync(key);
      }
    } catch (e) {
      console.warn('SecureStore get error, falling back to in-memory', e);
      return await this.fallback.getItemAsync(key);
    }
  }

  async remove(key: string): Promise<void> {
    try {
      if (this.isAvailable()) {
        await SecureStore.deleteItemAsync(phoneKey(key));
      } else {
        await this.fallback.deleteItemAsync(key);
      }
    } catch (e) {
      console.warn('SecureStore remove error, falling back to in-memory', e);
      await this.fallback.deleteItemAsync(key);
    }
  }
}

export const SecureStorage = new SecureStorageAbstraction();
