/**
 * Approved frame B1 — eligibility derivation.
 *
 * These cases exist to pin one property: the screen never overstates what it knows. The frame's
 * whole purpose is to stop a refusal arriving after submission, so a bug that turns an unreadable
 * position into a green tick would restore exactly the failure the frame was drawn to remove.
 */
import { deriveEligibility } from './AgentFundingEligibilitySelector';

const agent = (
  overrides: Partial<{
    id: string;
    reference: string;
    businessName: string | null;
    status: string;
  }> = {},
) => ({
  id: '11111111-1111-4111-8111-111111111111',
  reference: 'AG-0001042',
  businessName: 'Bola Adeyemi',
  status: 'ACTIVE',
  ...overrides,
});

const position = (
  overrides: Partial<{
    walletExists: boolean;
    status: string | null;
    balanceMinor: string;
  }> = {},
) => ({
  agentId: '11111111-1111-4111-8111-111111111111',
  currency: 'NGN',
  balanceMinor: '18450000',
  availableBalanceMinor: '18450000',
  walletExists: true,
  walletId: '22222222-2222-4222-8222-222222222222',
  status: 'ACTIVE',
  ...overrides,
});

describe('deriveEligibility', () => {
  it('refuses an Agent that is not ACTIVE, whatever its wallet says', () => {
    for (const status of ['SUSPENDED', 'PENDING', 'DEACTIVATED', 'BLOCKED']) {
      const verdict = deriveEligibility(agent({ status }), position(), false);
      expect(verdict.kind).toBe('ineligible');
      expect(verdict.reason).toContain(status);
    }
  });

  it('treats a failed position read as unknown, never as eligible', () => {
    const verdict = deriveEligibility(agent(), null, true);
    expect(verdict.kind).toBe('unknown');
  });

  it('treats a missing position that has not failed yet as unknown, not eligible', () => {
    const verdict = deriveEligibility(agent(), null, false);
    expect(verdict.kind).toBe('unknown');
    expect(verdict.reason).toMatch(/loading/i);
  });

  it('marks an ACTIVE Agent with no wallet yet as eligible, and says a wallet will be created', () => {
    const verdict = deriveEligibility(
      agent(),
      position({ walletExists: false, status: null }),
      false,
    );
    expect(verdict.kind).toBe('eligible');
    expect(verdict.reason).toMatch(/Ready\. Their wallet is made with the first money\./i);
  });

  it('marks an ACTIVE Agent with an open wallet as eligible', () => {
    expect(deriveEligibility(agent(), position(), false).kind).toBe('eligible');
  });

  it('refuses an Agent whose wallet is closed or frozen rather than promising a posting', () => {
    for (const status of ['CLOSED', 'FROZEN', 'SUSPENDED']) {
      const verdict = deriveEligibility(agent(), position({ status }), false);
      expect(verdict.kind).toBe('ineligible');
      expect(verdict.reason).toContain(status);
    }
  });

  it('refuses before it reports a position it could not read', () => {
    // Status outranks the position: a suspended Agent is ineligible even when the position read
    // failed, because status alone is enough to settle the question.
    const verdict = deriveEligibility(agent({ status: 'SUSPENDED' }), null, true);
    expect(verdict.kind).toBe('ineligible');
  });

  it('never returns an eligible verdict with an empty reason', () => {
    const verdicts = [
      deriveEligibility(agent(), position(), false),
      deriveEligibility(agent(), position({ walletExists: false, status: null }), false),
    ];
    for (const verdict of verdicts) {
      expect(verdict.reason.trim().length).toBeGreaterThan(0);
    }
  });
});
