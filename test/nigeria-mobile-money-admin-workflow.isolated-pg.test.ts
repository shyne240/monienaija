import { randomBytes, randomUUID, pbkdf2Sync } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createServer as createNetServer, type AddressInfo } from 'node:net';

import { ValidationPipe } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { financeRoleAssignmentReference } from '../src/authorization/finance-role-administration.service';
import { workforceConfiguration } from '../src/authorization/workforce-configuration';
import { LocalAdminCredential } from '../src/local-admin-authentication/local-admin-credential.entity';
import { assertIsolatedKycCluster, isolatedKycCluster } from './support/kyc-isolated-cluster';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import { seedNigeriaMobileMoneyDeploymentProfiles } from './support/nigeria-mobile-money-deployment-setup';

const ROOT = path.resolve(__dirname, '..');
const ADMIN_WEB_ROOT = path.join(ROOT, 'apps/admin-web');
const EVIDENCE_DIR =
  process.env.ARENA14_EVIDENCE_DIR || path.join(ROOT, 'audit-artifacts/arena14-staff-workflow');
const WORKFORCE_TEMPLATE = path.join(
  ROOT,
  'docs/deployment/config/v1-workforce-bootstrap.env.template',
);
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

const requireFromTest = createRequire(__filename);
const localRoleSeed = requireFromTest('../scripts/local-dev-seed-11-roles.js') as {
  emailFor(role: string): string;
  passwordFor(role: string): string;
  principalFor(email: string, config: ReturnType<typeof workforceConfiguration>): string;
};
const VITE_CLI = path.join(ADMIN_WEB_ROOT, 'node_modules/vite/bin/vite.js');
const NETWORK_GUARD = path.join(ROOT, 'test/support/mission-25c-network-guard.cjs');

let moduleRef: TestingModule | undefined;
let app: NestFastifyApplication | undefined;
let dataSource: DataSource | undefined;
let browser: Browser | undefined;
let viteProcess: ChildProcess | undefined;
let viteOutput = '';
let databaseName: string | undefined;
let previousDatabaseName: string | undefined;
let previousApiBaseUrl: string | undefined;
let previousProxyTarget: string | undefined;
let previousDevAuthMock: string | undefined;
let previousWorkforceEnvironment: Record<string, string | undefined> = {};
let previousPolicyTestEnvironment: Record<string, string | undefined> = {};
let previewUrl = '';
let webPort = 0;
let apiPort = 0;
let institutionId = '';
let institutionName = '';
let deploymentProfiles:
  | Awaited<ReturnType<typeof seedNigeriaMobileMoneyDeploymentProfiles>>
  | undefined;
let preparer: { email: string; password: string; principalId: string };
let controller: { email: string; password: string; principalId: string };
const apiResponses: Array<{ method: string; path: string; status: number }> = [];
const apiMutations: Array<{ method: string; path: string }> = [];
const proposalRequests: Array<{ path: string; body: unknown }> = [];
const proposalResponses: Array<{ path: string; status: number; body: string }> = [];
const browserErrors: string[] = [];

function hashLocalPassword(password: string): string {
  const salt = randomBytes(16);
  const iterations = 10_000;
  const derived = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  return `PBKDF2$sha256$${iterations}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

async function reserveLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

function normalizeNodeOptionsForWorkspace(options: string | undefined): string {
  return (options ?? '').replace(
    /(^|\s)--require(?:=|\s+)(\S+)/g,
    (_match, prefix: string, specifier: string) => {
      const resolved = specifier.startsWith('.') ? path.resolve(ROOT, specifier) : specifier;
      return `${prefix}--require=${resolved}`;
    },
  );
}

async function startAdminWeb(port: number): Promise<void> {
  if (!fs.existsSync(VITE_CLI))
    throw new Error('Admin Web Vite CLI is missing from the installed workspace');
  const childEnvironment = {
    ...process.env,
    ADMIN_WEB_API_BASE_URL: '',
    ADMIN_WEB_DEV_AUTH_MOCK: 'false',
    ADMIN_WEB_DEV_PROXY_TARGET: process.env.ADMIN_WEB_DEV_PROXY_TARGET ?? '',
    NODE_OPTIONS: [
      normalizeNodeOptionsForWorkspace(process.env.NODE_OPTIONS),
      `--require=${NETWORK_GUARD}`,
    ]
      .filter(Boolean)
      .join(' '),
    NO_COLOR: '1',
  };
  viteProcess = spawn(
    process.execPath,
    [
      VITE_CLI,
      '--config',
      path.join(ADMIN_WEB_ROOT, 'vite.config.ts'),
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: ADMIN_WEB_ROOT, env: childEnvironment, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const collect = (chunk: Buffer) => {
      viteOutput = `${viteOutput}${chunk.toString('utf8')}`.slice(-5000);
      if (/Local:\s+https?:\/\/127\.0\.0\.1:\d+/i.test(viteOutput)) finish();
    };
    const timer = setTimeout(
      () => finish(new Error(`Admin Web Vite did not become ready: ${viteOutput.slice(-1200)}`)),
      30_000,
    );
    viteProcess?.stdout?.on('data', collect);
    viteProcess?.stderr?.on('data', collect);
    viteProcess?.once('error', (error) => finish(error));
    viteProcess?.once('exit', (code, signal) =>
      finish(
        new Error(
          `Admin Web Vite exited before readiness (code=${code}, signal=${signal}): ${viteOutput.slice(-1200)}`,
        ),
      ),
    );
  });
}

async function stopAdminWeb(): Promise<void> {
  const child = viteProcess;
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 10_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

function resolveChromiumExecutable(): { executablePath: string; args: string[] } {
  // @sparticuz/chromium is ESM while the isolated Jest runner uses CommonJS. Resolve and inflate
  // it in a short-lived native Node process, then launch it through the already-CommonJS Playwright
  // package. No browser binary is downloaded and no external host is contacted.
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import('@sparticuz/chromium').then(async ({default: c}) => { const executablePath = await c.executablePath(); process.stdout.write(JSON.stringify({executablePath,args:c.args})); }).catch((e) => { console.error(e); process.exitCode = 1; });",
    ],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
  );
  if (child.status !== 0) {
    throw new Error(
      `Could not prepare the local Chromium binary: ${(child.stderr || '').slice(-1200)}`,
    );
  }
  return JSON.parse(child.stdout) as { executablePath: string; args: string[] };
}

async function createLocalWorkforceLogin(
  roleKey: 'FINANCE_PREPARER' | 'FINANCE_CONTROLLER',
): Promise<{ email: string; password: string; principalId: string }> {
  if (!dataSource) throw new Error('Disposable database is not initialized');
  const workforce = workforceConfiguration(process.env);
  const email = localRoleSeed.emailFor(roleKey);
  const password = localRoleSeed.passwordFor(roleKey);
  const principalId = localRoleSeed.principalFor(email, workforce);
  if (principalId.length > 160) throw new Error('Local test principal exceeds the schema limit');

  await dataSource.getRepository(LocalAdminCredential).save({
    id: randomUUID(),
    email,
    passwordHash: hashLocalPassword(password),
    hashAlgorithm: 'PBKDF2',
  });

  const now = new Date();
  const assignments = dataSource.getRepository(A2FinanceRoleAssignment);
  await assignments.save(
    assignments.create({
      id: randomUUID(),
      assignmentReference: financeRoleAssignmentReference(
        principalId,
        roleKey,
        workforce.environment,
      ),
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      initiatedScope: 'SUPER_ADMIN_SCOPE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60_000),
      effectiveTo: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000),
      assignedBy: 'arena14-disposable-browser-acceptance',
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    }),
  );
  return { email, password, principalId };
}

async function createTestDatabase(): Promise<string> {
  const name = `arena14_${randomUUID().replace(/-/g, '')}`;
  await adminDb.query(`CREATE DATABASE "${name}"`);
  return name;
}

async function signIn(page: Page, credentials: { email: string; password: string }) {
  await page.goto(previewUrl, { waitUntil: 'networkidle' });
  // Clear only the workforce auth keys so every synthetic staff login begins from the real
  // unauthenticated form, even when the Lambda Chromium build shares origin storage across contexts.
  await page.evaluate(() => {
    localStorage.removeItem('admin_workforce_token');
    localStorage.removeItem('admin_workforce_session_id');
    localStorage.removeItem('admin_workforce_principal');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByLabel('Email or username').waitFor({ state: 'visible' });
  await page.getByLabel('Email or username').fill(credentials.email);
  await page.locator('#admin-login-password').fill(credentials.password);
  await page.getByRole('button', { name: /Sign In/i }).click();
  const desktopNavigation = page.getByTestId('desktop-nav');
  await desktopNavigation
    .getByRole('button', { name: 'Open Institutions navigation' })
    .click({ timeout: 30_000 });
  await desktopNavigation.getByTestId('nav-institutions').waitFor({
    state: 'visible',
    timeout: 30_000,
  });
  const session = await page.evaluate(() => ({
    sessionId: localStorage.getItem('admin_workforce_session_id'),
    principal: JSON.parse(localStorage.getItem('admin_workforce_principal') || 'null') as {
      roles?: string[];
      scopes?: string[];
      assuranceLevel?: string;
      principalId?: string;
    } | null,
  }));
  if (!session.sessionId || !session.principal)
    throw new Error('Browser login did not persist a workforce session');
  return session;
}

async function openInstitutionPolicy(page: Page, directoryScreenshot?: string) {
  await page.getByTestId('nav-institutions').click();
  await page.getByRole('heading', { name: 'Institutions', level: 1 }).waitFor({ state: 'visible' });
  if (directoryScreenshot) {
    await page.screenshot({ path: path.join(EVIDENCE_DIR, directoryScreenshot), fullPage: true });
  }
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await page.getByRole('tab', { name: 'KYC tier-limit policy' }).waitFor({ state: 'visible' });
  await page.getByRole('tab', { name: 'KYC tier-limit policy' }).click();
  await page.getByTestId('proposed-mobile-money-template-status').waitFor({ state: 'visible' });
}

async function assertReferenceAndEnforcementOff(page: Page) {
  for (const amount of [
    '₦50,000.00',
    '₦300,000.00',
    '₦200,000.00',
    '₦500,000.00',
    '₦5,000,000.00',
    'Unlimited',
  ]) {
    await page.getByText(amount, { exact: true }).waitFor({ state: 'visible' });
  }
  await page
    .getByText(/PROPOSED · v1.*no maker\/checker approval.*cannot govern a transaction/i)
    .waitFor();
  await page.getByText(/Inactive by deployment configuration/).waitFor();
}

async function assertProposedValuesVisible(page: Page) {
  await assertReferenceAndEnforcementOff(page);
  await page
    .getByTestId('institution-kyc-limit-lifecycle')
    .filter({ hasText: 'NO APPROVED INSTITUTION POLICY' })
    .waitFor({ state: 'visible' });
}

function monitorBrowserPage(page: Page): void {
  page.on('pageerror', (error) => browserErrors.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/v1/') && request.method() !== 'GET') {
      apiMutations.push({ method: request.method(), path: url.pathname });
    }
    if (request.method() === 'POST' && url.pathname.endsWith('/kyc-tier-limit-policy/proposals')) {
      proposalRequests.push({ path: url.pathname, body: request.postDataJSON() });
    }
  });
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/v1/')) {
      apiResponses.push({
        method: response.request().method(),
        path: url.pathname,
        status: response.status(),
      });
    }
    if (
      response.request().method() === 'POST' &&
      url.pathname.endsWith('/kyc-tier-limit-policy/proposals')
    ) {
      proposalResponses.push({
        path: url.pathname,
        status: response.status(),
        body: await response.text().catch(() => ''),
      });
    }
  });
}

function configureDisposableWorkforce(): void {
  if (!fs.existsSync(WORKFORCE_TEMPLATE))
    throw new Error('Committed disposable workforce template is missing');
  const workforceEntries: Array<[string, string]> = fs
    .readFileSync(WORKFORCE_TEMPLATE, 'utf8')
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = /^(A2_[A-Z0-9_]+)=(.*)$/.exec(line.trim());
      return match ? [[match[1]!, match[2]!]] : [];
    });
  if (workforceEntries.length === 0)
    throw new Error('Committed disposable workforce template contains no A2 settings');
  previousWorkforceEnvironment = Object.fromEntries(
    workforceEntries.map(([key]) => [key, process.env[key]]),
  );
  for (const [key, value] of workforceEntries) process.env[key] = value;
  const workforce = workforceConfiguration(process.env);
  if (!workforce.enabled || workforce.environment !== 'test')
    throw new Error('Arena 14 requires the committed workforce policy in NODE_ENV=test');
}

async function assertCombinedMigrationTail(source: DataSource): Promise<void> {
  const ledger = await source.query<Array<{ timestamp: string; name: string }>>(
    `SELECT timestamp::text AS timestamp, name
       FROM typeorm_migrations
      ORDER BY timestamp ASC, name ASC`,
  );
  expect(ledger).toHaveLength(185);
  expect(ledger.slice(-10)).toEqual([
    {
      timestamp: '1785753600813',
      name: 'CreatePlatformFundsBankComparisons1785753600813',
    },
    {
      timestamp: '1785753600814',
      name: 'SeedNigeriaMobileMoneyTierLimitDefaultsV11785753600814',
    },
    {
      timestamp: '1785753600900',
      name: 'BankToWalletMonnifyJourney1785753600900',
    },
    {
      timestamp: '1785753600901',
      name: 'BankToWalletReturnRefunds1785753600901',
    },
    {
      timestamp: '1785753600910',
      name: 'SettlementReportReconciliation1785753600910',
    },
    {
      timestamp: '1785753600920',
      name: 'BankingCredentialProfiles1785753600920',
    },
    {
      timestamp: '1785753601000',
      name: 'KycAddressEvidenceAndLifetime1785753601000',
    },
    {
      timestamp: '1785753601100',
      name: 'RewardRuleProposalLinks1785753601100',
    },
    {
      timestamp: '1785753601200',
      name: 'RevokeRuntimeAuditEventDelete1785753601200',
    },
    {
      timestamp: '1785753601300',
      name: 'SharedCustomerDailyOutboundAllowance1785753601300',
    },
  ]);
  const rewardTable = await source.query<Array<{ table_name: string | null }>>(
    `SELECT to_regclass('public.reward_rule_proposal_links')::text AS table_name`,
  );
  expect(rewardTable).toEqual([{ table_name: 'reward_rule_proposal_links' }]);
}

async function startTestDeployment(seedProfiles: boolean): Promise<void> {
  if (!adminDb.isInitialized) {
    await adminDb.initialize();
    await assertIsolatedKycCluster(adminDb, cluster);
  }
  databaseName = await createTestDatabase();
  process.env.DB_NAME = databaseName;

  const { AppModule } = await import('../src/app.module');
  const testingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
  moduleRef = testingModule;
  const applicationDataSource = testingModule.get<DataSource>(DataSource);
  dataSource = applicationDataSource;
  await assertIsolatedKycCluster(applicationDataSource, cluster);
  await applicationDataSource.runMigrations({ transaction: 'all' });
  await assertCombinedMigrationTail(applicationDataSource);

  const templateRows = await applicationDataSource.query<
    Array<{ template_code: string; status: string }>
  >(`SELECT template_code,status FROM nigeria_mobile_money_policy_templates`);
  expect(templateRows).toEqual([
    {
      template_code: 'NG_MMO_CBN_2021_TIER_LIMITS_V1_PROPOSED',
      status: 'PROPOSED',
    },
  ]);
  deploymentProfiles = seedProfiles
    ? await seedNigeriaMobileMoneyDeploymentProfiles(applicationDataSource, cluster)
    : undefined;

  const testApp = testingModule.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter({ trustProxy: true }),
  );
  app = testApp;
  testApp.setGlobalPrefix('api/v1');
  testApp.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  await testApp.init();
  await testApp.getHttpAdapter().getInstance().ready();
  await testApp.listen(0, '127.0.0.1');
  const apiAddress = testApp.getHttpServer().address() as AddressInfo;
  apiPort = apiAddress.port;
}

async function createStaffAndInstitution(label: string): Promise<void> {
  if (!app || !dataSource) throw new Error('Disposable deployment is not ready');
  preparer = await createLocalWorkforceLogin('FINANCE_PREPARER');
  controller = await createLocalWorkforceLogin('FINANCE_CONTROLLER');
  const fixture = new GovernedFinancialFixture({ app, dataSource, label });
  const institution = await fixture.createInstitution({
    institutionType: 'MMO',
    legalName: 'Arena 14 Synthetic Mobile Money Operator',
    scopedPrincipalIds: [preparer.principalId, controller.principalId],
  });
  institutionId = institution.id;
  institutionName = institution.legalName;
}

async function resetForSeededDeployment(): Promise<void> {
  await stopAdminWeb();
  if (app) await app.close().catch(() => undefined);
  else if (moduleRef) await moduleRef.close().catch(() => undefined);
  app = undefined;
  moduleRef = undefined;
  dataSource = undefined;
  if (databaseName) {
    await adminDb.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  }
  await startTestDeployment(true);
  process.env.ADMIN_WEB_API_BASE_URL = '';
  process.env.ADMIN_WEB_DEV_AUTH_MOCK = 'false';
  process.env.ADMIN_WEB_DEV_PROXY_TARGET = `http://127.0.0.1:${apiPort}`;
  await startAdminWeb(webPort);
  await createStaffAndInstitution('arena14-positive');
}

async function readAcceptanceCounts(): Promise<Record<string, number>> {
  if (!dataSource) throw new Error('Disposable deployment database is not initialized');
  // The shared-counter migration adds a system-owned profile; count only deployment profiles here.
  const rows = await dataSource.query<Array<Record<string, number>>>(
    `SELECT
       (SELECT count(*)::int FROM limit_profiles WHERE kind <> 'SYSTEM') AS profiles,
       (SELECT count(*)::int FROM limit_rules) AS rules,
       (SELECT count(*)::int FROM limit_assignments) AS assignments,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_heads) AS policy_heads,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_proposals) AS proposals,
       (SELECT count(*)::int FROM institution_kyc_limit_policy_versions) AS versions,
       (SELECT count(*)::int FROM nigeria_mobile_money_policy_templates) AS reference_templates`,
  );
  const row = rows[0];
  if (!row) throw new Error('Acceptance database counts are unavailable');
  return row;
}

beforeAll(async () => {
  if (process.env.NODE_ENV !== 'test')
    throw new Error('Arena 14 browser acceptance requires NODE_ENV=test');
  previousPolicyTestEnvironment = Object.fromEntries(
    [
      'NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED',
      'ARENA14_NIGERIA_MMO_PROFILE_SEED_ENABLED',
      'KYC_TIER_LIMIT_ENFORCEMENT_ENABLED',
    ].map((key) => [key, process.env[key]]),
  );
  // This isolated acceptance explicitly opts into only its marker-guarded deployment fixtures.
  // Both seeders verify the runner-created socket-only cluster; enforcement stays off throughout.
  process.env.NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED = 'true';
  process.env.ARENA14_NIGERIA_MMO_PROFILE_SEED_ENABLED = 'true';
  process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = 'false';

  configureDisposableWorkforce();
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  previousDatabaseName = process.env.DB_NAME;
  previousApiBaseUrl = process.env.ADMIN_WEB_API_BASE_URL;
  previousProxyTarget = process.env.ADMIN_WEB_DEV_PROXY_TARGET;
  previousDevAuthMock = process.env.ADMIN_WEB_DEV_AUTH_MOCK;

  await startTestDeployment(false);
  process.env.ADMIN_WEB_API_BASE_URL = '';
  process.env.ADMIN_WEB_DEV_AUTH_MOCK = 'false';
  process.env.ADMIN_WEB_DEV_PROXY_TARGET = `http://127.0.0.1:${apiPort}`;
  webPort = await reserveLocalPort();
  await startAdminWeb(webPort);
  previewUrl = `http://127.0.0.1:${webPort}`;

  const chromiumBinary = resolveChromiumExecutable();
  browser = await chromium.launch({
    executablePath: chromiumBinary.executablePath,
    args: chromiumBinary.args,
    env: {
      ...process.env,
      LD_LIBRARY_PATH: ['/tmp/al2023/lib', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
    },
    headless: true,
  });

  await createStaffAndInstitution('arena14-negative');
  const baseline = await readAcceptanceCounts();
  expect(baseline).toEqual({
    profiles: 0,
    rules: 0,
    assignments: 0,
    policy_heads: 0,
    proposals: 0,
    versions: 0,
    reference_templates: 1,
  });

  // Prevent accidental leakage of credentials or seeded identity details into the browser output.
  void institutionId;
  void institutionName;
}, 240_000);

afterAll(async () => {
  if (browser) await browser.close().catch(() => undefined);
  await stopAdminWeb();
  if (app) await app.close().catch(() => undefined);
  else if (moduleRef) await moduleRef.close().catch(() => undefined);
  if (adminDb.isInitialized) {
    if (databaseName) {
      await adminDb
        .query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await adminDb.destroy().catch(() => undefined);
  }

  if (previousDatabaseName === undefined) delete process.env.DB_NAME;
  else process.env.DB_NAME = previousDatabaseName;
  if (previousApiBaseUrl === undefined) delete process.env.ADMIN_WEB_API_BASE_URL;
  else process.env.ADMIN_WEB_API_BASE_URL = previousApiBaseUrl;
  if (previousProxyTarget === undefined) delete process.env.ADMIN_WEB_DEV_PROXY_TARGET;
  else process.env.ADMIN_WEB_DEV_PROXY_TARGET = previousProxyTarget;
  if (previousDevAuthMock === undefined) delete process.env.ADMIN_WEB_DEV_AUTH_MOCK;
  else process.env.ADMIN_WEB_DEV_AUTH_MOCK = previousDevAuthMock;
  for (const [key, value] of Object.entries(previousWorkforceEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const [key, value] of Object.entries(previousPolicyTestEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}, 60_000);

describe('Arena 14 Admin Web reference-to-policy workflow (real browser + disposable PostgreSQL)', () => {
  it('shows the proposed values to distinct staff sessions and captures the profile-code stop', async () => {
    if (!browser || !app || !dataSource || !preparer || !controller) {
      throw new Error('Arena 14 browser fixture did not initialize');
    }

    const anonymousContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const anonymousPage = await anonymousContext.newPage();
    await anonymousPage.goto(previewUrl, { waitUntil: 'networkidle' });
    await anonymousPage.getByLabel('Email or username').waitFor({ state: 'visible' });
    const anonymousText = await anonymousPage.locator('body').innerText();
    expect(anonymousText).not.toContain('Proposed Nigeria mobile-money defaults');
    expect(anonymousText).not.toContain('₦50,000.00');

    const policyPath = `/api/v1/internal/institutions/${institutionId}/kyc-tier-limit-policy`;
    for (const path of [
      policyPath,
      `${policyPath}/proposals`,
      `${policyPath}/proposed-nigeria-mobile-money-defaults`,
    ]) {
      const response = await anonymousContext.request.get(`${previewUrl}${path}`);
      expect(response.status()).toBe(401);
    }
    const anonymousProposal = await anonymousContext.request.post(
      `${previewUrl}${policyPath}/proposals`,
      {
        data: {
          requestId: randomUUID(),
          expectedVersion: 0,
          reason: 'Unauthenticated acceptance probe; must be denied.',
          definition: {
            schemaVersion: 1,
            enabled: true,
            effectiveFrom: new Date().toISOString(),
            effectiveUntil: null,
            mappings: [],
          },
        },
      },
    );
    expect(anonymousProposal.status()).toBe(401);
    await anonymousPage.screenshot({
      path: path.join(EVIDENCE_DIR, '00-signed-out-policy-access-denied.png'),
      fullPage: true,
    });
    // Keep contexts alive until afterAll: the Lambda Chromium build uses single-process mode, and
    // closing one context can tear down the shared browser process for the remaining workflows.
    expect(await readAcceptanceCounts()).toEqual({
      profiles: 0,
      rules: 0,
      assignments: 0,
      policy_heads: 0,
      proposals: 0,
      versions: 0,
      reference_templates: 1,
    });

    const preparerContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const preparerPage = await preparerContext.newPage();
    monitorBrowserPage(preparerPage);

    const preparerSession = await signIn(preparerPage, preparer);
    expect(preparerSession.principal?.roles).toContain('FINANCE_PREPARER');
    expect(preparerSession.principal?.assuranceLevel).toBe('MFA');
    expect(preparerSession.principal?.scopes).toEqual(
      expect.arrayContaining(['institution.view', 'limit.view', 'limit.modify']),
    );
    await openInstitutionPolicy(preparerPage, '01-institution-directory-from-menu.png');
    await assertProposedValuesVisible(preparerPage);
    expect(await preparerPage.getByRole('heading', { name: institutionName }).isVisible()).toBe(
      true,
    );

    await preparerPage
      .getByLabel('Tier policy reason')
      .fill('Arena 14 stop-point demonstration; no profile-backed proposal is being submitted.');
    const profileInputs = ['#kyc-limit-l1', '#kyc-limit-l2', '#kyc-limit-l3'];
    for (const selector of profileInputs) {
      expect(await preparerPage.locator(selector).inputValue()).toBe('');
    }
    const proposeButton = preparerPage.getByRole('button', { name: 'Propose tier-limit policy' });
    expect(await proposeButton.isDisabled()).toBe(true);
    const unsavedEffectiveFrom = await preparerPage
      .getByLabel('Tier policy effective from')
      .inputValue();
    expect(Number.isFinite(Date.parse(unsavedEffectiveFrom))).toBe(true);
    await preparerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '02-preparer-proposed-values-and-stop.png'),
      fullPage: true,
    });
    // Keep browser contexts alive until afterAll. The Lambda Chromium build runs in single-process
    // mode in this sandbox, and closing a context early can tear down the browser for later staff.

    const controllerContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const controllerPage = await controllerContext.newPage();
    monitorBrowserPage(controllerPage);
    const checkerSession = await signIn(controllerPage, controller);
    expect(checkerSession.principal?.roles).toContain('FINANCE_CONTROLLER');
    expect(checkerSession.principal?.assuranceLevel).toBe('MFA');
    expect(checkerSession.principal?.scopes).toEqual(
      expect.arrayContaining([
        'institution.view',
        'limit.view',
        'limit.modify',
        'privileged:approve',
      ]),
    );
    expect(checkerSession.sessionId).not.toBe(preparerSession.sessionId);
    await openInstitutionPolicy(controllerPage);
    await assertProposedValuesVisible(controllerPage);
    await controllerPage
      .getByText('No KYC tier-limit policy proposals.', { exact: true })
      .waitFor();
    await controllerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '03-controller-independent-review-no-proposal.png'),
      fullPage: true,
    });

    // A second, newly authenticated Controller session reopens the same institution workspace.
    const freshContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const freshPage = await freshContext.newPage();
    monitorBrowserPage(freshPage);
    const freshSession = await signIn(freshPage, controller);
    expect(freshSession.sessionId).not.toBe(checkerSession.sessionId);
    await openInstitutionPolicy(freshPage);
    await assertProposedValuesVisible(freshPage);
    await freshPage.getByText('No KYC tier-limit policy proposals.', { exact: true }).waitFor();
    await freshPage.screenshot({
      path: path.join(EVIDENCE_DIR, '04-fresh-controller-session-reopen.png'),
      fullPage: true,
    });

    const policyProposalWrites = apiResponses.filter(
      (item) => item.method === 'POST' && item.path.endsWith('/kyc-tier-limit-policy/proposals'),
    );
    expect(policyProposalWrites).toHaveLength(0);
    expect(proposalRequests).toHaveLength(0);
    expect(
      apiResponses.filter((item) => item.path.endsWith('/proposed-nigeria-mobile-money-defaults')),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'GET', status: 200 }),
        expect.objectContaining({ method: 'GET', status: 200 }),
        expect.objectContaining({ method: 'GET', status: 200 }),
      ]),
    );

    const finalCounts = await dataSource.query<Array<Record<string, number>>>(
      `SELECT
         (SELECT count(*)::int FROM limit_profiles WHERE kind <> 'SYSTEM') AS profiles,
         (SELECT count(*)::int FROM limit_rules) AS rules,
         (SELECT count(*)::int FROM limit_assignments) AS assignments,
         (SELECT count(*)::int FROM institution_kyc_limit_policy_heads) AS policy_heads,
         (SELECT count(*)::int FROM institution_kyc_limit_policy_proposals) AS proposals,
         (SELECT count(*)::int FROM institution_kyc_limit_policy_versions) AS versions,
         (SELECT count(*)::int FROM nigeria_mobile_money_policy_templates) AS reference_templates`,
    );
    expect(finalCounts[0]).toEqual({
      profiles: 0,
      rules: 0,
      assignments: 0,
      policy_heads: 0,
      proposals: 0,
      versions: 0,
      reference_templates: 1,
    });
    expect(browserErrors).toEqual([]);

    process.stdout.write(
      `${JSON.stringify(
        {
          acceptance: 'STOPPED_AT_PROFILE_CODE_REQUIREMENT',
          base: 'fresh full migration chain on marker-guarded socket-only disposable PostgreSQL',
          effectiveFrom: 'UI draft only; not submitted or persisted',
          staffSessions: {
            preparer: 'FINANCE_PREPARER, separate local development session',
            checker: 'FINANCE_CONTROLLER, independent session',
            reopen: 'new FINANCE_CONTROLLER session',
          },
          signedOutAccessDenied: true,
          proposedValuesVisible: true,
          referenceOnly: true,
          enforcementActivation: false,
          proposalWrites: policyProposalWrites.length,
          finalCounts: finalCounts[0],
          screenshots: fs.readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')),
        },
        null,
        2,
      )}\n`,
    );
  }, 180_000);

  it('seeds a fresh deployment, submits exactly one proposal, approves it independently, and reopens the saved decision', async () => {
    if (!browser || !dataSource || !preparer || !controller) {
      throw new Error('Arena 14 browser fixture did not initialize');
    }

    // The negative case above ran with zero profiles. Replace it with a second fresh database,
    // apply the ordinary migration chain, then install the three proposed profiles/rules through
    // the guarded deployment-setup helper before any staff member signs in.
    await resetForSeededDeployment();
    if (!dataSource || !deploymentProfiles || !preparer || !controller) {
      throw new Error('Seeded disposable deployment did not initialize');
    }
    expect(await readAcceptanceCounts()).toEqual({
      profiles: 3,
      rules: 6,
      assignments: 0,
      policy_heads: 0,
      proposals: 0,
      versions: 0,
      reference_templates: 1,
    });

    const preparerContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const preparerPage = await preparerContext.newPage();
    monitorBrowserPage(preparerPage);
    const preparerSession = await signIn(preparerPage, preparer);
    expect(preparerSession.principal?.roles).toContain('FINANCE_PREPARER');
    expect(preparerSession.principal?.assuranceLevel).toBe('MFA');
    expect(preparerSession.principal?.scopes).toEqual(
      expect.arrayContaining(['institution.view', 'limit.view', 'limit.modify']),
    );
    await openInstitutionPolicy(preparerPage);
    await assertProposedValuesVisible(preparerPage);
    await preparerPage
      .getByTestId('eligible-tier-limit-profiles')
      .filter({ hasText: '3 active configured profiles' })
      .waitFor();
    for (let tierIndex = 0; tierIndex < deploymentProfiles.profiles.length; tierIndex += 1) {
      const selector = `#kyc-limit-l${tierIndex + 1}`;
      for (const profile of deploymentProfiles.profiles) {
        await preparerPage
          .locator(`${selector} option[value="${profile.code}"]`)
          .waitFor({ state: 'attached' });
      }
    }

    const effectiveFrom = new Date(Date.now() - 60_000).toISOString();
    const effectiveUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await preparerPage.locator('#kyc-limit-l1').selectOption(deploymentProfiles.profiles[0]!.code);
    await preparerPage.locator('#kyc-limit-l2').selectOption(deploymentProfiles.profiles[1]!.code);
    await preparerPage.locator('#kyc-limit-l3').selectOption(deploymentProfiles.profiles[2]!.code);
    await preparerPage.getByLabel('Tier policy effective from').fill(effectiveFrom);
    await preparerPage.getByLabel('Tier policy effective until').fill(effectiveUntil);
    await preparerPage
      .getByLabel('Tier policy reason')
      .fill(
        'Arena 14 disposable Nigeria deployment; proposed tier profiles reviewed, enforcement remains off.',
      );
    await preparerPage.waitForFunction(() => {
      const profile = document.querySelector<HTMLSelectElement>('#kyc-limit-l1');
      return profile !== null && !profile.disabled;
    });
    for (const [index, profile] of deploymentProfiles.profiles.entries()) {
      const selector = `#kyc-limit-l${index + 1}`;
      expect(await preparerPage.locator(selector).inputValue()).toBe(profile.code);
    }
    await preparerPage
      .getByText(/OUTGOING DAILY_AMOUNT: ₦50,000.00/)
      .first()
      .waitFor();
    await preparerPage
      .getByText(/INCOMING WALLET_BALANCE_MAX: ₦300,000.00/)
      .first()
      .waitFor();
    await preparerPage
      .getByText(/INCOMING WALLET_BALANCE_MAX: ₦500,000.00/)
      .first()
      .waitFor();
    await preparerPage
      .getByText(/INCOMING WALLET_BALANCE_MAX: Unlimited/)
      .first()
      .waitFor();

    const submitButton = preparerPage.getByRole('button', { name: 'Propose tier-limit policy' });
    expect(await submitButton.isDisabled()).toBe(false);
    await preparerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '05-preparer-deployment-profiles-and-selections.png'),
      fullPage: true,
    });
    await submitButton.click();
    try {
      await preparerPage
        .getByText(/Policy proposal submitted\./)
        .waitFor({ state: 'visible', timeout: 30_000 });
    } catch {
      await preparerPage.screenshot({
        path: path.join(EVIDENCE_DIR, '06-proposal-submit-result.png'),
        fullPage: true,
      });
      const visibleText = (await preparerPage.locator('body').innerText()).slice(-2500);
      throw new Error(
        `Policy proposal was not confirmed. API response: ${JSON.stringify(proposalResponses.at(-1) ?? null)}. UI: ${visibleText}`,
      );
    }

    const proposalPath = `/api/v1/internal/institutions/${institutionId}/kyc-tier-limit-policy/proposals`;
    const submissions = proposalRequests.filter((request) => request.path === proposalPath);
    expect(submissions).toHaveLength(1);
    const submittedBody = submissions[0]?.body as {
      requestId?: string;
      expectedVersion?: number;
      reason?: string;
      definition?: {
        schemaVersion?: number;
        enabled?: boolean;
        effectiveFrom?: string;
        effectiveUntil?: string | null;
        mappings?: Array<Record<string, unknown>>;
      };
    };
    expect(submittedBody.expectedVersion).toBe(0);
    expect(submittedBody.reason).toBe(
      'Arena 14 disposable Nigeria deployment; proposed tier profiles reviewed, enforcement remains off.',
    );
    expect(submittedBody.definition).toEqual({
      schemaVersion: 1,
      enabled: true,
      effectiveFrom,
      effectiveUntil,
      mappings: deploymentProfiles.profiles.map((profile, index) => ({
        product: 'WALLET_TRANSFER',
        currency: 'NGN',
        serviceClass: null,
        tier: `LEVEL_${index + 1}`,
        disposition: 'PROFILE',
        profileCode: profile.code,
      })),
    });
    expect(submittedBody.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const proposalWriteResponses = apiResponses.filter(
      (response) => response.method === 'POST' && response.path === proposalPath,
    );
    expect(proposalWriteResponses).toHaveLength(1);
    expect(proposalWriteResponses[0]!.status).toBeGreaterThanOrEqual(200);
    expect(proposalWriteResponses[0]!.status).toBeLessThan(300);
    expect(
      apiMutations.filter(
        (mutation) =>
          mutation.path.startsWith('/api/v1/internal/limit-profiles') ||
          mutation.path.startsWith('/api/v1/internal/limit-rules'),
      ),
    ).toHaveLength(0);

    const openProposalRows = await dataSource.query<
      Array<{
        id: string;
        request_id: string;
        expected_version: number;
        definition: {
          schemaVersion: number;
          enabled: boolean;
          effectiveFrom: string;
          effectiveUntil: string | null;
          mappings: Array<Record<string, unknown>>;
        };
        state: string;
        maker_id: string;
        maker_session_id: string;
        checker_id: string | null;
        checker_session_id: string | null;
        reason: string;
        expires_at: Date;
        decided_at: Date | null;
      }>
    >(
      `SELECT id,request_id,expected_version,definition,state,maker_id,maker_session_id,
              checker_id,checker_session_id,reason,expires_at,decided_at
         FROM institution_kyc_limit_policy_proposals WHERE institution_id=$1`,
      [institutionId],
    );
    expect(openProposalRows).toHaveLength(1);
    const proposal = openProposalRows[0]!;
    expect(proposal.state).toBe('REQUESTED');
    expect(proposal.request_id).toBe(submittedBody.requestId);
    expect(proposal.expected_version).toBe(0);
    expect(proposal.maker_id).toBe(preparer.principalId);
    expect(proposal.maker_session_id).toBe(preparerSession.sessionId);
    expect(proposal.definition).toMatchObject({
      schemaVersion: 1,
      enabled: true,
      effectiveFrom,
      effectiveUntil,
    });
    expect(proposal.definition.mappings).toHaveLength(3);
    for (const [index, profile] of deploymentProfiles.profiles.entries()) {
      const mapping = proposal.definition.mappings[index];
      if (!mapping) throw new Error(`Missing persisted mapping for ${profile.tier}`);
      expect(mapping).toMatchObject({
        product: 'WALLET_TRANSFER',
        currency: 'NGN',
        serviceClass: null,
        tier: `LEVEL_${index + 1}`,
        disposition: 'PROFILE',
        profileCode: profile.code,
      });
      if (typeof mapping.profileDigest !== 'string')
        throw new Error(`Missing bound profile digest for ${profile.tier}`);
      expect(mapping.profileDigest).toMatch(/^[a-f0-9]{64}$/);
    }
    const proposalId = proposal.id;
    await preparerPage.getByTestId(`kyc-policy-proposal-${proposalId}`).waitFor();
    await preparerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '06-preparer-submitted-exact-proposal.png'),
      fullPage: true,
    });

    const controllerContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const controllerPage = await controllerContext.newPage();
    monitorBrowserPage(controllerPage);
    const controllerSession = await signIn(controllerPage, controller);
    expect(controllerSession.principal?.roles).toContain('FINANCE_CONTROLLER');
    expect(controllerSession.principal?.assuranceLevel).toBe('MFA');
    expect(controllerSession.principal?.scopes).toEqual(
      expect.arrayContaining([
        'institution.view',
        'limit.view',
        'limit.modify',
        'privileged:approve',
      ]),
    );
    expect(controllerSession.sessionId).not.toBe(preparerSession.sessionId);
    await openInstitutionPolicy(controllerPage);
    await assertReferenceAndEnforcementOff(controllerPage);
    await controllerPage
      .getByTestId('eligible-tier-limit-profiles')
      .filter({ hasText: '3 active configured profiles' })
      .waitFor();
    const controllerProposal = controllerPage.getByTestId(`kyc-policy-proposal-${proposalId}`);
    await controllerProposal.waitFor({ state: 'visible' });
    const reviewText = (await controllerProposal.textContent()) ?? '';
    expect(reviewText).toContain('REQUESTED');
    expect(reviewText).toContain(effectiveFrom);
    expect(reviewText).toContain(effectiveUntil);
    expect(reviewText).toContain('₦50,000.00');
    expect(reviewText).toContain('₦300,000.00');
    expect(reviewText).toContain('₦200,000.00');
    expect(reviewText).toContain('₦500,000.00');
    expect(reviewText).toContain('₦5,000,000.00');
    expect(reviewText).toContain('Unlimited');
    for (const profile of deploymentProfiles.profiles) expect(reviewText).toContain(profile.code);
    const approveButton = controllerProposal.getByRole('button', { name: 'Approve proposal' });
    await approveButton.waitFor({ state: 'visible' });
    expect(await approveButton.isDisabled()).toBe(false);
    await controllerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '07-controller-reviews-values-and-effective-dates.png'),
      fullPage: true,
    });

    await approveButton.click();
    await controllerPage.getByText(/Proposal .* approved\./).waitFor({ state: 'visible' });
    await controllerPage
      .getByTestId(`kyc-policy-proposal-${proposalId}`)
      .filter({ hasText: 'APPROVED' })
      .waitFor({ state: 'visible' });
    await controllerPage
      .getByTestId('institution-kyc-limit-lifecycle')
      .filter({ hasText: 'APPROVED — RUNTIME ACTIVATION OFF; NOT ACTIVE' })
      .waitFor({ state: 'visible' });
    await controllerPage.getByText('Inactive by deployment configuration').waitFor();
    await controllerPage
      .getByRole('list', { name: 'Effective tier profile mappings' })
      .waitFor({ state: 'visible' });
    await controllerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '08-controller-approved-enforcement-off.png'),
      fullPage: true,
    });

    const approvedProposalRows = await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT id,institution_id,request_id,expected_version,definition,state,maker_id,maker_session_id,
              checker_id,checker_session_id,reason,expires_at,decided_at
         FROM institution_kyc_limit_policy_proposals WHERE institution_id=$1`,
      [institutionId],
    );
    expect(approvedProposalRows).toHaveLength(1);
    const approvedProposal = approvedProposalRows[0]!;
    expect(approvedProposal.id).toBe(proposalId);
    expect(approvedProposal.state).toBe('APPROVED');
    expect(approvedProposal.maker_id).toBe(preparer.principalId);
    expect(approvedProposal.maker_session_id).toBe(preparerSession.sessionId);
    expect(approvedProposal.checker_id).toBe(controller.principalId);
    expect(approvedProposal.checker_session_id).toBe(controllerSession.sessionId);

    const policyHeadRows = await dataSource.query<
      Array<{ version: number; last_proposal_id: string }>
    >(
      `SELECT version,last_proposal_id FROM institution_kyc_limit_policy_heads WHERE institution_id=$1`,
      [institutionId],
    );
    expect(policyHeadRows).toEqual([{ version: 1, last_proposal_id: proposalId }]);
    const versionRows = await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT institution_id,version,proposal_id,definition,maker_id,checker_id,approved_at
         FROM institution_kyc_limit_policy_versions WHERE institution_id=$1`,
      [institutionId],
    );
    expect(versionRows).toHaveLength(1);
    expect(versionRows[0]).toMatchObject({
      institution_id: institutionId,
      version: 1,
      proposal_id: proposalId,
      maker_id: preparer.principalId,
      checker_id: controller.principalId,
      definition: proposal.definition,
    });

    const protectedDecisionRows = await dataSource.query<Array<Record<string, unknown>>>(
      `SELECT proposal_id,institution_id,expected_version,payload_digest,decision,
              maker_principal_id,maker_session_id,checker_principal_id,checker_session_id,
              assurance_level,decided_at,expires_at
         FROM protected_authority.institution_kyc_limit_decisions WHERE proposal_id=$1`,
      [proposalId],
    );
    expect(protectedDecisionRows).toHaveLength(1);
    expect(protectedDecisionRows[0]).toMatchObject({
      proposal_id: proposalId,
      institution_id: institutionId,
      expected_version: 0,
      decision: 'APPROVED',
      maker_principal_id: preparer.principalId,
      maker_session_id: preparerSession.sessionId,
      checker_principal_id: controller.principalId,
      checker_session_id: controllerSession.sessionId,
      assurance_level: 'MFA',
    });
    expect(protectedDecisionRows[0]!.payload_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(await readAcceptanceCounts()).toEqual({
      profiles: 3,
      rules: 6,
      assignments: 0,
      policy_heads: 1,
      proposals: 1,
      versions: 1,
      reference_templates: 1,
    });

    const freshControllerContext: BrowserContext = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
    });
    const freshControllerPage = await freshControllerContext.newPage();
    monitorBrowserPage(freshControllerPage);
    const freshControllerSession = await signIn(freshControllerPage, controller);
    expect(freshControllerSession.principal?.roles).toContain('FINANCE_CONTROLLER');
    expect(freshControllerSession.sessionId).not.toBe(controllerSession.sessionId);
    await openInstitutionPolicy(freshControllerPage);
    await assertReferenceAndEnforcementOff(freshControllerPage);
    await freshControllerPage
      .getByTestId('institution-kyc-limit-lifecycle')
      .filter({ hasText: 'APPROVED — RUNTIME ACTIVATION OFF; NOT ACTIVE' })
      .waitFor({ state: 'visible' });
    await freshControllerPage.getByText('Inactive by deployment configuration').waitFor();
    const reopenedProposal = freshControllerPage.getByTestId(`kyc-policy-proposal-${proposalId}`);
    await reopenedProposal.filter({ hasText: 'APPROVED' }).waitFor({ state: 'visible' });
    const reopenedText = (await reopenedProposal.textContent()) ?? '';
    expect(reopenedText).toContain(controller.principalId);
    expect(reopenedText).toContain(effectiveFrom);
    expect(reopenedText).toContain(effectiveUntil);
    expect(reopenedText).toContain('₦50,000.00');
    expect(reopenedText).toContain('₦300,000.00');
    expect(reopenedText).toContain('₦200,000.00');
    expect(reopenedText).toContain('₦500,000.00');
    expect(reopenedText).toContain('₦5,000,000.00');
    expect(reopenedText).toContain('Unlimited');
    const approvedMappings = freshControllerPage.getByRole('list', {
      name: 'Effective tier profile mappings',
    });
    const approvedMappingText = (await approvedMappings.textContent()) ?? '';
    for (const profile of deploymentProfiles.profiles)
      expect(approvedMappingText).toContain(profile.code);
    await freshControllerPage.screenshot({
      path: path.join(EVIDENCE_DIR, '09-fresh-controller-reopens-saved-decision.png'),
      fullPage: true,
    });

    const finalProposalSubmissions = proposalRequests.filter(
      (request) => request.path === proposalPath,
    );
    expect(finalProposalSubmissions).toHaveLength(1);
    const staffCatalogueMutations = apiMutations.filter(
      (mutation) =>
        mutation.path.startsWith('/api/v1/internal/limit-profiles') ||
        mutation.path.startsWith('/api/v1/internal/limit-rules'),
    );
    expect(staffCatalogueMutations).toHaveLength(0);
    expect(browserErrors).toEqual([]);

    process.stdout.write(
      `${JSON.stringify(
        {
          acceptance: 'PROPOSAL_APPROVED_AND_REOPENED; RUNTIME_ENFORCEMENT_OFF',
          testedEnvironment:
            'fresh full migration chain on marker-guarded socket-only disposable PostgreSQL',
          deploymentSetup: {
            source: 'guarded disposable deployment fixture, before staff sign-in',
            profileCount: deploymentProfiles.profileCount,
            ruleCount: deploymentProfiles.ruleCount,
            profileCodes: deploymentProfiles.profiles.map((profile) => profile.code),
            ruleEffectiveFrom: deploymentProfiles.ruleEffectiveFrom,
          },
          workflow: {
            menuPath: 'Admin Web → Institutions → institution workspace → KYC tier-limit policy',
            preparerRole: preparerSession.principal?.roles,
            controllerRole: controllerSession.principal?.roles,
            distinctStaffSessions: preparerSession.sessionId !== controllerSession.sessionId,
            freshControllerSession:
              freshControllerSession.sessionId !== controllerSession.sessionId,
            proposalId,
            requestId: submittedBody.requestId,
            effectiveFrom,
            effectiveUntil,
            policyVersionCreated: 1,
            protectedDecision: 'APPROVED · MFA · separate principal/session',
            enforcementActivationEnabled: false,
            assignmentsCreated: 0,
            proposalSubmissions: finalProposalSubmissions.length,
            staffProfileOrRuleWrites: staffCatalogueMutations.length,
            finalCounts: await readAcceptanceCounts(),
            screenshots: fs.readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')),
          },
        },
        null,
        2,
      )}\n`,
    );
  }, 240_000);
});
