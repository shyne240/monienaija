/**
 * ARENA 3 — A088 verification chain: expiry → sign-in → same-Agent reconciliation.
 *
 * Every step below runs the REAL production module for that step:
 *   - expiry          → real ApiClient.request + real purge + real onSessionPurged listener
 *   - sign-in         → real auth-store.login + real agent-api.login (fetch is the only seam)
 *   - landing         → real pendingRecoveryLanding decision from Agent-scoped storage
 *   - reconciliation  → real PendingOperationRecoveryScreen + real recover endpoints
 *   - outcomes        → completed / pending / uncertain / different-Agent refusal
 *
 * What is asserted throughout: no automatic submission or replay of money movement,
 * original Idempotency-Key preservation, no expired bearer retained, and the honest
 * status boundary (exact missing contract) where the API cannot establish an outcome.
 *
 * Native-only durable-storage acceptance is deliberately NOT claimed here: in tests
 * SecureStorage runs its in-memory test path (see secure-storage.ts). Native proof
 * stays a separate, open, device-only item; no storage safeguard was weakened.
 */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { PendingOperationRecoveryScreen } from '../src/screens/authenticated/PendingOperationRecoveryScreen';
import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { CashToWalletConfirmScreen } from '../src/screens/authenticated/cash-in/CashToWalletConfirmScreen';
import { useAuthStore } from '../src/store/auth-store';
import {
  ApiClient,
  AGENT_SESSION_KEYS,
  ApiError,
  onSessionPurged,
} from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';
import {
  loadPendingAgentOperation,
  savePendingAgentOperation,
  savePendingCashToCashLocatorClaim,
  clearPendingCashToCashLocatorClaim,
  type PendingAgentOperation,
} from '../src/services/pending-operation';
import { isSessionExpiryError, isSessionExpiryNotice } from '../src/utils/session-expiry';

const mockNavigate = jest.fn();
const mockReset = jest.fn();
let mockRoute: any = { key: 'k', name: 'route', params: {} };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, reset: mockReset }),
  useRoute: () => mockRoute,
}));

/* ------------------------------------------------------------------ *
 * fetch seam — the only replaced edge. Everything else is real.
 * ------------------------------------------------------------------ */

type FetchCall = { url: string; init: RequestInit & { headers: Record<string, string> } };
const fetchCalls: FetchCall[] = [];
let fetchRouter: (url: string, init: FetchCall['init']) => unknown;

const jsonResponse = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: {
    get: (name: string) =>
      name.toLowerCase() === 'content-type' ? 'application/json' : null,
  },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const AGENT_A = '3f99fdc2-1111-4abc-9def-0aaabbbbcccc';
const AGENT_B = '9b88eeee-2222-4cba-8def-0aaabbbbcccc';
const SESSION_A = {
  accessToken: 'fresh-token-a',
  tokenType: 'Bearer',
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  agentId: AGENT_A,
  sessionId: 'session-a-2',
};
const SESSION_B = {
  ...SESSION_A,
  accessToken: 'fresh-token-b',
  agentId: AGENT_B,
  sessionId: 'session-b-1',
};

const cashOutRecord: PendingAgentOperation = {
  agentId: AGENT_A,
  operationType: 'CASH_OUT',
  idempotencyKey: 'op-key-original-1',
  counterpartyId: 'customer-uuid-1',
  amountMinor: '250000',
  currency: 'NGN',
  createdAt: '2026-12-13T20:00:00.000Z',
};

const cashInRecord: PendingAgentOperation = {
  ...cashOutRecord,
  operationType: 'CASH_IN',
  idempotencyKey: 'cashin-key-9',
  counterpartyId: '08012345678',
};

const c2cRecord: PendingAgentOperation = {
  ...cashOutRecord,
  operationType: 'CASH_TO_CASH_SEND',
  idempotencyKey: 'c2c-key-7',
};

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

async function clearStorage() {
  for (const key of [
    AGENT_SESSION_KEYS.token,
    AGENT_SESSION_KEYS.agentId,
    AGENT_SESSION_KEYS.sessionData,
    `pending_agent_operation:${AGENT_A}:CASH_IN`,
    `pending_agent_operation.${AGENT_A}.CASH_OUT`,
    `pending_agent_operation.${AGENT_A}.CASH_TO_CASH_SEND`,
    `pending_agent_operation:${AGENT_B}:CASH_IN`,
    `pending_agent_operation.${AGENT_B}.CASH_OUT`,
    `pending_agent_operation.${AGENT_B}.CASH_TO_CASH_SEND`,
    `pending_c2c_locator_claim.${AGENT_A}`,
  ]) {
    await SecureStorage.remove(key);
  }
}

function resetStore() {
  useAuthStore.setState({
    isAuthenticated: false,
    isLoading: false,
    session: null,
    agentId: null,
    pendingRotation: null,
    error: null,
    pendingRecoveryLanding: false,
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  fetchCalls.length = 0;
  fetchRouter = () => jsonResponse(500, { message: 'unrouted fetch' });
  (global as any).fetch = jest.fn(async (input: any, init: any) => {
    const u = String(input);
    fetchCalls.push({
      url: u,
      init: { ...init, headers: { ...(init?.headers ?? {}) } },
    });
    return fetchRouter(u, init ?? {});
  });
  await clearStorage();
  resetStore();
});

afterAll(async () => {
  await clearStorage();
  resetStore();
});

/* ------------------------------------------------------------------ *
 * Step 1 — REAL expiry: purge session material, preserve the record.
 * ------------------------------------------------------------------ */

describe('A088 chain step 1 — session expiry preserves the interrupted operation', () => {
  test('expiry401 purges the bearer but keeps the pending record and original key', async () => {
    await savePendingAgentOperation(cashOutRecord);
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'stale-token');
    await SecureStorage.set(AGENT_SESSION_KEYS.agentId, AGENT_A);
    await SecureStorage.set(
      AGENT_SESSION_KEYS.sessionData,
      JSON.stringify({ ...SESSION_A, accessToken: 'stale-token' }),
    );
    useAuthStore.setState({
      isAuthenticated: true,
      session: { ...SESSION_A, accessToken: 'stale-token' },
      agentId: AGENT_A,
    });

    const purged = jest.fn();
    const off = onSessionPurged(purged);
    fetchRouter = () => jsonResponse(401, { message: 'Session expired' });

    await expect(ApiClient.get('api/v1/agents/me/transactions')).rejects.toBeTruthy();

    // Expired bearer material is gone — never retained.
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.token)).toBeNull();
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.sessionData)).toBeNull();
    expect(purged).toHaveBeenCalled();
    expect(isSessionExpiryNotice(useAuthStore.getState().error)).toBe(true);

    // The interrupted operation survives with its ORIGINAL Idempotency-Key.
    const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_OUT');
    expect(kept?.idempotencyKey).toBe('op-key-original-1');
    expect(useAuthStore.getState().pendingRecoveryLanding).toBe(false); // recomputed at sign-in

    // The expired token was what the failing request carried (then purged).
    expect(fetchCalls[0].init.headers['Authorization']).toBe('Bearer stale-token');
    off();
  });

  test('classifier: expiry 401 is its own state; wrong-PIN 401 is not expiry', () => {
    const pin401 = new ApiError('Incorrect transaction PIN. Try again.', 401);
    const expiry401 = new ApiError('Session expired', 401);
    expect(isSessionExpiryError(pin401)).toBe(false);
    expect(isSessionExpiryError(expiry401)).toBe(true);
    expect(isSessionExpiryError(new Error('network'))).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Step 2 — REAL sign-in: same-Agent landing decision, fresh bearer only.
 * ------------------------------------------------------------------ */

describe('A088 chain step 2 — sign-in decides the landing from the new identity only', () => {
  test('same Agent: login lands on recovery and sends ONLY the fresh bearer', async () => {
    await savePendingAgentOperation(cashOutRecord);
    fetchRouter = (u, init) => {
      if (u.endsWith('/agents/sessions') && init.method === 'POST')
        return jsonResponse(201, SESSION_A);
      return jsonResponse(500, { message: 'unexpected' });
    };

    await useAuthStore.getState().login(AGENT_A, 'password-123');

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.pendingRecoveryLanding).toBe(true); // the landing decision
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.token)).toBe('fresh-token-a');
    // No expired bearer retained anywhere.
    expect(JSON.stringify(state.session)).not.toContain('stale-token');
    // The login request itself carried no stale credential either.
    for (const call of fetchCalls) {
      expect(JSON.stringify(call.init.headers)).not.toContain('stale-token');
    }
  });

  test('different Agent: no landing, foreign record untouched, zero reconcile calls', async () => {
    await savePendingAgentOperation(cashOutRecord); // owned by AGENT_A
    fetchRouter = (u, init) => {
      if (u.endsWith('/agents/sessions') && init.method === 'POST')
        return jsonResponse(201, SESSION_B);
      return jsonResponse(500, { message: 'unexpected' });
    };

    await useAuthStore.getState().login(AGENT_B, 'password-123');

    expect(useAuthStore.getState().pendingRecoveryLanding).toBe(false);
    // Agent A's record still intact with its original key — never cleared, never resumed.
    const foreign = await loadPendingAgentOperation(AGENT_A, 'CASH_OUT');
    expect(foreign?.idempotencyKey).toBe('op-key-original-1');
    // And nothing was reconciled on Agent B's behalf.
    expect(
      fetchCalls.filter((c) => c.url.includes('cash-out/recover') || c.url.includes('transactions')),
    ).toHaveLength(0);
  });

  test('no interrupted record: plain sign-in lands normally (flag false)', async () => {
    fetchRouter = (u, init) => {
      if (u.endsWith('/agents/sessions') && init.method === 'POST')
        return jsonResponse(201, SESSION_A);
      return jsonResponse(500, { message: 'unexpected' });
    };
    await useAuthStore.getState().login(AGENT_A, 'password-123');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().pendingRecoveryLanding).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Step 3 — REAL recovery screen: reconcile before any further action.
 * ------------------------------------------------------------------ */

describe('A088 chain step 3 — same-Agent reconciliation outcomes', () => {
  beforeEach(async () => {
    // The fresh post-sign-in bearer — the expired one was purged in step 1.
    await SecureStorage.set(AGENT_SESSION_KEYS.token, SESSION_A.accessToken);
    useAuthStore.setState({
      isAuthenticated: true,
      session: SESSION_A,
      agentId: AGENT_A,
      pendingRecoveryLanding: true,
    });
  });

  test('completed (Cash→Cash-out): receipt shown, record retired, NO submit, NO auto-navigation', async () => {
    await savePendingAgentOperation(cashOutRecord);
    fetchRouter = (u, init) => {
      if (u.endsWith('/agents/cash-out/recover') && init.method === 'POST')
        return jsonResponse(200, {
          status: 'REPLAYED',
          journalId: 'journal-1',
          agentId: AGENT_A,
          customerId: 'customer-uuid-1',
          amountMinor: '250000',
          currency: 'NGN',
          idempotencyKey: 'op-key-original-1',
          requestHash: 'hash-1',
          replayed: true,
          reference: 'CASH_OUT-op-key-original-1',
          createdAt: '2026-12-13T20:00:05.000Z',
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId, getByText } = wrap(<PendingOperationRecoveryScreen />);

    await waitFor(() => expect(getByTestId('recovery-completed-CASH_OUT')).toBeTruthy());
    // Existing result shown — the server-established receipt.
    expect(getByText(/Completed — receipt recovered from the server/)).toBeTruthy();

    // Definitive outcome → record retired, original key no longer pending.
    await waitFor(async () =>
      expect(await loadPendingAgentOperation(AGENT_A, 'CASH_OUT')).toBeNull(),
    );

    // NO money-movement submit: execute endpoints never called.
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-out'))).toHaveLength(0);
    // NO automatic navigation anywhere.
    expect(mockReset).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    // The reconcile call carried the FRESH bearer.
    const reconcile = fetchCalls.find((c) => c.url.endsWith('/cash-out/recover'));
    expect(reconcile?.init.headers['Authorization']).toBe('Bearer fresh-token-a');
  });

  test('uncertain (Cash→Cash-out 404): honest boundary, key preserved, nothing called', async () => {
    await savePendingAgentOperation(cashOutRecord);
    fetchRouter = (u) => {
      if (u.endsWith('/agents/cash-out/recover'))
        return jsonResponse(404, {
          message: 'Cash-out receipt unavailable; reconciliation may be required',
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId, getByText } = wrap(<PendingOperationRecoveryScreen />);

    await waitFor(() => expect(getByTestId('recovery-uncertain-CASH_OUT')).toBeTruthy());
    expect(getByText(/server could not fully confirm what happened/i)).toBeTruthy();

    // Original key preserved; record NOT cleared; NO cancel, NO submit, NO navigation.
    const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_OUT');
    expect(kept?.idempotencyKey).toBe('op-key-original-1');
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-out'))).toHaveLength(0);
    expect(fetchCalls.filter((c) => c.url.endsWith('/cancel-pending'))).toHaveLength(0);
    expect(mockReset).not.toHaveBeenCalled();
  });

  test('cancel gate: resume only after the server refuses-completed contract answers CANCELLED', async () => {
    await savePendingAgentOperation(cashOutRecord);
    let cancelHits = 0;
    fetchRouter = (u, init) => {
      if (u.endsWith('/agents/cash-out/recover'))
        return jsonResponse(404, { message: 'Cash-out receipt unavailable' });
      if (u.endsWith('/agents/cash-out/cancel-pending') && init.method === 'POST') {
        cancelHits += 1;
        return jsonResponse(cancelHits === 1 ? 409 : 200, cancelHits === 1 ? { message: 'Cash-out unavailable; reconciliation required' } : { status: 'CANCELLED' });
      }
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-uncertain-CASH_OUT')).toBeTruthy());

    // First attempt: server refuses → still uncertain, record kept, no navigation.
    fireEvent.press(getByTestId('recovery-confirm-nothing'));
    await waitFor(() => expect(cancelHits).toBe(1));
    expect(await loadPendingAgentOperation(AGENT_A, 'CASH_OUT')).not.toBeNull();
    expect(mockReset).not.toHaveBeenCalled();

    // Second attempt: server answers CANCELLED → record retired → resume the
    // EDITABLE flow entry (never an automatic submit).
    fireEvent.press(getByTestId('recovery-confirm-nothing'));
    await waitFor(() =>
      expect(mockReset).toHaveBeenCalledWith({
        index: 0,
        routes: [{ name: 'WalletToCash' }],
      }),
    );
    await waitFor(async () =>
      expect(await loadPendingAgentOperation(AGENT_A, 'CASH_OUT')).toBeNull(),
    );
    // Still never called the execute endpoint.
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-out'))).toHaveLength(0);
  });

  test('completed (Cash→Wallet via history reference): shown and retired, NO execute call', async () => {
    await savePendingAgentOperation(cashInRecord);
    fetchRouter = (u) => {
      if (u.includes('/agents/me/transactions'))
        return jsonResponse(200, {
          items: [
            {
              id: 'h1',
              type: 'CASH_IN',
              status: 'COMPLETED',
              amountMinor: '250000',
              currency: 'NGN',
              direction: 'CREDIT',
              createdAt: '2026-12-13T20:00:04.000Z',
              completedAt: '2026-12-13T20:00:04.000Z',
              reference: 'CASH_IN-cashin-key-9',
              narration: null,
              feeMinor: '0',
              counterparty: null,
              commission: null,
              failureCode: null,
              failureMessage: null,
            },
          ],
          pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNextPage: false },
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-completed-CASH_IN')).toBeTruthy());
    await waitFor(async () =>
      expect(await loadPendingAgentOperation(AGENT_A, 'CASH_IN')).toBeNull(),
    );
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-in'))).toHaveLength(0);
    expect(mockReset).not.toHaveBeenCalled();
  });

  test('uncertain (Cash→Wallet): names the EXACT missing contract; key preserved; no execute', async () => {
    await savePendingAgentOperation(cashInRecord);
    fetchRouter = (u) => {
      if (u.includes('/agents/me/transactions'))
        return jsonResponse(200, {
          items: [],
          pagination: { page: 1, limit: 100, total: 0, totalPages: 1, hasNextPage: false },
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId, getByText } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-uncertain-CASH_IN')).toBeTruthy());

    // Honest status boundary: the exact gap is named — no invented contract.
    expect(getByText(/Missing server contract: the API has no endpoint/i)).toBeTruthy();
    expect(getByText(/POST \/api\/v1\/agents\/cash-in only executes/i)).toBeTruthy();
    expect(getByText(/cannot by itself prove the operation never executed/i)).toBeTruthy();

    const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_IN');
    expect(kept?.idempotencyKey).toBe('cashin-key-9');
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-in'))).toHaveLength(0);
    expect(mockReset).not.toHaveBeenCalled();
  });

  test('Cash→Cash send: FOUND is completed; UNKNOWN is uncertain with key kept', async () => {
    await savePendingAgentOperation(c2cRecord);
    fetchRouter = (u) => {
      if (u.endsWith('/agents/cash-to-cash/recover-funding'))
        return jsonResponse(200, {
          status: 'FOUND',
          transferId: 'transfer-1',
          lifecycleStatus: 'UNCLAIMED',
          principalMinor: '250000',
          currency: 'NGN',
          journalId: 'journal-9',
          claimJournalId: null,
          disposition: null,
          senderPhone: '08012345678',
          transferNumber: '000042',
          createdAt: '2026-12-13T20:00:03.000Z',
          expiresAt: '2026-12-20T20:00:03.000Z',
          expiredAt: null,
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-completed-CASH_TO_CASH_SEND')).toBeTruthy());
    await waitFor(async () =>
      expect(await loadPendingAgentOperation(AGENT_A, 'CASH_TO_CASH_SEND')).toBeNull(),
    );
    expect(fetchCalls.filter((c) => c.url.endsWith('/agents/cash-to-cash'))).toHaveLength(0);

    // UNKNOWN outcome path
    await savePendingAgentOperation(c2cRecord);
    fetchRouter = (u) => {
      if (u.endsWith('/agents/cash-to-cash/recover-funding'))
        return jsonResponse(200, { status: 'UNKNOWN' });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };
    const second = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() =>
      expect(second.getByTestId('recovery-uncertain-CASH_TO_CASH_SEND')).toBeTruthy(),
    );
    const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_TO_CASH_SEND');
    expect(kept?.idempotencyKey).toBe('c2c-key-7');
    expect(mockReset).not.toHaveBeenCalled();
  });

  test('locator claim: status check is ON-DEMAND only; never automatic, never re-claimed', async () => {
    await savePendingCashToCashLocatorClaim({
      agentId: AGENT_A,
      senderPhone: '08012345678',
      transferNumber: '000042',
      beneficiaryPhone: '08066666666',
      customerId: 'customer-uuid-1',
      redemptionMethod: 'CUSTOMER_WALLET',
      idempotencyKey: 'claim-key-3',
      createdAt: '2026-12-13T20:00:01.000Z',
    });
    fetchRouter = (u) => {
      if (u.endsWith('/agents/cash-to-cash/claims/recover-by-number'))
        return jsonResponse(200, {
          status: 'REPLAYED',
          transferId: 'transfer-2',
          journalId: 'journal-2',
          beneficiaryPhone: '08066666666',
          principalMinor: '250000',
          currency: 'NGN',
          amountMinor: '250000',
          claimantCustomerId: 'customer-uuid-1',
          redemptionMethod: 'CUSTOMER_WALLET',
          idempotencyKey: 'claim-key-3',
          requestHash: 'hash-2',
          replayed: true,
          claimedAt: '2026-12-13T20:00:02.000Z',
        });
      return jsonResponse(500, { message: `unexpected ${u}` });
    };

    const { getByTestId, getByText } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-section-claim')).toBeTruthy());

    // Mounted: NO automatic claim recovery call (rate-budgeted endpoint waits for a tap).
    expect(
      fetchCalls.filter((c) => c.url.endsWith('/claims/recover-by-number')),
    ).toHaveLength(0);
    expect(getByText(/checked on demand/i)).toBeTruthy();

    fireEvent.press(getByTestId('recovery-claim-check'));
    await waitFor(() => expect(getByTestId('recovery-claim-completed')).toBeTruthy());
    await waitFor(async () =>
      expect(await SecureStorage.get(`pending_c2c_locator_claim.${AGENT_A}`)).toBeNull(),
    );
    // The claim EXECUTE endpoint was never called.
    expect(
      fetchCalls.filter(
        (c) => c.url.endsWith('/agents/cash-to-cash/claim-by-number') && !c.url.includes('recover'),
      ),
    ).toHaveLength(0);
  });

  test('different Agent session on the recovery screen: foreign record refused and intact', async () => {
    // Record belongs to A; the LIVE session is B (e.g. store state manipulated).
    await savePendingAgentOperation(cashOutRecord);
    useAuthStore.setState({ agentId: AGENT_B, session: SESSION_B });

    const { getByTestId } = wrap(<PendingOperationRecoveryScreen />);
    await waitFor(() => expect(getByTestId('recovery-nothing-pending')).toBeTruthy());

    expect(fetchCalls.filter((c) => c.url.includes('cash-out/recover'))).toHaveLength(0);
    const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_OUT');
    expect(kept?.idempotencyKey).toBe('op-key-original-1');
  });
});

/* ------------------------------------------------------------------ *
 * Login copy — sign-in is required to CHECK the interrupted operation.
 * ------------------------------------------------------------------ */

describe('A088 — LoginScreen explains the interrupted operation', () => {
  test('expiry notice renders the dedicated recovery banner', async () => {
    await savePendingAgentOperation(cashOutRecord);
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'stale-token');
    useAuthStore.setState({
      isAuthenticated: true,
      session: { ...SESSION_A, accessToken: 'stale-token' },
      agentId: AGENT_A,
    });
    fetchRouter = () => jsonResponse(401, { message: 'Session expired' });
    await expect(ApiClient.get('api/v1/agents/me/transactions')).rejects.toBeTruthy();

    const { getByTestId, getByText } = render(<LoginScreen />);
    expect(getByTestId('login-expiry-recovery')).toBeTruthy();
    expect(getByText(/nothing will be submitted again automatically/i)).toBeTruthy();
    expect(getByText(/original operation reference is preserved/i)).toBeTruthy();
  });

  test('a generic sign-in failure never shows recovery copy', async () => {
    useAuthStore.setState({ error: 'Invalid credentials' });
    const { queryByTestId, getByText } = render(<LoginScreen />);
    expect(queryByTestId('login-expiry-recovery')).toBeNull();
    expect(getByText('Invalid credentials')).toBeTruthy();
  });
});

/* ------------------------------------------------------------------ *
 * Third state at the submit site — expiry during a submit keeps the key.
 * ------------------------------------------------------------------ */

describe('A088 — confirm submit treats expiry as its own state', () => {
  test('Cash→Wallet submit hitting session expiry keeps the pending record', async () => {
    useAuthStore.setState({ isAuthenticated: true, session: SESSION_A, agentId: AGENT_A });
    mockRoute = {
      key: 'k',
      name: 'CashToWalletConfirm',
      params: {
        recipient: {
          ownerType: 'CUSTOMER',
          receivingNumber: '8000000001',
          display: 'Ada Nnaji',
          status: 'ACTIVE',
        },
        amountMinor: '250000',
        idempotencyKey: 'fresh-key-not-yet-saved',
      },
    };
    fetchRouter = () => jsonResponse(401, { message: 'Session expired' });

    const { getByTestId } = wrap(<CashToWalletConfirmScreen />);
    fireEvent.changeText(getByTestId('pin-input'), '3344');
    fireEvent.press(getByTestId('confirm-submit'));

    // The record was saved before send; expiry must NOT retire it.
    await waitFor(async () => {
      const kept = await loadPendingAgentOperation(AGENT_A, 'CASH_IN');
      expect(kept).not.toBeNull();
      expect(kept?.idempotencyKey).toBe('fresh-key-not-yet-saved');
    });
    // And the definitive-clear path never ran (expiry is not definitive).
    await waitFor(() => expect(getByTestId('confirm-error')).toBeTruthy());
    expect(isSessionExpiryNotice(useAuthStore.getState().error)).toBe(true);
    mockRoute = { key: 'k', name: 'route', params: {} };
    await clearPendingCashToCashLocatorClaim(AGENT_A);
  });
});
