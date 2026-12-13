import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DataSource } from 'typeorm';
import {
  NOTIFICATION_DEFAULTS_V1,
  NOTIFICATION_SECURITY_DEFAULTS_V1,
} from '../src/notification/notification-defaults-v1';
import { NOTIFICATION_ADDITIONAL_DEFAULTS_V2 } from '../src/notification/notification-defaults-v2';

import {
  createEmptyIntegrationDataSource,
  destroyIntegrationDataSource,
  firstRow,
} from './support/pg-harness';

/**
 * Real-PostgreSQL migration-chain coverage.
 *
 * Executes the complete migration chain against a genuinely empty database. This is the
 * suite that would have caught the duplicate-unique-index defect in migrations 031-038 and
 * the foreign-keys-onto-non-unique-column defect in migrations 043/044, both of which are
 * invisible to unit tests.
 */
describe('migration chain (real PostgreSQL)', () => {
  let dataSource: DataSource;
  // V1-TEST-01: the exact migration count is derived from the filesystem rather than
  // hardcoded. A literal number here goes stale every time a migration is added (it has
  // already drifted twice — 67→80→81 — purely from normal feature work, with no defect in
  // the migration chain itself each time). Counting `src/migrations/*.ts` directly proves
  // the same invariant this suite actually cares about — "every migration that exists is
  // discovered, runs exactly once, and nothing is silently dropped" — without requiring a
  // manual bump on every new migration file.
  const expectedMigrations = readdirSync(join(__dirname, '../src/migrations')).filter((f) =>
    f.endsWith('.ts'),
  ).length;

  beforeAll(async () => {
    dataSource = await createEmptyIntegrationDataSource('migchain');
    await dataSource.initialize();
  }, 120000);

  it('the filesystem migration count is sane (guards against the glob silently matching nothing)', () => {
    expect(expectedMigrations).toBeGreaterThan(70);
  });

  afterAll(async () => {
    if (dataSource) await destroyIntegrationDataSource(dataSource);
  }, 60000);

  it('starts from a genuinely empty database', async () => {
    const rows: Array<{ tablename: string }> = await dataSource.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    expect(rows).toHaveLength(0);
  });

  it('executes every migration from empty in a single atomic chain', async () => {
    const executed = await dataSource.runMigrations({ transaction: 'all' });
    expect(executed).toHaveLength(expectedMigrations);
  });

  it('leaves zero pending migrations', async () => {
    await expect(dataSource.showMigrations()).resolves.toBe(false);
  });

  it('records exactly the discovered migrations in the ledger', async () => {
    const rows: Array<{ count: string }> = await dataSource.query(
      'SELECT count(*)::text AS count FROM typeorm_migrations',
    );
    expect(Number(firstRow(rows, 'migration ledger count').count)).toBe(expectedMigrations);
    expect(dataSource.migrations).toHaveLength(expectedMigrations);
  });

  it('seeds the notification registry during the real migration, including locked SECURITY rows', async () => {
    const counts: Array<{
      templates: number;
      configurations: number;
      security_locked: number;
      security_templates: number;
    }> = await dataSource.query(`
      SELECT (SELECT count(*)::int FROM notification_templates) AS templates,
             (SELECT count(*)::int FROM notification_event_configurations) AS configurations,
             (SELECT count(*)::int FROM notification_event_configurations WHERE delivery_class='SECURITY' AND is_locked) AS security_locked,
             (SELECT count(*)::int FROM notification_templates t JOIN notification_event_configurations c
                 ON c.event_type=t.event_type AND c.channel=t.channel WHERE c.delivery_class='SECURITY') AS security_templates`);
    const ordinary = NOTIFICATION_DEFAULTS_V1.length + NOTIFICATION_ADDITIONAL_DEFAULTS_V2.length;
    // ARENA 22 adds a PUSH channel row and a PUSH template for every ordinary event (both seeded
    // DISABLED), plus the workforce-push event with its own EVENT control row, PUSH row and one
    // template. Security events deliberately gain no push row, which is why their multipliers are
    // unchanged and `security_templates` stays 0 — an OTP must never be pushable.
    expect(counts[0]).toEqual({
      templates: ordinary * 3 + 2,
      configurations: ordinary * 4 + NOTIFICATION_SECURITY_DEFAULTS_V1.length * 2 + 4,
      security_locked: NOTIFICATION_SECURITY_DEFAULTS_V1.length * 2,
      security_templates: 0,
    });
  });

  it('creates every foreign key in a validated state', async () => {
    const unvalidated: Array<{ conname: string }> = await dataSource.query(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND NOT convalidated`,
    );
    expect(unvalidated).toEqual([]);
    const counts: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM pg_constraint WHERE contype = 'f'`,
    );
    expect(Number(firstRow(counts, 'foreign key count').count)).toBeGreaterThan(100);
  });

  it('declares no duplicate relation names between constraints and indexes', async () => {
    const duplicates: Array<{ relname: string }> = await dataSource.query(
      `SELECT relname FROM pg_class WHERE relkind = 'i' GROUP BY relname HAVING count(*) > 1`,
    );
    expect(duplicates).toEqual([]);
  });

  describe('B2 API consumer identity (migration 043)', () => {
    it('constrains consumer_id uniquely so its foreign keys are creatable', async () => {
      const rows: Array<{ contype: string }> = await dataSource.query(
        `SELECT contype FROM pg_constraint
          WHERE conrelid = 'b2_api_consumer'::regclass
            AND conname = 'uq_b2_api_consumer_consumer_id'`,
      );
      expect(rows).toEqual([{ contype: 'u' }]);
    });

    it('keeps all three declared foreign keys pointing at consumer_id', async () => {
      const rows: Array<{ conname: string }> = await dataSource.query(
        `SELECT conname FROM pg_constraint
          WHERE contype = 'f' AND confrelid = 'b2_api_consumer'::regclass
          ORDER BY conname`,
      );
      expect(rows.map((r) => r.conname)).toEqual([
        'fk_b2_api_credential_consumer',
        'fk_b2_api_quota_consumer',
        'fk_b2_rate_limit_consumer',
      ]);
    });

    it('quotes the reserved word "window" in b2_api_quota', async () => {
      const rows: Array<{ column_name: string }> = await dataSource.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'b2_api_quota' AND column_name = 'window'`,
      );
      expect(rows).toHaveLength(1);
      await expect(
        dataSource.query(`SELECT "window" FROM b2_api_quota WHERE false`),
      ).resolves.toEqual([]);
    });
  });

  describe('B2 webhook identity (migration 044)', () => {
    it('constrains registration_id uniquely so its foreign key is creatable', async () => {
      const rows: Array<{ contype: string }> = await dataSource.query(
        `SELECT contype FROM pg_constraint
          WHERE conrelid = 'b2_webhook_registration'::regclass
            AND conname = 'uq_b2_webhook_registration_registration_id'`,
      );
      expect(rows).toEqual([{ contype: 'u' }]);
    });

    it('keeps the delivery foreign key pointing at registration_id', async () => {
      const rows: Array<{ conname: string }> = await dataSource.query(
        `SELECT conname FROM pg_constraint
          WHERE contype = 'f' AND confrelid = 'b2_webhook_registration'::regclass`,
      );
      expect(rows.map((r) => r.conname)).toEqual(['fk_b2_webhook_delivery_registration']);
    });
  });

  describe('A5 transfer accounting unit (migration 001/023)', () => {
    it('exposes the column in snake_case only', async () => {
      const rows: Array<{ column_name: string }> = await dataSource.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'transfers' AND lower(column_name) = 'accounting_unit'`,
      );
      expect(rows).toEqual([{ column_name: 'accounting_unit' }]);
    });

    it('has no camelCase counterpart that the entity could drift onto', async () => {
      const rows: Array<{ column_name: string }> = await dataSource.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'transfers' AND column_name = 'accountingUnit'`,
      );
      expect(rows).toEqual([]);
    });
  });

  describe('A6T08 settlement posting constraint (migration 029)', () => {
    it('permits the reversal reference only once status is REVERSED', async () => {
      const defs: Array<{ def: string }> = await dataSource.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname = 'chk_external_settlements_posted_journal'`,
      );
      const { def } = firstRow(defs, 'A6T08 posted-journal constraint');
      expect(def).toContain("'REVERSED'");
      expect(def).toContain('reversal_journal_id IS NOT NULL');
      expect(def).toContain('reversal_journal_id IS NULL');
    });
  });

  it('keeps the TypeORM entity metadata consistent with the migrated schema', async () => {
    const missing: string[] = [];
    for (const meta of dataSource.entityMetadatas) {
      const rows: Array<{ table_name: string }> = await dataSource.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = $1`,
        [meta.tableName],
      );
      if (!rows.length) {
        missing.push(meta.tableName);
        continue;
      }
      for (const column of meta.columns) {
        const col: Array<{ column_name: string }> = await dataSource.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
          [meta.tableName, column.databaseName],
        );
        if (!col.length) missing.push(`${meta.tableName}.${column.databaseName}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

/** Exercise upgrade from real pre-118 data, not just fresh installation. */
describe('governed wallet ownership migration with historical data (real PostgreSQL)', () => {
  type HistoricalWallet = {
    id: string;
    customer_id: string;
    owner_class: string;
    [column: string]: unknown;
  };
  async function pre118(
    label: string,
  ): Promise<{ ds: DataSource; migrations: DataSource['migrations'] }> {
    const ds = await createEmptyIntegrationDataSource(label);
    await ds.initialize();
    const migrations = ds.migrations.slice();
    ds.migrations.splice(
      0,
      ds.migrations.length,
      ...migrations.filter((m) => Number(m.name?.slice(-13)) < 1785753600118),
    );
    expect(
      ds.migrations.some((m) => m.name === 'GovernedWalletOwnershipResolution1785753600118'),
    ).toBe(false);
    await ds.runMigrations({ transaction: 'all' });
    return { ds, migrations };
  }

  async function insertHistorical(ds: DataSource, owner: string, suffix: string): Promise<string> {
    const ledgerId = randomUUID();
    const walletId = randomUUID();
    await ds.query(
      `INSERT INTO ledger_accounts (id, code, name, account_type, normal_balance, currency)
       VALUES ($1,$2,'historical test','LIABILITY','CREDIT','NGN')`,
      [ledgerId, `HIST_${suffix}_${randomUUID().slice(0, 8)}`],
    );
    await ds.query(
      `INSERT INTO wallet_accounts (id, customer_id, currency, status, ledger_account_id)
       VALUES ($1,$2,'NGN','ACTIVE',$3)`,
      [walletId, owner, ledgerId],
    );
    return walletId;
  }

  it('canonicalises an unambiguous historical reference in place without resolving ownership', async () => {
    const { ds, migrations } = await pre118('wallet_hist_a');
    try {
      const original = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';
      const id = await insertHistorical(ds, original, 'A');
      const before = await ds.query<HistoricalWallet[]>(
        'SELECT * FROM wallet_accounts WHERE id=$1',
        [id],
      );
      ds.migrations.splice(
        0,
        ds.migrations.length,
        ...migrations.filter((m) => Number(m.name?.slice(-13)) <= 1785753600118),
      );
      const executed = await ds.runMigrations({ transaction: 'all' });
      expect(executed.map((m) => m.name)).toEqual([
        'GovernedWalletOwnershipResolution1785753600118',
      ]);
      const after = await ds.query<HistoricalWallet[]>(
        'SELECT * FROM wallet_accounts WHERE id=$1',
        [id],
      );
      expect(after).toHaveLength(1);
      expect(after[0]).toEqual({ ...before[0], customer_id: original.toLowerCase() });
      expect(after[0]!.owner_class).toBe('REVIEW');
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 120000);

  it('rejects historical canonical collisions atomically without merging or deleting wallets', async () => {
    const { ds, migrations } = await pre118('wallet_hist_b');
    try {
      const first = await insertHistorical(ds, 'AAAAAAAA-1111-4111-8111-111111111111', 'B1');
      const second = await insertHistorical(ds, 'aaaaaaaa-1111-4111-8111-111111111111', 'B2');
      const before = await ds.query<HistoricalWallet[]>(
        'SELECT * FROM wallet_accounts WHERE id = ANY($1::uuid[]) ORDER BY id',
        [[first, second]],
      );
      ds.migrations.splice(
        0,
        ds.migrations.length,
        ...migrations.filter((m) => Number(m.name?.slice(-13)) <= 1785753600118),
      );
      // With the pre-existing case-sensitive unique constraint, canonicalisation itself can
      // fail before 118's later explicit duplicate diagnostic. Either way the chain is atomic.
      await expect(ds.runMigrations({ transaction: 'all' })).rejects.toThrow(
        /duplicate key|canonical wallet ownership collisions/i,
      );
      const after = await ds.query<HistoricalWallet[]>(
        'SELECT * FROM wallet_accounts WHERE id = ANY($1::uuid[]) ORDER BY id',
        [[first, second]],
      );
      expect(after).toEqual(before);
      expect(after).toHaveLength(2);
      expect(after.map((r: { owner_class: string }) => r.owner_class)).toEqual([
        'REVIEW',
        'REVIEW',
      ]);
      const ledger = await ds.query<Array<{ name: string }>>(
        `SELECT name FROM typeorm_migrations WHERE timestamp='1785753600118'`,
      );
      expect(ledger).toHaveLength(0);
      const objects = await ds.query<Array<{ registry: string | null }>>(
        `SELECT to_regclass('public.wallet_system_owners') AS registry`,
      );
      expect(objects[0]!.registry).toBeNull();
    } finally {
      await destroyIntegrationDataSource(ds);
    }
  }, 120000);
});

describe('institution 0400 historical upgrade (real PostgreSQL)', () => {
  it('applies 0500 after 0400 and reserves pre-existing approvals without inventing executions', async () => {
    const db = await createEmptyIntegrationDataSource('inst0400up');
    try {
      await db.initialize();
      const all = [...db.migrations];
      db.migrations.splice(
        0,
        db.migrations.length,
        ...all.filter((m) => Number(m.name?.slice(-13)) <= 1785753600400),
      );
      await db.runMigrations({ transaction: 'all' });
      const historicalId = randomUUID();
      const pendingId = randomUUID();
      const institutionId = randomUUID();
      await db.query(
        `INSERT INTO financial_institutions (id,reference,code,legal_name,institution_type,created_by)
        VALUES ($1,'HIST-001','HIST_001','Historical Institution','PARTNER','fixture')`,
        [institutionId],
      );
      await db.query(
        `INSERT INTO privileged_action_approvals
        (id,action_type,resource_type,resource_id,action_fingerprint,approval_scope,requester_principal_id,reason,status,requested_at,expires_at)
        VALUES ($1,'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE','FINANCIAL_INSTITUTION',$3,$4,'fixture','maker','historical','CONSUMED',now(),now()+interval '1 day'),
               ($2,'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE','FINANCIAL_INSTITUTION',$3,$4,'fixture','maker','pending','REQUESTED',now(),now()+interval '1 day')`,
        [historicalId, pendingId, institutionId, 'a'.repeat(64)],
      );
      db.migrations.splice(0, db.migrations.length, ...all);
      const executed = await db.runMigrations({ transaction: 'all' });
      expect(executed.map((m) => m.name)).toEqual([
        'CreateInstitutionalFinancialOwnership1785753600401',
        // Arena 4's customer credential recovery is a lower-numbered migration inside the
        // institutional range, so the historical upgrade must apply it in timestamp order before the
        // governance chain.
        'CreateCustomerCredentialRecoveryChallenges1785753600402',
        'InstitutionGovernanceExecutionIntegrity1785753600500',
        'ProtectedAuthorityBoundary1785753600501',
        'ProtectedAuthorityInstitutionalOwnership1785753600502',
        'CashOutInstitutionalScope1785753600503',
        'InstitutionKycTierLimitGovernance1785753600504',
        'KycIdentityRevisionAndEvidenceRead1785753600505',
        'FeeRuleTargeting1785753600506',
        // Prembly governance was added after the 0506 fee migration and before the banking range.
        'PremblyKycCredentialGovernance1785753600507',
        // ARENA 3D banking chain. Contiguous and inside the reserved 0600-0699 range; the historical
        // upgrade must apply them after the KYC governance chain, which is what timestamp order does.
        'BankingProviderGovernance1785753600600',
        'BankingOperationRecords1785753600601',
        'BankingReconciliation1785753600602',
        'BankingDispatchLeases1785753600603',
        'BankingFeeBinding1785753600604',
        'CreateInstitutionAgentFloatFunding1785753600605',
        'OutboxLeasesAndDeadLetters1785753600606',
        'IntegritySnapshots1785753600607',
        'EmergencyAccessReviewRequirement1785753600608',
        'FraudRiskSignals1785753600609',
        'ComplianceRegister1785753600610',
        'ComplaintsAndDisputes1785753600611',
        'MobileClientSupport1785753600612',
        'NotificationDeliveryReceipts1785753600613',
        'PrivacyAndRetention1785753600614',
        'BindWalletTransferQuotes1785753600800',
        'AgentVerifiedPhone1785753600801',
        'ExtendBeneficiaryOwnership1785753600802',
        'GeneralizeFinancialAuthorizationsForAgents1785753600803',
        'GeneralizeExternalOperationsForAgents1785753600804',
        'CreateCustomerClasses1785753600805',
        'DurableInboundIdentity1785753600806',
        'CaptureCustomerFundingScope1785753600807',
        'AgentApplicationSubmitterAttribution1785753600809',
        'CustomerTierDefaultClassMappings1785753600810',
        'LimitRuleUnlimited1785753600811',
        'CustomerRestrictionConfigurationReview1785753600812',
        'CreatePlatformFundsBankComparisons1785753600813',
        // Proposed Nigeria MMO defaults are stored in a non-enforcing reference table only.
        'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814',
        'BankToWalletMonnifyJourney1785753600900',
        'BankToWalletReturnRefunds1785753600901',
        'SettlementReportReconciliation1785753600910',
        'BankingCredentialProfiles1785753600920',
        'KycAddressEvidenceAndLifetime1785753601000',
        // ARENA 22 push destinations and their provider channel row.
        'CreatePushDeviceTokens1785753601001',
        'PushNotificationProviderChannel1785753601002',
        'RewardRuleProposalLinks1785753601100',
        'RevokeRuntimeAuditEventDelete1785753601200',
        'SharedCustomerDailyOutboundAllowance1785753601300',
        'CustomerOneToOneNotifications1785753601301',
        // This branch's additive bank identity/saving pair, then ARENA 22's installation/session
        // binding and the workforce push chain.
        'BankRecipientIdentityAndSavingPreference1785753601400',
        'ValidateBankRecipientIdentity1785753601401',
        'BindPushTokenToInstallationSession1785753602000',
        'AuthenticationSessionLineage1785753602001',
        'PushPendingRevocations1785753602002',
        'ExpandPushAppScopesAndAudiences1785753602003',
        'WorkforcePushSendPreviews1785753602004',
        'WorkforcePushMessageEvent1785753602005',
        'InstallationBindingSecret1785753602006',
      ]);
      const boundary = await db.query<
        Array<{ decisions: string | null; consumptions: string | null; guarded: boolean }>
      >(
        `SELECT to_regclass('protected_authority.checker_decisions')::text AS decisions,
                to_regclass('protected_authority.approval_consumptions')::text AS consumptions,
                EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname='privileged_action_approval_authority_guard'
                    AND NOT tgisinternal) AS guarded`,
      );
      expect(boundary[0]!.decisions).toBe('protected_authority.checker_decisions');
      expect(boundary[0]!.consumptions).toBe('protected_authority.approval_consumptions');
      expect(boundary[0]!.guarded).toBe(true);
      const rows = await db.query<
        Array<{ approval_id: string; legacy_reserved: boolean; result_snapshot: unknown }>
      >(
        'SELECT approval_id, legacy_reserved, result_snapshot FROM governed_institution_lifecycle_executions ORDER BY approval_id',
      );
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.legacy_reserved && r.result_snapshot === null)).toBe(true);
      expect(rows.map((r) => r.approval_id).sort()).toEqual([historicalId, pendingId].sort());
      expect(await db.showMigrations()).toBe(false);
    } finally {
      await destroyIntegrationDataSource(db);
    }
  }, 180_000);
});
