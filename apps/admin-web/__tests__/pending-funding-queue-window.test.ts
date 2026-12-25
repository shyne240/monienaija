/**
 * Approved frame C1 — the decision window column.
 *
 * The queue used to print a wall-clock instant ("Exp: …"), which answers "when" but not the
 * checker's actual question: can I still decide, and how long have I got? These cases pin the
 * countdown, including the state that a naive countdown gets wrong — an expired approval that is
 * still PENDING in the list.
 */
import { remainingWindow } from '../src/components/PendingFundingApprovalsQueue';

const NOW = Date.parse('2026-12-13T22:30:00.000Z');
const at = (iso: string) => iso;

describe('remainingWindow', () => {
  it('reports whole minutes when more than a minute remains', () => {
    expect(remainingWindow(at('2026-12-13T22:42:00.000Z'), NOW)).toBe('Expires in 12 min');
    expect(remainingWindow(at('2026-12-13T22:44:44.000Z'), NOW)).toBe('Expires in 14 min');
  });

  it('switches to seconds inside the last minute rather than showing "0 min"', () => {
    expect(remainingWindow(at('2026-12-13T22:30:45.000Z'), NOW)).toBe('Expires in 45 s');
  });

  it('never reports 0 s while time remains, because zero would read as expired', () => {
    expect(remainingWindow(at('2026-12-13T22:30:00.400Z'), NOW)).toBe('Expires in 1 s');
  });

  it('says Expired once the moment has passed, not a negative countdown', () => {
    expect(remainingWindow(at('2026-12-13T22:29:59.000Z'), NOW)).toBe('Expired');
    expect(remainingWindow(at('2026-12-13T22:30:00.000Z'), NOW)).toBe('Expired');
  });

  it('distinguishes a missing expiry from an unreadable one', () => {
    expect(remainingWindow(null, NOW)).toBe("No time limit recorded");
    expect(remainingWindow(undefined, NOW)).toBe("No time limit recorded");
    expect(remainingWindow('not-a-date', NOW)).toBe("The time limit could not be read");
    expect(remainingWindow('', NOW)).toBe("No time limit recorded");
  });
});
