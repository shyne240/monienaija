import {
  validCustomerClassList,
  validCustomerClassReceipt,
  validTierApprovalReceipt,
  validTierDefaultProposals,
  validTierDefaultsView,
  validTierProposalReceipt,
} from '../src/screens/authenticated/CustomerClassesScreen';
import {
  validCustomerAddressReceipt,
  validCustomerContactReceipt,
  validCustomerIdentityReceipt,
  validCustomerProfileReceipt,
  validOtpRequestReceipt,
  validOtpVerificationReceipt,
  validPhoneVerificationReceipt,
} from '../src/screens/authenticated/CustomerPersonalInformationPanel';
import {
  validCustomerNotificationPreview,
  validCustomerNotificationSendResult,
  validCustomerNotificationWorkspace,
} from '../src/screens/authenticated/Customer360Workspace';
import {
  validLimitProfileRecord,
  validLimitProfileSaveReceipt,
} from '../src/screens/authenticated/CommercialRulesScreen';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const customerId = 'cust-batch19';

describe('batch19 verified state', () => {
  test('C23 class catalogue, tier defaults and proposals must be verified records', () => {
    const record = {
      id: 'class-1',
      code: 'STANDARD',
      name: 'Standard',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'CONFIGURED',
      isDefault: true,
      version: 7,
    };
    expect(validCustomerClassList([record])).toBe(true);
    expect(validCustomerClassList([record, { ...record, id: 'class-2' }])).toBe(false);
    expect(validCustomerClassList([{ ...record, name: 42 }])).toBe(false);
    expect(validCustomerClassList([{ ...record, version: 0 }])).toBe(false);

    const mapping = {
      tier: 'LEVEL_1',
      classId: 'class-1',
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
    };
    const view = {
      mappings: [mapping],
      globalDefault: { classId: 'class-1', classCode: 'STANDARD', className: 'Standard' },
      allApproved: false,
      pendingApprovalCount: 1,
    };
    expect(validTierDefaultsView(view)).toBe(true);
    expect(validTierDefaultsView({ ...view, allApproved: true })).toBe(false);
    expect(validTierDefaultsView({ ...view, pendingApprovalCount: 0 })).toBe(false);
    expect(validTierDefaultsView([record])).toBe(false);

    const proposal = {
      id: 'app-1',
      status: 'APPROVED',
      requesterPrincipalId: 'maker-1',
      approvedBy: 'checker-1',
      reason: 'Initial mapping',
      policy: {
        requestDetails: {
          tierDefaults: { LEVEL_1: 'class-1', LEVEL_2: 'class-1', LEVEL_3: 'class-1' },
          reason: 'Initial mapping',
        },
      },
    };
    expect(validTierDefaultProposals({ items: [proposal], total: 1 })).toBe(true);
    expect(
      validTierDefaultProposals({
        items: [{ ...proposal, policy: { requestDetails: { tierDefaults: { LEVEL_1: 'x' } } } }],
      }),
    ).toBe(false);
    expect(validTierProposalReceipt({ approvalId: 'app-2' })).toBe(true);
    expect(validTierProposalReceipt({ approvalId: ' app-2 ' })).toBe(false);
    expect(validTierApprovalReceipt({ approved: true })).toBe(true);
    expect(validTierApprovalReceipt({})).toBe(false);
    expect(validCustomerClassReceipt({}, { code: 'STANDARD', name: 'Standard' })).toBe(true);
    expect(
      validCustomerClassReceipt(
        { id: 'class-1', code: 'RETAIL', version: 8 },
        { id: 'class-1', code: 'STANDARD', versionAfter: 7 },
      ),
    ).toBe(false);
  });

  test('C24 contact receipt must echo type, primary flag and submitted value', () => {
    const receipt = {
      id: 'contact-1',
      customerId,
      type: 'EMAIL',
      maskedValue: 'a***@example.local',
      isPrimary: true,
      verifiedAt: null,
    };
    const submitted = { isPrimary: true, value: 'ada@example.local' };
    expect(validCustomerContactReceipt(receipt, customerId, 'contact-1', 'EMAIL', submitted)).toBe(
      true,
    );
    expect(
      validCustomerContactReceipt(
        { ...receipt, isPrimary: false },
        customerId,
        'contact-1',
        'EMAIL',
        submitted,
      ),
    ).toBe(false);
    expect(
      validCustomerContactReceipt(
        { ...receipt, value: 'other@example.local' },
        customerId,
        'contact-1',
        'EMAIL',
        submitted,
      ),
    ).toBe(false);
    // A replaced phone still carrying the old verifiedAt is not verified.
    expect(
      validCustomerContactReceipt(
        {
          id: 'contact-2',
          customerId,
          type: 'PHONE',
          isPrimary: true,
          verifiedAt: '2026-12-01T10:00:00.000Z',
        },
        customerId,
        'contact-2',
        'PHONE',
        { isPrimary: true, value: '+2348012340002' },
      ),
    ).toBe(false);
  });

  test('C25 address receipt carried fields must match the submitted address', () => {
    const expected = {
      type: 'RESIDENTIAL',
      lineOne: 'Synthetic road',
      lineTwo: null,
      city: 'Abuja',
      state: 'FCT',
      country: 'NG',
      postalCode: null,
      isPrimary: true,
    };
    expect(
      validCustomerAddressReceipt(
        { id: 'address-1', customerId },
        customerId,
        'address-1',
        expected,
      ),
    ).toBe(true);
    expect(
      validCustomerAddressReceipt(
        { id: 'address-1', customerId, ...expected },
        customerId,
        'address-1',
        expected,
      ),
    ).toBe(true);
    expect(
      validCustomerAddressReceipt(
        { id: 'address-1', customerId, ...expected, city: 'Lagos' },
        customerId,
        'address-1',
        expected,
      ),
    ).toBe(false);
    expect(
      validCustomerAddressReceipt(
        { id: 'address-1', customerId, ...expected, country: 'GH' },
        customerId,
        'address-1',
        expected,
      ),
    ).toBe(false);
  });

  test('C26 identity receipt must echo type, country and submitted dates', () => {
    const submitted = {
      type: 'INTERNATIONAL_PASSPORT',
      issuedAt: '2020-01-01',
      expiresAt: '2030-01-01',
    };
    const receipt = {
      id: 'identity-1',
      customerId,
      type: 'INTERNATIONAL_PASSPORT',
      maskedDocumentNumber: '••••••0001',
      issuingCountry: 'NG',
      issuedAt: '2020-01-01',
      expiresAt: '2030-01-01',
    };
    expect(
      validCustomerIdentityReceipt(
        receipt,
        customerId,
        'identity-1',
        'INTERNATIONAL_PASSPORT',
        submitted,
        'NG',
      ),
    ).toBe(true);
    expect(
      validCustomerIdentityReceipt(
        { ...receipt, issuingCountry: 'GH' },
        customerId,
        'identity-1',
        'INTERNATIONAL_PASSPORT',
        submitted,
        'NG',
      ),
    ).toBe(false);
    expect(
      validCustomerIdentityReceipt(
        { ...receipt, expiresAt: '2019-01-01' },
        customerId,
        'identity-1',
        'INTERNATIONAL_PASSPORT',
        submitted,
        'NG',
      ),
    ).toBe(false);
    expect(
      validCustomerIdentityReceipt(
        { ...receipt, maskedDocumentNumber: ' ' },
        customerId,
        'identity-1',
        'INTERNATIONAL_PASSPORT',
        submitted,
        'NG',
      ),
    ).toBe(false);
  });

  test('C27 OTP receipts must belong to this phone and carry a verbatim proof', () => {
    const phone = '+2348012340001';
    expect(validOtpRequestReceipt({ status: 'OTP_REQUEST_ACCEPTED' }, phone)).toBe(true);
    expect(
      validOtpRequestReceipt({ status: 'OTP_REQUEST_ACCEPTED', phone: '+2348012349999' }, phone),
    ).toBe(false);
    expect(
      validOtpVerificationReceipt(
        { status: 'PHONE_VERIFIED', verificationToken: 'proof-1' },
        phone,
      ),
    ).toBe('proof-1');
    expect(
      validOtpVerificationReceipt(
        { status: 'PHONE_VERIFIED', verificationToken: ' proof-1 ' },
        phone,
      ),
    ).toBeNull();
    const bound = {
      id: 'contact-1',
      customerId,
      type: 'PHONE',
      maskedValue: '+234*****0001',
      isPrimary: true,
      verifiedAt: '2026-12-01T10:00:00.000Z',
    };
    expect(
      validPhoneVerificationReceipt(bound, customerId, 'contact-1', {
        isPrimary: true,
        value: phone,
      }),
    ).toBe(true);
    expect(
      validPhoneVerificationReceipt(
        { ...bound, verifiedAt: 'not-a-date' },
        customerId,
        'contact-1',
        {
          isPrimary: true,
          value: phone,
        },
      ),
    ).toBe(false);
    expect(
      validPhoneVerificationReceipt({ ...bound, verifiedAt: null }, customerId, 'contact-1', {
        isPrimary: true,
        value: phone,
      }),
    ).toBe(false);
  });

  test('C28/C29 profile receipt must echo the submitted personal information', () => {
    const submitted = { displayName: 'Revised Name', legalName: null, nationality: 'NG' };
    const receipt = {
      id: 'profile-1',
      customerId,
      displayName: 'Revised Name',
      legalName: null,
      firstName: 'Synthetic',
      middleName: null,
      lastName: 'Customer',
      dateOfBirth: '1990-06-12',
      nationality: 'NG',
    };
    expect(validCustomerProfileReceipt(receipt, customerId, 'profile-1', submitted)).toBe(true);
    expect(
      validCustomerProfileReceipt(
        { ...receipt, displayName: 'Someone Else' },
        customerId,
        'profile-1',
        submitted,
      ),
    ).toBe(false);
    expect(
      validCustomerProfileReceipt({ ...receipt, displayName: ' ' }, customerId, 'profile-1', {}),
    ).toBe(false);
    expect(
      validCustomerProfileReceipt(
        { ...receipt, dateOfBirth: '2026-02-30' },
        customerId,
        'profile-1',
        {},
      ),
    ).toBe(false);
  });

  test('N14 workspace, preview and send result must agree for this customer', () => {
    const workspace = {
      customerId,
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
        data: [
          {
            deliveryId: 'delivery-0',
            sender: 'Staff user',
            sentAt: '2026-12-01T10:00:00.000Z',
            channel: 'SMS',
            status: 'SENT',
            outcome: 'SIMULATED',
            initialOutcome: null,
            simulated: true,
            handsetReceipt: 'NOT_CONFIRMED',
            message: 'Synthetic message',
          },
        ],
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
        hasNextPage: false,
      },
    };
    expect(validCustomerNotificationWorkspace(workspace, customerId)).toBe(true);
    expect(
      validCustomerNotificationWorkspace(
        {
          ...workspace,
          history: {
            ...workspace.history,
            data: [{ ...workspace.history.data[0], handsetReceipt: 'DELIVERED' }],
          },
        },
        customerId,
      ),
    ).toBe(false);
    expect(validCustomerNotificationWorkspace(workspace, 'other-customer')).toBe(false);

    const preview = {
      previewId: 'preview-1',
      customerId,
      channel: 'SMS',
      destinationMasked: '+234*****4321',
      message: 'Synthetic message',
      deliveryMode: 'SIMULATED',
      simulated: true,
      expiresAt: '2026-12-13T12:00:00.000Z',
    };
    expect(
      validCustomerNotificationPreview(
        preview,
        customerId,
        'Synthetic message',
        workspace as never,
      ),
    ).toBe(true);
    expect(
      validCustomerNotificationPreview(
        preview,
        customerId,
        'Different message',
        workspace as never,
      ),
    ).toBe(false);
    expect(
      validCustomerNotificationPreview(
        { ...preview, deliveryMode: 'PROVIDER', simulated: false },
        customerId,
        'Synthetic message',
        workspace as never,
      ),
    ).toBe(false);

    const sent = {
      deliveryId: 'delivery-1',
      customerId,
      channel: 'SMS',
      status: 'SENT',
      outcome: 'SIMULATED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
      createdAt: '2026-12-13T10:00:00.000Z',
      sentAt: '2026-12-13T10:00:00.000Z',
    };
    expect(validCustomerNotificationSendResult(sent, customerId, preview as never)).toBe(true);
    expect(
      validCustomerNotificationSendResult(
        { ...sent, handsetReceipt: 'DELIVERED' },
        customerId,
        preview as never,
      ),
    ).toBe(false);
    expect(
      validCustomerNotificationSendResult(
        { ...sent, simulated: false, outcome: 'PROVIDER_ACCEPTED' },
        customerId,
        preview as never,
      ),
    ).toBe(false);
    expect(validCustomerNotificationSendResult(sent, 'other-customer', preview as never)).toBe(
      false,
    );
  });

  test('P16 limit profile record and save receipt must be the returned profile', () => {
    const profile = {
      code: 'CUSTOMER_STD',
      name: 'Customer standard',
      description: null,
      kind: 'CUSTOMER',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'CONFIGURED',
      version: 3,
    };
    expect(validLimitProfileRecord(profile, 'CUSTOMER_STD')).toBe(true);
    expect(validLimitProfileRecord({ ...profile, kind: 'UNKNOWN' }, 'CUSTOMER_STD')).toBe(false);
    expect(validLimitProfileRecord({ ...profile, version: 3.5 }, 'CUSTOMER_STD')).toBe(false);
    expect(validLimitProfileRecord(profile, 'OTHER_CODE')).toBe(false);

    const submitted = {
      name: 'Renamed',
      description: null,
      kind: 'CUSTOMER',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'CONFIGURED',
    };
    const expected = {
      code: 'CUSTOMER_STD',
      mode: 'modify' as const,
      baselineVersion: 3,
      submitted,
    };
    expect(
      validLimitProfileSaveReceipt({ ...profile, name: 'Renamed', version: 4 }, expected),
    ).toBe(true);
    // A fabricated/empty receipt must not state a saved version.
    expect(validLimitProfileSaveReceipt({}, expected)).toBe(false);
    expect(
      validLimitProfileSaveReceipt({ ...profile, name: 'Renamed', version: 3 }, expected),
    ).toBe(false);
    expect(
      validLimitProfileSaveReceipt(
        { ...profile, code: 'OTHER_CODE', name: 'Renamed', version: 4 },
        expected,
      ),
    ).toBe(false);
    expect(
      validLimitProfileSaveReceipt({ ...profile, name: 'Someone else', version: 4 }, expected),
    ).toBe(false);
  });
});
