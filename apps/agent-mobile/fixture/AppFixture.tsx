import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AppNavigator, setNavigationRef } from '../src/navigation/AppNavigator';
import type { RootStackParamList } from '../src/navigation/types';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { useAuthStore } from '../src/store/auth-store';
import { SecureStorage } from '../src/services/secure-storage';
import {
  installFixtures,
  RECOVERY_FIXTURE_OPERATION,
  type FixtureName,
} from './fixtures';
import { saveExpiryRecovery } from '../src/services/expiry-recovery';
import { savePendingAgentOperation } from '../src/services/pending-operation';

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

/**
 * Which fixture to render.
 *
 * `EXPO_PUBLIC_FIXTURE` is inlined at bundle time, so it can only ever select ONE scenario per dev
 * server. A capture run needs several in a row, so `?fixture=<name>` overrides it at runtime. Both
 * are review-harness inputs; neither exists in the production entry.
 */
const FROM_ENV = (process.env.EXPO_PUBLIC_FIXTURE ?? '') as FixtureName | '';
const FROM_URL =
  typeof window !== 'undefined'
    ? (new URLSearchParams(window.location.search).get('fixture') ?? '')
    : '';
const FIXTURE = (FROM_URL || FROM_ENV) as FixtureName | '';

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
let durableStubInstalled = false;

function installDurableStorageStub() {
  // IDEMPOTENT, and that matters.
  //
  // This used to allocate a fresh `memory` map on every call. `AppFixture` calls it from its render
  // body, so the second render — the one that follows seeding — silently replaced the map and threw
  // away the records the first render had just written. `usePostSignInRecovery` then claimed from an
  // empty store, found nothing, and the run landed on Home: indistinguishable from "the routing is
  // broken", when in fact the harness was deleting its own fixture data.
  //
  // One map, installed once, for the lifetime of the harness process.
  if (durableStubInstalled) return;
  durableStubInstalled = true;
  const memory = new Map<string, string>();
  (globalThis as unknown as { __a088Durable?: Map<string, string> }).__a088Durable = memory;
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

  // A088 — seed the durable records the recovery screen reads, THEN mount the navigator.
  //
  // ORDER MATTERS, and getting it wrong produced a real false negative during capture: the first
  // version fired the two saves and returned immediately, so `AppNavigator` mounted and
  // `usePostSignInRecovery` claimed — once, for that Agent — BEFORE the expiry record existed. The
  // claim correctly found nothing and the harness landed on Home, which looks exactly like "the
  // recovery routing does not work". It does; the harness was racing it.
  //
  // So the navigator is not mounted until the writes resolve. Both helpers run for real against the
  // harness memory store installed just above, which means the shape validation in
  // `saveExpiryRecovery` and the durable-record contract in `savePendingAgentOperation` are the
  // shipped ones.
  const recoveryOp = RECOVERY_FIXTURE_OPERATION[FIXTURE];
  const [seeded, setSeeded] = React.useState(!recoveryOp);

  // A088 — the fixture must register the container ref exactly as `App.tsx` does.
  //
  // `usePostSignInRecovery` navigates through a module-scope ref that only the app entry sets. The
  // harness never did, so `containerRef` stayed null, the hook retried its 20 attempts and gave up,
  // and the run landed on Home. That is a harness defect, not a routing defect: the production
  // entry wires this, and the first capture attempt reproduced the omission faithfully.
  const navigationRef = React.useMemo(
    () => createNavigationContainerRef<RootStackParamList>(),
    [],
  );
  React.useEffect(() => {
    setNavigationRef(navigationRef);
    // Instrumentation for the capture run: record whether the ref ever reports ready and what the
    // hook asks for. A silent drop is otherwise indistinguishable from the hook never firing.
    const log: unknown[] = [];
    (globalThis as unknown as { __a088Nav?: unknown }).__a088Nav = log;
    log.push({ t: Date.now(), event: 'ref-set' });
    const iv = setInterval(() => {
      log.push({ t: Date.now(), event: 'tick', ready: navigationRef.isReady() });
    }, 500);
    // Claim-side probe: does the hook's own claim succeed, and is the ref the same object the
    // module holds? A mismatch here is the difference between "hook did not fire" and "hook fired
    // but navigated nowhere".
    void (async () => {
      const { claimExpiryRecoveryFor } = await import('../src/services/expiry-recovery');
      const auth = useAuthStore.getState() as { agentId?: string; isAuthenticated?: boolean };
      const claim = auth.agentId ? await claimExpiryRecoveryFor(auth.agentId) : null;
      log.push({
        t: Date.now(), event: 'claim-probe',
        agentId: auth.agentId, authenticated: auth.isAuthenticated,
        claimed: claim ? claim.record.operationType : null,
      });
    })();
    const origNavigate = navigationRef.navigate.bind(navigationRef);
    (navigationRef as unknown as { navigate: unknown }).navigate = (...args: unknown[]) => {
      log.push({ t: Date.now(), event: 'navigate', args });
      return (origNavigate as (...a: unknown[]) => unknown)(...args);
    };
    return () => clearInterval(iv);
  }, [navigationRef]);

  React.useEffect(() => {
    if (!recoveryOp) return;
    let live = true;
    void (async () => {
      const agentId = 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87';
      await saveExpiryRecovery(agentId, recoveryOp.operationType);
      await savePendingAgentOperation({
        agentId,
        operationType: recoveryOp.operationType,
        idempotencyKey: 'a088-original-key-1',
        counterpartyId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        amountMinor: recoveryOp.amountMinor,
        currency: 'NGN',
        createdAt: new Date().toISOString(),
      });
      // Surface the seeded records so a capture can assert the chain rather than trust it.
      const probe = await import('../src/services/expiry-recovery');
      const hint = await probe.loadExpiryRecovery(agentId);
      const claim = await probe.claimExpiryRecoveryFor(agentId);
      const authNow = useAuthStore.getState() as { agentId?: string; isAuthenticated?: boolean };
      (globalThis as unknown as { __a088Fixture?: unknown }).__a088Fixture = {
        fixture: FIXTURE,
        hint,
        claim: claim ? { operationType: claim.record.operationType, destination: claim.destination.target } : null,
        authAtSeed: { agentId: authNow.agentId, isAuthenticated: authNow.isAuthenticated },
      };
      if (live) setSeeded(true);
    })();
    return () => {
      live = false;
    };
  }, [recoveryOp]);

  if (!seeded) {
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        Preparing fixture records…
      </div>
    );
  }

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <NavigationContainer ref={navigationRef}>
            <FixtureBanner />
            <AppNavigator />
            <StatusBar style="light" />
          </NavigationContainer>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
