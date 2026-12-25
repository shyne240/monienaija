/**
 * Approved frame B4 — the submitted-request ladder and window label.
 *
 * The ladder's job is to stop a maker believing submission moved money. A ladder that overstates
 * progress would be worse than no ladder, so these cases pin that every later step stays pending
 * until the request itself says otherwise.
 */
import {
  deriveLadder,
  remainingLabel,
  type SubmittedFundingRequest,
} from './AgentFundingSubmittedCard';

const base: SubmittedFundingRequest = {
  id: 'req-1',
  approvalId: 'appr-1',
  direction: 'FUND',
  agentId: 'agent-1',
  amountMinor: '5000000',
  currency: 'NGN',
  status: 'PENDING',
  approvalStatus: 'REQUESTED',
  approvalExpiresAt: '2999-01-01T00:00:00.000Z',
  reference: 'FR-0001',
  journalId: null,
};

const at = (o: Partial<SubmittedFundingRequest>): SubmittedFundingRequest => ({ ...base, ...o });

describe('deriveLadder', () => {
  it('marks submitted done and approval current while a decision is pending', () => {
    const ladder = deriveLadder(at({}));
    expect(ladder.map((s) => s.state)).toEqual(['done', 'current', 'pending', 'pending']);
  });

  it('never marks execution or ledger done before execution happened', () => {
    for (const approvalStatus of ['REQUESTED', 'APPROVED']) {
      const ladder = deriveLadder(at({ approvalStatus }));
      expect(ladder[2].state).not.toBe('done');
      expect(ladder[3].state).not.toBe('done');
    }
  });

  it('shows approval done and execution current once approved but not executed', () => {
    const ladder = deriveLadder(at({ approvalStatus: 'APPROVED', status: 'PENDING' }));
    expect(ladder.map((s) => s.state)).toEqual(['done', 'done', 'current', 'pending']);
  });

  it('marks every step done only when the request is executed and has a journal', () => {
    const ladder = deriveLadder(
      at({ status: 'EXECUTED', approvalStatus: 'CONSUMED', journalId: 'journal-1' }),
    );
    expect(ladder.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
  });

  it('marks the approval step failed on rejection and leaves later steps pending', () => {
    const ladder = deriveLadder(at({ status: 'REJECTED', approvalStatus: 'REJECTED' }));
    expect(ladder[1].state).toBe('failed');
    expect(ladder[2].state).toBe('pending');
    expect(ladder[3].state).toBe('pending');
  });

  it('marks the approval step failed once the window closes, not still current', () => {
    const ladder = deriveLadder(at({ approvalStatus: 'EXPIRED' }));
    expect(ladder[1].state).toBe('failed');
    expect(ladder[1].detail).toMatch(/Expired/i);
  });

  it('treats a REQUESTED approval past its expiry as closed rather than current', () => {
    const ladder = deriveLadder(at({ approvalExpiresAt: '2020-01-01T00:00:00.000Z' }));
    expect(ladder[1].state).toBe('failed');
  });

  it('leaves later steps pending for an unrecognised status rather than guessing success', () => {
    const ladder = deriveLadder(at({ approvalStatus: 'SOMETHING_NEW' }));
    expect(ladder[0].state).toBe('done');
    expect(ladder[3].state).toBe('pending');
  });
});

describe('remainingLabel', () => {
  const NOW = Date.parse('2026-12-13T22:42:00.000Z');

  it('reports minutes and seconds while open', () => {
    expect(remainingLabel('2026-12-13T22:56:12.000Z', NOW)).toBe('14 min 12 s');
  });

  it('reports seconds under a minute', () => {
    expect(remainingLabel('2026-12-13T22:42:30.000Z', NOW)).toBe('30 s');
  });

  it('says the window closed once past, never a negative value', () => {
    expect(remainingLabel('2026-12-13T22:41:59.000Z', NOW)).toBe("Expired");
    expect(remainingLabel('2026-12-13T22:42:00.000Z', NOW)).toBe("Expired");
  });

  it('distinguishes an unreadable expiry', () => {
    expect(remainingLabel('not-a-date', NOW)).toBe("The time limit could not be read");
  });
});

describe('G12/G13/G18 verified ladder states', () => {
  it('does not mark the ledger done for execution claimed without a journal', () => {
    const ladder = deriveLadder(at({ status: 'EXECUTED', approvalStatus: 'CONSUMED' }));
    expect(ladder[2].state).toBe('current');
    expect(ladder[3].state).toBe('pending');
  });

  it('does not mark execution or ledger done on a rejected record with a journal', () => {
    const ladder = deriveLadder(
      at({ status: 'REJECTED', approvalStatus: 'REJECTED', journalId: 'journal-1' }),
    );
    expect(ladder[1].state).toBe('failed');
    expect(ladder[2].state).toBe('pending');
    expect(ladder[3].state).toBe('pending');
  });

  it('marks execution failed when an approved request passes its window', () => {
    const ladder = deriveLadder(
      at({ approvalStatus: 'APPROVED', approvalExpiresAt: '2020-01-01T00:00:00.000Z' }),
    );
    expect(ladder[1].state).toBe('done');
    expect(ladder[2].state).toBe('failed');
    expect(ladder[3].state).toBe('pending');
  });
});
