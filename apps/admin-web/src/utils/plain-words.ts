/** System codes such as `LEVEL_1` or `IN_PROGRESS` as staff read them: "Level 1", "In progress". */
const KEEP = new Set(
  'KYC SMS NGN ID AML PEP BVN NIN MFA API CSV PIN OTP VAT POS NIP NIBSS QR UTC CAC GPS CBN NUBAN'.split(
    ' ',
  ),
);

/** Codes whose own words would still puzzle staff. */
const SAID_AS: Record<string, string> = {
  CONSUMED: 'Done',
  REQUESTED: 'Waiting for approval',
  PENDING: 'Waiting',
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
  DEFUND: 'Take money back',
  FUND: 'Add money',
  DEBIT: 'Money out',
  CREDIT: 'Money in',
};

export function plainWords(value: string): string;
export function plainWords(value: string | null | undefined): string | null | undefined;
export function plainWords(value: string | null | undefined): string | null | undefined {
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
