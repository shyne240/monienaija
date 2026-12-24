/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-require-imports */
/**
 * Shared harness for Admin Web real-browser acceptance (148 implemented frames).
 * Mirrors test/g01-g02-agent-record-browser.integration.spec.ts exactly: real
 * Chromium drives the real Admin Web (Vite, 127.0.0.1:5173) proxying to the real
 * API booted here from AppModule on 127.0.0.1:3099 against a disposable
 * PostgreSQL database (pg-harness), synthetic seeded workforce principals only,
 * SUPER_ADMIN never used. No opt-in env gate: missing Chromium/Vite/backend
 * FAILS loudly instead of skipping. Picked up by the existing backend-postgres
 * job via jest.integration.config.js + scripts/run-pg-integration-tests.js
 * (npm run test:pg); no ci.yml change is needed to RUN these suites (artifact
 * upload of data/validation/browser-acceptance/ does need one - see MANIFEST).
 * Evidence must never contain passwords, tokens or principal ids.
 */
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import * as request from 'supertest';
import { AppModule } from '../../src/app.module';
import { AuditService } from '../../src/operations/audit.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './pg-harness';

const seed = require('../../scripts/local-dev-seed-11-roles.js');

export const OUT = resolve(
  process.env.BROWSER_ACCEPTANCE_OUT || 'data/validation/browser-acceptance',
);
export const ORIGIN =
  process.env.BROWSER_ACCEPTANCE_ORIGIN ||
  process.env.HISTORY_MATRIX_ORIGIN ||
  'http://127.0.0.1:5173';
export const API_PORT = 3099; // the port CI's Vite dev server proxies to (g01-g02 header).
export const WIDTHS = [390, 1440] as const;

/** Seed classes (PLAN.txt): S0 static/signed-out, S0* fault-injected state,
 * S1 seeded catalogue only, S2 seeded record, S3 write/maker-checker journey,
 * S4 simulated provider. S2-S4 frames are NOT proven by a surface capture. */
export type SeedClass = 'S0' | 'S0*' | 'S1' | 'S2' | 'S3' | 'S4';

export interface FrameEntry {
  id: string;
  group: string;
  section: string;
  view: string;
  scope: string;
  seed: SeedClass;
}

/** [frame, group, nav section, view, required scope, seed class] - PLAN.txt is
 * generated from this same registry; keep them in sync. Views are SPA view keys
 * (apps/admin-web/src/screens/authenticated/navigation-access.ts), not URL
 * routes: Admin Web has no per-screen URLs. Contextual views (customer360,
 * agentRecord, institutionWorkspace) are reached from their directory. */
const FRAME_TUPLES: Array<[string, string, string, string, string, SeedClass]> = [
  ['U01', 'A', '-', 'signedOut', '-', 'S0'],
  ['U02', 'A', '-', 'signedOut', '-', 'S0'],
  ['X01', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X02', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X03', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X04', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X05', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X06', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['X08', 'B', 'contextual', 'contextual', 'contextual', 'S0*'],
  ['C01', 'C', 'servicing', 'customers', 'customer.view', 'S2'],
  ['C02', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C03', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C05', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C06', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C07', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C08', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C09', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['C22', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['M01', 'C', 'servicing', 'customer360', 'customer.view', 'S2'],
  ['U03', 'C', 'servicing', 'customerSearch', 'customer.view', 'S2'],
  ['C10', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C11', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C12', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C13', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C14', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C20', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C24', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C25', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C26', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C27', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C28', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C29', 'D', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C15', 'E', 'servicing', 'customerClasses', 'customer.view', 'S3'],
  ['C16', 'E', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C17', 'E', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C18', 'E', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C19', 'E', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C21', 'E', 'servicing', 'customers', 'customer.view', 'S3'],
  ['C23', 'E', 'servicing', 'customerClasses', 'customer.view', 'S3'],
  ['I02', 'F', 'institutions', 'institutionWorkspace', 'institution.view', 'S2'],
  ['I03', 'F', 'institutions', 'institutionWorkspace', 'institution.view', 'S2'],
  ['I04', 'F', 'institutions', 'institutionWorkspace', 'institution.view', 'S2'],
  ['I05', 'F', 'institutions', 'institutions', 'institution.view', 'S2'],
  ['G01', 'G', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S2'],
  ['G02', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G03', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G04', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G14', 'G', 'agents', 'agentClasses', 'agent.view', 'S2'],
  ['G15', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G17', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G20', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G24', 'G', 'agents', 'agentRecord', 'agent.view', 'S2'],
  ['G05', 'H', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G07', 'H', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G22', 'H', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G23', 'H', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G25', 'H', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G26', 'H', 'agents', 'agentClasses', 'agent.view', 'S3'],
  ['G27', 'H', 'agents', 'agentClasses', 'agent.view', 'S3'],
  ['G12', 'I', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G13', 'I', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G16', 'I', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G18', 'I', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['G19', 'I', 'agents', 'agents', 'agent.view|agent.fund|agent.defund', 'S3'],
  ['P01', 'J', 'commercial', 'productCatalogue', 'fee_rule.view', 'S1'],
  ['P02', 'J', 'commercial', 'feeRules', 'fee_rule.view', 'S1'],
  ['P03', 'J', 'commercial', 'feeRules', 'fee_rule.view', 'S1'],
  ['P08', 'J', 'commercial', 'commissionRules', 'fee_rule.view', 'S1'],
  ['P09', 'J', 'commercial', 'rewardRules', 'fee_rule.view', 'S1'],
  ['P15', 'J', 'commercial', 'feeRules', 'fee_rule.view', 'S1'],
  ['P20', 'J', 'commercial', 'commissionRules', 'fee_rule.view', 'S1'],
  ['P21', 'J', 'commercial', 'rewardRules', 'fee_rule.view', 'S1'],
  ['P04', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P05', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P06', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P07', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P17', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P18', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  ['P19', 'K', 'commercial', 'feeRules', 'fee_rule.view', 'S3'],
  [
    'P12',
    'L',
    'commercial',
    'limitAssignments',
    'limit.view|limit.modify|agent.assign_limit',
    'S2',
  ],
  [
    'P14',
    'L',
    'commercial',
    'limitAssignments',
    'limit.view|limit.modify|agent.assign_limit',
    'S2',
  ],
  ['P16', 'L', 'commercial', 'limitCatalogue', 'limit.view', 'S2'],
  ['F01', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F02', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F03', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F04', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F05', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F06', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F17', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F19', 'M', 'money', 'transfers', 'transaction.view', 'S2'],
  ['F07', 'N', 'finance', 'ledgerExplorer', 'ledger.view', 'S3'],
  ['F08', 'N', 'finance', 'ledgerExplorer', 'ledger.view', 'S3'],
  ['F09', 'N', 'finance', 'ledgerExplorer', 'ledger.view', 'S3'],
  ['F11', 'N', 'finance', 'ledgerExplorer', 'ledger.view', 'S3'],
  ['F12', 'N', 'finance', 'reconciliation', 'ledger.view', 'S3'],
  ['F13', 'N', 'finance', 'reconciliation', 'ledger.view', 'S3'],
  ['F15', 'O', 'finance', 'bankingOperations', 'reconciliation.view', 'S4'],
  ['F16', 'O', 'finance', 'bankingCredentials', 'reconciliation.view', 'S4'],
  ['K01', 'P', 'compliance', 'kycQueue', 'kyc.view', 'S2'],
  ['K02', 'P', 'compliance', 'kycQueue', 'kyc.view', 'S2'],
  ['K03', 'P', 'compliance', 'kycQueue', 'kyc.view', 'S2'],
  ['K04', 'P', 'compliance', 'complianceCases', 'kyc.view', 'S2'],
  ['K05', 'P', 'compliance', 'complianceCases', 'kyc.view', 'S2'],
  ['K06', 'P', 'compliance', 'fraudCases', 'kyc.view', 'S2'],
  ['K07', 'P', 'compliance', 'kycProviders', 'kyc.view', 'S1'],
  ['K08', 'P', 'compliance', 'kycTierPolicies', 'kyc.view', 'S1'],
  ['K09', 'P', 'compliance', 'kycTierPolicies', 'kyc.view', 'S1'],
  ['K10', 'P', 'compliance', 'kycProviders', 'kyc.view', 'S1'],
  ['S01', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S02', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S03', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S04', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S05', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S06', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S07', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S08', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  ['S09', 'Q', 'support', 'support', 'customer.manage_support_case', 'S2'],
  [
    'W01',
    'R',
    'platform',
    'roleGovernance',
    'workforce.role.assign_operational|workforce.role.revoke_operational|workforce.role.create',
    'S3',
  ],
  [
    'W02',
    'R',
    'platform',
    'roleGovernance',
    'workforce.role.assign_operational|workforce.role.revoke_operational|workforce.role.create',
    'S3',
  ],
  [
    'W03',
    'R',
    'platform',
    'roleGovernance',
    'workforce.role.assign_operational|workforce.role.revoke_operational|workforce.role.create',
    'S3',
  ],
  [
    'W04',
    'R',
    'platform',
    'roleGovernance',
    'workforce.role.assign_operational|workforce.role.revoke_operational|workforce.role.create',
    'S3',
  ],
  ['W05', 'R', 'platform', 'superAdminRecovery', 'workforce.role.view', 'S3'],
  [
    'W09',
    'R',
    'platform',
    'workforceAccess',
    'workforce.dashboard.view|workforce.user.create',
    'S1',
  ],
  ['W10', 'R', 'platform', 'workforceDirectory', 'workforce.role.view', 'S1'],
  ['W06', 'S', 'platform', 'auditEvents', 'audit.search', 'S1'],
  ['W07', 'S', 'platform', 'auditInspection', 'audit.search', 'S1'],
  ['W08', 'S', 'platform', 'systemHealth', 'audit.search', 'S1'],
  [
    'N01',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N02',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N04',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N05',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N15',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N16',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N17',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N18',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N19',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N21',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N23',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N24',
    'T',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S3',
  ],
  [
    'N07',
    'U',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S4',
  ],
  [
    'N08',
    'U',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S4',
  ],
  ['N09', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
  ['N10', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
  ['N11', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
  ['N13', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
  ['N14', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
  [
    'N20',
    'U',
    'platform',
    'notifications',
    'notification.view_templates|notification.view_events|notification.manage_templates|notification.view_deliveries|privileged:approve',
    'S4',
  ],
  ['N25', 'U', 'platform', 'notificationOperations', 'notification.view_deliveries', 'S4'],
];
export const FRAME_REGISTRY: FrameEntry[] = FRAME_TUPLES.map(
  ([id, group, section, view, scope, seedClass]) => ({
    id,
    group,
    section,
    view,
    scope,
    seed: seedClass,
  }),
);

export interface PrincipalFixture {
  role: string;
  email: string;
  password: string;
  accessToken: string;
  scopes: string[];
}

export interface AcceptanceHarness {
  app: NestFastifyApplication;
  dataSource: DataSource;
  browser: Browser;
  browserVersion: string | null;
  principals: PrincipalFixture[];
  screenshots: string[];
  checks: Record<string, unknown>;
  pickByScope(scope: string): PrincipalFixture | null;
  signIn(
    fixture: PrincipalFixture,
    width: number,
  ): Promise<{ context: BrowserContext; page: Page; responseBodies: string[] }>;
  openView(page: Page, width: number, section: string, view: string): Promise<void>;
  shot(page: Page, name: string): Promise<void>;
  writeResults(suite: string, extra?: Record<string, unknown>): void;
  close(): Promise<void>;
}

function resolveChromiumPath(): { path: string; args: string[] } {
  const fromEnv =
    process.env.BROWSER_ACCEPTANCE_CHROMIUM_PATH || process.env.HISTORY_MATRIX_CHROMIUM_PATH;
  let fallback: { path?: string; args?: string[] } = {};
  try {
    fallback = JSON.parse(
      spawnSync(
        process.execPath,
        [
          '-e',
          "const c=require('@sparticuz/chromium').default;c.executablePath().then(path=>console.log(JSON.stringify({path,args:c.args})))",
        ],
        { encoding: 'utf8' },
      ).stdout,
    );
  } catch {
    fallback = {};
  }
  const path = fromEnv || fallback.path;
  if (!path) {
    throw new Error(
      'No Chromium binary: set BROWSER_ACCEPTANCE_CHROMIUM_PATH or ' +
        'HISTORY_MATRIX_CHROMIUM_PATH (CI exports the latter before test:pg). ' +
        'A real browser is required; this suite does not skip.',
    );
  }
  if (!existsSync(path)) throw new Error(`Chromium path points at a missing file: ${path}`);
  return { path, args: (fallback.args ?? []).filter((arg: string) => arg !== '--single-process') };
}

async function waitForProxiedBackend(): Promise<void> {
  let lastError = '';
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const health = await fetch(`${ORIGIN}/api/v1/health`);
      if (health.ok) return;
      lastError = `health returned ${health.status}`;
    } catch (error) {
      lastError = (error as Error).message;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(
    `Admin Web at ${ORIGIN} never reached this API through its proxy (${lastError}). ` +
      `Start Vite with ADMIN_WEB_DEV_AUTH_MOCK=false ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:${API_PORT} ` +
      'before running this suite (CI does this before test:pg).',
  );
}

/** Boot API + disposable DB + seeded roles + Chromium, exactly as g01-g02 does.
 * `seedExtra` runs after role seeding, before principals are discovered, for
 * suite-specific synthetic records (product services / disposable-DB fixtures). */
export async function bootAcceptance(
  dbName: string,
  seedExtra?: (ctx: { app: NestFastifyApplication; dataSource: DataSource }) => Promise<void>,
): Promise<AcceptanceHarness> {
  mkdirSync(OUT, { recursive: true });
  const oldEnv = { ...process.env };
  process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';
  process.env.NOTIFICATION_WORKER_ENABLED = 'false';
  process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
  const chromiumPath = resolveChromiumPath();
  const dataSource = await createIntegrationDataSource(dbName);
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(dataSource)
    .compile();
  const app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  await seed.seedLocalRoles(dataSource, app.get('A2_WORKFORCE_CONFIG'), app.get(AuditService));
  if (seedExtra) await seedExtra({ app, dataSource });

  const principals: PrincipalFixture[] = [];
  for (const role of seed.ROLES as string[]) {
    if (role === 'SUPER_ADMIN') continue; // never lean on non-production widening
    const response = await request(app.getHttpServer())
      .post('/api/v1/internal/a2/workforce/local-admin-sessions')
      .send({ email: seed.emailFor(role), password: seed.passwordFor(role) })
      .expect(201);
    principals.push({
      role,
      email: seed.emailFor(role),
      password: seed.passwordFor(role),
      accessToken: response.body.accessToken,
      scopes: response.body.principal?.scopes ?? [],
    });
  }

  await app.listen(API_PORT, '127.0.0.1');
  await waitForProxiedBackend();
  const { chromium } = require('playwright');
  const browser: Browser = await chromium.launch({
    executablePath: chromiumPath.path,
    args: chromiumPath.args,
    headless: true,
  });
  const screenshots: string[] = [];
  const checks: Record<string, unknown> = {};

  return {
    app,
    dataSource,
    browser,
    browserVersion: browser.version(),
    principals,
    screenshots,
    checks,
    pickByScope(scope: string): PrincipalFixture | null {
      const wanted = scope.split('|');
      return principals.find((p) => wanted.some((s) => p.scopes.includes(s))) ?? null;
    },
    async signIn(fixture, width) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      const responseBodies: string[] = [];
      page.on('response', (response) => {
        if (!response.url().includes('/api/v1/')) return;
        void response
          .text()
          .then((body) => responseBodies.push(body))
          .catch(() => undefined);
      });
      await page.goto(ORIGIN);
      await page.getByPlaceholder('Workforce email').fill(fixture.email);
      await page.getByPlaceholder('••••••••••••').fill(fixture.password);
      await page.getByRole('button', { name: 'Sign in', exact: false }).click();
      await page.getByTestId('main-content').waitFor({ timeout: 60000 });
      return { context, page, responseBodies };
    },
    async openView(page, width, section, view) {
      // Layout.tsx: desktop testids section-<id>/nav-<view>, mobile prefixed.
      // The mobile drawer is only mounted while open (mobileOpen) and a
      // successful navigation closes it (performNav -> setMobileOpen(false)),
      // so mobile-nav-<view> is unmounted by the click itself and can never
      // be observed with aria-current="page" afterwards. The desktop rail
      // copy (nav-<view>) is always mounted, at every width, and carries the
      // same aria-current; the post-click wait therefore accepts either
      // variant, which keeps the assertion exact (this view is current)
      // without waiting on an element navigation removes.
      const prefix = width < 1024 ? 'mobile-' : '';
      if (width < 1024) {
        const menuToggle = page.getByTestId('mobile-menu-toggle');
        await menuToggle.waitFor({ timeout: 30000 });
        if ((await menuToggle.getAttribute('aria-expanded')) !== 'true') {
          await menuToggle.click();
        }
        await page.getByTestId('mobile-nav').waitFor({ timeout: 30000 });
      }
      const sectionToggle = page.getByTestId(`${prefix}section-${section}`);
      if ((await sectionToggle.count()) > 0) {
        await sectionToggle.waitFor({ timeout: 30000 });
        if ((await sectionToggle.getAttribute('aria-expanded')) !== 'true') {
          await sectionToggle.click();
        }
      }
      const item = page.getByTestId(`${prefix}nav-${view}`);
      await item.waitFor({ state: 'attached', timeout: 30000 }).catch(() => {
        throw new Error(
          `openView: no ${prefix}nav-${view} item for section "${section}" at ${width}px; ` +
            'the view is not visible to this principal (scope/visibility finding, not a skip)',
        );
      });
      if (!(await item.isVisible())) {
        // The caller's section label can differ from the section that owns
        // the item in Layout.tsx (e.g. approvalsInbox lives in "decide",
        // bankingCredentials in "platform"). Expand the owning group found
        // in the DOM instead of timing out on a hidden item.
        const owningToggleTestId = await item.evaluate((el) => {
          const group = el.closest('.mn-nav__group');
          return (
            group?.querySelector('[data-testid*="section-"]')?.getAttribute('data-testid') ?? null
          );
        });
        if (owningToggleTestId) {
          const owningToggle = page.getByTestId(owningToggleTestId);
          if ((await owningToggle.getAttribute('aria-expanded')) !== 'true') {
            await owningToggle.click();
          }
        }
      }
      await item.waitFor({ timeout: 30000 });
      await item.click();
      await page.getByTestId('main-content').waitFor({ timeout: 30000 });
      await page.waitForFunction(
        (viewKey) =>
          [`nav-${viewKey}`, `mobile-nav-${viewKey}`].some(
            (testId) =>
              document.querySelector(`[data-testid="${testId}"]`)?.getAttribute('aria-current') ===
              'page',
          ),
        view,
        { timeout: 30000 },
      );
    },
    async shot(page, name) {
      await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true });
      screenshots.push(`${name}.png`);
    },
    writeResults(suite, extra = {}) {
      writeFileSync(
        resolve(OUT, `results-${suite}.json`),
        JSON.stringify(
          {
            suite,
            result: Object.values(checks).some((v) => v === 'FAIL') ? 'FAIL' : 'PASS',
            executedAt: new Date().toISOString(),
            testedCommit: (() => {
              try {
                return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
              } catch {
                return null;
              }
            })(),
            browserVersion: browser.version(),
            realBrowser: true,
            realPostgresql: true,
            adminWebOrigin: ORIGIN,
            apiPort: API_PORT,
            syntheticData: true,
            widths: WIDTHS,
            checks,
            screenshots,
            boundaries: [
              'Synthetic seeded principals/records in a disposable database only',
              'SUPER_ADMIN unused; principals discovered by real scopes, never assumed',
              'Surface capture does not prove S2-S4 journey frames - see PLAN.txt',
            ],
            ...extra,
          },
          null,
          2,
        ),
      );
    },
    async close() {
      await browser?.close().catch(() => undefined);
      await app?.close().catch(() => undefined);
      if (dataSource) await destroyIntegrationDataSource(dataSource);
      process.env = oldEnv;
    },
  };
}

/** Generic surface assertions that do not invent copy: main content rendered,
 * a visible heading exists (text recorded, not asserted - frame titles are
 * design titles, not guaranteed UI copy), no horizontal overflow at width. */
export async function assertSurface(
  page: Page,
  width: number,
): Promise<{ heading: string | null; horizontalOverflow: boolean }> {
  await page.getByTestId('main-content').waitFor({ timeout: 30000 });
  await page.waitForTimeout(750); // let the view's first read settle or fail visibly
  const facts = await page.evaluate(() => {
    const heading = document.querySelector(
      'main h1, main h2, [data-testid="main-content"] h1, [data-testid="main-content"] h2',
    );
    return {
      heading: heading?.textContent?.trim() ?? null,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  if (facts.horizontalOverflow) {
    throw new Error(`Horizontal overflow at ${width}px on surface "${facts.heading}"`);
  }
  return facts;
}
