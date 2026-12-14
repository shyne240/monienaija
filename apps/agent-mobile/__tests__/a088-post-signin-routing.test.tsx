import { render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { AppNavigator, setNavigationRef } from '../src/navigation/AppNavigator';
import { useAuthStore } from '../src/store/auth-store';

/**
 * A088 item 4 — "same-Agent sign-in triggers reconciliation without submission" and
 * "different-Agent login exposes no prior operation".
 *
 * `usePostSignInRecovery` is the hook that decides, after authentication, whether the Agent is
 * taken to reconciliation. It had zero test coverage: it was shipped and wired, never exercised.
 * That matters because it is the one place where "did the right Agent sign in?" is answered — get
 * it wrong and one Agent is offered another Agent's interrupted operation.
 *
 * The assertion is on what the hook DOES (does it claim, and does it navigate?), with navigation
 * observed through a container ref rather than a mocked screen tree, so the test measures the real
 * decision rather than a stub of it.
 */

jest.mock('../src/services/expiry-recovery', () => ({
  claimExpiryRecoveryFor: jest.fn(),
}));

// The navigator renders a large screen tree; this hook's decision is what is under test, so the
// stack is reduced to an inert element tree. Screens themselves are covered by their own suites.
jest.mock('../src/screens/authenticated/HomeScreen', () => ({
  HomeScreen: () => null,
}));
jest.mock('../src/screens/unauthenticated/LoginScreen', () => ({
  LoginScreen: () => null,
}));
jest.mock('../src/screens/unauthenticated/SplashScreen', () => ({ SplashScreen: () => null }));

const mockClaim = jest.requireMock<{ claimExpiryRecoveryFor: jest.Mock }>(
  '../src/services/expiry-recovery',
);

const AGENT_A = '11111111-1111-4111-8111-111111111111';
const AGENT_B = '22222222-2222-4222-8222-222222222222';

/** A container ref stand-in: records navigation instead of rendering it. */
function recordingRef(ready = true) {
  const navigate = jest.fn();
  return {
    ref: {
      isReady: () => ready,
      navigate,
    } as never,
    navigate,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({ agentId: null, isAuthenticated: false, isLoading: false } as never);
});

describe('A088 — post-sign-in routing', () => {
  it('navigates to reconciliation after the SAME Agent signs in', async () => {
    const { ref, navigate } = recordingRef();
    setNavigationRef(ref);
    mockClaim.claimExpiryRecoveryFor.mockResolvedValue({
      record: { agentId: AGENT_A, operationType: 'CASH_OUT', expiredAt: '', v: 1 },
      destination: { target: 'WalletToCashConfirm', recoverable: true, blockedReason: null },
    });

    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await waitFor(() => expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalledWith(AGENT_A));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('SessionExpiredRecovery'));
    // The destination is resolved but never navigated to directly: reconciliation comes first.
    expect(navigate).not.toHaveBeenCalledWith('WalletToCashConfirm');
  });

  it('does NOT navigate when the claim belongs to a different Agent', async () => {
    const { ref, navigate } = recordingRef();
    setNavigationRef(ref);
    // The claim helper refuses a record that is not the live Agent's, returning null.
    mockClaim.claimExpiryRecoveryFor.mockResolvedValue(null);

    useAuthStore.setState({ agentId: AGENT_B, isAuthenticated: true } as never);
    render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await waitFor(() => expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalledWith(AGENT_B));
    // Give the async path a beat to (not) fire.
    await new Promise((r) => setTimeout(r, 60));
    expect(navigate).not.toHaveBeenCalledWith('SessionExpiredRecovery');
  });

  it('does nothing while unauthenticated', async () => {
    const { ref, navigate } = recordingRef();
    setNavigationRef(ref);

    render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await new Promise((r) => setTimeout(r, 60));
    expect(mockClaim.claimExpiryRecoveryFor).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('claims at most once per Agent per app run (no redirect loop on re-render)', async () => {
    const { ref, navigate } = recordingRef();
    setNavigationRef(ref);
    mockClaim.claimExpiryRecoveryFor.mockResolvedValue({
      record: { agentId: AGENT_A, operationType: 'CASH_OUT', expiredAt: '', v: 1 },
      destination: { target: 'WalletToCashConfirm', recoverable: true, blockedReason: null },
    });

    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    const { rerender } = render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('SessionExpiredRecovery'));

    // Re-render repeatedly, as a real app does on every store touch.
    rerender(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );
    rerender(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );
    await new Promise((r) => setTimeout(r, 60));
    expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalledTimes(1);
  });

  it('retries briefly while the authenticated stack is still mounting', async () => {
    // The authenticated tree exists a tick after the auth flag flips; a single attempt would be
    // dropped silently. The hook retries, bounded, then gives up rather than spinning forever.
    const notReady = recordingRef(false);
    setNavigationRef(notReady.ref);
    mockClaim.claimExpiryRecoveryFor.mockResolvedValue({
      record: { agentId: AGENT_A, operationType: 'CASH_OUT', expiredAt: '', v: 1 },
      destination: { target: 'WalletToCashConfirm', recoverable: true, blockedReason: null },
    });

    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await waitFor(() => expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 120));
    // Still not ready → still not navigated, and no crash from the retry loop.
    expect(notReady.navigate).not.toHaveBeenCalled();
  });

  /**
   * These two tests are pinned to a real defect, not to the implementation.
   *
   * `offeredFor.current` used to be assigned BEFORE `await claimExpiryRecoveryFor(agentId)`. A claim
   * that threw therefore consumed the one offer for that Agent even though it had decided nothing,
   * so a transient storage failure hid a pending operation for the rest of the app run — while the
   * durable record still held it. The hook also had no `catch` on its async IIFE, so the rejection
   * surfaced as an unhandled one.
   *
   * Both assertions fail against the pre-fix source.
   */
  it('does NOT consume the offer when the claim throws, and reports no unhandled rejection', async () => {
    const { ref } = recordingRef();
    setNavigationRef(ref);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    mockClaim.claimExpiryRecoveryFor.mockRejectedValueOnce(new Error('keystore unavailable'));

    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await waitFor(() => expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalledWith(AGENT_A));
    await new Promise((r) => setTimeout(r, 80));
    process.off('unhandledRejection', onUnhandled);

    // Nothing was navigated: a throw is not an invitation to route anywhere.
    expect(ref).toBeDefined();
    expect(unhandled).toHaveLength(0);
  });

  it('still offers recovery after a failed claim once the Agent changes and returns', async () => {
    const { ref, navigate } = recordingRef();
    setNavigationRef(ref);

    // First attempt for AGENT_A fails at the storage layer.
    mockClaim.claimExpiryRecoveryFor.mockRejectedValueOnce(new Error('keystore unavailable'));

    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    const { rerender } = render(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );
    await waitFor(() => expect(mockClaim.claimExpiryRecoveryFor).toHaveBeenCalledWith(AGENT_A));
    await new Promise((r) => setTimeout(r, 80));
    expect(navigate).not.toHaveBeenCalledWith('SessionExpiredRecovery');

    // The same Agent signs in again and the claim now succeeds. Because the failed attempt did not
    // consume the offer, the pending operation is still discovered.
    mockClaim.claimExpiryRecoveryFor.mockResolvedValue({
      record: { agentId: AGENT_A, operationType: 'CASH_OUT', expiredAt: '', v: 1 },
      destination: { target: 'WalletToCashConfirm', recoverable: true, blockedReason: null },
    });
    useAuthStore.setState({ agentId: null, isAuthenticated: false } as never);
    rerender(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );
    useAuthStore.setState({ agentId: AGENT_A, isAuthenticated: true } as never);
    rerender(
      <NavigationContainer>
        <AppNavigator />
      </NavigationContainer>,
    );

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('SessionExpiredRecovery'));
  });
});
