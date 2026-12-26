/** System codes such as `LEVEL_1` or `IN_PROGRESS` as staff read them: "Level 1", "In progress". */
const KEEP = new Set(
  'KYC SMS NGN ID AML PEP BVN NIN MFA API CSV PIN OTP VAT POS NIP NIBSS QR UTC CAC GPS CBN NUBAN'.split(
    ' ',
  ),
);

/** Codes whose own words would still puzzle staff. */
const SAID_AS: Record<string, string> = {
  SUPERSEDED: 'Used before',
  PRINCIPAL: 'Amount paid',
  CONSUMED: 'Done',
  REQUESTED: 'Waiting for approval',
  PENDING: 'Waiting',
  UNDER_REVIEW: 'Being reviewed',
  PENDING_CUSTOMER: 'Waiting for the customer',
  RESOLVED: 'Solved',
  REJECTED: 'Refused',
  DEAD: 'Gave up',
  DEPRECATED: 'No longer used',
  MATERIALIZED: 'Message made',
  QUARANTINED: 'Held back',
  SUPPRESSED: 'Not sent on purpose',
  COMMITTED: 'Used',
  RESERVED: 'On hold',
  LOCAL_SANDBOX: 'Practice only',
  LEDGER_ACCOUNT: 'Account',
  PLATFORM_OPERATIONS: 'Platform',
  CASH_TO_CASH: 'Cash to Cash',
  AGENT_FUNDING: 'Agent money',
  AGGREGATOR_RELATIONSHIP: 'Works under a group head',
  AGGREGATOR: 'Group head',
  DEFUND: 'Take money back',
  FUND: 'Add money',
  WITHDRAWAL: 'Cash out',
  DEBIT: 'Money out',
  CREDIT: 'Money in',
};

/** Messages with a clearer name than the words in their code. */
const MESSAGES: Record<string, string> = {
  'deposit.completed': 'Money was added',
  'deposit.failed': 'Adding money failed',
  'withdrawal.completed': 'Money was sent out',
  'withdrawal.failed': 'Sending money out failed',
  'transfer.unknown': 'A transfer is still being checked',
  'external_bank_transfer.pending': 'A bank transfer is on its way',
  'external_bank_transfer.settled': 'A bank transfer arrived',
  'external_bank_transfer.reversed': 'A bank transfer was returned',
  'customer.staff_message': 'A message from staff',
  'customer.credentials.recovery_otp': 'Code to reset a passcode',
};

export function plainWords(value: string): string;
export function plainWords(value: string | null | undefined): string | null | undefined;
export function plainWords(value: string | null | undefined): string | null | undefined {
  if (value && MESSAGES[value]) return MESSAGES[value];
  // Dotted event names such as `transfer.completed`.
  if (
    value &&
    /^[a-z]+(?:_[a-z0-9]+)*(?:\.[a-z0-9_]+)+$/.test(value) &&
    !/\.(com|ng|local|dev)$/.test(value)
  )
    return plainWords(value.toUpperCase());
  if (!value || !/^[A-Z][A-Z0-9]*(?:[_.][A-Z0-9]+)*$/.test(value) || KEEP.has(value)) return value;
  if (SAID_AS[value]) return SAID_AS[value];
  const words = value.split(/[_.]/).map((word) => (KEEP.has(word) ? word : word.toLowerCase()));
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Colour family for a recorded money movement. Unknown states stay amber: never assume success. */
export function movementTone(status: string): 'active' | 'suspended' | 'returned' | 'draft' {
  const code = status.toUpperCase();
  if (['COMPLETED', 'APPROVED', 'SETTLED', 'POSTED', 'CLAIMED', 'EXECUTED'].includes(code))
    return 'active';
  if (['FAILED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(code)) return 'suspended';
  if (['RELEASED', 'REVERSED'].includes(code)) return 'returned';
  return 'draft';
}
