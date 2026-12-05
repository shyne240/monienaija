import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { MigrationInterface, QueryRunner } from 'typeorm';

import {
  NIGERIA_MOBILE_MONEY_DEFAULTS_CREATED_BY,
  NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1,
} from '../limit-catalog/nigeria-mobile-money-tier-defaults.v1';

const TABLE = 'nigeria_mobile_money_policy_templates';
const TEST_SEED_FLAG = 'NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED';
const ISOLATED_MARKER = '.kyc-isolated-disposable-cluster';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function assertDisposableTestCluster(queryRunner: QueryRunner): Promise<void> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error(`${TEST_SEED_FLAG} may only seed when NODE_ENV=test`);
  }
  const socket = process.env.KYC_ISOLATED_TEST_SOCKET;
  if (
    !socket ||
    !isAbsolute(socket) ||
    resolve(socket) !== socket ||
    !socket.split('/').pop()?.startsWith('socket')
  ) {
    throw new Error('Proposed Nigeria mobile-money defaults require the isolated KYC socket path');
  }
  const runDirectory = resolve(socket, '..');
  const markerPath = resolve(runDirectory, ISOLATED_MARKER);
  const manifestPath = resolve(runDirectory, 'cluster.json');
  if (!existsSync(markerPath) || !existsSync(manifestPath)) {
    throw new Error(
      'Proposed Nigeria mobile-money defaults require the runner-created disposable-cluster marker and manifest',
    );
  }
  if (resolve(process.env.DB_HOST ?? '') !== socket) {
    throw new Error(
      'Proposed Nigeria mobile-money defaults require DB_HOST to match the isolated socket',
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    socketDirectory?: string;
    dataDirectory?: string;
    role?: string;
    listenAddresses?: string;
    port?: number;
  };
  if (
    resolve(manifest.socketDirectory ?? '') !== socket ||
    !isAbsolute(manifest.dataDirectory ?? '') ||
    manifest.role !== 'kyc_synthetic' ||
    manifest.listenAddresses !== '' ||
    String(manifest.port) !== process.env.KYC_ISOLATED_TEST_PORT ||
    process.env.DB_USER !== manifest.role
  ) {
    throw new Error(
      'Proposed Nigeria mobile-money defaults refused an invalid disposable-cluster manifest',
    );
  }
  const rows = (await queryRunner.query(
    `SELECT current_setting('data_directory') AS data_directory,
            current_setting('listen_addresses') AS listen_addresses,
            current_setting('server_version') AS server_version,
            current_user::text AS database_user`,
  )) as Array<{
    data_directory: string;
    listen_addresses: string;
    server_version: string;
    database_user: string;
  }>;
  const row = rows[0];
  if (
    !row ||
    resolve(row.data_directory) !== resolve(manifest.dataDirectory!) ||
    row.listen_addresses !== '' ||
    Number.parseInt(row.server_version, 10) < 16 ||
    row.database_user !== manifest.role
  ) {
    throw new Error(
      'Proposed Nigeria mobile-money defaults refused a database without disposable socket-only provenance',
    );
  }
}

export class SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814 implements MigrationInterface {
  name = 'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814';

  async up(queryRunner: QueryRunner): Promise<void> {
    // The table may exist in production as an empty read-model boundary. Only the actual monetary
    // proposal is inserted after an explicit opt-in AND proof of the isolated test cluster.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        template_code VARCHAR(100) PRIMARY KEY,
        version INTEGER NOT NULL CHECK (version > 0),
        status VARCHAR(20) NOT NULL CHECK (status = 'PROPOSED'),
        jurisdiction VARCHAR(2) NOT NULL CHECK (jurisdiction ~ '^[A-Z]{2}$'),
        currency VARCHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        definition JSONB NOT NULL,
        created_by VARCHAR(160) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
      )
    `);

    if (process.env[TEST_SEED_FLAG] !== 'true') return;
    await assertDisposableTestCluster(queryRunner);

    const definition = NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1;
    await queryRunner.query(
      `INSERT INTO ${TABLE}
        (template_code,version,status,jurisdiction,currency,definition,created_by)
       VALUES($1,$2,'PROPOSED',$3,$4,$5::jsonb,$6)
       ON CONFLICT(template_code) DO NOTHING`,
      [
        definition.templateCode,
        definition.version,
        definition.jurisdiction,
        definition.currency,
        JSON.stringify(definition),
        NIGERIA_MOBILE_MONEY_DEFAULTS_CREATED_BY,
      ],
    );

    const rows = (await queryRunner.query(
      `SELECT template_code,version,status,jurisdiction,currency,definition,created_by
         FROM ${TABLE} WHERE template_code=$1`,
      [definition.templateCode],
    )) as Array<{
      template_code: string;
      version: number;
      status: string;
      jurisdiction: string;
      currency: string;
      definition: unknown;
      created_by: string;
    }>;
    const row = rows[0];
    if (
      !row ||
      row.version !== definition.version ||
      row.status !== 'PROPOSED' ||
      row.jurisdiction !== definition.jurisdiction ||
      row.currency !== definition.currency ||
      row.created_by !== NIGERIA_MOBILE_MONEY_DEFAULTS_CREATED_BY ||
      canonical(row.definition) !== canonical(definition)
    ) {
      throw new Error(
        'Existing proposed Nigeria mobile-money template differs from the versioned test default',
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const relationRows = (await queryRunner.query(
      `SELECT to_regclass('public.${TABLE}')::text AS table_name`,
    )) as Array<{ table_name: string | null }>;
    if (!relationRows[0]?.table_name) return;

    const rows = (await queryRunner.query(
      `SELECT template_code,version,status,jurisdiction,currency,definition,created_by
         FROM ${TABLE} ORDER BY template_code`,
    )) as Array<{
      template_code: string;
      version: number;
      status: string;
      jurisdiction: string;
      currency: string;
      definition: unknown;
      created_by: string;
    }>;
    const expected = NIGERIA_MOBILE_MONEY_TIER_DEFAULTS_V1;
    if (rows.length === 0) {
      await queryRunner.query(`DROP TABLE ${TABLE}`);
      return;
    }
    if (
      rows.length !== 1 ||
      rows[0]!.template_code !== expected.templateCode ||
      rows[0]!.version !== expected.version ||
      rows[0]!.status !== 'PROPOSED' ||
      rows[0]!.jurisdiction !== expected.jurisdiction ||
      rows[0]!.currency !== expected.currency ||
      rows[0]!.created_by !== NIGERIA_MOBILE_MONEY_DEFAULTS_CREATED_BY ||
      canonical(rows[0]!.definition) !== canonical(expected)
    ) {
      throw new Error(
        'Refusing to remove a changed or additional proposed mobile-money policy template',
      );
    }
    await queryRunner.query(`DELETE FROM ${TABLE} WHERE template_code=$1`, [expected.templateCode]);
    await queryRunner.query(`DROP TABLE ${TABLE}`);
  }
}
