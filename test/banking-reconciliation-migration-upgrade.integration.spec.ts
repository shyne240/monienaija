/**
 * Migration resolution on real disposable PostgreSQL for the integration tip plus PR #89.
 *
 * PR #88 owns timestamp 1200 for the runtime audit-delete revocation. This feature's shared
 * outbound allowance is appended at 1300. A fresh tree must apply both in timestamp order; an
 * integration-tip database that already has #88 must preserve that identity and apply the missing
 * PR #89 migrations without renumbering or replaying existing rows.
 *
 * This suite also verifies the pre-#50 0813 fixture still upgrades to the complete tree without
 * renumbering any recorded identity.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DataSource } from 'typeorm';

import {
  createEmptyIntegrationDataSource,
  destroyIntegrationDataSource,
} from './support/pg-harness';

const TIER_DEFAULTS = [
  'CustomerTierDefaultClassMappings1785753600810',
  'LimitRuleUnlimited1785753600811',
  'CustomerRestrictionConfigurationReview1785753600812',
] as const;
const PLATFORM_FUNDS = 'CreatePlatformFundsBankComparisons1785753600813';
const NIGERIA_MMO_REFERENCE = 'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814';
const BANKING = 'BankToWalletMonnifyJourney1785753600900';
const RETURN_REFUNDS = 'BankToWalletReturnRefunds1785753600901';
const RECONCILIATION = 'SettlementReportReconciliation1785753600910';
const CREDENTIAL_PROFILES = 'BankingCredentialProfiles1785753600920';
const ADDRESS_EVIDENCE = 'KycAddressEvidenceAndLifetime1785753601000';
const REWARD_PROPOSAL_LINKS = 'RewardRuleProposalLinks1785753601100';
const AUDIT_DELETE_REVOCATION = 'RevokeRuntimeAuditEventDelete1785753601200';
const SHARED_DAILY_OUTBOUND = 'SharedCustomerDailyOutboundAllowance1785753601300';
const CUSTOMER_NOTIFICATIONS = 'CustomerOneToOneNotifications1785753601301';
// ARENA 22 appended the push chain: 1001 and 1002 sort between 1000 and 1100; 2000-2006 follow
// 1301. Published identities; never renumber.
const PUSH_DESTINATIONS = 'CreatePushDeviceTokens1785753601001';
const PUSH_PROVIDER_CHANNEL = 'PushNotificationProviderChannel1785753601002';
const ARENA22_PUSH = [
  'BindPushTokenToInstallationSession1785753602000',
  'AuthenticationSessionLineage1785753602001',
  'PushPendingRevocations1785753602002',
  'ExpandPushAppScopesAndAudiences1785753602003',
  'WorkforcePushSendPreviews1785753602004',
  'WorkforcePushMessageEvent1785753602005',
  'InstallationBindingSecret1785753602006',
] as const;
const ARENA22_HEAD = ARENA22_PUSH[ARENA22_PUSH.length - 1]!;
const COMBINED_HEAD = ARENA22_HEAD;
const LEGACY_INTEGRATION_HEAD = PLATFORM_FUNDS;
const BANKING_AND_RECONCILIATION = [
  BANKING,
  RETURN_REFUNDS,
  RECONCILIATION,
  CREDENTIAL_PROFILES,
] as const;
const AFTER_0813 = [
  NIGERIA_MMO_REFERENCE,
  ...BANKING_AND_RECONCILIATION,
  ADDRESS_EVIDENCE,
  PUSH_DESTINATIONS,
  PUSH_PROVIDER_CHANNEL,
  REWARD_PROPOSAL_LINKS,
  AUDIT_DELETE_REVOCATION,
  SHARED_DAILY_OUTBOUND,
  CUSTOMER_NOTIFICATIONS,
  'BankRecipientIdentityAndSavingPreference1785753601400',
  'ValidateBankRecipientIdentity1785753601401',
  ...ARENA22_PUSH,
] as const;
const PRE_50_APPENDED = [...TIER_DEFAULTS, ...AFTER_0813] as const;

const LIVE_INTEGRATION_SCHEMA_SIZE = 183;
const PRE_50_SCHEMA_SIZE = 173;
const COMBINED_SCHEMA_SIZE = 197;

interface MigrationFile {
  timestamp: number;
  name: string;
}

function filesystemMigrations(): MigrationFile[] {
  return readdirSync(join(__dirname, '../src/migrations'))
    .filter((file) => /^\d{13}-.+\.ts$/.test(file))
    .map((file) => {
      const timestamp = Number(file.slice(0, 13));
      // Class name in this repository is `<Name><timestamp>`; the filename prefixes the timestamp.
      const name = `${file.slice(14, -'.ts'.length)}${String(timestamp)}`;
      return { timestamp, name };
    })
    .sort((left, right) => left.timestamp - right.timestamp);
}

async function appliedLedger(ds: DataSource): Promise<MigrationFile[]> {
  const rows: Array<{ timestamp: string; name: string }> = await ds.query(
    `SELECT timestamp::text AS timestamp, name FROM typeorm_migrations ORDER BY timestamp ASC, name ASC`,
  );
  return rows.map((row) => ({ timestamp: Number(row.timestamp), name: row.name }));
}

/** Restrict the data source to the identities a database already applied before this work. */
function withoutMigrations(ds: DataSource, excluded: readonly string[]): void {
  ds.migrations.splice(
    0,
    ds.migrations.length,
    ...ds.migrations.filter((migration) => !excluded.includes(migration.name ?? '')),
  );
}

async function expectSharedDailyOutboundSchema(ds: DataSource): Promise<void> {
  const columns: Array<{ table_name: string; column_name: string }> = await ds.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN ('limit_usages','limit_reservations')
        AND column_name='policy_scope'
      ORDER BY table_name`,
  );
  expect(columns).toEqual([
    { table_name: 'limit_reservations', column_name: 'policy_scope' },
    { table_name: 'limit_usages', column_name: 'policy_scope' },
  ]);

  const indexes: Array<{ indexname: string; indexdef: string }> = await ds.query(
    `SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname='public'
        AND indexname IN (
          'uq_limit_usages_window',
          'uq_limit_usages_policy_scope_window',
          'idx_limit_reservations_policy_scope'
        )
      ORDER BY indexname`,
  );
  expect(indexes.map((index) => index.indexname)).toEqual([
    'idx_limit_reservations_policy_scope',
    'uq_limit_usages_policy_scope_window',
    'uq_limit_usages_window',
  ]);
  const byName = new Map(indexes.map((index) => [index.indexname, index.indexdef]));
  expect(byName.get('uq_limit_usages_window')).toMatch(/WHERE .*policy_scope IS NULL/i);
  expect(byName.get('uq_limit_usages_policy_scope_window')).toMatch(
    /WHERE .*policy_scope IS NOT NULL/i,
  );
}

describe('combined integration + Nigeria policy + Rewards migration chain (real PostgreSQL)', () => {
  it('contains all identities once in timestamp order, with 0814 before Banking and Customer 360 notifications at the head', () => {
    const onDisk = filesystemMigrations();
    const byName = new Map(onDisk.map((migration) => [migration.name, migration.timestamp]));
    expect(onDisk).toHaveLength(COMBINED_SCHEMA_SIZE);
    expect(byName.get(TIER_DEFAULTS[0])).toBe(1785753600810);
    expect(byName.get(TIER_DEFAULTS[1])).toBe(1785753600811);
    expect(byName.get(TIER_DEFAULTS[2])).toBe(1785753600812);
    expect(byName.get(PLATFORM_FUNDS)).toBe(1785753600813);
    expect(byName.get(NIGERIA_MMO_REFERENCE)).toBe(1785753600814);
    expect(byName.get(BANKING)).toBe(1785753600900);
    expect(byName.get(RETURN_REFUNDS)).toBe(1785753600901);
    expect(byName.get(RECONCILIATION)).toBe(1785753600910);
    expect(byName.get(CREDENTIAL_PROFILES)).toBe(1785753600920);
    expect(byName.get(ADDRESS_EVIDENCE)).toBe(1785753601000);
    expect(byName.get(REWARD_PROPOSAL_LINKS)).toBe(1785753601100);
    expect(byName.get(AUDIT_DELETE_REVOCATION)).toBe(1785753601200);
    expect(byName.get(SHARED_DAILY_OUTBOUND)).toBe(1785753601300);
    expect(byName.get(CUSTOMER_NOTIFICATIONS)).toBe(1785753601301);

    const platformFundsTimestamp = byName.get(PLATFORM_FUNDS)!;
    const referenceTimestamp = byName.get(NIGERIA_MMO_REFERENCE)!;
    for (const name of TIER_DEFAULTS) {
      expect(byName.get(name)!).toBeLessThan(platformFundsTimestamp);
    }
    expect(platformFundsTimestamp).toBeLessThan(referenceTimestamp);
    expect(referenceTimestamp).toBeLessThan(byName.get(BANKING)!);
    expect(byName.get(REWARD_PROPOSAL_LINKS)!).toBeLessThan(byName.get(AUDIT_DELETE_REVOCATION)!);
    expect(byName.get(AUDIT_DELETE_REVOCATION)!).toBeLessThan(byName.get(SHARED_DAILY_OUTBOUND)!);
    expect(byName.get(SHARED_DAILY_OUTBOUND)!).toBeLessThan(byName.get(CUSTOMER_NOTIFICATIONS)!);
    expect(onDisk.map((migration) => migration.timestamp)).toEqual(
      [...onDisk.map((migration) => migration.timestamp)].sort((left, right) => left - right),
    );
    expect(new Set(onDisk.map((migration) => migration.timestamp)).size).toBe(onDisk.length);
    expect(new Set(onDisk.map((migration) => migration.name)).size).toBe(onDisk.length);

    // Exact descending tail: 2006..2000 (ARENA22 push), 1301, 1300, #88 1200, 1100, 1002, 1001,
    // 1000, 0920, 0910, 0901, 0900, 0814, 0813.
    expect(onDisk.at(-1)!.name).toBe(ARENA22_HEAD);
    [...ARENA22_PUSH].reverse().forEach((name, index) => {
      expect(onDisk.at(-(1 + index))!.name).toBe(name);
    });
    expect(onDisk.at(-8)!.name).toBe('ValidateBankRecipientIdentity1785753601401');
    expect(onDisk.at(-9)!.name).toBe('BankRecipientIdentityAndSavingPreference1785753601400');
    expect(onDisk.at(-10)!.name).toBe(CUSTOMER_NOTIFICATIONS);
    expect(onDisk.at(-11)!.name).toBe(SHARED_DAILY_OUTBOUND);
    expect(onDisk.at(-12)!.name).toBe(AUDIT_DELETE_REVOCATION);
    expect(onDisk.at(-13)!.name).toBe(REWARD_PROPOSAL_LINKS);
    expect(onDisk.at(-14)!.name).toBe(PUSH_PROVIDER_CHANNEL);
    expect(onDisk.at(-15)!.name).toBe(PUSH_DESTINATIONS);
    expect(onDisk.at(-16)!.name).toBe(ADDRESS_EVIDENCE);
    expect(onDisk.at(-17)!.name).toBe(CREDENTIAL_PROFILES);
    expect(onDisk.at(-18)!.name).toBe(RECONCILIATION);
    expect(onDisk.at(-19)!.name).toBe(RETURN_REFUNDS);
    expect(onDisk.at(-20)!.name).toBe(BANKING);
    expect(onDisk.at(-21)!.name).toBe(NIGERIA_MMO_REFERENCE);
    expect(onDisk.at(-22)!.name).toBe(PLATFORM_FUNDS);
  });

  it('fresh PostgreSQL applies all 197 identities in order, including the ARENA22 push chain at 2006; replay is a no-op', async () => {
    const onDisk = filesystemMigrations();
    const ds = await createEmptyIntegrationDataSource('bankreconfresh');
    try {
      await ds.initialize();
      const executed = await ds.runMigrations({ transaction: 'all' });
      expect(executed.map((migration) => migration.name)).toEqual(
        onDisk.map((migration) => migration.name),
      );
      const applied = await appliedLedger(ds);
      expect(applied).toEqual(onDisk);
      expect(applied.at(-22)!.name).toBe(PLATFORM_FUNDS);
      expect(applied.at(-21)!.name).toBe(NIGERIA_MMO_REFERENCE);
      expect(applied.at(-20)!.name).toBe(BANKING);
      expect(applied.at(-12)!.timestamp).toBe(1785753601200);
      expect(applied.at(-12)!.name).toBe(AUDIT_DELETE_REVOCATION);
      expect(applied.at(-11)!.timestamp).toBe(1785753601300);
      expect(applied.at(-11)!.name).toBe(SHARED_DAILY_OUTBOUND);
      expect(applied.at(-1)!.timestamp).toBe(1785753602006);
      expect(applied.at(-1)!.name).toBe(COMBINED_HEAD);

      const tables = await ds.query<Array<{ table_name: string }>>(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema='public'
            AND table_name IN ('nigeria_mobile_money_policy_templates','reward_rule_proposal_links')`,
      );
      expect(tables.map((row) => row.table_name).sort()).toEqual([
        'nigeria_mobile_money_policy_templates',
        'reward_rule_proposal_links',
      ]);
      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
      expect(await appliedLedger(ds)).toEqual(onDisk);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 300_000);

  it('upgrades an integration-tip database that already has #88 by applying only the missing later migrations', async () => {
    const ds = await createEmptyIntegrationDataSource('bankrecon88');
    try {
      await ds.initialize();
      const full = [...ds.migrations];
      withoutMigrations(ds, [
        NIGERIA_MMO_REFERENCE,
        PUSH_DESTINATIONS,
        PUSH_PROVIDER_CHANNEL,
        SHARED_DAILY_OUTBOUND,
        CUSTOMER_NOTIFICATIONS,
        'BankRecipientIdentityAndSavingPreference1785753601400',
        'ValidateBankRecipientIdentity1785753601401',
        ...ARENA22_PUSH,
      ]);
      await ds.runMigrations({ transaction: 'all' });

      const before = await appliedLedger(ds);
      expect(before).toHaveLength(LIVE_INTEGRATION_SCHEMA_SIZE);
      expect(before.at(-1)).toEqual({
        timestamp: 1785753601200,
        name: AUDIT_DELETE_REVOCATION,
      });
      expect(before.some((migration) => migration.name === SHARED_DAILY_OUTBOUND)).toBe(false);
      expect(before).toEqual(
        filesystemMigrations().filter(
          (migration) =>
            ![
              NIGERIA_MMO_REFERENCE,
              PUSH_DESTINATIONS,
              PUSH_PROVIDER_CHANNEL,
              SHARED_DAILY_OUTBOUND,
              CUSTOMER_NOTIFICATIONS,
              'BankRecipientIdentityAndSavingPreference1785753601400',
              'ValidateBankRecipientIdentity1785753601401',
              ...ARENA22_PUSH,
            ].includes(migration.name),
        ),
      );

      // This is the live #88 ledger: its 1200 revocation is already recorded. The missing 0814,
      // 1001/1002, 1300, 1301 and the 2000-2006 push identities are inserted in timestamp order
      // without rewriting applied rows.
      ds.migrations.splice(0, ds.migrations.length, ...full);
      const upgraded = await ds.runMigrations({ transaction: 'all' });
      expect(upgraded.map((migration) => migration.name)).toEqual([
        NIGERIA_MMO_REFERENCE,
        PUSH_DESTINATIONS,
        PUSH_PROVIDER_CHANNEL,
        SHARED_DAILY_OUTBOUND,
        CUSTOMER_NOTIFICATIONS,
        'BankRecipientIdentityAndSavingPreference1785753601400',
        'ValidateBankRecipientIdentity1785753601401',
        ...ARENA22_PUSH,
      ]);
      const after = await appliedLedger(ds);
      expect(after).toEqual(filesystemMigrations());
      expect(after).toHaveLength(COMBINED_SCHEMA_SIZE);
      expect(after.at(-12)).toEqual({
        timestamp: 1785753601200,
        name: AUDIT_DELETE_REVOCATION,
      });
      expect(after.at(-11)).toEqual({
        timestamp: 1785753601300,
        name: SHARED_DAILY_OUTBOUND,
      });
      expect(after.at(-10)).toEqual({
        timestamp: 1785753601301,
        name: CUSTOMER_NOTIFICATIONS,
      });
      expect(after.at(-9)).toEqual({
        timestamp: 1785753601400,
        name: 'BankRecipientIdentityAndSavingPreference1785753601400',
      });
      expect(after.at(-8)).toEqual({
        timestamp: 1785753601401,
        name: 'ValidateBankRecipientIdentity1785753601401',
      });
      expect(after.at(-1)).toEqual({ timestamp: 1785753602006, name: ARENA22_HEAD });
      await expectSharedDailyOutboundSchema(ds);

      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
      expect(await appliedLedger(ds)).toEqual(after);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 300_000);

  it('upgrades a pre-#50 0813 fixture by adding the missing tier defaults, Nigeria policy and later migrations in timestamp order', async () => {
    const ds = await createEmptyIntegrationDataSource('bankreconlegacy');
    try {
      await ds.initialize();
      const full = [...ds.migrations];
      withoutMigrations(ds, PRE_50_APPENDED);
      await ds.runMigrations({ transaction: 'all' });
      const before = await appliedLedger(ds);
      expect(before).toHaveLength(PRE_50_SCHEMA_SIZE);
      expect(before.at(-1)!.name).toBe(LEGACY_INTEGRATION_HEAD);

      ds.migrations.splice(0, ds.migrations.length, ...full);
      const upgraded = await ds.runMigrations({ transaction: 'all' });
      expect(upgraded.map((migration) => migration.name)).toEqual([...PRE_50_APPENDED]);

      const after = await appliedLedger(ds);
      expect(after).toHaveLength(COMBINED_SCHEMA_SIZE);
      for (const migration of before) {
        expect(after.filter((row) => row.name === migration.name)).toEqual([migration]);
      }
      expect(after).toEqual(filesystemMigrations());
      expect(after.at(-22)!.name).toBe(PLATFORM_FUNDS);
      expect(after.at(-21)!.name).toBe(NIGERIA_MMO_REFERENCE);
      expect(after.at(-15)!.name).toBe(PUSH_DESTINATIONS);
      expect(after.at(-14)!.name).toBe(PUSH_PROVIDER_CHANNEL);
      expect(after.at(-12)!.name).toBe(AUDIT_DELETE_REVOCATION);
      expect(after.at(-11)!.name).toBe(SHARED_DAILY_OUTBOUND);
      expect(after.at(-10)!.name).toBe(CUSTOMER_NOTIFICATIONS);
      expect(after.at(-9)!.name).toBe('BankRecipientIdentityAndSavingPreference1785753601400');
      expect(after.at(-8)!.name).toBe('ValidateBankRecipientIdentity1785753601401');
      expect(after.at(-1)!.name).toBe(ARENA22_HEAD);
      await expectSharedDailyOutboundSchema(ds);
      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 300_000);
});
