import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DataSource } from 'typeorm';

import {
  createEmptyIntegrationDataSource,
  destroyIntegrationDataSource,
  firstRow,
} from './support/pg-harness';

/**
 * ARENA 5 Group 3 — combined-chain verification on the consolidated sources.
 *
 * The two frozen predecessors contributed disjoint migration sets to the same combined chain: Arena 3D
 * added 0606–0614, Arena 2C added 0800–0802, Arena 5 added 0803+0804 (dual-lane financial + external-ops), and
 * the shared 152 identities are byte-identical in both freezes (verified by filesystem diff against both
 * frozen trees). Fee targeting (0506), Prembly governance (0507) and customer classes (0805) were added
 * after those historical snapshots; they must be applied during upgrade, not silently included in either
 * predecessor fixture. Re-applying history is how a ledger gets two copies of a fact, so this suite proves
 * the upgrade paths the consolidated application will actually meet, against real PostgreSQL — never against
 * a template or a mock:
 *
 *  1. upgrade from an Arena 3D database (chain applied through 0614) — the combined application must
 *     apply exactly 0506, 0507 and 0800–0807 on top of it, in order, and nothing else;
 *  2. upgrade from an Arena 2C database (chain applied through 0802) — the combined application must
 *     apply exactly 0506, 0507, 0606–0614 and then 0803–0807 on top of it, in order, and nothing else;
 *  3. a full fresh install plus idempotent replay, with the applied ledger compared identity-for-identity
 *     against the migration files on disk — 197 timestamp/name pairs, unique, head 1785753602006.
 *
 *  PR #33 appended the platform-funds bank comparisons migration (0813) after the historical sets were
 *  defined. This candidate adds the proposed-reference-only migration (0814) after it. Both identities
 *  are part of the combined chain and are applied in timestamp order on historical upgrade legs.
 *
 *  Arena 9 appended the Monnify Bank→Wallet journey (0900) and the governed return-refund ledger
 *  (0901) after 0813. They are part of the combined head, are never renumbered, and each historical
 *  upgrade leg applies them last.
 *
 * No migration is renumbered, rewritten or skipped anywhere in this suite; the only variable is which
 * subset of the real configured chain a database has already applied.
 */

const ARENA3D_ONLY = [
  'OutboxLeasesAndDeadLetters1785753600606',
  'IntegritySnapshots1785753600607',
  'EmergencyAccessReviewRequirement1785753600608',
  'FraudRiskSignals1785753600609',
  'ComplianceRegister1785753600610',
  'ComplaintsAndDisputes1785753600611',
  'MobileClientSupport1785753600612',
  'NotificationDeliveryReceipts1785753600613',
  'PrivacyAndRetention1785753600614',
] as const;

const ARENA2C_ONLY = [
  'BindWalletTransferQuotes1785753600800',
  'AgentVerifiedPhone1785753600801',
  'ExtendBeneficiaryOwnership1785753600802',
] as const;

// Arena 5 appended the dual-lane (customer/agent) A6 financial authorization migration after the
// Arena 2C range. It is part of the combined head and is never renumbered.
const ARENA5_ONLY = [
  'GeneralizeFinancialAuthorizationsForAgents1785753600803',
  'GeneralizeExternalOperationsForAgents1785753600804',
] as const;

// Added after both frozen predecessor inventories; applies first on either upgrade.
const FEE_TARGETING = 'FeeRuleTargeting1785753600506';
const PREMBLY_GOVERNANCE = 'PremblyKycCredentialGovernance1785753600507';

// Arena 1 appended the customer-class model (0805). Published identity; never renumber.
const ARENA1_ONLY = ['CreateCustomerClasses1785753600805'] as const;
const AGENT_SUBMITTER = 'AgentApplicationSubmitterAttribution1785753600809';

const HISTORY_IDENTITY = [
  'DurableInboundIdentity1785753600806',
  'CaptureCustomerFundingScope1785753600807',
] as const;

// Tier-default configuration appended 0810-0812 on the #38/#45 branch. Published identities;
// never renumber.
const TIER_DEFAULT_ONLY = [
  'CustomerTierDefaultClassMappings1785753600810',
  'LimitRuleUnlimited1785753600811',
  'CustomerRestrictionConfigurationReview1785753600812',
] as const;

// PR #33 appended platform-funds bank comparisons (0813). Published identity; never renumber.
const PLATFORM_FUNDS = ['CreatePlatformFundsBankComparisons1785753600813'] as const;
// This candidate appends an inert, non-assignable Nigeria MMO reference table at 0814.
const NIGERIA_MMO_REFERENCE = ['SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814'] as const;
const SETTLEMENT_RECONCILIATION = ['SettlementReportReconciliation1785753600910'] as const;

// Two candidates appended identities after every frozen predecessor, in timestamp order and
// without renumbering anything: Arena 9's governed Banking credential profiles (0920) and
// Arena 12's trusted address evidence + approved evidence lifetime (1000).
const CREDENTIAL_PROFILES = ['BankingCredentialProfiles1785753600920'] as const;
const ARENA12_ONLY = ['KycAddressEvidenceAndLifetime1785753601000'] as const;
// Arena 15 appended the reward-proposal outcome link (1100) after every frozen predecessor.
// PR #89 appends the shared customer daily outbound allowance after #88's 1200 migration.
const ARENA15_ONLY = ['RewardRuleProposalLinks1785753601100'] as const;
// PR #88 owns 1200; this feature's shared daily outbound allowance follows it at 1300.
const A81_ONLY = ['RevokeRuntimeAuditEventDelete1785753601200'] as const;
const SHARED_DAILY_OUTBOUND = ['SharedCustomerDailyOutboundAllowance1785753601300'] as const;
const CUSTOMER_NOTIFICATIONS = ['CustomerOneToOneNotifications1785753601301'] as const;

// ARENA 22 appended the push chain after every frozen predecessor: the destination store itself
// (1001), the notification-provider channel row (1002), installation/session binding (2000),
// authentication-session lineage (2001), pending revocations (2002), the two extra push audiences
// (2003), workforce push send previews (2004), the workforce push message event (2005) and the
// installation binding secret (2006). Published identities; never renumber.
// 1001 and 1002 sort between Arena 12's 1000 and Arena 15's 1100, so they are listed separately:
// the upgrade legs assert the exact ORDER of applied identities, not just membership.
const ARENA22_EARLY = [
  'CreatePushDeviceTokens1785753601001',
  'PushNotificationProviderChannel1785753601002',
] as const;
const ARENA22_ONLY = [
  'BindPushTokenToInstallationSession1785753602000',
  'AuthenticationSessionLineage1785753602001',
  'PushPendingRevocations1785753602002',
  'ExpandPushAppScopesAndAudiences1785753602003',
  'WorkforcePushSendPreviews1785753602004',
  'WorkforcePushMessageEvent1785753602005',
  'InstallationBindingSecret1785753602006',
] as const;

// Arena 9 appended the Monnify Bank→Wallet journey (0900) and its governed return refunds (0901).
// Published identities; never renumber.
const MONNIFY_ONLY = [
  'BankToWalletMonnifyJourney1785753600900',
  'BankToWalletReturnRefunds1785753600901',
] as const;

// Arena 10 appended the settlement-report reconciliation (0910) after both Banking
// identities. The combined head is the newest published identity.
// This branch's additive bank identity/saving pair (1400/1401) between the push chain and 1301.
const BANK_IDENTITY_PAIR = [
  'BankRecipientIdentityAndSavingPreference1785753601400',
  'ValidateBankRecipientIdentity1785753601401',
] as const;

const COMBINED_HEAD_TIMESTAMP = 1785753602006;
const COMBINED_HEAD_NAME = 'InstallationBindingSecret1785753602006';

interface MigrationFile {
  timestamp: number;
  name: string;
}

function filesystemMigrations(): MigrationFile[] {
  return readdirSync(join(__dirname, '../src/migrations'))
    .filter((f) => /^\d{13}-.+\.ts$/.test(f))
    .map((f) => {
      const timestamp = Number(f.slice(0, 13));
      // Class name in this repository is `<Name><timestamp>`; the filename prefixes the timestamp.
      const name = `${f.slice(14, -'.ts'.length)}${String(timestamp)}`;
      return { timestamp, name };
    })
    .sort((a, b) => a.timestamp - b.timestamp);
}

async function appliedLedger(ds: DataSource): Promise<Array<{ timestamp: number; name: string }>> {
  const rows: Array<{ timestamp: string; name: string }> = await ds.query(
    `SELECT timestamp::text AS timestamp, name FROM typeorm_migrations ORDER BY timestamp ASC, name ASC`,
  );
  return rows.map((row) => ({ timestamp: Number(row.timestamp), name: row.name }));
}

async function expectLedgerMatchesFilesystem(ds: DataSource): Promise<void> {
  const onDisk = filesystemMigrations();
  expect(onDisk).toHaveLength(197);
  const applied = await appliedLedger(ds);
  expect(applied).toHaveLength(onDisk.length);
  expect(applied).toEqual([...onDisk].sort((a, b) => a.timestamp - b.timestamp));
  // Uniqueness is load-bearing: the ledger must record each identity exactly once.
  expect(new Set(applied.map((m) => m.timestamp)).size).toBe(applied.length);
  expect(new Set(applied.map((m) => m.name)).size).toBe(applied.length);
  expect(applied[applied.length - 1]!.timestamp).toBe(COMBINED_HEAD_TIMESTAMP);
  expect(applied[applied.length - 1]!.name).toBe(COMBINED_HEAD_NAME);
}

async function migrationNames(ds: DataSource): Promise<string[]> {
  return (await appliedLedger(ds)).map((row) => row.name);
}

describe('ARENA 5 combined migration chain (real PostgreSQL)', () => {
  it('contains the 197 identities from both frozen predecessors and later migration additions', () => {
    // 152 common + 9 Arena 3D + 3 Arena 2C + 2 Arena 5 + 0506 + 0507 + 0805 + 0806 + 0807
    // + 0809 (Agent submitter attribution) + 0810-0812 (tier defaults) + 0813 (Platform Funds)
    // + 0814 (proposed Nigeria MMO reference) + 0900-0901 (Banking) + 0910 (reconciliation)
    // + 0920 (credential profiles) + 1000 (trusted address evidence) + 1100 (Rewards)
    // + 1200 (#88 audit-delete revocation) + 1300 (shared daily outbound allowance)
    // + 1301 (Customer 360 one-to-one notifications) + the nine ARENA22 push identities
    // (1001, 1002, 2000-2006) + this branch's bank identity/saving pair (1400, 1401) = 197.
    const onDisk = filesystemMigrations();
    expect(onDisk).toHaveLength(197);
    const names = onDisk.map((m) => m.name);
    for (const name of [
      FEE_TARGETING,
      PREMBLY_GOVERNANCE,
      ...ARENA3D_ONLY,
      ...ARENA2C_ONLY,
      ...ARENA5_ONLY,
      ...ARENA1_ONLY,
      ...HISTORY_IDENTITY,
      AGENT_SUBMITTER,
      ...TIER_DEFAULT_ONLY,
      ...PLATFORM_FUNDS,
      ...NIGERIA_MMO_REFERENCE,
      ...MONNIFY_ONLY,
      ...SETTLEMENT_RECONCILIATION,
      ...CREDENTIAL_PROFILES,
      ...ARENA12_ONLY,
      ...ARENA22_EARLY,
      ...ARENA15_ONLY,
      ...A81_ONLY,
      ...SHARED_DAILY_OUTBOUND,
      ...CUSTOMER_NOTIFICATIONS,
      ...BANK_IDENTITY_PAIR,
      ...ARENA22_ONLY,
    ]) {
      expect(names).toContain(name);
    }
    // Disjoint contribution sets: the stages share nothing they each added.
    const threeD = new Set<string>(ARENA3D_ONLY);
    expect(ARENA2C_ONLY.filter((name) => threeD.has(name))).toEqual([]);
    expect(ARENA5_ONLY.filter((name) => threeD.has(name))).toEqual([]);
    expect(ARENA1_ONLY.filter((name) => threeD.has(name))).toEqual([]);
    expect(
      ARENA5_ONLY.filter((name) => (ARENA2C_ONLY as readonly string[]).includes(name)),
    ).toEqual([]);
    expect(
      ARENA1_ONLY.filter(
        (name) =>
          (ARENA5_ONLY as readonly string[]).includes(name) ||
          (ARENA2C_ONLY as readonly string[]).includes(name) ||
          (name as string) === FEE_TARGETING,
      ),
    ).toEqual([]);
    expect(onDisk[onDisk.length - 1]!.name).toBe(COMBINED_HEAD_NAME);
  });

  it('upgrades an Arena 3D database to the combined head by applying the later migrations through 2006', async () => {
    const ds = await createEmptyIntegrationDataSource('ar5up3d');
    try {
      await ds.initialize();
      const all = [...ds.migrations];
      ds.migrations.splice(
        0,
        ds.migrations.length,
        ...all.filter((m) => {
          const name = m.name ?? '';
          return !(
            [
              FEE_TARGETING,
              PREMBLY_GOVERNANCE,
              ...ARENA2C_ONLY,
              ...ARENA5_ONLY,
              ...ARENA1_ONLY,
              ...HISTORY_IDENTITY,
              AGENT_SUBMITTER,
              ...TIER_DEFAULT_ONLY,
              ...PLATFORM_FUNDS,
              ...NIGERIA_MMO_REFERENCE,
              ...MONNIFY_ONLY,
              ...SETTLEMENT_RECONCILIATION,
              ...CREDENTIAL_PROFILES,
              ...ARENA12_ONLY,
              ...ARENA22_EARLY,
              ...ARENA15_ONLY,
              ...A81_ONLY,
              ...SHARED_DAILY_OUTBOUND,
              ...CUSTOMER_NOTIFICATIONS,
              ...BANK_IDENTITY_PAIR,
              ...ARENA22_ONLY,
            ] as readonly string[]
          ).includes(name);
        }),
      );
      const firstLeg = await ds.runMigrations({ transaction: 'all' });
      expect(firstLeg).toHaveLength(161); // 152 shared identities + the nine 3D additions.
      const historicalNames = await migrationNames(ds);
      expect(historicalNames).toContain(ARENA3D_ONLY[ARENA3D_ONLY.length - 1]);
      for (const name of [
        FEE_TARGETING,
        PREMBLY_GOVERNANCE,
        ...ARENA2C_ONLY,
        ...ARENA5_ONLY,
        ...ARENA1_ONLY,
        ...HISTORY_IDENTITY,
        AGENT_SUBMITTER,
        ...TIER_DEFAULT_ONLY,
        ...PLATFORM_FUNDS,
        ...NIGERIA_MMO_REFERENCE,
        ...MONNIFY_ONLY,
        ...SETTLEMENT_RECONCILIATION,
        ...CREDENTIAL_PROFILES,
        ...ARENA12_ONLY,
        ...ARENA22_EARLY,
        ...ARENA15_ONLY,
        ...A81_ONLY,
        ...SHARED_DAILY_OUTBOUND,
        ...CUSTOMER_NOTIFICATIONS,
        ...BANK_IDENTITY_PAIR,
        ...ARENA22_ONLY,
      ]) {
        expect(historicalNames).not.toContain(name);
      }

      // Now hand the database the combined application, exactly as the consolidated deployment would.
      ds.migrations.splice(0, ds.migrations.length, ...all);
      const secondLeg = await ds.runMigrations({ transaction: 'all' });
      expect(secondLeg.map((m) => m.name)).toEqual([
        FEE_TARGETING,
        PREMBLY_GOVERNANCE,
        ...ARENA2C_ONLY,
        ...ARENA5_ONLY,
        ...ARENA1_ONLY,
        ...HISTORY_IDENTITY,
        AGENT_SUBMITTER,
        ...TIER_DEFAULT_ONLY,
        ...PLATFORM_FUNDS,
        ...NIGERIA_MMO_REFERENCE,
        ...MONNIFY_ONLY,
        ...SETTLEMENT_RECONCILIATION,
        ...CREDENTIAL_PROFILES,
        ...ARENA12_ONLY,
        ...ARENA22_EARLY,
        ...ARENA15_ONLY,
        ...A81_ONLY,
        ...SHARED_DAILY_OUTBOUND,
        ...CUSTOMER_NOTIFICATIONS,
        ...BANK_IDENTITY_PAIR,
        ...ARENA22_ONLY,
      ]);

      // Idempotent replay: nothing remains pending and nothing is re-applied.
      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
      await expectLedgerMatchesFilesystem(ds);

      // 2C's beneficiary-ownership migration must have extended the 3D-era ownership table, not replaced it.
      const ownerships = await ds.query<Array<{ count: string }>>(
        `SELECT count(*)::text AS count FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name IN ('beneficiary_ownerships','customer_beneficiaries')`,
      );
      expect(firstRow(ownerships, 'beneficiary table count').count).toBe('2');
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 180_000);

  it('upgrades an Arena 2C database to the combined head by applying the later migrations through 2006', async () => {
    const ds = await createEmptyIntegrationDataSource('ar5up2c');
    try {
      await ds.initialize();
      const all = [...ds.migrations];
      ds.migrations.splice(
        0,
        ds.migrations.length,
        ...all.filter((m) => {
          const name = m.name ?? '';
          return !(
            [
              FEE_TARGETING,
              PREMBLY_GOVERNANCE,
              ...ARENA3D_ONLY,
              ...ARENA5_ONLY,
              ...ARENA1_ONLY,
              ...HISTORY_IDENTITY,
              AGENT_SUBMITTER,
              ...TIER_DEFAULT_ONLY,
              ...PLATFORM_FUNDS,
              ...NIGERIA_MMO_REFERENCE,
              ...MONNIFY_ONLY,
              ...SETTLEMENT_RECONCILIATION,
              ...CREDENTIAL_PROFILES,
              ...ARENA12_ONLY,
              ...ARENA22_EARLY,
              ...ARENA15_ONLY,
              ...A81_ONLY,
              ...SHARED_DAILY_OUTBOUND,
              ...CUSTOMER_NOTIFICATIONS,
              ...BANK_IDENTITY_PAIR,
              ...ARENA22_ONLY,
            ] as readonly string[]
          ).includes(name);
        }),
      );
      const firstLeg = await ds.runMigrations({ transaction: 'all' });
      expect(firstLeg).toHaveLength(155); // 152 shared identities + the three 2C additions.
      const historicalNames = await migrationNames(ds);
      expect(historicalNames).toContain(ARENA2C_ONLY[ARENA2C_ONLY.length - 1]);
      for (const name of [
        FEE_TARGETING,
        PREMBLY_GOVERNANCE,
        ...ARENA3D_ONLY,
        ...ARENA5_ONLY,
        ...ARENA1_ONLY,
        ...HISTORY_IDENTITY,
        AGENT_SUBMITTER,
        ...TIER_DEFAULT_ONLY,
        ...PLATFORM_FUNDS,
        ...NIGERIA_MMO_REFERENCE,
        ...MONNIFY_ONLY,
        ...SETTLEMENT_RECONCILIATION,
        ...CREDENTIAL_PROFILES,
        ...ARENA12_ONLY,
        ...ARENA22_EARLY,
        ...ARENA15_ONLY,
        ...A81_ONLY,
        ...SHARED_DAILY_OUTBOUND,
        ...CUSTOMER_NOTIFICATIONS,
        ...BANK_IDENTITY_PAIR,
        ...ARENA22_ONLY,
      ]) {
        expect(historicalNames).not.toContain(name);
      }

      ds.migrations.splice(0, ds.migrations.length, ...all);
      const secondLeg = await ds.runMigrations({ transaction: 'all' });
      expect(secondLeg.map((m) => m.name)).toEqual([
        FEE_TARGETING,
        PREMBLY_GOVERNANCE,
        ...ARENA3D_ONLY,
        ...ARENA5_ONLY,
        ...ARENA1_ONLY,
        ...HISTORY_IDENTITY,
        AGENT_SUBMITTER,
        ...TIER_DEFAULT_ONLY,
        ...PLATFORM_FUNDS,
        ...NIGERIA_MMO_REFERENCE,
        ...MONNIFY_ONLY,
        ...SETTLEMENT_RECONCILIATION,
        ...CREDENTIAL_PROFILES,
        ...ARENA12_ONLY,
        ...ARENA22_EARLY,
        ...ARENA15_ONLY,
        ...A81_ONLY,
        ...SHARED_DAILY_OUTBOUND,
        ...CUSTOMER_NOTIFICATIONS,
        ...BANK_IDENTITY_PAIR,
        ...ARENA22_ONLY,
      ]);

      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
      await expectLedgerMatchesFilesystem(ds);

      // The 2C head migration (beneficiary ownership extension) must survive the 3D-set upgrade untouched.
      const columns = await ds.query<Array<{ column_name: string }>>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'beneficiary_ownerships'`,
      );
      expect(columns.length).toBeGreaterThan(0);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 180_000);

  it('fresh install from an empty database applies the full 197-identity chain exactly once; replay applies nothing', async () => {
    const ds = await createEmptyIntegrationDataSource('ar5fresh');
    try {
      await ds.initialize();
      const executed = await ds.runMigrations({ transaction: 'all' });
      expect(executed).toHaveLength(197);
      await expect(ds.showMigrations()).resolves.toBe(false);
      await expect(ds.runMigrations({ transaction: 'all' })).resolves.toEqual([]);
      await expectLedgerMatchesFilesystem(ds);
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 180_000);
});
