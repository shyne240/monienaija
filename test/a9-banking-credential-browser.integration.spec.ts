/**
 * Arena 9 — Monnify credential profiles, real-browser acceptance.
 *
 * What this proves, and why it is built this way
 * ---------------------------------------------
 * Every other test in this change verifies one layer. This one verifies the *seam* an operator
 * actually touches: a real Chromium browser drives the real Admin Web, which makes real HTTP to a
 * real API, which runs its real authorization guards against a real PostgreSQL database holding real
 * seeded grants and writes real rows through the real migration chain.
 *
 * Nothing in that chain is stubbed. The single synthesized element is the **remote provider leg**,
 * because the Monnify sandbox host is unreachable from CI. That leg is
 * `RecordingDeterministicMonnifyTransport`: it answers like Monnify and *records* what it was asked,
 * so the assertions can prove which credential reached the wire rather than merely that a screen
 * looked convincing.
 *
 * The limitation is stated plainly here, in the evidence file and in the PR: this proves the
 * platform's half of the conversation, not Monnify's. It is also *injected* rather than configured —
 * `buildBankingRegistry` refuses an injected transport unless `BANKING_DETERMINISTIC_PROVIDER_TRANSPORT`
 * marks the process as a deterministic run, so no deployment can substitute one by accident.
 *
 * One API, one database
 * ---------------------
 * This suite owns the API process that the browser talks to. It boots the real `AppModule` against a
 * disposable database, listens on an ephemeral port, and passes that origin to the Admin Web through
 * the Vite dev-server proxy (`ADMIN_WEB_DEV_PROXY_TARGET`). That matters: if the browser reached a
 * *different* API the assertions would be about two unrelated databases.
 *
 * Authorization under the production rule
 * ---------------------------------------
 * `NODE_ENV=test` would switch on the non-production widening that also lets a SUPER_ADMIN approve.
 * That widening is deliberately not relied on: the principals are a FINANCE_PREPARER (maker) and a
 * FINANCE_CONTROLLER (checker), which are the two roles the catalogue assigns
 * `banking.provider.propose` and `banking.provider.approve` to. The second test asserts that grant
 * matrix directly, so a catalogue drift breaks this suite instead of silently widening who may
 * publish a credential.
 *
 * Failure, not skipping
 * ---------------------
 * This suite is a gate. It is inert unless `A9_BROWSER_ACCEPTANCE=yes`; once enabled it **fails with
 * a specific message** if the browser binary, the Admin Web server or the backend is missing. It
 * never reports a pass for work it did not do.
 */

import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import type { Browser, Page } from 'playwright';

import { BankingProviderRegistry } from '../src/banking/banking-provider.registry';
import { BankingCredentialProfileService } from '../src/banking/banking-credential-profile.service';
import { GovernedMonnifyCredentialSource } from '../src/banking/banking-credential-source';
import { MonnifyProvider } from '../src/banking/monnify/monnify.provider';
import {
  DETERMINISTIC_TRANSPORT_FLAG,
  DETERMINISTIC_TRANSPORT_VALUE,
} from '../src/banking/monnify/monnify.http';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import {
  emailFor as syntheticEmailFor,
  passwordFor as syntheticPasswordFor,
  seedLocalRoles,
} from './support/settlement-synthetic-roles';
import {
  createDeterministicTransport,
  type RecordingDeterministicMonnifyTransport,
} from './support/deterministic-monnify-transport';

const ENABLED = process.env.A9_BROWSER_ACCEPTANCE === 'yes';
const OUT = resolve(process.env.A9_BROWSER_OUT || 'data/validation/a9-banking-credential-browser');

/**
 * The two principals the proof runs on. Two *distinct* identities separated by capability — a
 * FINANCE_PREPARER proposes, a FINANCE_CONTROLLER approves — which is the production arrangement.
 * Neither is a SUPER_ADMIN, so nothing here leans on the non-production approval widening.
 *
 * They are seeded by `seedLocalRoles`, the repository's disposable-cluster fixture, which refuses to
 * run outside a confirmed throwaway database. The suite seeds them itself rather than depending on
 * some earlier step having populated a particular database name: that coupling is how a test ends up
 * asserting against the wrong data.
 */
const MAKER_ROLE = 'FINANCE_PREPARER';
const CHECKER_ROLE = 'FINANCE_CONTROLLER';
const MAKER = { email: syntheticEmailFor(MAKER_ROLE), password: syntheticPasswordFor(MAKER_ROLE) };
const CHECKER = {
  email: syntheticEmailFor(CHECKER_ROLE),
  password: syntheticPasswordFor(CHECKER_ROLE),
};

/** The profile the deployment already holds. The run proves *rotation* away from it. */
const ORIGINAL = {
  apiKey: 'MK_TEST_BROWSERLEGACY1001',
  secretKey: 'BROWSER_LEGACY_SECRET_0002',
  clientSecret: 'BROWSER_LEGACY_CLIENT_0003',
  contractCode: 'BROWSERLEGACY',
  disbursementSourceAccountNumber: '7000000123',
};
/** What the operator types into the browser. */
const ROTATED = {
  apiKey: 'MK_TEST_BROWSERROTATED9002',
  secretKey: 'BROWSER_ROTATED_SECRET_0002',
  clientSecret: 'BROWSER_ROTATED_CLIENT_0003',
  contractCode: 'BROWSERROTATED',
  disbursementSourceAccountNumber: '7000000456',
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
/** Mirrors `basicAuthorization()` in the adapter, so the digest identifies the presented credential. */
const credentialDigest = (apiKey: string, secretKey: string) => sha256(`${apiKey}:${secretKey}`);
const cannedToken = (apiKey: string, secretKey: string) =>
  `canned-access-token-${credentialDigest(apiKey, secretKey).slice(0, 12)}`;

async function health(origin: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/api/v1/health`);
    return response.ok;
  } catch {
    return false;
  }
}

describe('Arena 9 Monnify credential profiles — real browser acceptance', () => {
  if (!ENABLED) {
    it('is inert unless A9_BROWSER_ACCEPTANCE=yes', () => {
      expect(ENABLED).toBe(false);
    });
    return;
  }

  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let transport: RecordingDeterministicMonnifyTransport;
  let apiBase: string;
  let browser: Browser;
  let browserVersion: string | null = null;
  /**
   * Whether a browser was actually driven. Derived, never asserted: an evidence file that says
   * `realBrowser: true` when no browser ran is worse than no evidence file.
   */
  let browserLaunched = false;
  /** Per-test outcomes, so the file reports what happened rather than a hopeful constant. */
  const outcomes: Record<string, 'PASS' | 'FAIL' | 'SKIPPED'> = {};
  /** Interactive steps the browser completed. Absent means "not reached", never "assumed". */
  const steps: Record<string, boolean> = {};
  const screenshots: string[] = [];
  const checks: Record<string, unknown> = {};

  beforeAll(async () => {
    mkdirSync(OUT, { recursive: true });

    // Fail loudly instead of skipping: a gate that quietly does nothing is worse than no gate.
    const chromiumPath = process.env.A9_CHROMIUM_PATH;
    if (!chromiumPath) throw new Error('A9_CHROMIUM_PATH is not set; a real browser is required.');
    if (!existsSync(chromiumPath)) {
      throw new Error(`A9_CHROMIUM_PATH points at a missing file: ${chromiumPath}`);
    }
    const adminOrigin = process.env.A9_ADMIN_ORIGIN;
    if (!adminOrigin) {
      throw new Error('A9_ADMIN_ORIGIN is not set; the Admin Web dev server must be running.');
    }

    process.env[DETERMINISTIC_TRANSPORT_FLAG] = DETERMINISTIC_TRANSPORT_VALUE;
    transport = createDeterministicTransport();

    dataSource = await createIntegrationDataSource('a9browser');

    // Seed the two principals into THIS database, before anything authenticates. The fixture refuses
    // to run outside a confirmed disposable cluster, so it cannot touch a real environment.
    const workforce = process.env.A2_WORKFORCE_OIDC_ISSUER || 'https://identity.issuer.invalid';
    await seedLocalRoles(dataSource, { enabled: true, oidcIssuer: workforce });

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    const port = typeof address === 'object' && address ? address.port : 0;
    apiBase = `http://127.0.0.1:${port}`;
    if (!port) throw new Error('The acceptance API did not bind a port; nothing can be driven.');

    // Establish the profile this run rotates away from, through the product's own endpoints, so the
    // baseline is a state the application can actually produce rather than hand-written rows.
    await establishApprovedProfile(ORIGINAL, 'the profile that will be rotated');

    // Hand the ephemeral port to the runner, which starts the Admin Web proxy against exactly this
    // API. Without that handshake the browser would reach a different backend and every assertion
    // below would be about the wrong database.
    const portFile = process.env.A9_API_PORT_FILE;
    if (portFile) writeFileSync(portFile, String(port));

    // Now wait for the runner to report that the Admin Web is up AND proxying to us. Its readiness
    // probe is `/api/v1/health`, which arrives here if and only if the proxy target is correct.
    const readyFile = process.env.A9_READY_FILE;
    if (readyFile) {
      let ready = false;
      for (let attempt = 0; attempt < 150 && !ready; attempt += 1) {
        if (existsSync(readyFile)) ready = true;
        else await new Promise((r) => setTimeout(r, 2000));
      }
      if (!ready) {
        throw new Error(
          `The runner never reported the Admin Web ready (${readyFile}). It must start Vite with ` +
            `ADMIN_WEB_DEV_PROXY_TARGET=${apiBase}.`,
        );
      }
    }

    // Confirm end-to-end that the proxied origin really is this process.
    //
    // `A9_SKIP_BROWSER_DRIVE` exists for exactly one purpose: developing this suite where no
    // browser can be installed. It skips only the browser *driving*; the API, the database, the
    // guards and the adapter assertions still run, and the evidence file records that the browser
    // leg did not execute. It must never be used in CI.
    if (process.env.A9_SKIP_BROWSER_DRIVE === 'yes') {
      checks.browserDriveSkipped = true;
      process.stdout.write('\n[a9] browser driving skipped (A9_SKIP_BROWSER_DRIVE=yes)\n\n');
      return;
    }

    let reachable = false;
    for (let attempt = 0; attempt < 60 && !reachable; attempt += 1) {
      if (await health(adminOrigin)) reachable = true;
      else await new Promise((r) => setTimeout(r, 2000));
    }
    if (!reachable) {
      throw new Error(
        `The Admin Web at ${adminOrigin} never reached this API through its proxy. Without the ` +
          `proxy the browser would be talking to a different backend.`,
      );
    }

    const { chromium } = await import('playwright');
    browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
    browserVersion = browser.version();
    browserLaunched = true;
  }, 420_000);

  /**
   * A test records its own PASS as its last statement. `afterEach` then marks anything the run
   * reached but never finished as FAIL, so a throw before the final line cannot be filed as a pass.
   * Skipped tests never reach `afterEach`, and the skip is recorded separately.
   */
  const BROWSER_TITLE =
    'rotates a masked Sandbox profile as maker, approves as an independent checker, and the adapter follows';
  const API_TITLE =
    'after an independent approval the adapter presents the newly approved credential on the wire';
  afterEach(() => {
    // `currentTestName` is prefixed with every enclosing describe title; the assertions below identify
    // tests by their own title.
    const current = expect.getState().currentTestName ?? '';
    const title = [BROWSER_TITLE, API_TITLE].find((t) => current.endsWith(t));
    if (title && !outcomes[title]) outcomes[title] = 'FAIL';
  });

  afterAll(async () => {
    if (browser) await browser.close().catch(() => undefined);
    if (app) await app.close();
    if (dataSource) await destroyIntegrationDataSource(dataSource);
    writeFileSync(
      resolve(OUT, 'results.json'),
      JSON.stringify(
        {
          // Never a constant: a run that proved only the API half must not file a PASS for the
          // browser half.
          result: Object.values(outcomes).every((o) => o !== 'FAIL') ? 'PASS' : 'FAIL',
          outcomes,
          executedAt: new Date().toISOString(),
          testedCommit: (() => {
            try {
              return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
            } catch {
              return null;
            }
          })(),
          browserVersion,
          realBrowser: browserLaunched,
          browserDriveSkipped: checks.browserDriveSkipped === true,
          adminWebOrigin: process.env.A9_ADMIN_ORIGIN ?? null,
          apiBase,
          realPostgresql: true,
          realHttp: true,
          providerLeg: 'DETERMINISTIC_CANNED_RESPONSES',
          providerLegWhy:
            'The Monnify sandbox host is unreachable from CI. Everything above the transport is ' +
            'real: real Admin Web where a browser ran, real HTTP, real PostgreSQL, real guards, ' +
            'real envelope decryption. This proves the platform half of the conversation, not ' +
            'Monnify’s.',
          nonProductionSuperAdminExceptionUsed:
            'NO — maker FINANCE_PREPARER, checker FINANCE_CONTROLLER',
          checks,
          browserStepsCompleted: steps,
          screenshots,
          transportRequests: transport?.requests ?? [],
        },
        null,
        2,
      ),
    );
  }, 180_000);

  async function signIn(page: Page, who: { email: string; password: string }) {
    await page.getByPlaceholder(/super-admin@monienaija\.local|Workforce email/).fill(who.email);
    await page.getByPlaceholder('••••••••••••').fill(who.password);
    await page.getByRole('button', { name: 'Sign in', exact: false }).click();
    await page.getByTestId('section-home').waitFor({ timeout: 60_000 });
  }

  async function openBankingCredentials(page: Page) {
    const financeToggle = page.getByTestId('section-finance');
    await financeToggle.waitFor({ timeout: 60_000 });
    if ((await financeToggle.getAttribute('aria-expanded')) !== 'true') await financeToggle.click();
    const item = page.getByTestId('nav-bankingCredentials');
    await item.waitFor({ timeout: 60_000 });
    await item.click();
    await page.getByTestId('banking-credential-settings').waitFor({ timeout: 60_000 });
  }

  async function shot(page: Page, name: string) {
    await page.screenshot({ path: resolve(OUT, `${name}.png`), fullPage: true });
    screenshots.push(`${name}.png`);
  }

  /**
   * The version as the screen states it. Read from a dedicated element: a regex against the card's
   * whole text silently yielded `null` for both baseline and post-approval, which made a
   * `null + 1` comparison pass as if the approval had advanced something.
   */
  const adapterVersion = async (page: Page): Promise<number> => {
    const raw = (await page.getByTestId('banking-adapter-credential-version').innerText()).trim();
    expect(raw).toMatch(/^\d+$/);
    return Number(raw);
  };

  /**
   * Establishes the profile the run will rotate away from, over the real API, as the maker.
   * Done through the product's own endpoints rather than by writing rows, so the baseline is a
   * state the application can actually produce.
   */
  /**
   * Put a known credential on the approved Sandbox profile, via the product's own propose/approve
   * endpoints. Each test calls this for itself, so neither depends on what another test left behind.
   */
  async function establishApprovedProfile(credentials: typeof ORIGINAL, label: string) {
    const token = await sessionToken(MAKER);
    const propose = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          environment: 'sandbox',
          operation: 'SET',
          reason: `Browser acceptance: establish ${label}`,
          requestId: randomUUID(),
          credentials,
        }),
      },
    );
    expect(propose.status).toBeLessThan(300);
    const { id } = (await propose.json()) as { id: string };

    const checkerToken = await sessionToken(CHECKER);
    const approve = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals/${id}/approve`,
      { method: 'POST', headers: { authorization: `Bearer ${checkerToken}` } },
    );
    expect(approve.status).toBeLessThan(300);
  }

  async function sessionToken(who: { email: string; password: string }): Promise<string> {
    const response = await fetch(`${apiBase}/api/v1/internal/a2/workforce/local-admin-sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(who),
    });
    expect(response.status).toBeLessThan(300);
    return ((await response.json()) as { accessToken: string }).accessToken;
  }

  // Declarative so a skipped browser leg is visible in the transcript rather than silently absent.
  const browserTest = process.env.A9_SKIP_BROWSER_DRIVE === 'yes' ? it.skip : it;
  if (process.env.A9_SKIP_BROWSER_DRIVE === 'yes') outcomes[BROWSER_TITLE] = 'SKIPPED';

  browserTest(
    'rotates a masked Sandbox profile as maker, approves as an independent checker, and the adapter follows',
    async () => {
      const origin = process.env.A9_ADMIN_ORIGIN!;
      await establishApprovedProfile(ORIGINAL, 'the profile the maker will rotate');
      const makerContext = await browser.newContext({ viewport: { width: 1512, height: 982 } });
      const checkerContext = await browser.newContext({ viewport: { width: 1512, height: 982 } });
      try {
        // ------------------------------------------------------------ maker sees the real state
        const makerPage = await makerContext.newPage();
        await makerPage.goto(origin);
        await signIn(makerPage, MAKER);
        steps.makerSignedIn = true;
        await openBankingCredentials(makerPage);
        steps.financeNavReached = true;
        const baselineEvidence = await makerPage
          .getByTestId('banking-adapter-evidence')
          .innerText();
        const baselineVersion = await adapterVersion(makerPage);
        checks.adapterEvidenceBefore = baselineEvidence;
        checks.adapterVersionBefore = baselineVersion;
        await shot(makerPage, '01-maker-settings-before');

        // The maker must not even be offered an approval control: the function is not theirs.
        checks.makerCannotSeeApproveControl =
          (await makerPage.getByRole('button', { name: 'Approve', exact: true }).count()) === 0;

        // ------------------------------------------------------------ maker proposes a rotation
        await makerPage.locator('#sandbox-api-key').fill(ROTATED.apiKey);
        await makerPage.locator('#sandbox-secret-key').fill(ROTATED.secretKey);
        await makerPage.locator('#sandbox-client-secret').fill(ROTATED.clientSecret);
        await makerPage.locator('#sandbox-contract-code').fill(ROTATED.contractCode);
        await makerPage
          .locator('#sandbox-source-account')
          .fill(ROTATED.disbursementSourceAccountNumber);
        await makerPage
          .locator('#sandbox-reason')
          .fill('Browser acceptance: rotate the Sandbox profile');
        await shot(makerPage, '02-maker-form-filled');
        await makerPage
          .getByRole('button', { name: /Submit Sandbox profile for approval/ })
          .click();
        await makerPage
          .locator('[data-testid^="banking-credential-proposal-"]')
          .first()
          .waitFor({ timeout: 60_000 });
        steps.proposalSubmittedThroughUi = true;
        await shot(makerPage, '03-proposal-submitted-as-maker');

        // A pending proposal must move nothing the adapter uses.
        await makerPage.reload();
        await openBankingCredentials(makerPage);
        const pendingEvidence = await makerPage.getByTestId('banking-adapter-evidence').innerText();
        checks.adapterEvidenceWhilePending = pendingEvidence;
        checks.adapterVersionWhilePending = await adapterVersion(makerPage);
        steps.pendingProposalChangedNothing = pendingEvidence === baselineEvidence;
        await shot(makerPage, '04-pending-proposal-has-no-effect');

        // ------------------------------------------------------------ checker approves
        const checkerPage = await checkerContext.newPage();
        await checkerPage.goto(origin);
        await signIn(checkerPage, CHECKER);
        steps.checkerSignedInSeparately = true;
        await openBankingCredentials(checkerPage);
        await checkerPage
          .locator('[data-testid^="banking-credential-proposal-"]')
          .first()
          .waitFor({ timeout: 60_000 });
        await shot(checkerPage, '05-checker-sees-pending-proposal');
        await checkerPage.getByRole('button', { name: 'Approve', exact: true }).first().click();
        steps.checkerApprovedThroughUi = true;
        const restartNotice = checkerPage.getByText(/no restart required/i).first();
        await restartNotice.waitFor({ timeout: 60_000 });
        checks.restartNotice = await restartNotice.innerText();
        steps.restartNoticeSeen = true;
        await shot(checkerPage, '06-approval-recorded');

        // ------------------------------------------------------------ the adapter followed
        await checkerPage.reload();
        await openBankingCredentials(checkerPage);
        const approvedEvidence = await checkerPage
          .getByTestId('banking-adapter-evidence')
          .innerText();
        checks.adapterEvidenceAfterApproval = approvedEvidence;
        checks.adapterVersionAfterApproval = await adapterVersion(checkerPage);
        await shot(checkerPage, '07-adapter-followed-approval');

        const sandboxCard = await checkerPage
          .getByTestId('banking-credential-card-sandbox')
          .innerText();
        checks.sandboxCard = sandboxCard;
        await shot(checkerPage, '08-sandbox-profile-masked');

        // Sandbox must not be able to route to Live, and the UI must say so rather than imply it.
        const liveCard = await checkerPage
          .getByTestId('banking-credential-card-production')
          .innerText();
        checks.liveCard = liveCard;
        // The Live card renders its endpoint from the *profile row*, and no Live profile has been
        // configured, so that row reads "—". Asserting a Live hostname against the card would have
        // been an assertion that can never pass. The derived host is on the status payload, which is
        // where "Sandbox cannot route to Live" is actually decided.
        const statusBody = (await (
          await fetch(`${apiBase}/api/v1/internal/banking/credential-profiles`, {
            headers: { authorization: `Bearer ${await sessionToken(CHECKER)}` },
          })
        ).json()) as {
          sandbox: { apiHost: string };
          production: { apiHost: string; configured: boolean; selectable: boolean };
          liveExecutionAvailable: boolean;
        };
        checks.sandboxHost = statusBody.sandbox.apiHost;
        checks.productionHost = statusBody.production.apiHost;
        checks.productionConfigured = statusBody.production.configured;
        checks.productionSelectable = statusBody.production.selectable;
        checks.liveExecutionAvailable = statusBody.liveExecutionAvailable;
        // Each environment is pinned to its own host, server-side, with no control to change it.
        // `hostForEnvironment` returns a bare hostname, not a URL — parsing it would throw.
        checks.hostsAreEnvironmentSpecific =
          statusBody.sandbox.apiHost === 'sandbox.monnify.com' &&
          statusBody.production.apiHost === 'api.monnify.com';
        // And it is explained in the UI rather than merely blocked.
        checks.liveNotDialledExplained = /not dialled from this deployment/i.test(liveCard);

        // No plaintext secret anywhere in the rendered DOM.
        const dom = await checkerPage.content();
        checks.plaintextSecretsInDom = [
          ROTATED.apiKey,
          ROTATED.secretKey,
          ROTATED.clientSecret,
        ].filter((secret) => dom.includes(secret));

        // ------------------------------------------------------------ the provider leg itself
        // Build an adapter over the *live* governed credential source, so it decrypts the row the
        // approval just wrote, then make one real call and inspect what was actually presented.
        const profiles = app.get(BankingCredentialProfileService);
        const registry = new BankingProviderRegistry();
        registry.register(
          new MonnifyProvider({
            environment: 'sandbox',
            credentials: new GovernedMonnifyCredentialSource(
              'sandbox',
              {
                resolve: (environment) => profiles.decryptForAdapter(environment),
                hasStoredProfile: async (environment) => profiles.profileIsUnreadable(environment),
              },
              null,
            ),
            http: transport,
          }),
        );
        const provider = registry.find('MONNIFY') as MonnifyProvider;
        const adapterMark = transport.requests.length;
        const banks = await provider.listBanks({ correlationId: `a9-${randomUUID()}` });
        const described = provider.describeConfiguration();
        checks.adapterCallSucceeded = banks.ok;
        checks.credentialSourceAtAdapter = described.credentialSource;
        checks.credentialVersionAtAdapter = described.credentialVersion;

        const login = transport.requests
          .slice(adapterMark)
          .find((r) => r.path === '/api/v1/auth/login');
        checks.presentedCredentialDigest = login?.credentialDigest ?? null;
        checks.expectedRotatedDigest = credentialDigest(ROTATED.apiKey, ROTATED.secretKey);
        checks.expectedOriginalDigest = credentialDigest(ORIGINAL.apiKey, ORIGINAL.secretKey);
        checks.providerCredentialIsRotated =
          login?.credentialDigest === credentialDigest(ROTATED.apiKey, ROTATED.secretKey);
        checks.providerCredentialIsNotOriginal =
          login?.credentialDigest !== credentialDigest(ORIGINAL.apiKey, ORIGINAL.secretKey);
        checks.bearerTokenMatchesLogin = transport.requests.some(
          (r) =>
            r.authorizationScheme === 'Bearer' &&
            r.credentialDigest === cannedToken(ROTATED.apiKey, ROTATED.secretKey),
        );

        // ------------------------------------------------------------ assertions
        // Guard the evidence itself before asserting on it. The first CI run compared two `null`s
        // (`null` from a regex that never matched) and `null + 1 === null` let the "approval advanced
        // the version" claim pass while proving nothing. Every value the assertions depend on is
        // pinned to its real type here, so a silently-missing reading fails loudly.
        expect(typeof baselineVersion).toBe('number');
        expect(Number.isInteger(baselineVersion)).toBe(true);
        expect(typeof checks.adapterVersionWhilePending).toBe('number');
        expect(typeof checks.adapterVersionAfterApproval).toBe('number');
        expect(checks.makerCannotSeeApproveControl).toBe(true);
        // Pending moved nothing.
        expect(checks.adapterVersionWhilePending).toBe(baselineVersion);
        expect(checks.adapterEvidenceWhilePending).toBe(baselineEvidence);
        // Approval advanced the governed version by exactly one, with no restart in between.
        expect(checks.adapterVersionAfterApproval).toBe(baselineVersion + 1);
        expect(checks.adapterEvidenceAfterApproval).toContain('APPROVED_PROFILE');
        // The rotation really rotated, and only the mask is shown.
        // Distinct masks: the card shows the rotated key's mask and no longer the original's.
        expect(sandboxCard).toContain(ROTATED.apiKey.slice(-4));
        expect(sandboxCard).not.toContain(ORIGINAL.apiKey.slice(-4));
        expect(sandboxCard).not.toContain(ROTATED.apiKey);
        expect(checks.plaintextSecretsInDom).toEqual([]);
        // Sandbox cannot route to Live: separate pinned hosts, Live not selectable, not dialled here.
        expect(checks.hostsAreEnvironmentSpecific).toBe(true);
        expect(checks.productionHost).not.toBe(checks.sandboxHost);
        expect(checks.productionSelectable).toBe(false);
        expect(checks.liveExecutionAvailable).toBe(false);
        expect(checks.liveNotDialledExplained).toBe(true);
        // Restart: not required, and the UI says so.
        expect(checks.restartNotice).toMatch(/no restart required/i);
        // The provider leg used the approved credential, not the one it replaced.
        expect(checks.adapterCallSucceeded).toBe(true);
        expect(checks.credentialSourceAtAdapter).toBe('APPROVED_PROFILE');
        expect(checks.providerCredentialIsRotated).toBe(true);
        expect(checks.providerCredentialIsNotOriginal).toBe(true);
        expect(checks.bearerTokenMatchesLogin).toBe(true);
        outcomes[BROWSER_TITLE] = 'PASS';
      } finally {
        await makerContext.close();
        await checkerContext.close();
      }
    },
    600_000,
  );

  /**
   * The provider leg, asserted without a browser.
   *
   * This is the half of the claim that does not need a screen: after an approval decided over real
   * HTTP, the adapter resolves the *approved* credential — not the one it replaced — and presents it
   * to the provider. The transport records what it was asked, so the assertion is about the wire,
   * not about a return value.
   *
   * It runs even when the browser leg is skipped, so this part of the proof is verifiable anywhere.
   */
  it('after an independent approval the adapter presents the newly approved credential on the wire', async () => {
    // Independent of declaration order: this test owns its starting state.
    await establishApprovedProfile(ORIGINAL, 'the pre-rotation profile for the adapter proof');
    const makerToken = await sessionToken(MAKER);
    const checkerToken = await sessionToken(CHECKER);

    // Record the credential the adapter uses BEFORE the rotation.
    const describeNow = async () => {
      const profiles = app.get(BankingCredentialProfileService);
      const registry = new BankingProviderRegistry();
      registry.register(
        new MonnifyProvider({
          environment: 'sandbox',
          credentials: new GovernedMonnifyCredentialSource(
            'sandbox',
            {
              resolve: (environment) => profiles.decryptForAdapter(environment),
              hasStoredProfile: async (environment) => profiles.profileIsUnreadable(environment),
            },
            null,
          ),
          http: transport,
        }),
      );
      const provider = registry.find('MONNIFY') as MonnifyProvider;
      const result = await provider.listBanks({ correlationId: `a9-${randomUUID()}` });
      return { result, described: provider.describeConfiguration() };
    };

    // The transport is append-only, so the requests this call produced are exactly the tail after
    // the mark. Counting logins instead would compare a count against an array index.
    const markBefore = transport.requests.length;
    const before = await describeNow();
    expect(before.result.ok).toBe(true);
    const beforeLogin = transport.requests
      .slice(markBefore)
      .find((r) => r.path === '/api/v1/auth/login');
    checks.providerCredentialBeforeRotation = beforeLogin?.credentialDigest ?? null;
    checks.credentialVersionBeforeRotation = before.described.credentialVersion;
    // The baseline profile (seeded in beforeAll) is what the adapter would use at this point.
    expect(beforeLogin?.credentialDigest).toBe(
      credentialDigest(ORIGINAL.apiKey, ORIGINAL.secretKey),
    );
    expect(beforeLogin?.credentialDigest).not.toBe(
      credentialDigest(ROTATED.apiKey, ROTATED.secretKey),
    );

    // Rotate, as an independent checker.
    const propose = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${makerToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          environment: 'sandbox',
          operation: 'SET',
          reason: 'adapter-follows-approval proof',
          requestId: randomUUID(),
          credentials: ROTATED,
        }),
      },
    );
    expect(propose.status).toBeLessThan(300);
    const { id } = (await propose.json()) as { id: string };

    // A pending proposal must not move the adapter.
    const whilePending = await describeNow();
    expect(whilePending.described.credentialVersion).toBe(before.described.credentialVersion);

    const approve = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals/${id}/approve`,
      { method: 'POST', headers: { authorization: `Bearer ${checkerToken}` } },
    );
    expect(approve.status).toBeLessThan(300);

    const markAfter = transport.requests.length;
    const after = await describeNow();
    expect(after.result.ok).toBe(true);
    const afterLogin = transport.requests
      .slice(markAfter)
      .find((r) => r.path === '/api/v1/auth/login');

    checks.providerCredentialAfterRotation = afterLogin?.credentialDigest ?? null;
    checks.credentialVersionAfterRotation = after.described.credentialVersion;
    checks.credentialSourceAtAdapter = after.described.credentialSource;

    // Same process, no restart: the version advanced and the presented credential changed.
    expect(Number(after.described.credentialVersion)).toBe(
      Number(before.described.credentialVersion) + 1,
    );
    expect(after.described.credentialSource).toBe('APPROVED_PROFILE');
    expect(afterLogin?.credentialDigest).toBe(credentialDigest(ROTATED.apiKey, ROTATED.secretKey));
    expect(afterLogin?.credentialDigest).not.toBe(
      credentialDigest(ORIGINAL.apiKey, ORIGINAL.secretKey),
    );
    checks.bearerTokenMatchesLogin = transport.requests.some(
      (r) =>
        r.authorizationScheme === 'Bearer' &&
        r.credentialDigest === cannedToken(ROTATED.apiKey, ROTATED.secretKey),
    );
    expect(checks.bearerTokenMatchesLogin).toBe(true);
    outcomes[API_TITLE] = 'PASS';
  }, 180_000);

  it('the configurable function grants hold under the production approval rule', async () => {
    const session = async (who: { email: string; password: string }) => {
      const response = await fetch(`${apiBase}/api/v1/internal/a2/workforce/local-admin-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(who),
      });
      expect(response.status).toBeLessThan(300);
      return (await response.json()) as {
        accessToken: string;
        principal: { roles: string[]; scopes: string[]; assuranceLevel: string };
      };
    };

    const maker = await session(MAKER);
    const checker = await session(CHECKER);
    const bankingScopes = (scopes: string[]) => scopes.filter((s) => s.startsWith('banking.'));

    checks.grants = {
      maker: { roles: maker.principal.roles, banking: bankingScopes(maker.principal.scopes) },
      checker: { roles: checker.principal.roles, banking: bankingScopes(checker.principal.scopes) },
      assurance: {
        maker: maker.principal.assuranceLevel,
        checker: checker.principal.assuranceLevel,
      },
    };

    // FINANCE_PREPARER: may propose and view, may not approve.
    expect(maker.principal.roles).toEqual(['FINANCE_PREPARER']);
    expect(maker.principal.scopes).toContain('banking.provider.propose');
    expect(maker.principal.scopes).toContain('banking.provider.view');
    expect(maker.principal.scopes).not.toContain('banking.provider.approve');

    // FINANCE_CONTROLLER: the inverse. Holding one function does not confer the other.
    expect(checker.principal.roles).toEqual(['FINANCE_CONTROLLER']);
    expect(checker.principal.scopes).toContain('banking.provider.approve');
    expect(checker.principal.scopes).toContain('banking.provider.view');
    expect(checker.principal.scopes).not.toContain('banking.provider.propose');

    // Both meet the governed action's MFA requirement, so capability separation is the *only* thing
    // standing between one person and a published credential.
    expect(maker.principal.assuranceLevel).toBe('MFA');
    expect(checker.principal.assuranceLevel).toBe('MFA');

    // The refusals happen at the route policy, before any handler code runs.
    const makerApprove = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals/${randomUUID()}/approve`,
      { method: 'POST', headers: { authorization: `Bearer ${maker.accessToken}` } },
    );
    checks.makerApprovalRefusedWith = makerApprove.status;
    expect(makerApprove.status).toBe(403);

    const checkerPropose = await fetch(
      `${apiBase}/api/v1/internal/banking/credential-profiles/proposals`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${checker.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          environment: 'sandbox',
          operation: 'SET',
          reason: 'a checker must not be able to propose',
          requestId: randomUUID(),
          credentials: {
            apiKey: 'MK_TEST_NOTALLOWED0001',
            secretKey: 'NOT_ALLOWED_0002',
            clientSecret: 'NOT_ALLOWED_0003',
            contractCode: 'NOTALLOWED',
          },
        }),
      },
    );
    checks.checkerProposalRefusedWith = checkerPropose.status;
    expect(checkerPropose.status).toBe(403);
  }, 120_000);
});
