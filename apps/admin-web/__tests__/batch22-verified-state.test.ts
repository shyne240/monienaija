import {
  basedOnLine,
  changeResultRows,
  currentActiveTemplate,
  reopenTarget,
} from '../src/screens/authenticated/notification-change-review';
import { ApiClient } from '../src/services/api-client';
import {
  NotificationManagementApi,
  validProviderConfigProposal,
  validTemplateVersionPage,
  validTemplateVersionRow,
} from '../src/services/notification-management-api';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const record = (over: Record<string, unknown>) =>
  ({
    id: 'r1',
    approvalId: 'a1',
    changeType: 'TEMPLATE_ACTIVATE',
    eventType: 'customer.funding.approved',
    channel: 'SMS',
    summary: 's',
    status: 'APPLIED',
    requestedBy: 'p1',
    requestedAt: '2026-12-13T00:00:00Z',
    ...over,
  }) as never;

const activeTemplate = (over: Record<string, unknown>) =>
  ({
    id: 'tpl-1',
    eventType: 'customer.funding.approved',
    channel: 'SMS',
    locale: 'en-NG',
    version: 4,
    subject: null,
    body: 'Synthetic body',
    variables: ['reference'],
    isActive: true,
    approvalStatus: 'ACTIVE',
    createdBy: 'maker-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    ...over,
  }) as never;

const templateRow = (over: Record<string, unknown>) => ({
  id: 'tpl-1',
  eventType: 'customer.funding.approved',
  channel: 'EMAIL',
  locale: 'en-NG',
  version: 2,
  active: true,
  subject: 'Synthetic subject',
  body: 'Synthetic body',
  createdBy: 'maker-1',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

const proposal = (over: Record<string, unknown>) => ({
  id: 'proposal-1',
  channel: 'SMS',
  expectedVersion: 1,
  proposedProvider: 'console',
  proposedEnabled: false,
  proposedBaseUrl: null,
  proposedRequestTimeoutMs: 10000,
  proposedSenderId: null,
  proposedFromEmail: null,
  proposedFromName: null,
  proposedReplyToEmail: null,
  credentialAction: 'KEEP_EXISTING',
  proposedKeyFingerprint: null,
  proposedEncryptionKeyVersion: null,
  proposedDomainAuthentication: {
    spfConfigured: false,
    dkimConfigured: false,
    dmarcConfigured: false,
  },
  reason: 'Synthetic governance reason',
  status: 'REQUESTED',
  proposerPrincipalId: 'maker-1',
  approvalId: 'approval-1',
  actionFingerprint: 'fingerprint-1',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  activatedBy: null,
  activatedAt: null,
  resultingVersion: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('batch22 verified state', () => {
  test('N16 reopened active SMS version requires verified active content', () => {
    const rec = record({});
    expect(reopenTarget(rec)?.tab).toBe('smsTemplates');
    expect(currentActiveTemplate(rec, [activeTemplate({})], true)?.version).toBe(4);
    expect(
      changeResultRows(rec, [activeTemplate({})], true).find(
        (row) => row.label === 'Active version now',
      )?.value,
    ).toBe('Version 4');
    for (const bad of [
      activeTemplate({ body: '   ' }),
      activeTemplate({ approvalStatus: 'SUPERSEDED' }),
      activeTemplate({ id: ' tpl-1' }),
      activeTemplate({ variables: ['reference', 'reference'] }),
      activeTemplate({ updatedAt: '2026-11-01T00:00:00.000Z' }),
    ]) {
      expect(currentActiveTemplate(rec, [bad], true)).toBeNull();
    }
    expect(
      changeResultRows(rec, [activeTemplate({ body: '' })], true).find(
        (row) => row.label === 'Active version now',
      )?.value,
    ).toBe('Not loaded');
  });

  test('N24 reopened active Email version and history page are verified', () => {
    const rec = record({ channel: 'EMAIL' });
    const email = activeTemplate({ channel: 'EMAIL', subject: 'Synthetic subject' });
    expect(reopenTarget(rec)?.tab).toBe('emailTemplates');
    expect(basedOnLine(rec, [email], true)).toContain('version 4');
    expect(basedOnLine(rec, [activeTemplate({ channel: 'EMAIL', subject: ' ' })], true)).toContain(
      "The wording in use now is not loaded.",
    );
    const eventType = 'customer.funding.approved';
    expect(validTemplateVersionRow(templateRow({}), eventType, 'EMAIL')).toBe(true);
    expect(validTemplateVersionRow(templateRow({ subject: ' ' }), eventType, 'EMAIL')).toBe(false);
    expect(validTemplateVersionRow(templateRow({ channel: 'SMS' }), eventType, 'EMAIL')).toBe(
      false,
    );
    expect(
      validTemplateVersionPage(
        [templateRow({}), templateRow({ id: 'tpl-2', version: 1, active: false })],
        eventType,
        'EMAIL',
      ),
    ).toBe(true);
    expect(
      validTemplateVersionPage(
        [templateRow({}), templateRow({ id: 'tpl-2', version: 2, active: false })],
        eventType,
        'EMAIL',
      ),
    ).toBe(false);
    expect(
      validTemplateVersionPage(
        [templateRow({}), templateRow({ id: 'tpl-2', version: 3, active: true })],
        eventType,
        'EMAIL',
      ),
    ).toBe(false);
  });

  test('N20 provider proposal state must be internally verified', () => {
    expect(validProviderConfigProposal(proposal({}))).toBe(true);
    expect(
      validProviderConfigProposal(
        proposal({
          status: 'ACTIVATED',
          decidedBy: 'checker-1',
          decidedAt: '2026-12-02T00:00:00.000Z',
          activatedBy: 'executor-1',
          activatedAt: '2026-12-03T00:00:00.000Z',
          resultingVersion: 2,
        }),
      ),
    ).toBe(true);
    expect(validProviderConfigProposal(proposal({ credentialAction: 'ROTATE' }))).toBe(false);
    expect(validProviderConfigProposal(proposal({ reason: ' ' }))).toBe(false);
    expect(validProviderConfigProposal(proposal({ resultingVersion: 2 }))).toBe(false);
    expect(
      validProviderConfigProposal(proposal({ status: 'ACTIVATED', resultingVersion: null })),
    ).toBe(false);
    expect(validProviderConfigProposal(proposal({ decidedAt: '2026-12-02T00:00:00.000Z' }))).toBe(
      false,
    );
    expect(
      validProviderConfigProposal(
        proposal({ status: 'APPROVED', activatedAt: '2026-12-03T00:00:00.000Z' }),
      ),
    ).toBe(false);
  });

  test('N20 provider list and decision receipts echo the requested proposal', async () => {
    const get = ApiClient.get as jest.Mock;
    const post = ApiClient.post as jest.Mock;
    get.mockResolvedValue([proposal({}), proposal({})]);
    await expect(
      NotificationManagementApi.listProviderConfigProposals({ channel: 'SMS' }),
    ).rejects.toThrow("The requests could not be read.");
    get.mockResolvedValue([proposal({ channel: 'EMAIL' })]);
    await expect(
      NotificationManagementApi.listProviderConfigProposals({ channel: 'SMS' }),
    ).rejects.toThrow("The requests could not be read.");
    post.mockResolvedValue(
      proposal({ id: 'proposal-2', status: 'APPROVED', decidedBy: 'checker-1' }),
    );
    await expect(
      NotificationManagementApi.approveProviderConfigProposal('proposal-1'),
    ).rejects.toThrow("We could not confirm it. Press Refresh before you try again.");
    post.mockResolvedValue({
      proposal: proposal({
        status: 'ACTIVATED',
        decidedBy: 'checker-1',
        activatedBy: 'executor-1',
        resultingVersion: 2,
      }),
      configuration: { channel: 'SMS', version: 3 },
    });
    await expect(
      NotificationManagementApi.activateProviderConfigProposal('proposal-1'),
    ).rejects.toThrow("We could not confirm it. Press Refresh before you try again.");
    post.mockResolvedValue({
      proposal: proposal({
        status: 'ACTIVATED',
        decidedBy: 'checker-1',
        activatedBy: 'executor-1',
        resultingVersion: 2,
      }),
      configuration: { channel: 'SMS', version: 2 },
    });
    await expect(
      NotificationManagementApi.activateProviderConfigProposal('proposal-1'),
    ).resolves.toMatchObject({ proposal: { id: 'proposal-1', resultingVersion: 2 } });
  });

  test('N16/N24 change queue rows contradicting the filter are refused', async () => {
    const get = ApiClient.get as jest.Mock;
    get.mockResolvedValue({
      items: [
        {
          approvalId: 'approval-1',
          type: 'TEMPLATE_ROLLBACK',
          eventType: 'customer.funding.approved',
          channel: 'SMS',
          createdBy: 'maker-1',
          createdAt: '2026-12-01T00:00:00.000Z',
          status: 'REQUESTED',
          approvedBy: null,
          expiresAt: null,
        },
      ],
    });
    await expect(NotificationManagementApi.listChangeRequests('APPLIED')).rejects.toThrow(
      "The requests could not be read.",
    );
  });
});
