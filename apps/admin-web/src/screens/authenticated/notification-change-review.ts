/**
 * Pure helpers for the notification change inspector (Arena 21 matrix N05, N06, N15, N16,
 * N18, N19, N21, N22, N23, N24).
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
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const KNOWN_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'APPLIED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
];
const versionText = (value: unknown): string | null =>
  Number.isSafeInteger(value) && Number(value) >= 1 ? String(Number(value)) : null;
/** An event identity is verified only as a single non-blank token; blank or
 * whitespace-bearing values must never match a catalogue/template row (two
 * absent eventTypes previously matched each other). */
export const isVerifiedEventType = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !/\s/.test(value);
const isVerifiedTimestamp = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));

function gateText(value: boolean | null | undefined): string {
  if (typeof value !== 'boolean') return NOT_LOADED;
  return value ? 'Enabled' : 'Disabled';
}

function channelOf(record: NotificationChangeRequestRecord): ReviewChannel | null {
  if (!isRecord(record)) return null;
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
  if (eventsLive !== true || !isRecord(record) || !Array.isArray(events)) return null;
  if (!isVerifiedEventType(record.eventType)) return null;
  const matches = events.filter(
    (item) =>
      isRecord(item) && isVerifiedEventType(item.eventType) && item.eventType === record.eventType,
  );
  if (matches.length !== 1) return null;
  const snapshot = getNotificationConfigurationSnapshot(matches[0]!, channel);
  return snapshot && typeof snapshot.enabled === 'boolean' ? snapshot.enabled : null;
}

function proposedGate(
  record: NotificationChangeRequestRecord,
  channel: ReviewChannel,
): boolean | undefined {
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
  if (!isRecord(record) || record.changeType !== 'EVENT_TRIGGER_CONFIG') return [];
  const declared: ReviewChannel[] =
    record.channel === 'MULTI'
      ? ['EVENT', 'SMS', 'EMAIL']
      : ([channelOf(record)].filter(Boolean) as ReviewChannel[]);
  // A recorded proposed gate on a channel the record does not declare is
  // still part of what a checker would approve; never hide it from review.
  const channels = (['EVENT', 'SMS', 'EMAIL'] as ReviewChannel[]).filter(
    (channel) => declared.includes(channel) || typeof proposedGate(record, channel) === 'boolean',
  );
  return channels.map((channel) => {
    const proposed = proposedGate(record, channel);
    const current = currentSavedGate(record, events, eventsLive, channel);
    const label = channel === 'EVENT' ? 'Event gate' : `${channel} gate`;
    return {
      label,
      current: gateText(current),
      proposed: typeof proposed === 'boolean' ? gateText(proposed) : NOT_PROPOSED,
      changed:
        typeof proposed === 'boolean' && typeof current === 'boolean' ? proposed !== current : null,
    };
  });
}

/** Active template version for the record's event and channel, when its channel is loaded. */
export function currentActiveTemplate(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): NotificationTemplateVersion | null {
  if (loadedChannel !== true || !isRecord(record) || !Array.isArray(templates)) return null;
  const channel = channelOf(record);
  if (!channel || channel === 'EVENT') return null;
  if (!isVerifiedEventType(record.eventType)) return null;
  const matches = templates.filter(
    (t) =>
      isRecord(t) &&
      isVerifiedEventType(t.eventType) &&
      t.eventType === record.eventType &&
      t.channel === channel &&
      t.isActive === true &&
      isVerifiedActiveTemplate(t),
  );
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * N16/N24: a row flagged active is the reopened active version only when the
 * content it carries is verified. A blank body, a blank or non-text subject,
 * a padded identity/locale, duplicate or malformed variables, an approval
 * status contradicting the active flag, or incoherent recorded times must
 * not be presented as the saved active SMS/Email version. Fields a row does
 * not carry stay unverified (reported as Not loaded by callers), never
 * invented; the version number itself is reported through versionText.
 */
const isSingleToken = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && !/\s/.test(value);
function isVerifiedActiveTemplate(t: Record<string, unknown>): boolean {
  if (typeof t.body !== 'string' || t.body.trim().length === 0) return false;
  if (
    t.subject !== undefined &&
    t.subject !== null &&
    (typeof t.subject !== 'string' || t.subject.trim().length === 0 || /[\r\n]/.test(t.subject))
  ) {
    return false;
  }
  if (t.id !== undefined && !isSingleToken(t.id)) return false;
  if (t.locale !== undefined && !isSingleToken(t.locale)) return false;
  if (
    t.approvalStatus !== undefined &&
    t.approvalStatus !== 'ACTIVE' &&
    t.approvalStatus !== 'APPROVED'
  ) {
    return false;
  }
  if (t.variables !== undefined) {
    if (!Array.isArray(t.variables)) return false;
    const seen = new Set<string>();
    for (const name of t.variables) {
      if (!isSingleToken(name) || seen.has(name)) return false;
      seen.add(name);
    }
  }
  for (const key of ['createdAt', 'updatedAt'] as const) {
    if (t[key] !== undefined && t[key] !== null && !isVerifiedTimestamp(t[key])) return false;
  }
  if (
    isVerifiedTimestamp(t.createdAt) &&
    isVerifiedTimestamp(t.updatedAt) &&
    Date.parse(t.updatedAt) < Date.parse(t.createdAt)
  ) {
    return false;
  }
  return true;
}

/** Rows for CURRENT | PROPOSED on a template change (subject and body). */
export function templateComparisonRows(
  record: NotificationChangeRequestRecord,
  templates: NotificationTemplateVersion[],
  loadedChannel: boolean,
): CurrentProposedRow[] {
  if (
    !isRecord(record) ||
    (record.changeType !== 'TEMPLATE_CREATE' && record.changeType !== 'TEMPLATE_ACTIVATE')
  )
    return [];
  const active = currentActiveTemplate(record, templates, loadedChannel);
  const rows: CurrentProposedRow[] = [];
  const proposedText = (value: unknown): string | null =>
    value == null
      ? null
      : typeof value === 'string'
        ? value
        : 'Proposed value could not be verified';
  const subjectProposed = proposedText(record.proposedSubject);
  const bodyProposed = proposedText(record.proposedBody);
  if (subjectProposed !== null) {
    const current =
      active && (active.subject == null || typeof active.subject === 'string')
        ? (active.subject ?? 'No subject')
        : active
          ? 'Current value could not be verified'
          : NOT_LOADED;
    rows.push({
      label: 'Subject',
      current,
      proposed: subjectProposed,
      changed:
        active &&
        typeof record.proposedSubject === 'string' &&
        current !== 'Current value could not be verified'
          ? (active.subject ?? null) !== record.proposedSubject
          : null,
    });
  }
  if (bodyProposed !== null) {
    const current = active
      ? typeof active.body === 'string'
        ? active.body
        : 'Current value could not be verified'
      : NOT_LOADED;
    rows.push({
      label: 'Body',
      current,
      proposed: bodyProposed,
      changed:
        active && typeof record.proposedBody === 'string' && typeof active.body === 'string'
          ? active.body !== record.proposedBody
          : null,
    });
  }
  if (rows.length === 0) {
    rows.push({
      label: 'Proposed template',
      current: active ? 'Active version loaded' : NOT_LOADED,
      proposed: NOT_PROPOSED,
      changed: null,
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
  const status = isRecord(record) ? record.status : undefined;
  const decidedAt = isRecord(record) ? record.decidedAt : undefined;
  const decided = isVerifiedTimestamp(decidedAt)
    ? `Decided ${decidedAt}.`
    : 'Decision time could not be verified from the recorded fields.';
  const approval: ChangeStage = (() => {
    switch (status) {
      case 'PENDING_APPROVAL':
        return {
          stage: 'Approval',
          state: 'Awaiting checker decision',
          detail:
            decidedAt == null
              ? 'No decision recorded yet.'
              : 'A decision time is recorded but the status is still pending; refresh the queue.',
        };
      case 'APPROVED':
        return {
          stage: 'Approval',
          state: 'Approved',
          detail: decided,
        };
      case 'APPLIED':
        return {
          stage: 'Approval',
          state: 'Approved',
          detail: decided,
        };
      case 'REJECTED':
        return { stage: 'Approval', state: 'Rejected', detail: 'Nothing was applied.' };
      case 'CANCELLED':
      case 'EXPIRED':
        return {
          stage: 'Approval',
          state: status === 'CANCELLED' ? 'Cancelled' : 'Expired',
          detail: 'Nothing was applied.',
        };
      default:
        return {
          stage: 'Approval',
          state: 'Not confirmed',
          detail: 'Status could not be confirmed. Refresh the queue.',
        };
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
            detail:
              'Execute is a separate step. Approval alone does not change the saved configuration.',
          }
        : KNOWN_STATUSES.includes(status as string)
          ? {
              stage: 'Application',
              state: 'Not applied',
              detail: 'The saved configuration is unchanged by this proposal.',
            }
          : {
              stage: 'Application',
              state: 'Not confirmed',
              detail: 'Application could not be confirmed from the recorded status.',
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
  const applied = isRecord(record) && record.status === 'APPLIED';
  const rows: ResultRow[] = [
    {
      label: 'Applied to saved configuration',
      value: applied
        ? 'Yes, the server reports it applied'
        : isRecord(record) && KNOWN_STATUSES.includes(record.status as string)
          ? 'No'
          : 'Could not be verified',
    },
    { label: 'Message sent', value: 'No' },
  ];
  if (
    isRecord(record) &&
    (record.changeType === 'TEMPLATE_CREATE' || record.changeType === 'TEMPLATE_ACTIVATE')
  ) {
    const active = currentActiveTemplate(record, templates, loadedChannel);
    rows.push({
      label: 'Active version now',
      value: active
        ? versionText(active.version)
          ? `Version ${versionText(active.version)}`
          : 'Version could not be verified'
        : 'Not loaded',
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
  if (!isRecord(record) || !isVerifiedEventType(record.eventType)) return null;
  if (record.changeType === 'EVENT_TRIGGER_CONFIG')
    return { tab: 'events', label: 'event catalogue' };
  if (record.changeType !== 'TEMPLATE_CREATE' && record.changeType !== 'TEMPLATE_ACTIVATE')
    return null;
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
  if (
    !isRecord(record) ||
    (record.changeType !== 'EVENT_TRIGGER_CONFIG' &&
      record.changeType !== 'TEMPLATE_CREATE' &&
      record.changeType !== 'TEMPLATE_ACTIVATE')
  )
    return null;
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
  if (
    !isRecord(record) ||
    (record.changeType !== 'TEMPLATE_CREATE' && record.changeType !== 'TEMPLATE_ACTIVATE')
  )
    return null;
  const active = currentActiveTemplate(record, templates, loadedChannel);
  if (!active)
    return "Active version loaded in this browser: Not loaded. This is not the proposal's original base version.";
  const version = versionText(active.version);
  return version
    ? `Active version loaded in this browser: version ${version}. This is not the proposal's original base version and has not been revalidated.`
    : "Active version loaded in this browser: version could not be verified. This is not the proposal's original base version.";
}
