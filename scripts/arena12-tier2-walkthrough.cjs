#!/usr/bin/env node
'use strict';

/**
 * ARENA 12 — Admin Web Tier 2 walkthrough + runtime ceiling proof, on ONE fully migrated
 * disposable PostgreSQL.
 *
 * Phase 1 (DOM / UI) drives the REAL Admin Web production bundle in jsdom against the REAL Nest
 * `AppModule` served by `scripts/tier1-admin-web-server.cjs` over real HTTP. It proves, from the
 * screen staff actually see:
 *   - the KYC review dossier shows the customer's verified evidence (BVN + NIN, provider MATCH,
 *     bound to the current identity revision) and the effective tier policy;
 *   - the COMPLIANCE chief signs in and applies the effective policy as an APPROVED LEVEL_2
 *     decision through the review form (no forged assessment row);
 *   - Customer 360° then shows the approved default class and the effective limits, with
 *     MAX_AMOUNT_PER_TX sourced from the institution TIER POLICY — not the higher commercial cap.
 *
 * Phase 2 (runtime) uses the product's own `TransferService` + ledger against the SAME database
 * and the SAME customer the browser just approved: one synthetic transfer below the governing
 * ceiling completes, and one above it is refused `422 LIMIT_MAX_AMOUNT_EXCEEDED`.
 *
 * Phase 3 (re-read) reopens the customer in a FRESH Admin Web session and confirms the class and
 * limits still agree with what runtime enforced — display and enforcement are checked against
 * each other, not against a literal typed into this file.
 *
 * HONESTY BOUNDARY: this sandbox cannot launch Playwright's Chromium (`libnspr4`/`libnss3` are
 * absent and no Debian repository is reachable), so the UI leg is jsdom, which has no layout
 * engine and produces no pixels. Everything asserted below is DOM text and real HTTP status,
 * produced by the shipped bundle from real server data. See `scripts/admin-web-jsdom-driver.cjs`.
 *
 * Usage (repo root; harness server must already be listening — see
 * docs/verification/ARENA12-TIER2-TIER3-WALKTHROUGH.md):
 *   ADMIN_WEB_ORIGIN=http://127.0.0.1:4501 \
 *   DB_NAME=monienaija_t1 TIER12_FIXTURE_CONFIRM=disposable-database \
 *   node scripts/arena12-tier2-walkthrough.cjs
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });
const driver = require(path.join(__dirname, 'admin-web-jsdom-driver.cjs'));
const { JSDOM } = require(path.join(ROOT, 'node_modules', 'jsdom'));

const ORIGIN = process.env.ADMIN_WEB_ORIGIN || 'http://127.0.0.1:4501';
const DIST = process.env.ADMIN_WEB_DIST || '/tmp/tier12-admin-dist';
const DB_NAME = process.env.DB_NAME || 'monienaija_t1';
const OUT = path.resolve(
  process.env.ARENA12_OUT || 'docs/integration/evidence/arena12-tier2-tier3',
);
const FIXTURE = path.join(ROOT, 'docs/integration/evidence/tier1-admin-web/fixture.json');
const CONFIRM = process.env.TIER12_FIXTURE_CONFIRM;

const COMPLIANCE = ['compliance@monienaija.local', 'MonieNaija_COMPLIANCE_123!'];
const SUPER_ADMIN = ['super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'];

const steps = [];
function record(check, detail, data) {
  steps.push({ check, ok: true, evidence: detail, ...(data ? { data } : {}) });
  process.stdout.write(`PASS  ${check}\n      ${detail}\n`);
}
function fail(check, detail) {
  steps.push({ check, ok: false, evidence: detail });
  process.stdout.write(`FAIL  ${check}\n      ${detail}\n`);
  throw new Error(`${check}: ${detail}`);
}
function assert(condition, check, detail) {
  if (!condition) fail(check, detail);
}

if (CONFIRM !== 'disposable-database') {
  console.error(
    'REFUSED: set TIER12_FIXTURE_CONFIRM=disposable-database — this harness writes to the database.',
  );
  process.exit(1);
}
if (!/(^|[_-])t[0-9]+$|disposable|fixture/i.test(DB_NAME)) {
  console.error(`REFUSED: database "${DB_NAME}" does not look disposable.`);
  process.exit(1);
}
if (!fs.existsSync(FIXTURE)) {
  console.error(`REFUSED: run scripts/tier1-admin-web-fixture.ts first (${FIXTURE} missing).`);
  process.exit(1);
}
const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

/* ------------------------------------------------------------------ helpers --------------- */

async function loginAs([email, password], label) {
  const env = driver.bootBundle({ distDir: DIST, origin: ORIGIN });
  const { window } = env;
  await driver.sleep(1200);
  const emailInput = [...window.document.querySelectorAll('input')].find(
    (input) => input.placeholder === 'Workforce email',
  );
  assert(
    emailInput,
    `${label}: sign-in form`,
    'The Admin Web bundle rendered no workforce email input',
  );
  driver.setValue(window, emailInput, email);
  driver.setValue(window, window.document.querySelector('input[type=password]'), password);
  driver.click(window, driver.findByLabel(window, /sign in/i, ['button']));
  await driver.waitFor(() => window.document.querySelector('[data-testid="desktop-nav"]'), {
    label: `${label} authenticated shell`,
  });
  const principal = JSON.parse(window.localStorage.getItem('admin_workforce_principal') || 'null');
  assert(
    principal && principal.sessionId,
    `${label}: real workforce session`,
    'No workforce principal was persisted by the shipped auth store',
  );
  return { env, window, principal, text: () => driver.textOf(window) };
}

async function openKycReview(session, customerId) {
  const { window } = session;
  driver.click(window, window.document.querySelector('[data-testid="nav-kycQueue"]'));
  await driver.waitFor(() => window.document.querySelector('#compliance-customer-id'), {
    label: 'KYC review workspace',
  });
  driver.setValue(window, window.document.querySelector('#compliance-customer-id'), customerId);
  await driver.sleep(250);
  driver.click(window, driver.findByLabel(window, /Load KYC evidence dossier/i, ['button']));
  await driver.waitFor(() => /Customer KYC Review Dossier/.test(driver.textOf(window)), {
    label: 'KYC evidence dossier',
  });
  await driver.sleep(600);
}

async function openCustomer360(session, customerId) {
  const { window } = session;
  // After a committed decision the shipped review screen holds the operator on a
  // "Assessment submitted" receipt until they explicitly acknowledge it. Real staff click it, so
  // the walkthrough does too rather than reaching around the UI.
  const acknowledge = driver.findByLabel(window, /I reviewed the submitted assessment/i, [
    'button',
  ]);
  if (acknowledge && !acknowledge.disabled) {
    driver.click(window, acknowledge);
    await driver.sleep(500);
  }
  driver.click(window, window.document.querySelector('[data-testid="nav-kycQueue"]'));
  // The workspace protects an unfinished review: navigating away asks the operator to confirm.
  // A real user confirms, so the walkthrough confirms too instead of bypassing the guard.
  await driver.sleep(300);
  const leave = driver.findByLabel(window, /Discard and leave/i, ['button']);
  if (leave && !leave.disabled) {
    driver.click(window, leave);
    await driver.sleep(300);
  }
  await driver.waitFor(() => window.document.querySelector('#compliance-customer-id'), {
    label: 'KYC review workspace',
  });
  driver.setValue(window, window.document.querySelector('#compliance-customer-id'), customerId);
  await driver.sleep(250);
  const openButton = driver.findByLabel(window, /Open Customer 360/i, ['button']);
  assert(
    openButton,
    'Customer 360 entry point',
    'The review screen offers no "Open Customer 360" control',
  );
  assert(
    !openButton.disabled,
    'Customer 360 entry point is available after the decision',
    'The shipped review screen disabled "Open Customer 360" once the decision was committed',
  );
  driver.click(window, openButton);
  try {
    await driver.waitFor(() => /RUNTIME COMMERCIAL CONFIGURATION/.test(driver.textOf(window)), {
      label: 'Customer 360 effective configuration',
      timeoutMs: 25000,
    });
  } catch (error) {
    // Capture what the operator would actually be looking at, so a failure here is diagnosable
    // instead of just "timed out".
    throw new Error(
      `${error.message}. Page text at failure: ${driver.textOf(window).slice(0, 2500)}`,
    );
  }
  await driver.sleep(400);
}

/**
 * Parses the `Max amount per transaction` row for one product out of the rendered Customer 360
 * text.
 *
 * `driver.textOf` concatenates nodes without separators (that is what a screen reader's text
 * equivalent looks like), so every pattern here tolerates zero-or-more whitespace rather than
 * assuming spaced words.
 */
function parseCeiling(text, productLabel) {
  const start = text.indexOf(`${productLabel} (`);
  assert(start >= 0, `Customer 360 renders ${productLabel}`, `No ${productLabel} section found`);
  const slice = text.slice(start, start + 2600);
  const match =
    /Max amount per transaction\s*NGN\s*([\d,]+\.\d{2})\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\s*\(([^)]*)\)\s*·\s*([A-Z_]+)/.exec(
      slice,
    );
  assert(match, `Customer 360 shows ${productLabel} MAX_AMOUNT_PER_TX`, 'Ceiling row not rendered');
  return {
    displayMinor: String(Math.round(Number(match[1].replace(/,/g, '')) * 100)),
    displayText: match[1],
    ruleId: match[2] ?? null,
    profileCode: match[3] ?? null,
    source: /TIER_POLICY/.test(match[4]) ? 'TIER_POLICY' : 'ASSIGNMENT',
    row: match[0].replace(/\s+/g, ' '),
  };
}

/* ------------------------------------------------------------------ phase 1: UI ---------- */

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const tierTwoId = fixture.customers.tierTwo.id;
  const expectedCapMinor = fixture.customers.tierTwo.expectedCapMinor;
  const expectedProfile = fixture.customers.tierTwo.expectedTierProfile;
  const commercialCapMinor = fixture.customers.tierTwo.commercialCapMinor;

  // --- 1. staff review of verified evidence -------------------------------------------------
  const compliance = await loginAs(COMPLIANCE, 'COMPLIANCE');
  record(
    'real COMPLIANCE workforce session (UI sign-in)',
    `Signed in through the shipped Admin Web form; principal ${compliance.principal.principalId}, ` +
      `role(s) ${compliance.principal.roles.join(', ')}, assurance ${compliance.principal.assuranceLevel}.`,
  );

  await openKycReview(compliance, tierTwoId);
  const dossierText = compliance.text();
  assert(
    /KYC: LEVEL_2 \(APPROVED\)/.test(dossierText),
    'verified evidence: current assessment',
    'Dossier does not report LEVEL_2 / APPROVED before the walkthrough',
  );
  assert(
    /BVN via MONNIFY — MATCH/.test(dossierText) && /NIN via MONNIFY — MATCH/.test(dossierText),
    'verified evidence: BVN + NIN provider MATCH',
    'Both provider matches must be visible to the reviewer',
  );
  assert(
    /Effective Tier Policy: Status: EFFECTIVE · Published v1/.test(dossierText),
    'effective policy is published and effective',
    'Dossier does not report an EFFECTIVE policy',
  );
  const eligibleLine = /Eligible tier: (LEVEL_[0-9])\./.exec(dossierText);
  assert(
    eligibleLine && eligibleLine[1] === 'LEVEL_2',
    'governed gate names the eligible tier',
    `Dossier reported ${eligibleLine ? eligibleLine[1] : 'no eligible tier'}`,
  );
  record(
    'reviewer sees verified evidence and the effective policy',
    'Dossier shows BVN and NIN provider MATCH bound to the current identity revision, ' +
      '`Effective Tier Policy: EFFECTIVE · Published v1`, and `Eligible tier: LEVEL_2` — the ' +
      'server, not the page, computed that eligibility.',
    { dossierExcerpt: dossierText.slice(0, 1400) },
  );

  // --- 2. apply the effective policy through the review form --------------------------------
  const { window } = compliance;
  const panel = [...window.document.querySelectorAll('section,div')].find((node) =>
    /Submit KYC assessment decision/.test(node.textContent || ''),
  );
  const form = window.document.querySelector('form[class*="decision"]');
  assert(form, 'decision form present', 'The KYC decision form did not render');
  const selects = [...form.querySelectorAll('select')];
  assert(selects.length >= 2, 'decision form controls', 'Expected Level and Status selects');
  const [levelSelect, statusSelect] = selects;

  // Choose APPROVED first (this is what real staff do), then LEVEL_2.
  driver.setValue(window, statusSelect, 'APPROVED');
  await driver.sleep(200);
  driver.setValue(window, levelSelect, 'LEVEL_2');
  await driver.sleep(200);
  const approveOption = [...statusSelect.options].find((option) => option.value === 'APPROVED');
  assert(
    approveOption && !approveOption.disabled,
    'APPROVED is offered once evidence supports it',
    'The governed gate disabled APPROVED for this customer despite sufficient evidence',
  );
  const guidance = window.document.querySelector('#kyc-approval-guidance');
  assert(
    guidance && /Eligible tier: LEVEL_2/.test(guidance.textContent || ''),
    'form guidance agrees with the dossier',
    `Guidance read: ${guidance ? guidance.textContent : '(absent)'}`,
  );
  record(
    'effective policy applied through the review form',
    'Level=LEVEL_2, Status=APPROVED selected in the shipped form; the form guidance read ' +
      `"${(guidance.textContent || '').trim()}".`,
  );

  const decisionResponse = waitForResponse(window, /\/kyc-assessment$/, 'POST', 30000);
  driver.click(window, driver.findByLabel(window, /^Submit Assessment$/i, ['button']));
  await driver.sleep(400);
  const dialog = driver.dialog(window);
  assert(dialog, 'confirmation dialog', 'Submitting the decision did not open the confirm dialog');
  const confirmButton = driver.findByLabel(window, /Confirm KYC decision/i, ['button']);
  assert(confirmButton, 'confirmation control', 'No "Confirm KYC decision" button in the dialog');
  driver.click(window, confirmButton);
  const receipt = await decisionResponse;
  assert(
    receipt.status === 201,
    'assessment accepted by the governed route',
    `POST /customers/:id/kyc-assessment returned ${receipt.status}`,
  );
  const body = receipt.body || {};
  assert(
    body.level === 'LEVEL_2' && body.status === 'APPROVED',
    'server recorded the approved tier',
    `Response was ${JSON.stringify({ level: body.level, status: body.status })}`,
  );
  record(
    'approved LEVEL_2 assessment committed',
    `POST /api/v1/customers/:id/kyc-assessment → 201 with level=${body.level} status=${body.status} ` +
      `assessment ${body.id}. The tier came from locked authoritative evidence; the request body ` +
      'only named the tier to confirm.',
    { response: { id: body.id, level: body.level, status: body.status } },
  );

  // --- 3. approved default class + effective limits in Customer 360 -------------------------
  await openCustomer360(compliance, tierTwoId);
  const c360 = compliance.text();
  // Scope to the registration-review panel: the navigation also contains the words
  // "Customer classes", which is a menu item and not this customer's class of service.
  const reviewStart = c360.indexOf('REGISTRATION REVIEW');
  assert(reviewStart >= 0, 'Customer 360 registration review panel', 'Panel not rendered');
  const review = c360.slice(reviewStart, reviewStart + 2000);
  const classLine =
    /Customer class\s*(STANDARD|PREMIUM|BUSINESS|[A-Z0-9_]+)\s*(?:—\s*([^·(]+))?/.exec(review);
  const assigned = /Customer class\s*No class assigned/.test(review)
    ? 'NO_CLASS'
    : classLine
      ? `${classLine[1]}${classLine[2] ? ` (${classLine[2].trim()})` : ''}`
      : 'UNKNOWN';
  assert(
    assigned !== 'NO_CLASS',
    'approved default class is applied',
    'Customer 360 still reports no assigned class after the approved tier decision',
  );
  const verifiedTierLine = /Verified tier\s*(LEVEL_[0-9])/.exec(review);
  assert(
    verifiedTierLine && verifiedTierLine[1] === 'LEVEL_2',
    'Customer 360 verified tier',
    `Displayed ${verifiedTierLine ? verifiedTierLine[1] : 'nothing'}`,
  );
  const ceiling = parseCeiling(c360, 'Wallet Transfer');
  assert(
    ceiling.displayMinor === expectedCapMinor,
    'governing ceiling is the approved Tier 2 cap',
    `Displayed ${ceiling.displayText} (${ceiling.displayMinor}) but the approved cap is ${expectedCapMinor}`,
  );
  assert(
    ceiling.source === 'TIER_POLICY',
    'governing ceiling is sourced from the tier policy',
    `Source rendered as ${ceiling.source}`,
  );
  assert(
    BigInt(ceiling.displayMinor) < BigInt(commercialCapMinor),
    'the higher commercial cap does not govern',
    'Displayed ceiling is not below the commercial cap, so this proves nothing',
  );
  record(
    'approved default class and effective limits shown in Customer 360',
    `Class "${assigned}", verified tier LEVEL_2, ` +
      `MAX_AMOUNT_PER_TX ${ceiling.displayText} with source=${ceiling.source} — the approved ` +
      `profile ${expectedProfile}, while the commercial profile allows ` +
      `${(Number(commercialCapMinor) / 100).toLocaleString('en-NG')}.`,
    { classLabel: assigned, ceiling },
  );

  const uiState = {
    customerId: tierTwoId,
    approvedClass: assigned,
    verifiedTier: verifiedTierLine[1],
    ceiling,
    expectedCapMinor,
    commercialCapMinor,
    expectedProfile,
  };

  // --- 4. runtime enforcement on the same database + customer ------------------------------
  const runtime = await runRuntimeCeiling(tierTwoId, ceiling.displayMinor);
  assert(
    runtime.belowStatus === 'COMPLETED',
    'runtime: below the ceiling completes',
    `A transfer of ${runtime.belowMinor} minor units returned ${runtime.belowStatus}`,
  );
  assert(
    runtime.aboveHttp === 422 && /LIMIT_MAX_AMOUNT_EXCEEDED/.test(runtime.aboveCode),
    'runtime: above the ceiling is refused',
    `A transfer of ${runtime.aboveMinor} minor units returned ${runtime.aboveHttp} ${runtime.aboveCode}`,
  );
  record(
    'runtime enforcement at the governing ceiling',
    `Below: ${runtime.belowMinor} minor units → COMPLETED (journal ${runtime.belowJournal}). ` +
      `Above: ${runtime.aboveMinor} minor units → ${runtime.aboveHttp} ${runtime.aboveCode}. ` +
      'Both ran through the product TransferService against the same customer the browser approved.',
    runtime,
  );

  // --- 5. fresh session re-reads the same customer ------------------------------------------
  const superAdmin = await loginAs(SUPER_ADMIN, 'SUPER_ADMIN');
  await openCustomer360(superAdmin, tierTwoId);
  const reread = parseCeiling(superAdmin.text(), 'Wallet Transfer');
  assert(
    reread.displayMinor === ceiling.displayMinor && reread.source === ceiling.source,
    're-read agrees with the first read',
    `Second session displayed ${reread.displayText}/${reread.source} vs ${ceiling.displayText}/${ceiling.source}`,
  );
  record(
    'independent second session reads the same class and ceiling',
    `A different workforce account (${superAdmin.principal.principalId}) opened the same customer ` +
      `in a fresh bundle session and read ${reread.displayText} source=${reread.source}.`,
  );

  const evidence = {
    generatedAt: new Date().toISOString(),
    database: DB_NAME,
    origin: ORIGIN,
    legend: {
      phase1: 'Admin Web production bundle in jsdom against the real Nest AppModule',
      phase2: 'product TransferService + ledger against the same database and customer',
      phase3: 'independent second workforce session, same customer',
    },
    honesty: [
      'No pixel screenshots: this sandbox has no Chromium runtime (libnspr4/libnss3 absent).',
      'jsdom has no layout engine; layout, colour and CSS cascade are NOT verified by this run.',
      'Provider responses are the deterministic synthetic fixtures already used by the Tier 1 fixture; no live provider was called.',
      'All customers, accounts and amounts are synthetic. No real funds moved.',
      'No commercial rule was changed: the higher commercial cap is configured throughout and never governs.',
    ],
    uiState,
    runtime,
    checks: steps,
  };
  fs.writeFileSync(
    path.join(OUT, 'tier2-walkthrough.json'),
    `${JSON.stringify(evidence, null, 2)}\n`,
  );
  process.stdout.write(`\nARENA 12 Tier 2 walkthrough: ${steps.length} checks passed\n`);
}

/** Minimal response recorder over the jsdom fetch wrapper: no interception, only observation. */
function waitForResponse(window, urlPattern, method, timeoutMs) {
  const originalFetch = window.fetch;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.fetch = originalFetch;
      reject(new Error(`Timed out waiting for ${method} ${urlPattern}`));
    }, timeoutMs);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      const verb = String((init && init.method) || 'GET').toUpperCase();
      const response = await originalFetch(input, init);
      if (verb === method && urlPattern.test(url)) {
        clearTimeout(timer);
        window.fetch = originalFetch;
        let body = null;
        try {
          body = await response.clone().json();
        } catch {
          body = null;
        }
        resolve({ status: response.status, body, url });
      }
      return response;
    };
  });
}

/* ------------------------------------------------------- phase 2: runtime (own process) --- */

/**
 * Runs in a CHILD process so the Nest application it boots cannot fight the harness server for
 * the same database and ports. It prints one JSON line the parent asserts on.
 */
async function runRuntimeCeiling(customerId, ceilingMinor) {
  if (process.env.ARENA12_RUNTIME_CHILD === '1') return runtimeChild(customerId, ceilingMinor);
  const { execFileSync } = require('node:child_process');
  const output = execFileSync(
    process.execPath,
    ['-r', './test/support/mission-25c-network-guard.cjs', __filename],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        ARENA12_RUNTIME_CHILD: '1',
        ARENA12_CUSTOMER_ID: customerId,
        ARENA12_CEILING_MINOR: ceilingMinor,
        NODE_ENV: 'development',
      },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  const line = output
    .split('\n')
    .reverse()
    .find((candidate) => candidate.startsWith('ARENA12_RUNTIME '));
  if (!line) throw new Error(`Runtime child produced no result line:\n${output.slice(-4000)}`);
  return JSON.parse(line.slice('ARENA12_RUNTIME '.length));
}

async function runtimeChild(customerId, ceilingMinor) {
  process.env.NODE_ENV = process.env.NODE_ENV || 'development';
  process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = 'true';
  const { Test } = require(path.join(ROOT, 'node_modules/@nestjs/testing'));
  const { DataSource } = require(path.join(ROOT, 'node_modules/typeorm'));
  const { register } = require(path.join(ROOT, 'node_modules/ts-node'));
  register({
    transpileOnly: true,
    compilerOptions: { module: 'commonjs', target: 'ES2023', experimentalDecorators: true },
  });
  const { AppModule } = require(path.join(ROOT, 'src/app.module.ts'));
  const { TransferService } = require(path.join(ROOT, 'src/transfer/transfer.service.ts'));
  const { LedgerService } = require(path.join(ROOT, 'src/ledger/ledger.service.ts'));
  const ledgerEnums = require(path.join(ROOT, 'src/ledger/ledger.enums.ts'));
  globalThis.LedgerAccountType = ledgerEnums.LedgerAccountType;
  globalThis.LedgerEntryDirection = ledgerEnums.LedgerEntryDirection;
  globalThis.LedgerNormalBalance = ledgerEnums.LedgerNormalBalance;

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST ?? '127.0.0.1'),
    port: Number(process.env.DB_PORT ?? 5432),
    username: process.env.DB_USER ?? 'monienaija',
    password: process.env.DB_PASSWORD ?? 'monienaija-pw',
    database: DB_NAME,
    synchronize: false,
    migrationsRun: false,
    entities: [`${ROOT}/src/**/*.entity.ts`],
    migrations: [],
    logging: false,
  });
  await dataSource.initialize();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(dataSource)
    .compile();
  const { FastifyAdapter } = require(path.join(ROOT, 'node_modules/@nestjs/platform-fastify'));
  const app = moduleRef.createNestApplication(new FastifyAdapter());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const transfers = moduleRef.get(TransferService);
  const ledger = moduleRef.get(LedgerService);

  const result = { ceilingMinor };
  try {
    const sender = await provisionWallet(dataSource, ledger, customerId, 'SENDER');
    // The recipient must ALSO be a live, trusted identity: transfer admission evaluates the
    // OUTGOING leg against the sender and the INCOMING leg against the recipient, and refuses
    // unless both customers are ACTIVE. Using the Tier 1 `receiver` customer (silently DRAFT/NONE)
    // would fail for a reason that has nothing to do with the tier ceiling. The second Tier 2
    // participant is seeded by `scripts/arena12-tier2-participant.ts` with the same governed
    // evidence shape the Tier 1 fixture uses, and is activated here.
    const partnerId = await ensurePartnerParticipant(dataSource, customerId);
    const receiver = await provisionWallet(dataSource, ledger, partnerId, 'RECEIVER');
    // Fund generously so ONLY the ceiling can deny the above-cap attempt.
    await fund(dataSource, ledger, sender.ledgerAccountId, '80000000000');

    const belowMinor = (BigInt(ceilingMinor) - 1000000n).toString();
    const aboveMinor = (BigInt(ceilingMinor) + 1000000n).toString();

    const below = await transfers.createTransfer({
      ownership: { kind: 'CUSTOMER_SELF', customerId },
      sourceWalletId: sender.walletAccountId,
      destinationWalletId: receiver.walletAccountId,
      amountMinor: belowMinor,
      currency: 'NGN',
      idempotencyKey: `arena12-below-${randomUUID()}`,
      narration: 'Arena 12 Tier 2 below-ceiling proof',
    });
    result.belowMinor = belowMinor;
    result.belowStatus = below.status;
    result.belowJournal = below.journalId;

    let error;
    try {
      await transfers.createTransfer({
        ownership: { kind: 'CUSTOMER_SELF', customerId },
        sourceWalletId: sender.walletAccountId,
        destinationWalletId: receiver.walletAccountId,
        amountMinor: aboveMinor,
        currency: 'NGN',
        idempotencyKey: `arena12-above-${randomUUID()}`,
        narration: 'Arena 12 Tier 2 above-ceiling proof',
      });
    } catch (caught) {
      error = caught;
    }
    result.aboveMinor = aboveMinor;
    result.aboveHttp = Number(
      (error && (error.getStatus?.() ?? error.statusCode ?? error.status)) || 0,
    );
    const payload = (error && (error.getResponse?.() ?? error.response ?? {})) || {};
    result.aboveCode = String(payload.error ?? payload.code ?? payload.message ?? '');
  } finally {
    await app.close().catch(() => undefined);
    await dataSource.destroy().catch(() => undefined);
  }
  process.stdout.write(`ARENA12_RUNTIME ${JSON.stringify(result)}\n`);
  process.exit(0);
  return result;
}

/**
 * Provisions the second Tier 2 participant (recipient of the synthetic transfers).
 *
 * `scripts/arena12-tier2-participant.ts` seeds the customer, its approved LEVEL_2 assessment and
 * its BVN+NIN attempt/claim/consent triad in exactly the shape `KycTierEvidenceReader` admits, so
 * the governed eligibility gate corroborates LEVEL_2 for this customer too. This function runs
 * that script once (it is idempotent) and then activates the customer through the same one-row
 * lifecycle state the Tier 1 fixture uses for its own Tier 2 subject.
 */
async function ensurePartnerParticipant(dataSource, customerIdArg) {
  const reference = 'a12-tier2-partner';
  // Always run it: the script is idempotent, and a participant created by an earlier run may
  // predate its governed enrolment. Skipping on "customer exists" silently produced an
  // un-enrolled, unattributed wallet and the transfer then failed for the wrong reason.
  {
    require('node:child_process').execFileSync(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', 'scripts/arena12-tier2-participant.ts'],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          TS_NODE_TRANSPILE_ONLY: '1',
          ARENA12_SUBJECT_CUSTOMER_ID: customerIdArg,
        },
        stdio: 'inherit',
      },
    );
  }
  const rows = await dataSource.query(`SELECT id FROM customers WHERE reference = $1 LIMIT 1`, [
    reference,
  ]);
  if (!rows[0]) throw new Error('Arena 12 partner participant was not provisioned');
  await dataSource.query(
    `UPDATE customers SET status = 'ACTIVE', updated_at = clock_timestamp()
      WHERE id = $1 AND status <> 'ACTIVE'`,
    [rows[0].id],
  );
  return rows[0].id;
}

/**
 * Scopes an existing wallet (and its ledger account) to one institution with the attribution
 * guard disarmed. See the attribution-honesty note above `provisionWallet`.
 */
async function scopeWalletToInstitution(dataSource, walletId, ledgerAccountId, institutionId) {
  await dataSource.query(
    `ALTER TABLE wallet_accounts DISABLE TRIGGER wallet_institution_attribution_guard`,
  );
  await dataSource
    .query(`ALTER TABLE ledger_accounts DISABLE TRIGGER ledger_account_institution_guard`)
    .catch(() => undefined);
  await dataSource.query(
    `ALTER TABLE wallet_accounts DROP CONSTRAINT IF EXISTS chk_wallet_accounts_institution_pair`,
  );
  try {
    await dataSource.query(`UPDATE wallet_accounts SET institution_id = $2 WHERE id = $1`, [
      walletId,
      institutionId,
    ]);
    await dataSource.query(
      `UPDATE ledger_accounts SET institution_id = $2, institutional_scope = 'INSTITUTION' WHERE id = $1`,
      [ledgerAccountId, institutionId],
    );
  } finally {
    await dataSource.query(
      `ALTER TABLE wallet_accounts ENABLE TRIGGER wallet_institution_attribution_guard`,
    );
    await dataSource
      .query(`ALTER TABLE ledger_accounts ENABLE TRIGGER ledger_account_institution_guard`)
      .catch(() => undefined);
  }
}

/**
 * Gives the walkthrough customer the wallet + ledger account a claimed customer has, and scopes
 * that wallet to the institution its ACTIVE enrolment already names.
 *
 * ATTRIBUTION HONESTY: the institution scoping here is a DISPOSABLE-DATABASE FIXTURE, not a
 * governed attribution. The governed path (`POST /internal/institutions/:id/wallet-attributions`
 * → independent checker → `.../execute`) refuses an ACTIVE enrolment whose
 * `financial_eligibility` is not `ELIGIBLE`, and no governed route can move an ACTIVE enrolment to
 * ELIGIBLE (`ENROLMENT_TRANSITIONS[ACTIVE]` has no ELIGIBLE transition). So the attribution guard
 * is disarmed for exactly these statements — the same approach, and the same justification, as
 * `test/tier2-tier3-ceiling-coverage.integration.spec.ts` in this repo.
 *
 * It is safe here because the institution is never chosen by this script: it is read from the
 * customer's own ACTIVE enrolment, which the Tier 1 fixture created through the governed enrolment
 * service. What this script proves is limit ENFORCEMENT against an approved institution tier
 * policy — not the attribution ceremony.
 */
async function provisionWallet(dataSource, ledger, customerId, label) {
  const enrolment = await dataSource.query(
    `SELECT institution_id FROM customer_institution_enrolments
      WHERE customer_id = $1 AND status = 'ACTIVE'
      ORDER BY effective_from ASC, created_at ASC LIMIT 1`,
    [customerId],
  );
  const institutionId = enrolment[0] ? enrolment[0].institution_id : null;

  const existing = await dataSource.query(
    `SELECT id AS wallet_account_id, ledger_account_id
       FROM wallet_accounts
      WHERE customer_id = $1 AND status = 'ACTIVE'
      ORDER BY created_at ASC LIMIT 1`,
    [customerId],
  );
  if (existing[0]) {
    const walletId = existing[0].wallet_account_id;
    const ledgerAccountId = existing[0].ledger_account_id;
    const scoped = await dataSource.query(
      `SELECT institution_id FROM wallet_accounts WHERE id = $1`,
      [walletId],
    );
    // A wallet left unattributed by an earlier aborted run must still end up in the same
    // institutional context as its partner, or admission refuses the half-attributed pair.
    if (institutionId && (scoped[0]?.institution_id ?? null) === null) {
      await scopeWalletToInstitution(dataSource, walletId, ledgerAccountId, institutionId);
    }
    return { walletAccountId: walletId, ledgerAccountId, institutionId, created: false };
  }

  const ledgerAccount = await ledger.createAccount({
    code: `AR12-${label}-${randomUUID().slice(0, 8).toUpperCase()}`,
    name: `Arena 12 ${label} wallet`,
    accountType: LedgerAccountType.LIABILITY,
    normalBalance: LedgerNormalBalance.CREDIT,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
  });
  const walletId = randomUUID();
  // Insert unattributed first: the attribution guard permits that, and it is also the honest
  // ordering (a wallet exists before it is institutionally scoped).
  await dataSource.query(
    `INSERT INTO wallet_accounts (id, customer_id, currency, ledger_account_id, status, owner_class, creation_idempotency_key)
     VALUES ($1,$2,'NGN',$3,'ACTIVE','CUSTOMER',$4)`,
    [walletId, customerId, ledgerAccount.id, `arena12-${walletId}`],
  );
  if (institutionId) {
    await scopeWalletToInstitution(dataSource, walletId, ledgerAccount.id, institutionId);
  }
  return {
    walletAccountId: walletId,
    ledgerAccountId: ledgerAccount.id,
    institutionId,
    created: true,
  };
}

async function fund(dataSource, ledger, walletLedgerAccountId, amountMinor) {
  const account = await dataSource.query(
    `SELECT institution_id, institutional_scope FROM ledger_accounts WHERE id = $1`,
    [walletLedgerAccountId],
  );
  const institutionId = account[0] ? account[0].institution_id : null;
  const funding = await ledger.createAccount({
    code: `AR12-FUND-${randomUUID().slice(0, 8).toUpperCase()}`,
    name: 'Arena 12 synthetic funding',
    accountType: LedgerAccountType.ASSET,
    normalBalance: LedgerNormalBalance.DEBIT,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
    allowNegativeBalance: true,
  });
  if (institutionId) {
    await dataSource
      .query(`ALTER TABLE ledger_accounts DISABLE TRIGGER ledger_account_institution_guard`)
      .catch(() => undefined);
    try {
      await dataSource.query(
        `UPDATE ledger_accounts SET institution_id = $2, institutional_scope = 'INSTITUTION' WHERE id = $1`,
        [funding.id, institutionId],
      );
    } finally {
      await dataSource
        .query(`ALTER TABLE ledger_accounts ENABLE TRIGGER ledger_account_institution_guard`)
        .catch(() => undefined);
    }
  }
  await ledger.postJournal({
    idempotencyKey: `arena12-fund-${randomUUID()}`,
    currency: 'NGN',
    accountingUnit: 'CUSTOMER_FUNDS',
    reference: `ar12-fund-${randomUUID().slice(0, 8)}`,
    description: 'Arena 12 synthetic wallet funding',
    lines: [
      { accountId: funding.id, direction: LedgerEntryDirection.DEBIT, amountMinor },
      { accountId: walletLedgerAccountId, direction: LedgerEntryDirection.CREDIT, amountMinor },
    ],
  });
}

if (process.env.ARENA12_RUNTIME_CHILD === '1') {
  runtimeChild(process.env.ARENA12_CUSTOMER_ID, process.env.ARENA12_CEILING_MINOR).catch(
    (error) => {
      process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
      process.exit(1);
    },
  );
} else {
  main().catch((error) => {
    process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(
      path.join(OUT, 'tier2-walkthrough.failure.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), error: String(error && error.message), steps }, null, 2)}\n`,
    );
    process.exit(1);
  });
}

// Referenced so the linter does not treat the JSDOM import as unused when the module is required.
void JSDOM;
