/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-require-imports */
/**
 * G01/G02 — Agent directory + Agent record workspace, explicit real-browser coverage.
 *
 * Why this suite exists
 * ---------------------
 * G01 (Agent directory: status + search filters) and G02 (Agent record workspace:
 * open, Back preserving filters and focus, reopen the same record, Activity gated by
 * `transaction.view`) were previously covered only by a mocked jsdom test
 * (apps/admin-web/__tests__/g02-record-workspace.test.tsx) and by manual browser
 * acceptance. This suite proves the same contract end to end: a real Chromium drives
 * the real Admin Web (Vite), which proxies to the real API booted here from
 * `AppModule` against a disposable PostgreSQL database, with real seeded workforce
 * principals, real authorization guards and a synthetic Agent seeded through the
 * product's own class/application/lifecycle/wallet/ledger services.
 *
 * How it runs in CI without a workflow change
 * -------------------------------------------
 * `jest.integration.config.js` matches `*.integration.spec.ts`, and
 * `scripts/run-pg-integration-tests.js` (npm run test:pg) discovers suites with
 * `--listTests`, so this file is picked up by the existing backend-postgres job with
 * no ci.yml edit. That job already, before `npm run test:pg`:
 *   - installs Admin Web dependencies and Playwright Chromium, exporting
 *     HISTORY_MATRIX_CHROMIUM_PATH, and
 *   - starts Vite on http://127.0.0.1:5173 with ADMIN_WEB_DEV_AUTH_MOCK=false and
 *     ADMIN_WEB_DEV_PROXY_TARGET=http://127.0.0.1:3099.
 * This suite therefore binds its API to 127.0.0.1:3099 (the port Vite proxies to,
 * exactly like the transaction-history browser matrix) and drives Chromium from
 * HISTORY_MATRIX_CHROMIUM_PATH. There is deliberately NO opt-in env gate: an
 * env-gated suite would be silently inert inside `test:pg` (the history matrix is
 * HTTP-only there for exactly that reason, and A9 is inert without its runner).
 * Instead this suite FAILS with a specific message when Chromium, Vite or the
 * proxied backend is missing — a gate that quietly does nothing is worse than no
 * gate. Local prerequisites are the same: disposable PostgreSQL (the pg harness
 * enforces it), Vite on 5173 proxying to 3099, and a Chromium binary
 * (G01_G02_CHROMIUM_PATH / HISTORY_MATRIX_CHROMIUM_PATH, else @sparticuz/chromium).
 *
 * Principals (discovered, then asserted — catalogue drift must break this suite)
 * ------------------------------------------------------------------------------
 * All eleven seeded local roles are authenticated over the real session endpoint and
 * their real scopes inspected. The entitled principal must hold `agent.view` AND
 * `transaction.view` (preference: FINANCE_AUDITOR — a non-super-admin holder of
 * both); the restricted principal must hold `agent.view` WITHOUT `transaction.view`
 * (preference: AGENT_NETWORK_MANAGER, then ADMINISTRATOR). SUPER_ADMIN is never
 * used, so nothing leans on non-production widening. If no such pair exists the
 * suite fails rather than asserting against the wrong scopes.
 *
 * Activity and the restricted expectation
 * ---------------------------------------
 * The synthetic activity is one AGENT_FUNDING ledger journal (metadata
 * direction=FUND, agentId) credited to the Agent's wallet, with a unique synthetic
 * reference/narration. With `transaction.view` the Activity tab must show it (the
 * unified stream) and offer the transaction-visibility section. Without
 * `transaction.view` the Activity tab must be restricted: no transaction section,
 * no loadable unified stream, and the synthetic reference/narration must appear in
 * neither the rendered page nor any API response body the browser received; the
 * direct activity API reads with the restricted token must also refuse (403) and
 * leak nothing. NOTE: at the time of writing the unified-history panel and
 * GET /internal/agents/:id/transactions are gated by `agent.view` alone
 * (AgentNetworkScreen canViewUnifiedHistory; AdminAgentController.getTransactions;
 * route-policy-registry), so the restricted assertions are expected to FAIL until
 * that gate is reconciled with `transaction.view` or the product contract is
 * explicitly changed. That failure is the coverage working, not a flake: see
 * MANIFEST.txt in the prepared batch.
 *
 * Evidence: screenshots + results.json under data/validation/g01-g02-agent-record/
 * (override G01_G02_OUT). Synthetic data only; no passwords, tokens or principal
 * ids are written to evidence.
 */
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/operations/audit.service';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AgentStatus } from '../src/agent/agent.enums';
import { WalletService } from '../src/wallet/wallet.service';
import { LedgerService } from '../src/ledger/ledger.service';
import { LedgerEntryDirection } from '../src/ledger/ledger.enums';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

const seed = require('../scripts/local-dev-seed-11-roles.js');

const OUT = resolve(process.env.G01_G02_OUT || 'data/validation/g01-g02-agent-record');
const ORIGIN =
  process.env.G01_G02_ORIGIN || process.env.HISTORY_MATRIX_ORIGIN || 'http://127.0.0.1:5173';
const API_PORT = 3099; // the port CI's Vite dev server proxies to; see header.
const WIDTHS = [390, 1440] as const;

interface PrincipalFixture {
  role: string;
  email: string;
  password: string;
  accessToken: string;
  principalType: string | null;
  scopes: string[];
}

describe('G01/G02 Agent directory and record workspace (real browser, real PostgreSQL)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let browser: Browser;
  let browserVersion: string | null = null;
  let entitled: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8);
  const businessName = `G01G02 Synthetic Agent ${suffix}`;
  const agentReference = `G01G02-AGT-${suffix}`;
  const activityReference = `G01G02-ACT-${suffix}`;
  const activityNarration = `G01G02 synthetic funding ${suffix}`;
  let agentId = '';
  const screenshots: string[] = [];
  const checks: Record<string, unknown> = {};
  const oldEnv = { ...process.env };

  beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });
    process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';
    process.env.NOTIFICATION_WORKER_ENABLED = 'false';
    process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';

    // Fail loudly instead of skipping: prerequisites are part of the contract.
    const chromiumPath = resolveChromiumPath();

    dataSource = await createIntegrationDataSource('g01g02browser');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await seed.seedLocalRoles(dataSource, app.get('A2_WORKFORCE_CONFIG'), app.get(AuditService));

    await seedSyntheticAgent();
    ({ entitled, restricted } = await discoverPrincipals());
    checks.entitledRole = entitled.role;
    checks.restrictedRole = restricted.role;

    // Bind the exact port Vite proxies to, then prove the browser origin reaches
    // THIS api through the proxy. If Vite is absent or proxying elsewhere, fail:
    // assertions against a different backend would prove nothing.
    await app.listen(API_PORT, '127.0.0.1');
    await waitForProxiedBackend();

    const { chromium } = require('playwright');
    browser = await chromium.launch({
      executablePath: chromiumPath.path,
      args: chromiumPath.args,
      headless: true,
    });
    browserVersion = browser.version();
  }, 300000);

  afterAll(async () => {
    try {
      writeFileSync(
        resolve(OUT, 'results.json'),
        JSON.stringify(
          {
            result: Object.values(checks).some((v) => v === 'FAIL') ? 'FAIL' : 'PASS',
            executedAt: new Date().toISOString(),
            testedCommit: (() => {
              try {
                return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
              } catch {
                return null;
              }
            })(),
            browserVersion,
            realBrowser: Boolean(browserVersion),
            realPostgresql: true,
            adminWebOrigin: ORIGIN,
            apiPort: API_PORT,
            syntheticData: true,
            agentReference,
            activityReference,
            widths: WIDTHS,
            checks,
            screenshots,
            boundaries: [
              'Synthetic Agent, decoy and funding journal seeded through product services in a disposable database',
              'Entitled principal holds agent.view + transaction.view; restricted holds agent.view without transaction.view; SUPER_ADMIN unused',
              'Restricted Activity must show no synthetic activity text and receive no activity response body',
            ],
          },
          null,
          2,
        ),
      );
    } finally {
      await browser?.close().catch(() => undefined);
      await app?.close().catch(() => undefined);
      if (dataSource) await destroyIntegrationDataSource(dataSource);
      process.env = oldEnv;
    }
  }, 120000);

  function resolveChromiumPath(): { path: string; args: string[] } {
    const fromEnv = process.env.G01_G02_CHROMIUM_PATH || process.env.HISTORY_MATRIX_CHROMIUM_PATH;
    // Same @sparticuz/chromium fallback (and arg filtering) as the history matrix.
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
        'No Chromium binary: set G01_G02_CHROMIUM_PATH or HISTORY_MATRIX_CHROMIUM_PATH ' +
          '(CI exports the latter before test:pg). A real browser is required; this suite does not skip.',
      );
    }
    if (!existsSync(path)) {
      throw new Error(`Chromium path points at a missing file: ${path}`);
    }
    return {
      path,
      args: (fallback.args ?? []).filter((arg: string) => arg !== '--single-process'),
    };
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

  async function seedSyntheticAgent(): Promise<void> {
    const agentClassService = app.get(AgentClassService);
    const agentAppService = app.get(AgentApplicationService);
    const lifecycleService = app.get(AgentLifecycleService);
    const walletService = app.get(WalletService);
    const ledger = app.get(LedgerService);

    const cls = await agentClassService.create({
      reference: `cls-g01g02-${suffix}`,
      code: `G01G02-${suffix.toUpperCase()}`,
      name: 'G01G02 Synthetic Class',
      isActive: true,
      applicableServices: [],
      actor: 'g01g02-fixture',
    });

    const activate = async (reference: string, name: string) => {
      const application = await agentAppService.create({
        agentClassId: cls.id,
        applicantReference: reference,
        businessName: name,
        contactEmail: `g01g02-${suffix}@example.invalid`,
        actor: 'g01g02-fixture',
      });
      await agentAppService.submit(application.id, 'g01g02-fixture');
      // Approval is a governed multi-actor flow; the history matrix fixture uses the
      // same direct status transition in its disposable database.
      await dataSource.query(
        `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
        [application.id],
      );
      const agent = await lifecycleService.activateFromApplication(
        application.id,
        'g01g02-fixture',
      );
      expect(agent.status).toBe(AgentStatus.ACTIVE);
      expect(agent.reference).toBe(reference);
      return agent;
    };

    const agent = await activate(agentReference, businessName);
    agentId = agent.id;
    // Decoy matching the same search term but SUSPENDED: the ACTIVE status filter
    // must exclude it, so the filtered directory shows exactly one row.
    const decoy = await activate(`${agentReference}-DECOY`, `${businessName} Suspended`);
    await dataSource.query(`UPDATE agents SET status='SUSPENDED' WHERE id=$1`, [decoy.id]);

    const wallet = await walletService.createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `g01g02-wallet-${agent.id}-${randomUUID()}`,
    });
    const walletLedger: Array<{ ledger_account_id: string }> = await dataSource.query(
      `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
      [wallet.id],
    );
    const assetRows: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
    );
    expect(assetRows[0]?.id).toBeTruthy();
    await ledger.postJournal({
      idempotencyKey: `g01g02-fund-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      reference: activityReference,
      description: activityNarration,
      metadata: { direction: 'FUND', agentId: agent.id },
      lines: [
        {
          accountId: assetRows[0]!.id,
          direction: LedgerEntryDirection.DEBIT,
          amountMinor: '12345',
        },
        {
          accountId: walletLedger[0]!.ledger_account_id,
          direction: LedgerEntryDirection.CREDIT,
          amountMinor: '12345',
        },
      ],
    });
  }

  async function discoverPrincipals(): Promise<{
    entitled: PrincipalFixture;
    restricted: PrincipalFixture;
  }> {
    const fixtures: PrincipalFixture[] = [];
    for (const role of seed.ROLES as string[]) {
      const response = await request(app.getHttpServer())
        .post('/api/v1/internal/a2/workforce/local-admin-sessions')
        .send({ email: seed.emailFor(role), password: seed.passwordFor(role) })
        .expect(201);
      fixtures.push({
        role,
        email: seed.emailFor(role),
        password: seed.passwordFor(role),
        accessToken: response.body.accessToken,
        principalType: response.body.principal?.type ?? null,
        scopes: response.body.principal?.scopes ?? [],
      });
    }
    const pick = (preference: string[], predicate: (f: PrincipalFixture) => boolean) =>
      preference
        .map((role) => fixtures.find((f) => f.role === role))
        .find((f): f is PrincipalFixture => Boolean(f && predicate(f))) ??
      fixtures.find((f) => f.role !== 'SUPER_ADMIN' && predicate(f));
    const entitledFixture = pick(
      ['FINANCE_AUDITOR'],
      (f) => f.scopes.includes('agent.view') && f.scopes.includes('transaction.view'),
    );
    const restrictedFixture = pick(
      ['AGENT_NETWORK_MANAGER', 'ADMINISTRATOR'],
      (f) => f.scopes.includes('agent.view') && !f.scopes.includes('transaction.view'),
    );
    if (!entitledFixture || !restrictedFixture) {
      throw new Error(
        'Seeded catalogue must provide a non-super-admin principal with agent.view+transaction.view ' +
          'and one with agent.view without transaction.view; ' +
          `saw ${fixtures.map((f) => `${f.role}:[agent.view=${f.scopes.includes('agent.view')},transaction.view=${f.scopes.includes('transaction.view')}]`).join(' ')}`,
      );
    }
    return { entitled: entitledFixture, restricted: restrictedFixture };
  }

  async function signIn(
    fixture: PrincipalFixture,
    width: number,
  ): Promise<{ context: BrowserContext; page: Page; responseBodies: string[] }> {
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
  }

  async function openAgentDirectory(page: Page, width: number): Promise<void> {
    if (width < 1024) {
      await page.getByTestId('mobile-menu-toggle').click();
      const section = page.getByTestId('mobile-section-agents');
      await section.waitFor({ timeout: 30000 });
      if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click();
      await page.getByTestId('mobile-nav-agents').click();
    } else {
      const section = page.getByTestId('section-agents');
      await section.waitFor({ timeout: 30000 });
      if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click();
      await page.getByTestId('nav-agents').click();
    }
    await page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 30000 });
  }

  async function shot(page: Page, name: string): Promise<void> {
    await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true });
    screenshots.push(`${name}.png`);
  }

  /**
   * G01 + G02 directory/record contract, shared by both principals and widths:
   * status+search filters -> exactly the ACTIVE synthetic row -> open record
   * (focus on its heading) -> Back (filters kept, focus on directory heading) ->
   * reopen the same record -> Activity tab.
   */
  async function driveToActivity(
    fixture: PrincipalFixture,
    width: number,
    label: string,
  ): Promise<{ context: BrowserContext; page: Page; responseBodies: string[] }> {
    const session = await signIn(fixture, width);
    const { page } = session;
    await openAgentDirectory(page, width);

    const status = page.getByRole('combobox', { name: 'Status', exact: true });
    await status.selectOption('ACTIVE');
    const search = page.getByLabel('Agent business name, reference or ID');
    await search.fill(businessName);
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === 'GET' &&
        url.pathname === '/api/v1/internal/agents' &&
        url.searchParams.get('status') === 'ACTIVE' &&
        url.searchParams.get('search') === businessName
      );
    });
    await page.getByRole('button', { name: 'Search agents', exact: true }).click();
    expect((await filtered).status()).toBe(200);

    const row = page
      .getByRole('row')
      .filter({ has: page.getByText(businessName, { exact: true }) });
    await row.getByText(agentReference, { exact: true }).waitFor({ timeout: 30000 });
    expect(await row.count()).toBe(1);
    await shot(page, `${label}-${width}-directory-filtered`);

    await row.getByRole('button', { name: 'Open Agent', exact: true }).click();
    const workspace = page.getByTestId('agent-record-workspace');
    await workspace.waitFor({ timeout: 30000 });
    await workspace.getByText(agentReference, { exact: true }).first().waitFor();
    await page.waitForFunction(
      (reference) => document.activeElement?.textContent?.trim() === reference,
      agentReference,
      { timeout: 30000 },
    );
    await shot(page, `${label}-${width}-record-overview`);

    await page.getByRole('button', { name: 'Back to directory', exact: true }).click();
    await page.getByRole('combobox', { name: 'Status', exact: true }).waitFor({ timeout: 30000 });
    expect(await page.getByRole('combobox', { name: 'Status', exact: true }).inputValue()).toBe(
      'ACTIVE',
    );
    expect(await page.getByLabel('Agent business name, reference or ID').inputValue()).toBe(
      businessName,
    );
    await page.waitForFunction(
      () => document.activeElement === document.getElementById('agent-directory'),
      undefined,
      { timeout: 30000 },
    );
    await shot(page, `${label}-${width}-back-filters-kept`);

    const reopenedRow = page
      .getByRole('row')
      .filter({ has: page.getByText(businessName, { exact: true }) });
    await reopenedRow.getByText(agentReference, { exact: true }).waitFor({ timeout: 30000 });
    expect(await reopenedRow.count()).toBe(1);
    await reopenedRow.getByRole('button', { name: 'Open Agent', exact: true }).click();
    await page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
    await page.waitForFunction(
      (reference) => document.activeElement?.textContent?.trim() === reference,
      agentReference,
      { timeout: 30000 },
    );

    const activityTab = page.getByTestId('agent-record-tab-activity');
    await activityTab.click();
    await page.waitForFunction(
      () =>
        document.getElementById('agent-record-tab-activity')?.getAttribute('aria-selected') ===
        'true',
      undefined,
      { timeout: 30000 },
    );
    return session;
  }

  for (const width of WIDTHS) {
    it(`G01/G02 at ${width}px: entitled principal filters, opens, Back keeps filters+focus, reopens, Activity shows synthetic activity`, async () => {
      const { context, page } = await driveToActivity(entitled, width, 'entitled');
      try {
        // Transaction-visibility section is offered only with transaction.view.
        await page
          .getByRole('button', { name: 'Load Agent transactions', exact: true })
          .waitFor({ timeout: 30000 });
        await page.getByRole('button', { name: 'Load Agent transactions', exact: true }).click();
        await page
          .getByText('Cash-to-Cash transfers · first page (up to 10)', { exact: true })
          .waitFor({ timeout: 30000 });

        await page.getByRole('button', { name: 'Load unified stream', exact: true }).click();
        // Scope to the synthetic entry inside the unified stream. A page-wide
        // getByText('AGENT_FUNDING').first() resolves to the hidden
        // <code>AGENT_FUNDING</code> in the Overview tab's class-readiness list
        // (all record tab panels stay mounted; inactive panels are display:none),
        // and the unified panel's own service-filter <option> is hidden too, so
        // that locator can never become visible even when the entitled Activity
        // entry is on screen. Asserting the type inside the one list item that
        // carries the synthetic reference is strictly stronger: it proves this
        // entry, not some other AGENT_FUNDING text elsewhere in the record.
        const activityItem = page
          .getByRole('region', { name: 'Unified Agent transaction stream', exact: true })
          .getByRole('listitem')
          .filter({ has: page.getByText(activityReference, { exact: true }) });
        await activityItem.waitFor({ timeout: 30000 });
        expect(await activityItem.count()).toBe(1);
        await activityItem
          .getByText(activityReference, { exact: true })
          .waitFor({ timeout: 30000 });
        await activityItem
          .getByText('AGENT_FUNDING', { exact: true })
          .waitFor({ timeout: 30000 });
        await shot(page, `entitled-${width}-activity`);
        checks[`entitled${width}`] = 'PASS';
      } catch (error) {
        checks[`entitled${width}`] = 'FAIL';
        throw error;
      } finally {
        await context.close();
      }
    }, 240000);

    it(`G01/G02 at ${width}px: restricted principal (no transaction.view) gets restricted Activity with no activity text/response leak`, async () => {
      const { context, page, responseBodies } = await driveToActivity(
        restricted,
        width,
        'restricted',
      );
      try {
        // Give any auto-loading activity read a chance to land before judging leak.
        await page.waitForTimeout(1500);
        const loadTransactions = page.getByRole('button', {
          name: 'Load Agent transactions',
          exact: true,
        });
        const loadUnified = page.getByRole('button', {
          name: 'Load unified stream',
          exact: true,
        });
        const facts: Record<string, unknown> = {
          transactionSectionOffered: (await loadTransactions.count()) > 0,
          unifiedLoadOffered: (await loadUnified.count()) > 0,
        };
        // If the UI offers to load activity to a principal without transaction.view,
        // take it up: restricted must mean the data does not arrive, not merely
        // that nobody clicked.
        if (facts.unifiedLoadOffered) {
          await loadUnified.click();
          await page.waitForTimeout(3000);
        }
        await shot(page, `restricted-${width}-activity`);
        const domText = await page.locator('body').innerText();
        facts.activityReferenceInDom = domText.includes(activityReference);
        facts.activityNarrationInDom = domText.includes(activityNarration);
        facts.activityReferenceInResponses = responseBodies.some((body) =>
          body.includes(activityReference),
        );
        facts.activityNarrationInResponses = responseBodies.some((body) =>
          body.includes(activityNarration),
        );
        facts.forbiddenNoticeShown =
          (await page.getByTestId('agent-unified-history-forbidden').count()) > 0;
        checks[`restricted${width}Facts`] = facts;
        expect(facts).toEqual({
          transactionSectionOffered: false,
          unifiedLoadOffered: false,
          activityReferenceInDom: false,
          activityNarrationInDom: false,
          activityReferenceInResponses: false,
          activityNarrationInResponses: false,
          forbiddenNoticeShown: false,
        });
        checks[`restricted${width}`] = 'PASS';
      } catch (error) {
        checks[`restricted${width}`] = 'FAIL';
        throw error;
      } finally {
        await context.close();
      }
    }, 240000);
  }

  it('direct activity API reads refuse the restricted principal and serve the entitled one', async () => {
    const read = (path: string, fixture: PrincipalFixture) =>
      request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${fixture.accessToken}`);

    const entitledUnified = await read(
      `/api/v1/internal/agents/${agentId}/transactions?page=1&limit=20`,
      entitled,
    ).expect(200);
    expect(JSON.stringify(entitledUnified.body)).toContain(activityReference);

    for (const path of [
      `/api/v1/internal/agents/${agentId}/transactions?page=1&limit=20`,
      `/api/v1/internal/admin/cash-to-cash/transfers?page=1&limit=10&agentId=${agentId}`,
    ]) {
      const denied = await read(path, restricted);
      expect({ path, status: denied.status }).toEqual({ path, status: 403 });
      expect(JSON.stringify(denied.body)).not.toContain(activityReference);
      expect(JSON.stringify(denied.body)).not.toContain(activityNarration);
    }
    checks.directApi = 'PASS';
  }, 120000);
});
