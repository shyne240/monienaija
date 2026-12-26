import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerClassesScreen } from '../src/screens/authenticated/CustomerClassesScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/components/RecordPicker', () => jest.requireActual('./record-picker-double'));

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
const record = {
  id: 'id-1',
  code: 'STANDARD',
  name: 'Standard',
  status: 'ACTIVE',
  enabled: true,
  configurationStatus: 'CONFIGURED',
  isDefault: true,
  version: 7,
};
function principal(scopes: string[], readOnlyPrincipal = false) {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'operator',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal,
    },
  });
}
beforeEach(() => {
  jest.resetAllMocks();
  (ApiClient.get as jest.Mock).mockResolvedValue([record]);
});

test('read-only principal can see classes but cannot edit them', async () => {
  principal(['customer.view', 'customer.manage_classes'], true);
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/^Standard$/i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Case' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull();
});

test('manager changes a name with optimistic version evidence', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  (ApiClient.patch as jest.Mock).mockResolvedValue({});
  render(<CustomerClassesScreen />);
  const input = await screen.findByLabelText(/Rename/i);
  fireEvent.change(input, { target: { value: 'Everyday' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  await waitFor(() =>
    expect(ApiClient.patch).toHaveBeenCalledWith('/internal/customer-classes/id-1', {
      name: 'Everyday',
      expectedVersion: 7,
    }),
  );
});

test('inspects class limits and assigns a segment limit profile to a customer class', async () => {
  principal([
    'customer.view',
    'customer.manage_classes',
    'limit.view',
    'limit.modify',
    'fee_rule.view',
  ]);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/internal/customer-classes') return Promise.resolve([record]);
    if (path === '/internal/limit-assignments/segment/STANDARD')
      return Promise.resolve([
        {
          id: 'assign-1',
          limitProfileCode: 'CUSTOMER_STANDARD',
          subjectType: 'SEGMENT',
          segmentCode: 'STANDARD',
          precedence: 5,
          isActive: true,
        },
      ]);
    if (path.startsWith('/internal/fee-rules'))
      return Promise.resolve({
        data: [
          {
            id: 'fee-std',
            productCode: 'WALLET_TRANSFER',
            currency: 'NGN',
            customerClassCode: 'STANDARD',
            isActive: true,
            priority: 10,
          },
        ],
      });
    return Promise.resolve([]);
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({});

  render(<CustomerClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fees and limits for Standard' }));
  expect(await screen.findByText('Customer standard')).toBeTruthy();
  expect(await screen.findByText("Wallet transfer")).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Give this class limits'), {
    target: { value: 'customer_vip' },
  });
  fireEvent.change(screen.getByLabelText('Priority'), {
    target: { value: '15' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/internal/limit-assignments', {
      subjectType: 'SEGMENT',
      segmentCode: 'STANDARD',
      limitProfileCode: 'CUSTOMER_VIP',
      precedence: 15,
    }),
  );
});

test('enforces independent checker UI for tier default proposals and executes approved proposals', async () => {
  const tierDefaultsPayload = {
    mappings: [
      {
        tier: 'LEVEL_1',
        classId: 'id-1',
        classCode: 'STANDARD',
        className: 'Standard',
        status: 'PENDING_APPROVAL',
        approvedAt: null,
        approvedBy: null,
        approvalId: null,
        reason: 'Seeded',
        globalDefaultClassCodeAtMigration: 'STANDARD',
        classUsable: true,
        version: 1,
      },
      {
        tier: 'LEVEL_2',
        classId: 'id-1',
        classCode: 'STANDARD',
        className: 'Standard',
        status: 'PENDING_APPROVAL',
        approvedAt: null,
        approvedBy: null,
        approvalId: null,
        reason: 'Seeded',
        globalDefaultClassCodeAtMigration: 'STANDARD',
        classUsable: true,
        version: 1,
      },
      {
        tier: 'LEVEL_3',
        classId: 'id-1',
        classCode: 'STANDARD',
        className: 'Standard',
        status: 'PENDING_APPROVAL',
        approvedAt: null,
        approvedBy: null,
        approvalId: null,
        reason: 'Seeded',
        globalDefaultClassCodeAtMigration: 'STANDARD',
        classUsable: true,
        version: 1,
      },
    ],
    globalDefault: { classId: 'id-1', classCode: 'STANDARD', className: 'Standard' },
    allApproved: false,
    pendingApprovalCount: 3,
  };

  principal(['customer.view', 'customer.manage_classes']);
  let proposalStatus = 'REQUESTED';
  let requester = 'operator';
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/internal/customer-classes') return Promise.resolve([record]);
    if (path === '/internal/customer-classes/tier-defaults')
      return Promise.resolve(tierDefaultsPayload);
    if (path.startsWith('/internal/a2/workforce/approvals'))
      return Promise.resolve({
        items: [
          {
            id: 'app-1',
            status: proposalStatus,
            requesterPrincipalId: requester,
            approvedBy: proposalStatus === 'APPROVED' ? 'checker' : null,
            reason: 'Initial tier mapping approval',
            policy: {
              requestDetails: {
                tierDefaults: { LEVEL_1: 'id-1', LEVEL_2: 'id-1', LEVEL_3: 'id-1' },
                reason: 'Initial tier mapping approval',
              },
            },
          },
        ],
        total: 1,
      });
    return Promise.resolve([]);
  });

  const { unmount } = render(<CustomerClassesScreen />);
  expect(await screen.findByText('Someone else must approve this')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  unmount();

  requester = 'maker-principal';
  (ApiClient.post as jest.Mock).mockImplementation((path: string) => {
    if (path === '/internal/a2/workforce/approvals/app-1/approve') {
      proposalStatus = 'APPROVED';
      return Promise.resolve({ approved: true });
    }
    return Promise.resolve({});
  });

  render(<CustomerClassesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/internal/a2/workforce/approvals/app-1/approve', {
      comment: 'Approved via Tier Default Service Classes',
    }),
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Put into use' }));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/internal/customer-classes/tier-defaults/proposals/app-1/execute',
      {
        tierDefaults: { LEVEL_1: 'id-1', LEVEL_2: 'id-1', LEVEL_3: 'id-1' },
        reason: 'Initial tier mapping approval',
      },
    ),
  );
});

test('C15 shows the dependency checklist and filters the class catalogue by search and status', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  const second = {
    ...record,
    id: 'id-2',
    code: 'RETAIL',
    name: 'Retail customer',
    status: 'DEPRECATED',
    isDefault: false,
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path === '/internal/customer-classes'
      ? Promise.resolve([record, second])
      : Promise.resolve(null),
  );
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/^Standard$/i)).toBeTruthy();
  // A class is about fees and limits only; it never raises someone's KYC level.
  expect(screen.getByText(/A class does not change anyone’s KYC level/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'DEPRECATED' } });
  await waitFor(() => expect(screen.queryByText(/^Standard$/i)).toBeNull());
  expect(screen.getByText(/^Retail customer$/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'ALL' } });
  fireEvent.change(screen.getByPlaceholderText('Class name'), {
    target: { value: 'retail' },
  });
  await waitFor(() => expect(screen.queryByText(/^Standard$/i)).toBeNull());
  expect(screen.getByText(/^Retail customer$/)).toBeTruthy();
});

test('C23 the page says a class never changes KYC levels and that a second person approves', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/A class does not change anyone’s KYC level/)).toBeTruthy();
  const levels = screen.getByRole('region', { name: 'Starting class for each KYC level' });
  expect(levels.textContent).toMatch(/A second person approves every change/);
});

test('C15 each class shows whether it is in use and which one new customers start in', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  render(<CustomerClassesScreen />);
  const all = await screen.findByRole('region', { name: 'All classes' });
  expect(all.textContent).toMatch(/Standard/);
  expect(all.textContent).toMatch(/In use|Switched off/);
  expect(all.textContent).toMatch(/New customers start here/);
});

test('C15 omits Review assignment when the directory is not reachable', async () => {
  principal(['customer.view']);
  render(<CustomerClassesScreen />);
  await screen.findByRole('heading', { name: 'All classes' });
  expect(screen.queryByRole('button', { name: 'Review assignment' })).toBeNull();
});

test('C15 failed catalogue read is an error with retry, never a loaded empty catalogue', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  let catalogueDown = true;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/internal/customer-classes')
      return catalogueDown
        ? Promise.reject(new Error('Catalogue down'))
        : Promise.resolve([record]);
    if (path === '/internal/customer-classes/tier-defaults') return Promise.resolve(null);
    return Promise.resolve({ items: [], total: 0 });
  });
  render(<CustomerClassesScreen />);
  expect(await screen.findByText('Customer classes could not be loaded')).toBeTruthy();
  expect(screen.getByText('Catalogue down')).toBeTruthy();
  expect(screen.queryByText(/No customer classes returned/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
  catalogueDown = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText(/^Standard$/i)).toBeTruthy();
});

test('C15 failed tier-defaults read does not hide a loaded catalogue or claim unavailable defaults', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/internal/customer-classes') return Promise.resolve([record]);
    if (path === '/internal/customer-classes/tier-defaults')
      return Promise.reject(new Error('Tier defaults down'));
    return Promise.resolve({ items: [], total: 0 });
  });
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/^Standard$/i)).toBeTruthy();
  expect(await screen.findByText('The starting classes could not be loaded')).toBeTruthy();
  expect(screen.queryByText('Not set yet')).toBeNull();
});

test('C15 no-match search is a successful empty state naming the filter', async () => {
  principal(['customer.view']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path === '/internal/customer-classes' ? Promise.resolve([record]) : Promise.resolve(null),
  );
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/^Standard$/i)).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Class name'), {
    target: { value: 'missing-class' },
  });
  expect(await screen.findByText('No class matches')).toBeTruthy();
  expect(screen.getByText('Search: missing-class')).toBeTruthy();
});
