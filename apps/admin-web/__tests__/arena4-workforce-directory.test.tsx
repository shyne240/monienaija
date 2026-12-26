import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { WorkforceDirectoryScreen } from '../src/screens/authenticated/WorkforceDirectoryScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const directory = {
  data: [
    {
      principalId: 'workforce-principal-a',
      principalType: 'WORKFORCE',
      accountStatus: 'ACTIVE',
      roles: [{ roleKey: 'SUPER_ADMIN', status: 'ACTIVE', readOnly: false }],
      readOnlyPrincipal: false,
      institutionScope: {
        mode: 'INSTITUTIONS',
        platformFunctionGranted: true,
        active: [
          {
            institutionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            institutionName: 'Example Bank',
          },
        ],
        revokedCount: 0,
      },
      activeSessionCount: 1,
      lastSeenAt: '2026-11-22T06:00:00Z',
      permissionCount: 12,
      privilegedPermissionCount: 4,
    },
  ],
  total: 1,
  page: 1,
  limit: 20,
  totalPages: 1,
  accessMode: 'READ_ONLY',
};

const detail = {
  principalId: 'workforce-principal-a',
  principalType: 'WORKFORCE',
  accountStatus: 'ACTIVE',
  roles: [{ roleKey: 'SUPER_ADMIN', status: 'ACTIVE', readOnly: false }],
  institutionScope: {
    mode: 'INSTITUTIONS',
    platformFunctionGranted: true,
    active: [
      { institutionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', institutionName: 'Example Bank' },
    ],
    revokedCount: 0,
  },
  sessions: [
    {
      id: 'session-1',
      status: 'ACTIVE',
      assuranceLevel: 'MFA',
      audience: 'workforce-admin',
      lastSeenAt: '2026-11-22T06:00:00Z',
      expiresAt: '2026-11-22T06:15:00Z',
      revokedAt: null,
    },
  ],
  effectivePermissions: [
    {
      functionCode: 'audit.view',
      accessType: 'VIEW',
      domain: 'AUDIT',
      name: 'View audit record',
      sensitivity: 'READ',
    },
    {
      functionCode: 'workforce.role.assign',
      accessType: 'INITIATE',
      domain: 'WORKFORCE',
      name: 'Assign workforce role',
      sensitivity: 'PRIVILEGED',
    },
  ],
  administrativeAuthorizations: [
    {
      functionCode: 'workforce.role.assign',
      domain: 'WORKFORCE',
      name: 'Assign workforce role',
    },
  ],
  boundaries: {
    readOnly: true,
    note: 'Read-only projection. It cannot grant, revoke or elevate.',
  },
};

function session(scopes: string[], roles: string[] = ['ADMINISTRATOR']) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 's',
    sessionId: 's',
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: 's',
      audience: 'workforce-admin',
      roles,
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  session(['workforce.role.view']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/workforce/directory?')) return Promise.resolve(directory);
    if (path.startsWith('/internal/workforce/directory/')) return Promise.resolve(detail);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

test('requires workforce.role.view and never issues a write request', () => {
  session(['notification.view_deliveries']);
  render(<WorkforceDirectoryScreen />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByText('workforce.role.view')).toBeTruthy();
  expect(screen.getByText(/Your role cannot see the staff list\./i)).toBeTruthy();
  expect(ApiClient.get).not.toHaveBeenCalled();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('lists workforce users with roles, institution scope and account status', async () => {
  render(<WorkforceDirectoryScreen />);
  expect(await screen.findByText('workforce-principal-a')).toBeTruthy();
  expect(screen.getByText("Super admin")).toBeTruthy();
  expect(screen.getByText('1 institution')).toBeTruthy();
  expect(screen.getByTestId('a4-workforce-readonly-notice').textContent).toContain("(can look, cannot change)");
});

test('normalizes the role filter and sends it server-side', async () => {
  render(<WorkforceDirectoryScreen />);
  await screen.findByText('workforce-principal-a');
  fireEvent.change(screen.getByLabelText("Role"), {
    target: { value: 'finance_auditor' },
  });
  fireEvent.change(screen.getByLabelText('Sign-in'), {
    target: { value: 'ACTIVE' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  const calls = (ApiClient.get as jest.Mock).mock.calls.map((call) => String(call[0]));
  expect(calls.some((path) => path.includes('roleKey=FINANCE_AUDITOR'))).toBe(true);
  expect(calls.some((path) => path.includes('status=ACTIVE'))).toBe(true);
});

test('detail shows effective permissions and the no-elevation boundary', async () => {
  render(<WorkforceDirectoryScreen />);
  await screen.findByText('workforce-principal-a');
  fireEvent.click(screen.getByRole('button', { name: "View details" }));

  expect(await screen.findByText(/Everything this person can do \(2\)/i)).toBeTruthy();
  expect(screen.getAllByText(/Only the owner can change roles\./i).length).toBeGreaterThan(0);
  expect(screen.getByText('Sensitive permissions')).toBeTruthy();
  expect(document.body.textContent).toContain('MFA');
  expect(ApiClient.get).toHaveBeenCalledWith('/internal/workforce/directory/workforce-principal-a');
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});

test('an authorized operator hands the inspected identity to the governed role workspace', async () => {
  session(['workforce.role.view', 'workforce.role.assign_operational']);
  const onGovernAccess = jest.fn();
  render(<WorkforceDirectoryScreen onGovernAccess={onGovernAccess} />);
  await screen.findByText('workforce-principal-a');
  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  const govern = await screen.findByTestId('a4-govern-access');
  fireEvent.click(govern);
  expect(onGovernAccess).toHaveBeenCalledWith('workforce-principal-a');
  // The directory itself still performs no write: only the role route can change access.
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
  expect(ApiClient.delete).not.toHaveBeenCalled();
});

test('a view-only operator sees the identity but is told governing needs a role function', async () => {
  render(<WorkforceDirectoryScreen onGovernAccess={jest.fn()} />);
  await screen.findByText('workforce-principal-a');
  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  await screen.findByText(/Everything this person can do \(2\)/i);
  expect(screen.queryByTestId('a4-govern-access')).toBeNull();
  expect(document.body.textContent).toContain(
    'changing access requires a role-assignment function',
  );
});

test('shows distinct states for failed read, empty directory and search with no matches', async () => {
  (ApiClient.get as jest.Mock)
    .mockRejectedValueOnce({ status: 500 })
    .mockResolvedValueOnce({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    })
    .mockResolvedValueOnce({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    })
    .mockResolvedValueOnce({
      data: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    });

  render(<WorkforceDirectoryScreen />);

  // 1. Failed read
  expect(await screen.findByTestId('a4-workforce-read-error')).toBeTruthy();
  expect(screen.queryByTestId('a4-workforce-empty-directory')).toBeNull();
  expect(screen.queryByTestId('a4-workforce-no-matches')).toBeNull();

  // 2. Retry succeeds with genuinely empty directory (no filters)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByTestId('a4-workforce-empty-directory')).toBeTruthy();
  expect(screen.queryByTestId('a4-workforce-no-matches')).toBeNull();

  // 3. Search with no matches
  fireEvent.change(screen.getByLabelText('Find a person'), {
    target: { value: 'missing-staff' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByTestId('a4-workforce-no-matches')).toBeTruthy();
  expect(screen.queryByTestId('a4-workforce-empty-directory')).toBeNull();

  // Clearing filters removes active search and re-fetches
  fireEvent.click(screen.getAllByRole('button', { name: "Clear filters" })[0]);
  expect(await screen.findByTestId('a4-workforce-empty-directory')).toBeTruthy();
});

test('displays staff displayName and supports pagination', async () => {
  (ApiClient.get as jest.Mock)
    // The screen's initial request is page 1 at its default limit of 20, so
    // the first response must echo that limit (the batch16 directory
    // validator refuses a page/limit that does not echo the request). The
    // limit-5 page below is the response to choosing 5 rows per page.
    .mockResolvedValueOnce({
      data: [
        {
          ...directory.data[0],
          displayName: 'ada.okafor@monienaija.local',
        },
      ],
      total: 2,
      page: 1,
      limit: 20,
      totalPages: 1,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    })
    .mockResolvedValueOnce({
      data: [
        {
          ...directory.data[0],
          displayName: 'ada.okafor@monienaija.local',
        },
      ],
      total: 2,
      page: 1,
      limit: 5,
      totalPages: 2,
      hasNextPage: true,
      accessMode: 'READ_ONLY',
    })
    .mockResolvedValueOnce({
      data: [
        {
          ...directory.data[0],
          principalId: 'workforce-principal-b',
          displayName: 'bode.ade@monienaija.local',
        },
      ],
      total: 2,
      page: 2,
      limit: 5,
      totalPages: 2,
      hasNextPage: false,
      accessMode: 'READ_ONLY',
    });

  render(<WorkforceDirectoryScreen />);
  expect(await screen.findByText('ada.okafor@monienaija.local')).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Rows per page'), { target: { value: '5' } });
  await screen.findByText('ada.okafor@monienaija.local');

  fireEvent.click(screen.getByTestId('a4-workforce-next-page'));
  expect(await screen.findByText('bode.ade@monienaija.local')).toBeTruthy();
  expect(screen.getByTestId('a4-workforce-pagination-summary').textContent).toContain(
    'page 2 of 2',
  );
});

test('clears open detail and explains next steps when scope is revoked (404)', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/workforce/directory?')) return Promise.resolve(directory);
    if (path === '/internal/workforce/directory/workforce-principal-a') {
      return Promise.resolve({
        ...detail,
        displayName: 'ada.okafor@monienaija.local',
      });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });

  render(<WorkforceDirectoryScreen />);
  await screen.findByText('workforce-principal-a');
  fireEvent.click(screen.getByRole('button', { name: "View details" }));
  expect(await screen.findByText('ada.okafor@monienaija.local')).toBeTruthy();

  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/workforce/directory?')) {
      return Promise.resolve({
        data: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasNextPage: false,
        accessMode: 'READ_ONLY',
      });
    }
    if (path === '/internal/workforce/directory/workforce-principal-a') {
      return Promise.reject({ status: 404, message: 'Not Found' });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });

  fireEvent.click(screen.getByTestId('a4-workforce-refresh'));
  const detailErr = await screen.findByTestId('a4-workforce-detail-error');
  expect(detailErr.textContent).toContain('no longer visible in your directory scope');
  expect(screen.queryByText(/Everything this person can do \(2\)/i)).toBeNull();
  expect(screen.getByTestId('a4-workforce-empty-directory')).toBeTruthy();
});
