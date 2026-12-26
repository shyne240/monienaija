/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { SettlementReportReconciliationPanel } from '../src/screens/authenticated/SettlementReportReconciliationPanel';


jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const INSTITUTION_ID = '22222222-2222-4222-8222-222222222222';

const IMPORT_SUMMARY = {
  id: '44444444-4444-4444-8444-444444444444',
  scope: 'INSTITUTION',
  institutionId: INSTITUTION_ID,
  institutionCode: 'GF_NAMEONLY',
  providerKey: 'MONNIFY',
  reportType: 'COLLECTIONS',
  fileFormat: 'JSON',
  verificationStatus: 'VERIFIED_OFFICIAL_API_JSON',
  statementDestination: 'UNSPECIFIED',
  maskedStatementAccount: null,
  sourceFilename: 'monnify-wide-900.json',
  contentSha256: 'b'.repeat(64),
  byteLength: 4096,
  currency: 'NGN',
  periodStart: '2026-11-26T08:00:00.000Z',
  periodEnd: '2026-11-26T11:00:00.000Z',
  totalRows: 900,
  validRows: 900,
  rejectedRows: 0,
  grossTotalMinor: '90000000',
  providerFeeTotalMinor: '1350000',
  netTotalMinor: '88650000',
  importedBy: 'synth-finance-preparer',
  importerNote: null,
  importedAt: '2026-11-26T12:00:00.000Z',
};

/**
 * Two institutions, the second deliberately without a display name — the shape that used to render
 * as a bare code (or a dangling "CODE — ") in the scope selector.
 */
const OVERVIEW = {
  capabilities: {
    canView: true,
    canImportAndPropose: true,
    canReview: false,
    mfaVerified: true,
    hasPlatformAuthority: true,
    assignedInstitutionIds: [INSTITUTION_ID],
  },
  selectableInstitutions: [
    {
      id: INSTITUTION_ID,
      code: 'GF_NAMEONLY',
      displayName: '',
      legalName: 'Governed Institution NAMEONLY Limited',
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      code: 'GF_DISPLAY',
      displayName: 'Kano Partner MFB',
    },
  ],
  formatDescriptors: [
    {
      providerKey: 'MONNIFY',
      providerDisplayName: 'Monnify',
      reportType: 'COLLECTIONS',
      fileFormat: 'JSON',
      supported: true,
      verificationStatus: 'VERIFIED_OFFICIAL_API_JSON',
      adapterSpecProvenance: 'SYNTHETIC_ADAPTER_SPEC',
      documentedSource: 'Monnify API GET /api/v1/merchant/transactions/search',
      missingSampleNeeded: null,
      note: 'Verified against official Monnify API JSON.',
    },
  ],
  summary: {
    importsCount: 0,
    unverifiedFormatImportsCount: 0,
    matchedTransactionsCount: 0,
    exceptionTransactionsCount: 0,
    pendingTransactionReviewsCount: 0,
    reconciledSettlementsCount: 0,
    openSettlementBreaksCount: 0,
    pendingSettlementReviewsCount: 0,
    openReturnDisputeCasesCount: 0,
    reconciledReturnDisputeCasesCount: 0,
    pendingReturnDisputeReviewsCount: 0,
  },
};

/** 30 accepted rows with real timestamps, plus 20 rejected rows. Both exceed the 12-row window. */
function buildPreview() {
  const sampleValidRows = Array.from({ length: 30 }, (_, i) => ({
    rowNumber: i + 1,
    direction: 'INBOUND',
    providerTransactionReference: `MNFY|SYNTH|${String(i + 1).padStart(3, '0')}`,
    platformReference: `MNJ-PAY-SYNTH-${String(i + 1).padStart(3, '0')}`,
    settlementReference: 'SET-SYNTH-ONLY',
    nipSessionId: null,
    grossAmountMinor: '1000000',
    providerFeeMinor: '1500',
    netAmountMinor: '985000',
    providerStatus: 'PAID',
    occurredAt: new Date(Date.UTC(2026, 10, 26, 9, i)).toISOString(),
    maskedAccount: '••••6789',
    predictedStatus: i % 5 === 0 ? 'MISSING_INTERNAL' : 'MATCHED',
    requiresFinanceReview: i % 5 === 0,
    internalMerchantSettlementMinor: null,
    internalPlatformFeeMinor: null,
    internalCustomerCreditMinor: null,
    ambiguousCandidatesCount: 0,
    explanation: 'Synthetic preview row.',
  }));

  const rejectedRows = Array.from({ length: 20 }, (_, i) => ({
    rowNumber: 100 + i,
    reasonCode: 'DUPLICATE_ROW_IN_FILE',
    message: `Synthetic duplicate row ${100 + i}.`,
    sanitizedPreview: {},
  }));

  return {
    providerKey: 'MONNIFY',
    reportType: 'COLLECTIONS',
    fileFormat: 'JSON',
    scope: 'INSTITUTION',
    institutionId: INSTITUTION_ID,
    fileName: 'monnify-synthetic-30-rows.json',
    contentSha256: 'a'.repeat(64),
    alreadyImportedFileId: null,
    verificationStatus: 'VERIFIED_OFFICIAL_API_JSON',
    verificationNote: 'Verified against official Monnify API JSON schemas.',
    missingSampleNeeded: null,
    currency: 'NGN',
    detectedMaskedAccount: '••••6789',
    totalRows: 50,
    validRowsCount: 30,
    rejectedRowsCount: 20,
    intraFileDuplicateRowsCount: 20,
    priorImportDuplicateRowsCount: 0,
    grossTotalMinor: '30000000',
    providerFeeTotalMinor: '45000',
    netTotalMinor: '29550000',
    financeReviewRowsCount: 6,
    internalMerchantSettlementTotalMinor: '0',
    internalPlatformFeeTotalMinor: '0',
    internalCustomerCreditTotalMinor: '0',
    predictedCounts: { MATCHED: 24, MISSING_INTERNAL: 6 },
    // The report states its own coverage: 09:00 → 09:29 on 2026-11-26.
    reportCoverage: {
      status: 'RANGE',
      start: '2026-11-26T09:00:00.000Z',
      end: '2026-11-26T09:29:00.000Z',
      observedRowCount: 30,
      reason: null,
    },
    previewLimits: {
      sampleValidRowsReturned: 30,
      sampleValidRowsEvaluated: 30,
      sampleValidRowsCap: 200,
      rejectedRowsReturned: 20,
      rejectedRowsTotal: 20,
      rejectedRowsCap: 100,
    },
    sampleValidRows,
    rejectedRows,
  };
}

describe('Settlement report preview — period, institution name, and rows beyond 12', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      sessionId: 'sess-synth',
      principal: {
        principalId: 'synth-finance-preparer',
        sessionId: 'sess-synth',
        type: 'OPERATOR',
        roles: ['FINANCE_PREPARER'],
        scopes: ['ledger.view', 'finance.prepare', 'reconciliation.view'],
        assuranceLevel: 'MFA',
        customerAccess: 'NONE',
        readOnlyPrincipal: false,
      } as never,
    });

    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/settlement-reconciliation/overview')) return Promise.resolve(OVERVIEW);
      if (path.includes('/settlement-reconciliation/imports')) return Promise.resolve({ items: [] });
      if (path.includes('/settlement-reconciliation/transaction-matches'))
        return Promise.resolve({ items: [] });
      if (path.includes('/settlement-reconciliation/settlement-batches'))
        return Promise.resolve({ items: [] });
      if (path.includes('/settlement-reconciliation/return-dispute-cases'))
        return Promise.resolve({ items: [] });
      return Promise.resolve({ items: [] });
    });

    (ApiClient.post as jest.Mock).mockResolvedValue(buildPreview());
  });

  const openPanel = async () => {
    render(<SettlementReportReconciliationPanel initialInstitutionId={INSTITUTION_ID} />);
    await screen.findByTestId('settlement-report-reconciliation-panel');
  };

  const runPreview = async () => {
    await waitFor(() => expect(screen.getByTestId('sr-report-content-textarea')).toBeTruthy());
    fireEvent.change(screen.getByTestId('sr-report-content-textarea'), {
      target: { value: '{"transactions":[{"transactionReference":"MNFY|SYNTH|001"}]}' },
    });
    fireEvent.click(screen.getByTestId('sr-preview-btn'));
    await screen.findByTestId('sr-report-coverage');
  };

  it('shows the report’s own coverage separately from the requested window', async () => {
    await openPanel();
    await runPreview();

    const coverage = screen.getByTestId('sr-report-coverage-value');
    expect(coverage.textContent).toContain('2026-11-26 09:00 UTC');
    expect(coverage.textContent).toContain('2026-11-26 09:29 UTC');

    // The requested window is shown as its own field, not conflated with coverage.
    expect(screen.getByTestId('sr-requested-window').textContent).toMatch(/No dates chosen/);
    expect(screen.getByTestId('sr-report-coverage-basis').textContent).toMatch(
      /From 30 dated lines in this report\./i,
    );
  });

  it('compares coverage against a requested window and flags a mismatch', async () => {
    await openPanel();

    // Choose dates that start after the report begins, in any time zone the staff member is in.
    fireEvent.change(screen.getByLabelText(/^From \(optional\)/), {
      target: { value: '2026-11-27T09:15' },
    });
    await runPreview();

    expect(screen.getByTestId('sr-requested-window').textContent).toMatch(/^2026-11-27 .* to any date$/);
    expect(screen.getByTestId('sr-coverage-comparison').textContent).toMatch(
      /Report starts before the requested window/,
    );
  });

  it('says plainly when the report states no period instead of echoing the request', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({
      ...buildPreview(),
      reportCoverage: {
        status: 'UNAVAILABLE',
        start: null,
        end: null,
        observedRowCount: 0,
        reason: 'This report carries no per-row timestamp.',
      },
    });

    await openPanel();
    fireEvent.change(screen.getByLabelText(/^From \(optional\)/), {
      target: { value: '2026-11-26T09:15' },
    });
    await runPreview();

    expect(screen.getByTestId('sr-report-coverage-value').textContent).toMatch(
      /The report does not say/,
    );
    expect(screen.getByTestId('sr-coverage-comparison').textContent).toMatch(
      /report states no period to compare it against/i,
    );
  });

  it('renders readable institution names in the selector, falling back to the legal name', async () => {
    await openPanel();

    const nameOnly = screen.getByTestId(`sr-institution-option-${INSTITUTION_ID}`);
    expect(nameOnly.textContent).toBe(
      'Governed Institution NAMEONLY Limited (GF_NAMEONLY)',
    );
    expect(nameOnly.textContent).not.toMatch(/—\s*$/);

    const display = screen.getByTestId('sr-institution-option-33333333-3333-4333-8333-333333333333');
    expect(display.textContent).toBe('Kano Partner MFB (GF_DISPLAY)');

    // The selected scope is confirmed in words, with the fallback explained.
    const summary = screen.getByTestId('sr-selected-institution');
    expect(summary.textContent).toContain('Governed Institution NAMEONLY Limited');
    expect(screen.getByTestId('sr-institution-fallback-hint').textContent).toMatch(
      /registered legal name/i,
    );
  });

  it('lets staff reach accepted rows beyond the first 12', async () => {
    await openPanel();
    await runPreview();

    const table = screen.getByTestId('sr-preview-rows-table');
    // Window starts at 12 of 30.
    expect(screen.getByTestId('sr-preview-row-window-count').textContent).toBe(
      'Showing rows 1–12 of 30.',
    );
    expect(within(table).getByText('MNFY|SYNTH|001')).toBeTruthy();
    expect(within(table).queryByText('MNFY|SYNTH|030')).toBeNull();

    fireEvent.click(screen.getByTestId('sr-preview-row-window-next'));
    expect(screen.getByTestId('sr-preview-row-window-count').textContent).toBe(
      'Showing rows 13–24 of 30.',
    );
    expect(within(table).getByText('MNFY|SYNTH|013')).toBeTruthy();

    fireEvent.click(screen.getByTestId('sr-preview-row-window-next'));
    expect(screen.getByTestId('sr-preview-row-window-count').textContent).toBe(
      'Showing rows 25–30 of 30.',
    );
    // Row 30 — previously unreachable — is now visible.
    expect(within(table).getByText('MNFY|SYNTH|030')).toBeTruthy();
    expect((screen.getByTestId('sr-preview-row-window-next') as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('lets staff raise the page size to see every row at once', async () => {
    await openPanel();
    await runPreview();

    fireEvent.change(screen.getByTestId('sr-preview-row-window-size'), { target: { value: '50' } });

    expect(screen.getByTestId('sr-preview-row-window-count').textContent).toBe(
      "Showing all 30.",
    );
    expect(within(screen.getByTestId('sr-preview-rows-table')).getByText('MNFY|SYNTH|030')).toBeTruthy();
  });

  it('lets staff reach rejected rows beyond the first 12', async () => {
    await openPanel();
    await runPreview();

    expect(screen.getByTestId('sr-rejected-row-window-count').textContent).toBe(
      'Showing rows 1–12 of 20.',
    );
    fireEvent.click(screen.getByTestId('sr-rejected-row-window-next'));
    expect(screen.getByTestId('sr-rejected-row-window-count').textContent).toBe(
      'Showing rows 13–20 of 20.',
    );
    const rejected = screen.getByTestId('sr-rejected-rows-table');
    expect(within(rejected).getByText('Synthetic duplicate row 119.')).toBeTruthy();
  });

  it('states the server-side sample cap explicitly when the payload was capped', async () => {
    const preview = buildPreview();
    // Simulate the endpoint evaluating 260 rows but returning its 200-row ceiling.
    (ApiClient.post as jest.Mock).mockResolvedValue({
      ...preview,
      sampleValidRows: preview.sampleValidRows,
      previewLimits: {
        sampleValidRowsReturned: 200,
        sampleValidRowsEvaluated: 260,
        sampleValidRowsCap: 200,
        rejectedRowsReturned: 20,
        rejectedRowsTotal: 20,
        rejectedRowsCap: 100,
      },
    });

    await openPanel();
    await runPreview();

    const cap = screen.getByTestId('sr-preview-sample-cap');
    expect(cap.textContent).toMatch(/This shows at most 200 lines as a sample\./i);
    expect(cap.textContent).toMatch(/All 260 good lines are in the totals above/);
    expect(cap.textContent).toMatch(/can be listed here\. Save the report to see up to 500 lines\./i);
  });

  it('states the rejected-row limit when the payload was capped there too', async () => {
    const preview = buildPreview();
    (ApiClient.post as jest.Mock).mockResolvedValue({
      ...preview,
      previewLimits: {
        sampleValidRowsReturned: 30,
        sampleValidRowsEvaluated: 30,
        sampleValidRowsCap: 200,
        rejectedRowsReturned: 100,
        rejectedRowsTotal: 260,
        rejectedRowsCap: 100,
      },
    });

    await openPanel();
    await runPreview();

    const cap = screen.getByTestId('sr-rejected-cap');
    expect(cap.textContent).toMatch(/This shows at most 100 rejected rows\./i);
    expect(cap.textContent).toMatch(/260 were rejected in this file/);
  });

  it('preview remains non-mutating: no write method is ever called', async () => {
    await openPanel();
    await runPreview();
    fireEvent.click(screen.getByTestId('sr-preview-row-window-next'));

    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect((ApiClient.post as jest.Mock).mock.calls[0][0]).toContain('/imports/preview');
    expect(ApiClient.put).not.toHaveBeenCalled();
    expect(ApiClient.patch).not.toHaveBeenCalled();
    expect(ApiClient.delete).not.toHaveBeenCalled();
  });

  it('states the import-detail row ceiling when the read was capped', async () => {
    // The import detail caps at 500 rows per read. A 900-valid-row import must say so rather than
    // paging into rows the payload never contained.
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/settlement-reconciliation/overview')) return Promise.resolve(OVERVIEW);
      if (path.includes('/settlement-reconciliation/imports')) {
        // A single import detail read: /imports/<id>
        if (/\/imports\/[0-9a-f-]{8,}$/.test(path)) {
          return Promise.resolve({
            ...IMPORT_SUMMARY,
            validRows: 900,
            rows: Array.from({ length: 500 }, (_, i) => ({
              id: `row-${i}`,
              rowNumber: i + 1,
              direction: 'INBOUND',
              providerTransactionReference: `MNFY|IMP|${String(i + 1).padStart(3, '0')}`,
              platformReference: null,
              paymentReference: null,
              settlementReference: null,
              payoutReference: null,
              nipSessionId: null,
              refundOrDisputeReference: null,
              currency: 'NGN',
              grossAmountMinor: '100000',
              providerFeeMinor: '1500',
              netAmountMinor: '98500',
              runningBalanceAfterMinor: null,
              providerStatus: 'PAID',
              occurredAt: '2026-11-26T09:00:00.000Z',
              settledAt: null,
              maskedCounterpartyAccount: null,
              maskedDestinationAccount: '••••6789',
              counterpartyBankCode: null,
              narration: null,
            })),
            rejectedRows: [],
          });
        }
        return Promise.resolve({ items: [IMPORT_SUMMARY] });
      }
      return Promise.resolve({ items: [] });
    });

    await openPanel();
    // The panel loads its list from an effect; wait for that call to be made and settle.
    await waitFor(() =>
      expect((ApiClient.get as jest.Mock).mock.calls.some((c) => String(c[0]).includes('/imports'))).toBe(
        true,
      ),
    );
    // Open the capped import from the list.
    const inspect = await screen.findByRole('button', { name: "Open" });
    fireEvent.click(inspect);
    await screen.findByTestId('sr-import-rows-cap');

    const cap = screen.getByTestId('sr-import-rows-cap');
    expect(cap.textContent).toMatch(/Only the first 500 can be shown/);
    expect(cap.textContent).toMatch(/400 of 900 cannot be shown here/);
    expect(cap.textContent).not.toMatch(/NaN/);

    // The window still spans only what was returned.
    expect(screen.getByTestId('sr-import-row-window-count').textContent).toBe(
      'Showing rows 1–12 of 500.',
    );
  });

  it('lets staff reach unmatched rows beyond the first 12', async () => {
    const matches = Array.from({ length: 30 }, (_, i) => ({
      id: `match-${i}`,
      scope: 'INSTITUTION',
      institutionId: INSTITUTION_ID,
      institutionCode: 'GF_NAMEONLY',
      matchStatus: i % 3 === 0 ? 'MATCHED' : 'MISSING_INTERNAL',
      providerReference: `MNFY|TX|${String(i + 1).padStart(3, '0')}`,
      createdAt: '2026-11-26T10:00:00.000Z',
    }));

    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/settlement-reconciliation/overview')) return Promise.resolve(OVERVIEW);
      if (path.includes('/settlement-reconciliation/transaction-matches')) {
        return Promise.resolve({ items: matches, total: 30, limit: 300, truncated: false });
      }
      return Promise.resolve({ items: [] });
    });

    render(<SettlementReportReconciliationPanel initialInstitutionId={INSTITUTION_ID} />);
    await screen.findByTestId('settlement-report-reconciliation-panel');
    fireEvent.click(await screen.findByRole('button', { name: '2. Match transactions' }));

    const table = await screen.findByTestId('sr-tx-matches-table');
    expect(screen.getByTestId('sr-tx-row-window-count').textContent).toBe(
      'Showing rows 1–12 of 30.',
    );
    expect(within(table).queryByText('MNFY|TX|030')).toBeNull();

    fireEvent.click(screen.getByTestId('sr-tx-row-window-next'));
    fireEvent.click(screen.getByTestId('sr-tx-row-window-next'));
    expect(screen.getByTestId('sr-tx-row-window-count').textContent).toBe(
      'Showing rows 25–30 of 30.',
    );
    // The last unmatched row is reachable, past the old 12-row horizon.
    expect(within(table).getByText('MNFY|TX|030')).toBeTruthy();
  });

  it('states the match-read ceiling when the server holds more than it returns', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/settlement-reconciliation/overview')) return Promise.resolve(OVERVIEW);
      if (path.includes('/settlement-reconciliation/transaction-matches')) {
        return Promise.resolve({
          items: [
            {
              id: 'match-0',
              scope: 'INSTITUTION',
              institutionId: INSTITUTION_ID,
              institutionCode: 'GF_NAMEONLY',
              matchStatus: 'MISSING_INTERNAL',
              providerReference: 'MNFY|TX|001',
              createdAt: '2026-11-26T10:00:00.000Z',
            },
          ],
          total: 512,
          limit: 300,
          truncated: true,
        });
      }
      return Promise.resolve({ items: [] });
    });

    render(<SettlementReportReconciliationPanel initialInstitutionId={INSTITUTION_ID} />);
    await screen.findByTestId('settlement-report-reconciliation-panel');
    fireEvent.click(await screen.findByRole('button', { name: '2. Match transactions' }));

    const cap = await screen.findByTestId('sr-tx-read-cap');
    expect(cap.textContent).toMatch(/returns at most 300 matches/);
    expect(cap.textContent).toMatch(/512 match this\s+filter/);
    expect(cap.textContent).not.toMatch(/NaN/);
  });

  it('offers only the institutions the server authorized for this principal', async () => {
    await openPanel();

    const options = within(screen.getByTestId('sr-institution-select')).getAllByRole('option');
    // Scope is not widened client-side: the platform option plus exactly the two institutions the
    // server returned for this principal — no third-party institution is discoverable here.
    expect(options.map((o) => o.textContent)).toEqual([
      "Everything",
      'Governed Institution NAMEONLY Limited (GF_NAMEONLY)',
      'Kano Partner MFB (GF_DISPLAY)',
    ]);
  });
});
