import React from 'react';
import { mockEligibility } from './ledger-eligibility-fixture';
import { render, fireEvent, waitFor } from '@testing-library/react';
import App from '../src/App';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

// V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-02: the Dashboard screen (the default view every test
// below lands on first) now makes one real `ApiClient.get` call on mount to load the caller's own
// dashboard — always the first recorded call. Prefixed onto every sequential
// `.mockResolvedValueOnce(...)` chain below so the rest of each chain still lines up with the
// ledger screen's own call order.
const DASHBOARD_FETCH_STUB = {
  templateKey: 'DEFAULT_FALLBACK',
  displayName: 'Default Dashboard',
  description: '',
  isFallback: true,
  widgets: [],
};

describe('Admin Web Portal W3 Ledger Operations & Reversals Tests', () => {
  const mockAccounts = [
    {
      id: 'acc-uuid-1',
      code: '1001',
      name: 'Central Settlement Asset',
      accountType: 'ASSET',
      normalBalance: 'DEBIT',
      currency: 'NGN',
      balanceMinor: '1250050', // 1,250.05 Naira
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    mockEligibility();

    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'controller-bearer',
      sessionId: 'controller-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:back-office-controller',
        sessionId: 'controller-sess',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: [
          'ledger.view',
          'transaction.view',
          'reporting.transaction_summary.view',
          'privileged:execute',
        ],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
  });

  test('should load ledger accounts list and format balance correctly', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(mockAccounts);

    const { getByText, findByText } = render(<App />);

    // Click ledger navigation
    fireEvent.click(getByText('Accounting records'));

    expect(ApiClient.get).toHaveBeenCalledWith('/ledger/accounts');
    expect(await findByText('Central Settlement Asset')).toBeTruthy();
    expect(await findByText('1001')).toBeTruthy();
    expect(await findByText('₦12,500.50')).toBeTruthy();
  });

  test('should search journal ID and display double-entry lines in debit/credit columns', async () => {
    const mockJournal = {
      id: 'journal-uuid-999',
      status: 'POSTED',
      currency: 'NGN',
      accountingUnit: 'LAGOS_BRANCH',
      description: 'Pilot Wallet Funding',
      lines: [
        {
          id: 'line-1',
          accountId: 'acc-uuid-debit',
          direction: 'DEBIT',
          amountMinor: '50000', // 500 Naira
        },
        {
          id: 'line-2',
          accountId: 'acc-uuid-credit',
          direction: 'CREDIT',
          amountMinor: '50000',
        },
      ],
    };

    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(DASHBOARD_FETCH_STUB) // Dashboard my-dashboard fetch on mount
      .mockResolvedValueOnce([]) // accounts list
      .mockResolvedValueOnce(mockJournal); // journal audit

    const { getByText, getByPlaceholderText, findByText, findAllByText } = render(<App />);

    fireEvent.click(getByText('Accounting records'));

    // Fill search
    fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
      target: { value: 'journal-uuid-999' },
    });
    fireEvent.click(getByText("Open an entry from the list above to see it here."));

    expect(ApiClient.get).toHaveBeenNthCalledWith(3, '/ledger/journals/journal-uuid-999');

    expect(await findByText('Pilot Wallet Funding')).toBeTruthy();
    expect(await findByText('acc-uuid-debit')).toBeTruthy();
    expect(await findByText('acc-uuid-credit')).toBeTruthy();
    expect((await findAllByText('₦500.00')).length).toBeGreaterThan(0); // verify debit column
  });

  test('should execute controller reversal only with an approved maker-checker request id (P0-B)', async () => {
    const mockJournal = {
      id: 'journal-uuid-999',
      status: 'POSTED',
      currency: 'NGN',
      accountingUnit: 'LAGOS_BRANCH',
      description: 'Pilot Wallet Funding',
      lines: [
        { id: 'line-1', accountId: 'a', direction: 'DEBIT', amountMinor: '100' },
        { id: 'line-2', accountId: 'b', direction: 'CREDIT', amountMinor: '100' },
      ],
    };

    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(DASHBOARD_FETCH_STUB) // Dashboard my-dashboard fetch on mount
      .mockResolvedValueOnce([]) // accounts list
      .mockResolvedValueOnce(mockJournal) // journal audit
      .mockResolvedValueOnce({ ...mockJournal, status: 'REVERSED' }) // reload journal
      .mockResolvedValueOnce([]); // reload accounts list

    (ApiClient.post as jest.Mock).mockImplementation((_url: string, body: any) =>
      Promise.resolve({
        ...mockJournal,
        id: 'reversal-uuid',
        idempotencyKey: body.idempotencyKey,
        reversalOfJournalId: 'journal-uuid-999',
        lines: mockJournal.lines.map((line) => ({
          ...line,
          direction: line.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
        })),
      }),
    );

    const { getByText, getByPlaceholderText, findByText, container } = render(<App />);

    fireEvent.click(getByText('Accounting records'));

    // Fill search
    fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
      target: { value: 'journal-uuid-999' },
    });
    fireEvent.click(getByText("Open an entry from the list above to see it here."));

    // Trigger governed reversal execution
    expect(await findByText('Reverse this entry')).toBeTruthy();
    fireEvent.change(getByPlaceholderText('For example: the same payment was recorded twice'), {
      target: { value: 'Reversing Pilot Funding' },
    });
    fireEvent.change(
      getByPlaceholderText('e.g. 3f2c1a00-... (from the approved reversal request)'),
      {
        target: { value: '3f2c1a00-0000-0000-0000-000000000abc' },
      },
    );
    fireEvent.click(getByText('Reverse this entry'));
    fireEvent.click(getByText("Yes, reverse it"));

    await waitFor(() => {
      expect(ApiClient.post).toHaveBeenCalledWith(
        '/ledger/journals/journal-uuid-999/reversal',
        {
          idempotencyKey: expect.stringContaining('rev-journal-uuid-999-'),
          reason: 'Reversing Pilot Funding',
          approvalId: '3f2c1a00-0000-0000-0000-000000000abc',
        },
        expect.any(Object),
      );
      expect(
        getByText("The record has been reversed."),
      ).toBeTruthy();
    });
  });

  test('should reject controller reversal when no approved maker-checker request id is supplied', async () => {
    const mockJournal = {
      id: 'journal-uuid-999',
      status: 'POSTED',
      currency: 'NGN',
      accountingUnit: 'LAGOS_BRANCH',
      description: 'Pilot Wallet Funding',
      lines: [
        { id: 'line-1', accountId: 'a', direction: 'DEBIT', amountMinor: '100' },
        { id: 'line-2', accountId: 'b', direction: 'CREDIT', amountMinor: '100' },
      ],
    };

    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(DASHBOARD_FETCH_STUB)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockJournal);

    (ApiClient.post as jest.Mock).mockResolvedValue({});

    const { getByText, getByPlaceholderText, findByText } = render(<App />);

    fireEvent.click(getByText('Accounting records'));
    fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
      target: { value: 'journal-uuid-999' },
    });
    fireEvent.click(getByText("Open an entry from the list above to see it here."));

    expect(await findByText('Reverse this entry')).toBeTruthy();
    fireEvent.change(getByPlaceholderText('For example: the same payment was recorded twice'), {
      target: { value: 'No approval supplied' },
    });
    fireEvent.click(getByText('Reverse this entry'));

    await waitFor(() => {
      expect(getByText("There is no approved request for this entry yet. Use the approval above when it is ready.")).toBeTruthy();
    });
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('should submit preparer reversal maker request to the domain endpoint (no mock fingerprint)', async () => {
    // Set active principal role to Preparer (Maker) — ledger.reverse / finance:prepare initiates; never executes
    useAuthStore.setState({
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:back-office-preparer',
        sessionId: 'preparer-sess',
        audience: 'workforce-admin',
        roles: ['FINANCE_PREPARER'],
        scopes: [
          'ledger.view',
          'ledger.post',
          'ledger.reverse',
          'finance:prepare',
          'transaction.view',
          'reporting.transaction_summary.view',
        ],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });

    const mockJournal = {
      id: 'journal-uuid-999',
      status: 'POSTED',
      currency: 'NGN',
      accountingUnit: 'LAGOS_BRANCH',
      description: 'Pilot Wallet Funding',
      lines: [
        { id: 'line-1', accountId: 'a', direction: 'DEBIT', amountMinor: '100' },
        { id: 'line-2', accountId: 'b', direction: 'CREDIT', amountMinor: '100' },
      ],
    };

    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(DASHBOARD_FETCH_STUB) // Dashboard my-dashboard fetch on mount
      .mockResolvedValueOnce([]) // accounts list
      .mockResolvedValueOnce(mockJournal); // journal audit

    (ApiClient.post as jest.Mock).mockResolvedValue({
      approvalId: 'req-uuid-1',
      status: 'REQUESTED',
      actionType: 'LEDGER_JOURNAL_REVERSAL',
      resourceType: 'LEDGER_JOURNAL',
      resourceId: 'journal-uuid-999',
      actionFingerprint: 'a'.repeat(64),
    });

    const { getByText, getByPlaceholderText, findByText } = render(<App />);

    fireEvent.click(getByText('Accounting records'));

    // Fill search
    fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
      target: { value: 'journal-uuid-999' },
    });
    fireEvent.click(getByText("Open an entry from the list above to see it here."));

    // Trigger reversal maker request
    expect(await findByText('Ask for a reversal')).toBeTruthy();
    fireEvent.change(getByPlaceholderText('For example: the same payment was recorded twice'), {
      target: { value: 'Preparer Reversal Request' },
    });
    fireEvent.click(getByText('Ask for a reversal'));
    fireEvent.click(getByText("Yes, send it"));

    await waitFor(() => {
      // P0-B: the maker leg posts the actual reversal request to the domain endpoint; the
      // backend derives the deterministic fingerprint (the client never sends one).
      expect(ApiClient.post).toHaveBeenCalledWith(
        '/ledger/journals/journal-uuid-999/reversal-request',
        { reason: 'Preparer Reversal Request' },
      );
      expect(ApiClient.post).not.toHaveBeenCalledWith(
        '/internal/a2/workforce/approvals/request',
        expect.anything(),
      );
      expect(
        getByText(
          'Reversal maker request created (request ID req-uuid-1). Waiting for a finance controller.',
        ),
      ).toBeTruthy();
    });
  });

  test('F10 reversal review states the independent approval stage and the two service steps', async () => {
    const mockJournal = {
      id: 'journal-uuid-999',
      status: 'POSTED',
      currency: 'NGN',
      accountingUnit: 'LAGOS_BRANCH',
      description: 'Pilot Wallet Funding',
      lines: [
        { id: 'line-1', accountId: 'a', direction: 'DEBIT', amountMinor: '100' },
        { id: 'line-2', accountId: 'b', direction: 'CREDIT', amountMinor: '100' },
      ],
    };
    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(DASHBOARD_FETCH_STUB)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(mockJournal);

    const { getByText, getByPlaceholderText, findByText, container } = render(<App />);
    fireEvent.click(getByText('Accounting records'));
    fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
      target: { value: 'journal-uuid-999' },
    });
    fireEvent.click(getByText("Open an entry from the list above to see it here."));
    expect(await findByText('Reverse this entry')).toBeTruthy();
    const steps = container.querySelector('[aria-label="Two distinct service steps"]');
    expect(steps?.textContent).toMatch(/1 · Decision/);
    expect(steps?.textContent).toMatch(/Independent approval of matching payload/);
    expect(steps?.textContent).toMatch(/2 · Execution/);
    expect(steps?.textContent).toMatch(/Approved reversal consumed atomically/);
    expect(container.textContent).toMatch(/Independent approval stage/);
    expect(container.textContent).toMatch(/The maker is refused/);
  });
});

test('F11 executed reversal keeps both journals inspectable in a recorded card', async () => {
  const mockJournal = {
    id: 'journal-uuid-999',
    status: 'POSTED',
    currency: 'NGN',
    accountingUnit: 'LAGOS_BRANCH',
    description: 'Pilot Wallet Funding',
    lines: [
      { id: 'line-1', accountId: 'a', direction: 'DEBIT', amountMinor: '50000' },
      { id: 'line-2', accountId: 'b', direction: 'CREDIT', amountMinor: '50000' },
    ],
  };
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce(DASHBOARD_FETCH_STUB)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(mockJournal)
    .mockResolvedValueOnce(mockJournal);
  (ApiClient.post as jest.Mock).mockImplementation((_url: string, body: any) =>
    Promise.resolve({
      ...mockJournal,
      id: 'reversal-uuid',
      idempotencyKey: body.idempotencyKey,
      reversalOfJournalId: 'journal-uuid-999',
      lines: [
        { id: 'line-3', accountId: 'b', direction: 'DEBIT', amountMinor: '50000' },
        { id: 'line-4', accountId: 'a', direction: 'CREDIT', amountMinor: '50000' },
      ],
    }),
  );
  const { getByText, getByPlaceholderText, findByText, findByTestId } = render(<App />);
  fireEvent.click(getByText('Accounting records'));
  fireEvent.change(getByPlaceholderText('e.g. ecd61345-...'), {
    target: { value: 'journal-uuid-999' },
  });
  fireEvent.click(getByText("Open an entry from the list above to see it here."));
  expect(await findByText('Reverse this entry')).toBeTruthy();
  fireEvent.change(getByPlaceholderText('For example: the same payment was recorded twice'), {
    target: { value: 'Verified accounting correction' },
  });
  fireEvent.change(getByPlaceholderText('e.g. 3f2c1a00-... (from the approved reversal request)'), {
    target: { value: 'approval-uuid-1' },
  });
  fireEvent.click(getByText('Reverse this entry'));
  fireEvent.click(getByText("Yes, reverse it"));
  expect(await findByTestId('reversal-recorded')).toBeTruthy();
  expect(getByText('This corrects the books only')).toBeTruthy();
  expect(getByText('Open the first entry')).toBeTruthy();
});

describe('F07 ledger record search truthful states', () => {
  const searchResponse = (items: unknown[]) => ({
    items,
    total: items.length,
    hasMore: false,
    limit: 50,
    offset: 0,
    range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-31T00:00:00.000Z' },
    scope: { mode: 'PLATFORM', institutionIds: [], platformFunctionGranted: true },
    supportedReferenceForms: [],
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockEligibility();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'synthetic-token',
      sessionId: 'controller-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:back-office-controller',
        sessionId: 'controller-sess',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: ['ledger.view', 'transaction.view', 'privileged:execute'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
  });

  test('malformed search response is an error with retry, never an empty result', async () => {
    let malformed = true;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('finance-operations/ledger/journals'))
        return Promise.resolve(malformed ? { items: [{ id: 'x' }], total: 1 } : searchResponse([]));
      if (path === '/ledger/accounts') return Promise.resolve([]);
      return Promise.resolve(DASHBOARD_FETCH_STUB);
    });
    const { getByText, getByTestId, findByTestId, queryByTestId } = render(<App />);
    fireEvent.click(getByText('Accounting records'));
    fireEvent.click(getByTestId('ledger-record-search-submit'));
    expect(await findByTestId('ledger-record-error')).toBeTruthy();
    expect(queryByTestId('ledger-record-empty')).toBeNull();
    malformed = false;
    fireEvent.click(getByText('Try again'));
    expect(await findByTestId('ledger-record-empty')).toBeTruthy();
    expect(getByText(/Check the reference and the dates\./i)).toBeTruthy();
  });

  test('reversed posted date range is validation and sends no search', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      Promise.resolve(path === '/ledger/accounts' ? [] : DASHBOARD_FETCH_STUB),
    );
    const { getByText, getByTestId, findByText } = render(<App />);
    fireEvent.click(getByText('Accounting records'));
    fireEvent.change(getByTestId('ledger-record-from'), { target: { value: '2026-02-01' } });
    fireEvent.change(getByTestId('ledger-record-to'), { target: { value: '2026-01-01' } });
    fireEvent.click(getByTestId('ledger-record-search-submit'));
    expect(await findByText(/From date must be on or before posted to/)).toBeTruthy();
    expect(
      (ApiClient.get as jest.Mock).mock.calls.some(([path]) =>
        String(path).includes('finance-operations/ledger/journals'),
      ),
    ).toBe(false);
  });
});
