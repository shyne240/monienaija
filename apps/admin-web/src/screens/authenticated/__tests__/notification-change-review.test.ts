import {
  basedOnLine,
  changeResultRows,
  changeStages,
  gateComparisonRows,
  templateComparisonRows,
  activationAside,
  reopenTarget,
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
    const rows = gateComparisonRows(base({ proposedSmsEnabled: true }), [event({})], true);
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
    expect(rows[0].proposed).toBe("Not part of this request");
    expect(rows[0].changed).toBeNull();
  });

  it('returns no gate rows for a template change', () => {
    expect(gateComparisonRows(base({ changeType: 'TEMPLATE_CREATE' }), [event({})], true)).toEqual(
      [],
    );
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
    expect(rows[0]).toEqual({
      label: 'Body',
      current: 'Not loaded',
      proposed: 'New body',
      changed: null,
    });
  });
});

describe('stage separation', () => {
  const stageOf = (status: NotificationChangeRequestRecord['status']) =>
    changeStages(base({ status }));

  it('keeps approval, application and delivery distinct for an applied change', () => {
    const [approval, application, delivery] = stageOf('APPLIED');
    expect(approval.state).toBe('Approved');
    expect(application.state).toBe("In use");
    expect(delivery.state).toBe('No message sent by this change');
    expect(delivery.detail).toContain('Message sent: No');
  });

  it('does not report application for an approved but not executed change', () => {
    const [, application] = stageOf('APPROVED');
    expect(application.state).toBe('Not applied');
    expect(application.detail).toContain("Approving alone changes nothing. It still has to be put into use.");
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

describe('change result card', () => {
  it('reports applied only for a server APPLIED status and never reports a message sent', () => {
    const rows = changeResultRows(base({ status: 'APPLIED' }), [], false);
    expect(rows.find((r) => r.label === 'Applied to saved configuration')?.value).toMatch(/^Yes/);
    expect(rows.find((r) => r.label === 'Message sent')?.value).toBe('No');
  });

  it('does not report applied for an approved but not executed change', () => {
    const rows = changeResultRows(base({ status: 'APPROVED' }), [], false);
    expect(rows.find((r) => r.label === 'Applied to saved configuration')?.value).toBe('No');
  });

  it('shows the loaded active template version and Not loaded when the channel was not loaded', () => {
    const rec = base({ changeType: 'TEMPLATE_ACTIVATE', channel: 'SMS', status: 'APPLIED' });
    const tpl = {
      eventType: 'customer.funding.approved',
      channel: 'SMS',
      version: 4,
      isActive: true,
      subject: null,
      body: 'b',
    } as unknown as NotificationTemplateVersion;
    expect(
      changeResultRows(rec, [tpl], true).find((r) => r.label === 'Active version now')?.value,
    ).toBe('Version 4');
    expect(
      changeResultRows(rec, [tpl], false).find((r) => r.label === 'Active version now')?.value,
    ).toBe('Not loaded');
  });

  it('offers navigation reopen for an applied record, and no revalidate action', () => {
    const text = changeResultRows(base({ status: 'APPLIED' }), [], false)
      .map((r) => r.value)
      .join(' ');
    expect(text).not.toMatch(/revalidat/i);
    expect(text).toMatch(/Open the saved .* from its tab/i);
    expect(text).toMatch(/changes nothing and re-runs nothing/i);
  });

  it('keeps the no-reopen wording for a non-applied record', () => {
    const text = changeResultRows(base({ status: 'APPROVED' }), [], false)
      .map((r) => r.value)
      .join(' ');
    expect(text).toMatch(/no reopen action exists/i);
  });
});

describe('active version line', () => {
  it('names the loaded active version for a template proposal', () => {
    const rec = base({
      changeType: 'TEMPLATE_CREATE',
      channel: 'EMAIL',
      status: 'PENDING_APPROVAL',
    });
    const tpl = {
      eventType: 'customer.funding.approved',
      channel: 'EMAIL',
      version: 1,
      isActive: true,
      subject: 's',
      body: 'b',
    } as unknown as NotificationTemplateVersion;
    expect(basedOnLine(rec, [tpl], true)).toBe(
      "Active version loaded in this browser: version 1. This is not the proposal's original base version and has not been revalidated.",
    );
    expect(basedOnLine(rec, [tpl], false)).toBe(
      "Active version loaded in this browser: Not loaded. This is not the proposal's original base version.",
    );
  });

  it('is null for an event gate change', () => {
    expect(basedOnLine(base({ status: 'PENDING_APPROVAL' }), [], true)).toBeNull();
  });
});

describe('activation aside and reopen target (group 3)', () => {
  it('maps the record to its existing tab only', () => {
    expect(reopenTarget(base({ changeType: 'EVENT_TRIGGER_CONFIG' }))?.tab).toBe('events');
    expect(reopenTarget(base({ changeType: 'TEMPLATE_CREATE', channel: 'SMS' }))?.tab).toBe(
      'smsTemplates',
    );
    expect(reopenTarget(base({ changeType: 'TEMPLATE_ACTIVATE', channel: 'EMAIL' }))?.tab).toBe(
      'emailTemplates',
    );
    expect(reopenTarget(base({ changeType: 'TEMPLATE_CREATE', channel: 'MULTI' }))).toBeNull();
  });

  it('states no delivery effect for an approved record, without revalidate or preview', () => {
    const aside = activationAside(base({ status: 'APPROVED' }));
    const text = (aside?.title ?? '') + ' ' + (aside?.lines ?? []).join(' ');
    expect(aside?.title).toBe('No delivery side effect');
    expect(text).not.toMatch(/revalidat|preview|retry|replay (button|action)/i);
    expect(text).toMatch(/does not send a notification/i);
  });

  it('gives verification guidance for an applied record and none for pending', () => {
    expect(activationAside(base({ status: 'APPLIED' }))?.title).toBe('Verification');
    expect(activationAside(base({ status: 'PENDING_APPROVAL' }))).toBeNull();
  });
});

describe('N05/N15 unverified change records', () => {
  it('does not claim not-applied for an unrecognised status', () => {
    const stages = changeStages(base({ status: 'SOMETHING_NEW' as never }));
    expect(stages[1].state).toBe('Not confirmed');
    const rows = changeResultRows(base({ status: 'SOMETHING_NEW' as never }), [], false);
    expect(rows.find((r) => r.label === 'Applied to saved configuration')?.value).toBe(
      'Could not be verified',
    );
  });

  it('duplicate active templates and malformed proposed values are unverified', () => {
    const tpl = {
      eventType: 'customer.funding.approved',
      channel: 'SMS',
      version: 'four',
      isActive: true,
      subject: null,
      body: 'Old body',
    } as unknown as NotificationTemplateVersion;
    const rec = base({ changeType: 'TEMPLATE_CREATE', proposedBody: { text: 'x' } as never });
    const rows = templateComparisonRows(rec, [tpl, tpl], true);
    expect(rows[0].current).toBe('Not loaded');
    expect(rows[0].proposed).toBe("This could not be read");
    expect(rows[0].changed).toBeNull();
    expect(reopenTarget(base({ changeType: 'OTHER' as never, channel: 'SMS' }))).toBeNull();
  });
});
