import {
  describeTerms,
  describeWindow,
  formatMinor,
  isOpenProposal,
  parseProposalList,
  proposalStatusCopy,
  type RewardProposal,
} from '../src/screens/authenticated/reward-proposal-contract';

const id = '5b0b0d7e-1e1f-4f3c-9d55-2c1a9b7e4c10';
const ruleId = 'e4a807e5-298a-48af-90f0-a93e51c1a342';

const terms = {
  productCode: 'P2P_TRANSFER',
  productName: null,
  currency: 'NGN',
  beneficiaryType: 'CUSTOMER',
  rewardType: 'CASHBACK',
  calculationModel: 'PERCENTAGE_MAX',
  calculationBasis: 'PRINCIPAL',
  flatRewardMinor: null,
  percentageBps: 50,
  minimumRewardMinor: null,
  maximumRewardMinor: '20000',
  customerKycLevel: 'LEVEL_2',
  campaignCode: null,
  effectiveFrom: '2026-12-04T18:02:00.000Z',
  effectiveTo: null,
  priority: 0,
  isActive: true,
};

const proposal = {
  approvalId: id,
  actionType: 'REWARD_RULE_CREATE',
  lifecycle: 'APPROVED_NOT_APPLIED',
  status: 'APPROVED',
  change: 'CREATE',
  reason: 'Q4 customer cashback pilot',
  requestedAt: '2026-12-04T18:03:15.726Z',
  expiresAt: '2026-12-04T18:18:15.726Z',
  approvedAt: '2026-12-04T18:04:13.020Z',
  consumedAt: null,
  terms,
  savedRule: null,
  canApply: true,
  execution: {
    path: `/internal/reward-rules/changes/${id}/execute-create`,
    payload: { reason: 'Q4 customer cashback pilot', productCode: 'P2P_TRANSFER' },
  },
};

const list = (items: unknown[]) => ({
  scope: 'own',
  generatedAt: '2026-12-04T18:05:00.000Z',
  items,
});

describe('reward proposal contract', () => {
  it('accepts the documented list shape and keeps the exact saved rule', () => {
    const parsed = parseProposalList(
      list([
        {
          ...proposal,
          lifecycle: 'APPLIED',
          status: 'CONSUMED',
          savedRule: { id: ruleId, version: 3 },
        },
      ]),
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.items[0].savedRule).toEqual({ id: ruleId, version: 3 });
  });

  it('refuses an execution payload the caller claims not to be able to apply', () => {
    expect(parseProposalList(list([{ ...proposal, canApply: false }]))).toBeNull();
    expect(parseProposalList(list([{ ...proposal, execution: null }]))).toBeNull();
  });

  it('refuses an execution path for a different resource family', () => {
    expect(
      parseProposalList(
        list([
          {
            ...proposal,
            execution: { path: `/internal/fee-rules/changes/${id}/execute-create`, payload: {} },
          },
        ]),
      ),
    ).toBeNull();
  });

  it('refuses unknown lifecycles instead of guessing a status', () => {
    expect(parseProposalList(list([{ ...proposal, lifecycle: 'PENDING' }]))).toBeNull();
  });

  it('states plainly that applying configures only, for every lifecycle', () => {
    const expectations: Array<[string, string, string]> = [
      ['AWAITING_APPROVAL', 'Awaiting independent approval', 'No reward rule exists yet'],
      ['APPROVED_NOT_APPLIED', 'Approved — awaiting application', 'Applying saves the rule'],
      ['APPLIED', 'Applied — rule saved', 'does not earn, credit or pay any reward'],
      ['REJECTED', 'Rejected', 'No rule was saved'],
      ['EXPIRED', 'Expired before application', 'Nothing was saved'],
    ];
    for (const [lifecycle, label, phrase] of expectations) {
      const copy = proposalStatusCopy({
        ...(proposal as unknown as RewardProposal),
        lifecycle: lifecycle as RewardProposal['lifecycle'],
      });
      expect(copy.label).toBe(label);
      expect(copy.detail).toContain(phrase);
    }
  });

  it('describes amounts in currency and basis points in percent, without inventing a symbol', () => {
    expect(formatMinor('20000', 'NGN')).toContain('200');
    expect(formatMinor('20000', null)).toBe('200.00 (20000 minor)');
    expect(formatMinor('abc', 'NGN')).toBeNull();
    expect(describeTerms(terms)).toContain('0.5% of principal');
    expect(describeTerms(terms)).toContain('capped at');
    expect(describeTerms(terms)).toContain('KYC LEVEL_2');
    expect(describeWindow(terms)).toContain('UTC');
  });

  it('treats approved-but-unapplied as open work and applied as history', () => {
    expect(isOpenProposal(proposal as unknown as RewardProposal)).toBe(true);
    expect(
      isOpenProposal({ ...(proposal as unknown as RewardProposal), lifecycle: 'APPLIED' }),
    ).toBe(false);
  });
});
