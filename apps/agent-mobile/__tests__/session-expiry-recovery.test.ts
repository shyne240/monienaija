/**
 * A088 — session expiry recovery.
 *
 * Covers the three things the approved decision turns on:
 *
 *  1. IDENTITY. A different Agent must not see, resume or clear the previous Agent's operation.
 *  2. NO AUTOMATIC RESUBMISSION. Signing in reconciles; it never sends money movement. The
 *     original Idempotency-Key is carried through unchanged, never re-minted.
 *  3. HONEST BOUNDARY. Where no recovery contract exists (Cash-In), the app says so instead of
 *     inventing one or retrying to find out.
 *
 * These are unit tests over the recovery state machine. The behavioural claim they support is
 * "the client does X when given Y"; they do not claim the real server returns Y. The end-to-end
 * chain against a live server is exercised separately and recorded in A088-RECOVERY.md.
 */
import {
  claimExpiryRecoveryFor,
  clearExpiryRecovery,
  loadExpiryRecovery,
  saveExpiryRecovery,
} from '../src/services/expiry-recovery';
import {
  isKnownOperationType,
  resolveRecoveryDestination,
} from '../src/services/recovery-destination';
import {
  loadPendingAgentOperation,
  savePendingAgentOperation,
  type PendingAgentOperation,
} from '../src/services/pending-operation';
import { SecureStorage } from '../src/services/secure-storage';
import { recordSessionExpiryRecovery } from '../src/utils/session-expiry';
import { ApiError } from '../src/services/api-client';

const AGENT_A = 'agent-aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const AGENT_B = 'agent-bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';

/** A genuine bearer-expired 401, as the API client would raise it. */
function expiryError(): ApiError {
  return new ApiError('Invalid or expired session', 401, 'UNAUTHORIZED');
}

/** A 401 that is NOT a session expiry — e.g. a wrong transaction PIN. */
function pinError(): ApiError {
  return new ApiError('Invalid transaction PIN', 401, 'UNAUTHORIZED');
}

function makePending(overrides: Partial<PendingAgentOperation> = {}): PendingAgentOperation {
  return {
    agentId: AGENT_A,
    operationType: 'CASH_OUT',
    idempotencyKey: 'c2w-original-key-1',
    counterpartyId: '8000000001',
    amountMinor: '250000',
    currency: 'NGN',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(async () => {
  // Durable store is a module-level map in the test environment; clear both keys used here.
  await clearExpiryRecovery(AGENT_A);
  await clearExpiryRecovery(AGENT_B);
});

describe('A088 — the expiry record', () => {
  test('1. records which operation was interrupted, and reads it back for the same Agent', async () => {
    await saveExpiryRecovery(AGENT_A, 'CASH_OUT');
    const record = await loadExpiryRecovery(AGENT_A);
    expect(record).not.toBeNull();
    expect(record!.agentId).toBe(AGENT_A);
    expect(record!.operationType).toBe('CASH_OUT');
  });

  test('2. ANOTHER Agent cannot read it, even on the same installation', async () => {
    await saveExpiryRecovery(AGENT_A, 'CASH_OUT');
    // Agent B is the one signing in on this device now.
    await expect(loadExpiryRecovery(AGENT_B)).resolves.toBeNull();
  });

  test('3. `claimExpiryRecoveryFor` refuses a different Agent and offers nothing', async () => {
    await saveExpiryRecovery(AGENT_A, 'CASH_TO_CASH_SEND');
    await expect(claimExpiryRecoveryFor(AGENT_B)).resolves.toBeNull();
  });

  test('4. `claimExpiryRecoveryFor` returns the record plus an allowlisted destination for the same Agent', async () => {
    await saveExpiryRecovery(AGENT_A, 'CASH_TO_CASH_SEND');
    const claim = await claimExpiryRecoveryFor(AGENT_A);
    expect(claim).not.toBeNull();
    expect(claim!.destination.target).toBe('CashToCashConfirm');
    expect(claim!.destination.recoverable).toBe(true);
  });

  test('5. a forged record naming a different Agent is rejected on read', async () => {
    // Someone writes a record whose key says A but whose body says B.
    await SecureStorage.setDurable(
      `agent_expiry_recovery.${AGENT_A}`,
      JSON.stringify({ agentId: AGENT_B, operationType: 'CASH_OUT', expiredAt: new Date().toISOString(), v: 1 }),
    );
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('6. a record with an extra field is rejected (no credential can be smuggled in)', async () => {
    await SecureStorage.setDurable(
      `agent_expiry_recovery.${AGENT_A}`,
      JSON.stringify({
        agentId: AGENT_A,
        operationType: 'CASH_OUT',
        expiredAt: new Date().toISOString(),
        v: 1,
        accessToken: 'should-never-be-here',
      }),
    );
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('7. an unknown operationType is rejected rather than defaulted', async () => {
    await SecureStorage.setDurable(
      `agent_expiry_recovery.${AGENT_A}`,
      JSON.stringify({ agentId: AGENT_A, operationType: 'WIRE_TRANSFER', expiredAt: new Date().toISOString(), v: 1 }),
    );
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('8. malformed JSON is treated as absent, not thrown (must never block sign-in)', async () => {
    await SecureStorage.setDurable(`agent_expiry_recovery.${AGENT_A}`, '{not json');
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('9. clearing removes it for that Agent only', async () => {
    await saveExpiryRecovery(AGENT_A, 'CASH_OUT');
    await clearExpiryRecovery(AGENT_A);
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });
});

describe('A088 — the recovery allowlist (no arbitrary navigation targets)', () => {
  test('10. every known operation type maps to a target this app owns', () => {
    expect(resolveRecoveryDestination('CASH_OUT').target).toBe('WalletToCashConfirm');
    expect(resolveRecoveryDestination('CASH_TO_CASH_SEND').target).toBe('CashToCashConfirm');
  });

  test('11. Cash-In resolves to NO target and states the missing capability', () => {
    const d = resolveRecoveryDestination('CASH_IN');
    expect(d.target).toBeNull();
    expect(d.recoverable).toBe(false);
    expect(d.blockedReason).toMatch(/no status check/i);
  });

  test('12. a route name passed as an operation type does not become a destination', () => {
    // The exact attack the allowlist exists to stop.
    expect(resolveRecoveryDestination('WalletToCashSuccess').target).toBeNull();
    expect(resolveRecoveryDestination('../../evil').target).toBeNull();
    expect(resolveRecoveryDestination('Home').target).toBeNull();
  });

  test('13. non-string and unknown values yield no destination', () => {
    for (const v of [null, undefined, 42, {}, []]) {
      expect(resolveRecoveryDestination(v).target).toBeNull();
    }
    expect(isKnownOperationType('CASH_OUT')).toBe(true);
    expect(isKnownOperationType('toString')).toBe(false);
    expect(isKnownOperationType('__proto__')).toBe(false);
  });
});

describe('A088 — recording an expiry (and only an expiry)', () => {
  test('14. a bearer-expired 401 records the operation', async () => {
    await recordSessionExpiryRecovery(expiryError(), AGENT_A, 'CASH_OUT');
    const record = await loadExpiryRecovery(AGENT_A);
    expect(record?.operationType).toBe('CASH_OUT');
  });

  test('15. a wrong-PIN 401 does NOT record an expiry (the session is still alive)', async () => {
    await recordSessionExpiryRecovery(pinError(), AGENT_A, 'CASH_OUT');
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('16. a non-401 error does not record anything', async () => {
    await recordSessionExpiryRecovery(new ApiError('Insufficient float', 409, 'CONFLICT'), AGENT_A, 'CASH_IN');
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });

  test('17. no Agent identity means nothing is recorded (never a shared record)', async () => {
    await recordSessionExpiryRecovery(expiryError(), null, 'CASH_OUT');
    await recordSessionExpiryRecovery(expiryError(), undefined, 'CASH_OUT');
    await expect(loadExpiryRecovery(AGENT_A)).resolves.toBeNull();
  });
});

describe('A088 — the original idempotency key survives the expiry', () => {
  test('18. the key written before submission is unchanged when read back after expiry', async () => {
    const pending = makePending({ operationType: 'CASH_OUT', idempotencyKey: 'c2w-original-key-1' });
    await savePendingAgentOperation(pending);
    await saveExpiryRecovery(AGENT_A, 'CASH_OUT');

    // Simulate the Agent signing back in on the same device.
    const claim = await claimExpiryRecoveryFor(AGENT_A);
    expect(claim).not.toBeNull();

    const reloaded = await loadPendingAgentOperation(AGENT_A, claim!.record.operationType);
    expect(reloaded).not.toBeNull();
    // The identity of the attempt is preserved — a recovery reads by THIS key.
    expect(reloaded!.idempotencyKey).toBe('c2w-original-key-1');
    expect(reloaded!.amountMinor).toBe('250000');
    expect(reloaded!.counterpartyId).toBe('8000000001');
  });

  test('19. recording an expiry never clears the pending operation', async () => {
    const pending = makePending({ operationType: 'CASH_TO_CASH_SEND', idempotencyKey: 'c2c-original-key-9' });
    await savePendingAgentOperation(pending);
    await recordSessionExpiryRecovery(expiryError(), AGENT_A, 'CASH_TO_CASH_SEND');
    const still = await loadPendingAgentOperation(AGENT_A, 'CASH_TO_CASH_SEND');
    expect(still?.idempotencyKey).toBe('c2c-original-key-9');
  });

  test('20. Agent B cannot load Agent A’s pending operation, so cannot resume or clear it', async () => {
    await savePendingAgentOperation(makePending({ agentId: AGENT_A, idempotencyKey: 'a-only' }));
    // B's key namespace is separate, so B sees nothing.
    await expect(loadPendingAgentOperation(AGENT_B, 'CASH_OUT')).resolves.toBeNull();
    // And A's is still intact.
    const aStill = await loadPendingAgentOperation(AGENT_A, 'CASH_OUT');
    expect(aStill?.idempotencyKey).toBe('a-only');
  });
});
