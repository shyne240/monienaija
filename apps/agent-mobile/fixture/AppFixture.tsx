import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AppNavigator } from '../src/navigation/AppNavigator';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { useAuthStore } from '../src/store/auth-store';
import { SecureStorage } from '../src/services/secure-storage';
import { installFixtures, type FixtureName } from './fixtures';

/**
 * FIXTURE HARNESS — review-only entry point.
 *
 * Why this exists: several approved screens can only be reached after a *financial submission*.
 * Capturing "claim status uncertain" or "already redeemed" against a live server would mean
 * executing real financial writes purely to produce a screenshot, which is not acceptable. This
 * harness renders the REAL screens and the REAL error-handling code, but the network layer is
 * replaced by canned responses, so nothing leaves the browser.
 *
 * Reach it with `EXPO_PUBLIC_FIXTURE=<name>`; names are listed in `fixtures.ts`. Every screen it
 * renders is labelled as fixture state in this file and in the published evidence README. Nothing
 * here is registered in `App.tsx`, so a production build cannot reach it.
 *
 * A fixture proves what the UI does with a given server response. It does NOT prove the server
 * would return that response, and it is not a substitute for the integration suite.
 */

const FIXTURE = (process.env.EXPO_PUBLIC_FIXTURE ?? '') as FixtureName | '';

const BENNER_BANNER_HEIGHT = 0;

/**
 * `SecureStorage.getDurable` deliberately THROWS on web — it must never silently fall back to the
 * volatile in-memory store, because that would turn "recovery record saved" into a lie. That is
 * correct for production and it is why the claim screens refuse to run on web.
 *
 * Reviewing the uncertain-outcome / redeemed states therefore needs a durability substitute that
 * behaves like the native keychain, not a relaxation of the guard. This stub swaps only the
 * durable layer, for the harness process, and keeps the same JSON-in/JSON-out contract so the real
 * pending-operation code runs unchanged. It is not registered anywhere the production entry loads.
 */
function installDurableStorageStub() {
  const memory = new Map<string, string>();
  // Return resolved promises rather than declaring `async`: the work is synchronous, and the
  // contract callers depend on is the Promise, not the async keyword.
  const resolve = <T,>(value: T) => Promise.resolve(value);
  const storage = SecureStorage as unknown as Record<string, unknown>;
  storage.getDurable = (key: string) => resolve(memory.get(key) ?? null);
  storage.setDurable = (key: string, value: string) => {
    memory.set(key, value);
    return resolve(undefined);
  };
  storage.removeDurable = (key: string) => {
    memory.delete(key);
    return resolve(undefined);
  };
  storage.get = (key: string) => resolve(memory.get(key) ?? null);
  storage.set = (key: string, value: string) => {
    memory.set(key, value);
    return resolve(undefined);
  };
  storage.remove = (key: string) => {
    memory.delete(key);
    return resolve(undefined);
  };
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function FixtureBanner() {
  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        background: '#B45309',
        color: '#FFFFFF',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 13,
        fontWeight: 700,
        letterSpacing: 0.3,
        lineHeight: '18px',
        padding: '4px 10px',
        height: BENNER_BANNER_HEIGHT || 'auto',
      }}
    >
      FIXTURE — CANNED SERVER RESPONSES, NO REQUIREMENT SENT · {FIXTURE || 'none selected'}
    </div>
  );
}

export default function AppFixture() {
  if (!FIXTURE) {
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h2>Fixture harness</h2>
        <p>
          Set <code>EXPO_PUBLIC_FIXTURE</code> to one of the names in
          <code> apps/agent-mobile/fixture/fixtures.ts</code>.
        </p>
      </div>
    );
  }

  // Seed an authenticated session so the harness lands directly on the screen under review,
  // instead of requiring a live sign-in against a real server.
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    agentId: 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87',
    session: {
      accessToken: 'fixture-token-not-a-credential',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      agentId: 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87',
      sessionId: 'fixture-session',
    },
    pendingRotation: null,
    error: null,
  });

  installFixtures(FIXTURE);
  installDurableStorageStub();

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <NavigationContainer>
            <FixtureBanner />
            <AppNavigator />
            <StatusBar style="light" />
          </NavigationContainer>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
