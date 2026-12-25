import { plainWords } from './plain-words';

/** What happened, in the words staff use. Unlisted events fall back to their plain-worded code. */
const EVENTS: Record<string, string> = {
  'AUTHORIZATION_DECISION:ALLOWED': 'Opened a page or used a function',
  'AUTHORIZATION_DECISION:DENIED': 'Tried something they are not allowed to do',
  'CUSTOMER_TRANSACTION_PIN:PIN_VERIFIED': 'Entered the correct PIN',
  'CUSTOMER_TRANSACTION_PIN:PIN_FAILED': 'Entered a wrong PIN',
  'CUSTOMER_TRANSACTION_PIN:PIN_ROTATED': 'Changed the PIN',
  'CUSTOMER_AUTHENTICATION_CREDENTIAL:AUTHENTICATED': 'Passcode accepted',
  'CUSTOMER_AUTHENTICATION_CREDENTIAL:FAILED_AUTHENTICATION_RECORDED': 'Entered a wrong passcode',
  'AUTHENTICATION_SESSION:SESSION_ISSUED': 'Signed in to the app',
  'AUTHENTICATION_SESSION:SESSION_REVOKED': 'Signed out of the app',
  'A2_WORKFORCE_SESSION:WORKFORCE_SESSION_ESTABLISHED': 'Signed in to Admin Web',
  'TRANSFER:COMPLETED': 'Transfer completed',
  'TRANSFER:LEDGER_POSTED': 'Transfer written to the books',
  'TRANSFER:FAILED': 'Transfer failed',
  'A6_EXTERNAL_OPERATION:CREATED': 'Bank transfer started',
  'A6_EXTERNAL_OPERATION:LIFECYCLE_TRANSITIONED': 'Bank transfer moved to the next step',
  'A6_EXTERNAL_OPERATION:PROVIDER_REFERENCE_RECORDED': 'Bank reference received',
  'A6_EXTERNAL_SETTLEMENT:SETTLEMENT_POSTED': 'Bank transfer written to the books',
  'FINANCIAL_COMMITMENT:RESERVATION_RELEASED': 'Money on hold was returned',
  'CUSTOMER_FUNDING_REQUEST:FUNDING_REQUEST_CREATED': 'Asked to add money to a customer',
  'CUSTOMER_FUNDING_REQUEST:FUNDING_REQUEST_APPROVED': 'Approved adding money to a customer',
  'CUSTOMER_FUNDING_REQUEST:FUNDING_REQUEST_REJECTED': 'Refused adding money to a customer',
  'SUPPORT_TICKET:SUPPORT_TICKET_CREATED': 'Support case opened',
  'SUPPORT_TICKET:SUPPORT_TICKET_RESOLVED': 'Support case resolved',
  'SUPPORT_TICKET_MESSAGE:SUPPORT_TICKET_MESSAGE_CREATED': 'Support message sent',
  'CUSTOMER:CREATED': 'Customer registered',
  'CUSTOMER:STATUS_UPDATED': 'Customer account status changed',
  'CUSTOMER_CLASS_ASSIGNMENT:CLASS_ASSIGNED': 'Customer class changed',
  'CUSTOMER_BENEFICIARY:CREATED': 'Saved a recipient',
  'CUSTOMER_WALLET_STATEMENT:CUSTOMER_WALLET_STATEMENT_GENERATED': 'Made an account statement',
  'TRANSACTION_HISTORY_EXPORT:TRANSACTION_HISTORY_CSV_EXPORTED': 'Downloaded transactions',
  'SCHEDULED_TRANSFER:SCHEDULED_TRANSFER_CREATED': 'Scheduled a transfer',
  'SCHEDULED_TRANSFER:SCHEDULED_TRANSFER_CANCELLED': 'Cancelled a scheduled transfer',
  'AGENT_APPLICATION:CREATED': 'Started an agent application',
  'AGENT_APPLICATION:SUBMITTED': 'Sent an agent application for approval',
  'SECURITY_SETTINGS:SECURITY_SETTINGS_CHANGED': 'Security settings changed',
  'PRIVILEGED_ACTION_APPROVAL:PRIVILEGED_ACTION_REQUESTED': 'Asked for approval',
  'PRIVILEGED_ACTION_APPROVAL:PRIVILEGED_ACTION_APPROVED': 'Gave approval',
  'PRIVILEGED_ACTION_APPROVAL:PRIVILEGED_ACTION_REJECTED': 'Refused approval',
  'PRIVILEGED_ACTION_APPROVAL:PRIVILEGED_ACTION_CONSUMED': 'Approved change applied',
};

const SUBJECTS: Record<string, string> = {
  A6_EXTERNAL_OPERATION: 'Bank transfer',
  A6_EXTERNAL_SETTLEMENT: 'Bank transfer',
  A2_WORKFORCE_SESSION: 'Staff sign-in',
  A2_FINANCE_ROLE_ASSIGNMENT: 'Staff role',
  AUTHENTICATION_SESSION: 'App sign-in',
  PRIVILEGED_ACTION_APPROVAL: 'Approval',
  AUTHORIZATION_DECISION: 'Page view',
};

export const activitySubject = (entityType: string): string =>
  SUBJECTS[entityType] ?? plainWords(entityType);

export function activityWords(entityType: string, action: string): string {
  const known = EVENTS[`${entityType}:${action}`];
  if (known) return known;
  // Codes that already carry their subject ("INSTITUTION_REGISTERED") read well by themselves.
  return action.includes('_')
    ? plainWords(action)
    : `${activitySubject(entityType)}: ${plainWords(action).toLowerCase()}`;
}

/** Who did it: a known name, or "The system" for background work. Never a raw identifier. */
export function activityPerson(actor: string, actorName?: string | null): string {
  if (actorName) return actorName;
  if (/local-admin-credential:|^https?:/.test(actor)) return 'Staff member';
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(actor)) return 'Customer or staff member';
  return 'The system';
}

export const ACTIVITY_KINDS: { value: string; label: string }[] = [
  { value: '', label: 'Everything' },
  { value: 'TRANSFER', label: 'Transfers to MonieNaija' },
  { value: 'A6_EXTERNAL_OPERATION', label: 'Bank transfers' },
  { value: 'CUSTOMER_FUNDING_REQUEST', label: 'Money added by staff' },
  { value: 'AUTHENTICATION_SESSION', label: 'App sign-ins' },
  { value: 'A2_WORKFORCE_SESSION', label: 'Staff sign-ins' },
  { value: 'CUSTOMER_TRANSACTION_PIN', label: 'PIN use and changes' },
  { value: 'CUSTOMER', label: 'Customer accounts' },
  { value: 'SUPPORT_TICKET', label: 'Support cases' },
  { value: 'PRIVILEGED_ACTION_APPROVAL', label: 'Approvals' },
  { value: 'A2_FINANCE_ROLE_ASSIGNMENT', label: 'Staff roles' },
  { value: 'AGENT_APPLICATION', label: 'Agent applications' },
  { value: 'TRANSACTION_HISTORY_EXPORT', label: 'Downloads' },
];
