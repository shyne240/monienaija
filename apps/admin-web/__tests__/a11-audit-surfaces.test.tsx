/** @jest-environment jsdom */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { AuditInspectionScreen } from '../src/screens/authenticated/AuditInspectionScreen';
import { AuditTrailScreen } from '../src/screens/authenticated/AuditTrailScreen';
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
 * Arena 11A Group 2.2/2.3 — audit surfaces.
 *
 * 2.2 Measured defect: `limit=25` returned 1,081 rows (total correct) and the console rejected the
 *     oversized response, rendering nothing; results/detail survived an empty or failed search; a
 *     late response could land on a newer search.
 * 2.3 Measured defect: a journal reference typed into Entity ID reached a uuid column and failed as
 *     a 500 with no guidance.
 */

const row = (index: number) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  occurredAt: `2026-11-29T0${index % 10}:00:00.000Z`,
  actor: `actor-${index}`,
  action: 'a11.fixture.action',
  entityType: 'A11_SYNTHETIC_AUDIT',
  entityId: `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`,
  outcome: 'RECORDED',
  institutionId: null,
});

const pageOf = (rows: ReturnType<typeof row>[], total = rows.length, limit = 25) => ({
  data: rows,
  total,
  page: 1,
  limit,
  totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  accessMode: 'READ_ONLY',
  excludedCategories: ['CUSTOMER_PREFERENCE'],
});

const detailOf = (id: string) => ({
  event: { ...row(1), id, correlationId: null },
  approvalHistory: [],
  relatedEvents: [],
  accessMode: 'READ_ONLY',
  approvalHistoryComplete: true,
  excludedCategories: [],
});

function session(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    sessionId: 's',
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: 's',
      audience: 'workforce-admin',
      roles: ['FINANCE_AUDITOR'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    } as never,
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  session(['audit.view', 'audit.search']);
});

describe('audit inspection paging (Group 2.2)', () => {
  test('renders the 25 rows a limit=25 page carries and the true total', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      pageOf(
        Array.from({ length: 25 }, (_, i) => row(i)),
        1081,
      ),
    );
    render(<AuditInspectionScreen />);
    const results = await screen.findByTestId('a4-audit-results');
    expect(results.getAttribute('data-row-count')).toBe('25');
    expect(results.getAttribute('data-total')).toBe('1081');
    expect(results.textContent).toContain('Showing 25 of 1081 records');
    const request = (ApiClient.get as jest.Mock).mock.calls[0][0] as string;
    expect(request).toContain('limit=25');
  });

  test('rejects a response that returns more rows than it was asked for', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      pageOf(
        Array.from({ length: 40 }, (_, i) => row(i)),
        1081,
      ),
    );
    render(<AuditInspectionScreen />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The answer could not be read, so nothing is shown. This does not mean nothing was found.");
    expect(screen.queryByTestId('a4-audit-results')).toBeNull();
  });

  test('rejects a page whose total/totalPages are internally inconsistent', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      ...pageOf([row(1)], 1081),
      totalPages: 1,
    });
    render(<AuditInspectionScreen />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The answer could not be read, so nothing is shown. This does not mean nothing was found.");
  });

  test('an empty search clears previous rows and the previous detail', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/internal/audit/inspection/')) return Promise.resolve(detailOf(row(1).id));
      if (path.includes('correlationId=A11-TRACE')) return Promise.resolve(pageOf([row(1)], 1));
      return Promise.resolve(pageOf([], 0));
    });
    render(<AuditInspectionScreen />);
    await screen.findByTestId('a4-audit-results');
    fireEvent.change(screen.getByLabelText("Request number"), { target: { value: 'A11-TRACE' } });
    fireEvent.click(screen.getByRole('button', { name: "Search" }));
    await waitFor(() =>
      expect(screen.getByTestId('a4-audit-results').getAttribute('data-row-count')).toBe('1'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByTestId('a4-audit-detail')).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Request number"), { target: { value: 'A11-NOTHING' } });
    fireEvent.click(screen.getByRole('button', { name: "Search" }));

    await waitFor(() => {
      expect(screen.queryByTestId('a4-audit-detail')).toBeNull();
      expect(screen.getByTestId('a4-audit-results').getAttribute('data-row-count')).toBe('0');
    });
    expect(screen.getByText('Nothing found. Try other dates or a different person.')).toBeTruthy();
  });

  test('a failed search shows the refusal and clears previous results and detail', async () => {
    let fail = false;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/internal/audit/inspection/')) return Promise.resolve(detailOf(row(1).id));
      if (fail) return Promise.reject(new ApiError('Bad Request', 400));
      return Promise.resolve(pageOf([row(1)], 1));
    });
    render(<AuditInspectionScreen />);
    await screen.findByTestId('a4-audit-results');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByTestId('a4-audit-detail')).toBeTruthy();

    fail = true;
    fireEvent.change(screen.getByLabelText('institution'), { target: { value: 'not-a-uuid' } });
    fireEvent.click(screen.getByRole('button', { name: "Search" }));

    await waitFor(() => expect(screen.queryByTestId('a4-audit-results')).toBeNull());
    expect(screen.queryByTestId('a4-audit-detail')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('rejected as invalid');
  });

  test('a late response cannot replace the newer search', async () => {
    let resolveSlow!: (value: unknown) => void;
    const slow = new Promise((resolve) => {
      resolveSlow = resolve;
    });
    let call = 0;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      // Detail reads are not this test's subject; only the list read is sequenced.
      if (path.includes('/internal/audit/inspection/')) return Promise.resolve(detailOf(row(2).id));
      call += 1;
      // The mount read is held; later reads (the newer search) answer immediately.
      if (call === 1) return slow;
      return Promise.resolve(pageOf([row(2)], 1));
    });
    render(<AuditInspectionScreen />);
    // Wait until the mount read is in flight, then run a newer search while it is still pending —
    // exactly what pressing Enter in a filter field does while the first read is loading.
    await waitFor(() => expect(call).toBe(1));
    fireEvent.change(screen.getByLabelText("Request number"), { target: { value: 'A11-NEWER' } });
    fireEvent.submit(screen.getByLabelText("Request number").closest('form') as HTMLFormElement);
    await waitFor(() =>
      expect(screen.getByTestId('a4-audit-results').getAttribute('data-row-count')).toBe('1'),
    );
    expect(screen.getByTestId('a4-audit-applied-filters').textContent).toContain('A11-NEWER');

    // The first (superseded) response finally arrives with different rows.
    await act(async () => {
      resolveSlow(
        pageOf(
          Array.from({ length: 25 }, (_, i) => row(i)),
          999,
        ),
      );
      // Flush the superseded promise's continuation instead of racing it on a wall clock.
      await slow;
    });

    const results = screen.getByTestId('a4-audit-results');
    expect(results.getAttribute('data-total')).toBe('1');
    expect(results.getAttribute('data-row-count')).toBe('1');
    expect(screen.getByTestId('a4-audit-applied-filters').textContent).toContain('A11-NEWER');
  });
});

describe('audit events entity id validation (Group 2.3)', () => {
  test('refuses a journal reference in Entity ID without calling the API', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue([]);
    render(<AuditTrailScreen />);
    fireEvent.change(screen.getByLabelText("Record number (optional)"), {
      target: { value: 'A11-CORRECTION-001' },
    });
    fireEvent.click(screen.getByRole('button', { name: "This has to be a long system number. For any other reference, use Reference." }));
    const alert = await screen.findByTestId('audit-events-error');
    expect(alert.textContent).toContain("This has to be a long system number. For any other reference, use Reference.");
    expect(alert.textContent).toContain("Request number");
    expect(ApiClient.get).not.toHaveBeenCalled();
  });

  test('a legitimate UUID entity search still reaches the API', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue([
      {
        id: 'evt-1',
        entityType: 'A11_SYNTHETIC_AUDIT',
        entityId: '11111111-1111-4111-8111-111111111111',
        action: 'a11.fixture.action',
        actor: 'actor-1',
        occurredAt: '2026-11-29T00:00:00.000Z',
      },
    ]);
    render(<AuditTrailScreen />);
    fireEvent.change(screen.getByLabelText("Record number (optional)"), {
      target: { value: '11111111-1111-4111-8111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    const path = (ApiClient.get as jest.Mock).mock.calls[0][0] as string;
    expect(path).toContain('entityId=11111111-1111-4111-8111-111111111111');
    expect(screen.queryByTestId('audit-events-error')).toBeNull();
  });

  test('a legitimate correlation search still reaches the API', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue([]);
    render(<AuditTrailScreen />);
    fireEvent.change(screen.getByLabelText("Reference (optional)"), {
      target: { value: 'A11-TRACE-SINGLE-001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());
    expect((ApiClient.get as jest.Mock).mock.calls[0][0]).toContain(
      'correlationId=A11-TRACE-SINGLE-001',
    );
    expect(screen.queryByTestId('audit-events-error')).toBeNull();
  });

  test('the server refusal is shown verbatim when the API rejects a search', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(
      new ApiError(
        'entityId must be a UUID resource identifier. Journal, statement and other business references are not entity IDs — search them under Correlation ID.',
        400,
      ),
    );
    render(<AuditTrailScreen />);
    fireEvent.change(screen.getByLabelText("Record number (optional)"), {
      target: { value: '11111111-1111-4111-8111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const alert = await screen.findByTestId('audit-events-error');
    expect(alert.textContent).toContain('search them under Correlation ID');
  });
});

describe('Administration batch 3 audit states (W06/W07)', () => {
  test('W06 local validation is not labelled a failed search and offers no retry', async () => {
    render(<AuditTrailScreen />);
    fireEvent.change(screen.getByLabelText("Record number (optional)"), {
      target: { value: 'not-a-uuid' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const alert = await screen.findByTestId('audit-events-error');
    expect(alert.textContent).toContain('one problem to fix');
    expect(alert.textContent).not.toContain("The search did not work");
    expect(screen.queryByRole('button', { name: 'Search again' })).toBeNull();
    expect(ApiClient.get).not.toHaveBeenCalled();
  });

  test('W06 a failed search can be retried and then reports a truthful empty', async () => {
    (ApiClient.get as jest.Mock)
      .mockRejectedValueOnce(new Error('audit store unavailable'))
      .mockResolvedValueOnce([]);
    render(<AuditTrailScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText("The search did not work")).toBeTruthy();
    expect(screen.queryByText(/Nothing yet returned/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Search again' }));
    expect(await screen.findByText('Nothing yet returned for this search')).toBeTruthy();
    expect(screen.getByText(/Nothing matches\. Try something else, or clear the boxes\./i)).toBeTruthy();
  });

  test('W07 a page without excluded categories is unverified, not empty', async () => {
    const { excludedCategories: _omitted, ...malformed } = pageOf([]);
    (ApiClient.get as jest.Mock).mockResolvedValue(malformed);
    render(<AuditInspectionScreen />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("The answer could not be read, so nothing is shown. This does not mean nothing was found.");
    expect(screen.queryByText('Nothing found. Try other dates or a different person.')).toBeNull();
    expect(screen.queryByTestId('a4-audit-no-results')).toBeNull();
  });

  test('W07 detail without approval history is not displayed', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.includes('/internal/audit/inspection/'))
        return Promise.resolve({ event: row(1), relatedEvents: [] });
      return Promise.resolve(pageOf([row(1)]));
    });
    render(<AuditInspectionScreen />);
    await screen.findByText('actor-1');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('did not match the selected record');
    expect(screen.queryByText('Approvals')).toBeNull();
  });
});
