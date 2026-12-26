import { approvalWords } from '../src/components/approval-words';
import type { PrivilegedApprovalItem } from '../src/components/CommercialApprovalInbox';

const item = (over: Partial<PrivilegedApprovalItem>) =>
  ({
    id: 'a',
    resourceType: 'X',
    resourceId: 'r',
    requesterPrincipalId: 'p',
    approvedBy: null,
    approvalScope: 's',
    status: 'REQUESTED',
    requestedAt: '2026-12-26T06:00:00Z',
    expiresAt: '2026-12-27T06:00:00Z',
    approvedAt: null,
    rejectedAt: null,
    consumedAt: null,
    version: 1,
    ...over,
  }) as PrivilegedApprovalItem;
const name = (code: string) => code.toLowerCase().replace(/_/g, ' ');

describe('a change request says what it changes', () => {
  it('names the service, whose limit it is, the new amount and the amount now', () => {
    const said = approvalWords(
      item({
        actionType: 'LIMIT_RULE_UPDATE',
        policy: { requestDetails: { limitValueMinor: '25000000' } },
        changing: {
          product: 'WALLET_TO_BANK',
          dimension: 'DAILY_AMOUNT',
          limitProfileCode: 'AGENTS_STANDARD_AGENT_LIMITS',
          limitValueMinor: '20000000',
        },
      }),
      name,
    );
    expect(said.title).toBe('Change limit for wallet to bank');
    expect(said.facts).toEqual([
      ['Most in one day', '₦250,000'],
      ['Now', '₦200,000'],
      ['Applies to', 'Agents: Standard agent'],
    ]);
  });

  it('does the same for a fee', () => {
    const said = approvalWords(
      item({
        actionType: 'FEE_RULE_MODIFY',
        policy: { requestDetails: { flatFeeMinor: '2000' } },
        changing: {
          productCode: 'WALLET_TRANSFER',
          flatFeeMinor: '1000',
          customerClassCode: 'PREMIUM',
        },
      }),
      name,
    );
    expect(said.title).toBe('Change fee for wallet transfer');
    expect(said.facts).toEqual([
      ['New amount', '₦20'],
      ['Now', '₦10'],
      ['Applies to', 'Premium customers'],
    ]);
  });
});
