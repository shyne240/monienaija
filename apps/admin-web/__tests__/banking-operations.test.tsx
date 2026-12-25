import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../src/App';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  };
});

const api = ApiClient as unknown as { get: jest.Mock; post: jest.Mock };

/**
 * Banking operations workspace.
 *
 * The assertions are about what the screen refuses to claim, not just what it renders. A readiness
 * screen that quietly shows a green badge for a provider nobody approved would be the most damaging
 * possible defect here, because an operator would act on it.
 */
describe('Admin Web banking operations workspace', () => {
  function signIn(
    scopes = [
      'reconciliation.view',
      'banking.provider.view',
      'banking.reconciliation.run',
      'banking.reconciliation.resolve',
    ],
  ) {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'banking-bearer',
      sessionId: 'banking-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:banking-ops',
        sessionId: 'banking-sess',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes,
      } as never,
    } as never);
  }

  async function openWorkspace() {
    render(<App />);
    fireEvent.click(await screen.findByText('Bank transfers'));
    return screen.findByRole('heading', { name: /Bank transfers/i });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    signIn();
    // Default: nothing registered.
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      return Promise.reject(new Error(`unexpected GET ${endpoint}`));
    });
  });

  it('shows no readiness until an institution is loaded', async () => {
    await openWorkspace();
    expect(screen.getByText(/Load an institution to see Providers/i)).toBeTruthy();
    // Crucially: no account numbers, no balances, no invented readiness.
    expect(screen.queryByText(/^everyday/i)).toBeNull();
  });

  it('loads a Treasury reconciliation-only view without requesting provider or resolve functions', async () => {
    signIn(['reconciliation.view']);
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/reconciliation/') && endpoint.endsWith('/runs'))
        return Promise.resolve([
          {
            id: 'run-1',
            provider_key: 'sandbox-provider',
            environment: 'sandbox',
            state: 'COMPLETED',
            observations: 2,
            exceptions_raised: 1,
            started_at: '2026-11-27T00:00:00.000Z',
            completed_at: '2026-11-27T00:01:00.000Z',
            failure_code: null,
          },
        ]);
      if (endpoint.includes('/reconciliation/') && endpoint.includes('/exceptions'))
        return Promise.resolve([
          {
            // Exact wire shape of GET .../reconciliation/:id/exceptions: the raw
            // snake_case projection, with no camelCase mapping on either side.
            id: 'exception-1',
            kind: 'MISSING_INTERNALLY',
            subject_type: 'INBOUND_PAYMENT',
            subject_reference: 'BIZ-REF-1',
            severity: 'REVIEW',
            detail: 'Provider reports a subject we hold no record of',
            created_at: '2026-11-27T00:00:00.000Z',
          },
        ]);
      return Promise.reject(new Error(`unexpected GET ${endpoint}`));
    });

    await openWorkspace();
    expect(screen.getByTestId('banking-reconciliation-only-access')).toBeTruthy();
    expect(screen.queryByText("What each connection can do")).toBeNull();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));

    expect(await screen.findByText('sandbox-provider')).toBeTruthy();
    // The Reference column reads subject_reference off the wire; it must not be blank.
    expect(screen.getByText('BIZ-REF-1')).toBeTruthy();
    expect(screen.queryByText(/Invalid Date/)).toBeNull();
    // The loaded-exception filter matches the reference text, not only kind/id.
    fireEvent.change(screen.getByTestId('banking-exception-search'), {
      target: { value: 'BIZ-REF-1' },
    });
    expect(screen.getByTestId('banking-exception-row-exception-1')).toBeTruthy();
    expect(screen.getByText('BIZ-REF-1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Run reconciliation/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record escalation' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    const requested = api.get.mock.calls.map(([path]) => String(path));
    expect(requested.some((path) => path.includes('/internal/banking/capabilities'))).toBe(false);
    expect(requested.some((path) => path.includes('/internal/banking/providers'))).toBe(false);
    expect(
      requested.some((path) => path.includes('/reconciliation/') && path.endsWith('/runs')),
    ).toBe(true);
    expect(
      requested.some((path) => path.includes('/reconciliation/') && path.includes('/exceptions')),
    ).toBe(true);
  });

  it('says the registry is empty instead of implying banking works', async () => {
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      if (endpoint.includes('/internal/banking/providers'))
        return Promise.resolve({ registered: [], providers: [] });
      if (endpoint.includes('/reconciliation')) return Promise.resolve([]);
      return Promise.resolve([]);
    });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));
    expect(await screen.findByText(/No bank is connected/i)).toBeTruthy();
    expect(screen.getByText(/No bank is switched on yet\./i)).toBeTruthy();
  });

  it('renders each provider state separately and never asserts an entitlement', async () => {
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      if (endpoint.includes('/internal/banking/providers'))
        return Promise.resolve({
          registered: ['monnify'],
          providers: [
            {
              providerKey: 'monnify',
              state: 'OPERATIONAL_BUT_ENTITLEMENT_UNCONFIRMED',
              usable: true,
              entitled: 'UNKNOWN',
              approved: true,
              credentialed: true,
              operational: true,
              disabled: false,
              capability: 'VIRTUAL_ACCOUNT_PROVISION',
            },
            {
              providerKey: 'other-bank',
              state: 'IMPLEMENTED_NOT_APPROVED',
              usable: false,
              entitled: 'UNKNOWN',
              approved: false,
              credentialed: false,
              operational: false,
              disabled: false,
              capability: 'VIRTUAL_ACCOUNT_PROVISION',
            },
          ],
        });
      return Promise.resolve([]);
    });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));

    expect(await screen.findByText("Working, not yet confirmed for you")).toBeTruthy();
    expect(screen.getByText('Implemented, not approved')).toBeTruthy();
    // Entitlement is never claimed, for either provider.
    expect(screen.getAllByText(/Unknown — not asserted/i).length).toBeGreaterThanOrEqual(2);
    // A run button exists only for the usable provider.
    expect(screen.getAllByRole('button', { name: /Run reconciliation/ })).toHaveLength(1);
  });

  it('warns that no provider is operational when none is usable', async () => {
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      if (endpoint.includes('/internal/banking/providers'))
        return Promise.resolve({
          registered: ['monnify'],
          providers: [
            {
              providerKey: 'monnify',
              state: 'APPROVED_NOT_CREDENTIALED',
              usable: false,
              entitled: 'UNKNOWN',
              approved: true,
              credentialed: false,
              operational: false,
              disabled: false,
              capability: 'VIRTUAL_ACCOUNT_PROVISION',
            },
          ],
        });
      return Promise.resolve([]);
    });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));
    expect(
      await screen.findByText(/No provider is operational for this institution/i),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Run reconciliation/ })).toBeNull();
  });

  it('states that resolving an exception cannot move money', async () => {
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      if (endpoint.includes('/internal/banking/providers'))
        return Promise.resolve({ registered: ['monnify'], providers: [] });
      if (endpoint.includes('/exceptions'))
        return Promise.resolve([
          {
            id: 'exc-1',
            kind: 'AMOUNT_MISMATCH',
            subject_type: 'INBOUND_PAYMENT',
            subject_reference: 'op-ref-1',
            severity: 'CRITICAL',
            detail: 'Internal 150000 versus provider 140000',
            created_at: new Date().toISOString(),
          },
        ]);
      return Promise.resolve([]);
    });
    api.post.mockResolvedValue({ exceptionId: 'exc-1', resolution: 'ESCALATED' });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));
    // Wait for the row itself, not just the static caption, so the click targets a loaded table.
    expect(await screen.findByText("Amount does not match")).toBeTruthy();
    expect(screen.getByText('op-ref-1')).toBeTruthy();
    expect(screen.getByText(/cannot move, correct\s+or settle money/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Record escalation' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/documents a decision and evidence/i)).toBeTruthy();
  });

  it('reports a permission failure honestly rather than as a generic error', async () => {
    const { ApiError } = jest.requireActual('../src/services/api-client');
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      return Promise.reject(new ApiError('Forbidden', 403));
    });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));
    expect(await screen.findByText(/do not have the banking function required/i)).toBeTruthy();
  });

  it('F15 claims no runs, exceptions or adapters before those reads succeed', async () => {
    await openWorkspace();
    expect(screen.getByText(/Reconciliation runs have not been loaded/)).toBeTruthy();
    expect(screen.getByText(/Problems will show here after you choose an institution\./i)).toBeTruthy();
    expect(screen.queryByText("No checks have been done for this institution.")).toBeNull();
    expect(screen.queryByText('No open exceptions.')).toBeNull();
    // The default capabilities read succeeds with [], so that empty claim is truthful.
    expect(
      await screen.findByText("No connections yet."),
    ).toBeTruthy();
  });

  it('F15 a failed institution load is not presented as no runs or no exceptions', async () => {
    // A real server failure reaches the screen as an ApiError, and describeError surfaces its
    // message. A plain Error is deliberately sanitised to a generic message, so rejecting with
    // one here would never render 'Banking down' and the findBy below would time out even though
    // the failure state itself (runs/exceptions left unloaded, not empty) is correct.
    const { ApiError } = jest.requireActual('../src/services/api-client');
    api.get.mockImplementation((endpoint: string) => {
      if (endpoint.includes('/internal/banking/capabilities')) return Promise.resolve([]);
      return Promise.reject(new ApiError('Banking down', 500));
    });
    await openWorkspace();
    fireEvent.change(screen.getByLabelText("See whether bank transfers are working, and fix any that went wrong."), {
      target: { value: '11111111-1111-1111-1111-111111111111' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Show" }));
    expect(await screen.findByText(/Banking down/)).toBeTruthy();
    // Wait for the settled failure state (busy cleared), not the transient loading state, then
    // assert failure is presented as not-loaded for both reads — never as a successful empty read.
    expect(await screen.findByText(/Reconciliation runs have not been loaded/)).toBeTruthy();
    expect(await screen.findByText(/Problems will show here after you choose an institution\./i)).toBeTruthy();
    expect(screen.queryByText("No checks have been done for this institution.")).toBeNull();
    expect(screen.queryByText('No open exceptions.')).toBeNull();
  });
});
