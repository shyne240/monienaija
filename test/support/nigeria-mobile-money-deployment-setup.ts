import type { DataSource, EntityManager } from 'typeorm';

import { NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1 } from '../../src/limit-catalog/nigeria-mobile-money-tier-defaults.v1';
import { assertIsolatedKycCluster, type IsolatedKycCluster } from './kyc-isolated-cluster';

const SETUP_ACTOR = 'arena14-nigeria-mmo-deployment-setup';

type SetupProfile = { tier: string; code: string; name: string };

async function counts(manager: EntityManager) {
  // The shared-counter migration adds an internal SYSTEM profile, not an operator deployment profile.
  const rows = await manager.query<Array<Record<string, number>>>(
    `SELECT
       (SELECT count(*)::int FROM limit_profiles WHERE kind <> 'SYSTEM') AS profiles,
       (SELECT count(*)::int FROM limit_rules) AS rules,
       (SELECT count(*)::int FROM limit_assignments) AS assignments,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_heads) AS policy_heads,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_proposals) AS proposals,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_versions) AS versions`,
  );
  return rows[0];
}

/**
 * Deployment-time fixture for the positive Arena 14 browser path. This seeds only the three
 * active/configured synthetic profiles and their product/currency rules, inside the exact
 * marker-guarded socket-only disposable PostgreSQL cluster. It is not a production migration or
 * a staff workflow: the reference-template migration remains inert, and this setup creates no
 * assignment, institution policy, approval, or enforcement activation.
 */
export async function seedNigeriaMobileMoneyDeploymentProfiles(
  dataSource: DataSource,
  cluster: IsolatedKycCluster,
): Promise<{
  profiles: SetupProfile[];
  ruleEffectiveFrom: string;
  profileCount: number;
  ruleCount: number;
}> {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.ARENA14_NIGERIA_MMO_PROFILE_SEED_ENABLED !== 'true' ||
    process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED !== 'false'
  ) {
    throw new Error(
      'Nigeria MMO profile deployment setup requires the explicit isolated-test seed opt-in and enforcement off',
    );
  }
  await assertIsolatedKycCluster(dataSource, cluster);

  const templateRows = await dataSource.query<
    Array<{ template_code: string; status: string; jurisdiction: string; currency: string }>
  >(
    `SELECT template_code,status,jurisdiction,currency
       FROM nigeria_mobile_money_policy_templates ORDER BY template_code`,
  );
  if (
    templateRows.length !== 1 ||
    templateRows[0]?.template_code !== NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1.templateCode ||
    templateRows[0]?.status !== 'PROPOSED' ||
    templateRows[0]?.jurisdiction !== 'NG' ||
    templateRows[0]?.currency !== 'NGN'
  ) {
    throw new Error(
      'The disposable Nigeria deployment does not contain the expected proposed reference template',
    );
  }

  const before = await counts(dataSource.manager);
  if (
    !before ||
    before.profiles !== 0 ||
    before.rules !== 0 ||
    before.assignments !== 0 ||
    before.policy_heads !== 0 ||
    before.proposals !== 0 ||
    before.versions !== 0
  ) {
    throw new Error('Nigeria MMO deployment setup requires a fresh profile/policy catalogue');
  }

  const ruleEffectiveFrom = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const profiles: SetupProfile[] = NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1.tiers.map((tier) => {
    const tierNumber = tier.tier.slice(-1);
    return {
      tier: tier.tier,
      code: `NG_MMO_TIER_${tierNumber}_DISPOSABLE_V1`,
      name: `Nigeria mobile-money ${tier.label} · proposed fixture`,
    };
  });

  await dataSource.transaction(async (manager) => {
    for (const [index, tier] of NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1.tiers.entries()) {
      const profile = profiles[index];
      if (!profile) throw new Error(`Missing deployment profile for ${tier.tier}`);
      await manager.query(
        `INSERT INTO limit_profiles
          (code,name,description,kind,status,enabled,configuration_status,created_by,updated_by,version)
         VALUES($1,$2,$3,'CUSTOMER','ACTIVE',true,'CONFIGURED',$4,$4,1)`,
        [
          profile.code,
          profile.name,
          'Disposable deployment-set profile corresponding to a proposed reference tier; not production approval.',
          SETUP_ACTOR,
        ],
      );

      const rules = [
        {
          direction: 'OUTGOING',
          dimension: 'DAILY_AMOUNT',
          limitValueMinor: tier.dailyCumulativeOutflowMinor,
          isUnlimited: false,
        },
        {
          direction: 'INCOMING',
          dimension: 'WALLET_BALANCE_MAX',
          limitValueMinor: tier.cumulativeBalanceMinor,
          isUnlimited: tier.balanceUnlimited,
        },
      ];
      for (const rule of rules) {
        await manager.query(
          `INSERT INTO limit_rules
            (limit_profile_code,product,direction,channel,currency,dimension,limit_value_minor,
             limit_value_count,is_unlimited,version,effective_from,effective_to,is_active,priority,
             created_by,updated_by)
           VALUES($1,'WALLET_TRANSFER',$2,NULL,'NGN',$3,$4,NULL,$5,1,$6,NULL,true,0,$7,$7)`,
          [
            profile.code,
            rule.direction,
            rule.dimension,
            rule.limitValueMinor,
            rule.isUnlimited,
            ruleEffectiveFrom,
            SETUP_ACTOR,
          ],
        );
      }
    }
  });

  const after = await counts(dataSource.manager);
  if (
    !after ||
    after.profiles !== 3 ||
    after.rules !== 6 ||
    after.assignments !== 0 ||
    after.policy_heads !== 0 ||
    after.proposals !== 0 ||
    after.versions !== 0
  ) {
    throw new Error(
      'Nigeria MMO deployment setup did not produce exactly three profiles and six rules',
    );
  }

  return { profiles, ruleEffectiveFrom, profileCount: after.profiles, ruleCount: after.rules };
}
