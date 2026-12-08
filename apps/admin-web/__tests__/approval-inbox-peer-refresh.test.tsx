import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { ApprovalEvaluationInbox } from '../src/components/ApprovalEvaluationInbox';
import { Arena4OperationsApi } from '../src/services/arena4-operations-api';

/**
 * An open inbox must pick up a decision made by a DIFFERENT checker session.
 *
 * The `refreshToken` prop only moves when this session does something, so on a shared queue the
 * other operator's decision used to be invisible until someone pressed "Refresh from server".
 * These tests hold the inbox open the way a checker does, change the server's answer behind it,
 * and assert the counts move on their own.
 */

jest.mock('../src/services/arena4-operations-api', () => ({
  Arena4OperationsApi: { approvals: jest.fn() },
  describeHttpError: (_error: unknown, fallback: string) => fallback,
}));

const approvals = Arena4OperationsApi.approvals as jest.Mock;

function record(id: string, status: string) {
  return {
    id,
    actionType: 'FEE_RULE_CREATE',
    resourceType: 'FEE_RULE',
    resourceId: null,
    requesterPrincipalId: 'maker-1',
    status,
    requestedAt: '2026-12-01T09:00:00.000Z',
    expiresAt: '2026-12-09T09:00:00.000Z',
    approvedBy: status === 'REQUESTED' ? null : 'checker-two',
    approvedAt: status === 'REQUESTED' ? null : '2026-12-01T10:00:00.000Z',
    consumedAt: status === 'CONSUMED' ? '2026-12-01T10:05:00.000Z' : null,
    rejectedAt: null,
    rejectionReason: null,
    approverRoles: ['FINANCE_CONTROLLER'],
    requiredFunction: 'fee_rule.approve',
    proposal: { reason: 'probe' },
    decisionHistory: [],
  };
}

const page = (items: unknown[]) => ({ items, total: items.length });

function counts() {
  const inbox = within(screen.getByTestId('approval-evaluation-inbox'));
  const read = (label: RegExp) => {
    const text = inbox.getByRole('button', { name: label }).textContent ?? '';
    return Number(/\((\d+)\)/.exec(text)?.[1]);
  };
  return {
    pending: read(/Awaiting decision/),
    approved: read(/Approved — not applied/),
    decided: read(/Decided or closed/),
  };
}

afterEach(() => {
  jest.useRealTimers();
});

test('a decision made by another checker session reaches an open inbox without a manual refresh', async () => {
  jest.useFakeTimers();
  // The other checker has not acted yet: one proposal is awaiting a decision.
  approvals.mockResolvedValue(page([record('a-1', 'REQUESTED')]));

  render(<ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={1000} />);

  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  expect(counts()).toEqual({ pending: 1, approved: 0, decided: 0 });
  const readsBefore = approvals.mock.calls.length;

  // The other checker approves the same proposal, in its own session. Nothing is pressed here.
  approvals.mockResolvedValue(page([record('a-1', 'APPROVED')]));
  await act(async () => {
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
  });

  expect(approvals.mock.calls.length).toBeGreaterThan(readsBefore);
  // Approved was recorded but NOT applied — the two buckets must stay distinct.
  expect(counts()).toEqual({ pending: 0, approved: 1, decided: 0 });
});

test('a refused action by another operator leaves the counts unchanged', async () => {
  jest.useFakeTimers();
  approvals.mockResolvedValue(page([record('a-1', 'REQUESTED'), record('a-2', 'REQUESTED')]));

  render(<ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={1000} />);
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  expect(counts()).toEqual({ pending: 2, approved: 0, decided: 0 });

  // The peer's attempt was refused, so the server still reports both proposals as requested.
  approvals.mockResolvedValue(page([record('a-1', 'REQUESTED'), record('a-2', 'REQUESTED')]));
  await act(async () => {
    jest.advanceTimersByTime(3000);
    await Promise.resolve();
  });

  expect(counts()).toEqual({ pending: 2, approved: 0, decided: 0 });
});

test('the poll can be switched off, leaving only the manual refresh', async () => {
  jest.useFakeTimers();
  approvals.mockResolvedValue(page([record('a-1', 'REQUESTED')]));

  render(<ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={0} />);
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  const readsAfterMount = approvals.mock.calls.length;

  approvals.mockResolvedValue(page([record('a-1', 'APPROVED')]));
  await act(async () => {
    jest.advanceTimersByTime(60_000);
    await Promise.resolve();
  });

  // No background reads happened, so the counts are untouched until the operator asks.
  expect(approvals.mock.calls.length).toBe(readsAfterMount);
  expect(counts()).toEqual({ pending: 1, approved: 0, decided: 0 });
});

test('a failed background re-check keeps the last good counts and says they may be stale', async () => {
  jest.useFakeTimers();
  approvals.mockResolvedValue(page([record('a-1', 'REQUESTED')]));

  render(<ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={1000} />);
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  expect(counts()).toEqual({ pending: 1, approved: 0, decided: 0 });

  approvals.mockRejectedValue(Object.assign(new Error('unavailable'), { status: 503 }));
  await act(async () => {
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
  });

  // The counts are not blanked out, but the screen no longer claims to be current.
  expect(counts()).toEqual({ pending: 1, approved: 0, decided: 0 });
  expect(screen.getByText(/latest automatic re-check failed, counts may be stale/)).toBeTruthy();
});

/**
 * Ordering: a background read must never be issued on top of an in-flight foreground read.
 *
 * Generation is claimed when a read is ISSUED, so a poll started before the operator acted can
 * never beat the foreground read that started after it — that direction was already safe. The
 * reachable defect is the other one: a poll ticking while the operator's own decision is loading
 * stacks a second, redundant read on top of it and steals the generation, discarding the
 * decision-aware response and clobbering the foreground's loading state.
 *
 * This asserts the discriminating fact directly: while a foreground read is in flight, no
 * background read may be issued.
 */
test('a background read is not issued while a foreground read is in flight', async () => {
  jest.useFakeTimers();

  let resolveForeground!: (value: unknown) => void;
  const foreground = new Promise((r) => {
    resolveForeground = r;
  });

  approvals.mockResolvedValueOnce(page([record('a-1', 'REQUESTED')]));
  const { rerender } = render(
    <ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={1000} refreshToken={0} />,
  );
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  expect(counts()).toEqual({ pending: 1, approved: 0, decided: 0 });

  // The operator acts: the parent bumps refreshToken, so a foreground read is issued and hangs.
  approvals.mockReturnValueOnce(foreground);
  await act(async () => {
    rerender(
      <ApprovalEvaluationInbox canDecide onSelect={() => {}} pollIntervalMs={1000} refreshToken={1} />,
    );
  });
  const issuedWithForegroundInFlight = approvals.mock.calls.length;

  // Poll ticks land while that foreground read is still unresolved.
  await act(async () => {
    jest.advanceTimersByTime(3000);
    await Promise.resolve();
  });

  // No background read was issued on top of it. (A poll would have added a call here.)
  expect(approvals.mock.calls.length).toBe(issuedWithForegroundInFlight);

  // And the decision-aware foreground response is the one that stands.
  await act(async () => {
    resolveForeground(page([record('a-1', 'APPROVED')]));
    await Promise.resolve();
  });
  expect(counts()).toEqual({ pending: 0, approved: 1, decided: 0 });
});
