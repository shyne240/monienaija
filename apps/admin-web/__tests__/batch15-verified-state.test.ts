import {
  validKycAssessmentReceipt,
  validKycAssessmentRecord,
} from '../src/screens/authenticated/ComplianceScreen';
import {
  effectiveConfiguredChannels,
  getNotificationConfigurationSnapshot,
  sanitizeProviderStatusForDisplay,
  validateProviderConfigProposalDraft,
  validateTriggerConfigurationChange,
  type NotificationEventCatalogueItem,
  type ProposeProviderConfigPayload,
} from '../src/services/notification-domain';
import {
  validProviderStatusChannel,
  validRegistryEventItem,
} from '../src/services/notification-management-api';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const customerId = '11111111-1111-4111-8111-111111111111';

describe('batch15 verified state', () => {
  test('K02 assessment record requires the requested customer and known enums', () => {
    const record = {
      customerId,
      level: 'LEVEL_1',
      status: 'APPROVED',
      assessedBy: 'officer-1',
      reason: 'MANUAL_REVIEW',
    };
    expect(validKycAssessmentRecord(record, customerId)).toBe(true);
    expect(validKycAssessmentRecord({ ...record, customerId: 'other' }, customerId)).toBe(false);
    expect(validKycAssessmentRecord({ ...record, level: 'LEVEL_9' }, customerId)).toBe(false);
    expect(validKycAssessmentRecord({ ...record, status: '' }, customerId)).toBe(false);
    expect(validKycAssessmentRecord({ ...record, assessedBy: { id: 'x' } }, customerId)).toBe(
      false,
    );
    expect(validKycAssessmentRecord(null, customerId)).toBe(false);
  });

  test('K03 assessment receipt must echo the submitted decision', () => {
    const decision = { id: customerId, level: 'NONE', status: 'REJECTED', reason: 'EVIDENCE' };
    const receipt = { id: 'a1', customerId, level: 'NONE', status: 'REJECTED', isCurrent: true };
    expect(validKycAssessmentReceipt(receipt, decision, 'officer-1')).toBe(true);
    expect(validKycAssessmentReceipt({ ...receipt, status: 'APPROVED' }, decision, 'o1')).toBe(
      false,
    );
    expect(
      validKycAssessmentReceipt({ ...receipt, assessedBy: 'someone-else' }, decision, 'o1'),
    ).toBe(false);
    expect(validKycAssessmentReceipt({ ...receipt, isCurrent: false }, decision, 'o1')).toBe(false);
    expect(validKycAssessmentReceipt({ ...receipt, id: ' ' }, decision, 'o1')).toBe(false);
  });

  test('N02 registry rows with malformed carried fields fail closed', () => {
    const row = {
      eventType: 'transfer.completed',
      deliveryClass: 'TRANSACTIONAL',
      editable: true,
      variables: ['reference'],
      channels: {
        SMS: { enabled: true, locked: false, configurationVersion: 1, activeTemplateVersion: 1 },
      },
    };
    expect(validRegistryEventItem(row)).toBe(true);
    expect(validRegistryEventItem({ ...row, deliveryClass: 'PROMOTIONAL' })).toBe(false);
    expect(validRegistryEventItem({ ...row, editable: 'yes' })).toBe(false);
    expect(validRegistryEventItem({ ...row, variables: ['reference', 'reference'] })).toBe(false);
    expect(validRegistryEventItem({ ...row, variables: 'reference' })).toBe(false);
    expect(
      validRegistryEventItem({
        ...row,
        channels: { SMS: { enabled: 'yes', locked: false, configurationVersion: 1 } },
      }),
    ).toBe(false);
    expect(validRegistryEventItem({ eventType: ' ' })).toBe(false);
  });

  test('N17 trigger change requires boolean controls and a verified event', () => {
    const event = {
      eventType: 'transfer.completed',
      deliveryClass: 'TRANSACTIONAL',
      eventEnabled: true,
      eventLocked: false,
      eventConfigurationVersion: 1,
      smsEnabled: true,
      smsLocked: false,
      smsConfigurationVersion: 1,
      emailEnabled: false,
      emailLocked: false,
      emailConfigurationVersion: 1,
      toggleLocked: false,
      lockReason: null,
    } as unknown as NotificationEventCatalogueItem;
    const input = {
      event,
      eventEnabled: true,
      smsEnabled: false,
      emailEnabled: false,
      reason: 'Operational audit reason',
    };
    expect(validateTriggerConfigurationChange(input)).toEqual([]);
    expect(
      validateTriggerConfigurationChange({ ...input, smsEnabled: 'no' as unknown as boolean })
        .length,
    ).toBeGreaterThan(0);
    expect(
      validateTriggerConfigurationChange({ ...input, reason: 42 as unknown as string }),
    ).toContain('Operational audit reason must be at least 10 characters.');
    expect(getNotificationConfigurationSnapshot(event, 'PUSH' as never)).toBeNull();
    expect(
      effectiveConfiguredChannels({
        ...event,
        deliveryClass: 'PROMOTIONAL' as never,
      }),
    ).toBe('Unavailable');
  });

  test('N07 provider status channel and sanitizer do not render unverified secrets', () => {
    expect(
      validProviderStatusChannel({
        provider: 'robase',
        gates: {
          configured: true,
          verified: true,
          enabled: true,
          deliveryTested: false,
          productionReady: false,
        },
        lastTest: { status: 'SENT', testedAt: '2026-12-01T00:00:00.000Z' },
        timeoutMs: 10000,
      }),
    ).toBe(true);
    expect(validProviderStatusChannel({ gates: { configured: 'yes' } })).toBe(false);
    expect(validProviderStatusChannel({ lastTest: { status: 'MAYBE' } })).toBe(false);
    expect(validProviderStatusChannel({ senderId: { id: 'x' } })).toBe(false);
    const cleaned = sanitizeProviderStatusForDisplay({
      accessToken: 'tok-123',
      encryptionKey: 'raw-key',
      credential: 'raw-credential',
      keyFingerprint: 'abcdefgh',
      credentialFingerprint: 'abcdefgh',
      provider: 'robase',
    }) as Record<string, unknown>;
    expect(cleaned.accessToken).toBeUndefined();
    expect(cleaned.encryptionKey).toBeUndefined();
    expect(cleaned.credential).toBeUndefined();
    expect(cleaned.keyFingerprint).toBe('****efgh');
    expect(cleaned.credentialFingerprint).toBe('efgh');
    expect(cleaned.provider).toBe('robase');
  });

  test('N08 provider proposal draft requires verified channel, version and action', () => {
    const draft: ProposeProviderConfigPayload = {
      channel: 'SMS',
      expectedVersion: 1,
      provider: 'console',
      enabled: false,
      credentialAction: 'KEEP_EXISTING',
      reason: 'Governance audit reason',
    };
    expect(validateProviderConfigProposalDraft(draft, false)).toEqual([]);
    expect(
      validateProviderConfigProposalDraft({ ...draft, channel: 'PUSH' as never }, false).length,
    ).toBeGreaterThan(0);
    // Version 0 is the current version of a channel with no stored
    // configuration row yet, so it is verified; negative is not.
    expect(validateProviderConfigProposalDraft({ ...draft, expectedVersion: 0 }, false)).toEqual(
      [],
    );
    expect(validateProviderConfigProposalDraft({ ...draft, expectedVersion: -1 }, false)).toContain(
      'A verified current provider configuration version is required.',
    );
    expect(
      validateProviderConfigProposalDraft({ ...draft, credentialAction: 'ROTATE' as never }, false),
    ).toContain('Credential action could not be verified.');
    expect(
      validateProviderConfigProposalDraft(
        { ...draft, provider: 'robase', baseUrl: 'https://api.robase.dev' },
        'yes' as unknown as boolean,
      ).length,
    ).toBeGreaterThan(0);
    expect(
      validateProviderConfigProposalDraft({ ...draft, fromName: 'Ops\nBcc: x@y.z' }, false),
    ).toContain('Sender name must be a single line of at most 100 characters.');
  });
});
