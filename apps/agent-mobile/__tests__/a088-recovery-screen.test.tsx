import { render, fireEvent, waitFor } from '@testing-library/react-native';
import React from 'react';

import { SessionExpiredRecoveryScreen } from '../src/screens/authenticated/SessionExpiredRecoveryScreen';
import { useAuthStore } from '../src/store/auth-store';
import type * as AgentApi from '../src/services/agent-api';

/**
 * A088 item 4 — lifecycle wiring for the recovery screen.
 *
 * The existing chain suite covers the *claim* screen. It does not render this screen at all, and no
 * suite did: `SessionExpiredRecoveryScreen` was shipped, wired into the navigator, and never once
 * mounted in a test. These tests close that hole, because the requirement is about behaviour a
 * screen exhibits when it actually runs — not about the functions it calls.
 *
 * Every assertion here is about what happens when the Agent signs in and lands on this screen:
 *
 *   - reconciliation runs against the preserved key, and nothing is submitted;
 *   - a completed operation shows its EXISTING result;
 *   - an unsettled or unknown outcome stays unsettled, and does not become a failure;
 *   - an unsupported contract (CASH_IN) says so honestly;
 *   - another Agent's record is never rendered.
 *
 * "Does not submit" is asserted by counting calls to the money-moving endpoint, not by reading copy.
 */

jest.mock('../src/services/agent-api', () => {
  const actual = jest.requireActual<typeof AgentApi>('../src/services/agent-api');
  return {
    recoverAgentCashOut: jest.fn(),
    recoverCashToCashFunding: jest.fn(),
    // Formatters and error describers are pure; the screen uses the real ones.
    describeApiError: actual.describeApiError,
    describeCashOutError: actual.describeCashOutError,
  };
});

jest.mock('../src/services/pending-operation', () => ({
  ...jest.requireActual<object>('../src/services/pending-operation'),
  loadPendingAgentOperation: jest.fn(),
}));

jest.mock('../src/services/expiry-recovery', () => ({
  loadExpiryRecovery: jest.fn(),
}));

type ApiMock = {
  recoverAgentCashOut: jest.Mock;
  recoverCashToCashFunding: jest.Mock;
};
const mockApi = jest.requireMock<ApiMock>('../src/services/agent-api');
const mockPending = jest.requireMock<{
  loadPendingAgentOperation: jest.Mock;
}>('../src/services/pending-operation');
const mockExpiry = jest.requireMock<{ loadExpiryRecovery: jest.Mock }>(
  '../src/services/expiry-recovery',
);

const AGENT_A = '11111111-1111-4111-8111-111111111111';
const AGENT_B = '22222222-2222-4222-8222-222222222222';
const ORIGINAL_KEY = 'a088-original-key-1';

/** Reads rendered text from a query result without relying on React internals typing. */
function textOf(node: unknown): string {
  const props = (node as { props?: { children?: unknown } }).props;
  const children = props?.children;
  const parts = Array.isArray(children) ? children : [children];
  return parts.filter((c): c is string => typeof c === 'string').join('');
}

function pendingFor(agentId: string, overrides: Record<string, unknown> = {}) {
  return {
    agentId,
    operationType: 'CASH_OUT' as const,
    idempotencyKey: ORIGINAL_KEY,
    counterpartyId: 'cust-1',
    amountMinor: '200000',
    currency: 'NGN',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function signInAs(agentId: string) {
  // The screen reads the live agentId; that is its whole scoping mechanism.
  useAuthStore.setState({ agentId, isAuthenticated: true } as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({ agentId: null, isAuthenticated: false } as never);
  mockExpiry.loadExpiryRecovery.mockResolvedValue({
    agentId: AGENT_A,
    operationType: 'CASH_OUT',
    expiredAt: new Date().toISOString(),
    v: 1,
  });
  mockPending.loadPendingAgentOperation.mockResolvedValue(pendingFor(AGENT_A));
});

describe('A088 — recovery screen lifecycle after sign-in', () => {
  it('shows the interrupted operation and does NOT reconcile until asked', async () => {
    signInAs(AGENT_A);
    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);

    await waitFor(() => expect(getByTestId('session-recovery-summary')).toBeTruthy());
    expect(textOf(getByTestId('session-recovery-amount'))).toContain('2,000');
    expect(textOf(getByTestId('session-recovery-explanation'))).toContain(
      'Session expiry does not establish the outcome',
    );
    // Idle copy, not a result: nothing has been checked yet.
    expect(getByTestId('session-recovery-idle-copy')).toBeTruthy();
    // The crucial negative: no reconciliation, therefore no submission, on mount.
    expect(mockApi.recoverAgentCashOut).not.toHaveBeenCalled();
    expect(mockApi.recoverCashToCashFunding).not.toHaveBeenCalled();
  });

  it('a completed operation displays its EXISTING result using the ORIGINAL key', async () => {
    signInAs(AGENT_A);
    mockApi.recoverAgentCashOut.mockResolvedValue({
      status: 'REPLAYED',
      replayed: true,
      journalId: 'journal-existing',
      idempotencyKey: ORIGINAL_KEY,
      amountMinor: '200000',
      currency: 'NGN',
      agentId: AGENT_A,
      customerId: 'cust-1',
      requestHash: 'hash',
    });

    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-completed')).toBeTruthy());
    // The key handed to the server is the preserved one — unchanged, so the server sees the same
    // attempt it already has.
    expect(mockApi.recoverAgentCashOut).toHaveBeenCalledTimes(1);
    expect(mockApi.recoverAgentCashOut).toHaveBeenCalledWith(ORIGINAL_KEY);
  });

  it('an unknown/unsettled cash-to-cash outcome stays pending — never reported as failure', async () => {
    signInAs(AGENT_A);
    mockExpiry.loadExpiryRecovery.mockResolvedValue({
      agentId: AGENT_A,
      operationType: 'CASH_TO_CASH_SEND',
      expiredAt: new Date().toISOString(),
      v: 1,
    });
    mockPending.loadPendingAgentOperation.mockResolvedValue(
      pendingFor(AGENT_A, { operationType: 'CASH_TO_CASH_SEND' }),
    );
    // UNKNOWN is the server saying "I cannot tell yet". It must not be rendered as an error.
    mockApi.recoverCashToCashFunding.mockResolvedValue({ status: 'UNKNOWN' });

    const { getByTestId, queryByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-pending')).toBeTruthy());
    expect(queryByTestId('session-recovery-error')).toBeNull();
    expect(queryByTestId('session-recovery-completed')).toBeNull();
    expect(mockApi.recoverCashToCashFunding).toHaveBeenCalledWith(ORIGINAL_KEY);
  });

  it('evidence-review is also pending, not a verdict', async () => {
    signInAs(AGENT_A);
    mockExpiry.loadExpiryRecovery.mockResolvedValue({
      agentId: AGENT_A,
      operationType: 'CASH_TO_CASH_SEND',
      expiredAt: new Date().toISOString(),
      v: 1,
    });
    mockPending.loadPendingAgentOperation.mockResolvedValue(
      pendingFor(AGENT_A, { operationType: 'CASH_TO_CASH_SEND' }),
    );
    mockApi.recoverCashToCashFunding.mockResolvedValue({ status: 'EVIDENCE_REVIEW' });

    const { getByTestId, queryByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-pending')).toBeTruthy());
    expect(queryByTestId('session-recovery-error')).toBeNull();
  });

  it('a FOUND cash-to-cash commitment reports the existing reference', async () => {
    signInAs(AGENT_A);
    mockExpiry.loadExpiryRecovery.mockResolvedValue({
      agentId: AGENT_A,
      operationType: 'CASH_TO_CASH_SEND',
      expiredAt: new Date().toISOString(),
      v: 1,
    });
    mockPending.loadPendingAgentOperation.mockResolvedValue(
      pendingFor(AGENT_A, { operationType: 'CASH_TO_CASH_SEND' }),
    );
    mockApi.recoverCashToCashFunding.mockResolvedValue({
      status: 'FOUND',
      lifecycleStatus: 'COMPLETED',
      transferNumber: 'TRF-EXISTING-1',
      transferId: 'trf-1',
    });

    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-completed')).toBeTruthy());
    expect(textOf(getByTestId('session-recovery-completed'))).toContain('TRF-EXISTING-1');
  });

  it('CASH_IN states the honest boundary and calls NO endpoint', async () => {
    signInAs(AGENT_A);
    mockExpiry.loadExpiryRecovery.mockResolvedValue({
      agentId: AGENT_A,
      operationType: 'CASH_IN',
      expiredAt: new Date().toISOString(),
      v: 1,
    });
    mockPending.loadPendingAgentOperation.mockResolvedValue(
      pendingFor(AGENT_A, { operationType: 'CASH_IN' }),
    );

    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-unsupported')).toBeTruthy());
    // The honest boundary: no invented endpoint, and no inference that it failed.
    expect(textOf(getByTestId('session-recovery-unsupported'))).toMatch(/cannot confirm/i);
    expect(mockApi.recoverAgentCashOut).not.toHaveBeenCalled();
    expect(mockApi.recoverCashToCashFunding).not.toHaveBeenCalled();
  });

  it('a DIFFERENT Agent sees nothing of the previous Agent operation', async () => {
    // The expiry hint belongs to Agent A, but Agent B has signed in on this installation.
    signInAs(AGENT_B);
    // The loader is keyed by the live agentId, so it returns B's record (none).
    mockPending.loadPendingAgentOperation.mockResolvedValue(null);

    const { getByTestId, queryByTestId } = render(<SessionExpiredRecoveryScreen />);

    await waitFor(() => expect(getByTestId('session-recovery-nothing-pending')).toBeTruthy());
    // No amount, no operation type, no key note — nothing about A leaks to B.
    expect(queryByTestId('session-recovery-summary')).toBeNull();
    expect(queryByTestId('session-recovery-amount')).toBeNull();
    // And the loader was asked for B's record, not A's.
    expect(mockPending.loadPendingAgentOperation).toHaveBeenCalledWith(AGENT_B, 'CASH_OUT');
  });

  it('a record whose agentId does not match the live Agent is refused even if returned', async () => {
    // Belt-and-braces: a refactor could loosen the loader's filter. The screen re-checks.
    signInAs(AGENT_B);
    mockPending.loadPendingAgentOperation.mockResolvedValue(pendingFor(AGENT_A));

    const { getByTestId, queryByTestId } = render(<SessionExpiredRecoveryScreen />);

    await waitFor(() => expect(getByTestId('session-recovery-nothing-pending')).toBeTruthy());
    expect(queryByTestId('session-recovery-summary')).toBeNull();
  });

  it('a failed check reports an error and still submits nothing', async () => {
    signInAs(AGENT_A);
    mockApi.recoverAgentCashOut.mockRejectedValue(new Error('network down'));

    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));

    await waitFor(() => expect(getByTestId('session-recovery-error')).toBeTruthy());
    // Exactly one call, and it was the read-only reconciliation — never a submit path.
    expect(mockApi.recoverAgentCashOut).toHaveBeenCalledTimes(1);
  });

  it('re-checking is safe and idempotent from the client side', async () => {
    signInAs(AGENT_A);
    mockApi.recoverAgentCashOut.mockResolvedValue({
      status: 'REPLAYED',
      replayed: true,
      journalId: 'journal-existing',
      idempotencyKey: ORIGINAL_KEY,
      amountMinor: '200000',
      currency: 'NGN',
      agentId: AGENT_A,
      customerId: 'cust-1',
      requestHash: 'hash',
    });

    const { getByTestId } = render(<SessionExpiredRecoveryScreen />);
    await waitFor(() => expect(getByTestId('session-recovery-check-button')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));
    await waitFor(() => expect(getByTestId('session-recovery-completed')).toBeTruthy());
    fireEvent.press(getByTestId('session-recovery-check-button'));
    await waitFor(() => expect(mockApi.recoverAgentCashOut).toHaveBeenCalledTimes(2));

    // Both calls carried the same key: re-checking can never fork the operation.
    expect(mockApi.recoverAgentCashOut.mock.calls).toEqual([[ORIGINAL_KEY], [ORIGINAL_KEY]]);
  });
});
