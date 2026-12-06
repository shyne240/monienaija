/**
 * Migration resolution on real disposable PostgreSQL for the live integration tip plus PR #83.
 *
 * The integration branch tip has 183 timestamped identities through the shared outbound
 * allowance (1200) and no Nigeria reference migration. PR #83 contributes 0814. Their verified
 * union must have 184 distinct timestamp/name identities, sorted by timestamp:
 *
 *   ... 0810, 0811, 0812, 0813, 0814, 0900, 0901, 0910, 0920, 1000, 1100, 1200
 *
 * This suite proves that a fresh install executes that whole chain in order, that the current
 * integration-tip schema needs only the missing 0814 migration, and that the older pre-#50 0813
 * fixture still upgrades without renumbering any recorded identity. The shared outbound
 * allowance (1200) is the last identity on the combined tree, even though the PR's 0814 timestamp
 * is applied on top of it when upgrading a database that already recorded the later migrations.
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
const SHARED_DAILY_OUTBOUND = 'SharedCustomerDailyOutboundAllowance1785753601200';
const LIVE_INTEGRATION_HEAD = SHARED_DAILY_OUTBOUND;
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
  REWARD_PROPOSAL_LINKS,
  SHARED_DAILY_OUTBOUND,
] as const;
const PRE_50_APPENDED = [...TIER_DEFAULTS, ...AFTER_0813] as const;

const LIVE_INTEGRATION_SCHEMA_SIZE = 183;
const PRE_50_SCHEMA_SIZE = 173;
const COMBINED_SCHEMA_SIZE = 184;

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

describe('combined integration + Nigeria policy + Rewards migration chain (real PostgreSQL)', () => {
  it('contains all identities once in timestamp order, with 0814 before Banking and the shared allowance at the head', () => {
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
    expect(byName.get(SHARED_DAILY_OUTBOUND)).toBe(1785753601200);

    const platformFundsTimestamp = byName.get(PLATFORM_FUNDS)!;
    const referenceTimestamp = byName.get(NIGERIA_MMO_REFERENCE)!;
    for (const name of TIER_DEFAULTS) {
      expect(byName.get(name)!).toBeLessThan(platformFundsTimestamp);
    }
    expect(platformFundsTimestamp).toBeLessThan(referenceTimestamp);
    expect(referenceTimestamp).toBeLessThan(byName.get(BANKING)!);
    expect(onDisk.map((migration) => migration.timestamp)).toEqual(
      [...onDisk.map((migration) => migration.timestamp)].sort((left, right) => left - right),
    );
    expect(new Set(onDisk.map((migration) => migration.timestamp)).size).toBe(onDisk.length);
    expect(new Set(onDisk.map((migration) => migration.name)).size).toBe(onDisk.length);

    // Exact descending tail: 1200, 1100, 1000, 0920, 0910, 0901, 0900, 0814, 0813.
    expect(onDisk.at(-1)!.name).toBe(SHARED_DAILY_OUTBOUND);
    expect(onDisk.at(-2)!.name).toBe(REWARD_PROPOSAL_LINKS);
    expect(onDisk.at(-3)!.name).toBe(ADDRESS_EVIDENCE);
    expect(onDisk.at(-4)!.name).toBe(CREDENTIAL_PROFILES);
    expect(onDisk.at(-5)!.name).toBe(RECONCILIATION);
    expect(onDisk.at(-6)!.name).toBe(RETURN_REFUNDS);
    expect(onDisk.at(-7)!.name).toBe(BANKING);
    expect(onDisk.at(-8)!.name).toBe(NIGERIA_MMO_REFERENCE);
    expect(onDisk.at(-9)!.name).toBe(PLATFORM_FUNDS);
  });

  it('fresh PostgreSQL applies all 184 identities in order, including Rewards 1100 and shared allowance 1200; replay is a no-op', async () => {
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
      expect(applied.at(-9)!.name).toBe(PLATFORM_FUNDS);
      expect(applied.at(-8)!.name).toBe(NIGERIA_MMO_REFERENCE);
      expect(applied.at(-7)!.name).toBe(BANKING);
      expect(applied.at(-1)!.timestamp).toBe(1785753601200);
      expect(applied.at(-1)!.name).toBe(SHARED_DAILY_OUTBOUND);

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

  it('upgrades the live integration tip (183 identities through shared allowance 1200) by applying only Nigeria 0814', async () => {
    const ds = await createEmptyIntegrationDataSource('bankreconlive');
    try {
      await ds.initialize();
      const full = [...ds.migrations];
      withoutMigrations(ds, [NIGERIA_MMO_REFERENCE]);
      await ds.runMigrations({ transaction: 'all' });

      const before = await appliedLedger(ds);
      expect(before).toHaveLength(LIVE_INTEGRATION_SCHEMA_SIZE);
      expect(before.at(-1)!.name).toBe(LIVE_INTEGRATION_HEAD);
      expect(before).toEqual(
        filesystemMigrations().filter((migration) => migration.name !== NIGERIA_MMO_REFERENCE),
      );

      // Applying a timestamp that belongs before 0900/1100/1200 to this existing ledger is intentional:
      // TypeORM recognizes the new identity by name; the persisted ledger remains chronologically
      // ordered, and every previously applied migration is preserved unchanged.
      ds.migrations.splice(0, ds.migrations.length, ...full);
      const upgraded = await ds.runMigrations({ transaction: 'all' });
      expect(upgraded.map((migration) => migration.name)).toEqual([NIGERIA_MMO_REFERENCE]);
      const after = await appliedLedger(ds);
      expect(after).toEqual(filesystemMigrations());
      expect(after).toHaveLength(COMBINED_SCHEMA_SIZE);
      expect(after.at(-1)!.name).toBe(LIVE_INTEGRATION_HEAD);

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
      expect(after.at(-9)!.name).toBe(PLATFORM_FUNDS);
      expect(after.at(-8)!.name).toBe(NIGERIA_MMO_REFERENCE);
      expect(after.at(-1)!.name).toBe(SHARED_DAILY_OUTBOUND);
      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 300_000);
});
