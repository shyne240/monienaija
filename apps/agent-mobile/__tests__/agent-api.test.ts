import { ApiClient, ApiError, NetworkError } from '../src/services/api-client';
import {
  agentCashIn,
  agentCashToCash,
  agentCashToCashClaim,
  agentCashToCashClaimByNumber,
  getAgentCashToCashClaim,
  recoverAgentCashToCashClaimByNumber,
  createAgentSupportTicket,
  createAgentSupportTicketMessage,
  describeApiError,
  describeCashOutError,
  isAmbiguousOperationOutcome,
  describeCashToCashError,
  describeCashToCashClaimError,
  describeSupportError,
  describeTransactionPinError,
  getAgentOutlets,
  getAgentReceivingNumber,
  getAgentSupportTicket,
  getAgentSupportTicketMessages,
  getAgentSupportTickets,
  getAgentTerminals,
  getAgentTransactionPinStatus,
  setAgentTransactionPin,
  verifyAgentTransactionPin,
  requestAgentMfaChallenge,
  resolveAgentRecipient,
  resolveCustomerRecipient,
  setPendingTransferCode,
  consumePendingTransferCode,
  clearPendingTransferCode,
} from '../src/services/agent-api';

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    ApiClient: {
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
    },
  };
});

const { ApiClient: mockClient } = jest.requireMock('../src/services/api-client') as {
  ApiClient: { get: jest.Mock; post: jest.Mock };
};

describe('Agent operating-context API bindings', () => {
  beforeEach(() => jest.clearAllMocks());

  test('receiving-number: NONE response normalizes to null (no invented assignment)', async () => {
    mockClient.get.mockResolvedValue({ agentId: 'a', receivingNumber: null, status: 'NONE' });
    expect(await getAgentReceivingNumber()).toBeNull();
    expect(mockClient.get).toHaveBeenCalledWith('api/v1/agents/me/receiving-number');
  });

  test('receiving-number: assigned view returned verbatim', async () => {
    const view = { id: 'r', agentId: 'a', receivingNumber: '2348000001', status: 'ACTIVE' };
    mockClient.get.mockResolvedValue(view);
    expect(await getAgentReceivingNumber()).toEqual(view);
  });

  test('outlets/terminals: arrays pass through unchanged (no invented fields)', async () => {
    mockClient.get.mockResolvedValueOnce([{ id: 'o1' }]).mockResolvedValueOnce([{ id: 't1' }]);
    expect(await getAgentOutlets()).toEqual([{ id: 'o1' }]);
    expect(await getAgentTerminals()).toEqual([{ id: 't1' }]);
    expect(mockClient.get).toHaveBeenNthCalledWith(1, 'api/v1/agents/me/outlets');
    expect(mockClient.get).toHaveBeenNthCalledWith(2, 'api/v1/agents/me/terminals');
  });

  describe('POST /agents/me/mfa-challenges binding', () => {
    test('sends customerId+purpose and returns the typed server response', async () => {
      const issued = {
        challengeId: 'c-1',
        customerId: 'cust-1',
        purpose: 'WALLET_TO_CASH',
        deliveryChannel: 'SMS',
        destinationMasked: '******7801',
        delivered: true,
        issuedAt: '2026-01-01T00:00:00.000Z',
        expiresAt: '2026-01-01T00:01:30.000Z',
        ttlSeconds: 90,
      };
      mockClient.post.mockResolvedValue(issued);

      const result = await requestAgentMfaChallenge('cust-1', 'WALLET_TO_CASH');

      expect(mockClient.post).toHaveBeenCalledWith('api/v1/agents/me/mfa-challenges', {
        customerId: 'cust-1',
        purpose: 'WALLET_TO_CASH',
      });
      expect(result.challengeId).toBe('c-1');
      expect(result.destinationMasked).toBe('******7801');
    });

    test('cash-out issuance forwards the transaction context', async () => {
      mockClient.post.mockResolvedValue({});
      await requestAgentMfaChallenge('cust-1', 'WALLET_TO_CASH', undefined, {
        amountMinor: '2500',
        currency: 'NGN',
        operationKey: 'operation-1',
      });
      expect(mockClient.post).toHaveBeenCalledWith('api/v1/agents/me/mfa-challenges', {
        customerId: 'cust-1',
        purpose: 'WALLET_TO_CASH',
        amountMinor: '2500',
        currency: 'NGN',
        operationKey: 'operation-1',
      });
    });

    test('ttlSeconds is omitted unless the caller explicitly supplies it', async () => {
      mockClient.post.mockResolvedValue({});
      await requestAgentMfaChallenge('cust-2', 'CASH_TO_CASH_CLAIM');
      const body = mockClient.post.mock.calls[0]?.[1] as Record<string, unknown>;
      expect('ttlSeconds' in body).toBe(false);

      await requestAgentMfaChallenge('cust-2', 'CASH_TO_CASH_CLAIM', 45);
      const body2 = mockClient.post.mock.calls[1]?.[1] as Record<string, unknown>;
      expect(body2.ttlSeconds).toBe(45);
    });
  });

  describe('Agent-scoped recipient resolution (Cash→Wallet, Wallet→Cash, Cash→Cash claim)', () => {
    /** Wire shape returned by GET /agents/me/transfer-recipient. */
    const resolutionBody = {
      ownerType: 'CUSTOMER',
      ownerId: 'internal-customer-id',
      receivingNumber: '8000000001',
      display: 'Ada N.',
      status: 'ACTIVE',
      walletId: 'wallet-uuid',
      currency: 'NGN',
    };

    test('cash→wallet resolves through the agent-scoped endpoint, not the forbidden generic one', async () => {
      mockClient.get.mockResolvedValue(resolutionBody);

      const view = await resolveAgentRecipient(' 8000000001 ');

      // The generic `api/v1/recipients/resolve` is NOT callable by an Agent principal: the route
      // declares agentAccess 'ANY' and checkAgentScope denies 'ANY', so every lookup 403'd and all
      // three journeys died on their first step. Pin the endpoint that actually resolves.
      expect(mockClient.get).toHaveBeenCalledWith(
        'api/v1/agents/me/transfer-recipient?identifier=8000000001&currency=NGN',
      );
      expect(mockClient.get).not.toHaveBeenCalledWith(
        expect.stringContaining('recipients/resolve'),
      );
      expect(view).toEqual({
        ownerType: 'CUSTOMER',
        receivingNumber: '8000000001',
        display: 'Ada N.',
        status: 'ACTIVE',
      });
      expect('ownerId' in view).toBe(false); // internal ids never leak into the app
    });

    test('cash-out and claim carry ownerId through as customerId', async () => {
      mockClient.get.mockResolvedValue(resolutionBody);

      const view = await resolveCustomerRecipient('8000000001');

      // The amount/confirm screens send `customer.customerId` to the backend; resolution returns
      // it as `ownerId`, so this mapping is what makes cash-out and claim payable at all.
      expect(view.customerId).toBe('internal-customer-id');
      expect(view.ownerType).toBe('CUSTOMER');
      expect(view.status).toBe('ACTIVE');
    });

    test('currency is always requested explicitly — the endpoint rejects a missing one', async () => {
      mockClient.get.mockResolvedValue(resolutionBody);

      await resolveCustomerRecipient('8000000001');

      // resolveForWalletTransfer throws BadRequest when currency is absent, so it must never be
      // omitted from the query string.
      expect(mockClient.get).toHaveBeenCalledWith(
        'api/v1/agents/me/transfer-recipient?identifier=8000000001&currency=NGN',
      );
    });
  });

  describe('POST /agents/cash-in binding', () => {
    test('sends the exact contract body with body+header idempotency and PIN-session preservation', async () => {
      const result = {
        status: 'COMPLETED',
        journalId: 'j-1',
        agentId: 'a-1',
        recipientCustomerId: 'c-1',
        recipientReceivingNumber: '8000000001',
        amountMinor: '250000',
        currency: 'NGN',
        idempotencyKey: 'c2w-x',
        requestHash: 'h',
        replayed: false,
        reference: 'CASH_IN-c2w-x',
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      mockClient.post.mockResolvedValue(result);

      const out = await agentCashIn({
        recipientIdentifier: '8000000001',
        amountMinor: '250000',
        currency: 'NGN',
        idempotencyKey: 'c2w-x',
        pin: '1234',
      });

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/cash-in',
        {
          recipientIdentifier: '8000000001',
          amountMinor: '250000',
          currency: 'NGN',
          idempotencyKey: 'c2w-x',
          pin: '1234',
        },
        { idempotencyKey: 'c2w-x', preserveSessionOn401: true },
      );
      expect(out.status).toBe('COMPLETED');
      expect(out.reference).toBe('CASH_IN-c2w-x');
    });
  });

  describe('POST /agents/cash-to-cash binding (Cash→Cash Initiation)', () => {
    test('sends exact contract body with agentPin and preserveSessionOn401', async () => {
      const result = {
        status: 'COMPLETED',
        transferId: 'c2c-transfer-uuid',
        journalId: 'journal-uuid',
        agentId: 'agent-uuid',
        senderPhone: '8031234567',
        transferNumber: '000042',
        beneficiaryPhone: '8012345678',
        principalMinor: '500000',
        feeMinor: '0',
        vatMinor: '0',
        totalMinor: '500000',
        currency: 'NGN',
        amountMinor: '500000',
        idempotencyKey: 'c2c-key-1',
        requestHash: 'hash-1',
        replayed: false,
        reference: 'CASH_TO_CASH-c2c-key-1',
        createdAt: '2026-06-01T12:00:00.000Z',
        transferCode: '98765432',
      };
      mockClient.post.mockResolvedValue(result);

      const out = await agentCashToCash({
        senderPhone: '8031234567',
        beneficiaryPhone: '8012345678',
        amountMinor: '500000',
        currency: 'NGN',
        idempotencyKey: 'c2c-key-1',
        agentPin: '4321',
      });

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/cash-to-cash',
        {
          senderPhone: '8031234567',
          beneficiaryPhone: '8012345678',
          amountMinor: '500000',
          currency: 'NGN',
          idempotencyKey: 'c2c-key-1',
          agentPin: '4321',
        },
        { idempotencyKey: 'c2c-key-1', preserveSessionOn401: true },
      );
      expect(out.status).toBe('COMPLETED');
      expect(out.transferNumber).toBe('000042');
      expect(out.senderPhone).toBe('8031234567');
      expect(out.transferCode).toBe('98765432');
    });
  });

  describe('Display-Once transferCode ephemeral handover', () => {
    test('single-use consumption and clearance', () => {
      setPendingTransferCode('CODE-999');
      expect(consumePendingTransferCode()).toBe('CODE-999');
      // Second read returns null (consumed):
      expect(consumePendingTransferCode()).toBeNull();

      // Clear function works:
      setPendingTransferCode('CODE-888');
      clearPendingTransferCode();
      expect(consumePendingTransferCode()).toBeNull();
    });
  });

  describe('describeApiError & describeCashToCashError mapping', () => {
    test('401 → session expired message in general describeApiError', () => {
      expect(describeApiError(new ApiError('Unauthorized', 401))).toBe(
        'Your session has expired. Please log in again.',
      );
    });
    test('401 with PIN error → PIN-specific error in describeCashToCashError', () => {
      expect(describeCashToCashError(new ApiError('Transaction PIN invalid', 401))).toBe(
        'Incorrect transaction PIN. Try again.',
      );
      expect(describeCashToCashError(new ApiError('Transaction PIN is locked', 401))).toBe(
        'Your transaction PIN is locked. Contact support.',
      );
    });
    test('403 → account-availability message', () => {
      expect(describeCashToCashError(new ApiError('Forbidden', 403))).toBe(
        'You are not permitted to perform Cash→Cash for this account.',
      );
    });
    test('503 → authorization refused, never a cause the client cannot know', () => {
      // Backend: CashToCashFundingAuthority → 503, body masked as
      // {"code":"SERVICE_UNAVAILABLE","message":"Internal server error"}. Several distinct causes
      // collapse into that one response, so the copy must report the refusal, not the reason.
      const message = describeCashToCashError(new ApiError('Service Unavailable', 503));
      expect(message).toContain('could not be authorized');
      expect(message).toContain('no transfer was created');
      // CRITICAL: the client cannot know the institution lacks a policy — the body is masked.
      expect(message).not.toMatch(/no approved funding policy/i);
      // Must NOT invite a blind retry of an operation that cannot succeed.
      expect(message).not.toMatch(/please retry|try again/i);
      // Must NOT imply the customer's cash is already held.
      expect(message).not.toMatch(/collect/i);
    });
    test('500 → generic temporary-unavailable message (raw body hidden)', () => {
      expect(describeApiError(new ApiError('SQL stack trace secrets', 500))).toBe(
        'The service is temporarily unavailable. Please retry.',
      );
    });
    test('503 LIMIT_PROFILE_MISSING → operator-action copy, not a generic retry', () => {
      expect(
        describeApiError(
          new ApiError(
            'No limit profile is assigned for CASH_TO_WALLET (OUTGOING)',
            503,
            'LIMIT_PROFILE_MISSING',
          ),
        ),
      ).toBe(
        "This agent's transaction limits are not set up yet, so this transaction was not carried out. Ask your institution to configure your limits, then try again.",
      );
    });
    test('network failure → uncertain-outcome message', () => {
      // 'fetch failed' is the canonical lost-response shape. It used to be mapped to
      // "No network connection. Check your connection and retry." — which asserts that nothing was
      // sent. That cannot be known from a bare fetch rejection, so it now reports uncertainty.
      expect(describeApiError(new NetworkError('fetch failed'))).toBe(
        'The connection dropped before we got a confirmation, so it is not yet known whether this went through. Do not start another one. Check your transactions, and contact support if it does not appear.',
      );
    });
    test('a provably-unsent failure → connection message', () => {
      // The one case where the old copy is literally true.
      expect(describeApiError(new NetworkError('fetch failed', 'not-sent'))).toBe(
        'No network connection. Check your connection and retry.',
      );
    });
    test('4xx preserving backend message (safe, agent-facing)', () => {
      expect(describeApiError(new ApiError('No receiving number', 404))).toBe(
        'No receiving number',
      );
    });
  });

  describe('POST /agents/cash-to-cash/claim binding (Cash→Cash Claim Assist)', () => {
    test('sends exact contract body with credentials and preserveSessionOn401', async () => {
      const claimRes = {
        status: 'COMPLETED',
        transferId: 'c2c-transfer-uuid',
        journalId: 'journal-uuid',
        beneficiaryPhone: '8012345678',
        principalMinor: '450000',
        currency: 'NGN',
        amountMinor: '450000',
        claimantCustomerId: 'cust-claimant-uuid',
        idempotencyKey: 'c2c-claim-key-1',
        requestHash: 'hash-claim-1',
        replayed: false,
        reference: 'CASH_TO_CASH_CLAIM-c2c-claim-key-1',
        claimedAt: '2026-10-02T12:00:00.000Z',
      };
      mockClient.post.mockResolvedValue(claimRes);

      const out = await agentCashToCashClaim({
        transferId: 'c2c-transfer-uuid',
        beneficiaryPhone: '8012345678',
        transferCode: '87654321',
        customerId: 'cust-claimant-uuid',
        mfaChallengeId: 'mfa-challenge-uuid',
        otp: '123456',
        idempotencyKey: 'c2c-claim-key-1',
      });

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/cash-to-cash/claim',
        {
          transferId: 'c2c-transfer-uuid',
          beneficiaryPhone: '8012345678',
          transferCode: '87654321',
          customerId: 'cust-claimant-uuid',
          mfaChallengeId: 'mfa-challenge-uuid',
          otp: '123456',
          idempotencyKey: 'c2c-claim-key-1',
        },
        { idempotencyKey: 'c2c-claim-key-1', preserveSessionOn401: true },
      );
      expect(out.status).toBe('COMPLETED');
      expect(out.principalMinor).toBe('450000');
    });

    test('recovers a prior claim using the transfer-scoped endpoint', async () => {
      const recovered = { status: 'REPLAYED', transferId: 'c2c-transfer-uuid', replayed: true };
      mockClient.get.mockResolvedValue(recovered);

      await expect(getAgentCashToCashClaim('c2c-transfer-uuid')).resolves.toEqual(recovered);
      expect(mockClient.get).toHaveBeenCalledWith(
        'api/v1/agents/cash-to-cash/claims/c2c-transfer-uuid',
      );
    });

    test('A086: the server precondition code alone selects identity copy, without prose matching', () => {
      // The point is that the CODE is authoritative. Each case below uses deliberately unhelpful
      // message text, so a prose-matching implementation would fall through to the generic refusal.
      const vague = 'Forbidden';
      expect(
        describeCashToCashClaimError(
          new ApiError(vague, 403, 'CUSTOMER_IDENTITY_NOT_APPROVED'),
        ),
      ).toBe(
        'Beneficiary identity is not verified. Customer KYC approval is required for wallet redemption.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError(vague, 403, 'CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT'),
        ),
      ).toBe(
        'Cash payout requires a current approved Customer KYC assessment. Request a KYC review if needed; physical cash handover is separate.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError(vague, 403, 'CUSTOMER_KYC_ASSESSMENT_NOT_VALID'),
        ),
      ).toBe(
        'Beneficiary wallet KYC assessment is not approved or has expired. A current approved KYC assessment is required for wallet redemption.',
      );
      // And an unknown code with unhelpful prose still falls back rather than guessing.
      expect(describeCashToCashClaimError(new ApiError(vague, 403, 'SOMETHING_ELSE'))).toBe(
        'You are not permitted to claim this transfer.',
      );
    });

    test('describeCashToCashClaimError maps all server responses correctly', () => {
      expect(describeCashToCashClaimError(new ApiError('Transfer code invalid', 401))).toBe(
        'Transfer code is invalid. Check the code and try again.',
      );
      expect(describeCashToCashClaimError(new ApiError('Transfer code locked', 403))).toBe(
        'Transfer code is locked due to too many failed attempts.',
      );
      expect(
        describeCashToCashClaimError(new ApiError('Claimant identity not verified', 403)),
      ).toBe(
        'Beneficiary identity is not verified. Customer KYC approval is required for wallet redemption.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError('Cash payout requires a current approved Customer KYC assessment', 403),
        ),
      ).toBe(
        'Cash payout requires a current approved Customer KYC assessment. Request a KYC review if needed; physical cash handover is separate.',
      );
      expect(describeCashToCashClaimError(new ApiError('Transfer has expired', 409))).toBe(
        'This Cash→Cash transfer has expired and cannot be claimed.',
      );
      expect(describeCashToCashClaimError(new ApiError('Transfer already claimed', 409))).toBe(
        'This Cash→Cash transfer has already been redeemed, so it cannot be paid again. Do not hand over any cash for it. Open the transaction receipt to see the authorized redemption.',
      );
      expect(describeCashToCashClaimError(new ApiError('OTP invalid: MISMATCH', 400))).toBe(
        'Customer verification code (OTP) is invalid. Check the code and try again.',
      );
      expect(describeCashToCashClaimError(new ApiError('OTP expired', 400))).toBe(
        'Customer verification code has expired. Request a new code.',
      );
      expect(
        describeCashToCashClaimError(new ApiError('Beneficiary phone does not match', 400)),
      ).toBe('Beneficiary phone number does not match this transfer.');
      expect(describeCashToCashClaimError(new ApiError('Transfer not found', 404))).toBe(
        'Cash→Cash transfer not found. Check the transfer ID and beneficiary phone.',
      );
      expect(describeCashToCashClaimError(new ApiError('Generic 400 error', 400))).toBe(
        'Generic 400 error',
      );
      expect(
        describeCashToCashError(
          new ApiError(
            'Unable to allocate transfer number; retry unchanged request',
            409,
            'C2C_LOCATOR_UNAVAILABLE',
          ),
        ),
      ).toBe(
        'Unable to allocate a 6-digit transfer number right now. Retry this unchanged transfer.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError('Claim not available', 404, 'C2C_CLAIM_NOT_AVAILABLE'),
        ),
      ).toBe(
        'Claim could not be completed. Verify the sender phone, 6-digit transfer number, secret transfer code, beneficiary OTP, customer eligibility, and Agent PIN (if cash payout), then request a new OTP if needed.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError('Too many locator requests; retry later', 429, 'C2C_LOCATOR_RATE_LIMITED'),
        ),
      ).toBe(
        'Too many claim or recovery attempts right now. Wait at least 60 seconds before trying again, and avoid resending OTPs repeatedly.',
      );
      expect(
        describeCashToCashClaimError(
          new ApiError(
            'Claim outcome unavailable; recover before retrying',
            503,
            'C2C_RETRY_REQUIRED',
          ),
        ),
      ).toBe(
        'Claim outcome could not be confirmed yet. Check claim status to recover before retrying with the same attempt.',
      );
    });

    test('agentCashToCashClaimByNumber serializes 6-digit string with leading zeros and strips any stray transferId', async () => {
      const claimRes = {
        status: 'COMPLETED',
        transferId: 'c2c-transfer-uuid',
        journalId: 'journal-uuid',
        beneficiaryPhone: '8012345678',
        principalMinor: '450000',
        currency: 'NGN',
        amountMinor: '450000',
        claimantCustomerId: 'cust-claimant-uuid',
        redemptionMethod: 'AGENT_CASH',
        idempotencyKey: 'c2c-claim-num-key-1',
        requestHash: 'hash-claim-1',
        replayed: false,
        reference: 'CASH_TO_CASH_CLAIM-c2c-claim-num-key-1',
        claimedAt: '2026-10-27T12:00:00.000Z',
      };
      mockClient.post.mockResolvedValueOnce(claimRes);

      await agentCashToCashClaimByNumber({
        senderPhone: ' 8031234567 ',
        transferNumber: ' 000042 ',
        beneficiaryPhone: '8012345678',
        transferCode: '87654321',
        customerId: 'cust-claimant-uuid',
        mfaChallengeId: 'mfa-challenge-uuid',
        otp: '123456',
        idempotencyKey: 'c2c-claim-num-key-1',
        redemptionMethod: 'AGENT_CASH',
        agentPin: '1234',
        ...({ transferId: 'must-never-be-sent' } as any),
      });

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/cash-to-cash/claim-by-number',
        {
          senderPhone: '8031234567',
          transferNumber: '000042',
          beneficiaryPhone: '8012345678',
          transferCode: '87654321',
          customerId: 'cust-claimant-uuid',
          mfaChallengeId: 'mfa-challenge-uuid',
          otp: '123456',
          idempotencyKey: 'c2c-claim-num-key-1',
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
        },
        { idempotencyKey: 'c2c-claim-num-key-1', preserveSessionOn401: true },
      );
      expect(mockClient.post.mock.calls[0][1]).not.toHaveProperty('transferId');

      await expect(
        agentCashToCashClaimByNumber({
          senderPhone: '8031234567',
          transferNumber: '42',
          beneficiaryPhone: '8012345678',
          transferCode: '87654321',
          customerId: 'cust-claimant-uuid',
          mfaChallengeId: 'mfa-challenge-uuid',
          otp: '123456',
          idempotencyKey: 'c2c-claim-num-key-2',
        }),
      ).rejects.toThrow(/exact 6-digit string/);
    });

    test('recoverAgentCashToCashClaimByNumber posts senderPhone, leading-zero transferNumber, and original idempotencyKey', async () => {
      const recovered = { status: 'REPLAYED', transferId: 'c2c-transfer-uuid', replayed: true };
      mockClient.post.mockResolvedValueOnce(recovered);

      await expect(
        recoverAgentCashToCashClaimByNumber({
          senderPhone: '08031234567',
          transferNumber: '000042',
          idempotencyKey: 'c2c-claim-num-key-1',
        }),
      ).resolves.toEqual(recovered);

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/cash-to-cash/claims/recover-by-number',
        {
          senderPhone: '08031234567',
          transferNumber: '000042',
          idempotencyKey: 'c2c-claim-num-key-1',
        },
      );
    });
  });

  describe('Agent Transaction PIN Management API bindings (V1-AGENT-MOBILE-10)', () => {
    test('getAgentTransactionPinStatus: calls GET /agents/me/transaction-pin', async () => {
      const statusFixture = {
        status: 'ACTIVE',
        exists: true,
        accountLocked: false,
        pinVersion: 1,
        lastChangedAt: '2026-09-01T00:00:00.000Z',
      };
      mockClient.get.mockResolvedValue(statusFixture);

      const out = await getAgentTransactionPinStatus();

      expect(mockClient.get).toHaveBeenCalledWith('api/v1/agents/me/transaction-pin');
      expect(out.status).toBe('ACTIVE');
      expect(out.exists).toBe(true);
    });

    test('setAgentTransactionPin: calls POST /agents/me/transaction-pin with preserveSessionOn401', async () => {
      const setResult = {
        agentId: 'a-1',
        pinVersion: 1,
        updatedAt: '2026-09-01T00:00:00.000Z',
      };
      mockClient.post.mockResolvedValue(setResult);

      const out = await setAgentTransactionPin('1234', '1234');

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/me/transaction-pin',
        { pin: '1234', pinConfirmation: '1234' },
        { preserveSessionOn401: true },
      );
      expect(out.pinVersion).toBe(1);
    });

    test('verifyAgentTransactionPin: calls POST /agents/me/transaction-pin/verify with preserveSessionOn401', async () => {
      const verifyResult = { verified: true };
      mockClient.post.mockResolvedValue(verifyResult);

      const out = await verifyAgentTransactionPin('1234');

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/me/transaction-pin/verify',
        { pin: '1234' },
        { preserveSessionOn401: true },
      );
      expect(out.verified).toBe(true);
    });

    test('describeTransactionPinError: maps errors to safe user-friendly messages', () => {
      expect(describeTransactionPinError(new ApiError('Invalid PIN format', 401))).toBe(
        'Invalid PIN format. PIN must be 4 to 12 numeric digits.',
      );
      expect(describeTransactionPinError(new ApiError('Unauthorized', 401))).toBe(
        'Incorrect transaction PIN. Check the PIN and try again.',
      );
      expect(describeTransactionPinError(new ApiError('PIN is locked', 403))).toBe(
        'Transaction PIN is locked due to too many failed attempts.',
      );
      expect(describeTransactionPinError(new ApiError('Forbidden', 403))).toBe(
        'You are not permitted to manage transaction PIN on this account.',
      );
      expect(describeTransactionPinError(new ApiError('Custom 400 error', 400))).toBe(
        'Custom 400 error',
      );
      expect(describeTransactionPinError(new ApiError('Internal Error', 500))).toBe(
        'The service is temporarily unavailable. Please retry.',
      );
      expect(describeTransactionPinError(new NetworkError('failed'))).toBe(
        'No network connection. Check your connection and retry.',
      );
      expect(describeTransactionPinError(new Error('Local error message'))).toBe(
        'Local error message',
      );
    });
  });

  describe('Agent Support Ticket API bindings (V1-AGENT-MOBILE-11)', () => {
    test('getAgentSupportTickets: calls GET /agents/me/support/tickets with pagination', async () => {
      const listRes = {
        items: [{ id: 'sup-1', reference: 'SUP-1', subject: 'Help', status: 'OPEN' }],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNextPage: false },
      };
      mockClient.get.mockResolvedValue(listRes);

      const out = await getAgentSupportTickets(1, 20);

      expect(mockClient.get).toHaveBeenCalledWith(
        'api/v1/agents/me/support/tickets?page=1&limit=20',
      );
      expect(out.items).toHaveLength(1);
    });

    test('getAgentSupportTicket: calls GET /agents/me/support/tickets/:id', async () => {
      const ticketRes = { id: 'sup-1', reference: 'SUP-1', subject: 'Help', status: 'OPEN' };
      mockClient.get.mockResolvedValue(ticketRes);

      const out = await getAgentSupportTicket('sup-1');

      expect(mockClient.get).toHaveBeenCalledWith('api/v1/agents/me/support/tickets/sup-1');
      expect(out.id).toBe('sup-1');
    });

    test('createAgentSupportTicket: calls POST /agents/me/support/tickets with idempotency header', async () => {
      const createdRes = { id: 'sup-new', reference: 'SUP-new', subject: 'Help', status: 'OPEN' };
      mockClient.post.mockResolvedValue(createdRes);

      const out = await createAgentSupportTicket({
        subject: 'Help Needed',
        category: 'TERMINAL',
        description: 'POS malfunctioning',
        priority: 'HIGH',
        idempotencyKey: 'idemp-sup-1',
      });

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/me/support/tickets',
        {
          subject: 'Help Needed',
          category: 'TERMINAL',
          description: 'POS malfunctioning',
          priority: 'HIGH',
        },
        { idempotencyKey: 'idemp-sup-1' },
      );
      expect(out.id).toBe('sup-new');
    });

    test('getAgentSupportTicketMessages: calls GET /agents/me/support/tickets/:id/messages', async () => {
      const messagesRes = [{ id: 'm-1', ticketId: 'sup-1', body: 'Msg' }];
      mockClient.get.mockResolvedValue(messagesRes);

      const out = await getAgentSupportTicketMessages('sup-1');

      expect(mockClient.get).toHaveBeenCalledWith(
        'api/v1/agents/me/support/tickets/sup-1/messages',
      );
      expect(out).toHaveLength(1);
    });

    test('createAgentSupportTicketMessage: calls POST /agents/me/support/tickets/:id/messages', async () => {
      const msgRes = { id: 'm-new', ticketId: 'sup-1', body: 'Reply' };
      mockClient.post.mockResolvedValue(msgRes);

      const out = await createAgentSupportTicketMessage('sup-1', 'Reply body');

      expect(mockClient.post).toHaveBeenCalledWith(
        'api/v1/agents/me/support/tickets/sup-1/messages',
        { body: 'Reply body' },
      );
      expect(out.id).toBe('m-new');
    });

    test('describeSupportError: maps errors to safe user-friendly messages', () => {
      expect(describeSupportError(new ApiError('Unauthorized', 401))).toBe(
        'Your session has expired. Please log in again.',
      );
      expect(describeSupportError(new ApiError('Forbidden', 403))).toBe(
        'You are not permitted to perform this support action.',
      );
      expect(describeSupportError(new ApiError('Not Found', 404))).toBe(
        'The requested support ticket was not found.',
      );
      expect(describeSupportError(new ApiError('Conflict', 409))).toBe(
        'This support request cannot be processed in its current state.',
      );
      expect(describeSupportError(new ApiError('subject must be 3 to 200 characters', 400))).toBe(
        'subject must be 3 to 200 characters',
      );
      expect(describeSupportError(new ApiError('Internal Error', 500))).toBe(
        'The service is temporarily unavailable. Please retry.',
      );
      expect(describeSupportError(new NetworkError('failed'))).toBe(
        'No network connection. Check your connection and retry.',
      );
      expect(describeSupportError(new Error('Local error message'))).toBe('Local error message');
    });
  });
});

/**
 * A timeout is an UNCERTAIN outcome, not a failure.
 *
 * The request client now gives up after a ceiling instead of hanging (see api-client.test.ts). That
 * ceiling means we stop listening — not that the server declined. For a financial write the
 * difference is the whole point: telling an Agent "no network connection, retry" about a cash-out
 * that may already have posted invites a second payment for one operation.
 *
 * `describeCashToCashError`, `describeCashOutError` and `describeCashToCashClaimError` all fall
 * through to `describeApiError` for network errors, so testing it here covers every financial flow.
 */
describe('network-error copy distinguishes a timeout from a refusal', () => {
  const FRESH = 'The request did not reach MonieNaija';

  test('a timed-out financial request says the outcome is unknown', () => {
    const message = describeApiError(new NetworkError('request timed out', 'timeout'));
    expect(message).toMatch(/not yet known whether this went through/i);
    // The two things it must never do: imply nothing happened, or invite a second attempt.
    expect(message).not.toMatch(/nothing was carried out/i);
    expect(message).toMatch(/Do not start another one/i);
  });

  test('a generic fetch failure is NOT treated as a safe retry', () => {
    // This test previously asserted the opposite, and that assertion was the defect: it assumed a
    // bare `fetch` rejection meant nothing was sent. It does not. The same rejection is produced by
    // a connection that died after the server committed, so an unconditional "retry" could post a
    // second payment. Only `not-sent` — proven below — may invite a retry.
    const message = describeApiError(new NetworkError('Network request failed'));
    expect(message).toMatch(/not yet known whether this went through/i);
    expect(message).not.toMatch(/Check your connection and retry/i);
  });

  /*
   * A TIMEOUT IS NOT THE ONLY AMBIGUOUS OUTCOME.
   *
   * The earlier fix only marked OUR timeout as unknown and left every other transport failure
   * reading "no network connection, retry". That is wrong, and it is the dangerous direction:
   * a connection dropped AFTER the server committed produces exactly the same fetch rejection as
   * one that never connected. The regression below is the one that matters most — it is the
   * commit-then-lost-reply case, which previously told the Agent to retry a payment that had
   * already gone through.
   */
  test('a lost response after submission is uncertain, not a safe retry', () => {
    // Exactly what the client raises when the socket dies after the request was written.
    const lost = new NetworkError('Network request failed', 'lost-response');
    expect(lost.outcomeUnknown).toBe(true);
    const message = describeApiError(lost);
    expect(message).toMatch(/not yet known whether this went through/i);
    expect(message).toMatch(/Do not start another one/i);
    // The specific regression: this must NOT tell the Agent to simply retry.
    expect(message).not.toMatch(/Check your connection and retry/i);
  });

  test('a generic transport failure is treated as uncertain too', () => {
    // No finer classification is available client-side, so the safe default is "we do not know".
    const generic = new NetworkError('Network request failed');
    expect(generic.reason).toBe('transport');
    expect(generic.outcomeUnknown).toBe(true);
    expect(describeApiError(generic)).toMatch(/not yet known whether this went through/i);
    expect(describeApiError(generic)).not.toMatch(/Check your connection and retry/i);
  });

  test('every financial flow inherits the uncertain copy, not just Cash->Cash', () => {
    const lost = new NetworkError('Network request failed', 'lost-response');
    for (const describe of [
      describeCashToCashError,
      describeCashOutError,
      describeCashToCashClaimError,
    ]) {
      expect(describe(lost)).toMatch(/not yet known whether this went through/i);
      expect(describe(lost)).not.toMatch(/Check your connection and retry/i);
    }
  });

  test('only a provably-unsent request may invite an immediate retry', () => {
    // `not-sent` means fetch was never reached (the body could not be serialised), so nothing can
    // have happened. This is the single case where the old copy is still true.
    const unsent = new NetworkError('Converting circular structure to JSON', 'not-sent');
    expect(unsent.outcomeUnknown).toBe(false);
    const message = describeApiError(unsent);
    expect(message).toMatch(/No network connection/i);
    expect(message).toMatch(/retry/i);
    expect(message).not.toMatch(/not yet known/i);
  });

  test('an uncertain network outcome keeps the idempotency key for reconciliation', () => {
    // The other half of the guarantee: copy is useless if the original key is discarded. Every
    // network failure must stay ambiguous so the pending record survives and a retry replays the
    // same key. A definitive rejection is the only thing that may retire it.
    for (const reason of ['timeout', 'lost-response', 'transport'] as const) {
      expect(isAmbiguousOperationOutcome(new NetworkError('x', reason))).toBe(true);
    }
    expect(isAmbiguousOperationOutcome(new NetworkError('x', 'not-sent'))).toBe(true); // still NetworkError
    // A 4xx is a definitive rejection: nothing committed, so a clean new operation is safe.
    expect(isAmbiguousOperationOutcome(new ApiError('bad pin', 401, 'INVALID_PIN'))).toBe(false);
    // A 5xx may have committed before failing.
    expect(isAmbiguousOperationOutcome(new ApiError('boom', 502, 'BAD_GATEWAY'))).toBe(true);
  });

  /*
   * Design frame A090 — "Already redeemed / This transfer cannot be paid again / No new cash
   * handover". The state existed and was reachable, but the copy only said "has already been
   * claimed", which leaves an Agent free to read it as "so try again" or to hand cash over anyway.
   * The design closes both, so the copy must too.
   */
  test('an already-redeemed claim forbids a second handover (A090)', () => {
    const already = new ApiError('Transfer already claimed; use receipt recovery', 409);
    const message = describeCashToCashClaimError(already);
    expect(message).toMatch(/already been redeemed/i);
    expect(message).toMatch(/cannot be paid again/i);
    // The safety instruction the design makes explicit and the old copy omitted:
    expect(message).toMatch(/Do not hand over any cash/i);
    // ...and the recovery route the backend's own message names:
    expect(message).toMatch(/receipt/i);
  });

  test('support copy is not financial and keeps the plain connection message', () => {
    // A support ticket has no money outcome, so the uncertain wording would be noise there.
    expect(describeSupportError(new NetworkError('x', 'timeout'))).toMatch(/No network connection/i);
  });
});
