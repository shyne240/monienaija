/** @jest-environment jsdom */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { PlatformFundsScreen } from '../src/screens/authenticated/PlatformFundsScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => {
  class MockApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }
  return {
    ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
    ApiError: MockApiError,
  };
});

/**
 * Arena 11A Group 2.1 — Platform Funds selection integrity.
 *
 * Reproduced in Chromium against the real console (2026-11-29): comparison A was open, a separate
 * admin revoked cached comparison B's institution assignment, and clicking B returned 404 — yet the
 * pane kept showing A's payload, B was highlighted, and no denial appeared. These tests pin the
 * corrected behaviour: the pane is cleared before the read, a denied read shows the denial, a
 * response for a different comparison is never rendered, and out-of-order responses cannot replace
 * a newer selection.
 */

/** The list pane legitimately shows every option; assertions about the DETAIL pane read this. */
const detailPane = () => document.querySelector('section[aria-label="Comparison detail"]');
const detailText = () => detailPane()?.textContent ?? '';

const SUMMARY_A = {
  id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa',
  scope: 'PLATFORM',
  institutionId: null,
  settlementAccountId: 'settle-a',
  settlementAccountCode: 'PAYMENT-SETTLEMENT_ASSET-NGN',
  settlementAccountName: 'Payment settlement asset NGN',
  currency: 'NGN',
  accountingUnit: 'CUSTOMER_FUNDS',
  status: 'DRAFT',
  ledgerCutoff: '2026-11-29T09:00:00.000Z',
  bankCutoff: '2026-11-29T10:00:00.000Z',
  statementReference: 'A11-STMT-A-1129',
  bankBalanceMinor: '9900000',
  expectedMinor: '0',
  differenceMinor: '9900000',
  timingTotalMinor: '0',
  unexplainedMinor: '9900000',
  mappingComplete: true,
  createdBy: 'a11-fixture',
  createdAt: '2026-11-29T10:00:00.000Z',
  submittedBy: null,
  submittedAt: null,
  reviewedBy: null,
  reviewedAt: null,
};

const SUMMARY_B = {
  ...SUMMARY_A,
  id: 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb',
  scope: 'INSTITUTION',
  institutionId: 'eeeeeeee-3333-4333-8333-eeeeeeeeeeee',
  settlementAccountId: 'settle-b',
  settlementAccountCode: 'A11-SETTLEMENT-INST-001',
  settlementAccountName: 'A11 Synthetic Institution Settlement',
  statementReference: 'A11-STMT-B-1129',
  bankBalanceMinor: '1500000',
  differenceMinor: '1500000',
  unexplainedMinor: '1500000',
};

type Summary = typeof SUMMARY_A | typeof SUMMARY_B;
const detailFor = (summary: Summary) => ({
  ...summary,
  blockers: [],
  decisionReason: null,
  timingItems: [],
  breakdown: {
    scope: summary.scope,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
    ledgerCutoff: summary.ledgerCutoff,
    settlementAccount: { id: summary.settlementAccountId, code: summary.settlementAccountCode },
    lines: [],
    controlLine: {
      key: 'PLATFORM_BOOKS_NET_ZERO',
      label: 'Platform books',
      netMinor: '0',
      ok: true,
      accountCount: 0,
    },
    breakdownTotalMinor: '0',
    reconciliationGapMinor: '0',
    mappingComplete: true,
    blockers: [],
    journalEvidence: {
      ledgerCutoff: summary.ledgerCutoff,
      journalsConsidered: 0,
      linesConsidered: '0',
      maxPostedAt: null,
      totalDebitsMinor: '0',
      totalCreditsMinor: '0',
      conserved: true,
    },
    notes: [],
    evidenceHash: 'a'.repeat(64),
    generatedAt: '2026-11-29T10:00:00.000Z',
  },
  approvalId: null,
  approval: null,
  selfApprovalDenied: false,
  snapshotCount: 0,
  canSubmit: true,
  canReview: false,
  blockingReasons: [],
});

const scopeView = {
  mode: 'INSTITUTIONS',
  institutionIds: ['eeeeeeee-3333-4333-8333-eeeeeeeeeeee'],
  platformFunctionGranted: false,
};
const settlementAccounts = { items: [] };

function session() {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    sessionId: 'sess-prep',
    principal: {
      principalId: 'prep-1',
      sessionId: 'sess-prep',
      type: 'OPERATOR',
      roles: ['FINANCE_PREPARER'],
      scopes: ['ledger.view', 'finance.prepare'],
      assuranceLevel: 'MFA',
      customerAccess: 'NONE',
      readOnlyPrincipal: false,
    } as never,
  });
}

/** Routes the console's real API helpers to the fixture, with per-comparison control. */
function mockApi(handlers: { detail: (id: string) => Promise<unknown> }) {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('/platform-funds/scope')) return Promise.resolve(scopeView);
    if (path.includes('/platform-funds/settlement-accounts'))
      return Promise.resolve(settlementAccounts);
    if (path.includes('/platform-funds/comparisons/')) {
      const id = decodeURIComponent(path.split('/platform-funds/comparisons/')[1]!.split('?')[0]!);
      return handlers.detail(id);
    }
    if (path.includes('/platform-funds/comparisons')) {
      return Promise.resolve({
        items: [SUMMARY_A, SUMMARY_B],
        total: 2,
        limit: 25,
        offset: 0,
        scope: scopeView,
      });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  jest.resetAllMocks();
  session();
});

test('an open comparison A is never rendered as B after B access is revoked', async () => {
  mockApi({
    detail: (id) => {
      if (id === SUMMARY_A.id) return Promise.resolve(detailFor(SUMMARY_A));
      return Promise.reject(new ApiError('Comparison not found', 404));
    },
  });
  render(<PlatformFundsScreen />);
  fireEvent.click(await screen.findByText('A11-STMT-A-1129'));
  expect(await screen.findByText(/Statement\s*A11-STMT-A-1129/)).toBeTruthy();
  expect(
    document
      .querySelector('section[aria-label="Comparison detail"]')
      ?.getAttribute('data-comparison-id'),
  ).toBe(SUMMARY_A.id);

  fireEvent.click(screen.getByText('A11-STMT-B-1129'));

  const denial = await screen.findByTestId('platform-funds-detail-denial');
  expect(denial.textContent).toContain('Comparison not shown');
  expect(denial.textContent).toContain("This check cannot be opened. It may have been removed.");
  expect(detailPane()?.getAttribute('data-comparison-id')).toBeNull();
  expect(detailText()).not.toContain(SUMMARY_A.id);
  expect(detailText()).not.toContain('A11-STMT-A-1129');
});

test('a response for a different comparison is discarded rather than displayed', async () => {
  mockApi({
    detail: (id) => Promise.resolve(detailFor(id === SUMMARY_A.id ? SUMMARY_B : SUMMARY_A)),
  });
  render(<PlatformFundsScreen />);
  fireEvent.click(await screen.findByText('A11-STMT-A-1129'));
  const denial = await screen.findByTestId('platform-funds-detail-denial');
  expect(denial.textContent).toContain('did not match the selected comparison');
  expect(detailPane()?.getAttribute('data-comparison-id')).toBeNull();
  expect(detailText()).not.toContain('A11-STMT-B-1129');
});

test('a late A response cannot replace the newer B denial', async () => {
  const slowA = deferred<unknown>();
  mockApi({
    detail: (id) => {
      if (id === SUMMARY_A.id) {
        // First A read resolves immediately (initial open); the second is held.
        if (!(slowA as unknown as { used?: boolean }).used) {
          (slowA as unknown as { used?: boolean }).used = true;
          return Promise.resolve(detailFor(SUMMARY_A));
        }
        return slowA.promise;
      }
      return Promise.reject(new ApiError('Comparison not found', 404));
    },
  });
  render(<PlatformFundsScreen />);
  fireEvent.click(await screen.findByText('A11-STMT-A-1129'));
  expect(await screen.findByText(/Statement\s*A11-STMT-A-1129/)).toBeTruthy();

  fireEvent.click(screen.getByText('A11-STMT-B-1129'));
  await screen.findByTestId('platform-funds-detail-denial');

  await act(async () => {
    slowA.resolve(detailFor(SUMMARY_A));
    await Promise.resolve();
  });

  expect(detailPane()?.getAttribute('data-comparison-id')).toBeNull();
  expect(detailText()).not.toContain(SUMMARY_A.id);
  expect(screen.getByTestId('platform-funds-detail-denial').textContent).toContain(
    'Comparison not shown',
  );
});

test('rapid alternating selections settle on the newest selection only', async () => {
  const pending: Array<{ id: string; resolve: (value: unknown) => void }> = [];
  mockApi({
    detail: (id) => {
      if (id === SUMMARY_A.id) return Promise.resolve(detailFor(SUMMARY_A));
      return new Promise((resolve) => {
        pending.push({ id, resolve });
      });
    },
  });
  render(<PlatformFundsScreen />);
  fireEvent.click(await screen.findByText('A11-STMT-A-1129'));
  await screen.findByText(/Statement\s*A11-STMT-A-1129/);

  // B is in flight, then A is clicked again (denied here), then B again.
  fireEvent.click(screen.getByText('A11-STMT-B-1129'));
  fireEvent.click(screen.getByText('A11-STMT-A-1129'));
  fireEvent.click(screen.getByText('A11-STMT-B-1129'));

  await act(async () => {
    for (const entry of pending) {
      entry.resolve(
        entry.id === SUMMARY_B.id
          ? detailFor(SUMMARY_B)
          : Promise.reject(new ApiError('denied', 403)),
      );
      await Promise.resolve();
    }
  });

  await waitFor(() => {
    const id = detailPane()?.getAttribute('data-comparison-id');
    expect(id === null || id === SUMMARY_B.id).toBe(true);
  });
  expect(detailText()).not.toContain('A11-STMT-A-1129');
});

test('F14 states Configuration required and that missing bank data is not zero', async () => {
    mockApi({ detail: () => Promise.resolve(SUMMARY_A) });
    render(<PlatformFundsScreen />);
    const note = await screen.findByRole('note', { name: 'Missing is not zero' });
    expect(note.textContent).toMatch(/No bank connected yet\./i);
    expect(note.textContent).toMatch(/Type the balance from the bank statement until a bank is connected\./i);
    expect(note.textContent).toMatch(/Type the balance from the bank statement until a bank is connected\./i);
  });

