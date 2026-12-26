import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';

import { CustomerRegistrationWizard } from '../src/screens/authenticated/CustomerRegistrationWizard';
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

const createdCustomer = {
  id: 'synthetic-customer-id',
  reference: 'mn-cus-0123456789abcdef01234567',
  type: 'INDIVIDUAL',
  status: 'DRAFT',
  kycLevel: 'NONE',
  kycStatus: 'NOT_STARTED',
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
  deletedAt: null,
};

let identitySequence = 0;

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
        'customer.create',
        'customer.view',
        'customer.view_contact_methods',
        'customer.view_identity_documents',
        'customer.view_address',
        'kyc.review',
      ],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

describe('CustomerRegistrationWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    identitySequence = 0;
    setPrincipal();
    (ApiClient.patch as jest.Mock).mockImplementation((path: string) => {
      if (path.endsWith('/profile'))
        return Promise.reject(Object.assign(new Error('not found'), { status: 404 }));
      if (path.endsWith('/contact-methods/synthetic-phone-contact')) {
        return Promise.resolve({
          id: 'synthetic-phone-contact',
          customerId: 'synthetic-customer-id',
          type: 'PHONE',
          maskedValue: '+234*****0001',
          isPrimary: true,
          verifiedAt: '2026-10-24T12:05:00.000Z',
        });
      }
      return Promise.resolve({});
    });
    (ApiClient.post as jest.Mock).mockImplementation(
      (path: string, body?: { type?: string; issuingCountry?: string }) => {
        if (path === '/customers')
          return Promise.resolve({ ...createdCustomer, type: body?.type ?? createdCustomer.type });
        if (path.endsWith('/registration-profile'))
          return Promise.resolve({
            id: 'synthetic-profile',
            customerId: 'synthetic-customer-id',
            displayName: 'Synthetic New Customer',
          });
        if (path.endsWith('/profile'))
          return Promise.resolve({
            id: 'synthetic-profile',
            customerId: 'synthetic-customer-id',
            displayName: 'Synthetic New Customer',
          });
        if (path.endsWith('/contact-method'))
          return Promise.resolve({
            id: 'synthetic-phone-contact',
            customerId: 'synthetic-customer-id',
            type: 'PHONE',
            maskedValue: '+234*****0001',
            isPrimary: true,
            verifiedAt: null,
          });
        if (path === '/customers/registration/otp')
          return Promise.resolve({ status: 'OTP_REQUEST_ACCEPTED' });
        if (path === '/customers/registration/otp/verify')
          return Promise.resolve({
            status: 'PHONE_VERIFIED',
            verificationToken: 'synthetic-one-time-verification-token',
          });
        if (path.endsWith('/address'))
          return Promise.resolve({
            id: 'synthetic-address',
            customerId: 'synthetic-customer-id',
            type: 'RESIDENTIAL',
            isPrimary: true,
          });
        if (path.endsWith('/identity-document')) {
          identitySequence += 1;
          return Promise.resolve({
            id: `synthetic-identity-${identitySequence}`,
            customerId: 'synthetic-customer-id',
            type: body?.type ?? 'NIN',
            maskedDocumentNumber: `••••••${String(identitySequence).padStart(4, '0')}`,
            issuingCountry: body?.issuingCountry ?? 'NG',
            issuedAt: null,
            expiresAt: null,
          });
        }
        return Promise.resolve({});
      },
    );
  });

  test('shows an accessible DOB error, preserves the submitted value, and does not create an invalid draft', async () => {
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Future DOB' } });
    fireEvent.change(view.getByLabelText(/Date of birth/), { target: { value: '2999-01-01' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));

    const dateOfBirth = view.getByLabelText(/Date of birth/) as HTMLInputElement;
    expect(await view.findByText(/not in the future/)).toBeTruthy();
    expect(dateOfBirth.value).toBe('2999-01-01');
    expect(dateOfBirth.getAttribute('aria-invalid')).toBe('true');
    expect(ApiClient.post).not.toHaveBeenCalledWith('/customers', expect.anything());
  });

  test('prevents duplicate customer creation while the first submit is pending', async () => {
    let releaseCustomer: ((value: typeof createdCustomer) => void) | undefined;
    (ApiClient.post as jest.Mock).mockImplementation((path: string) => {
      if (path === '/customers') {
        return new Promise<typeof createdCustomer>((resolve) => {
          releaseCustomer = resolve;
        });
      }
      return Promise.resolve({
        id: 'synthetic-profile',
        customerId: 'synthetic-customer-id',
        displayName: 'Synthetic New Customer',
      });
    });
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'New Customer' } });
    const submit = view.getByRole('button', { name: 'Save draft & continue' });
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(
      (ApiClient.post as jest.Mock).mock.calls.filter(([path]) => path === '/customers'),
    ).toHaveLength(1);
    releaseCustomer?.(createdCustomer);
    expect(await view.findByLabelText(/Primary phone number/)).toBeTruthy();
  });

  test('closing during draft creation stops follow-up profile requests', async () => {
    let resolveCreate!: (value: typeof createdCustomer) => void;
    (ApiClient.post as jest.Mock).mockImplementation((path: string) =>
      path === '/customers'
        ? new Promise((resolve) => {
            resolveCreate = resolve;
          })
        : Promise.resolve({}),
    );
    const callback = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={callback}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    view.unmount();
    await act(async () => {
      resolveCreate(createdCustomer);
    });
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(callback).not.toHaveBeenCalled();
  });

  test('a session change stops an in-flight verification from updating contact details', async () => {
    let resolveVerify!: (value: { status: string; verificationToken: string }) => void;
    const existingPost = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/otp/verify')
        ? new Promise((resolve) => {
            resolveVerify = resolve;
          })
        : existingPost(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByRole('button', { name: 'Send phone OTP' });
    fireEvent.click(view.getByRole('button', { name: 'Send phone OTP' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify primary phone' }));
    const principal = useAuthStore.getState().principal!;
    act(() =>
      useAuthStore.setState({
        sessionId: 'new-session',
        principal: { ...principal, sessionId: 'new-session', principalId: 'new-user' },
      }),
    );
    await act(async () => {
      resolveVerify({ status: 'PHONE_VERIFIED', verificationToken: 'synthetic-token' });
    });
    expect(ApiClient.patch).not.toHaveBeenCalled();
    expect(view.queryByText(/Primary phone verified/)).toBeNull();
  });

  test('malformed draft receipt does not trigger a profile request', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValueOnce({
      id: 'synthetic',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
    });
    const callback = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={callback}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(
      await view.findByText(
        /We could not confirm it\. Look for the customer before you try again\./i,
      ),
    ).toBeTruthy();
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(callback).not.toHaveBeenCalled();
  });

  test('an unconfirmed customer creation cannot be repeated and requires explicit investigation exit', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValueOnce(new Error('connection lost'));
    const onClose = jest.fn();
    const onGuardChange = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={onClose}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
        onGuardChange={onGuardChange}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    const form = view.getByRole('button', { name: 'Save draft & continue' }).closest('form')!;
    fireEvent.submit(form);
    await view.findByText(/customer or profile could not be confirmed/i);
    fireEvent.submit(form);
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(
      view.getByText(
        /We could not confirm the customer\. Search for them before you register them again\./i,
      ),
    ).toBeTruthy();
    expect(onGuardChange).toHaveBeenLastCalledWith(true, false);
    fireEvent.click(view.getByRole('button', { name: 'Leave to review directory' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(view.getByText(/Leave without finishing\?/)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Keep editing' }));
    expect(view.getByText(/Further registration actions are blocked/)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Leave to review directory' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard unsaved changes and leave' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('an unconfirmed contact save blocks retries and offers the confirmed customer for review', async () => {
    const original = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/contact-method')
        ? Promise.reject(new Error('connection lost'))
        : original(path, body),
    );
    const open = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={open}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    fireEvent.change(await view.findByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    const form = view.getByRole('button', { name: 'Save draft & continue' }).closest('form')!;
    fireEvent.submit(form);
    await view.findByText(/contact could not be confirmed/i);
    fireEvent.submit(form);
    expect(
      (ApiClient.post as jest.Mock).mock.calls.filter(([path]) => path.endsWith('/contact-method')),
    ).toHaveLength(1);
    fireEvent.click(view.getByRole('button', { name: 'Open customer for review' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard unsaved changes and leave' }));
    expect(open).toHaveBeenCalledWith(createdCustomer.id);
  });

  test('a conflicting registration profile is never overwritten automatically', async () => {
    const post = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/registration-profile')
        ? Promise.reject(Object.assign(new Error('profile exists'), { status: 409 }))
        : post(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(await view.findByText(/conflicting record already exists/i)).toBeTruthy();
    expect(ApiClient.patch).not.toHaveBeenCalled();
    expect(view.queryByLabelText(/Primary phone number/)).toBeNull();
  });

  test('a profile receipt for another customer does not advance registration', async () => {
    const post = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/registration-profile')
        ? Promise.resolve({
            id: 'profile',
            customerId: 'other-customer',
            displayName: 'Synthetic Customer',
          })
        : post(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(
      await view.findByText(
        /We could not confirm it\. Look for the customer before you try again\./i,
      ),
    ).toBeTruthy();
    expect(view.queryByLabelText(/Primary phone number/)).toBeNull();
  });

  test('a mismatched phone receipt stops the contact workflow', async () => {
    const post = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/contact-method')
        ? Promise.resolve({
            id: 'phone',
            customerId: 'other-customer',
            type: 'PHONE',
            isPrimary: true,
          })
        : post(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(
      await view.findByText(
        /We could not confirm it\. Look for the customer before you try again\./i,
      ),
    ).toBeTruthy();
    expect(
      (view.getByRole('button', { name: 'Send phone OTP' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(ApiClient.post).not.toHaveBeenCalledWith(
      '/customers/registration/otp',
      expect.anything(),
    );
  });

  test('phone verification requires a verified matching contact receipt', async () => {
    (ApiClient.patch as jest.Mock).mockResolvedValueOnce({
      id: 'synthetic-phone-contact',
      customerId: 'synthetic-customer-id',
      type: 'PHONE',
      isPrimary: true,
      verifiedAt: null,
    });
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByRole('button', { name: 'Send phone OTP' });
    fireEvent.click(view.getByRole('button', { name: 'Send phone OTP' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify primary phone' }));
    expect(
      await view.findByText(
        /We could not confirm the phone was saved\. Check it before you try again\./i,
      ),
    ).toBeTruthy();
    expect(view.queryByText(/Primary phone verified/)).toBeNull();
  });

  test('an address receipt for a different customer does not advance registration', async () => {
    const post = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/address')
        ? Promise.resolve({
            id: 'address',
            customerId: 'other-customer',
            type: 'RESIDENTIAL',
            isPrimary: true,
          })
        : post(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByText(/Contact details saved/);
    fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
    fireEvent.change(view.getByLabelText(/Address line 1/), {
      target: { value: '1 Synthetic Road' },
    });
    fireEvent.change(view.getByLabelText(/^City/), { target: { value: 'Abuja' } });
    fireEvent.change(view.getByLabelText(/State \/ province/), { target: { value: 'FCT' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(
      await view.findByText(
        /We could not confirm it\. Look for the customer before you try again\./i,
      ),
    ).toBeTruthy();
    expect(view.queryByLabelText(/Document number/)).toBeNull();
  });

  test('an identity receipt with a different type does not mark the document saved', async () => {
    const post = (ApiClient.post as jest.Mock).getMockImplementation()!;
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body: unknown) =>
      path.endsWith('/identity-document')
        ? Promise.resolve({
            id: 'identity',
            customerId: 'synthetic-customer-id',
            type: 'BVN',
            maskedDocumentNumber: '••••0001',
          })
        : post(path, body),
    );
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByText(/Contact details saved/);
    fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Document number/);
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000001' } });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    expect(
      (
        await view.findAllByText(
          /We could not confirm it\. Look for the customer before you try again\./i,
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(view.queryByText('••••0001 · Saved')).toBeNull();
    expect((view.getByLabelText(/Document number/) as HTMLInputElement).value).toBe('00000000001');
  });

  test('persists a multi-section DRAFT, verifies phone by OTP, masks identity value, and never auto-activates', async () => {
    const onCustomerCreated = jest.fn();
    const onOpenCustomer = jest.fn();
    const onClose = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={onClose}
        onCustomerCreated={onCustomerCreated}
        onOpenCustomer={onOpenCustomer}
      />,
    );

    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Middle name/), { target: { value: 'New' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);

    expect(ApiClient.post).toHaveBeenCalledWith('/customers', { type: 'INDIVIDUAL' });
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/registration-profile',
      expect.objectContaining({
        firstName: 'Synthetic',
        middleName: 'New',
        lastName: 'Customer',
        nationality: 'NG',
      }),
    );
    expect(onCustomerCreated).toHaveBeenCalledWith(createdCustomer);
    expect(onCustomerCreated).toHaveBeenCalledTimes(2);
    expect(view.getByText(/Draft reference:/)).toBeTruthy();

    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByRole('button', { name: 'Send phone OTP' });
    fireEvent.click(view.getByRole('button', { name: 'Send phone OTP' }));
    await view.findByLabelText('One-time code');
    fireEvent.change(view.getByLabelText('One-time code'), { target: { value: '654321' } });
    fireEvent.click(view.getByRole('button', { name: 'Verify primary phone' }));
    await view.findByText(
      'Primary phone verified. The customer is still DRAFT and is not activated.',
    );
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/registration/otp', {
      phone: '+2348012340001',
    });
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/registration/otp/verify', {
      phone: '+2348012340001',
      code: '654321',
    });
    expect(ApiClient.patch).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/contact-methods/synthetic-phone-contact',
      expect.objectContaining({
        verificationToken: 'synthetic-one-time-verification-token',
      }),
    );

    fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
    fireEvent.change(view.getByLabelText(/Address line 1/), {
      target: { value: '1 Synthetic Crescent' },
    });
    fireEvent.change(view.getByLabelText(/^City/), { target: { value: 'Abuja' } });
    fireEvent.change(view.getByLabelText(/State \/ province/), { target: { value: 'FCT' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Document number/);
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000001' } });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    await view.findByText('••••••0001 · Saved');

    fireEvent.click(view.getByRole('button', { name: 'Add another identity document' }));
    fireEvent.change(view.getByLabelText(/Document number/), { target: { value: '00000000002' } });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    await view.findByText('••••••0002 · Saved');
    fireEvent.click(view.getByRole('button', { name: 'Continue to registration summary' }));
    await view.findByRole('heading', { name: 'Customer draft saved' });

    expect(view.getByText('DRAFT', { exact: true })).toBeTruthy();
    expect(view.getByText(/\. The account is not open yet and there is no wallet\./i)).toBeTruthy();
    // C14 — the saved-draft summary states what is saved and what still blocks activation.
    const note = view.getByRole('note', { name: 'What happens next' });
    expect(note.textContent).toMatch(/continue the required assessment/i);
    expect(note.textContent).toMatch(/stays Draft until its real workflow permits activation/i);
    expect(view.getByText('Profile').nextElementSibling?.textContent).toBe('Saved');
    const status = view.getByText('Profile').closest('dl')!;
    expect(status.textContent).toMatch(/Address\s*Saved, not checked/);
    // The review read did not resolve in this fixture, so KYC is reported as not confirmed —
    // an unavailable review never becomes an eligibility claim.
    expect(status.textContent).toMatch(
      /Not confirmed — review unavailable/i,
    );
    expect(status.textContent).not.toMatch(/Approved|ELIGIBLE/);
    expect(view.getByText(/NIN · ••••••0001/)).toBeTruthy();
    expect(view.getByText(/NIN · ••••••0002/)).toBeTruthy();
    expect(view.queryByText('00000000001')).toBeNull();
    expect(view.queryByText('00000000002')).toBeNull();
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/address',
      expect.objectContaining({
        lineOne: '1 Synthetic Crescent',
        city: 'Abuja',
        state: 'FCT',
        country: 'NG',
        isPrimary: true,
      }),
    );
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/identity-document',
      expect.objectContaining({
        type: 'NIN',
        documentNumber: '00000000001',
        issuingCountry: 'NG',
      }),
    );
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/identity-document',
      expect.objectContaining({
        type: 'NIN',
        documentNumber: '00000000002',
        issuingCountry: 'NG',
      }),
    );
    expect(
      (ApiClient.post as jest.Mock).mock.calls.filter(([path]) => path === '/customers'),
    ).toHaveLength(1);

    fireEvent.click(view.getByRole('button', { name: 'Open customer' }));
    await waitFor(() => expect(onOpenCustomer).toHaveBeenCalledWith('synthetic-customer-id'));
  });

  test('searches countries by ISO code or name, persists alpha-2 codes, and fixes NIN/BVN to Nigeria', async () => {
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    const chooseCountry = async (label: string | RegExp, query: string, optionName: string) => {
      const input = view.getByRole('combobox', { name: label });
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: query } });
      fireEvent.click(await view.findByRole('option', { name: optionName }));
    };

    expect(view.getByText('Nigeria (NG)')).toBeTruthy();
    await chooseCountry('Nationality', 'US', 'United States (US)');
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Country' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/registration-profile',
      expect.objectContaining({
        firstName: 'Synthetic',
        lastName: 'Country',
        nationality: 'US',
      }),
    );

    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    const continueToAddress = await view.findByRole('button', { name: 'Continue to address' });
    await waitFor(() => expect((continueToAddress as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueToAddress);
    expect(view.getByText('Nigeria (NG)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Address line 1/), {
      target: { value: '1 Synthetic Crescent' },
    });
    fireEvent.change(view.getByLabelText(/^City/), { target: { value: 'Abuja' } });
    fireEvent.change(view.getByLabelText(/^State/), { target: { value: 'FCT' } });
    await chooseCountry('Country', 'Kenya', 'Kenya (KE)');
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByRole('heading', { name: 'Register customer · ID documents' });
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/address',
      expect.objectContaining({ country: 'KE' }),
    );

    const ninIssuingCountry = view.container.querySelector<HTMLInputElement>(
      'input[id^="identity-country-"]',
    );
    expect(ninIssuingCountry).not.toBeNull();
    expect(ninIssuingCountry?.disabled).toBe(true);
    expect(view.getByText('Nigeria (NG)')).toBeTruthy();
    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: '00000000001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    expect(await view.findByText('••••••0001 · Saved')).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: 'Add another identity document' }));
    fireEvent.change(view.getByLabelText(/Identity document type/), {
      target: { value: 'INTERNATIONAL_PASSPORT' },
    });
    const passportIssuingCountry = view.getByRole('combobox', { name: 'Issuing country' });
    expect((passportIssuingCountry as HTMLInputElement).disabled).toBe(false);
    await chooseCountry('Issuing country', 'GB', 'United Kingdom (GB)');
    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: 'SYNTHETIC-PASSPORT-0002' },
    });
    fireEvent.change(view.getByLabelText(/Issue date/), { target: { value: '2015-06-12' } });
    fireEvent.change(view.getByLabelText(/Expiry date/), { target: { value: '2035-06-12' } });
    fireEvent.change(view.getByLabelText(/Identity document type/), { target: { value: 'NIN' } });
    expect(view.getByRole('dialog', { name: 'Change document type?' })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Keep entry' }));
    expect((view.getByLabelText(/Issue date/) as HTMLInputElement).value).toBe('2015-06-12');
    expect((view.getByLabelText(/Expiry date/) as HTMLInputElement).value).toBe('2035-06-12');
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    expect(await view.findByText('••••••0002 · Saved')).toBeTruthy();

    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/identity-document',
      expect.objectContaining({ type: 'NIN', issuingCountry: 'NG' }),
    );
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/identity-document',
      expect.objectContaining({
        type: 'INTERNATIONAL_PASSPORT',
        issuingCountry: 'GB',
        issuedAt: '2015-06-12',
        expiresAt: '2035-06-12',
      }),
    );
  });

  test('uses the business profile flow and permits skipping identity documents', async () => {
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/Customer type/), { target: { value: 'BUSINESS' } });
    expect(view.queryByLabelText(/First name/)).toBeNull();
    expect(view.queryByLabelText(/Last name/)).toBeNull();
    fireEvent.change(view.getByLabelText(/Business name/), {
      target: { value: 'Synthetic Business Ltd' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/synthetic-customer-id/registration-profile',
      { businessName: 'Synthetic Business Ltd' },
    );

    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    const continueToAddress = await view.findByRole('button', { name: 'Continue to address' });
    await waitFor(() => expect((continueToAddress as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueToAddress);
    fireEvent.click(view.getByRole('button', { name: 'Skip address' }));
    await view.findByRole('heading', { name: 'Register customer · ID documents' });
    expect((view.getByLabelText(/Identity document type/) as HTMLSelectElement).value).toBe(
      'BUSINESS_REGISTRATION',
    );
    fireEvent.click(view.getByRole('button', { name: 'Skip identity documents' }));
    await view.findByRole('heading', { name: 'Customer draft saved' });
    expect(view.getByRole('heading', { name: 'Synthetic Business Ltd' })).toBeTruthy();
    expect(
      (ApiClient.post as jest.Mock).mock.calls.filter(([path]) =>
        path.endsWith('/identity-document'),
      ),
    ).toHaveLength(0);
  });

  test('keeps saved identity documents when a later independent save fails and removes only the unsaved entry', async () => {
    let identitySaveCount = 0;
    (ApiClient.post as jest.Mock).mockImplementation(
      (path: string, body?: Record<string, unknown>) => {
        if (path === '/customers') return Promise.resolve(createdCustomer);
        if (path.endsWith('/registration-profile') || path.endsWith('/profile'))
          return Promise.resolve({
            id: 'synthetic-profile',
            customerId: 'synthetic-customer-id',
            displayName: 'Synthetic New Customer',
          });
        if (path.endsWith('/contact-method')) {
          return Promise.resolve({
            id: 'synthetic-phone-contact',
            customerId: 'synthetic-customer-id',
            type: 'PHONE',
            maskedValue: '+234*****0001',
            isPrimary: true,
            verifiedAt: null,
          });
        }
        if (path.endsWith('/identity-document')) {
          identitySaveCount += 1;
          if (identitySaveCount === 2) {
            return Promise.reject(
              Object.assign(new Error('synthetic validation failure'), {
                status: 400,
                validationErrors: { documentNumber: 'Synthetic document was rejected.' },
              }),
            );
          }
          return Promise.resolve({
            id: 'synthetic-identity-saved',
            customerId: 'synthetic-customer-id',
            type: 'NIN',
            maskedDocumentNumber: '••••••0001',
            issuingCountry: 'NG',
            issuedAt: null,
            expiresAt: null,
          });
        }
        return Promise.resolve({});
      },
    );

    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'New Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    const continueToAddress = await view.findByRole('button', { name: 'Continue to address' });
    await waitFor(() => expect((continueToAddress as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(continueToAddress);
    fireEvent.click(view.getByRole('button', { name: 'Skip address' }));
    await view.findByRole('heading', { name: 'Register customer · ID documents' });

    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: '00000000001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    expect(await view.findByText('••••••0001 · Saved')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Add another identity document' }));
    fireEvent.change(view.getByLabelText(/Document number/), {
      target: { value: '00000000002' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save this document' }));
    expect((await view.findAllByText('Synthetic document was rejected.')).length).toBe(2);
    expect(view.getByText('••••••0001 · Saved')).toBeTruthy();
    expect((view.getByLabelText(/Document number/) as HTMLInputElement).value).toBe('00000000002');

    fireEvent.click(view.getByRole('button', { name: 'Remove unsaved entry' }));
    expect(view.getByRole('dialog', { name: 'Remove unsaved document?' })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Keep entry' }));
    expect((view.getByLabelText(/Document number/) as HTMLInputElement).value).toBe('00000000002');
    fireEvent.click(view.getByRole('button', { name: 'Remove unsaved entry' }));
    fireEvent.click(view.getByRole('button', { name: 'Discard fields' }));
    expect(view.getByText('••••••0001 · Saved')).toBeTruthy();
    expect(view.queryByLabelText(/Document number/)).toBeNull();
    expect(view.queryByText('00000000002')).toBeNull();
  });

  test('moves focus to the current step and the first invalid field without sending a request', () => {
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    expect(document.activeElement).toBe(
      view.getByRole('heading', { name: 'Register customer · Customer details' }),
    );
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    expect(document.activeElement).toBe(view.getByLabelText(/First name/));
    expect(view.getByLabelText(/First name/).getAttribute('aria-invalid')).toBe('true');
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('closing an unsaved registration requires explicit discard and restores focus', () => {
    const onClose = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={onClose}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    const first = view.getByLabelText(/First name/) as HTMLInputElement;
    fireEvent.change(first, { target: { value: 'Unsaved synthetic' } });
    const close = view.getByRole('button', { name: 'Close' });
    close.focus();
    fireEvent.click(close);
    const prompt = view.getByRole('group', { name: 'Confirm leaving registration' });
    expect(document.activeElement).toBe(prompt);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(prompt, { key: 'Escape' });
    expect(document.activeElement).toBe(close);
    expect(first.value).toBe('Unsaved synthetic');
    fireEvent.click(close);
    fireEvent.click(view.getByRole('button', { name: 'Discard unsaved changes and leave' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('unsaved email is not described as saved in the summary and leaving is guarded', async () => {
    const onOpen = jest.fn();
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={onOpen}
      />,
    );
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByText(/Contact details saved/);
    fireEvent.change(view.getByLabelText(/Email address/), {
      target: { value: 'unsaved@example.test' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
    fireEvent.click(view.getByRole('button', { name: 'Skip address' }));
    fireEvent.click(view.getByRole('button', { name: 'Skip identity documents' }));
    const emailTerm = view.getByText('Email');
    expect(emailTerm.nextElementSibling?.textContent).toBe('Not saved');
    fireEvent.click(view.getByRole('button', { name: 'Open customer' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(view.getByRole('group', { name: 'Confirm leaving registration' }).textContent).toMatch(
      /does not save/,
    );
    fireEvent.click(view.getByRole('button', { name: 'Discard unsaved changes and leave' }));
    expect(onOpen).toHaveBeenCalledWith('synthetic-customer-id');
  });
});

test('registration is unavailable in a read-only session even when customer.create is granted', () => {
  jest.clearAllMocks();
  setPrincipal();
  useAuthStore.setState((state) => ({
    principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
  }));
  const view = render(
    <CustomerRegistrationWizard
      onClose={jest.fn()}
      onCustomerCreated={jest.fn()}
      onOpenCustomer={jest.fn()}
    />,
  );
  expect(view.getByRole('alert').textContent).toContain('Your role cannot register customers.');
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('C10 draft context aside names the record state and the resume rule', async () => {
  setPrincipal();
  const view = render(
    <CustomerRegistrationWizard
      onCustomerCreated={jest.fn()}
      onOpenCustomer={jest.fn()}
      onClose={jest.fn()}
    />,
  );
  const aside = view.getByRole('complementary', { name: 'What is saved so far' });
  expect(aside.textContent).toMatch(/Not created yet/i);
  expect(aside.textContent).toMatch(/Not created yet/i);
  expect(aside.textContent).toMatch(
    /If you are not sure something was saved, look for the customer before you start again\./i,
  );
});

test('C12 address step carries the Address data only note', async () => {
  const view = render(
    <CustomerRegistrationWizard
      onClose={jest.fn()}
      onCustomerCreated={jest.fn()}
      onOpenCustomer={jest.fn()}
    />,
  );
  fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
  fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
  fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
  await view.findByLabelText(/Primary phone number/);
  fireEvent.change(view.getByLabelText(/Primary phone number/), {
    target: { value: '+2348012340001' },
  });
  fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
  await view.findByText(/Contact details saved/);
  fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
  const note = await view.findByRole('note', { name: 'Address data only' });
  expect(note.textContent).toMatch(
    /This saves the address, not Proof of Address or a physical verification/,
  );
});

test('C13 identity step carries the No provider result invented note', async () => {
  const view = render(
    <CustomerRegistrationWizard
      onClose={jest.fn()}
      onCustomerCreated={jest.fn()}
      onOpenCustomer={jest.fn()}
    />,
  );
  fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
  fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
  fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
  await view.findByLabelText(/Primary phone number/);
  fireEvent.change(view.getByLabelText(/Primary phone number/), {
    target: { value: '+2348012340001' },
  });
  fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
  await view.findByText(/Contact details saved/);
  fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
  fireEvent.click(await view.findByRole('button', { name: /Skip address/i }));
  const note = await view.findByRole('note', { name: 'No provider result invented' });
  expect(note.textContent).toMatch(/Saving these details does not approve them\./i);
});

test('C11 contact step states ownership is verified separately and shows the saved phone state', async () => {
  const view = render(
    <CustomerRegistrationWizard
      onClose={jest.fn()}
      onCustomerCreated={jest.fn()}
      onOpenCustomer={jest.fn()}
    />,
  );
  fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
  fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
  fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
  await view.findByLabelText(/Primary phone number/);
  const note = view.getByRole('note', { name: 'Verify ownership separately' });
  expect(note.textContent).toMatch(
    /Adding a phone does not confirm it\. The customer must give the code we send\./i,
  );
  expect(view.getByLabelText('Saved phone state').textContent).toMatch(/Unverified/);
});

describe('C14 — saved-draft summary is wired to the registration-review contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    identitySequence = 0;
    setPrincipal();
    (ApiClient.patch as jest.Mock).mockImplementation((path: string) =>
      path.endsWith('/profile')
        ? Promise.reject(Object.assign(new Error('not found'), { status: 404 }))
        : Promise.resolve({}),
    );
    (ApiClient.post as jest.Mock).mockImplementation((path: string, body?: { type?: string }) => {
      if (path === '/customers') return Promise.resolve(createdCustomer);
      if (path.endsWith('/registration-profile'))
        return Promise.resolve({
          id: 'synthetic-profile',
          customerId: 'synthetic-customer-id',
          displayName: 'Synthetic New Customer',
        });
      if (path.endsWith('/contact-method'))
        return Promise.resolve({
          id: 'synthetic-phone-contact',
          customerId: 'synthetic-customer-id',
          type: 'PHONE',
          maskedValue: '+234*****0001',
          isPrimary: true,
          verifiedAt: null,
        });
      if (path.endsWith('/address'))
        return Promise.resolve({
          id: 'synthetic-address',
          customerId: 'synthetic-customer-id',
          type: 'RESIDENTIAL',
          isPrimary: true,
        });
      return Promise.resolve({});
    });
  });

  async function reachSummary(view: ReturnType<typeof render>) {
    fireEvent.change(view.getByLabelText(/First name/), { target: { value: 'Synthetic' } });
    fireEvent.change(view.getByLabelText(/Last name/), { target: { value: 'Customer' } });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByLabelText(/Primary phone number/);
    fireEvent.change(view.getByLabelText(/Primary phone number/), {
      target: { value: '+2348012340001' },
    });
    fireEvent.click(view.getByRole('button', { name: 'Save draft & continue' }));
    await view.findByText(/Contact details saved/);
    fireEvent.click(view.getByRole('button', { name: 'Continue to address' }));
    fireEvent.click(view.getByRole('button', { name: 'Skip address' }));
    await view.findByRole('heading', { name: 'Register customer · ID documents' });
    fireEvent.click(view.getByRole('button', { name: 'Skip identity documents' }));
    await view.findByRole('heading', { name: 'Customer draft saved' });
  }

  test('reads the real registration review and states its requirement outcomes', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      customerId: 'synthetic-customer-id',
      reference: 'mn-cus-••••4567',
      customerType: 'INDIVIDUAL',
      customerStatus: 'DRAFT',
      isSynthetic: false,
      requirements: [
        { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
        { code: 'kyc_assessment', label: 'KYC assessment approved', state: 'MET' },
        { code: 'account_active', label: 'Account activated by MonieNaija', state: 'OUTSTANDING' },
      ],
      outstanding: ['phone_verified', 'kyc_assessment', 'account_active'],
      activatable: false,
      evaluatedAt: '2026-12-14T09:00:00.000Z',
    });
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    await reachSummary(view);
    expect(ApiClient.get).toHaveBeenCalledWith(
      '/internal/customers/synthetic-customer-id/registration-review',
    );
    const status = view.getByText('Profile').closest('dl')!;
    // The local wizard never verified this phone; the review says MET, and the review wins.
    await waitFor(() => expect(status.textContent).toMatch(/Phone\s*Verified/));
    expect(status.textContent).toMatch(/KYC \/ operating eligibility\s*Approved/);
    expect(view.getByText(/Assessment read from the registration review at/)).toBeTruthy();
  });

  test('reports an unavailable review rather than presenting a guessed state as read', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('review unavailable'));
    const view = render(
      <CustomerRegistrationWizard
        onClose={jest.fn()}
        onCustomerCreated={jest.fn()}
        onOpenCustomer={jest.fn()}
      />,
    );
    await reachSummary(view);
    expect(
      await view.findByText(
        /The registration could not be read\. A saved form is not an open account\./i,
      ),
    ).toBeTruthy();
    const status = view.getByText('Profile').closest('dl')!;
    expect(status.textContent).toMatch(
      /Not confirmed — review unavailable/i,
    );
    // Local facts are labelled as local: an unavailable review never becomes verified or eligible.
    expect(status.textContent).toMatch(
      /Phone\s*(Saved locally — not verified|Not recorded|Saved locally; not confirmed by the review)/,
    );
    expect(status.textContent).not.toMatch(/Phone\s*Verified/);
    expect(status.textContent).not.toMatch(/Approved/);
  });
});
