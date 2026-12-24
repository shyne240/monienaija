import {
  validCustomerActiveRestrictions,
  validCustomerPhoneVerification,
  validCustomerTransactionList,
} from '../src/screens/authenticated/Customer360Workspace';
import {
  validCustomerAddressesRead,
  validCustomerContactsRead,
  validCustomerIdentityDocumentsRead,
  validCustomerProfileRead,
} from '../src/screens/authenticated/CustomerPersonalInformationPanel';
import {
  isDocumentPage,
  isHistoryPage,
  validProofOfAddressAddresses,
  validProofOfAddressCapabilities,
} from '../src/screens/authenticated/CustomerProofOfAddressPanel';
import {
  validCreatedCustomerReceipt,
  validIdentityDocumentReceipt,
  validRegistrationProfileReceipt,
} from '../src/screens/authenticated/CustomerRegistrationWizard';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const customerId = 'synthetic-customer-id';
const address = (over: Record<string, unknown> = {}) => ({
  id: 'synthetic-address',
  type: 'RESIDENTIAL',
  lineOne: '1 Synthetic Road',
  lineTwo: null,
  city: 'Abuja',
  state: 'FCT',
  country: 'NG',
  postalCode: null,
  isPrimary: true,
  ...over,
});
const documentRecord = (over: Record<string, unknown> = {}) =>
  ({
    id: 'synthetic-document',
    submissionGroupId: 'synthetic-group',
    revisionNumber: 1,
    supersedesSubmissionId: null,
    customerId,
    residentialAddressId: 'synthetic-address',
    category: 'UTILITY',
    documentType: 'UTILITY_BILL',
    issuerName: 'Synthetic provider',
    documentDate: '2026-06-02',
    reviewStatus: 'PENDING',
    documentStatus: 'AVAILABLE',
    scannerResult: 'CLEAN',
    originalFileName: 'synthetic.pdf',
    detectedMimeType: 'application/pdf',
    fileSizeBytes: '2048',
    uploadedAt: '2026-06-03T10:30:00.000Z',
    withdrawnAt: null,
    archivedAt: null,
    createdAt: '2026-06-03T10:30:00.000Z',
    updatedAt: '2026-06-03T10:30:00.000Z',
    ...over,
  }) as never;

describe('batch17 verified state', () => {
  test('C03 personal sections reject blank, duplicate, incoherent and cross-customer reads', () => {
    const profile = {
      displayName: 'Synthetic Customer',
      legalName: null,
      dateOfBirth: '1990-06-12',
      nationality: 'USA',
    };
    expect(validCustomerProfileRead(profile, customerId)).toBe(true);
    expect(validCustomerProfileRead({ ...profile, displayName: '  ' }, customerId)).toBe(false);
    expect(validCustomerProfileRead({ ...profile, dateOfBirth: '2026-02-30' }, customerId)).toBe(
      false,
    );
    expect(validCustomerProfileRead({ ...profile, customerId: 'other-customer' }, customerId)).toBe(
      false,
    );
    expect(validCustomerAddressesRead([address()], customerId)).toBe(true);
    expect(validCustomerAddressesRead([address(), address({ id: 'second' })], customerId)).toBe(
      false,
    );
    expect(validCustomerAddressesRead([address({ lineOne: '' })], customerId)).toBe(false);
    const contact = {
      id: 'synthetic-contact',
      type: 'PHONE',
      maskedValue: '+234*****0001',
      isPrimary: true,
      verifiedAt: null,
    };
    expect(validCustomerContactsRead([contact], customerId)).toBe(true);
    expect(validCustomerContactsRead([contact, { ...contact, id: 'second' }], customerId)).toBe(
      false,
    );
    expect(validCustomerContactsRead([{ ...contact, verifiedAt: 'yesterday' }], customerId)).toBe(
      false,
    );
    const identity = {
      id: 'synthetic-identity',
      type: 'INTERNATIONAL_PASSPORT',
      maskedDocumentNumber: '••••••0001',
      issuingCountry: 'GBR',
      issuedAt: '2015-06-12',
      expiresAt: '2035-06-12',
    };
    expect(validCustomerIdentityDocumentsRead([identity], customerId)).toBe(true);
    expect(
      validCustomerIdentityDocumentsRead([{ ...identity, expiresAt: '2014-06-12' }], customerId),
    ).toBe(false);
    expect(validCustomerIdentityDocumentsRead([{ ...identity, type: 'UNKNOWN' }], customerId)).toBe(
      false,
    );
  });

  test('C05 capabilities, addresses and document/history pages must be coherent', () => {
    expect(validProofOfAddressCapabilities({ enabled: true, maxUploadBytes: 1048576 })).toBe(true);
    expect(validProofOfAddressCapabilities({ enabled: true, maxUploadBytes: 0 })).toBe(false);
    expect(
      validProofOfAddressCapabilities({
        enabled: true,
        maxUploadBytes: 10,
        previewAvailable: 'yes',
      }),
    ).toBe(false);
    expect(
      validProofOfAddressCapabilities({
        enabled: false,
        allowedMimeTypes: ['application/pdf', 'application/pdf'],
      }),
    ).toBe(false);
    expect(validProofOfAddressAddresses([address()], customerId)).toBe(true);
    expect(validProofOfAddressAddresses([address({ deletedAt: 'not-a-date' })], customerId)).toBe(
      false,
    );
    expect(
      validProofOfAddressAddresses([address({ customerId: 'other-customer' })], customerId),
    ).toBe(false);
    const page = { items: [documentRecord()], page: 1, limit: 20, total: 1 } as never;
    expect(isDocumentPage(page, customerId, 1)).toBe(true);
    expect(
      isDocumentPage(
        { items: [documentRecord()], page: 1, limit: 20, total: 0 } as never,
        customerId,
        1,
      ),
    ).toBe(false);
    expect(
      isDocumentPage(
        { items: [documentRecord({ fileSizeBytes: '-1' })], page: 1, limit: 20, total: 1 } as never,
        customerId,
        1,
      ),
    ).toBe(false);
    expect(
      isDocumentPage(
        {
          items: [documentRecord(), documentRecord()],
          page: 1,
          limit: 20,
          total: 2,
        } as never,
        customerId,
        1,
      ),
    ).toBe(false);
    const history = {
      items: [
        {
          id: 'synthetic-event',
          submissionId: 'synthetic-document',
          action: 'UPLOADED',
          previousDocumentStatus: null,
          newDocumentStatus: 'AVAILABLE',
          actorRoleKey: 'OPERATIONS',
          reason: null,
          createdAt: '2026-06-03T10:30:00.000Z',
        },
      ],
      page: 1,
      limit: 20,
      total: 1,
    } as never;
    expect(isHistoryPage(history, 'synthetic-document', 1)).toBe(true);
    expect(isHistoryPage(history, 'other-document', 1)).toBe(false);
  });

  test('C07 activity rejects malformed, duplicate and incoherent transaction pages', () => {
    const item = {
      id: 'synthetic-transaction',
      type: 'WALLET_TRANSFER',
      status: 'COMPLETED',
      amountMinor: '350050',
      currency: 'NGN',
      direction: 'OUTGOING',
      createdAt: '2026-10-01T10:00:00.000Z',
    };
    expect(validCustomerTransactionList({ items: [item] })).toBe(true);
    expect(
      validCustomerTransactionList({
        items: [],
        pagination: { page: 1, limit: 5, total: 0, totalPages: 0, hasNextPage: false },
      }),
    ).toBe(true);
    expect(validCustomerTransactionList({ items: [item, item] })).toBe(false);
    expect(validCustomerTransactionList({ items: [{ ...item, type: undefined }] })).toBe(false);
    expect(validCustomerTransactionList({ items: [{ ...item, amountMinor: '35.5' }] })).toBe(false);
    expect(
      validCustomerTransactionList({
        items: [item],
        pagination: { page: 2, limit: 5, total: 1 },
      }),
    ).toBe(false);
    expect(
      validCustomerTransactionList({
        items: [item],
        pagination: { page: 1, limit: 5, total: 0 },
      }),
    ).toBe(false);
  });

  test('C09 phone verification and restrictions never hide incoherent access state', () => {
    const phone = {
      phones: [{ isPrimary: true, maskedValue: '+234*****4321', verifiedAt: null }],
      activationGate: { verifiedPrimaryPhone: false },
    };
    expect(validCustomerPhoneVerification(phone, customerId)).toBe(true);
    expect(
      validCustomerPhoneVerification({ ...phone, customerId: 'other-customer' }, customerId),
    ).toBe(false);
    expect(
      validCustomerPhoneVerification(
        { ...phone, phones: [...phone.phones, ...phone.phones] },
        customerId,
      ),
    ).toBe(false);
    expect(
      validCustomerPhoneVerification(
        { ...phone, phones: [{ ...phone.phones[0], verifiedAt: 'soon' }] },
        customerId,
      ),
    ).toBe(false);
    expect(
      validCustomerActiveRestrictions([
        { id: 'r-1', type: 'CONFIGURATION_REVIEW', isActive: true },
        { id: 'r-2', type: 'LIMITED', isActive: false },
      ]),
    ).toEqual(['CONFIGURATION_REVIEW']);
    expect(
      validCustomerActiveRestrictions([{ id: 'r-1', type: 'FROZEN', isActive: 'true' }]),
    ).toBeNull();
    expect(
      validCustomerActiveRestrictions([
        { id: 'r-1', type: 'FROZEN', isActive: true },
        { id: 'r-2', type: 'FROZEN', isActive: true },
      ]),
    ).toBeNull();
  });

  test('C10 created-customer and profile receipts must echo a coherent DRAFT', () => {
    const created = {
      id: customerId,
      reference: 'mn-cus-synthetic',
      type: 'INDIVIDUAL',
      status: 'DRAFT',
      kycLevel: 'NONE',
      kycStatus: 'NOT_STARTED',
      version: 1,
      createdAt: '2026-10-24T12:00:00.000Z',
      updatedAt: '2026-10-24T12:00:00.000Z',
      deletedAt: null,
    };
    expect(validCreatedCustomerReceipt(created, 'INDIVIDUAL')).toBe(true);
    expect(validCreatedCustomerReceipt(created, 'BUSINESS')).toBe(false);
    expect(validCreatedCustomerReceipt({ ...created, id: ' padded ' }, 'INDIVIDUAL')).toBe(false);
    expect(
      validCreatedCustomerReceipt(
        { ...created, deletedAt: '2026-10-24T12:00:00.000Z' },
        'INDIVIDUAL',
      ),
    ).toBe(false);
    expect(validCreatedCustomerReceipt({ ...created, version: 0 }, 'INDIVIDUAL')).toBe(false);
    const profile = { id: 'synthetic-profile', customerId, displayName: 'Synthetic Customer' };
    expect(validRegistrationProfileReceipt(profile, customerId)).toBe(true);
    expect(validRegistrationProfileReceipt({ ...profile, displayName: '' }, customerId)).toBe(
      false,
    );
    expect(validRegistrationProfileReceipt(profile, 'other-customer')).toBe(false);
  });

  test('C13 identity receipt must echo type and country with a masked number', () => {
    const receipt = {
      id: 'synthetic-identity',
      customerId,
      type: 'INTERNATIONAL_PASSPORT',
      maskedDocumentNumber: '••••••0001',
      issuingCountry: 'GB',
      issuedAt: '2015-06-12',
      expiresAt: '2035-06-12',
    };
    const expected = {
      type: 'INTERNATIONAL_PASSPORT' as const,
      issuingCountry: 'GB',
      issuedAt: '2015-06-12',
      expiresAt: '2035-06-12',
    };
    expect(validIdentityDocumentReceipt(receipt, customerId, expected)).toBe(true);
    expect(
      validIdentityDocumentReceipt({ ...receipt, maskedDocumentNumber: ' ' }, customerId, expected),
    ).toBe(false);
    expect(
      validIdentityDocumentReceipt({ ...receipt, issuingCountry: 'NG' }, customerId, expected),
    ).toBe(false);
    expect(
      validIdentityDocumentReceipt({ ...receipt, expiresAt: '2040-06-12' }, customerId, expected),
    ).toBe(false);
    expect(validIdentityDocumentReceipt(receipt, 'other-customer', expected)).toBe(false);
  });
});
