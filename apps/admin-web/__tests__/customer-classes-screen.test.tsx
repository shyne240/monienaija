import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerClassesScreen } from '../src/screens/authenticated/CustomerClassesScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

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
  expect(await screen.findByText(/Standard \(STANDARD\)/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull();
});

test('manager changes a name with optimistic version evidence', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  (ApiClient.patch as jest.Mock).mockResolvedValue({});
  render(<CustomerClassesScreen />);
  const input = await screen.findByLabelText('Edit name for STANDARD');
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
  fireEvent.click(
    await screen.findByRole('button', { name: 'Inspect limits & policy for STANDARD' }),
  );
  expect(await screen.findByText('CUSTOMER_STANDARD')).toBeTruthy();
  expect(await screen.findByText('WALLET_TRANSFER')).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Limit profile for STANDARD'), {
    target: { value: 'customer_vip' },
  });
  fireEvent.change(screen.getByLabelText('Precedence for STANDARD'), {
    target: { value: '15' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Assign class limit profile' }));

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
  expect(await screen.findByText('Independent checker required')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Approve proposal' })).toBeNull();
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
  fireEvent.click(await screen.findByRole('button', { name: 'Approve proposal' }));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/internal/a2/workforce/approvals/app-1/approve', {
      comment: 'Approved via Tier Default Service Classes',
    }),
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Apply approved proposal' }));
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
  expect(await screen.findByText(/Standard \(STANDARD\)/)).toBeTruthy();
  const checklist = screen.getByRole('region', { name: 'Dependency checklist' });
  expect(checklist.textContent).toMatch(/Products \/ services\s*Read from catalogue/);
  expect(checklist.textContent).toMatch(/Pricing\s*Resolve applicable rules/);
  expect(checklist.textContent).toMatch(/Limits\s*Named active profile/);
  expect(checklist.textContent).toMatch(/Eligibility\s*Separate current decision/);
  expect(await screen.findByText(/Configuration is not eligibility/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'DEPRECATED' } });
  await waitFor(() => expect(screen.queryByText(/Standard \(STANDARD\)/)).toBeNull());
  expect(screen.getByText(/Retail customer \(RETAIL\)/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'ALL' } });
  fireEvent.change(screen.getByPlaceholderText('Search visible customer classes'), {
    target: { value: 'retail' },
  });
  await waitFor(() => expect(screen.queryByText(/Standard \(STANDARD\)/)).toBeNull());
  expect(screen.getByText(/Retail customer \(RETAIL\)/)).toBeTruthy();
});

test('C23 class configuration carries the Catalogue is not assignment note and review aside', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  render(<CustomerClassesScreen />);
  const note = await screen.findByRole('note', { name: 'Catalogue is not assignment' });
  expect(note.textContent).toMatch(/does not\s*reassign existing customers or approve their KYC/);
  const aside = screen.getByRole('complementary', { name: 'Review and result' });
  expect(aside.textContent).toMatch(/Before \/ after\s*Compare the exact version and services/);
  expect(aside.textContent).toMatch(/Reopen saved class; assignments separate/);
});

test('C15 catalogue renders card rows with Review assignment handing off to the customer directory', async () => {
  principal(['customer.view', 'customer.manage_classes']);
  const onOpenCustomerDirectory = jest.fn();
  render(<CustomerClassesScreen onOpenCustomerDirectory={onOpenCustomerDirectory} />);
  expect(await screen.findByRole('heading', { name: 'Class catalogue' })).toBeTruthy();
  const review = screen.getAllByRole('button', { name: 'Review assignment' });
  expect(review.length).toBeGreaterThan(0);
  expect(screen.getByText('Current scope · all visible classes')).toBeTruthy();
  fireEvent.click(review[0]);
  expect(onOpenCustomerDirectory).toHaveBeenCalled();
});

test('C15 omits Review assignment when the directory is not reachable', async () => {
  principal(['customer.view']);
  render(<CustomerClassesScreen />);
  await screen.findByRole('heading', { name: 'Class catalogue' });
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
  expect(await screen.findByText(/Standard \(STANDARD\)/)).toBeTruthy();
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
  expect(await screen.findByText(/Standard \(STANDARD\)/)).toBeTruthy();
  expect(await screen.findByText('Tier defaults could not be loaded')).toBeTruthy();
  expect(screen.queryByText('Tier defaults unavailable.')).toBeNull();
});

test('C15 no-match search is a successful empty state naming the filter', async () => {
  principal(['customer.view']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path === '/internal/customer-classes' ? Promise.resolve([record]) : Promise.resolve(null),
  );
  render(<CustomerClassesScreen />);
  expect(await screen.findByText(/Standard \(STANDARD\)/)).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Search visible customer classes'), {
    target: { value: 'missing-class' },
  });
  expect(await screen.findByText('No customer classes match these filters.')).toBeTruthy();
  expect(screen.getByText('Search: missing-class')).toBeTruthy();
});
