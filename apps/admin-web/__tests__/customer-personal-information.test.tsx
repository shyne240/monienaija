import React from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';

import { CustomerPersonalInformationPanel } from '../src/screens/authenticated/CustomerPersonalInformationPanel';
import { ApiClient } from '../src/services/api-client';
import { NotificationManagementApi } from '../src/services/notification-management-api';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const profileInitial = {
  id: 'synthetic-profile',
  customerId: 'synthetic-customer-id',
  displayName: 'Synthetic Customer',
  legalName: 'Synthetic Customer Legal',
  firstName: 'Synthetic',
  middleName: null,
  lastName: 'Customer',
  dateOfBirth: '1990-06-12',
  nationality: 'NG',
};

function setPrincipal() {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'synthetic-workforce-session-token',
    sessionId: 'synthetic-session',
    principal: {
      type: 'PRIVILEGED',
      principalId: 'issuer:synthetic-super-admin',
      sessionId: 'synthetic-session',
      audience: 'workforce-admin',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'customer.view',
        'customer.create',
        'customer.view_address',
        'customer.view_contact_methods',
        'customer.view_identity_documents',
        'kyc.review',
      ],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

function setReadMocks() {
  let currentProfile = { ...profileInitial };
  let currentContact = {
    id: 'synthetic-phone-contact',
    customerId: 'synthetic-customer-id',
    type: 'PHONE',
    value: '+2348012340001',
    isPrimary: true,
    verifiedAt: null as string | null,
  };
  let currentIdentity = {
    id: 'synthetic-identity',
    customerId: 'synthetic-customer-id',
    type: 'NIN',
    maskedDocumentNumber: '••••••0001',
    issuingCountry: 'NG',
    issuedAt: null,
    expiresAt: null,
  };

  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.endsWith('/profile')) return Promise.resolve(currentProfile);
    if (path.endsWith('/addresses')) return Promise.resolve([]);
    if (path.endsWith('/contact-methods')) return Promise.resolve([currentContact]);
    if (path.endsWith('/identity-documents')) return Promise.resolve([currentIdentity]);
    return Promise.resolve([]);
  });
  (ApiClient.patch as jest.Mock).mockImplementation(
    (path: string, body: Record<string, unknown>) => {
      if (path.endsWith('/profile')) {
        currentProfile = { ...currentProfile, ...body } as typeof currentProfile;
        return Promise.resolve(currentProfile);
      }
      if (path.endsWith('/identity-documents/synthetic-identity')) {
        currentIdentity = {
          ...currentIdentity,
          ...body,
          maskedDocumentNumber: '••••••0002',
        } as typeof currentIdentity;
        return Promise.resolve(currentIdentity);
      }
      if (path.endsWith('/contact-methods/synthetic-phone-contact')) {
        currentContact = {
          ...currentContact,
          ...body,
          verifiedAt: '2026-10-24T12:05:00.000Z',
        } as typeof currentContact;
        return Promise.resolve({
          id: currentContact.id,
          customerId: currentContact.customerId,
          type: currentContact.type,
          maskedValue: '+234*****0001',
          isPrimary: currentContact.isPrimary,
          verifiedAt: currentContact.verifiedAt,
        });
      }
      if (path.includes('/addresses/'))
        return Promise.resolve({ id: path.split('/').pop(), customerId: 'synthetic-customer-id' });
      return Promise.resolve({});
    },
  );
  return {
    getProfile: () => currentProfile,
    getContact: () => currentContact,
    getIdentity: () => currentIdentity,
  };
}

describe('CustomerPersonalInformationPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setPrincipal();
  });

  test('persists profile corrections and refreshes the C360 projection', async () => {
    const state = setReadMocks();
    const onProfileUpdated = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={onProfileUpdated}
      />,
    );

    expect(await view.findByText('Synthetic Customer')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Synthetic Revised Customer' },
    });
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Revised' } });
    fireEvent.click(view.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/profile',
        expect.objectContaining({
          displayName: 'Synthetic Revised Customer',
          firstName: 'Revised',
        }),
      );
      expect(state.getProfile().displayName).toBe('Synthetic Revised Customer');
      expect(onProfileUpdated).toHaveBeenCalledWith({
        displayName: 'Synthetic Revised Customer',
        legalName: 'Synthetic Customer Legal',
      });
    });
    expect(await view.findByText('Synthetic Revised Customer')).toBeTruthy();
  });

  test('supports safe contact edits when the API only returns masked values', async () => {
    setReadMocks();
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/profile')) return Promise.resolve(profileInitial);
      if (path.endsWith('/addresses')) return Promise.resolve([]);
      if (path.endsWith('/contact-methods')) {
        return Promise.resolve([
          {
            id: 'synthetic-phone-contact',
            type: 'PHONE',
            maskedValue: '+234*****0001',
            isPrimary: true,
            verifiedAt: null,
          },
        ]);
      }
      if (path.endsWith('/identity-documents')) return Promise.resolve([]);
      return Promise.resolve([]);
    });
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );

    expect(await view.findByText('+234*****0001')).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Show values' })).toBeNull();
    expect(view.queryByRole('button', { name: 'Verify phone' })).toBeNull();
    fireEvent.click(view.getAllByRole('button', { name: 'Edit' })[0]!);
    expect((view.getByLabelText(/Phone number/) as HTMLInputElement).value).toBe('');
    fireEvent.click(view.getByLabelText('Mark as primary'));
    fireEvent.click(view.getByRole('button', { name: 'Save contact' }));

    await waitFor(() =>
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/contact-methods/synthetic-phone-contact',
        { isPrimary: false },
      ),
    );
  });

  test('defaults new Customer 360 profile, address, and NIN identity forms to Nigeria', async () => {
    setReadMocks();
    const originalGet = (ApiClient.get as jest.Mock).getMockImplementation();
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/profile')
        ? Promise.reject(Object.assign(new Error('not found'), { status: 404 }))
        : originalGet?.(path),
    );
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );

    const profileHeading = await view.findByRole('heading', { name: 'Personal information' });
    const profileCard = profileHeading.closest('article') as HTMLElement;
    fireEvent.click(view.getByRole('button', { name: 'Add profile' }));
    expect(view.getByText('Nigeria (NG)')).toBeTruthy();
    fireEvent.click(within(profileCard).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard draft' }));

    const addressHeading = await view.findByRole('heading', {
      name: 'Residential and mailing addresses',
    });
    const addressCard = addressHeading.closest('article') as HTMLElement;
    fireEvent.click(view.getByRole('button', { name: 'Add address' }));
    expect(within(addressCard).getByText('Nigeria (NG)')).toBeTruthy();
    fireEvent.click(within(addressCard).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard draft' }));

    const identityHeading = await view.findByRole('heading', {
      name: 'Supported identity metadata',
    });
    const identityCard = identityHeading.closest('article') as HTMLElement;
    fireEvent.click(within(identityCard).getByRole('button', { name: 'Add document' }));
    expect(within(identityCard).getByText('Nigeria (NG)')).toBeTruthy();
    expect(view.container.querySelector<HTMLInputElement>('#c360-identity-country')?.disabled).toBe(
      true,
    );
  });

  test('displays saved country codes as full names and preserves them in profile, address, and identity edits', async () => {
    setReadMocks();
    const originalGet = (ApiClient.get as jest.Mock).getMockImplementation();
    const savedAddress = {
      id: 'synthetic-address-country',
      type: 'RESIDENTIAL',
      lineOne: '1 Synthetic Crescent',
      lineTwo: null,
      city: 'Abuja',
      state: 'FCT',
      country: 'GBR',
      postalCode: null,
      isPrimary: true,
    };
    const savedPassport = {
      id: 'synthetic-identity',
      type: 'INTERNATIONAL_PASSPORT',
      maskedDocumentNumber: '••••••0001',
      issuingCountry: 'GBR',
      issuedAt: '2015-06-12',
      expiresAt: '2035-06-12',
    };
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/profile'))
        return Promise.resolve({ ...profileInitial, nationality: 'USA' });
      if (path.endsWith('/addresses')) return Promise.resolve([savedAddress]);
      if (path.endsWith('/identity-documents')) return Promise.resolve([savedPassport]);
      return originalGet?.(path);
    });

    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    const profileHeading = await view.findByRole('heading', { name: 'Personal information' });
    const profileCard = profileHeading.closest('article') as HTMLElement;
    expect(within(profileCard).getByText('United States')).toBeTruthy();
    expect(within(profileCard).queryByText('USA')).toBeNull();

    const addressHeading = await view.findByRole('heading', {
      name: 'Residential and mailing addresses',
    });
    const addressCard = addressHeading.closest('article') as HTMLElement;
    expect(within(addressCard).getByText('United Kingdom')).toBeTruthy();
    const identityHeading = await view.findByRole('heading', {
      name: 'Supported identity metadata',
    });
    const identityCard = identityHeading.closest('article') as HTMLElement;
    expect(within(identityCard).getByText(/Issuing country: United Kingdom/)).toBeTruthy();

    const initialReadCount = (ApiClient.get as jest.Mock).mock.calls.length;
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    expect(view.getByText('United States (US)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Synthetic Country Customer' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save profile' }));
    await waitFor(() =>
      expect(ApiClient.patch).toHaveBeenCalledWith('/customers/synthetic-customer-id/profile', {
        displayName: 'Synthetic Country Customer',
      }),
    );
    expect(ApiClient.patch).not.toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/profile',
      expect.objectContaining({ nationality: 'US' }),
    );
    await waitFor(() =>
      expect((ApiClient.get as jest.Mock).mock.calls.length).toBeGreaterThan(initialReadCount),
    );
    await waitFor(() =>
      expect(view.queryByText('Loading authorized personal-information sections…')).toBeNull(),
    );

    const refreshedAddressCard = (
      await view.findByRole('heading', { name: 'Residential and mailing addresses' })
    ).closest('article') as HTMLElement;
    const readsAfterProfile = (ApiClient.get as jest.Mock).mock.calls.length;
    fireEvent.click(within(refreshedAddressCard).getByRole('button', { name: 'Edit' }));
    expect(view.getByText('United Kingdom (GB)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Address line 1/), {
      target: { value: '2 Synthetic Crescent' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save address' }));
    await waitFor(() =>
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/addresses/synthetic-address-country',
        { lineOne: '2 Synthetic Crescent' },
      ),
    );
    await waitFor(() =>
      expect((ApiClient.get as jest.Mock).mock.calls.length).toBeGreaterThan(readsAfterProfile),
    );
    await waitFor(() =>
      expect(view.queryByText('Loading authorized personal-information sections…')).toBeNull(),
    );

    const refreshedIdentityCard = (
      await view.findByRole('heading', { name: 'Supported identity metadata' })
    ).closest('article') as HTMLElement;
    fireEvent.click(within(refreshedIdentityCard).getByRole('button', { name: 'Edit' }));
    expect(view.getByText('United Kingdom (GB)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: 'SYNTHETIC-PASSPORT-UPDATED' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));
    await waitFor(() =>
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/identity-documents/synthetic-identity',
        { documentNumber: 'SYNTHETIC-PASSPORT-UPDATED' },
      ),
    );
  });

  test('keeps identity values masked and never pre-fills a sensitive document number for correction', async () => {
    const state = setReadMocks();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );

    expect((await view.findAllByText('••••••0001')).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(view.getAllByRole('button', { name: 'Edit' })[1]);
    const documentNumber = view.getByLabelText(/Document number/);
    expect((documentNumber as HTMLInputElement).value).toBe('');
    expect(view.queryByLabelText(/Issue date/)).toBeNull();
    expect(view.queryByLabelText(/Expiry date/)).toBeNull();
    fireEvent.change(documentNumber, { target: { value: '00000000002' } });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));

    await waitFor(() => {
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/identity-documents/synthetic-identity',
        expect.objectContaining({
          documentNumber: '00000000002',
        }),
      );
      const identityCorrection = (ApiClient.patch as jest.Mock).mock.calls.find(([path]) =>
        path.endsWith('/identity-documents/synthetic-identity'),
      );
      expect(identityCorrection?.[1]).not.toHaveProperty('issuedAt');
      expect(identityCorrection?.[1]).not.toHaveProperty('expiresAt');
      expect(state.getIdentity().maskedDocumentNumber).toBe('••••••0002');
    });
    expect(view.queryByText('00000000002')).toBeNull();
    expect(await view.findByText('••••••0002')).toBeTruthy();
  });

  test('lists multiple identity documents and corrects only the selected saved record', async () => {
    const state = setReadMocks();
    const documents = [
      state.getIdentity(),
      {
        ...state.getIdentity(),
        id: 'synthetic-identity-second',
        maskedDocumentNumber: '••••••0002',
      },
    ];
    const originalGet = (ApiClient.get as jest.Mock).getMockImplementation();
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/identity-documents') ? Promise.resolve(documents) : originalGet?.(path),
    );
    (ApiClient.patch as jest.Mock).mockImplementation(
      (path: string, body: Record<string, unknown>) => {
        const matched = path.match(/identity-documents\/([^/]+)$/);
        if (matched) {
          const index = documents.findIndex((document) => document.id === matched[1]);
          documents[index] = { ...documents[index], ...body, maskedDocumentNumber: '••••••0003' };
          return Promise.resolve(documents[index]);
        }
        return Promise.resolve({});
      },
    );
    (ApiClient.post as jest.Mock).mockImplementation(
      (path: string, body: Record<string, unknown>) => {
        if (path.endsWith('/identity-document')) {
          const added = {
            id: 'synthetic-identity-added',
            customerId: 'synthetic-customer-id',
            type: body.type,
            maskedDocumentNumber: '••••••0004',
            issuingCountry: body.issuingCountry,
            issuedAt: null,
            expiresAt: null,
          };
          documents.unshift(added as (typeof documents)[number]);
          return Promise.resolve(added);
        }
        return Promise.resolve({});
      },
    );

    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    const initialReadCount = (ApiClient.get as jest.Mock).mock.calls.length;
    const identityHeading = await view.findByRole('heading', {
      name: 'Supported identity metadata',
    });
    const identityCard = identityHeading.closest('article');
    expect(identityCard).not.toBeNull();
    expect(
      within(identityCard as HTMLElement).getAllByRole('button', { name: 'Edit' }),
    ).toHaveLength(2);

    fireEvent.click(
      within(identityCard as HTMLElement).getAllByRole('button', { name: 'Edit' })[1],
    );
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000003' } });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));
    await waitFor(() =>
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/identity-documents/synthetic-identity-second',
        expect.objectContaining({ documentNumber: '00000000003' }),
      ),
    );
    expect(
      documents.find((document) => document.id === 'synthetic-identity')?.maskedDocumentNumber,
    ).toBe('••••••0001');
    expect(
      documents.find((document) => document.id === 'synthetic-identity-second')
        ?.maskedDocumentNumber,
    ).toBe('••••••0003');
    await waitFor(() =>
      expect((ApiClient.get as jest.Mock).mock.calls.length).toBeGreaterThan(initialReadCount),
    );
    await waitFor(() =>
      expect(view.queryByText('Loading authorized personal-information sections…')).toBeNull(),
    );
    const refreshedIdentityCard = (
      await view.findByRole('heading', { name: 'Supported identity metadata' })
    ).closest('article') as HTMLElement;

    fireEvent.click(within(refreshedIdentityCard).getByRole('button', { name: 'Add document' }));
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000004' } });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));
    expect(await view.findByText('••••••0004')).toBeTruthy();
    expect(documents).toHaveLength(3);
    const finalIdentityCard = (
      await view.findByRole('heading', { name: 'Supported identity metadata' })
    ).closest('article') as HTMLElement;
    expect(within(finalIdentityCard).queryByRole('button', { name: /delete/i })).toBeNull();
  });

  test('shows optional date inputs only for supported document types and clears them for BVN', async () => {
    setReadMocks();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );

    await view.findAllByText('••••••0001');
    fireEvent.click(view.getAllByRole('button', { name: 'Edit' })[1]);
    fireEvent.change(view.getByLabelText(/Document type/), {
      target: { value: 'INTERNATIONAL_PASSPORT' },
    });
    const issueDate = view.getByLabelText(/Issue date/) as HTMLInputElement;
    const expiryDate = view.getByLabelText(/Expiry date/) as HTMLInputElement;
    expect(issueDate.required).toBe(false);
    expect(expiryDate.required).toBe(false);
    fireEvent.change(issueDate, { target: { value: '2015-06-12' } });
    fireEvent.change(expiryDate, { target: { value: '2035-06-12' } });

    fireEvent.change(view.getByLabelText(/Document type/), { target: { value: 'BVN' } });
    expect(view.queryByLabelText(/Issue date/)).toBeNull();
    expect(view.queryByLabelText(/Expiry date/)).toBeNull();
    const bvnIssuingCountry =
      view.container.querySelector<HTMLInputElement>('#c360-identity-country');
    expect(bvnIssuingCountry).not.toBeNull();
    expect(bvnIssuingCountry?.disabled).toBe(true);
    expect(view.getByText('Nigeria (NG)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: '00000000002' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));

    await waitFor(() => {
      const identityCorrection = (ApiClient.patch as jest.Mock).mock.calls.find(([path]) =>
        path.endsWith('/identity-documents/synthetic-identity'),
      );
      expect(identityCorrection?.[1]).toMatchObject({ type: 'BVN' });
      expect(identityCorrection?.[1]).not.toHaveProperty('issuedAt');
      expect(identityCorrection?.[1]).not.toHaveProperty('expiresAt');
    });
  });

  test('uses the existing OTP endpoints and attaches a one-time proof through an authorized contact update', async () => {
    setReadMocks();
    (ApiClient.post as jest.Mock).mockImplementation((path: string) => {
      if (path === '/customers/registration/otp')
        return Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' });
      if (path === '/customers/registration/otp/verify')
        return Promise.resolve({
          status: 'PHONE_VERIFIED',
          verificationToken: 'synthetic-one-time-verification-token',
        });
      return Promise.resolve({});
    });
    const onVerificationUpdated = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
        onVerificationUpdated={onVerificationUpdated}
      />,
    );

    expect(await view.findByText(/Primary · Not verified/)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));

    await waitFor(() => {
      expect(ApiClient.post).toHaveBeenCalledWith('/customers/registration/otp', {
        phone: '+2348012340001',
      });
      expect(ApiClient.post).toHaveBeenCalledWith('/customers/registration/otp/verify', {
        phone: '+2348012340001',
        code: '123456',
      });
      expect(ApiClient.patch).toHaveBeenCalledWith(
        '/customers/synthetic-customer-id/contact-methods/synthetic-phone-contact',
        expect.objectContaining({
          verificationToken: 'synthetic-one-time-verification-token',
        }),
      );
      expect(onVerificationUpdated).toHaveBeenCalledTimes(1);
    });
    expect(await view.findByText(/Primary · Verified/)).toBeTruthy();
    expect(view.queryByText('synthetic-one-time-verification-token')).toBeNull();
  });

  test('profile receipt must identify the requested customer', async () => {
    setReadMocks();
    (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
      ...profileInitial,
      customerId: 'other-customer',
    });
    const callback = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={callback}
      />,
    );
    await view.findByText('Synthetic Customer');
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), { target: { value: 'Changed' } });
    fireEvent.click(view.getByRole('button', { name: 'Save profile' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(callback).not.toHaveBeenCalled();
    expect(view.queryByText(/Personal information saved/)).toBeNull();
  });

  test('address and contact receipts must identify the requested records', async () => {
    setReadMocks();
    const oldGet = (ApiClient.get as jest.Mock).getMockImplementation();
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/addresses')
        ? Promise.resolve([
            {
              id: 'address-1',
              customerId: 'synthetic-customer-id',
              type: 'RESIDENTIAL',
              lineOne: 'Synthetic road',
              lineTwo: null,
              city: 'Abuja',
              state: 'FCT',
              country: 'NG',
              postalCode: null,
              isPrimary: true,
            },
          ])
        : oldGet?.(path),
    );
    (ApiClient.patch as jest.Mock).mockImplementation((path: string) =>
      Promise.resolve(
        path.includes('/addresses/')
          ? { id: 'other-address', customerId: 'synthetic-customer-id' }
          : { id: 'synthetic-phone-contact', customerId: 'other-customer', type: 'PHONE' },
      ),
    );
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    const addressCard = (
      await view.findByRole('heading', { name: 'Residential and mailing addresses' })
    ).closest('article')!;
    fireEvent.click(within(addressCard).getByRole('button', { name: 'Edit' }));
    fireEvent.change(view.getByLabelText(/Address line 1/), { target: { value: 'Changed road' } });
    fireEvent.click(view.getByRole('button', { name: 'Save address' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(view.queryByText(/Address correction saved/)).toBeNull();
    expect((view.getByRole('button', { name: 'Save address' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
    fireEvent.click(
      await view.findByRole('button', { name: 'I reviewed the records; discard draft and unlock' }),
    );
    const contactCard = view.getByRole('heading', { name: 'Phones and email' }).closest('article')!;
    fireEvent.click(within(contactCard).getByRole('button', { name: 'Edit' }));
    fireEvent.click(view.getByLabelText('Mark as primary'));
    fireEvent.click(view.getByRole('button', { name: 'Save contact' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(view.queryByText(/Contact correction saved/)).toBeNull();
  });

  test('identity receipt with a different type is not reported as saved', async () => {
    setReadMocks();
    (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
      id: 'synthetic-identity',
      customerId: 'synthetic-customer-id',
      type: 'BVN',
    });
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    const identityCard = (
      await view.findByRole('heading', { name: 'Supported identity metadata' })
    ).closest('article')!;
    fireEvent.click(within(identityCard).getByRole('button', { name: 'Edit' }));
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000002' } });
    fireEvent.click(view.getByRole('button', { name: 'Save identity details' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(view.queryByText(/Identity metadata saved/)).toBeNull();
  });

  test('an unverified contact receipt is not presented as a verified phone', async () => {
    setReadMocks();
    (ApiClient.post as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/otp/verify')
        ? Promise.resolve({ status: 'PHONE_VERIFIED', verificationToken: 'synthetic-proof' })
        : Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' }),
    );
    (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
      id: 'synthetic-phone-contact',
      customerId: 'synthetic-customer-id',
      type: 'PHONE',
      verifiedAt: null,
    });
    const callback = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
        onVerificationUpdated={callback}
      />,
    );
    await view.findByText(/Primary · Not verified/);
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    expect(
      await view.findByText(/We could not confirm the phone check\. Refresh and look before you try again\./i),
    ).toBeTruthy();
    expect(view.queryByText(/Phone verified. The customer remains/)).toBeNull();
    expect(callback).not.toHaveBeenCalled();
  });

  test('a late profile save never updates a different customer', async () => {
    setReadMocks();
    const oldGet = (ApiClient.get as jest.Mock).getMockImplementation()!;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/profile')
        ? Promise.resolve({
            ...profileInitial,
            customerId: path.includes('/old-customer/') ? 'old-customer' : 'new-customer',
          })
        : oldGet(path),
    );
    let resolveSave!: (value: typeof profileInitial) => void;
    (ApiClient.patch as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const onProfileUpdated = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="old-customer"
        onProfileUpdated={onProfileUpdated}
      />,
    );
    await view.findByText('Synthetic Customer');
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Old customer edited' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save profile' }));
    view.rerender(
      <CustomerPersonalInformationPanel
        customerId="new-customer"
        onProfileUpdated={onProfileUpdated}
      />,
    );
    await view.findByText('Synthetic Customer');
    await act(async () => {
      resolveSave({ ...profileInitial, displayName: 'Old customer edited' });
    });
    expect(onProfileUpdated).not.toHaveBeenCalled();
    expect(view.queryByText('Old customer edited')).toBeNull();
  });

  test('a late OTP verification cannot update a contact after the workforce session changes', async () => {
    setReadMocks();
    let resolveVerify!: (value: { verificationToken: string }) => void;
    (ApiClient.post as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/otp/verify')
        ? new Promise((resolve) => {
            resolveVerify = resolve;
          })
        : Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' }),
    );
    const callback = jest.fn();
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
        onVerificationUpdated={callback}
      />,
    );
    await view.findByText(/Primary · Not verified/);
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    const principal = useAuthStore.getState().principal!;
    act(() =>
      useAuthStore.setState({
        sessionId: 'new-session',
        principal: { ...principal, sessionId: 'new-session', principalId: 'new-user' },
      }),
    );
    await act(async () => {
      resolveVerify({ verificationToken: 'synthetic-token' });
    });
    expect(ApiClient.patch).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });

  test('a malformed OTP request response is not represented as accepted', async () => {
    setReadMocks();
    (ApiClient.post as jest.Mock).mockResolvedValueOnce({});
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    await view.findByText(/Primary · Not verified/);
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(view.queryByText(/OTP request accepted/)).toBeNull();
    expect(view.queryByLabelText('One-time code')).toBeNull();
  });

  test('a malformed OTP verification response never submits a contact update', async () => {
    setReadMocks();
    (ApiClient.post as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/otp/verify')
        ? Promise.resolve({})
        : Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' }),
    );
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    await view.findByText(/Primary · Not verified/);
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    expect(await view.findByText(/We could not confirm it\. Refresh and check before you try again\./i)).toBeTruthy();
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('F-25H-01 & F-25H-02: across all 11 workforce roles, never requests or mutates customer preferences, never displays preference values, and renders enforced self-service restriction policy', async () => {
    const workforceRoleMatrix: Array<{
      role: string;
      type: 'PRIVILEGED' | 'OPERATOR';
      scopes: string[];
      expectsProfileRead: boolean;
    }> = [
      {
        role: 'SUPER_ADMIN',
        type: 'PRIVILEGED',
        scopes: [
          'customer.view',
          'customer.create',
          'customer.view_address',
          'customer.view_contact_methods',
          'customer.view_identity_documents',
          'kyc.review',
        ],
        expectsProfileRead: true,
      },
      {
        role: 'FINANCE_PREPARER',
        type: 'OPERATOR',
        scopes: ['ledger.view'],
        expectsProfileRead: false,
      },
      {
        role: 'FINANCE_CONTROLLER',
        type: 'PRIVILEGED',
        scopes: ['ledger.view', 'privileged:approve'],
        expectsProfileRead: false,
      },
      {
        role: 'FINANCE_AUDITOR',
        type: 'PRIVILEGED',
        scopes: ['customer.view', 'audit.view', 'ledger.view'],
        expectsProfileRead: true,
      },
      {
        role: 'ADMINISTRATOR',
        type: 'PRIVILEGED',
        scopes: ['customer.view', 'workforce.role.assign'],
        expectsProfileRead: true,
      },
      {
        role: 'OPERATIONS',
        type: 'OPERATOR',
        scopes: [
          'customer.view',
          'customer.create',
          'customer.view_address',
          'customer.view_contact_methods',
        ],
        expectsProfileRead: true,
      },
      {
        role: 'AGENT_NETWORK_MANAGER',
        type: 'OPERATOR',
        scopes: ['agent.view'],
        expectsProfileRead: false,
      },
      {
        role: 'COMPLIANCE',
        type: 'OPERATOR',
        scopes: [
          'customer.view',
          'customer.view_address',
          'customer.view_contact_methods',
          'customer.view_identity_documents',
          'kyc.review',
        ],
        expectsProfileRead: true,
      },
      {
        role: 'RISK_FRAUD',
        type: 'OPERATOR',
        scopes: ['compliance.manage_risk_profile'],
        expectsProfileRead: false,
      },
      {
        role: 'CUSTOMER_SERVICE',
        type: 'OPERATOR',
        scopes: ['customer.view', 'customer.view_contact_methods', 'customer.manage_support_case'],
        expectsProfileRead: true,
      },
      {
        role: 'TREASURY',
        type: 'OPERATOR',
        scopes: ['ledger.view'],
        expectsProfileRead: false,
      },
    ];

    for (const entry of workforceRoleMatrix) {
      jest.clearAllMocks();
      useAuthStore.setState({
        isAuthenticated: true,
        isLoading: false,
        token: `synthetic-${entry.role.toLowerCase()}-token`,
        sessionId: `synthetic-${entry.role.toLowerCase()}-session`,
        principal: {
          type: entry.type,
          principalId: `issuer:${entry.role.toLowerCase()}-1`,
          sessionId: `synthetic-${entry.role.toLowerCase()}-session`,
          audience: 'workforce-admin',
          roles: [entry.role],
          scopes: entry.scopes,
          customerAccess: 'NONE',
          assuranceLevel: 'MFA',
        },
      });

      (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
        if (path.endsWith('/profile'))
          return Promise.resolve({ ...profileInitial, customerId: 'cust-99' });
        if (path.endsWith('/addresses')) return Promise.resolve([]);
        if (path.endsWith('/contact-methods')) return Promise.resolve([]);
        if (path.endsWith('/identity-documents')) return Promise.resolve([]);
        return Promise.resolve([]);
      });

      const view = render(
        <CustomerPersonalInformationPanel customerId="cust-99" onProfileUpdated={jest.fn()} />,
      );

      const restrictedNode = await view.findByTestId('customer-preferences-restricted');
      expect(restrictedNode.textContent).toBe(
        'Customer preferences are restricted to authenticated customers accessing their own records. Workforce preference access is not authorized.',
      );

      const prefCard = view.getByTestId('customer-preferences-card');
      expect(prefCard.textContent).not.toMatch(/customer\.view/i);
      expect(prefCard.textContent).not.toMatch(/operational and privileged/i);
      expect(prefCard.textContent).not.toMatch(/read-only/i);
      expect(view.queryByTestId('customer-preferences-section')).toBeNull();
      expect(view.queryByTestId('customer-preference-history-list')).toBeNull();
      expect(view.queryByTestId('customer-preferences-denied')).toBeNull();
      expect(view.queryByTestId('customer-preferences-empty')).toBeNull();
      expect(within(prefCard).queryAllByRole('button')).toHaveLength(0);
      expect(within(prefCard).queryAllByRole('checkbox')).toHaveLength(0);

      // Zero preference reads or mutations for any workforce role
      expect(ApiClient.get).not.toHaveBeenCalledWith(expect.stringContaining('/preferences'));
      expect(ApiClient.post).not.toHaveBeenCalledWith(
        expect.stringContaining('/preferences'),
        expect.anything(),
      );
      expect(ApiClient.patch).not.toHaveBeenCalledWith(
        expect.stringContaining('/preferences'),
        expect.anything(),
      );
      expect(ApiClient.delete).not.toHaveBeenCalledWith(expect.stringContaining('/preferences'));

      // Non-preference Customer 360 sections continue functioning per established RBAC
      if (entry.expectsProfileRead) {
        await waitFor(() => {
          expect(ApiClient.get).toHaveBeenCalledWith('/customers/cust-99/profile');
        });
        expect(await view.findByText('Synthetic Customer')).toBeTruthy();
      } else {
        expect(ApiClient.get).not.toHaveBeenCalledWith('/customers/cust-99/profile');
      }

      view.unmount();
    }
  });

  test('F-25H-02: NotificationManagementApi retires dead workforce customer-preference client helpers', () => {
    expect('getCustomerPreferences' in NotificationManagementApi).toBe(false);
    expect('listCustomerPreferenceHistory' in NotificationManagementApi).toBe(false);
  });
});

test('read-only session retains reads but hides profile, contact, address and identity edits', async () => {
  jest.clearAllMocks();
  setPrincipal();
  useAuthStore.setState((state) => ({
    principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
  }));
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  expect(view.queryByRole('button', { name: 'Edit profile' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Add contact' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Add address' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Verify phone' })).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});

describe('personal information draft and outcome safety', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setPrincipal();
    setReadMocks();
  });

  test('protects a draft from another editor and requires explicit discard', async () => {
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    await view.findByText('Synthetic Customer');
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Unfinished synthetic draft' },
    });
    expect((view.getByRole('button', { name: 'Add address' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.getByRole('dialog')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Keep editing' }));
    expect((view.getByLabelText(/Display name/) as HTMLInputElement).value).toBe(
      'Unfinished synthetic draft',
    );
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard draft' }));
    expect(view.queryByLabelText(/Display name/)).toBeNull();
    expect((view.getByRole('button', { name: 'Add address' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('uncertain profile save blocks repeats, retains draft on refresh failure, and requires review and discard', async () => {
    (ApiClient.patch as jest.Mock).mockRejectedValueOnce(new Error('connection lost'));
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    await view.findByText('Synthetic Customer');
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Pending synthetic name' },
    });
    const form = view.getByRole('button', { name: 'Save profile' }).closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await view.findByRole('heading', { name: 'Review an unconfirmed or conflicting action' });
    fireEvent.submit(form);
    expect(ApiClient.patch).toHaveBeenCalledTimes(1);
    const originalGet = (ApiClient.get as jest.Mock).getMockImplementation()!;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/profile') ? Promise.reject(new Error('offline')) : originalGet(path),
    );
    fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
    await view.findByText(/Review remains locked/);
    expect((view.getByLabelText(/Display name/) as HTMLInputElement).value).toBe(
      'Pending synthetic name',
    );
    expect(
      view.queryByRole('button', { name: 'I reviewed the records; discard draft and unlock' }),
    ).toBeNull();
    (ApiClient.get as jest.Mock).mockImplementation(originalGet);
    fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
    expect(await view.findByText(/Current profile: Synthetic Customer/)).toBeTruthy();
    expect((view.getByRole('button', { name: 'Save profile' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(
      view.getByRole('button', { name: 'I reviewed the records; discard draft and unlock' }),
    );
    expect(view.queryByLabelText(/Display name/)).toBeNull();
    expect(view.getByText(/Thank you\. Check what is saved now before you start again\./i)).toBeTruthy();
    expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  });

  test('conflict and cross-customer read do not permit review unlock', async () => {
    (ApiClient.patch as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { status: 409 }),
    );
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    await view.findByText('Synthetic Customer');
    fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(view.getByLabelText(/Display name/), {
      target: { value: 'Pending synthetic name' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save profile' }));
    await view.findByRole('heading', { name: 'Review an unconfirmed or conflicting action' });
    const old = (ApiClient.get as jest.Mock).getMockImplementation()!;
    (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/profile')
        ? Promise.resolve({ ...profileInitial, customerId: 'another-customer' })
        : old(path),
    );
    fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
    await view.findByText(/Review remains locked/);
    expect(
      view.queryByRole('button', { name: 'I reviewed the records; discard draft and unlock' }),
    ).toBeNull();
    expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  });

  test('ambiguous OTP request cannot be sent again before contact review', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValueOnce(new Error('unknown delivery'));
    const view = render(
      <CustomerPersonalInformationPanel
        customerId="synthetic-customer-id"
        onProfileUpdated={jest.fn()}
      />,
    );
    fireEvent.click(await view.findByRole('button', { name: 'Verify phone' }));
    await view.findByRole('heading', { name: 'Review an unconfirmed or conflicting action' });
    expect((view.getByRole('button', { name: 'Verify phone' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
    await view.findByRole('button', { name: 'I reviewed the records; discard draft and unlock' });
    expect(view.getByText(/may have gone through, so nothing more can be done here\. Refresh and check first\. We cannot tell whether a code was delivered\./i)).toBeTruthy();
  });
});

test('phone verification save failure locks the one-time proof until fresh contact review', async () => {
  jest.clearAllMocks();
  setPrincipal();
  setReadMocks();
  (ApiClient.post as jest.Mock).mockImplementation((path: string) =>
    path.endsWith('/otp/verify')
      ? Promise.resolve({ status: 'PHONE_VERIFIED', verificationToken: 'synthetic-proof' })
      : Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' }),
  );
  (ApiClient.patch as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('rejected'), { status: 400 }),
  );
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  fireEvent.click(await view.findByRole('button', { name: 'Verify phone' }));
  fireEvent.change(await view.findByLabelText('One-time code'), { target: { value: '123456' } });
  fireEvent.click(view.getByRole('button', { name: 'Verify phone' }));
  await view.findByText(/We could not confirm the phone check\. Refresh and look before you try again\./i);
  const retry = view.getByRole('button', { name: 'Retry verification save' });
  expect((retry as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(retry.closest('form')!);
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole('button', { name: 'Refresh personal records for review' }));
  fireEvent.click(
    await view.findByRole('button', { name: 'I reviewed the records; discard draft and unlock' }),
  );
  expect(view.queryByLabelText('One-time code')).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledTimes(2);
  expect(ApiClient.patch).toHaveBeenCalledTimes(1);
});

test('failed section reads do not enable new records or profile writes', async () => {
  jest.clearAllMocks();
  setPrincipal();
  (ApiClient.get as jest.Mock).mockRejectedValue(new Error('offline'));
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  expect(
    ((await view.findByRole('button', { name: 'Add profile' })) as HTMLButtonElement).disabled,
  ).toBe(true);
  for (const label of ['Add contact', 'Add address', 'Add document'])
    expect((view.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(ApiClient.patch).not.toHaveBeenCalled();
});

test('draft navigation keeps the local profile edit and its discard safeguard', async () => {
  jest.clearAllMocks();
  setPrincipal();
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
  fireEvent.change(view.getByLabelText(/Display name/), { target: { value: 'Local draft' } });
  const jump = view.getByRole('link', { name: 'Return to draft' });
  expect(jump.getAttribute('href')).toBe('#c360-profile-editor');
  expect(view.getByLabelText(/Display name/)).toHaveProperty('value', 'Local draft');
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect(view.getByRole('dialog', { name: 'Discard profile draft?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep editing' }));
  expect(view.getByLabelText(/Display name/)).toHaveProperty('value', 'Local draft');
  expect(ApiClient.patch).not.toHaveBeenCalled();
});


test('C04 Before and after lists only changed fields and states the effect before saving', async () => {
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
  const review = view.getByRole('region', { name: 'Before and after' });
  expect(review.textContent).toMatch(/No changes to save yet/);
  fireEvent.change(view.getByLabelText(/Middle name/), { target: { value: 'Ngozi' } });
  const table = review.querySelector('table')!;
  expect(table.textContent).toMatch(/Middle name/);
  expect(table.textContent).toMatch(/Ngozi/);
  expect(table.textContent).not.toMatch(/Display name/);
  expect(
    view.getByText(/This does not change their KYC level, account status or class\./i),
  ).toBeTruthy();
  expect(ApiClient.patch as jest.Mock).not.toHaveBeenCalled();
});


test('C24/C25 contact and address editors state that saving is not verification', async () => {
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Add contact' }));
  const contactNote = view.getByText(/Ownership is separate\./);
  expect(contactNote.parentElement?.textContent).toMatch(
    /unverified until the configured challenge and binding write succeed/,
  );
  fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(view.getByRole('button', { name: /Discard/i }));
  fireEvent.click(view.getByRole('button', { name: 'Add address' }));
  const addressNote = view.getByText(/Save data only\./);
  expect(addressNote.parentElement?.textContent).toMatch(
    /does not itself establish Proof of Address/,
  );
  expect(ApiClient.patch as jest.Mock).not.toHaveBeenCalled();
  expect(ApiClient.post as jest.Mock).not.toHaveBeenCalled();
});


test('C26 identity editor states metadata is not verification and how the identifier is handled', async () => {
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Add document' }));
  const note = view.getByText(/Metadata is not verification\./);
  expect(note.parentElement?.textContent).toMatch(
    /Saving this is not a BVN or NIN check\. That is done separately\./i,
  );
  const handling = view.getByLabelText('Sensitive data handling');
  expect(handling.textContent).toMatch(/Evidence export\s*Always redacted/);
  expect(handling.textContent).toMatch(/Verification\s*Separate governed process/);
  expect(ApiClient.post as jest.Mock).not.toHaveBeenCalled();
});


test('C28 saved confirmation names the changed section and refuses to imply eligibility', async () => {
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
  fireEvent.change(view.getByLabelText(/Display name/), { target: { value: 'Revised Name' } });
  fireEvent.click(view.getByRole('button', { name: 'Save profile' }));
  const card = await view.findByRole('region', { name: 'Customer information saved' });
  expect(card.textContent).toMatch(/Changed section\s*profile/);
  expect(card.textContent).toMatch(/What was saved/i);
  expect(card.textContent).toMatch(/No KYC, lifecycle, tier or financial\s*eligibility is inferred/);
  expect(card.textContent).toMatch(/Partial and uncertain writes/);
});


test('C29 profile editor carries the unsaved-draft note and current vs proposed name', async () => {
  setReadMocks();
  const view = render(
    <CustomerPersonalInformationPanel
      customerId="synthetic-customer-id"
      onProfileUpdated={jest.fn()}
    />,
  );
  await view.findByText('Synthetic Customer');
  fireEvent.click(view.getByRole('button', { name: 'Edit profile' }));
  const note = view.getByRole('note', { name: 'Unsaved local draft' });
  expect(note.textContent).toMatch(/Changing a field does not save automatically/);
  const name = view.getByLabelText('Current saved name');
  expect(name.textContent).toMatch(/Before/);
});
