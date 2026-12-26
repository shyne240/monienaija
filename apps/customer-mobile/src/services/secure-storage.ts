import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** The phone's secure store refuses names with characters such as a colon. */
export const phoneKey = (key: string): string => key.replace(/[^\w.-]/g, '.');

class InMemorySecureStore {
  private store = new Map<string, string>();

  async getItemAsync(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async setItemAsync(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async deleteItemAsync(key: string): Promise<void> {
    this.store.delete(key);
  }
}

/**
 * Web durable store: expo-secure-store has no web implementation, but the browser platform
 * still has a real durable store — localStorage survives process death (tab close, reload),
 * which is exactly the contract `getDurable` promises. It is used ONLY for the durable API;
 * when localStorage is unavailable (privacy mode, storage disabled) the durable calls throw
 * rather than silently downgrade to memory, preserving the recovery-state guarantee.
 */
class WebDurableSecureStore {
  private get storage(): Storage | null {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      const probe = 'monienaija.storage.probe';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    } catch {
      return null;
    }
  }

  async getItemAsync(key: string): Promise<string | null> {
    const storage = this.storage;
    if (!storage) throw new Error('Durable storage unavailable');
    return storage.getItem(key);
  }

  async setItemAsync(key: string, value: string): Promise<void> {
    const storage = this.storage;
    if (!storage) throw new Error('Durable storage unavailable');
    storage.setItem(key, value);
  }

  async deleteItemAsync(key: string): Promise<void> {
    const storage = this.storage;
    if (!storage) throw new Error('Durable storage unavailable');
    storage.removeItem(key);
  }
}

class SecureStorageAbstraction {
  private fallback = new InMemorySecureStore();
  private webDurable = new WebDurableSecureStore();

  private isAvailable(): boolean {
    // expo-secure-store is generally available on iOS/Android native platforms and not web/tests
    if (process.env.NODE_ENV === 'test') {
      return false;
    }
    return Platform.OS === 'ios' || Platform.OS === 'android';
  }

  private durableStore() {
    if (this.isAvailable()) return SecureStore;
    if (Platform.OS === 'web') return this.webDurable;
    return null;
  }

  // Financial recovery state must survive process death; never silently downgrade to memory.
  async getDurable(key: string): Promise<string | null> {
    if (process.env.NODE_ENV === 'test') return this.fallback.getItemAsync(key);
    const store = this.durableStore();
    if (!store) throw new Error('Durable storage unavailable');
    return store.getItemAsync(phoneKey(key));
  }

  async setDurable(key: string, value: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return this.fallback.setItemAsync(key, value);
    const store = this.durableStore();
    if (!store) throw new Error('Durable storage unavailable');
    await store.setItemAsync(phoneKey(key), value);
  }

  async removeDurable(key: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return this.fallback.deleteItemAsync(key);
    const store = this.durableStore();
    if (!store) throw new Error('Durable storage unavailable');
    await store.deleteItemAsync(phoneKey(key));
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
