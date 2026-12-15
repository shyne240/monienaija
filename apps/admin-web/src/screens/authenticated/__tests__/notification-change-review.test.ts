import {
  changeStages,
  gateComparisonRows,
  templateComparisonRows,
} from '../notification-change-review';
import type {
  NotificationChangeRequestRecord,
  NotificationEventCatalogueItem,
  NotificationTemplateVersion,
} from '../../../services/notification-domain';

const base = (over: Partial<NotificationChangeRequestRecord>): NotificationChangeRequestRecord =>
  ({
    id: 'r1',
    approvalId: 'a1',
    changeType: 'EVENT_TRIGGER_CONFIG',
    eventType: 'customer.funding.approved',
    channel: 'SMS',
    summary: 's',
    status: 'PENDING_APPROVAL',
    requestedBy: 'p1',
    requestedAt: '2026-12-13T00:00:00Z',
    ...over,
  }) as NotificationChangeRequestRecord;

const event = (over: Record<string, unknown>) =>
  ({
    eventType: 'customer.funding.approved',
    eventEnabled: true,
    eventLocked: false,
    eventConfigurationVersion: 2,
    smsEnabled: false,
    smsLocked: false,
    smsConfigurationVersion: 3,
    emailEnabled: false,
    emailLocked: false,
    emailConfigurationVersion: 1,
    ...over,
  }) as unknown as NotificationEventCatalogueItem;

describe('gate comparison (CURRENT | PROPOSED)', () => {
  it('compares the saved SMS gate with the proposed value when the catalogue is live', () => {
    const rows = gateComparisonRows(
      base({ proposedSmsEnabled: true }),
      [event({})],
      true,
    );
    expect(rows).toEqual([
      { label: 'SMS gate', current: 'Disabled', proposed: 'Enabled', changed: true },
    ]);
  });

  it('reports Not loaded and changed=null when the catalogue is not live', () => {
    const rows = gateComparisonRows(base({ proposedSmsEnabled: true }), [event({})], false);
    expect(rows[0]).toEqual({
      label: 'SMS gate',
      current: 'Not loaded',
      proposed: 'Enabled',
      changed: null,
    });
  });

  it('reports the proposal as not in this record when no proposed gate is recorded', () => {
    const rows = gateComparisonRows(base({}), [event({})], true);
    expect(rows[0].proposed).toBe('Not in this proposal');
    expect(rows[0].changed).toBeNull();
  });

  it('returns no gate rows for a template change', () => {
    expect(gateComparisonRows(base({ changeType: 'TEMPLATE_CREATE' }), [event({})], true)).toEqual([]);
  });
});

describe('template comparison (CURRENT | PROPOSED)', () => {
  const active: NotificationTemplateVersion = {
    id: 't1',
    eventType: 'customer.funding.approved',
    channel: 'SMS',
    locale: 'en-NG',
    version: 2,
    subject: null,
    body: 'Old body',
    variables: [],
    isActive: true,
    approvalStatus: 'APPROVED',
    createdBy: null,
  } as unknown as NotificationTemplateVersion;

  it('compares the active body with the proposed body', () => {
    const rows = templateComparisonRows(
      base({ changeType: 'TEMPLATE_CREATE', proposedBody: 'New body' }),
      [active],
      true,
    );
    expect(rows).toEqual([
      { label: 'Body', current: 'Old body', proposed: 'New body', changed: true },
    ]);
  });

  it('shows Not loaded when the channel templates were not loaded', () => {
    const rows = templateComparisonRows(
      base({ changeType: 'TEMPLATE_CREATE', proposedBody: 'New body' }),
      [active],
      false,
    );
    expect(rows[0]).toEqual({ label: 'Body', current: 'Not loaded', proposed: 'New body', changed: null });
  });
});

describe('stage separation', () => {
  const stageOf = (status: NotificationChangeRequestRecord['status']) =>
    changeStages(base({ status }));

  it('keeps approval, application and delivery distinct for an applied change', () => {
    const [approval, application, delivery] = stageOf('APPLIED');
    expect(approval.state).toBe('Approved');
    expect(application.state).toBe('Applied to saved configuration');
    expect(delivery.state).toBe('No message sent by this change');
    expect(delivery.detail).toContain('Message sent: No');
  });

  it('does not report application for an approved but not executed change', () => {
    const [, application] = stageOf('APPROVED');
    expect(application.state).toBe('Not applied');
    expect(application.detail).toContain('Execute is a separate step');
  });

  it('reports a rejected change as applied to nothing', () => {
    const [approval, application] = stageOf('REJECTED');
    expect(approval.state).toBe('Rejected');
    expect(application.state).toBe('Not applied');
  });

  it('never implies delivery from approval', () => {
    for (const status of ['PENDING_APPROVAL', 'APPROVED', 'APPLIED', 'REJECTED'] as const) {
      const delivery = stageOf(status)[2];
      expect(delivery.state).toBe('No message sent by this change');
    }
  });
});
