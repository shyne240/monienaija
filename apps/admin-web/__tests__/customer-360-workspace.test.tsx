import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';

import {
  Customer360Workspace,
  type DirectoryCustomer,
} from '../src/screens/authenticated/Customer360Workspace';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const customer: DirectoryCustomer = {
  id: 'cust-360-test',
  reference: 'mn-••••4321',
  type: 'INDIVIDUAL',
  status: 'ACTIVE',
  kycLevel: 'LEVEL_1',
  kycStatus: 'APPROVED',
  displayName: 'Synthetic Customer 360',
  legalName: 'Synthetic Customer 360 Legal',
  createdAt: '2026-09-12T12:00:00.000Z',
};

/** Active restriction rows the mocked `GET /customers/:id/restrictions` answers with. */
let restrictionRows: Array<{ id: string; type: string; isActive: boolean }> = [];

/**
 * What the mocked `GET /customers/:id/configuration-recovery` answers with. Defaults to the state of
 * a customer whose configuration is complete and whose hold is still in force, which is the case
 * ISSUE #85 exists for: the fix has landed and the operator is about to run the recheck.
 */
let recoveryStatus: {
  customerId: string;
  configurationComplete: boolean;
  issues: Array<{ code: string; detail: string }>;
  restrictionActive: boolean;
  otherActiveRestrictions: string[];
  evaluatedAt: string;
} = {
  customerId: 'cust-360-test',
  configurationComplete: true,
  issues: [],
  restrictionActive: true,
  otherActiveRestrictions: [],
  evaluatedAt: '2026-11-30T10:00:00.000Z',
};

/** Wallet and activity panels now live on their own Customer 360 tabs (frame C06/C07). */
function openTab(
  view: ReturnType<typeof render>,
  name: 'Wallets' | 'Activity' | 'Institutions' | 'Access & support',
) {
  fireEvent.click(view.getByRole('tab', { name }));
}

const fullPhone = '+2340000004321';
const fullEmail = 'synthetic.customer@example.test';

function setPrincipal(scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'synthetic-workforce-token',
    sessionId: 'synthetic-session',
    principal: {
      type: 'PRIVILEGED',
      principalId: 'issuer:test-super-admin',
      sessionId: 'synthetic-session',
      audience: 'workforce-admin',
      roles: ['SUPER_ADMIN'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

function mockCustomerReads() {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/phone-verification')) {
      return Promise.resolve({
        customerId: customer.id,
        customerStatus: 'ACTIVE',
        phones: [
          { isPrimary: true, maskedValue: '+234*****4321', verifiedAt: '2026-09-10T12:00:00.000Z' },
        ],
        activationGate: { verifiedPrimaryPhone: true },
      });
    }
    if (path.endsWith('/onboarding-readiness')) {
      return Promise.resolve({ status: 'READY', onboardingStatus: 'COMPLETED', missing: [] });
    }
    if (path.endsWith('/eligibility')) {
      return Promise.resolve({
        status: 'ELIGIBLE',
        statusChangedAt: '2026-09-10T12:00:00.000Z',
        decisionRecorded: true,
      });
    }
    if (path.endsWith('/restrictions')) {
      const rows = restrictionRows;
      return Promise.resolve(rows);
    }
    if (path.endsWith('/configuration-recovery')) {
      return Promise.resolve(recoveryStatus);
    }
    if (path.endsWith('/operating-status')) {
      return Promise.resolve({
        customerId: customer.id,
        status: 'OPERABLE',
        canOperate: true,
        eligibilityStatus: 'ELIGIBLE',
        decisionRecorded: true,
      });
    }
    if (path.includes('/transactions?')) {
      return Promise.resolve({
        items: [
          {
            id: 'txn-1',
            type: 'WALLET_TRANSFER',
            status: 'COMPLETED',
            amountMinor: '350050',
            currency: 'NGN',
            direction: 'OUTGOING',
            createdAt: '2026-10-01T10:00:00.000Z',
            counterparty: { receivingNumber: '+2340000001234' },
          },
        ],
        pagination: { page: 1, limit: 5, total: 1 },
      });
    }
    if (path.endsWith('/wallets')) {
      return Promise.resolve({
        data: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            customerId: customer.id,
            currency: 'NGN',
            status: 'ACTIVE',
          },
        ],
        total: 1,
      });
    }
    if (path.endsWith('/wallets/11111111-1111-4111-8111-111111111111/balance')) {
      return Promise.resolve({
        walletId: '11111111-1111-4111-8111-111111111111',
        customerId: customer.id,
        currency: 'NGN',
        balanceMinor: '350050',
        status: 'ACTIVE',
      });
    }
    if (path.endsWith('/profile')) {
      return Promise.resolve({
        displayName: customer.displayName,
        legalName: customer.legalName,
        dateOfBirth: '1990-06-12',
        nationality: 'NG',
      });
    }
    if (path.endsWith('/addresses')) {
      return Promise.resolve([
        {
          id: 'address-1',
          type: 'RESIDENTIAL',
          lineOne: '1 Synthetic Road',
          city: 'Abuja',
          state: 'FCT',
          country: 'NG',
          isPrimary: true,
        },
      ]);
    }
    if (path.endsWith('/contact-methods')) {
      return Promise.resolve([
        {
          id: 'contact-1',
          type: 'PHONE',
          value: fullPhone,
          isPrimary: true,
          verifiedAt: '2026-09-10T12:00:00.000Z',
        },
        { id: 'contact-2', type: 'EMAIL', value: fullEmail, isPrimary: false, verifiedAt: null },
      ]);
    }
    if (path.endsWith('/identity-documents')) return Promise.resolve([]);
    return Promise.resolve({ data: [], items: [] });
  });
}

/**
 * Minimal registration-review payload. Only `requirements` matters here: the remedy under test is
 * driven by the `commercial_configuration` row's state.
 */
function mockReview(overrides: Partial<Record<string, unknown>> = {}) {
  const base = {
    customerId: customer.id,
    reference: 'mn-\u2022\u2022\u2022\u20224321',
    customerType: 'INDIVIDUAL',
    customerStatus: 'ACTIVE',
    isSynthetic: false,
    defaults: { customerClass: { configured: false }, kyc: { level: 'LEVEL_1' } },
    onboardingWorkflow: { status: 'COMPLETED', eligibility: 'ELIGIBLE', completed: true },
    financialEligibility: 'ELIGIBLE',
    restrictions: { active: [] },
    identityConflicts: 0,
    trustedEvidence: { state: 'VERIFIED', verifiedKinds: ['BVN'] },
    wallet: null,
    requirements: [
      {
        code: 'commercial_configuration',
        label: 'Effective fees and limits configured for enabled products',
        state: 'OUTSTANDING',
        detail: 'WALLET_TRANSFER: fee not_configured',
      },
      { code: 'account_active', label: 'Account activated by MonieNaija', state: 'MET' },
      { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
    ],
    outstanding: ['commercial_configuration', 'wallet'],
    activatable: false,
    activationRoute: 'PATCH /api/v1/customers/:id',
    evaluatedAt: '2026-11-23T06:00:00.000Z',
    ...overrides,
  };
  // Layer over the full read set used by the workspace; only the review payload changes.
  mockCustomerReads();
  const shadow = (ApiClient.get as jest.Mock).getMockImplementation();
  (ApiClient.get as jest.Mock).mockImplementation((path: string, ...rest: unknown[]) => {
    if (String(path).endsWith('/registration-review')) return Promise.resolve(base);
    return shadow?.(path, ...rest);
  });
}

describe('Batch 1 Customer 360\u00b0 workspace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setPrincipal([
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_transactions',
      'customer.view_wallets',
      'customer.activate',
      'customer.suspend',
      'customer.close',
      'kyc.view',
      'customer.view_identity_documents',
    ]);
    mockCustomerReads();
  });

  test('does not request notification history without its dedicated view permission', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );

    expect(
      await view.findByText(
        'Notification availability and history are restricted to authorized roles.',
      ),
    ).toBeTruthy();
    expect(ApiClient.get).not.toHaveBeenCalledWith(
      `/internal/customers/${customer.id}/notifications`,
    );
  });

  test('shows ledger-backed balances, masked phone, readiness, eligibility and recent transactions', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );

    expect(await view.findByRole('heading', { name: 'Synthetic Customer 360' })).toBeTruthy();
    expect(await view.findByText("Account is open")).toBeTruthy();
    expect((await view.findAllByText('ELIGIBLE')).length).toBe(2);
    expect(await view.findByText('+234*****4321')).toBeTruthy();
    openTab(view, 'Wallets');
    expect(await view.findAllByText('₦3,500.50')).toEqual(expect.arrayContaining([]));
    expect((await view.findAllByText('₦3,500.50')).length).toBeGreaterThan(0);
    openTab(view, 'Activity');
    expect((await view.findAllByText('Wallet transfer')).length).toBeGreaterThan(0);
    expect(await view.findByText(/••••••1234/)).toBeTruthy();
    expect(view.queryByText('+2340000001234')).toBeNull();
    expect(view.queryByText(fullPhone)).toBeNull();
    expect(view.queryByText(fullEmail)).toBeNull();
    expect(view.container.querySelector('pre')).toBeNull();
    expect(ApiClient.get).toHaveBeenCalledWith(
      `/internal/customers/${customer.id}/wallets/11111111-1111-4111-8111-111111111111/balance`,
    );
    expect(ApiClient.get).toHaveBeenCalledWith(
      `/internal/customers/${customer.id}/transactions?page=1&limit=5`,
    );
    expect(ApiClient.get).not.toHaveBeenCalledWith(`/customers/${customer.id}/identity-documents`);
    expect(
      view.queryByRole('button', {
        name: /Provision Wallet|Submit KYC Assessment|Identity Documents/i,
      }),
    ).toBeNull();
  });

  test('loads authorized personal/contact/address APIs lazily and masks contact values until explicitly shown', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    expect(ApiClient.get).not.toHaveBeenCalledWith(`/customers/${customer.id}/contact-methods`);

    fireEvent.click(view.getByRole('tab', { name: "Details and contact" }));
    expect(await view.findByText('1 Synthetic Road')).toBeTruthy();
    expect(view.getByText('••••••4321')).toBeTruthy();
    expect(view.getByText('s•••@example.test')).toBeTruthy();
    expect(view.queryByText(fullPhone)).toBeNull();
    expect(view.queryByText(fullEmail)).toBeNull();
    expect(ApiClient.get).toHaveBeenCalledWith(`/customers/${customer.id}/profile`);
    expect(ApiClient.get).toHaveBeenCalledWith(`/customers/${customer.id}/addresses`);
    expect(ApiClient.get).toHaveBeenCalledWith(`/customers/${customer.id}/contact-methods`);

    fireEvent.click(view.getByRole('button', { name: 'Show values' }));
    expect(await view.findByText(fullPhone)).toBeTruthy();
    expect(await view.findByText(fullEmail)).toBeTruthy();
  });

  test('omits contact/address APIs and shows restricted empty states for a principal without their functions', async () => {
    setPrincipal(['customer.view']);
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('tab', { name: "Details and contact" }));
    expect(
      await view.findByText('Contact details are restricted to authorized contact-method viewers.'),
    ).toBeTruthy();
    expect(
      await view.findByText('Address details are restricted to authorized address viewers.'),
    ).toBeTruthy();
    expect(ApiClient.get).not.toHaveBeenCalledWith(`/customers/${customer.id}/addresses`);
    expect(ApiClient.get).not.toHaveBeenCalledWith(`/customers/${customer.id}/contact-methods`);
    expect(ApiClient.get).not.toHaveBeenCalledWith(`/customers/${customer.id}/identity-documents`);
  });

  test('shows explicit not-recorded states when profile, contacts and addresses are absent', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/profile'))
        return Promise.reject(Object.assign(new Error('not found'), { status: 404 }));
      if (path.endsWith('/addresses') || path.endsWith('/contact-methods'))
        return Promise.resolve([]);
      if (path.endsWith('/onboarding-readiness'))
        return Promise.resolve({ status: 'NOT_READY', onboardingStatus: null, missing: [] });
      if (path.endsWith('/eligibility'))
        return Promise.reject(Object.assign(new Error('not found'), { status: 404 }));
      if (path.endsWith('/phone-verification'))
        return Promise.resolve({ phones: [], activationGate: { verifiedPrimaryPhone: false } });
      if (path.endsWith('/identity-documents')) return Promise.resolve([]);
      return Promise.resolve({ items: [], data: [] });
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('tab', { name: "Details and contact" }));
    expect(await view.findByText('No profile is recorded yet.')).toBeTruthy();
    expect(view.getByText('No phone number or email is recorded.')).toBeTruthy();
    expect(view.getByText('No address is recorded.')).toBeTruthy();
    expect(view.getByText('No identity document is recorded.')).toBeTruthy();
  });

  test('lifecycle changes require confirmation and use the authenticated principal context', async () => {
    const onCustomerUpdated = jest.fn();
    (ApiClient.patch as jest.Mock).mockResolvedValue({ ...customer, status: 'SUSPENDED' });
    const view = render(
      <Customer360Workspace
        customer={customer}
        onBack={jest.fn()}
        onCustomerUpdated={onCustomerUpdated}
      />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    expect(view.getByRole('dialog')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));

    await waitFor(() => {
      expect(ApiClient.patch).toHaveBeenCalledWith(`/customers/${customer.id}`, {
        status: 'SUSPENDED',
      });
      expect(onCustomerUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'SUSPENDED' }),
      );
    });
  });

  test('C17 confirmation states the exact effect of the lifecycle decision before it is sent', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    const dialog = view.getByRole('dialog');
    expect(within(dialog).getByText('Current status')).toBeTruthy();
    expect(within(dialog).getByText('Requested status')).toBeTruthy();
    // The frame's load-bearing consequence: suspension is not a refund, reversal or deletion.
    expect(
      within(dialog).getByText(
        /restricts what this customer can do until the account is reactivated\. It is not a refund, reversal or deletion\./,
      ),
    ).toBeTruthy();
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('C02 Overview shows the at-a-glance strip and links into the Address evidence tab', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    const strip = view.getByLabelText('Customer at a glance');
    expect(within(strip).getByText('ACCOUNT')).toBeTruthy();
    expect(within(strip).getByText('Lifecycle only')).toBeTruthy();
    expect(within(strip).getByText('KYC ASSESSMENT')).toBeTruthy();
    expect(within(strip).getByText("Kyc")).toBeTruthy();
    expect(within(strip).getByText('NEXT ACTION')).toBeTruthy();
    // The frame's tab wording; the panel keeps documentary and physical verification distinct.
    expect(view.getByRole('tab', { name: "Proof of address" })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'See their address' }));
    expect(view.getByRole('tab', { name: "Proof of address" }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  test('C06 Wallets tab explains what a balance means and that missing is not zero', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    openTab(view, 'Wallets');
    const aside = await view.findByRole('article', { name: 'Balance meaning' });
    expect(aside.textContent).toMatch(/not a credit\s*facility/i);
    expect(aside.textContent).toMatch(/unavailable, not ₦0\.00/);
  });

  test('C22 a DRAFT customer shows the saved-draft notice and Not activated / Not assessed facts', async () => {
    const draft: DirectoryCustomer = {
      ...customer,
      id: 'cust-draft-test',
      status: 'DRAFT',
      kycLevel: 'NONE',
      kycStatus: 'PENDING',
    };
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/phone-verification'))
        return Promise.resolve({ phones: [], activationGate: { verifiedPrimaryPhone: false } });
      if (path.endsWith('/onboarding-readiness'))
        return Promise.resolve({ status: 'NOT_READY', missing: [] });
      if (path.endsWith('/eligibility'))
        return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
      return Promise.resolve({ items: [], data: [] });
    });
    const view = render(
      <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { level: 1 });
    const note = view.getByRole('note', { name: 'Saved registration draft' });
    expect(note.textContent).toMatch(
      /This registration is not finished\. Finish the steps below before the account can open\./i,
    );
    const strip = view.getByLabelText('Customer at a glance');
    expect(strip.textContent).toMatch(/ACCOUNT\s*Draft\s*Not activated/);
    expect(strip.textContent).toMatch(/KYC ASSESSMENT\s*Not assessed/);
  });

  test('C18/C19 a recorded lifecycle change is shown with its effect and can be refreshed', async () => {
    (ApiClient.patch as jest.Mock).mockResolvedValue({ ...customer, status: 'SUSPENDED' });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/customers/${customer.id}`)
        return Promise.resolve({ ...customer, status: 'SUSPENDED' });
      if (path.endsWith('/phone-verification'))
        return Promise.resolve({ activationGate: { verifiedPrimaryPhone: true }, phones: [] });
      if (path.endsWith('/transactions?'))
        return Promise.resolve({ items: [], pagination: { page: 1, limit: 5, total: 0 } });
      if (path.endsWith('/wallets')) return Promise.resolve({ data: [], total: 0 });
      return Promise.resolve({ items: [], data: [] });
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    const panel = await view.findByRole('region', { name: 'Customer change recorded' });
    expect(panel.textContent).toMatch(/Changed item\s*Account lifecycle: ACTIVE → SUSPENDED/);
    expect(panel.textContent).toMatch(/Recorded at/);
    expect(panel.textContent).toMatch(/Actor/);
    fireEvent.click(within(panel).getByRole('button', { name: 'Refresh and verify' }));
    expect(await within(panel).findByText(/Reopened record shows SUSPENDED/)).toBeTruthy();
  });

  test('C09 Access & support tab states access safely without exposing the customer PIN', async () => {
    setPrincipal(['customer.view', 'customer.suspend', 'customer.manage_support_case']);
    const navigate = jest.fn();
    const view = render(
      <Customer360Workspace
        customer={customer}
        onBack={jest.fn()}
        onCustomerUpdated={jest.fn()}
        onNavigate={navigate}
      />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    openTab(view, 'Access & support');
    const panel = view.getByRole('tabpanel', { name: /Sign-in and support/i });
    expect(within(panel).getByRole('heading', { name: 'Customer access' })).toBeTruthy();
    expect(within(panel).getByText('Verified')).toBeTruthy();
    // The frame's containment statement: no credential issuance, no PIN visibility.
    expect(within(panel).getByText(/Staff never see or set a customer’s PIN\./i)).toBeTruthy();
    expect(within(panel).getByText(/Staff never see or choose the customer PIN\./)).toBeTruthy();
    const support = within(panel).getByRole('button', { name: "Support cases" });
    fireEvent.click(support);
    expect(navigate).toHaveBeenCalledWith('support', customer.id);
    // The suspension review reuses the C17 exact-effect dialog rather than acting directly.
    fireEvent.click(within(panel).getByRole('button', { name: "Suspend or close account" }));
    expect(view.getByRole('dialog')).toBeTruthy();
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('lifecycle success requires the requested customer and target status', async () => {
    const callback = jest.fn();
    (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
      ...customer,
      id: 'different-customer',
      status: 'SUSPENDED',
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={callback} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    expect(await view.findByText(/status change could not be confirmed/)).toBeTruthy();
    expect(callback).not.toHaveBeenCalled();
    expect(view.queryByText(/Customer status updated to/)).toBeNull();
  });

  test('late lifecycle changes cannot update a newly selected customer', async () => {
    let resolvePatch!: (value: DirectoryCustomer) => void;
    (ApiClient.patch as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePatch = resolve;
        }),
    );
    const callback = jest.fn();
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={callback} />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    view.rerender(
      <Customer360Workspace
        customer={{ ...customer, id: 'other', displayName: 'Other Customer' }}
        onBack={jest.fn()}
        onCustomerUpdated={callback}
      />,
    );
    await act(async () => {
      resolvePatch({ ...customer, status: 'SUSPENDED' });
    });
    expect(callback).not.toHaveBeenCalled();
    expect(view.queryByText(/Customer status updated to/)).toBeNull();
  });

  test('a customer with no recorded name is identified by their reference, not by an absence', async () => {
    // A directory record can exist with no profile row at all. The old fallback rendered the words
    // "Name not recorded" as the page title, which reads as the customer's name.
    const unnamed: DirectoryCustomer = { ...customer, displayName: null, legalName: null };
    const view = render(
      <Customer360Workspace customer={unnamed} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );

    const heading = await view.findByRole('heading', { level: 1 });
    expect(heading.textContent).not.toMatch(/name not recorded/i);
    // The reference staff already quote on the phone is what identifies them.
    expect(heading.textContent).toMatch(/A customer/i);
    expect(heading.textContent).toMatch(/••••/);
    expect(view.getByTestId('c360-name-not-recorded').textContent).toMatch(/no name recorded/i);
  });

  test('a customer who does have a name is still titled by that name', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByRole('heading', { level: 1, name: 'Synthetic Customer 360' });
    expect(view.queryByTestId('c360-name-not-recorded')).toBeNull();
  });

  test('the activation confirmation names an unnamed customer by their reference', async () => {
    // The confirmation is the second place the customer is named. On an unnamed record it must open
    // with the same identifier as the page title and explain the absence, rather than putting the
    // words "Name not recorded" where a name belongs.
    const unnamed: DirectoryCustomer = {
      ...customer,
      status: 'DRAFT',
      displayName: null,
      legalName: null,
    };
    (ApiClient.patch as jest.Mock).mockResolvedValue({ ...unnamed, status: 'ACTIVE' });
    const view = render(
      <Customer360Workspace customer={unnamed} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );

    const heading = await view.findByRole('heading', { level: 1 });
    const title = (heading.textContent ?? '').trim();
    expect(title).toMatch(/^Customer /);

    fireEvent.click(view.getByRole('button', { name: 'Activate' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));

    const confirmation = await view.findByText(/is now ACTIVE/);
    const sentence = confirmation.textContent ?? '';
    expect(sentence.startsWith(title)).toBe(true);
    expect(sentence).toMatch(/no recorded name, so the reference above identifies them/i);
    expect(sentence).not.toMatch(/name not recorded/i);
  });

  test('the transaction deep link carries the selected customer context without a UUID form', async () => {
    const onNavigate = jest.fn();
    const view = render(
      <Customer360Workspace
        customer={customer}
        onBack={jest.fn()}
        onCustomerUpdated={jest.fn()}
        onNavigate={onNavigate}
      />,
    );
    await view.findByRole('heading', { name: 'Synthetic Customer 360' });
    openTab(view, 'Activity');
    fireEvent.click(view.getByRole('button', { name: 'Open all transactions' }));
    expect(onNavigate).toHaveBeenCalledWith('transfers', customer.id);
    expect(view.queryByPlaceholderText(/customer id|uuid/i)).toBeNull();
  });

  test('failed and malformed wallet and activity reads do not appear as empty', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/wallets')) return Promise.reject(new Error('wallet unavailable'));
      if (path.includes('/transactions?')) return Promise.resolve({});
      return Promise.resolve({});
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    openTab(view, 'Wallets');
    expect(await view.findByText('Wallet information is unavailable.')).toBeTruthy();
    expect(view.queryByText('No financial wallets are recorded for this customer.')).toBeNull();
    expect(view.queryByText('0 wallets')).toBeNull();
    openTab(view, 'Activity');
    expect(view.getByText('Recent transactions are unavailable.')).toBeTruthy();
    expect(view.queryByText('No recent transactions are available.')).toBeNull();
  });

  test('large monetary strings retain exact precision and non-NGN units remain explicit', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/wallets'))
        return Promise.resolve({
          data: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              customerId: customer.id,
              currency: 'NGN',
              status: 'ACTIVE',
            },
          ],
          total: 1,
        });
      if (path.endsWith('/wallets/22222222-2222-4222-8222-222222222222/balance'))
        return Promise.resolve({
          walletId: '22222222-2222-4222-8222-222222222222',
          customerId: customer.id,
          status: 'ACTIVE',
          currency: 'NGN',
          balanceMinor: '900719925474099301',
        });
      if (path.includes('/transactions?'))
        return Promise.resolve({
          items: [
            {
              id: 'x',
              type: 'TRANSFER',
              status: 'DONE',
              amountMinor: '1200',
              currency: 'USD',
              direction: 'OUTGOING',
              createdAt: '2026-01-01',
            },
          ],
        });
      return Promise.resolve({});
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    openTab(view, 'Wallets');
    expect(await view.findByText('₦9,007,199,254,740,993.01')).toBeTruthy();
    openTab(view, 'Activity');
    expect(view.getByText('USD 1,200 minor units')).toBeTruthy();
  });

  test.each([
    [
      'wrong customer',
      {
        data: [
          {
            id: '11111111-1111-4111-8111-111111111111',
            customerId: 'other',
            currency: 'NGN',
            status: 'ACTIVE',
          },
        ],
        total: 1,
      },
    ],
    ['malformed row', { data: [null], total: 1 }],
    ['wrong total', { data: [], total: 1 }],
    [
      'duplicate',
      {
        data: Array(2).fill({
          id: '11111111-1111-4111-8111-111111111111',
          customerId: customer.id,
          currency: 'NGN',
          status: 'ACTIVE',
        }),
        total: 2,
      },
    ],
    [
      'invalid identifier',
      {
        data: [{ id: '../wallet', customerId: customer.id, currency: 'NGN', status: 'ACTIVE' }],
        total: 1,
      },
    ],
  ])('rejects %s wallet list before balance requests', async (_name, page) => {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/wallets')) return Promise.resolve(page);
      return Promise.resolve({});
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    openTab(view, 'Wallets');
    expect(await view.findByText('Wallet information is unavailable.')).toBeTruthy();
    expect(view.queryByText('No financial wallets are recorded for this customer.')).toBeNull();
    expect(
      (ApiClient.get as jest.Mock).mock.calls.some(([path]) => path.includes('/balance')),
    ).toBe(false);
  });

  test.each([
    ['wallet', { walletId: 'wrong' }],
    ['customer', { customerId: 'other' }],
    ['currency', { currency: 'USD' }],
    ['amount', { balanceMinor: 9007199254740992 }],
    ['status', { status: 'UNKNOWN' }],
  ])('does not display mismatched balance %s', async (_name, change) => {
    const id = '11111111-1111-4111-8111-111111111111';
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/wallets'))
        return Promise.resolve({
          data: [{ id, customerId: customer.id, currency: 'NGN', status: 'ACTIVE' }],
          total: 1,
        });
      if (path.endsWith('/balance'))
        return Promise.resolve({
          walletId: id,
          customerId: customer.id,
          currency: 'NGN',
          status: 'ACTIVE',
          balanceMinor: '350050',
          ...change,
        });
      return Promise.resolve({});
    });
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    openTab(view, 'Wallets');
    expect(await view.findByText('Balance unavailable')).toBeTruthy();
    expect(view.queryByText('₦3,500.50')).toBeNull();
  });

  test('customer tabs use roving focus and arrow keys', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByText("Account is open");
    const overview = view.getByRole('tab', { name: 'Overview' });
    overview.focus();
    fireEvent.keyDown(overview, { key: 'ArrowRight' });
    const personal = view.getByRole('tab', { name: "Details and contact" });
    expect(document.activeElement).toBe(personal);
    expect(personal.getAttribute('aria-selected')).toBe('true');
    expect(overview.getAttribute('tabindex')).toBe('-1');
    await view.findByText('1 Synthetic Road');
  });

  test('lifecycle dialog traps focus, closes with Escape and restores its trigger', async () => {
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await view.findByText("Account is open");
    const trigger = view.getByRole('button', { name: 'Suspend' });
    trigger.focus();
    fireEvent.click(trigger);
    const cancel = view.getByRole('button', { name: 'Cancel' });
    const confirm = view.getByRole('button', { name: 'Confirm change' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(view.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('shows a saved send record after confirmation and reopens history with a GET only', async () => {
    setPrincipal([
      'customer.view',
      'customer.view_contact_methods',
      'notification.view_deliveries',
      'notification.customer_send',
    ]);
    const notificationsPath = `/internal/customers/${customer.id}/notifications`;
    const workspaceBody = (historyCount: number) => ({
      customerId: customer.id,
      canSend: true,
      sms: {
        available: true,
        reason: null,
        destinationMasked: '+234*****4321',
        deliveryMode: 'SIMULATED',
        simulated: true,
      },
      push: { available: false, reason: 'Unavailable' },
      inApp: { available: false, reason: 'Unavailable' },
      history: {
        data: Array.from({ length: historyCount }, (_, i) => ({
          deliveryId: `delivery-${i}`,
          sender: 'Staff user',
          sentAt: '2026-12-01T10:00:00.000Z',
          channel: 'SMS',
          status: 'SENT',
          outcome: 'SIMULATED',
          initialOutcome: null,
          simulated: true,
          handsetReceipt: 'NOT_CONFIRMED',
          message: 'Synthetic message',
        })),
        page: 1,
        limit: 20,
        total: historyCount,
        totalPages: 1,
        hasNextPage: false,
      },
    });
    let historyCount = 0;
    mockCustomerReads();
    const shadow = (ApiClient.get as jest.Mock).getMockImplementation();
    (ApiClient.get as jest.Mock).mockImplementation((path: string, ...rest: unknown[]) => {
      if (path === notificationsPath) return Promise.resolve(workspaceBody(historyCount));
      return shadow?.(path, ...rest);
    });
    (ApiClient.post as jest.Mock).mockImplementation((path: string) => {
      if (path === `${notificationsPath}/previews`) {
        return Promise.resolve({
          previewId: 'preview-1',
          customerId: customer.id,
          channel: 'SMS',
          destinationMasked: '+234*****4321',
          message: 'Synthetic message',
          deliveryMode: 'SIMULATED',
          simulated: true,
          expiresAt: '2026-12-13T12:00:00.000Z',
        });
      }
      historyCount = 1;
      return Promise.resolve({
        deliveryId: 'delivery-0',
        customerId: customer.id,
        channel: 'SMS',
        status: 'SENT',
        outcome: 'SIMULATED',
        simulated: true,
        handsetReceipt: 'NOT_CONFIRMED',
        createdAt: '2026-12-13T10:00:00.000Z',
        sentAt: '2026-12-13T10:00:00.000Z',
      });
    });

    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Send notification' }));
    fireEvent.change(await view.findByLabelText(/message/i), {
      target: { value: 'Synthetic message' },
    });
    fireEvent.click(await view.findByRole('button', { name: 'Preview message' }));
    fireEvent.click(await view.findByRole('button', { name: 'Confirm and send' }));

    const card = await view.findByTestId('customer-saved-send-card');
    expect(within(card).getByTestId('customer-saved-send-outcome').textContent).toBeTruthy();
    expect(within(card).getByText('Not confirmed')).toBeTruthy();
    expect(within(card).getByText(/no handset message was sent/)).toBeTruthy();
    fireEvent.click(within(card).getByTestId('customer-saved-send-reopen'));
    await waitFor(() => expect(view.getByTestId('customer-notification-history-row')).toBeTruthy());
    expect(ApiClient.post).not.toHaveBeenCalledWith(notificationsPath);
  });
});

test('read-only principal cannot use lifecycle actions despite lifecycle scopes', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view', 'customer.suspend', 'customer.close', 'customer.activate']);
  useAuthStore.setState((state) => ({
    principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
  }));
  mockCustomerReads();
  const view = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  await view.findByRole('heading', { name: 'Synthetic Customer 360' });
  expect(view.queryByRole('button', { name: 'Suspend' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Close customer' })).toBeNull();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});
test('unconfirmed lifecycle outcome cannot be retried in the same workspace', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view', 'customer.suspend']);
  mockCustomerReads();
  (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
    ...customer,
    id: 'other',
    status: 'SUSPENDED',
  });
  const view = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
  fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
  expect(await view.findByText(/status change could not be confirmed/)).toBeTruthy();
  expect((view.getByRole('button', { name: 'Confirm change' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect((view.getByRole('button', { name: 'Suspend' }) as HTMLButtonElement).disabled).toBe(true);
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
});
test('lifecycle confirmation synchronously prevents duplicate writes', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view', 'customer.suspend']);
  mockCustomerReads();
  let resolve!: (value: any) => void;
  const pending = new Promise((r) => (resolve = r));
  (ApiClient.patch as jest.Mock).mockReturnValueOnce(pending);
  const view = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
  const confirm = view.getByRole('button', { name: 'Confirm change' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  await act(async () => {
    resolve({ ...customer, status: 'SUSPENDED' });
    await pending;
  });
});

test('personal draft requires explicit confirmation before tab change or return to directory', async () => {
  jest.clearAllMocks();
  setPrincipal([
    'customer.view',
    'customer.create',
    'customer.view_address',
    'customer.view_contact_methods',
    'customer.view_identity_documents',
    'kyc.review',
  ]);
  mockCustomerReads();
  const onBack = jest.fn();
  const view = render(
    <Customer360Workspace customer={customer} onBack={onBack} onCustomerUpdated={jest.fn()} />,
  );
  fireEvent.click(view.getByRole('tab', { name: "Details and contact" }));
  fireEvent.click(await view.findByRole('button', { name: 'Edit profile' }));
  fireEvent.change(view.getByLabelText(/Name of the role/), { target: { value: 'Unfinished name' } });
  fireEvent.click(view.getByRole('tab', { name: 'Overview' }));
  expect(view.getByRole('dialog', { name: 'Leave personal information?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect((view.getByLabelText(/Name of the role/) as HTMLInputElement).value).toBe('Unfinished name');
  fireEvent.click(view.getByRole('button', { name: /← All customers/i }));
  expect(onBack).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('Proof of Address draft is guarded on tab change and return to directory', async () => {
  jest.clearAllMocks();
  setPrincipal([
    'customer.view',
    'customer.view_address',
    'customer.view_proof_of_address_metadata',
    'customer.upload_proof_of_address',
  ]);
  mockCustomerReads();
  const old = (ApiClient.get as jest.Mock).getMockImplementation()!;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/proof-of-address/capabilities'))
      return Promise.resolve({ enabled: true, maxUploadBytes: 1048576 });
    if (path.includes('/proof-of-address?page='))
      return Promise.resolve({ items: [], page: 1, limit: 20, total: 0 });
    return old(path);
  });
  const onBack = jest.fn();
  const view = render(
    <Customer360Workspace customer={customer} onBack={onBack} onCustomerUpdated={jest.fn()} />,
  );
  fireEvent.click(view.getByRole('tab', { name: "Proof of address" }));
  fireEvent.change(await view.findByLabelText('Issuer (optional)'), {
    target: { value: 'Synthetic issuer' },
  });
  fireEvent.click(view.getByRole('tab', { name: 'Overview' }));
  expect(view.getByRole('dialog', { name: 'Leave Proof of Address?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect((view.getByLabelText('Issuer (optional)') as HTMLInputElement).value).toBe(
    'Synthetic issuer',
  );
  fireEvent.click(view.getByRole('button', { name: /← All customers/i }));
  expect(onBack).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('lifecycle conflict requires a fresh matching record and explicit audit review', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view', 'customer.suspend']);
  mockCustomerReads();
  (ApiClient.patch as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('conflict'), { status: 409 }),
  );
  const oldGet = (ApiClient.get as jest.Mock).getMockImplementation()!;
  let reviewMode = 'failure';
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === `/internal/customers/${customer.id}`) {
      if (reviewMode === 'failure') return Promise.reject(new Error('offline'));
      if (reviewMode === 'wrong') return Promise.resolve({ ...customer, id: 'other-customer' });
      return Promise.resolve({ ...customer, status: 'SUSPENDED' });
    }
    return oldGet(path);
  });
  const onBack = jest.fn();
  const Harness = () => {
    const [current, setCurrent] = React.useState(customer);
    return (
      <Customer360Workspace customer={current} onBack={onBack} onCustomerUpdated={setCurrent} />
    );
  };
  const view = render(<Harness />);
  fireEvent.click(view.getByRole('button', { name: 'Suspend' }));
  fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
  expect(await view.findByText(/The account was not opened, because someone changed the status while you were here\. Refresh, check the status and try again\. Nothing changed\./i)).toBeTruthy();
  expect((view.getByRole('button', { name: 'Confirm change' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(view.getByRole('button', { name: "Refresh this customer" }));
  await view.findByText(/review could not be loaded/);
  expect(
    view.queryByRole('button', { name: "I have checked" }),
  ).toBeNull();
  reviewMode = 'wrong';
  fireEvent.click(view.getByRole('button', { name: "Refresh this customer" }));
  await waitFor(() =>
    expect(
      (ApiClient.get as jest.Mock).mock.calls.filter(
        ([path]) => path === `/internal/customers/${customer.id}`,
      ),
    ).toHaveLength(2),
  );
  expect(
    view.queryByRole('button', { name: "I have checked" }),
  ).toBeNull();
  reviewMode = 'ok';
  fireEvent.click(view.getByRole('button', { name: "Refresh this customer" }));
  const acknowledge = await view.findByRole('button', {
    name: "I have checked",
  });
  expect(view.getByText("Status now:", { exact: false }).textContent).toMatch(
    'SUSPENDED',
  );
  fireEvent.click(acknowledge);
  expect(view.queryByRole('heading', { name: "Check this customer first" })).toBeNull();
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
});

test('wallet drawer presents only the validated customer wallet and restores focus', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view', 'customer.view_wallets']);
  mockCustomerReads();
  const view = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  openTab(view, 'Wallets');
  const trigger = await view.findByRole('button', { name: 'View NGN wallet details' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = view.getByRole('dialog', { name: 'Wallet details' });
  // The drawer shows the masked identifier, not the internal wallet id: staff never need the raw
  // account id copied out of a customer record, and the printable statement masks it identically.
  expect(within(dialog).getByText('•••• 1111')).toBeTruthy();
  expect(within(dialog).queryByText('11111111-1111-4111-8111-111111111111')).toBeNull();
  expect(within(dialog).getByText('₦3,500.50')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(view.queryByRole('dialog', { name: 'Wallet details' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});
test('wallet drawer is absent without wallet permission or when the returned wallet belongs to another customer', async () => {
  jest.clearAllMocks();
  setPrincipal(['customer.view']);
  mockCustomerReads();
  const view = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  openTab(view, 'Wallets');
  await view.findByText('Wallet information is restricted to authorized wallet viewers.');
  expect(view.queryByRole('button', { name: /wallet details/ })).toBeNull();
  view.unmount();
  setPrincipal(['customer.view_wallets']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    data: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        customerId: 'other',
        currency: 'NGN',
        status: 'ACTIVE',
      },
    ],
    total: 1,
  });
  const other = render(
    <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  openTab(other, 'Wallets');
  await other.findByText('Wallet information is unavailable.');
  expect(other.queryByRole('button', { name: /wallet details/ })).toBeNull();
});

/**
 * B02 — the refusals and the post-activation refresh, as staff experience them.
 *
 * Before the fix every `400` from the governed lifecycle route was rendered as "blocked by a
 * customer lifecycle rule", which hid the verified-primary-phone reason that the server had
 * actually returned and that staff could actually fix.
 */
describe('B02 — activation refusals and post-activation refresh', () => {
  const draft: DirectoryCustomer = { ...customer, status: 'DRAFT' };
  const activationReview = {
    customerId: draft.id,
    reference: 'mn-••••4321',
    customerType: 'INDIVIDUAL',
    customerStatus: 'DRAFT',
    isSynthetic: false,
    defaults: {
      customerClass: {
        configured: true,
        classCode: 'STANDARD',
        className: 'Standard',
        source: 'TIER_DEFAULT',
        effectiveFrom: null,
      },
      kyc: { level: 'LEVEL_1', status: 'APPROVED', assessment: null },
    },
    onboardingWorkflow: { status: null, eligibility: null, completed: false },
    financialEligibility: 'ELIGIBLE',
    restrictions: { active: [] },
    identityConflicts: 0,
    trustedEvidence: { state: 'VERIFIED', verifiedKinds: ['BVN'] },
    wallet: null,
    requirements: [
      { code: 'phone_verified', label: 'Phone verified', state: 'OUTSTANDING' },
      { code: 'account_active', label: 'Account activated by MonieNaija', state: 'OUTSTANDING' },
      { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
    ],
    outstanding: ['phone_verified', 'account_active', 'wallet'],
    activatable: false,
    activationRoute: 'PATCH /api/v1/customers/:id',
    evaluatedAt: '2026-12-01T00:00:00.000Z',
  };

  /**
   * The activated fixture: lifecycle ACTIVE, onboarding workflow READY with nothing missing, and the
   * customer's wallet still unclaimed — the exact combination that made the old card contradict
   * itself ("onboarding workflow is complete", zero outstanding steps, wallet setup outstanding).
   */
  const activatedCustomer: DirectoryCustomer = { ...customer, status: 'ACTIVE' };
  const activatedReview = {
    ...activationReview,
    customerStatus: 'ACTIVE',
    requirements: [
      { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
      { code: 'account_active', label: 'Account activated by MonieNaija', state: 'MET' },
      { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
    ],
    outstanding: ['wallet'],
    activatable: true,
  };

  /**
   * C16: the class panel verifies its catalogue/history reads, so the B02
   * fixtures must answer them in contract shape. The old default
   * `{ items: [], data: [], total: 0 }` envelope is now (correctly) an
   * unverified-read ErrorState alert beside the lifecycle alert, which made
   * the singular findByRole('alert') below match two alerts. The effective
   * class mirrors the registration review's STANDARD tier default.
   */
  function mockCustomerClassRead(path: string) {
    if (path === '/internal/customer-classes')
      return Promise.resolve([
        {
          code: 'STANDARD',
          name: 'Standard',
          status: 'ACTIVE',
          enabled: true,
          configurationStatus: 'CONFIGURED',
        },
      ]);
    if (path.endsWith('/class/history')) return Promise.resolve([]);
    if (path.endsWith('/class'))
      return Promise.resolve({
        classCode: 'STANDARD',
        className: 'Standard',
        version: 0,
        source: 'TIER_DEFAULT',
        resolution: 'TIER_DEFAULT',
        explicitStaffAssignment: false,
      });
    return null;
  }

  /**
   * C22: the saved-draft overview verifies its reads too, so the B02 draft
   * fixture must answer them in contract shape. The old default
   * `{ items: [], data: [], total: 0 }` envelope has no `pagination.total`,
   * so the workspace cannot prove the transaction read empty and passes a
   * nonEmpty read with zero rows; batch10 correctly renders that as an
   * unverified-read alert ("Transactions each day could not be verified…")
   * beside the lifecycle alert, which made the singular findByRole('alert')
   * below match two alerts — the same failure mode as the C16 class reads
   * above. The profile envelope was likewise not a profile. Answer all
   * three reads as the real endpoints do: a named profile, an authoritative
   * empty transaction page, and no wallets.
   */
  function mockDraftOverviewRead(path: string) {
    if (path.endsWith('/profile'))
      return Promise.resolve({ displayName: draft.displayName, legalName: draft.legalName });
    if (path.includes('/transactions?'))
      return Promise.resolve({
        items: [],
        pagination: { page: 1, limit: 5, total: 0, totalPages: 0, hasNextPage: false },
      });
    if (path.endsWith('/wallets')) return Promise.resolve({ data: [], total: 0 });
    return null;
  }

  function mockActivatedCustomerReads() {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/phone-verification')) {
        return Promise.resolve({
          customerId: activatedCustomer.id,
          customerStatus: 'ACTIVE',
          phones: [
            {
              isPrimary: true,
              maskedValue: '+234*****4321',
              verifiedAt: '2026-11-01T00:00:00.000Z',
            },
          ],
          activationGate: { verifiedPrimaryPhone: true },
        });
      }
      // READY with no missing steps: the workflow alone would claim everything is finished.
      if (path.endsWith('/onboarding-readiness'))
        return Promise.resolve({ status: 'READY', onboardingStatus: 'COMPLETED', missing: [] });
      if (path.endsWith('/registration-review')) return Promise.resolve(activatedReview);
      if (path.endsWith('/eligibility'))
        return Promise.resolve({ status: 'ELIGIBLE', statusChangedAt: '2026-11-01T00:00:00.000Z' });
      const classRead = mockCustomerClassRead(path);
      if (classRead) return classRead;
      return Promise.resolve({ items: [], data: [], total: 0 });
    });
  }

  function mockDraftReads(overrides: { phoneVerified?: boolean } = {}) {
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/phone-verification')) {
        return Promise.resolve({
          customerId: draft.id,
          customerStatus: draft.status,
          phones: overrides.phoneVerified
            ? [
                {
                  isPrimary: true,
                  maskedValue: '+234*****4321',
                  verifiedAt: '2026-11-01T00:00:00.000Z',
                },
              ]
            : [{ isPrimary: true, maskedValue: '+234*****4321', verifiedAt: null }],
          activationGate: { verifiedPrimaryPhone: Boolean(overrides.phoneVerified) },
        });
      }
      if (path.endsWith('/onboarding-readiness'))
        return Promise.resolve({
          status: 'NOT_READY',
          onboardingStatus: null,
          missing: ['customer_active'],
        });
      if (path.endsWith('/registration-review')) return Promise.resolve(activationReview);
      if (path.endsWith('/eligibility'))
        return Promise.resolve({ status: 'ELIGIBLE', statusChangedAt: '2026-11-01T00:00:00.000Z' });
      const overviewRead = mockDraftOverviewRead(path);
      if (overviewRead) return overviewRead;
      const classRead = mockCustomerClassRead(path);
      if (classRead) return classRead;
      return Promise.resolve({ items: [], data: [], total: 0 });
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.suspend',
      'customer.view_wallets',
      'customer.view_transactions',
    ]);
  });

  test('an unverified-phone refusal names the phone reason and the next action', async () => {
    mockDraftReads();
    (ApiClient.patch as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('Customer activation requires a verified primary phone'), {
        status: 400,
        code: 'Bad Request',
      }),
    );
    const view = render(
      <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Activate' }));
    // The dialog warns before the attempt, because the review already knows the phone is missing.
    expect(await view.findByTestId('b02-confirm-phone-missing')).toBeTruthy();
    // The C22 draft overview settled on its verified reads (authoritative
    // empty activity), so no unverified-read alert is on screen before the
    // attempt: the refusal below must be the only alert.
    expect(await view.findByRole('note', { name: "No activity yet" })).toBeTruthy();
    expect(view.queryAllByRole('alert')).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    const alert = await view.findByRole('alert');
    expect(view.getAllByRole('alert')).toHaveLength(1);
    expect(alert.textContent).toMatch(/Yes/i);
    expect(alert.textContent).toMatch(/Details and contact/i);
    expect(alert.textContent).toMatch(/Nothing was changed/i);
    // It must NOT be the generic lifecycle message that hid the reason.
    expect(alert.textContent).not.toMatch(/blocked by a customer lifecycle rule/i);
  });

  test('a non-phone 400 keeps the lifecycle wording rather than blaming the phone', async () => {
    mockDraftReads({ phoneVerified: true });
    (ApiClient.patch as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('Invalid customer status transition from DRAFT to ACTIVE'), {
        status: 400,
        code: 'Bad Request',
      }),
    );
    const view = render(
      <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Activate' }));
    // As above: the verified C22 overview raises no alert of its own, so
    // the lifecycle refusal must be the only alert.
    expect(await view.findByRole('note', { name: "No activity yet" })).toBeTruthy();
    expect(view.queryAllByRole('alert')).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    const alert = await view.findByRole('alert');
    expect(view.getAllByRole('alert')).toHaveLength(1);
    expect(alert.textContent).toMatch(/The account was not opened, because this status cannot be changed that way\. Check the status above\. Nothing changed\./i);
    expect(alert.textContent).not.toMatch(/Yes/i);
  });

  test('the activation summary states the staff outcome and the customer outcome together', async () => {
    // The readiness card read only the onboarding workflow, so on an activated customer it said
    // "the onboarding workflow is complete" with zero outstanding steps while the review beside it
    // reported wallet setup outstanding. Both facts belong in one summary, in that order.
    mockActivatedCustomerReads();
    const view = render(
      <Customer360Workspace
        customer={activatedCustomer}
        onBack={jest.fn()}
        onCustomerUpdated={jest.fn()}
      />,
    );

    expect(await view.findByText("Account is open")).toBeTruthy();
    const detail = await view.findByTestId('b02-readiness-detail');
    expect(detail.textContent).toBe(
      'Staff activation complete. The customer still needs to set up their wallet.',
    );
    // The sentence must come from the readiness result, not a hard-coded string per customer.
    expect(detail.textContent).not.toMatch(/onboarding workflow is complete/);

    // Every count says which list it covers. "Outstanding staff step" used to sit here counting
    // workflow tasks while the review below counted readiness requirements, so two correct numbers
    // read as a contradiction.
    const card = detail.closest('article') as HTMLElement;
    expect(card.textContent).toMatch(/outstanding onboarding task/);
    expect(card.textContent).not.toMatch(/outstanding staff step/);
    // On an ACTIVE customer activation is done, so the readiness half must not claim a staff blocker.
    expect(card.textContent).toMatch(/Our part is done\. The customer makes their own password and wallet in the app\./i);
  });

  test("the readiness card does not make the customer's wallet a condition of staff activation", async () => {
    // The draft fixture: gate passes, phone and account activation outstanding, wallet outstanding.
    // Counting the wallet as a precondition told staff to wait for something only the customer can
    // do, in their own app, after activation.
    mockDraftReads();
    const view = render(
      <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const owned = await view.findByTestId('b02-readiness-owned');
    expect(owned.textContent).toMatch(/does not block staff activation/i);
    expect(owned.textContent).toMatch(/taken in their app/i);
    // The old sentence implied both sides had to be clear before activation.
    expect(owned.textContent).not.toMatch(/Both must be clear/i);
    // The headline still says activation has not happened, because it has not.
    expect(view.getByTestId('b02-readiness-headline').textContent).toBe("Not open yet");
  });

  test('an active customer keeps "Staff activation complete" beside the customer\'s own step', async () => {
    mockActivatedCustomerReads();
    const view = render(
      <Customer360Workspace
        customer={activatedCustomer}
        onBack={jest.fn()}
        onCustomerUpdated={jest.fn()}
      />,
    );
    expect(await view.findByText("Account is open")).toBeTruthy();
    const owned = await view.findByTestId('b02-readiness-owned');
    // Nothing on the card says the activation still has to happen.
    expect(owned.textContent).toMatch(/blocks the activation already recorded/i);
    const card = owned.closest('article') as HTMLElement;
    expect(card.textContent).not.toMatch(
      /stays blocked|still blocked|before the customer can be activated/i,
    );
  });

  test('activation refreshes the dependent panels and removes the activate action', async () => {
    mockDraftReads({ phoneVerified: true });
    (ApiClient.patch as jest.Mock).mockResolvedValue({ ...draft, status: 'ACTIVE' });
    const updates: DirectoryCustomer[] = [];
    const Harness = () => {
      const [current, setCurrent] = React.useState<DirectoryCustomer>(draft);
      return (
        <Customer360Workspace
          customer={current}
          onBack={jest.fn()}
          onCustomerUpdated={(next) => {
            updates.push(next);
            setCurrent(next);
          }}
        />
      );
    };
    const view = render(<Harness />);
    const reviewCallsBefore = (ApiClient.get as jest.Mock).mock.calls.filter(([path]) =>
      String(path).endsWith('/registration-review'),
    ).length;
    fireEvent.click(await view.findByRole('button', { name: 'Activate' }));
    fireEvent.click(view.getByRole('button', { name: 'Confirm change' }));
    await waitFor(() => expect(updates.some((item) => item.status === 'ACTIVE')).toBe(true));

    // Dependent panels re-read after the transition instead of showing the pre-activation snapshot.
    await waitFor(() => {
      const reviewCallsAfter = (ApiClient.get as jest.Mock).mock.calls.filter(([path]) =>
        String(path).endsWith('/registration-review'),
      ).length;
      expect(reviewCallsAfter).toBeGreaterThan(reviewCallsBefore);
    });
    // The activation action is gone; suspension remains the available lifecycle change.
    expect(view.queryByRole('button', { name: 'Activate' })).toBeNull();
    expect(view.getByRole('button', { name: 'Suspend' })).toBeTruthy();
    expect(view.getByRole('status').textContent).toMatch(/Our part is done\. The customer makes their own password and wallet in the app\./i);
  });
});

describe('Operating decision — recorded decision vs admission gate', () => {
  beforeEach(() => {
    restrictionRows = [];
  });
  /**
   * These three states are the ones staff could not tell apart: a recorded decision, no recorded
   * decision (the normal case), and a failed read. The screen must never present the absence of a
   * decision as a refusal, and never present the live admission gate as a recorded decision.
   */

  function overrideEligibility(
    handler: () => Promise<unknown>,
    operatingStatus?: Record<string, unknown>,
  ) {
    const base = (ApiClient.get as jest.Mock).getMockImplementation();
    (ApiClient.get as jest.Mock).mockImplementation((path: string, ...rest: unknown[]) => {
      if (String(path).endsWith('/eligibility')) return handler();
      if (operatingStatus && String(path).endsWith('/operating-status')) {
        return Promise.resolve({ customerId: customer.id, ...operatingStatus });
      }
      return base?.(path, ...rest);
    });
  }

  test('a customer with no decision and no restriction is not shown as refused', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    // The transacting customer from the disposable fixtures: gate admits (no `customer_eligibilities`
    // row at all), so the projection answers NO_DECISION_RECORDED and canOperate is false.
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      {
        status: 'NO_DECISION_RECORDED',
        canOperate: false,
        eligibilityStatus: null,
        decisionRecorded: false,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /No decision recorded/i,
      ),
    );
    // No block wording anywhere on the card: nothing about this customer has been refused.
    expect(within(card).queryByTestId('c360-operating-decision-block')).toBeNull();
  });

  test('points an ACTIVE operator at Transaction access by name, not at an unfindable card', async () => {
    // The customer-service role holds `customer.view` but neither `customer.activate` nor
    // `customer.manage_classes`, so this card takes its earliest next-action branch. With no
    // restriction in force it must send the operator to the section that holds the gate's reason,
    // and it has to name that section the way it is printed on screen ("Transaction access").
    setPrincipal(['customer.view', 'customer.view_transactions', 'customer.view_wallets']);
    mockCustomerReads();
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      {
        status: 'NO_DECISION_RECORDED',
        canOperate: false,
        eligibilityStatus: null,
        decisionRecorded: false,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /No decision recorded/i,
      ),
    );
    const text = card.textContent ?? '';
    expect(text).toMatch(/Nothing is blocking this customer here\. If they still cannot send money, look under Can they send money\? below\./i);
    // Relative directions the operator cannot resolve from this card must never come back.
    expect(text).not.toMatch(/transaction card above/i);
  });

  test('keeps the raw operating status in support details, not in the plain outcome', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      {
        status: 'NO_DECISION_RECORDED',
        canOperate: false,
        eligibilityStatus: null,
        decisionRecorded: false,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /No decision recorded/i,
      ),
    );
    // The headline is plain words; the code a support agent needs is behind the disclosure.
    expect(within(card).getByTestId('c360-operating-decision-status').textContent).not.toMatch(
      /NO_DECISION_RECORDED/,
    );
    const details = within(card).getByTestId('c360-operating-decision-details');
    expect(details.textContent).toMatch(/For the technical team/i);
    expect(details.textContent).toMatch(/NO_DECISION_RECORDED/);
    expect(details.textContent).toMatch(/Eligibility decision recorded: no/);
  });

  test('a recorded decision is shown as a governance act, not a per-transaction check', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    overrideEligibility(() =>
      Promise.resolve({
        status: 'ELIGIBLE',
        statusChangedAt: '2026-09-10T12:00:00.000Z',
        decisionRecorded: true,
      }),
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() => expect(within(card).getByText('ELIGIBLE')).toBeTruthy());
    expect(within(card).getByTestId('c360-operating-decision-source').textContent).toMatch(
      /Decided by staff\. Each transaction is still checked when it is made\./i,
    );
    expect(within(card).queryByText(/No decision recorded/i)).toBeNull();
  });

  test('no recorded decision is the normal state and does not read as a refusal', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    // The endpoint now answers 200 with status null rather than 404.
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      {
        status: 'NO_DECISION_RECORDED',
        canOperate: false,
        eligibilityStatus: null,
        decisionRecorded: false,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /No decision recorded/i,
      ),
    );
    const text = card.textContent ?? '';
    // It must say the absence is normal and that admission does not read it...
    expect(text).toMatch(/normal state/i);
    expect(text).toMatch(/does not read a recorded decision/i);
    // ...and it must not assert the customer is ineligible.
    expect(text).not.toMatch(/INELIGIBLE|cannot transact|not eligible/i);
    expect(within(card).queryByText('Eligibility summary is unavailable.')).toBeNull();
  });

  test('a restriction that blocks a transaction is never shown as "no decision recorded"', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      { status: 'FROZEN', canOperate: false, eligibilityStatus: null, decisionRecorded: false },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /FROZEN/,
      ),
    );
    const text = card.textContent ?? '';
    // The block is named as a restriction, with the reason and the next action...
    expect(text).toMatch(/The customer cannot make transactions until it is removed\./i);
    expect(within(card).getByTestId('c360-operating-decision-block')).toBeTruthy();
    // The product offers no control on this card, and it says so instead of implying one.
    expect(text).toMatch(/Next action: none on this card/i);
    // ...and it is not presented as a recorded decision or as the absence of one.
    expect(text).not.toMatch(/No decision recorded/i);
    expect(text).not.toMatch(/normal state/i);
  });

  test('a recorded decision that refuses the customer is a block, not an absence', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockCustomerReads();
    overrideEligibility(
      () =>
        Promise.resolve({
          status: 'SUSPENDED',
          statusChangedAt: '2026-10-02T09:00:00.000Z',
          decisionRecorded: true,
        }),
      {
        status: 'SUSPENDED',
        canOperate: false,
        eligibilityStatus: 'SUSPENDED',
        decisionRecorded: true,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() => expect(within(card).getByText('SUSPENDED')).toBeTruthy());
    expect(within(card).getByTestId('c360-operating-decision-block')).toBeTruthy();
    expect(card.textContent ?? '').not.toMatch(/No decision recorded/i);
  });

  test('no decision recorded, but a restriction that blocks a transfer is named', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    // The same restriction the governance card names is also what refuses the gate, so both cards
    // are answering about one real customer rather than two different mocks.
    mockReview({
      customerStatus: 'ACTIVE',
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      financialEligibilityMessage:
        'Customer commercial configuration requires review before financial access',
      restrictions: { active: ['CONFIGURATION_REVIEW'] },
    });
    restrictionRows = [
      { id: 'r-1', type: 'CONFIGURATION_REVIEW', isActive: true },
      { id: 'r-2', type: 'LIMITED', isActive: true },
    ];
    overrideEligibility(
      () => Promise.resolve({ status: null, statusChangedAt: null, decisionRecorded: false }),
      {
        status: 'NO_DECISION_RECORDED',
        canOperate: false,
        eligibilityStatus: null,
        decisionRecorded: false,
      },
    );
    const view = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    const card = await view.findByTestId('c360-operating-decision');
    await waitFor(() =>
      expect(within(card).getByTestId('c360-operating-decision-status').textContent).toMatch(
        /No decision recorded/i,
      ),
    );
    const text = card.textContent ?? '';
    // The restriction that actually refuses transactions is named...
    expect(text).toMatch(/CONFIGURATION_REVIEW restriction/i);
    // ...and the one that does not is not presented as a block.
    expect(text).not.toMatch(/LIMITED/);
    // ISSUE #85: the supported action is on this page, so both cards name that control instead of
    // calling the block a platform limitation and instead of inventing a team to hand it to.
    expect(text).toMatch(/What to do: open Fix fees and limits below\./i);
    expect(text).toMatch(
      /Fix fees and limits, below, checks again and removes the block once every service has a fee and all five limits\. Until then they cannot send money\./i,
    );
    expect(text).not.toMatch(/No supported action lifts/i);
    expect(text).not.toMatch(/risk\/compliance|commercial configuration owner/i);
    // And the review panel below gives the same answer from the same constant, so the two cards
    // cannot name two different owners of one restriction.
    const review = await view.findByTestId('b02-financial-activity-next');
    expect(review.textContent).toMatch(/Fix fees and limits, below, checks again and removes the block once every service has a fee and all five limits\. Until then they cannot send money\./i);
    expect(review.textContent).not.toMatch(/No supported action lifts/i);
    expect(review.textContent).not.toMatch(/risk\/compliance|commercial configuration owner/i);
  });

  test('an authorized operator is shown the remedy; an unauthorized one is told it is not theirs', async () => {
    setPrincipal([
      'customer.view',
      'customer.activate',
      'customer.view_transactions',
      'customer.view_wallets',
    ]);
    mockReview();
    const authorized = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await authorized.findByTestId('c360-operating-decision');
    expect(
      (await authorized.findByTestId('b02-next-action-commercial_configuration')).textContent,
    ).toMatch(/What to do: set the missing fee or limit,/i);
    authorized.unmount();

    setPrincipal(['customer.view', 'customer.view_transactions', 'customer.view_wallets']);
    mockReview();
    const limited = render(
      <Customer360Workspace customer={customer} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
    );
    await limited.findByTestId('c360-operating-decision');
    // An operator without `customer.manage_classes` is still pointed at the real control, and told
    // exactly which permission it needs. It used to say "none for you … ask someone with
    // customer.activate", which named a permission that cannot run the recheck at all.
    const limitedAction = (await limited.findByTestId('b02-next-action-commercial_configuration'))
      .textContent;
    expect(limitedAction).toMatch(/then press Check again under Fix fees and limits below\. Their account is already open, so that is not the problem\./i);
    expect(limitedAction).toMatch(/Your role cannot press Check again\. Ask someone whose role can change customer classes\./i);
    expect(limitedAction).not.toMatch(/customer\.activate/i);
  });
});

test('C22 saved-draft overview renders Saved profile, Wallet & operating decision and Activity from real reads', async () => {
  setPrincipal([
    'customer.view',
    'customer.view_address',
    'customer.view_contact_methods',
    'customer.view_identity_documents',
    'customer.view_wallets',
    'customer.view_transactions',
  ]);
  const draft: DirectoryCustomer = {
    ...customer,
    id: 'cust-draft-c22',
    status: 'DRAFT',
    kycLevel: 'NONE',
    kycStatus: 'PENDING',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/phone-verification'))
      return Promise.resolve({
        phones: [{ isPrimary: true, maskedValue: '+234*****4321', verifiedAt: null }],
        activationGate: { verifiedPrimaryPhone: false },
      });
    if (path.endsWith('/onboarding-readiness'))
      return Promise.resolve({
        status: 'NOT_READY',
        onboardingStatus: null,
        missing: ['customer_active'],
      });
    if (path.endsWith('/eligibility'))
      return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
    if (path.endsWith('/profile'))
      return Promise.resolve({ displayName: 'Adaeze N. Okonkwo', legalName: null });
    if (path.endsWith('/addresses')) return Promise.resolve([{ id: 'a1', isPrimary: true }]);
    if (path.endsWith('/contact-methods'))
      return Promise.resolve([{ id: 'c1', type: 'PHONE', isPrimary: true, verifiedAt: null }]);
    if (path.endsWith('/identity-documents'))
      return Promise.resolve([{ id: 'd1', type: 'NIN', maskedDocumentNumber: '••••••0001' }]);
    if (path.includes('/transactions?'))
      return Promise.resolve({
        items: [],
        pagination: { page: 1, limit: 5, total: 0, totalPages: 0, hasNextPage: false },
      });
    return Promise.resolve({ items: [], data: [], total: 0 });
  });
  const view = render(
    <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  const saved = await view.findByRole('article', { name: 'Saved profile' });
  await waitFor(() => expect(saved.textContent).toMatch(/Adaeze N\. Okonkwo/));
  expect(saved.textContent).toMatch(/Profile\s*Saved/);
  expect(saved.textContent).toMatch(/Address\s*Saved as data only/);
  expect(saved.textContent).toMatch(/Phone ownership\s*Not verified/);
  expect(saved.textContent).toMatch(/Identity metadata\s*1 document metadata/);
  expect(saved.textContent).toMatch(/Continue registration/i);
  const wallet = view.getByRole('complementary', { name: "Wallet" });
  expect(wallet.textContent).toMatch(/Wallet\s*Not created \/ not returned/);
  expect(wallet.textContent).toMatch(/Balance\s*Unavailable/);
  expect(wallet.textContent).toMatch(/Eligibility\s*No financial approval/);
  expect(view.getByRole('note', { name: "The account does not open by itself" }).textContent).toMatch(
    /Finish the registration and checks before the account can open\./i,
  );
  const activity = view.getByRole('article', { name: 'Activity' });
  await waitFor(() =>
    expect(activity.textContent).toMatch(/No transactions yet\./i),
  );
  expect(activity.textContent).toMatch(
    /No transactions yet\./i,
  );
});

test('C22 does NOT claim no activity when the transaction read fails or returns no authoritative total', async () => {
  setPrincipal(['customer.view', 'customer.view_wallets', 'customer.view_transactions']);
  const draft: DirectoryCustomer = {
    ...customer,
    id: 'cust-draft-c22c',
    status: 'DRAFT',
    kycLevel: 'NONE',
    kycStatus: 'PENDING',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/profile'))
      return Promise.reject(Object.assign(new Error('bad'), { status: 500 }));
    if (path.includes('/transactions?'))
      return Promise.reject(Object.assign(new Error('tx failed'), { status: 500 }));
    return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
  });
  const view = render(
    <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  const activity = await view.findByRole('article', { name: 'Activity' });
  await waitFor(() =>
    expect(activity.textContent).toMatch(/Transactions each day could not be read/),
  );
  expect(activity.textContent).toMatch(/does not\s+mean there is no activity/);
  expect(view.queryByRole('note', { name: "No activity yet" })).toBeNull();
});

test('C22 treats an empty array without a pagination total as not proving emptiness', async () => {
  setPrincipal(['customer.view', 'customer.view_wallets', 'customer.view_transactions']);
  const draft: DirectoryCustomer = {
    ...customer,
    id: 'cust-draft-c22d',
    status: 'DRAFT',
    kycLevel: 'NONE',
    kycStatus: 'PENDING',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('/transactions?')) return Promise.resolve({ items: [] });
    return Promise.resolve({ items: [], data: [], total: 0 });
  });
  const view = render(
    <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  const activity = await view.findByRole('article', { name: 'Activity' });
  await waitFor(() => expect(activity.textContent).not.toMatch(/Checking recorded activity/));
  expect(view.queryByRole('note', { name: "No activity yet" })).toBeNull();
});

test('C22 draft overview reports unavailable reads as unavailable rather than empty', async () => {
  setPrincipal(['customer.view']);
  const draft: DirectoryCustomer = {
    ...customer,
    id: 'cust-draft-c22b',
    status: 'DRAFT',
    kycLevel: 'NONE',
    kycStatus: 'PENDING',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/profile'))
      return Promise.reject(Object.assign(new Error('bad'), { status: 500 }));
    return Promise.reject(Object.assign(new Error('nf'), { status: 404 }));
  });
  const view = render(
    <Customer360Workspace customer={draft} onBack={jest.fn()} onCustomerUpdated={jest.fn()} />,
  );
  const saved = await view.findByRole('article', { name: 'Saved profile' });
  // Batch10 verified reads: a failed profile read is "Could not be
  // verified" (never Saved, Not recorded, or a bare Unavailable), with a
  // shared ErrorState and a reload retry. Restricted cells name the scope.
  await waitFor(() => expect(saved.textContent).toMatch(/Profile\s*Could not be verified/));
  expect(saved.textContent).not.toMatch(/Profile\s*(Saved|Not recorded|Unavailable)/);
  expect(view.getByText(/Part of the saved draft could not be verified/)).toBeTruthy();
  expect(view.getByText(/not shown as saved or empty/)).toBeTruthy();
  expect(view.getByRole('button', { name: 'Reload saved draft' })).toBeTruthy();
  expect(saved.textContent).toMatch(
    /Address\s*Restricted for this role \(customer\.view_address\)/,
  );
  expect(saved.textContent).toMatch(
    /Phone ownership\s*Restricted for this role \(customer\.view_contact_methods\)/,
  );
  expect(saved.textContent).toMatch(
    /Identity metadata\s*Restricted for this role \(customer\.view_identity_documents\)/,
  );
  const wallet = view.getByRole('complementary', { name: "Wallet" });
  expect(wallet.textContent).toMatch(/Wallet\s*Unavailable/);
  expect(wallet.textContent).toMatch(/Balance\s*Unavailable/);
});

test('C07 Transactions filters only the returned page and keeps the customer context on Inspect', async () => {
  const onNavigate = jest.fn();
  setPrincipal(['customer.view', 'customer.view_transactions']);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('/transactions?'))
      return Promise.resolve({
        items: [
          {
            id: 'tx-1',
            type: 'WALLET_TRANSFER',
            status: 'COMPLETED',
            amountMinor: '1000000',
            currency: 'NGN',
            direction: 'OUTGOING',
            createdAt: '2026-12-13T11:54:00.000Z',
            reference: 'MN-DEMO-0582',
          },
          {
            id: 'tx-2',
            type: 'WITHDRAWAL',
            status: 'PROCESSING',
            amountMinor: '500000',
            currency: 'NGN',
            direction: 'OUTGOING',
            createdAt: '2026-12-13T11:45:00.000Z',
            reference: null,
          },
        ],
        pagination: { page: 1, limit: 5, total: 2 },
      });
    return Promise.resolve({});
  });
  const view = render(
    <Customer360Workspace
      customer={customer}
      onBack={jest.fn()}
      onCustomerUpdated={jest.fn()}
      onNavigate={onNavigate}
    />,
  );
  await view.findByRole('heading', { name: 'Synthetic Customer 360' });
  openTab(view, 'Activity');
  const table = await view.findByRole('table');
  expect(within(table).getByText('MN-DEMO-0582')).toBeTruthy();
  expect(within(table).getByText('Reference not recorded')).toBeTruthy();
  expect(view.getByText(/Use the returned record/i)).toBeTruthy();
  expect(view.getByText(/do not imply a global transaction search/i)).toBeTruthy();

  fireEvent.change(view.getByPlaceholderText('Find on this page'), {
    target: { value: 'MN-DEMO-0582' },
  });
  expect(within(view.getByRole('table')).queryByText('WITHDRAWAL')).toBeNull();
  expect(within(view.getByRole('table')).getByText('Wallet transfer')).toBeTruthy();

  fireEvent.change(view.getByPlaceholderText('Find on this page'), {
    target: { value: 'nothing-matches' },
  });
  expect(view.getByText(/Nothing on this page matches\./i)).toBeTruthy();
  expect(view.queryByText(/No Latest transactions are available/i)).toBeNull();

  fireEvent.change(view.getByPlaceholderText('Find on this page'), {
    target: { value: '' },
  });
  fireEvent.change(view.getByLabelText("Show only"), {
    target: { value: 'WITHDRAWAL' },
  });
  expect(within(view.getByRole('table')).queryByText('Wallet transfer')).toBeNull();
  fireEvent.click(within(view.getByRole('table')).getByRole('button', { name: "Open" }));
  expect(onNavigate).toHaveBeenCalledWith('transfers', customer.id);
});
