import type { EntityManager, DataSource } from 'typeorm';

import { CustomerLimitViewService } from './customer-limit-view.service';
import { StaffCustomerLimitViewService } from './staff-customer-limit-view.service';

const customerId = 'dc112e82-df56-41d7-8fca-156ead8823f2';
const institutionId = '9a576df3-36c2-49e2-85f2-f3ac776543de';
const now = new Date('2026-12-04T10:00:00.000Z');

describe('StaffCustomerLimitViewService', () => {
  it('keeps KYC-tier profiles scoped to the product mapping that selected them', async () => {
    const rules = [
      rule('BASE_PROFILE', 'WALLET_TRANSFER', '10000'),
      rule('TIER_TRANSFER', 'WALLET_TRANSFER', '8000'),
      rule('TIER_CASH', 'WALLET_TO_CASH', '2000'),
      // A shared profile can contain rules for more than one product. This row must not
      // affect WALLET_TRANSFER because TIER_CASH is mapped only to WALLET_TO_CASH.
      rule('TIER_CASH', 'WALLET_TRANSFER', '1000'),
    ];
    const manager = {
      query: jest.fn((sql: string, parameters: unknown[] = []) => {
        if (sql.includes('FROM customers')) return [{ id: customerId }];
        if (sql.includes('FROM wallet_accounts')) return [{ institution_id: institutionId }];
        if (sql.includes('FROM limit_rules')) {
          const profileCodes = parameters[0] as string[];
          const productKeys = parameters[1] as string[];
          return rules.filter(
            (candidate) =>
              profileCodes.includes(candidate.limit_profile_code) &&
              productKeys.includes(candidate.product),
          );
        }
        throw new Error(`Unexpected query in test: ${sql}`);
      }),
    } as unknown as EntityManager;
    const dataSource = {
      transaction: jest.fn((work: (entityManager: EntityManager) => Promise<unknown>) =>
        work(manager),
      ),
    } as unknown as DataSource;
    const assignmentResolver = {
      resolve: jest.fn().mockResolvedValue({ limitProfileCode: 'BASE_PROFILE' }),
    };
    const tierPolicies = {
      enforcementEnabled: true,
      resolveWithManager: jest.fn((_manager: EntityManager, input: { product: string }) => {
        if (input.product === 'WALLET_TRANSFER') {
          return {
            mapping: { disposition: 'PROFILE', profileCode: 'TIER_TRANSFER' },
          };
        }
        if (input.product === 'WALLET_TO_CASH') {
          return { mapping: { disposition: 'PROFILE', profileCode: 'TIER_CASH' } };
        }
        return { mapping: { disposition: 'NOT_APPLICABLE', profileCode: null } };
      }),
    };
    const customerEligibility = { require: jest.fn().mockResolvedValue('LEVEL_1') };
    const limitEnforcement = {
      isSharedCustomerDailyOutboundRequired: jest.fn().mockReturnValue(false),
    };
    const customerLimits = new CustomerLimitViewService(dataSource, assignmentResolver as never);
    const service = new StaffCustomerLimitViewService(
      dataSource,
      assignmentResolver as never,
      customerLimits,
      limitEnforcement as never,
      undefined,
      tierPolicies as never,
      customerEligibility as never,
    );

    const result = await service.getCustomerAllowance(customerId, 'NGN', now);
    const walletTransfer = result.products.find((product) => product.product === 'WALLET_TRANSFER');

    expect(walletTransfer?.perTransactionMaxMinor).toBe('8000');
    expect(result.profileResolution).toEqual({
      assignmentProfileResolved: true,
      tierPolicyStatus: 'TIER_POLICY_ENFORCED',
    });
  });
});

function rule(profileCode: string, product: string, limitMinor: string) {
  return {
    id: `${profileCode}-${product}`,
    limit_profile_code: profileCode,
    product,
    direction: 'OUTGOING',
    channel: null,
    currency: 'NGN',
    dimension: 'MAX_AMOUNT_PER_TX',
    limit_value_minor: limitMinor,
    limit_value_count: null,
    is_unlimited: false,
    effective_from: '2026-12-01T00:00:00.000Z',
    effective_to: null,
    is_active: true,
    priority: 0,
    created_at: '2026-12-01T00:00:00.000Z',
  };
}
