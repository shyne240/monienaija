/**
 * Approved frame C2 — verification block and masking.
 *
 * The security-relevant case is the first one: a Controller looking at their OWN request must see
 * "Maker ≠ checker" fail, because the server will refuse that decision. Getting this wrong would
 * show a green tick beside the one check that will actually stop them.
 */
import {
  deriveVerification,
  maskDigest,
  remaining,
  shortPrincipal,
  type FundingDetailRequest,
} from './AgentFundingDetail';

const base: FundingDetailRequest = {
  id: 'req-1',
  approvalId: 'appr-1',
  direction: 'FUND',
  agentId: 'agent-1',
  amountMinor: '5000000',
  currency: 'NGN',
  status: 'PENDING',
  approvalStatus: 'REQUESTED',
  approvalExpiresAt: '2999-01-01T00:00:00.000Z',
  approvalApprovedBy: null,
  journalId: null,
  requesterPrincipalId: 'https://idp.example.com:local-admin-credential:maker0001',
  checkerPrincipalId: null,
  requestHash: '0e2c91530819a94cf29017a4ca383119049f23fd37555d112460dd0074a109de',
  approvalFingerprint: '89560cd47ce79d7acae2cd0d37142a6539b446dadffe1a511852bcce1d29dcac',
  reason: 'Weekend float top-up.',
  reference: 'FR-0001',
  createdAt: '2026-12-13T22:41:40.076Z',
};

const CHECKER = 'https://idp.example.com:local-admin-credential:checker0002';
const at = (o: Partial<FundingDetailRequest>) => ({ ...base, ...o });
const line = (lines: ReturnType<typeof deriveVerification>, label: string) =>
  lines.find((l) => l.label === label);

describe('deriveVerification', () => {
  it('fails "maker ≠ checker" when the viewer IS the requester', () => {
    const lines = deriveVerification(at({}), base.requesterPrincipalId);
    expect(line(lines, 'Maker ≠ checker')?.state).toBe('failed');
    expect(line(lines, 'Maker ≠ checker')?.value).toMatch(/You submitted this request/i);
  });

  it('passes "maker ≠ checker" for a genuinely different checker', () => {
    const lines = deriveVerification(at({}), CHECKER);
    expect(line(lines, 'Maker ≠ checker')?.state).toBe('verified');
  });

  it('does not claim the separation check passed when no caller identity is known', () => {
    const lines = deriveVerification(at({}), null);
    // Without a caller identity the comparison cannot be made, but it must not read as verified.
    expect(line(lines, 'Maker ≠ checker')?.state).not.toBe('failed');
    expect(line(lines, 'Maker ≠ checker')?.value).toMatch(/You did not submit/i);
  });

  it('defers the fingerprint checks when the server sent no digest', () => {
    const lines = deriveVerification(at({ requestHash: '', approvalFingerprint: '' }), CHECKER);
    expect(line(lines, 'Request fingerprint')?.state).toBe('pending');
    expect(line(lines, 'Approval fingerprint')?.state).toBe('pending');
  });

  it('reports the decision maker once approved, and pending before that', () => {
    expect(line(deriveVerification(at({}), CHECKER), 'Decision recorded')?.state).toBe('pending');
    const approved = deriveVerification(
      at({ approvalStatus: 'APPROVED', approvalApprovedBy: CHECKER }),
      CHECKER,
    );
    expect(line(approved, 'Decision recorded')?.state).toBe('verified');
    expect(line(approved, 'Decision recorded')?.value).toMatch(/By /);
  });

  it('reports rejection and expiry as failed rather than still pending', () => {
    expect(
      line(deriveVerification(at({ approvalStatus: 'REJECTED' }), CHECKER), 'Decision recorded')
        ?.state,
    ).toBe('failed');
    expect(
      line(deriveVerification(at({ approvalStatus: 'EXPIRED' }), CHECKER), 'Decision recorded')
        ?.state,
    ).toBe('failed');
  });

  it('never claims a posting before a journal exists', () => {
    for (const request of [
      at({}),
      at({ approvalStatus: 'APPROVED', approvalApprovedBy: CHECKER }),
    ]) {
      const lines = deriveVerification(request, CHECKER);
      expect(line(lines, 'Posted to ledger')?.state).toBe('pending');
      expect(line(lines, 'Posted to ledger')?.value).toMatch(/Not posted/i);
    }
  });

  it('reports a posting once the journal exists', () => {
    const lines = deriveVerification(
      at({
        status: 'EXECUTED',
        approvalStatus: 'CONSUMED',
        journalId: 'a31e536e-389a-4a8a-85ac-d4a1a67426f5',
      }),
      CHECKER,
    );
    expect(line(lines, 'Posted to ledger')?.state).toBe('verified');
  });

  it('states that the instruction cannot have changed, which is true of this revision', () => {
    const lines = deriveVerification(at({}), CHECKER);
    expect(line(lines, 'Instruction since submission')?.state).toBe('verified');
    expect(line(lines, 'Instruction since submission')?.value).toMatch(/no amendment route/i);
  });
});

describe('maskDigest', () => {
  it('shows only the ends of a real digest', () => {
    expect(maskDigest(base.requestHash)).toBe('0e2c••••••••09de');
  });

  it('does not invent content for a missing digest', () => {
    expect(maskDigest('')).toBe('—');
  });

  it('returns short values unmasked rather than producing a nonsense mask', () => {
    expect(maskDigest('abc')).toBe('abc');
  });
});

describe('shortPrincipal', () => {
  it('reduces a principal id to its distinguishing tail', () => {
    // Short tails are returned whole — truncating a 10-character id would remove information
    // without saving space.
    expect(shortPrincipal('https://idp.example.com:local-admin-credential:maker0001')).toBe(
      'maker0001',
    );
    expect(
      shortPrincipal(
        'https://idp.example.com:local-admin-credential:287e947a9ed20b7e3cfd99ad8e7ffd04',
      ),
    ).toBe('287e947a…');
  });

  it('handles an empty principal without throwing', () => {
    expect(shortPrincipal('')).toBe('—');
  });
});

describe('remaining', () => {
  const NOW = Date.parse('2026-12-13T22:42:00.000Z');

  it('reports minutes while open and closed once past', () => {
    expect(remaining('2026-12-13T22:56:12.000Z', NOW)).toBe('14 min left');
    expect(remaining('2026-12-13T22:46:12.000Z', NOW)).toBe('4 min left');
    expect(remaining('2026-12-13T22:41:00.000Z', NOW)).toBe('window closed');
  });

  it('reports seconds in the last minute rather than "0 min left"', () => {
    expect(remaining('2026-12-13T22:42:30.000Z', NOW)).toBe('30 s left');
  });
});

describe('G12/G13/G18 verified funding states', () => {
  it('does not verify maker separation without a caller identity', () => {
    expect(line(deriveVerification(at({}), null), 'Maker ≠ checker')?.state).toBe('pending');
  });

  it('does not verify a posting on a rejected record carrying a journal', () => {
    const lines = deriveVerification(
      at({ status: 'REJECTED', approvalStatus: 'REJECTED', journalId: 'journal-1' }),
      CHECKER,
    );
    expect(line(lines, 'Posted to ledger')?.state).toBe('pending');
    expect(line(lines, 'Decision recorded')?.state).toBe('failed');
  });

  it('does not verify execution claimed without a journal receipt', () => {
    const lines = deriveVerification(
      at({ status: 'EXECUTED', approvalStatus: 'CONSUMED', journalId: null }),
      CHECKER,
    );
    expect(line(lines, 'Posted to ledger')?.state).toBe('pending');
    expect(line(lines, 'Posted to ledger')?.value).toMatch(/not verified/i);
  });
});
