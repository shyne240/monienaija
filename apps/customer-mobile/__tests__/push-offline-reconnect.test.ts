import { ApiClient } from '../src/services/api-client';
import {
  pushNotifications,
  PUSH_INSTALLATION_ID_KEY,
  PUSH_PENDING_REVOCATION_KEY,
  PUSH_REGISTERED_FOR_CUSTOMER_KEY,
} from '../src/services/push-notifications';
import { SecureStorage } from '../src/services/secure-storage';

/**
 * ARENA 22 (hardening) — offline logout, reconnection, and the credential-free receipt.
 *
 * The case the review flagged: a device logs out while it cannot reach the API. The server-side
 * destination cannot be revoked at that moment — no code path can revoke a remote row without
 * communication — but the app must not simply forget about it, and it must not retain the
 * customer's access token merely in order to clean up later.
 *
 * Contract asserted here:
 *   - the DELETE is attempted first, while the session is still valid;
 *   - when it fails, a single-purpose receipt is obtained and ONLY that is persisted;
 *   - no token/customer credential is written to storage for cleanup;
 *   - on reconnection the receipt is redeemed exactly once and then discarded;
 *   - a receipt the server declines is discarded rather than retried forever;
 *   - losing connectivity again keeps the receipt for the next attempt.
 */

jest.mock('../src/services/secure-storage', () => ({
  SecureStorage: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
}));

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    request: jest.fn(),
  },
  onCustomerSessionExpired: jest.fn(),
}));

jest.mock('../src/services/push-identity', () => ({
  ...jest.requireActual('../src/services/push-identity'),
  clearDisplayedNotifications: jest.fn(async () => undefined),
}));

const storage = SecureStorage as unknown as { get: jest.Mock; set: jest.Mock; remove: jest.Mock };
const api = ApiClient as unknown as {
  post: jest.Mock;
  request: jest.Mock;
};

const INSTALLATION = '11111111-1111-4111-8111-111111111111';
const CUSTOMER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RECEIPT = 'r'.repeat(43);

function offline() {
  const error = new Error('Network request failed') as Error & { status?: number };
  return error;
}

describe('ARENA 22 — offline logout keeps a receipt, never a credential', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.get.mockImplementation(async (key: string) => {
      if (key === PUSH_INSTALLATION_ID_KEY) return INSTALLATION;
      if (key === PUSH_REGISTERED_FOR_CUSTOMER_KEY) return CUSTOMER;
      return null;
    });
    storage.set.mockResolvedValue(undefined);
    storage.remove.mockResolvedValue(undefined);
  });

  it('revokes online when the API is reachable, and stores no receipt', async () => {
    api.request.mockResolvedValueOnce({ ok: true });
    const result = await pushNotifications.beforeCustomerSignOut(CUSTOMER);

    expect(result).toEqual({ revoked: true, pending: false });
    expect(api.request).toHaveBeenCalledWith('/customers/me/push-tokens', {
      method: 'DELETE',
      body: { installationId: INSTALLATION, reason: 'USER_LOGOUT' },
    });
    const written = storage.set.mock.calls.map((call) => call[0]);
    expect(written).not.toContain(PUSH_PENDING_REVOCATION_KEY);
  });

  it('offline: obtains a receipt and does NOT retain the session for cleanup', async () => {
    api.request.mockRejectedValueOnce(offline());
    api.post.mockResolvedValueOnce({ receipt: RECEIPT, expiresAt: new Date().toISOString() });

    const result = await pushNotifications.beforeCustomerSignOut(CUSTOMER);
    expect(result).toEqual({ revoked: false, pending: true });

    // The only thing persisted is the receipt — never the access token.
    const persistedKeys = storage.set.mock.calls.map((call) => call[0]);
    expect(persistedKeys).toEqual([PUSH_PENDING_REVOCATION_KEY]);
    const persistedValue = String(storage.set.mock.calls[0]![1]);
    expect(persistedValue).toContain(RECEIPT);
    expect(persistedValue).not.toContain('accessToken');
    expect(persistedValue).not.toContain('refreshToken');
    expect(persistedValue).not.toContain('token-');
    // Local registration markers are cleared so the next sign-in registers afresh.
    const removed = storage.remove.mock.calls.map((call) => call[0]);
    expect(removed).toContain(PUSH_REGISTERED_FOR_CUSTOMER_KEY);
  });

  it('offline with no connectivity at all: nothing is retained and sign-out still completes', async () => {
    api.request.mockRejectedValueOnce(offline());
    api.post.mockRejectedValueOnce(offline());

    const result = await pushNotifications.beforeCustomerSignOut(CUSTOMER);
    expect(result).toEqual({ revoked: false, pending: false });
    expect(storage.set).not.toHaveBeenCalledWith(PUSH_PENDING_REVOCATION_KEY, expect.anything());
  });

  it('never calls the receipt endpoint when there is no local registration to retire', async () => {
    storage.get.mockImplementation(async (key: string) =>
      key === PUSH_INSTALLATION_ID_KEY ? INSTALLATION : null,
    );
    await pushNotifications.beforeCustomerSignOut(CUSTOMER);
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('ARENA 22 — reconnection redeems the receipt exactly once', () => {
  const pending = JSON.stringify({
    installationId: INSTALLATION,
    receipt: RECEIPT,
    recordedAt: new Date().toISOString(),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    storage.get.mockResolvedValue(pending);
    storage.remove.mockResolvedValue(undefined);
  });

  it('redeems and discards on success', async () => {
    api.post.mockResolvedValueOnce({ redeemed: true, revoked: 1 });
    const result = await pushNotifications.redeemPendingRevocation();

    expect(result).toEqual({ outcome: 'REDEEMED' });
    expect(api.post).toHaveBeenCalledWith('/customers/me/push-tokens/pending-revocation/claim', {
      receipt: RECEIPT,
    });
    expect(storage.remove).toHaveBeenCalledWith(PUSH_PENDING_REVOCATION_KEY);
  });

  it('discards a receipt the server declines (expired or already claimed) instead of looping', async () => {
    api.post.mockResolvedValueOnce({ redeemed: false, revoked: 0 });
    const result = await pushNotifications.redeemPendingRevocation();

    expect(result).toEqual({ outcome: 'DISCARDED' });
    expect(storage.remove).toHaveBeenCalledWith(PUSH_PENDING_REVOCATION_KEY);
  });

  it('keeps the receipt when still offline, so the next attempt can succeed', async () => {
    api.post.mockRejectedValueOnce(offline());
    const result = await pushNotifications.redeemPendingRevocation();

    expect(result).toEqual({ outcome: 'RETRY_LATER' });
    expect(storage.remove).not.toHaveBeenCalledWith(PUSH_PENDING_REVOCATION_KEY);
  });

  it('is a no-op when nothing is pending', async () => {
    storage.get.mockResolvedValue(null);
    const result = await pushNotifications.redeemPendingRevocation();

    expect(result).toEqual({ outcome: 'NONE' });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('discards a corrupt stored value rather than retrying something it cannot describe', async () => {
    storage.get.mockResolvedValue('not-json');
    const result = await pushNotifications.redeemPendingRevocation();

    expect(result).toEqual({ outcome: 'DISCARDED' });
    expect(api.post).not.toHaveBeenCalled();
  });
});
