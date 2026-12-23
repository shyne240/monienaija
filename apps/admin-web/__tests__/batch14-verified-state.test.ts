import {
  validEligibility,
  validJournal,
  validJournalDetail,
  validJournalSearch,
} from '../src/screens/authenticated/LedgerOperationsScreen';
import {
  validKycTierPolicyProposals,
  validKycTierPolicyVersions,
} from '../src/services/kyc-governance-api';
import {
  renderSafeTemplatePreview,
  validateTemplateDraft,
  type NotificationEventCatalogueItem,
} from '../src/services/notification-domain';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const lines = [
  { id: 'l1', accountId: 'a1', direction: 'DEBIT', amountMinor: '50000' },
  { id: 'l2', accountId: 'a2', direction: 'CREDIT', amountMinor: '50000' },
];
const journal = {
  id: 'j1',
  status: 'POSTED',
  currency: 'NGN',
  accountingUnit: 'LAGOS_BRANCH',
  lines,
};
const detailLines = lines.map((line, index) => ({
  ...line,
  lineNumber: index + 1,
  accountCode: `100${index}`,
  accountName: 'Account',
  accountType: 'ASSET',
  institutionalScope: 'PLATFORM',
  institutionId: null,
  currency: 'NGN',
  accountingUnit: 'LAGOS_BRANCH',
}));
const detail = {
  id: 'j1',
  reference: null,
  description: 'Funding',
  status: 'POSTED',
  currency: 'NGN',
  accountingUnit: 'LAGOS_BRANCH',
  totalMinor: '50000',
  lineCount: 2,
  institution: null,
  source: null,
  reversal: { kind: 'NORMAL', reversalOfJournalId: null, reversedByJournalId: null },
  createdAt: '2026-12-01T00:00:00.000Z',
  postedAt: '2026-12-01T00:01:00.000Z',
  idempotencyKey: 'idem-1',
  correlationId: null,
  metadata: {},
  lines: detailLines,
};
const eligibility = {
  journalId: 'j1',
  eligible: true,
  nextAction: 'REQUEST_REVERSAL',
  nextActionLabel: 'Request governed reversal',
  reasonCode: 'ELIGIBLE_TO_REQUEST',
  reason: 'Synthetic eligibility',
  permissions: { canView: true, canRequest: true, canExecute: false },
  approval: null,
  blockers: [],
  governance: {
    actionType: 'LEDGER_JOURNAL_REVERSAL',
    resourceType: 'LEDGER_JOURNAL',
    makerRole: 'FINANCE_PREPARER',
    checkerRole: 'FINANCE_CONTROLLER',
    note: 'Governed reversal.',
  },
};

test('F08/F11 journal and detail require balanced lines and coherent reversal state', () => {
  expect(validJournal(journal, 'j1')).toBe(true);
  expect(
    validJournal({ ...journal, lines: [lines[0], { ...lines[1], amountMinor: '49999' }] }, 'j1'),
  ).toBe(false);
  expect(validJournal({ ...journal, lines: [lines[0], lines[0]] }, 'j1')).toBe(false);
  expect(validJournal({ ...journal, currency: 'naira' }, 'j1')).toBe(false);
  expect(validJournalDetail(detail)).toBe(true);
  expect(
    validJournalDetail({
      ...detail,
      reversal: { kind: 'IS_REVERSAL', reversalOfJournalId: null, reversedByJournalId: null },
    }),
  ).toBe(false);
  expect(
    validJournalDetail({
      ...detail,
      reversal: { kind: 'REVERSED', reversalOfJournalId: null, reversedByJournalId: 'j1' },
    }),
  ).toBe(false);
  expect(validJournalDetail({ ...detail, lineCount: 3 })).toBe(false);
  expect(
    validJournalDetail({
      ...detail,
      lines: [detailLines[0], { ...detailLines[1], direction: 'SIDEWAYS' }],
    }),
  ).toBe(false);
});

test('F09 eligibility write step must carry its matching permission', () => {
  expect(validEligibility(eligibility)).toBe(true);
  expect(
    validEligibility({
      ...eligibility,
      permissions: { canView: true, canRequest: false, canExecute: false },
    }),
  ).toBe(false);
  expect(validEligibility({ ...eligibility, nextAction: 'EXECUTE_REVERSAL' })).toBe(false);
  expect(validEligibility({ ...eligibility, eligible: 'yes' })).toBe(false);
  expect(
    validEligibility({ ...eligibility, blockers: [{ code: 'X', message: '', action: 'Y' }] }),
  ).toBe(false);
});

test('F08 journal search paging and scope must agree with the rows', () => {
  const search = {
    items: [
      {
        id: 'j1',
        reference: null,
        description: null,
        status: 'POSTED',
        currency: 'NGN',
        accountingUnit: 'LAGOS_BRANCH',
        totalMinor: '50000',
        lineCount: 2,
        institution: null,
        source: null,
        reversal: { kind: 'NORMAL', reversalOfJournalId: null, reversedByJournalId: null },
        createdAt: '2026-12-01T00:00:00.000Z',
        postedAt: '2026-12-01T00:01:00.000Z',
      },
    ],
    total: 1,
    hasMore: false,
    limit: 50,
    offset: 0,
    range: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' },
    scope: { mode: 'PLATFORM', institutionIds: [], platformFunctionGranted: true },
    supportedReferenceForms: ['JOURNAL_ID'],
  };
  expect(validJournalSearch(search)).toBe(true);
  expect(validJournalSearch({ ...search, hasMore: true })).toBe(false);
  expect(validJournalSearch({ ...search, total: 0 })).toBe(false);
  expect(
    validJournalSearch({
      ...search,
      scope: { mode: 'NONE', institutionIds: ['i1'], platformFunctionGranted: false },
    }),
  ).toBe(false);
});

const definition = {
  regulatoryRequirementsConfirmed: true as const,
  effectiveFrom: '2026-11-15T00:00:00.000Z',
  effectiveUntil: null,
  regulatory: {
    LEVEL_1: { all: ['BVN'], any: [] },
    LEVEL_2: { all: [], any: [['ADDRESS', 'UTILITY_BILL']] },
    LEVEL_3: { all: [], any: [] },
  },
  operator: {
    LEVEL_1: { all: [], any: [] },
    LEVEL_2: { all: [], any: [] },
    LEVEL_3: { all: [], any: [] },
  },
};

test('K09 tier-policy reads require ordered versions and documented evidence', () => {
  const version = {
    version: 2,
    definition,
    maker_id: 'maker',
    checker_id: 'checker',
    approved_at: '2026-11-14T00:00:00.000Z',
  };
  expect(validKycTierPolicyVersions([version, { ...version, version: 1 }])).toBe(true);
  expect(validKycTierPolicyVersions([{ ...version, version: 1 }, version])).toBe(false);
  expect(validKycTierPolicyVersions([version, version])).toBe(false);
  expect(
    validKycTierPolicyVersions([
      {
        ...version,
        definition: {
          ...definition,
          regulatory: { ...definition.regulatory, LEVEL_1: { all: ['SECRET'], any: [] } },
        },
      },
    ]),
  ).toBe(false);
  expect(
    validKycTierPolicyProposals([
      {
        id: 'p1',
        definition,
        state: 'REQUESTED',
        maker_id: 'maker',
        expected_version: 2,
        expires_at: '2026-12-01T00:00:00.000Z',
      },
    ]),
  ).toBe(true);
  expect(validKycTierPolicyProposals([{ id: 'p1' }])).toBe(false);
});

const event = {
  eventType: 'transfer.completed',
  category: 'TRANSFER',
  description: 'Transfer completed',
  deliveryClass: 'TRANSACTIONAL',
  recipientTarget: 'CUSTOMER',
  runtimeTriggerState: 'LIVE_OUTBOX',
  toggleLocked: false,
  lockReason: null,
  templateEditable: true,
  approvedVariables: [
    {
      name: 'amount',
      description: 'Amount',
      sampleValue: 'NGN 1,000.00',
      sourceSummary: 'amountMinor',
    },
  ],
  activeSmsVersion: 1,
  activeEmailVersion: 1,
} as unknown as NotificationEventCatalogueItem;

test('N04 template draft rejects unverified channel, lock flag and delimiters', () => {
  const draft = {
    event,
    channel: 'EMAIL' as const,
    subject: 'Done',
    body: 'You sent {{amount}}.',
    changeSummary: 'Clarify the amount wording',
  };
  expect(validateTemplateDraft(draft)).toEqual([]);
  expect(validateTemplateDraft({ ...draft, channel: 'PUSH' as never }).length).toBeGreaterThan(0);
  expect(
    validateTemplateDraft({
      ...draft,
      event: { ...event, templateEditable: 'false' as never },
    }).length,
  ).toBeGreaterThan(0);
  expect(validateTemplateDraft({ ...draft, body: 'You sent }}amount{{.' })).toContain(
    'Template contains unbalanced "{{" or "}}" variable delimiters.',
  );
  expect(
    validateTemplateDraft({
      ...draft,
      event: {
        ...event,
        approvedVariables: [...event.approvedVariables, ...event.approvedVariables],
      },
    }).length,
  ).toBeGreaterThan(0);
});

test('N13 safe preview omits forbidden/duplicate variables and redacts key samples', () => {
  const preview = renderSafeTemplatePreview(
    {
      ...event,
      approvedVariables: [
        ...event.approvedVariables,
        {
          name: 'amount',
          description: 'Duplicate',
          sampleValue: 'NGN 9,999.00',
          sourceSummary: 'duplicate',
        },
        { name: 'otp', description: 'OTP', sampleValue: '123456', sourceSummary: 'secret' },
      ],
    },
    'SMS',
    null,
    'Sent {{amount}} {{otp}} {{amount}}',
    { amount: 'xkeysib-abcdefghijklmnop' },
  );
  expect(preview.renderedBody).toBe('Sent [REDACTED_CREDENTIAL]  [REDACTED_CREDENTIAL]');
  expect(preview.renderedBody).not.toContain('123456');
  expect(preview.warnings.join(' ')).toMatch(/more than once/);
  expect(preview.warnings.join(' ')).toMatch(/not permitted/);
});
