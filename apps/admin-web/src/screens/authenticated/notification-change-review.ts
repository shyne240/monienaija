/**
 * Pure helpers for the notification change inspector (Arena 21 matrix N05, N06, N15, N18,
 * N19, N21, N22, N23).
 *
 * Every value here comes from recorded fields only:
 *  - proposed values from the change request record (proposedSubject, proposedBody, proposed*Enabled);
 *  - current values from the loaded live event catalogue (saved gate) and the loaded template
 *    versions (the ACTIVE version). When a source was not loaded live, the value is reported as
 *    "Not loaded", never guessed.
 *
 * Stage language separates three facts that the matrix requires to stay distinct:
 *  approval (decision), application (saved configuration changed) and delivery (a message sent).
 * A configuration change never sends a message, so the delivery stage is always "No message sent
 * by this change". No backend action (for example revalidation or reopen) is implied.
 */

import type {
  NotificationChangeRequestRecord,
  NotificationEventCatalogueItem,
  NotificationTemplateVersion,
} from '../../services/notification-domain';
import { getNotificationConfigurationSnapshot } from '../../services/notification-domain';

export type ReviewChannel = 'EVENT' | 'SMS' | 'EMAIL';

export interface CurrentProposedRow {
  label: string;
  current: string;
  proposed: string;
  /** True when the proposed value differs from a loaded current value. */
  changed: boolean | null;
}

const NOT_LOADED = 'Not loaded';
const NOT_PROPOSED = 'Not in this proposal';

function gateText(value: boolean | null | undefined): string {
  if (typeof value !== 'boolean') return NOT_LOADED;
  return value ? 'Enabled' : 'Disabled';
}

function channelOf(record: NotificationChangeRequestRecord): ReviewChannel | null {
  if (record.channel === 'EVENT' || record.channel === 'SMS' || record.channel === 'EMAIL') {
    return record.channel;
  }
  return null;
}

/** Current saved gate for one channel, from the loaded live catalogue only. */
export function currentSavedGate(
  record: NotificationChangeRequestRecord,
  events: NotificationEventCatalogueItem[],
  eventsLive: boolean,
  channel: ReviewChannel,
): boolean | null {
  if (!eventsLive) return null;
  const event = events.find((item) => item.eventType === record.eventType);
  if (!event) return null;
  const snapshot = getNotificationConfigurationSnapshot(event, channel);
  return snapshot ? snapshot.enabled : null;
}

function proposedGate(record: NotificationChangeRequestRecord, channel: ReviewChannel): boolean | undefined {
  if (channel === 'EVENT') return record.proposedEventEnabled;
  if (channel === 'SMS') return record.proposedSmsEnabled;
  return record.proposedEmailEnabled;
}

/** Rows for CURRENT | PROPOSED on a gate change. Empty when the proposal is not a gate change. */
export function gateComparisonRows(
  record: NotificationChangeRequestRecord,
  events: NotificationEventCatalogueItem[],
  eventsLive: boolean,
): CurrentProposedRow[] {
  if (record.changeType !== 'EVENT_TRIGGER_CONFIG') return [];
  const channels: ReviewChannel[] =
    record.channel === 'MULTI' ? ['EVENT', 'SMS', 'EMAIL'] : [channelOf(record)].filter(Boolean) as ReviewChannel[];
  return channels.map((channel) => {
    const proposed = proposedGate(record, channel);
    const current = currentSavedGate(record, events, eventsLive, channel);
    const label = channel === 'EVENT' ? 'Event gate' : `${channel} gate`;
    return {
      label,
      current: gateText(current),
      proposed: typeof proposed === 'boolean' ? gateText(proposed) : NOT_PROPOSED,
      changed: typeof proposed === 'boolean' && typeof current === 'boolean' ? proposed !== current : null,
    };
  });
}

/** Active template version for the record's event and channel, when its channel is loaded. */
export function currentActiveTemplate(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): NotificationTemplateVersion | null {
  if (!loadedChannel) return null;
  const channel = channelOf(record);
  if (!channel || channel === 'EVENT') return null;
  return (
    templates.find(
      (t) => t.eventType === record.eventType && t.channel === channel && t.isActive,
    ) ?? null
  );
}

/** Rows for CURRENT | PROPOSED on a template change (subject and body). */
export function templateComparisonRows(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): CurrentProposedRow[] {
  if (record.changeType !== 'TEMPLATE_CREATE' && record.changeType !== 'TEMPLATE_ACTIVATE') return [];
  const active = currentActiveTemplate(record, templates, loadedChannel);
  const rows: CurrentProposedRow[] = [];
  const subjectProposed = record.proposedSubject ?? null;
  const bodyProposed = record.proposedBody ?? null;
  if (subjectProposed !== null) {
    rows.push({
      label: 'Subject',
      current: active ? (active.subject ?? 'No subject') : NOT_LOADED,
      proposed: subjectProposed,
      changed: active ? (active.subject ?? null) !== subjectProposed : null,
    });
  }
  if (bodyProposed !== null) {
    rows.push({
      label: 'Body',
      current: active ? active.body : NOT_LOADED,
      proposed: bodyProposed,
      changed: active ? active.body !== bodyProposed : null,
    });
  }
  return rows;
}

export interface ChangeStage {
  stage: 'Approval' | 'Application' | 'Delivery';
  state: string;
  detail: string;
}

/** Three distinct stages, from the recorded status only. Delivery is never implied by approval. */
export function changeStages(record: NotificationChangeRequestRecord): ChangeStage[] {
  const status = record.status;
  const approval: ChangeStage = (() => {
    switch (status) {
      case 'PENDING_APPROVAL':
        return { stage: 'Approval', state: 'Awaiting checker decision', detail: 'No decision recorded yet.' };
      case 'APPROVED':
        return {
          stage: 'Approval',
          state: 'Approved',
          detail: record.decidedAt ? `Decided ${record.decidedAt}.` : 'Decision recorded.',
        };
      case 'APPLIED':
        return {
          stage: 'Approval',
          state: 'Approved',
          detail: record.decidedAt ? `Decided ${record.decidedAt}.` : 'Decision recorded.',
        };
      case 'REJECTED':
        return { stage: 'Approval', state: 'Rejected', detail: 'Nothing was applied.' };
      case 'CANCELLED':
      case 'EXPIRED':
        return { stage: 'Approval', state: status === 'CANCELLED' ? 'Cancelled' : 'Expired', detail: 'Nothing was applied.' };
      default:
        return { stage: 'Approval', state: 'Not confirmed', detail: 'Status could not be confirmed. Refresh the queue.' };
    }
  })();
  const application: ChangeStage =
    status === 'APPLIED'
      ? {
          stage: 'Application',
          state: 'Applied to saved configuration',
          detail: 'The server reports this change as applied.',
        }
      : status === 'APPROVED'
        ? {
            stage: 'Application',
            state: 'Not applied',
            detail: 'Execute is a separate step. Approval alone does not change the saved configuration.',
          }
        : {
            stage: 'Application',
            state: 'Not applied',
            detail: 'The saved configuration is unchanged by this proposal.',
          };
  const delivery: ChangeStage = {
    stage: 'Delivery',
    state: 'No message sent by this change',
    detail: 'Message sent: No. Approval, application and activation do not send messages.',
  };
  return [approval, application, delivery];
}

export const CHANGE_REVIEW_NOTE =
  'Current values come from the loaded live registry. A value that was not loaded is shown as Not loaded, not guessed.';

export interface ResultRow {
  label: string;
  value: string;
}

/**
 * Result card rows for the inspector (matrix N06, N15, N19, N22, N23). Applied is reported only
 * when the server status says APPLIED. Message sent is always "No": a configuration or template
 * change never sends a message. The active version comes from the loaded template list, and is
 * "Not loaded" when that channel was not loaded. No reopen or revalidate action is offered: no
 * such backend contract exists for this record.
 */
export function changeResultRows(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): ResultRow[] {
  const applied = record.status === 'APPLIED';
  const rows: ResultRow[] = [
    { label: 'Applied to saved configuration', value: applied ? 'Yes, the server reports it applied' : 'No' },
    { label: 'Message sent', value: 'No' },
  ];
  if (record.changeType === 'TEMPLATE_CREATE' || record.changeType === 'TEMPLATE_ACTIVATE') {
    const active = currentActiveTemplate(record, templates, loadedChannel);
    rows.push({
      label: 'Active version now',
      value: active ? `Version ${active.version}` : 'Not loaded',
    });
  }
  rows.push({
    label: 'Verification',
    value:
      'Compare the saved value on the Events or template tab with the Current column above. Nothing is re-run from this page.',
  });
  const target = reopenTarget(record);
  rows.push({
    label: 'Reopen',
    value:
      applied && target
        ? `Open the saved ${target.label} from its tab. This reads the saved record; it changes nothing and re-runs nothing.`
        : 'Not offered: no reopen action exists for this record. The record stays as recorded.',
  });
  return rows;
}

export interface ReopenTarget {
  tab: 'events' | 'smsTemplates' | 'emailTemplates';
  label: string;
}

/**
 * Where the saved record can be read again. This is navigation to the existing tab (an existing GET
 * read), not a backend action. Null when the record does not map to a single tab.
 */
export function reopenTarget(record: NotificationChangeRequestRecord): ReopenTarget | null {
  if (record.changeType === 'EVENT_TRIGGER_CONFIG') return { tab: 'events', label: 'event catalogue' };
  if (record.channel === 'SMS') return { tab: 'smsTemplates', label: 'SMS template' };
  if (record.channel === 'EMAIL') return { tab: 'emailTemplates', label: 'Email template' };
  return null;
}

export interface ActivationAside {
  title: string;
  lines: string[];
}

/**
 * Activation-side card for the inspector (matrix N06, N15, N19, N22, N23). APPROVED rows state that
 * activation has no delivery effect. APPLIED rows tell the reviewer how to verify the saved state.
 * Neither offers Revalidate, replay, or a provider action. Null for other statuses.
 */
export function activationAside(record: NotificationChangeRequestRecord): ActivationAside | null {
  if (record.status === 'APPROVED') {
    return {
      title: 'No delivery side effect',
      lines: [
        'Activation changes future applicable rendering. It does not send a notification, replay a failed delivery or start a worker.',
      ],
    };
  }
  if (record.status === 'APPLIED') {
    const target = reopenTarget(record);
    return {
      title: 'Verification',
      lines: [
        target
          ? `Reload the saved ${target.label} to confirm the approved state is active. Compare it with the Current column above.`
          : 'Compare the saved value with the Current column above.',
        'Application is not delivery: this change sent no message. Message sent: No.',
      ],
    };
  }
  return null;
}

/**
 * Active-version line for a template proposal (matrix N21). It reports the ACTIVE version loaded in
 * this browser session. It is not the proposal's original base version and is not a revalidation.
 * Null for event gate changes.
 */
export function basedOnLine(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): string | null {
  if (record.changeType !== 'TEMPLATE_CREATE' && record.changeType !== 'TEMPLATE_ACTIVATE') return null;
  const active = currentActiveTemplate(record, templates, loadedChannel);
  return active
    ? `Active version loaded in this browser: version ${active.version}. This is not the proposal's original base version and has not been revalidated.`
    : 'Active version loaded in this browser: Not loaded. This is not the proposal\'s original base version.';
}
