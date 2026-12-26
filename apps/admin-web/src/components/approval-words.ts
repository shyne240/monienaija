import type { PrivilegedApprovalItem } from './CommercialApprovalInbox';
import { commissionRate } from './CommissionTerms';
import { bandWords, plainNaira, type Band } from '../screens/authenticated/pricing-wizard';
import { plainWords } from '../utils/plain-words';
import { shortReference } from '../utils/short-reference';

export interface ApprovalWords {
  title: string;
  /** Short facts, already in plain words. */
  facts: Array<[string, string]>;
}
type Details = Record<string, unknown>;
const words = (value: unknown) => (typeof value === 'string' ? value : '');
const money = plainNaira;
/** Who a link is about, when the request recorded their names. */
const linkNames = (details: Details): Array<[string, string]> => [
  ...(words(details.customerName)
    ? [['Customer', words(details.customerName)] as [string, string]]
    : []),
  ...(words(details.agentName) ? [['Agent', words(details.agentName)] as [string, string]] : []),
  ...(words(details.institutionName)
    ? [['Institution', words(details.institutionName)] as [string, string]]
    : []),
];
const has = (value: unknown) => value !== undefined && value !== null && value !== '';

export const LIMIT_WORDS: Record<string, string> = {
  MAX_AMOUNT_PER_TX: 'Most in one transfer',
  MIN_AMOUNT_PER_TX: 'Smallest transfer',
  DAILY_AMOUNT: 'Most in one day',
  WEEKLY_AMOUNT: 'Most in one week',
  MONTHLY_AMOUNT: 'Most in one month',
  YEARLY_AMOUNT: 'Most in one year',
  DAILY_COUNT: 'Transfers in one day',
  WEEKLY_COUNT: 'Transfers in one week',
  MONTHLY_COUNT: 'Transfers in one month',
  YEARLY_COUNT: 'Transfers in one year',
  MAX_BALANCE: 'Most a wallet can hold',
  WALLET_BALANCE_MAX: 'Most a wallet can hold',
};
const TITLES: Record<string, string> = {
  ROLE_DEFINITION_CREATE: 'New staff role',
  ROLE_DEFINITION_MODIFY: 'Change a staff role',
  FINANCE_ROLE_ASSIGN: 'Give a finance role',
  FINANCE_ROLE_REVOKE: 'Take a finance role away',
  AGENT_FUNDING: 'Add money to an agent',
  AGENT_DEFUNDING: 'Take money back from an agent',
  PRODUCT_MODIFY: 'Change a service',
};

function amounts(details: Details, part: 'Fee' | 'Commission' | 'Reward'): string {
  if (Array.isArray(details.amountBands))
    return bandWords(details.amountBands as Band[]).join(' · ');
  const flat = details[`flat${part}Minor`];
  const rate = details.percentageBps ?? details.rewardBps;
  const parts = [
    has(flat) ? money(flat) : '',
    typeof rate === 'number' && rate > 0 ? commissionRate(rate) : '',
  ].filter(Boolean);
  const least = details[`minimum${part}Minor`];
  const most = details[`maximum${part}Minor`];
  const bounds = [
    has(least) ? `at least ${money(least)}` : '',
    has(most) ? `at most ${money(most)}` : '',
  ].filter(Boolean);
  return [parts.join(' plus '), ...bounds].filter(Boolean).join(', ');
}

function starts(details: Details, now: number): string {
  const at = Date.parse(words(details.effectiveFrom));
  if (!Number.isFinite(at) || at <= now) return 'As soon as you approve';
  return new Date(at).toLocaleDateString('en-NG', { dateStyle: 'long', timeZone: 'Africa/Lagos' });
}

/** One request in the words the approver needs: what changes, for whom, and from when. */
export function approvalWords(
  item: PrivilegedApprovalItem,
  serviceName: (code: string) => string,
  now = Date.now(),
): ApprovalWords {
  const details = (item.policy?.requestDetails ?? {}) as Details;
  /** The rule as it is now. A change request holds only the new values. */
  const current = (item.changing ?? {}) as Details;
  const service = words(
    details.productCode ?? details.product ?? current.productCode ?? current.product,
  );
  const forService = service ? ` for ${serviceName(service)}` : '';
  const customerClass = words(details.customerClassCode ?? current.customerClassCode);
  const status: Array<[string, string]> =
    details.isActive === false ? [['Effect', 'Switches it off']] : [];

  const pricing = /^(FEE|COMMISSION|REWARD)_RULE_(CREATE|MODIFY)$/.exec(item.actionType);
  if (pricing) {
    const part = plainWords(pricing[1]!) as 'Fee' | 'Commission' | 'Reward';
    const create = pricing[2] === 'CREATE';
    const amount = amounts(details, part);
    return {
      title: `${create ? 'New' : 'Change'} ${part.toLowerCase()}${forService}`,
      facts: [
        ...(amount ? [[create ? part : 'New amount', amount] as [string, string]] : []),
        ...(!create && amounts(current, part)
          ? [['Now', amounts(current, part)] as [string, string]]
          : []),
        ...(has(details.vatBps)
          ? [['VAT', `${Number(details.vatBps) / 100}% on the fee`] as [string, string]]
          : []),
        ...(details.recipientType
          ? [['Earned by', plainWords(words(details.recipientType))] as [string, string]]
          : []),
        ...(create || item.changing
          ? ([
              [
                'Applies to',
                customerClass
                  ? `${plainWords(customerClass)} customers`
                  : has(details.agentClassId ?? current.agentClassId)
                    ? words(current.agentClassName)
                      ? `Agents: ${words(current.agentClassName)}`
                      : 'One agent class'
                    : part === 'Commission'
                      ? 'Every agent'
                      : 'Every customer',
              ],
              ...(create ? [['Starts', starts(details, now)]] : []),
            ] as Array<[string, string]>)
          : []),
        ...status,
      ],
    };
  }
  if (/^LIMIT_RULE_(CREATE|UPDATE)$/.test(item.actionType)) {
    const name = LIMIT_WORDS[words(details.dimension ?? current.dimension)] ?? 'Limit';
    const value = has(details.limitValueMinor)
      ? money(details.limitValueMinor)
      : has(details.limitValueCount)
        ? String(details.limitValueCount as number)
        : '';
    const profile = words(details.limitProfileCode ?? current.limitProfileCode);
    const before = has(current.limitValueMinor)
      ? money(current.limitValueMinor)
      : has(current.limitValueCount)
        ? String(current.limitValueCount as number)
        : '';
    return {
      title: `${item.actionType.endsWith('CREATE') ? 'New' : 'Change'} limit${forService}`,
      facts: [
        ...(value ? [[name, value] as [string, string]] : []),
        ...(before && before !== value ? [['Now', before] as [string, string]] : []),
        ...(profile
          ? [
              [
                'Applies to',
                profile === 'ALL_CUSTOMERS_LIMITS'
                  ? 'Every customer'
                  : profile.startsWith('AGENTS_')
                    ? `Agents: ${plainWords(profile.slice(7).replace(/_LIMITS$/, ''))}`
                    : `${plainWords(profile.replace(/_LIMITS$/, ''))} customers`,
              ] as [string, string],
            ]
          : []),
        ...status,
      ],
    };
  }
  if (item.actionType === 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE')
    return {
      title:
        {
          APPROVED: 'Let an institution operate',
          SUSPENDED: 'Suspend an institution',
          CLOSED: 'Close an institution',
        }[words(details.targetStatus)] ?? 'Change an institution',
      facts: [
        ['Institution', words(details.institutionReference) || 'Not named'],
        ['Status now', plainWords(words(details.currentStatus))],
      ],
    };
  if (item.actionType === 'CUSTOMER_CLASS_TIER_DEFAULTS_CONFIGURE' && details.tierDefaults)
    return {
      title: 'Change the class each KYC level gets',
      facts: Object.entries(details.tierDefaults as Record<string, string>).map(
        ([level, id]) => [`KYC ${plainWords(level)}`, serviceName(id)] as [string, string],
      ),
    };
  if (item.actionType === 'LEDGER_JOURNAL_REVERSAL')
    return {
      title: 'Reverse a payment in the books',
      facts: [
        ...(details.transactionNumber
          ? [['Transaction', shortReference(words(details.transactionNumber))] as [string, string]]
          : []),
        ...(has(details.amountMinor)
          ? [['Amount', money(details.amountMinor)] as [string, string]]
          : []),
      ],
    };
  if (item.actionType === 'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE')
    return {
      title: 'Link a customer to an institution',
      facts: [
        ...linkNames(details),
        ['Link becomes', plainWords(words(details.targetStatus))],
        ...(details.financialEligibility
          ? [
              ['Can hold money', plainWords(words(details.financialEligibility))] as [
                string,
                string,
              ],
            ]
          : []),
      ],
    };
  if (item.actionType === 'WALLET_INSTITUTION_ATTRIBUTION')
    return {
      title: 'Put a wallet under an institution',
      facts: [
        ...linkNames(details),
        ['Whose wallet', plainWords(words(details.ownerClass))],
        ['Paper checked', plainWords(words(details.evidenceType))],
        ['Document number', words(details.evidenceReference)],
      ],
    };
  if (item.actionType === 'INSTITUTION_AGENT_AFFILIATION_CHANGE')
    return {
      title:
        {
          ASSIGN: 'Put an agent under an institution',
          TRANSFER: 'Move an agent to another institution',
          SUSPEND: 'Pause an agent’s link to an institution',
          REACTIVATE: 'Restart an agent’s link to an institution',
          TERMINATE: 'End an agent’s link to an institution',
        }[words(details.changeKind)] ?? 'Change an agent’s institution',
      facts: [
        ...linkNames(details),
        ['Paper checked', plainWords(words(details.evidenceType))],
        ['Document number', words(details.evidenceReference)],
      ],
    };
  if (/^FINANCE_ROLE_(ASSIGN|REVOKE)$/.test(item.actionType) && details.roleKey) {
    const give = item.actionType.endsWith('ASSIGN');
    const day = (value: unknown) =>
      new Date(words(value)).toLocaleDateString('en-NG', {
        dateStyle: 'long',
        timeZone: 'Africa/Lagos',
      });
    return {
      title: `${give ? 'Give' : 'Take away'} the ${plainWords(words(details.roleKey))} role`,
      facts: [
        ['Person', words(details.targetPrincipalId)],
        ...(give && details.effectiveFrom && details.effectiveTo
          ? [
              ['Dates', `${day(details.effectiveFrom)} to ${day(details.effectiveTo)}`] as [
                string,
                string,
              ],
            ]
          : []),
      ],
    };
  }
  if (item.actionType === 'SECURITY_SETTINGS_CHANGE')
    return {
      title: 'Change the security settings',
      facts: [
        ['App signs out after', `${String(details.appIdleMinutes)} minutes without use`],
        ['App always signs out after', `${String(details.appSessionHours)} hours`],
        ['Admin Web signs out after', `${String(details.staffIdleMinutes)} minutes without use`],
        ...(details.staffCodeBy
          ? ([
              [
                'Staff sign-in code goes by',
                { EMAIL: 'Email', SMS: 'SMS', BOTH: 'Email and SMS' }[
                  String(details.staffCodeBy)
                ] ?? words(details.staffCodeBy),
              ],
            ] as Array<[string, string]>)
          : []),
        [
          'New accounts, first 24 hours',
          details.firstDayCapEnabled === true
            ? `At most ${money(details.firstDayCapMinor)}`
            : 'No limit',
        ],
      ],
    };
  const name = words(details.displayName ?? details.name ?? details.roleKey ?? details.targetName);
  return {
    title: TITLES[item.actionType] ?? plainWords(item.actionType),
    facts: name ? [['Name', plainWords(name)]] : [],
  };
}
