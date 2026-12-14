import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react';
import App from '../src/App';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

describe('Admin Web Portal F1 Shell Tests', () => {
  let mockStorage: Record<string, string> = {};

  beforeEach(() => {
    jest.clearAllMocks();
    mockStorage = {};

    Object.defineProperty(global, 'localStorage', {
      value: {
        getItem: (key: string) => mockStorage[key] || null,
        setItem: (key: string, value: string) => {
          mockStorage[key] = value;
        },
        removeItem: (key: string) => {
          delete mockStorage[key];
        },
        clear: () => {
          mockStorage = {};
        },
      },
      writable: true,
    });

    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      token: null,
      sessionId: null,
      principal: null,
      error: null,
    });
  });

  test('should render a real email/password LoginScreen by default when unauthenticated', () => {
    const { getByText, getByLabelText, queryByText } = render(<App />);
    expect(getByLabelText('Email or username')).toBeTruthy();
    expect(getByLabelText('Password')).toBeTruthy();
    expect(getByText('Sign In')).toBeTruthy();

    // The sandbox-token OIDC/Bootstrap workflow must not be presented as the normal login —
    // it is hidden behind an explicit "Advanced" toggle, not shown by default.
    expect(queryByText('OIDC Ingress Login')).toBeNull();
    expect(queryByText('Bootstrap Authority')).toBeNull();
    expect(queryByText('⚡ Autofill Sandbox Token')).toBeNull();
    expect(queryByText('mock-sandbox-token-ADMIN')).toBeNull();
  });

  test('should reveal the advanced OIDC/Bootstrap panel only after an explicit toggle', () => {
    const { getByText, queryByText } = render(<App />);
    expect(queryByText('OIDC Ingress Login')).toBeNull();

    fireEvent.click(getByText('▼ Advanced: OIDC / Bootstrap (engineering only)'));

    expect(getByText('OIDC Ingress Login')).toBeTruthy();
    expect(getByText('Bootstrap Authority')).toBeTruthy();
  });

  test('should submit email/password to the real local-admin-sessions backend endpoint', async () => {
    const mockSessionResponse = {
      accessToken: 'real-backend-bearer-123',
      tokenType: 'Bearer',
      sessionId: 'real-session-123',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      principal: {
        type: 'PRIVILEGED',
        principalId: 'https://local-dev-identity.monienaija.invalid:mock-sandbox-subject',
        sessionId: 'real-session-123',
        audience: 'workforce-admin',
        roles: ['FINANCE_ADMIN', 'FINANCE_PREPARER', 'FINANCE_CONTROLLER', 'FINANCE_AUDITOR'],
        scopes: ['privileged:execute', 'finance:prepare', 'privileged:approve', 'finance:audit'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    };
    (ApiClient.post as jest.Mock).mockResolvedValue(mockSessionResponse);

    const { getByLabelText, getByText } = render(<App />);
    fireEvent.change(getByLabelText('Email or username'), {
      target: { value: 'admin@monienaija.local' },
    });
    fireEvent.change(getByLabelText('Password'), { target: { value: 'MonieNaijaAdmin123!' } });
    fireEvent.click(getByText('Sign In'));

    await waitFor(() => {
      expect(ApiClient.post).toHaveBeenCalledWith('/internal/a2/workforce/local-admin-sessions', {
        email: 'admin@monienaija.local',
        password: 'MonieNaijaAdmin123!',
      });
      expect(getByText(/^Welcome back, /)).toBeTruthy();
    });
  });

  test('should show a clear error and stay on LoginScreen when credentials are rejected (401)', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValue(
      new Error('Invalid local administrator credentials'),
    );

    const { getByLabelText, getByText, queryByText } = render(<App />);
    fireEvent.change(getByLabelText('Email or username'), {
      target: { value: 'admin@monienaija.local' },
    });
    fireEvent.change(getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(getByText('Sign In'));

    await waitFor(() => {
      expect(getByText('Invalid local administrator credentials')).toBeTruthy();
    });
    expect(queryByText(/^Welcome back, /)).toBeNull();
  });

  test('keeps the login form mounted during a sign-in attempt so a rejection does not discard the email', async () => {
    // Regression for a defect found by the Group 33 browser acceptance run: the app gated the
    // whole screen on `isLoading`, which is true for the duration of every sign-in attempt, so
    // LoginScreen unmounted mid-request and a rejected login returned a blank form.
    let reject: ((reason?: unknown) => void) | undefined;
    (ApiClient.post as jest.Mock).mockReturnValue(
      new Promise((_resolve, rejectFn) => {
        reject = rejectFn;
      }),
    );

    const { getByLabelText, getByText, queryByText } = render(<App />);
    fireEvent.change(getByLabelText('Email or username'), {
      target: { value: 'admin@monienaija.local' },
    });
    fireEvent.change(getByLabelText('Password'), { target: { value: 'wrong-password' } });
    fireEvent.click(getByText('Sign In'));

    await waitFor(() => {
      expect(ApiClient.post).toHaveBeenCalled();
    });

    // In flight: the form the operator is typing into must still be on screen.
    expect(getByLabelText('Email or username')).toBeTruthy();
    expect(queryByText('Initializing MonieNaija Admin Core...')).toBeNull();

    reject?.(new Error('Invalid local administrator credentials'));
    await waitFor(() => {
      expect(getByText('Invalid local administrator credentials')).toBeTruthy();
    });

    // After the rejection the typed address is still there, so retrying is one field, not two.
    expect((getByLabelText('Email or username') as HTMLInputElement).value).toBe(
      'admin@monienaija.local',
    );
  });

  test('should render Dashboard and FINANCE_ADMIN sidebar link for SUPER_ADMIN operator', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'admin-bearer',
      sessionId: 'admin-sess',
      principal: {
        type: 'PRIVILEGED',
        principalId: 'iss:test-admin-principal',
        sessionId: 'admin-sess',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: [
          'workforce.role.assign',
          'workforce.dashboard.view',
          'workforce.dashboard.assign',
          'customer.view',
          'ledger.view',
        ],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });

    const { getByText, queryByText, getAllByText } = render(<App />);

    expect(getByText(/^Welcome back, /)).toBeTruthy();
    expect(getAllByText('SUPER_ADMIN').length).toBeGreaterThan(0);

    // Admin links must be present for SUPER_ADMIN
    expect(getByText('Role governance')).toBeTruthy();
    expect(getByText('Dashboard Settings')).toBeTruthy();

    // All major links present for SUPER_ADMIN
    expect(getByText('Ledger & reversals')).toBeTruthy();
  });

  test('should render Dashboard and Privileged Approvals sidebar link for FINANCE_CONTROLLER operator', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'controller-bearer',
      sessionId: 'controller-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:test-controller-principal',
        sessionId: 'controller-sess',
        audience: 'workforce-admin',
        roles: ['FINANCE_CONTROLLER'],
        scopes: [
          'finance.control_policy.activate',
          'workforce.role.assign',
          'ledger.view',
          'fee_rule.view',
          'privileged:approve',
        ],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });

    const { getByText, queryByText, getAllByText } = render(<App />);

    expect(getByText(/^Welcome back, /)).toBeTruthy();
    expect(getAllByText('FINANCE_CONTROLLER').length).toBeGreaterThan(0);

    // Controller links must be present via catalogue functions
    expect(getByText('Approvals inbox')).toBeTruthy();
    expect(queryByText('Role governance')).toBeNull();

    // Customers must NOT be present for finance controller
    expect(queryByText('Customers')).toBeNull();
  });

  test('should render read-only Dashboard for FINANCE_AUDITOR operator without admin or controller controls', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'auditor-bearer',
      sessionId: 'auditor-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:test-auditor-principal',
        sessionId: 'auditor-sess',
        audience: 'workforce-admin',
        roles: ['FINANCE_AUDITOR'],
        scopes: ['customer.view', 'ledger.view', 'reconciliation.view', 'fee_rule.view'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });

    const { getByText, queryByText, getAllByText } = render(<App />);

    expect(getByText(/^Welcome back, /)).toBeTruthy();
    expect(getAllByText('FINANCE_AUDITOR').length).toBeGreaterThan(0);

    // Admin & Controller controls must NOT be present for auditor (read-only)
    expect(queryByText('Role governance')).toBeNull();
    expect(queryByText('Approvals')).toBeNull();
    // But ledger should be visible for auditor
    expect(getByText('Ledger & reversals')).toBeTruthy();
  });

  test('should execute approvals POST trigger on form submit', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'controller-bearer',
      sessionId: 'controller-sess',
      principal: {
        type: 'OPERATOR',
        principalId: 'iss:test-controller-principal',
        sessionId: 'controller-sess',
        audience: 'workforce-admin',
        roles: ['FINANCE_CONTROLLER'],
        scopes: ['finance.control_policy.activate', 'workforce.role.assign', 'privileged:approve'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });

    (ApiClient.post as jest.Mock).mockResolvedValue({
      approved: true,
      reason: 'APPROVED',
      approval: { id: 'approval-uuid-555', status: 'APPROVED' },
    });

    const { getByText, getByPlaceholderText } = render(<App />);

    // Click approvals navigation
    fireEvent.click(getByText('Approvals inbox'));

    // Fill verification form
    fireEvent.change(getByPlaceholderText('e.g. 5e6f7g8h-1234-...'), {
      target: { value: 'approval-uuid-555' },
    });
    fireEvent.change(getByPlaceholderText('Provide context or explanation for auditing...'), {
      target: { value: 'Approved for pilot compliance check' },
    });

    // Submit
    fireEvent.click(getByText('Sign & Approve Action'));
    fireEvent.click(getByText('Confirm decision'));

    await waitFor(() => {
      expect(ApiClient.post).toHaveBeenCalledWith(
        '/internal/a2/workforce/approvals/approval-uuid-555/approve',
        { comment: 'Approved for pilot compliance check' },
      );
      expect(
        getByText(
          'Approval recorded. The underlying action may require a separate execution step.',
        ),
      ).toBeTruthy();
    });
  });
});
