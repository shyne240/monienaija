import {
  activeRestrictionTypes,
  lifecycleTransitionAllowed,
  normalizeRegistrationReview,
  recordedChangeActor,
  validDirectoryCustomer,
  validEligibility,
  validOperatingStatus,
  validPhoneVerification,
  validReadiness,
  validTransactionList,
} from '../src/screens/authenticated/Customer360Workspace';
import {
  requirementCopy,
  savedDraftRowState,
  validDraftRegistrationReview,
} from '../src/screens/authenticated/CustomerRegistrationWizard';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const customer = {
  id: 'cust-batch18',
  reference: 'mn-••••4321',
  type: 'INDIVIDUAL',
  status: 'ACTIVE',
  kycLevel: 'LEVEL_1',
  kycStatus: 'APPROVED',
  displayName: 'Synthetic Batch18',
  legalName: null,
  createdAt: '2026-09-12T12:00:00.000Z',
};

const draftReview = {
  customerId: 'cust-batch18',
  customerStatus: 'DRAFT',
  requirements: [
    { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
    { code: 'kyc_assessment', label: 'KYC assessment approved', state: 'BLOCKED' },
  ],
  outstanding: ['kyc_assessment'],
  activatable: false,
  evaluatedAt: '2026-12-14T09:00:00.000Z',
};

const review = {
  customerId: 'cust-batch18',
  reference: 'mn-••••4321',
  customerType: 'INDIVIDUAL',
  customerStatus: 'SUSPENDED',
  isSynthetic: false,
  defaults: {
    customerClass: { configured: false },
    kyc: { level: 'LEVEL_1', status: 'APPROVED', assessment: null },
  },
  onboardingWorkflow: { status: 'COMPLETED', eligibility: 'ELIGIBLE', completed: true },
  financialEligibility: 'ELIGIBLE',
  restrictions: { active: [] },
  identityConflicts: 0,
  trustedEvidence: { state: 'VERIFIED', verifiedKinds: ['BVN'] },
  wallet: null,
  requirements: [{ code: 'account_active', label: 'Account activated', state: 'OUTSTANDING' }],
  outstanding: ['account_active'],
  activatable: false,
  activationRoute: 'PATCH /api/v1/customers/:id',
  evaluatedAt: '2026-11-23T06:00:00.000Z',
};

describe('batch18 verified state (C14 C17 C18 C19 C20 C21)', () => {
  test('C14 draft review is verified and saved rows need a receipt plus unchanged fields', () => {
    expect(validDraftRegistrationReview(draftReview, 'cust-batch18')).toBeTruthy();
    expect(
      validDraftRegistrationReview({ ...draftReview, customerStatus: 'ACTIVE' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDraftRegistrationReview({ ...draftReview, evaluatedAt: 'not-a-date' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDraftRegistrationReview(
        {
          ...draftReview,
          requirements: [...draftReview.requirements, draftReview.requirements[0]],
        },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(requirementCopy(draftReview as never, 'phone_verified')).toBe('Verified');
    expect(requirementCopy(draftReview as never, 'kyc_assessment')).toBe('Blocked');
    expect(
      requirementCopy(
        {
          ...draftReview,
          requirements: [{ code: 'phone_verified', label: 'Phone', state: 'BLOCKED' }],
        } as never,
        'phone_verified',
      ),
    ).toBe('Blocked');
    expect(savedDraftRowState(false, 'typed', 'typed')).toBe('unsaved');
    expect(savedDraftRowState(true, 'edited', 'saved')).toBe('edited');
    expect(savedDraftRowState(true, 'same', 'same')).toBe('saved');
  });

  test('C17 suspension review only allows granted transitions from the current status', () => {
    expect(lifecycleTransitionAllowed('ACTIVE', 'SUSPENDED', ['customer.suspend'], false)).toBe(
      true,
    );
    expect(lifecycleTransitionAllowed('SUSPENDED', 'SUSPENDED', ['customer.suspend'], false)).toBe(
      false,
    );
    expect(lifecycleTransitionAllowed('DRAFT', 'SUSPENDED', ['customer.suspend'], false)).toBe(
      false,
    );
    expect(lifecycleTransitionAllowed('ACTIVE', 'SUSPENDED', [], false)).toBe(false);
    expect(lifecycleTransitionAllowed('ACTIVE', 'SUSPENDED', ['customer.suspend'], true)).toBe(
      false,
    );
    expect(lifecycleTransitionAllowed('ACTIVE', 'CLOSED', ['customer.close'], false)).toBe(true);
    expect(lifecycleTransitionAllowed('CLOSED', 'ACTIVE', ['customer.activate'], false)).toBe(
      false,
    );
  });

  test('C18 recorded change receipt must be the whole verified record for this customer', () => {
    expect(validDirectoryCustomer({ ...customer, status: 'SUSPENDED' }, 'cust-batch18')).toEqual(
      expect.objectContaining({ status: 'SUSPENDED' }),
    );
    expect(
      validDirectoryCustomer({ id: 'cust-batch18', status: 'SUSPENDED' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDirectoryCustomer({ ...customer, id: 'other', status: 'SUSPENDED' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDirectoryCustomer({ ...customer, reference: '  ', status: 'SUSPENDED' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDirectoryCustomer({ ...customer, displayName: 42, status: 'SUSPENDED' }, 'cust-batch18'),
    ).toBeNull();
    expect(recordedChangeActor(['CUSTOMER_SERVICE'])).toBe(
      'customer service (authenticated operator)',
    );
    expect(recordedChangeActor([42])).toBe('Authenticated operator');
    expect(recordedChangeActor(undefined)).toBe('Authenticated operator');
  });

  test('C19 suspension saved record reopens only as a verified SUSPENDED record', () => {
    const suspended = validDirectoryCustomer({ ...customer, status: 'SUSPENDED' }, 'cust-batch18');
    expect(suspended?.status).toBe('SUSPENDED');
    expect(validDirectoryCustomer({ ...customer, status: 'suspended' }, 'cust-batch18')).toBeNull();
    expect(
      validDirectoryCustomer({ ...customer, createdAt: 'yesterday' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      validDirectoryCustomer(
        { ...customer, primaryContact: { type: 'PHONE', maskedValue: '', isVerified: true } },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(lifecycleTransitionAllowed('SUSPENDED', 'ACTIVE', ['customer.activate'], false)).toBe(
      true,
    );
  });

  test('C20 reopened overview reads are verified before they render', () => {
    expect(
      validPhoneVerification(
        {
          customerId: 'cust-batch18',
          customerStatus: 'ACTIVE',
          phones: [
            { isPrimary: true, maskedValue: '+234*****4321', verifiedAt: '2026-09-10T12:00:00Z' },
          ],
          activationGate: { verifiedPrimaryPhone: true },
        },
        'cust-batch18',
      ),
    ).toBeTruthy();
    expect(
      validPhoneVerification(
        {
          customerId: 'cust-batch18',
          phones: [{ isPrimary: true, maskedValue: '+234*****4321', verifiedAt: null }],
          activationGate: { verifiedPrimaryPhone: true },
        },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(
      validReadiness({ status: 'READY', onboardingStatus: 'COMPLETED', missing: [] }),
    ).toBeTruthy();
    expect(validReadiness({ status: 'READY', missing: ['customer_active'] })).toBeNull();
    expect(validReadiness({ status: 'NOT_READY', missing: ['a', 'a'] })).toBeNull();
    expect(
      validEligibility({ status: null, statusChangedAt: null, decisionRecorded: false }),
    ).toBeTruthy();
    expect(validEligibility({ status: 'ELIGIBLE', decisionRecorded: false })).toBeNull();
    expect(validEligibility({ status: ' ', decisionRecorded: true })).toBeNull();
    expect(
      validTransactionList({
        items: [
          {
            id: 'txn-1',
            type: 'WALLET_TRANSFER',
            status: 'COMPLETED',
            amountMinor: '350050',
            currency: 'NGN',
            direction: 'OUTGOING',
            createdAt: '2026-01-01',
          },
        ],
        pagination: { page: 1, limit: 5, total: 1 },
      }),
    ).toBeTruthy();
    expect(validTransactionList({ items: [{ id: 'txn-1', type: 42 }] })).toBeNull();
    expect(
      validTransactionList({ items: [], pagination: { page: 2, limit: 5, total: 0 } }),
    ).toBeNull();
  });

  test('C21 reopened suspended overview rejects cross-customer and malformed reads', () => {
    expect(
      validOperatingStatus(
        {
          customerId: 'cust-batch18',
          status: 'SUSPENDED',
          canOperate: false,
          eligibilityStatus: 'ELIGIBLE',
          decisionRecorded: true,
        },
        'cust-batch18',
      ),
    ).toBeTruthy();
    expect(
      validOperatingStatus(
        { customerId: 'other', status: 'SUSPENDED', canOperate: false, eligibilityStatus: null },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(
      validOperatingStatus(
        {
          customerId: 'cust-batch18',
          status: 'NO_DECISION_RECORDED',
          canOperate: false,
          eligibilityStatus: null,
          decisionRecorded: true,
        },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(
      activeRestrictionTypes([
        { id: 'r1', type: 'FROZEN', isActive: true },
        { id: 'r2', type: 'FROZEN', isActive: true },
        { id: 'r3', type: 'BLACKLISTED', isActive: false },
      ]),
    ).toEqual(['FROZEN']);
    expect(activeRestrictionTypes([null])).toBeNull();
    expect(activeRestrictionTypes({ active: [] })).toBeNull();
    expect(normalizeRegistrationReview(review, 'cust-batch18')).toBeTruthy();
    expect(
      normalizeRegistrationReview({ ...review, customerId: 'other' }, 'cust-batch18'),
    ).toBeNull();
    expect(
      normalizeRegistrationReview(
        { ...review, requirements: [{ code: 'wallet', label: 'Wallet', state: 'MAYBE' }] },
        'cust-batch18',
      ),
    ).toBeNull();
    expect(
      normalizeRegistrationReview(
        { ...review, restrictions: { active: ['FROZEN', 'FROZEN'] } },
        'cust-batch18',
      ),
    ).toBeNull();
  });
});
