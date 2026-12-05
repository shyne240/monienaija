import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

import { NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1 } from '../src/limit-catalog/nigeria-mobile-money-tier-defaults.v1';
import { SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814 } from '../src/migrations/1785753600814-SeedNigeriaMobileMoneyTierLimitDefaultsV1';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';

const cluster = isolatedKycCluster();
const adminDb = new DataSource({
  type: 'postgres',
  host: cluster.socketDirectory,
  port: cluster.port,
  username: 'kyc_synthetic',
  database: 'postgres',
  synchronize: false,
  logging: false,
});

let seededDb: DataSource | null = null;
let unseededDb: DataSource | null = null;
let seededDatabaseName: string | null = null;
let unseededDatabaseName: string | null = null;
const PROVENANCE_ENV_KEYS = [
  'NODE_ENV',
  'KYC_ISOLATED_TEST_SOCKET',
  'KYC_ISOLATED_TEST_PORT',
  'DB_HOST',
  'DB_USER',
] as const;
const previousProvenanceEnvironment = Object.fromEntries(
  PROVENANCE_ENV_KEYS.map((key) => [key, process.env[key]]),
);

async function createDisposableDatabase(): Promise<{ name: string; dataSource: DataSource }> {
  const name = `nigeria_mmo_${randomUUID().replace(/-/g, '')}`;
  await adminDb.query(`CREATE DATABASE ${name}`);
  const dataSource = new DataSource({
    type: 'postgres',
    host: cluster.socketDirectory,
    port: cluster.port,
    username: 'kyc_synthetic',
    database: name,
    synchronize: false,
    logging: false,
  });
  await dataSource.initialize();
  await assertIsolatedKycCluster(dataSource, cluster);
  return { name, dataSource };
}

describe('proposed Nigeria mobile-money default migration (disposable PostgreSQL)', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.KYC_ISOLATED_TEST_SOCKET = cluster.socketDirectory;
    process.env.KYC_ISOLATED_TEST_PORT = String(cluster.port);
    process.env.DB_HOST = cluster.socketDirectory;
    process.env.DB_USER = 'kyc_synthetic';
    await adminDb.initialize();
    await assertIsolatedKycCluster(adminDb, cluster);
  }, 180000);

  afterAll(async () => {
    try {
      if (seededDb?.isInitialized) await seededDb.destroy();
      if (unseededDb?.isInitialized) await unseededDb.destroy();
      if (seededDatabaseName) {
        await adminDb
          .query(`DROP DATABASE IF EXISTS ${seededDatabaseName} WITH (FORCE)`)
          .catch(() => undefined);
      }
      if (unseededDatabaseName) {
        await adminDb
          .query(`DROP DATABASE IF EXISTS ${unseededDatabaseName} WITH (FORCE)`)
          .catch(() => undefined);
      }
      if (adminDb.isInitialized) await adminDb.destroy();
    } finally {
      for (const key of PROVENANCE_ENV_KEYS) {
        const value = previousProvenanceEnvironment[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('seeds the proposed policy on a fresh isolated test deployment, without creating limit profiles or assignments', async () => {
    const created = await createDisposableDatabase();
    seededDatabaseName = created.name;
    seededDb = created.dataSource;

    const previousFlag = process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED;
    process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED = 'true';
    try {
      const runner = seededDb.createQueryRunner();
      try {
        await new SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814().up(runner);
      } finally {
        await runner.release();
      }
    } finally {
      if (previousFlag === undefined) delete process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED;
      else process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED = previousFlag;
    }

    const rows = await seededDb.query<
      Array<{
        template_code: string;
        version: number;
        status: string;
        jurisdiction: string;
        currency: string;
        definition: typeof NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1;
        created_by: string;
      }>
    >(
      `SELECT template_code,version,status,jurisdiction,currency,definition,created_by
         FROM nigeria_mobile_money_policy_templates`,
    );
    const seededRow = rows[0];
    if (!seededRow) throw new Error('Seeded reference template is missing');
    expect(rows).toHaveLength(1);
    expect(seededRow).toMatchObject({
      template_code: NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1.templateCode,
      version: 1,
      status: 'PROPOSED',
      jurisdiction: 'NG',
      currency: 'NGN',
      created_by: 'nigeria-mmo-proposed-reference-v1',
    });
    expect(seededRow.definition).toEqual(NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1);
    expect(seededRow.definition.tiers).toEqual([
      expect.objectContaining({
        tier: 'LEVEL_1',
        dailyCumulativeOutflowMinor: '5000000',
        cumulativeBalanceMinor: '30000000',
        balanceUnlimited: false,
      }),
      expect.objectContaining({
        tier: 'LEVEL_2',
        dailyCumulativeOutflowMinor: '20000000',
        cumulativeBalanceMinor: '50000000',
        balanceUnlimited: false,
      }),
      expect.objectContaining({
        tier: 'LEVEL_3',
        dailyCumulativeOutflowMinor: '500000000',
        cumulativeBalanceMinor: null,
        balanceUnlimited: true,
      }),
    ]);
    expect(seededRow.definition.customerWalletDebitRoutes.map((route) => route.product)).toEqual([
      'WALLET_TRANSFER',
      'WALLET_TO_BANK',
      'WALLET_TO_CASH',
    ]);

    const catalogueRows = await seededDb.query<
      Array<{
        profiles: string | null;
        rules: string | null;
        assignments: string | null;
        approved_policies: string | null;
        policy_proposals: string | null;
      }>
    >(
      `SELECT to_regclass('public.limit_profiles') AS profiles,
              to_regclass('public.limit_rules') AS rules,
              to_regclass('public.limit_assignments') AS assignments,
              to_regclass('public.institution_kyc_limit_policy_versions') AS approved_policies,
              to_regclass('public.institution_kyc_limit_policy_proposals') AS policy_proposals`,
    );
    const catalogueRow = catalogueRows[0];
    if (!catalogueRow) throw new Error('Catalogue boundary check returned no row');
    expect(catalogueRow).toEqual({
      profiles: null,
      rules: null,
      assignments: null,
      approved_policies: null,
      policy_proposals: null,
    });
  }, 120000);

  it('creates only the empty table unless the isolated test runner explicitly opts in', async () => {
    const created = await createDisposableDatabase();
    unseededDatabaseName = created.name;
    unseededDb = created.dataSource;

    const previousFlag = process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED;
    process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED = 'false';
    try {
      const runner = unseededDb.createQueryRunner();
      try {
        await new SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814().up(runner);
      } finally {
        await runner.release();
      }
    } finally {
      if (previousFlag === undefined) delete process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED;
      else process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED = previousFlag;
    }

    const rows = await unseededDb.query<Array<{ count: number }>>(
      `SELECT count(*)::int AS count FROM nigeria_mobile_money_policy_templates`,
    );
    const row = rows[0];
    if (!row) throw new Error('Unseeded reference row count is unavailable');
    expect(row.count).toBe(0);
  }, 120000);
});
