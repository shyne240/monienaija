#!/usr/bin/env node
'use strict';

/**
 * ARENA 18 — customer institution enrolment execution: real-Chromium reproduction.
 *
 * WHAT THIS CERTIFIES
 *   The governed enrolment flow completed end to end through the Admin Web console:
 *   one staff member (AGENT_NETWORK_MANAGER) requests an enrolment change, an independent
 *   checker (FINANCE_CONTROLLER) approves it, and the SAME checker executes it through the
 *   console — reaching the execution control on the strength of `institution.enrolment.approve`
 *   alone, without the preparer's permissions.
 *
 *   It also certifies the hand-off that removed the copy-and-paste of the internal approval id:
 *   the checker opens the approved change from the approvals inbox, the console shows the exact
 *   approved change frozen and read-only, and the approval id is carried internally — never
 *   typed and never pasted.
 *
 *   It also certifies that the server's separation of duties and institution scope still hold:
 *   the requester cannot execute the change they requested, and an out-of-scope staff member
 *   can neither see nor invoke the execution control.
 *
 *   Every screen state below is produced by a real Chromium against the real Admin Web, which
 *   proxies to the real Nest API on a fully migrated disposable PostgreSQL. Fixture preparation
 *   (a disposable customer, the preparer's institution scope) is labelled FIXTURE; server guards
 *   probed directly are labelled API-ONLY.
 *
 * HOW TO REPLAY THIS RUN
 *   The harness is deterministic against a disposable environment. It needs, in this order:
 *
 *   1. A disposable PostgreSQL with every migration applied and the demo workforce seeded:
 *        node scripts/.start-disposable-pg-acceptance.cjs      (see that script for its own
 *        configuration, or point DATABASE_URL at an already disposable cluster)
 *        npm run migration:run && npm run build
 *   2. The Nest API on the disposable database, serving /api/v1:
 *        npm run start
 *   3. The Admin Web dev server on http://127.0.0.1:5173, proxying /api to the API above:
 *        npm --prefix apps/admin-web run dev
 *   4. This harness. It signs in with the seeded local demo accounts (the credentials below are
 *      the published local-demo ones, already used by the other harnesses in this directory),
 *      creates a disposable customer, grants the preparer reach over DEMO-MMO-001, drives the
 *      console, and writes its report, JSON and screenshots into --out.
 *
 *   Nothing here needs a credential that is not already in the repository, and the run never
 *   writes outside --out.
 *
 * Usage:
 *   node scripts/arena18-enrolment-execution.cjs \
 *     --admin-web http://127.0.0.1:5173 --api http://127.0.0.1:3000/api/v1 \
 *     --out docs/integration/evidence/arena18-enrolment-execution
 *
 *   Then assemble the publication bundle (report, JSON, screenshots, ZIP):
 *   node scripts/arena18-publish-enrolment-handoff.cjs
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function gitBranch() {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}

const COMMIT = gitCommit();
const BRANCH = gitBranch();

function parseArgs(argv) {
  const args = {
    'admin-web': process.env.ARENA18_ADMIN_WEB || 'http://127.0.0.1:5173',
    api: process.env.ARENA18_API || 'http://127.0.0.1:3000/api/v1',
    out: process.env.ARENA18_OUT || 'docs/integration/evidence/arena18-enrolment-execution',
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    args[argv[i].slice(2)] = argv[i + 1];
    i += 1;
  }
  return args;
}

const ARGS = parseArgs(process.argv.slice(2));
ARGS['lib-path'] = ARGS['lib-path'] || '/tmp/al2023/lib';
const EVIDENCE = path.resolve(ROOT, ARGS.out);

const ACCOUNTS = {
  SUPER_ADMIN: ['super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'],
  FINANCE_CONTROLLER: ['finance-controller@monienaija.local', 'MonieNaija_FINANCE_CONTROLLER_123!'],
  OPERATIONS: ['operations@monienaija.local', 'MonieNaija_OPERATIONS_123!'],
  AGENT_NETWORK_MANAGER: [
    'agent-network-manager@monienaija.local',
    'MonieNaija_AGENT_NETWORK_MANAGER_123!',
  ],
};

const checks = [];
const shots = [];
let checkIndex = 0;

function check(workflow, kind, id, ok, detail) {
  checkIndex += 1;
  const entry = {
    n: checkIndex,
    workflow,
    kind,
    id,
    status: ok === null ? 'Not run' : ok ? 'Pass' : 'Failed',
    detail: String(detail ?? '').slice(0, 700),
  };
  checks.push(entry);
  process.stdout.write(
    `${entry.status === 'Pass' ? 'PASS' : entry.status === 'Not run' ? 'SKIP' : 'FAIL'}  ` +
      `${String(entry.n).padStart(3, '0')} [${kind}] ${workflow} · ${id} :: ${entry.detail.slice(0, 220)}\n`,
  );
  return entry.status === 'Pass';
}

async function shot(page, name) {
  const file = path.join(EVIDENCE, `${String(shots.length + 1).padStart(2, '0')}-${name}.png`);
  try {
    await page.screenshot({ path: file, fullPage: true });
    shots.push({ file: path.relative(ROOT, file), name });
  } catch (error) {
    process.stdout.write(`  (screenshot ${name} failed: ${error.message})\n`);
  }
  return file;
}

async function api(pathname, { token, method = 'GET', body } = {}) {
  const res = await fetch(`${ARGS.api}${pathname}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

async function signInApi(email, password) {
  const res = await api('/internal/a2/workforce/local-admin-sessions', {
    method: 'POST',
    body: { email, password },
  });
  if (![200, 201].includes(res.status)) {
    throw new Error(`sign-in failed for ${email}: ${res.status}`);
  }
  return res.body;
}

let browser;
const pageErrors = [];

async function newSession(role) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    pageErrors.push({ role, message: String(error.message || error).slice(0, 300) });
  });
  page.on('dialog', async (dialog) => {
    await dialog.accept().catch(() => {});
  });
  return { context, page, role };
}

async function signIn(page, role) {
  const [email, password] = ACCOUNTS[role];
  await page.goto(`${ARGS['admin-web']}/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${ARGS['admin-web']}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#admin-login-email', { timeout: 30_000 });
  await page.fill('#admin-login-email', email);
  await page.fill('#admin-login-password', password);
  await page.click('.mn-login__submit-btn');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30_000 });
  await page.waitForTimeout(600);
}

async function freshSignIn(page, role) {
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${ARGS['admin-web']}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#admin-login-email', { timeout: 30_000 });
  await page.fill('#admin-login-email', ACCOUNTS[role][0]);
  await page.fill('#admin-login-password', ACCOUNTS[role][1]);
  await page.click('.mn-login__submit-btn');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30_000 });
  await page.waitForTimeout(900);
}

async function nav(page, view, section) {
  const item = page.locator(`[data-testid="nav-${view}"]`).first();
  if (!(await item.isVisible().catch(() => false))) {
    const controller = page.locator(`[data-testid="section-${section}"]`).first();
    if (await controller.count()) {
      if ((await controller.getAttribute('aria-expanded')) === 'false') await controller.click();
      await page.waitForTimeout(300);
    }
  }
  await item.click();
  await page.waitForTimeout(1400);
}

async function openInstitutionWorkspace(page, reference, tabLabel) {
  await nav(page, 'institutions', 'institutions');
  await page.waitForTimeout(2200);
  await page.fill('input[placeholder="Reference, code, legal name"]', reference);
  await page.waitForTimeout(1400);
  const row = page.locator('tr', { hasText: reference });
  await row.locator('button:has-text("Open")').first().click();
  await page.waitForSelector('[role="tablist"][aria-label="Institution workspace sections"]', {
    timeout: 20_000,
  });
  await page.waitForTimeout(1600);
  if (tabLabel) {
    await page.click(`[role="tab"]:has-text("${tabLabel}")`);
    await page.waitForTimeout(1800);
  }
}

function textOf(page) {
  return page.locator('body').innerText();
}

(async () => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  // A run always starts from an empty output directory: a stale screenshot from an earlier run
  // would otherwise be published beside this run's evidence and would not belong to this commit.
  // Only this harness's own output names are removed, so a shared --out directory is safe.
  for (const name of fs.readdirSync(EVIDENCE)) {
    if (/^\d+-.*\.png$/.test(name) || name.startsWith('arena18-enrolment-execution.')) {
      fs.rmSync(path.join(EVIDENCE, name), { force: true });
    }
  }

  const { chromium } = require(path.join(ROOT, 'node_modules/playwright-core'));
  const sparticuzModule = await import(
    path.join(ROOT, 'node_modules/@sparticuz/chromium/build/index.js')
  );
  const Chromium = sparticuzModule.default;
  try {
    await sparticuzModule.inflate(
      path.join(ROOT, 'node_modules/@sparticuz/chromium/bin/al2023.tar.br'),
    );
  } catch {
    /* already inflated */
  }
  const executablePath = await Chromium.executablePath();
  const dropped = [
    '--single-process',
    '--no-zygote',
    '--allow-running-insecure-content',
    '--disable-site-isolation-trials',
    '--disable-web-security',
  ];
  const chromiumArgs = Chromium.args.filter(
    (argument) => !dropped.includes(argument) && !argument.startsWith('--headless'),
  );
  let lastLaunchError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      browser = await chromium.launch({
        executablePath,
        args: [...chromiumArgs, '--no-sandbox', '--disable-dev-shm-usage', '--headless'],
        headless: true,
        env: {
          ...process.env,
          LD_LIBRARY_PATH: `${ARGS['lib-path']}:${process.env.LD_LIBRARY_PATH ?? ''}`,
        },
      });
      lastLaunchError = null;
      break;
    } catch (error) {
      lastLaunchError = error;
      process.stdout.write(
        `  (chromium launch attempt ${attempt} failed: ${error.message.split('\n')[0]})\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  if (lastLaunchError) throw lastLaunchError;

  const ctx = {};

  /* ------------------------------------------------------------------ fixtures */
  const platform = await signInApi(...ACCOUNTS.SUPER_ADMIN);
  const institutionsRead = await api('/internal/institutions', { token: platform.accessToken });
  const institutionRows = institutionsRead.body?.data ?? institutionsRead.body ?? [];
  const demoInstitution = (Array.isArray(institutionRows) ? institutionRows : []).find(
    (row) => row.reference === 'DEMO-MMO-001',
  );
  ctx.institutionId = demoInstitution?.id;
  check(
    'Fixture setup',
    'FIXTURE',
    'the target institution resolves for the enrolment',
    Boolean(ctx.institutionId),
    `DEMO-MMO-001 → ${ctx.institutionId ?? 'n/a'} (status ${demoInstitution?.status ?? 'n/a'})`,
  );

  // A disposable customer to enrol: created through the API, so the enrolment workflow itself
  // is the only thing the console is asked to do.
  const operations = await signInApi(...ACCOUNTS.OPERATIONS);
  const customerCreate = await api('/customers', {
    token: operations.accessToken,
    method: 'POST',
    body: { type: 'INDIVIDUAL', status: 'DRAFT' },
  });
  ctx.customerId = customerCreate.body?.id ?? customerCreate.body?.data?.id;
  check(
    'Fixture setup',
    'FIXTURE',
    'a disposable customer exists for the enrolment',
    Boolean(ctx.customerId) && [200, 201].includes(customerCreate.status),
    `customer ${ctx.customerId ?? 'n/a'} → HTTP ${customerCreate.status}`,
  );

  // The preparer needs institution reach; a platform administrator grants it in the console.
  const admin = await newSession('SUPER_ADMIN');
  await signIn(admin.page, 'SUPER_ADMIN');
  await openInstitutionWorkspace(admin.page, 'DEMO-MMO-001', 'Workforce access');
  const preparerPrincipal = await (async () => {
    const session = await signInApi(...ACCOUNTS.AGENT_NETWORK_MANAGER);
    return session.principal?.principalId ?? session.principalId;
  })();

  // An earlier run of this reproduction may have left an ACTIVE assignment behind, and the grant
  // refuses a duplicate. The stale assignment is revoked first, so the grant below is the one
  // that is observed.
  const assignmentRead = await api(`/internal/institutions/${ctx.institutionId}/workforce`, {
    token: platform.accessToken,
  });
  const assignmentRows = assignmentRead.body?.data ?? assignmentRead.body ?? [];
  const stale = (Array.isArray(assignmentRows) ? assignmentRows : []).find(
    (row) => row.principalId === preparerPrincipal && row.status === 'ACTIVE',
  );
  if (stale) {
    await api(
      `/internal/institutions/${ctx.institutionId}/workforce/${encodeURIComponent(preparerPrincipal)}`,
      { token: platform.accessToken, method: 'DELETE' },
    );
  }

  await admin.page.fill('#inst-workforce-principal', preparerPrincipal);
  const grantResponse = await Promise.all([
    admin.page.waitForResponse(
      (response) =>
        response.url().includes('/internal/institutions/') &&
        response.url().includes('/workforce') &&
        response.request().method() === 'POST',
      { timeout: 30_000 },
    ),
    admin.page.click('section[aria-labelledby="mn-inst-workforce-grant"] button[type="submit"]'),
  ]).then(([response]) => response);
  check(
    'Fixture setup',
    'FIXTURE',
    'the preparer holds institution scope for the target institution',
    [200, 201].includes(grantResponse.status()),
    `scope grant → HTTP ${grantResponse.status()}`,
  );
  await admin.context.close();

  /* --------------------------------------------------------------- the request */
  const preparer = await newSession('AGENT_NETWORK_MANAGER');
  await signIn(preparer.page, 'AGENT_NETWORK_MANAGER');
  await openInstitutionWorkspace(preparer.page, 'DEMO-MMO-001', 'Customer enrolments');

  const requestButton = preparer.page.getByRole('button', { name: /request enrolment change/i });
  const executeButton = preparer.page.getByRole('button', {
    name: /execute approved enrolment change/i,
  });
  check(
    'Enrolment request',
    'UI',
    'the preparer is offered the request form and no execution control',
    (await requestButton.count()) > 0 && (await executeButton.count()) === 0,
    `request control present: ${(await requestButton.count()) > 0}; execution control present: ${
      (await executeButton.count()) > 0
    }`,
  );
  await shot(preparer.page, 'enrolment-before-request');

  const reference = `ARENA18-${randomUUID().slice(0, 8).toUpperCase()}`;
  const statusReason = 'Arena 18 enrolment execution: customer signed the institution agreement.';
  await preparer.page.fill('#inst-enrol-customer', ctx.customerId);
  await preparer.page.fill('#inst-enrol-reference', reference);
  await preparer.page.selectOption('#inst-enrol-status', 'ACTIVE');
  await preparer.page.selectOption('#inst-enrol-eligibility', 'PENDING_KYC');
  await preparer.page.fill('#inst-enrol-reason', statusReason);
  const requestResponse = await Promise.all([
    preparer.page.waitForResponse(
      (response) =>
        response.url().includes('/internal/institutions/') &&
        response.url().endsWith('/enrolments') &&
        response.request().method() === 'POST',
      { timeout: 30_000 },
    ),
    preparer.page.getByRole('button', { name: /request enrolment change/i }).click(),
  ]).then(([response]) => response);
  await preparer.page.waitForTimeout(1800);
  const requestBody = await requestResponse.json().catch(() => ({}));
  ctx.approvalId = requestBody?.approvalId ?? requestBody?.data?.approvalId;
  check(
    'Enrolment request',
    'UI',
    'the preparer records a governed enrolment request',
    [200, 201].includes(requestResponse.status()) && Boolean(ctx.approvalId),
    `request → HTTP ${requestResponse.status()}, approval ${ctx.approvalId ?? 'n/a'}`,
  );
  await shot(preparer.page, 'enrolment-request-recorded');

  /* --------------------------------------------------------- the approval step */
  const checker = await newSession('FINANCE_CONTROLLER');
  await signIn(checker.page, 'FINANCE_CONTROLLER');
  await nav(checker.page, 'approvalsInbox', 'platform');
  await checker.page.waitForTimeout(2500);
  // The checker selects the request in the inbox. The approval id is loaded into the decision
  // form from the record the checker chose; it is never typed or pasted.
  const approvalRow = checker.page.locator(`[data-testid="approval-row-${ctx.approvalId}"]`);
  await approvalRow.waitFor({ timeout: 25_000 });
  await approvalRow.getByRole('button', { name: /load into checker decision/i }).click();
  await checker.page.waitForTimeout(900);
  const loadedDecisionId = await checker.page.inputValue('#checker-approval-id');
  check(
    'Enrolment approval',
    'UI',
    'the checker loads the request from the inbox without typing its approval id',
    loadedDecisionId === ctx.approvalId,
    `the inbox loaded approval ${loadedDecisionId || 'nothing'} into the decision form`,
  );
  await shot(checker.page, 'enrolment-request-selected-in-inbox');
  await checker.page.fill(
    '#checker-comment',
    'Arena 18: independent checker approves the enrolment.',
  );
  const decisionResponse = await Promise.all([
    checker.page.waitForResponse(
      (response) =>
        response.url().includes('/approvals/') && response.request().method() === 'POST',
      { timeout: 30_000 },
    ),
    (async () => {
      await checker.page.click('button:has-text("Sign & Approve Action")');
      await checker.page
        .waitForSelector('button:has-text("Confirm decision")', { timeout: 15_000 })
        .catch(() => {});
      const confirm = checker.page.locator('button:has-text("Confirm")').first();
      if (await confirm.count()) await confirm.click();
    })(),
  ]).then(([response]) => response);
  check(
    'Enrolment approval',
    'UI',
    'the independent checker approves the enrolment request',
    decisionResponse.status() < 300,
    `checker decision on ${ctx.approvalId} → HTTP ${decisionResponse.status()}`,
  );
  await checker.page.waitForTimeout(2000);
  await shot(checker.page, 'enrolment-approved');

  /* -------------------------------------------------------- the execution step */
  // The checker opens the approved change from the approvals inbox. The approval id is carried
  // by the hand-off, so nothing is copied out of one screen and pasted into another.
  await checker.page
    .getByRole('button', { name: /Approved\s*—\s*not applied/i })
    .first()
    .click();
  await checker.page.waitForTimeout(1200);
  const openEnrolment = checker.page.getByTestId(`approval-open-enrolment-${ctx.approvalId}`);
  const openEnrolmentPresent = (await openEnrolment.count()) > 0;
  check(
    'Enrolment execution',
    'UI',
    'the inbox offers the approved enrolment change to the checker',
    openEnrolmentPresent,
    openEnrolmentPresent
      ? 'the approved enrolment change carries an "Open approved enrolment" action'
      : 'no "Open approved enrolment" action was offered for the approved change',
  );
  await shot(checker.page, 'enrolment-inbox-offers-approved-change');

  await openEnrolment.click();
  await checker.page.waitForSelector('[data-testid="approved-enrolment-change"]', {
    timeout: 25_000,
  });
  await checker.page.waitForTimeout(1200);

  const checkerExecute = checker.page.getByRole('button', {
    name: /execute approved enrolment change/i,
  });
  const checkerRequest = checker.page.getByRole('button', { name: /request enrolment change/i });
  check(
    'Enrolment execution',
    'UI',
    'the checker reaches the execution control without the preparer permissions',
    (await checkerExecute.count()) > 0 && (await checkerRequest.count()) === 0,
    `execution control present: ${(await checkerExecute.count()) > 0}; request control present: ${
      (await checkerRequest.count()) > 0
    }`,
  );
  await shot(checker.page, 'enrolment-execution-control');

  const manualApprovalInput = await checker.page.locator('#inst-enrol-approval').count();
  check(
    'Enrolment execution',
    'UI',
    'the execution surface never asks for the approval id to be typed or pasted',
    manualApprovalInput === 0,
    `approval-id input present on the execution surface: ${manualApprovalInput}`,
  );

  const frozenCustomer = (
    await checker.page.getByTestId('approved-enrolment-customer').innerText()
  ).trim();
  const frozenReference = (
    await checker.page.getByTestId('approved-enrolment-reference').innerText()
  ).trim();
  const frozenStatus = (
    await checker.page.getByTestId('approved-enrolment-status').innerText()
  ).trim();
  const frozenEligibility = (
    await checker.page.getByTestId('approved-enrolment-eligibility').innerText()
  ).trim();
  const frozenReason = (
    await checker.page.getByTestId('approved-enrolment-reason').innerText()
  ).trim();
  const frozenApprovalId = (
    await checker.page.getByTestId('approved-enrolment-approval-id').innerText()
  ).trim();
  check(
    'Enrolment execution',
    'UI',
    'the console shows the exact approved change, frozen, for review',
    frozenCustomer === ctx.customerId &&
      frozenReference === reference &&
      frozenStatus === 'ACTIVE' &&
      frozenEligibility === 'PENDING KYC' &&
      frozenReason === statusReason &&
      frozenApprovalId === ctx.approvalId,
    `frozen customer ${frozenCustomer}, reference ${frozenReference}, status ${frozenStatus}, eligibility "${frozenEligibility}", reason "${frozenReason.slice(
      0,
      60,
    )}"`,
  );
  const editableApprovedFields = await checker.page
    .locator(
      '#inst-enrol-exec-customer, #inst-enrol-exec-reference, #inst-enrol-exec-status, #inst-enrol-exec-eligibility, #inst-enrol-exec-reason',
    )
    .count();
  check(
    'Enrolment execution',
    'UI',
    'the approved fields are presented read-only',
    editableApprovedFields === 0,
    `editable controls over the approved fields: ${editableApprovedFields}`,
  );
  await shot(checker.page, 'enrolment-approved-change-frozen');

  const executeResponse = await Promise.all([
    checker.page.waitForResponse(
      (response) =>
        response.url().includes('/internal/institutions/') &&
        response.url().endsWith('/enrolments/execute') &&
        response.request().method() === 'POST',
      { timeout: 30_000 },
    ),
    checker.page.getByRole('button', { name: /execute approved enrolment change/i }).click(),
  ]).then(([response]) => response);
  await checker.page.waitForTimeout(2200);
  const executeBody = await executeResponse.json().catch(() => ({}));
  check(
    'Enrolment execution',
    'UI',
    'the checker executes the approved enrolment through the console',
    [200, 201].includes(executeResponse.status()),
    `execute → HTTP ${executeResponse.status()}`,
  );
  check(
    'Enrolment execution',
    'UI',
    'the executed enrolment is the approved change, under the carried approval id',
    executeBody?.approvalId === ctx.approvalId ||
      executeBody?.data?.approvalId === ctx.approvalId ||
      executeBody?.reference === reference,
    `execute → reference ${executeBody?.reference ?? executeBody?.data?.reference ?? 'n/a'}, approval ${
      executeBody?.approvalId ?? executeBody?.data?.approvalId ?? 'n/a'
    }`,
  );
  await shot(checker.page, 'enrolment-executed');

  /* ------------------------------------------------------------- persistence */
  await freshSignIn(checker.page, 'FINANCE_CONTROLLER');
  await openInstitutionWorkspace(checker.page, 'DEMO-MMO-001', 'Customer enrolments');
  await checker.page.waitForTimeout(2000);
  const persistedText = await textOf(checker.page);
  const persistedRow = checker.page.locator('tr', { hasText: reference });
  check(
    'Persistence',
    'UI',
    'the enrolment persists after a fresh sign-in',
    persistedText.includes(reference) && (await persistedRow.count()) > 0,
    `the enrolments table after a fresh sign-in lists ${reference} (rows: ${await persistedRow.count()})`,
  );
  await shot(checker.page, 'enrolment-persisted-after-fresh-signin');

  const enrolmentsRead = await api(`/internal/institutions/${ctx.institutionId}/enrolments`, {
    token: (await signInApi(...ACCOUNTS.FINANCE_CONTROLLER)).accessToken,
  });
  const enrolmentRows = enrolmentsRead.body?.data ?? enrolmentsRead.body ?? [];
  const persistedRowApi = (Array.isArray(enrolmentRows) ? enrolmentRows : []).find(
    (row) => row.reference === reference,
  );
  check(
    'Persistence',
    'API-ONLY',
    'the server holds the executed enrolment',
    Boolean(persistedRowApi) && persistedRowApi.status === 'ACTIVE',
    `GET /internal/institutions/{id}/enrolments → HTTP ${enrolmentsRead.status}, ${
      persistedRowApi ? `${persistedRowApi.reference} ${persistedRowApi.status}` : 'row not found'
    }`,
  );

  /* ------------------------------------------------ separation of duties (UI) */
  await freshSignIn(preparer.page, 'AGENT_NETWORK_MANAGER');
  await openInstitutionWorkspace(preparer.page, 'DEMO-MMO-001', 'Customer enrolments');
  const preparerExecute = preparer.page.getByRole('button', {
    name: /execute approved enrolment change/i,
  });
  check(
    'Separation of duties',
    'UI',
    'the requester is not offered the execution control',
    (await preparerExecute.count()) === 0,
    `execution control offered to the requester: ${(await preparerExecute.count()) > 0}`,
  );
  await shot(preparer.page, 'enrolment-requester-has-no-execution-control');

  const outOfScope = await newSession('OPERATIONS');
  await signIn(outOfScope.page, 'OPERATIONS');
  await nav(outOfScope.page, 'institutions', 'institutions');
  await outOfScope.page.waitForTimeout(2000);
  const outOfScopeText = await textOf(outOfScope.page);
  check(
    'Separation of duties',
    'UI',
    'an out-of-scope staff member is offered no enrolment execution',
    !/execute approved enrolment change/i.test(outOfScopeText),
    'the institution directory of a principal without institution.enrolment.approve offers no execution control',
  );

  /* ---------------------------------------------- separation of duties (server) */
  const preparerSession = await signInApi(...ACCOUNTS.AGENT_NETWORK_MANAGER);
  const preparerExecuteAttempt = await api(
    `/internal/institutions/${ctx.institutionId}/enrolments/execute`,
    {
      token: preparerSession.accessToken,
      method: 'POST',
      body: {
        customerId: ctx.customerId,
        reference,
        targetStatus: 'ACTIVE',
        financialEligibility: 'PENDING_KYC',
        statusReason,
        approvalId: ctx.approvalId,
      },
    },
  );
  check(
    'Separation of duties',
    'API-ONLY',
    'the requester cannot execute the approved change',
    preparerExecuteAttempt.status === 403,
    `POST /enrolments/execute as the requester → HTTP ${preparerExecuteAttempt.status} ${
      preparerExecuteAttempt.body?.message ?? ''
    }`,
  );

  const outOfScopeSession = await signInApi(...ACCOUNTS.OPERATIONS);
  const outOfScopeExecute = await api(
    `/internal/institutions/${ctx.institutionId}/enrolments/execute`,
    {
      token: outOfScopeSession.accessToken,
      method: 'POST',
      body: {
        customerId: ctx.customerId,
        reference,
        targetStatus: 'ACTIVE',
        financialEligibility: 'PENDING_KYC',
        statusReason,
        approvalId: ctx.approvalId,
      },
    },
  );
  check(
    'Separation of duties',
    'API-ONLY',
    'an out-of-scope staff member cannot execute the approved change',
    outOfScopeExecute.status === 403,
    `POST /enrolments/execute as an out-of-scope principal → HTTP ${outOfScopeExecute.status} ${
      outOfScopeExecute.body?.message ?? ''
    }`,
  );

  // A consumed approval is replayable by design: the same approval id must return the enrolment
  // it already wrote, never enrol the customer a second time.
  const replayResponse = await api(
    `/internal/institutions/${ctx.institutionId}/enrolments/execute`,
    {
      token: (await signInApi(...ACCOUNTS.FINANCE_CONTROLLER)).accessToken,
      method: 'POST',
      body: {
        customerId: ctx.customerId,
        reference,
        targetStatus: 'ACTIVE',
        financialEligibility: 'PENDING_KYC',
        statusReason,
        approvalId: ctx.approvalId,
      },
    },
  );
  const enrolmentsAfterReplay = await api(
    `/internal/institutions/${ctx.institutionId}/enrolments`,
    {
      token: (await signInApi(...ACCOUNTS.FINANCE_CONTROLLER)).accessToken,
    },
  );
  const rowsAfterReplay = enrolmentsAfterReplay.body?.data ?? enrolmentsAfterReplay.body ?? [];
  const customerRows = (Array.isArray(rowsAfterReplay) ? rowsAfterReplay : []).filter(
    (row) => row.customerId === ctx.customerId,
  );
  check(
    'Separation of duties',
    'API-ONLY',
    'a consumed approval replays idempotently instead of enrolling twice',
    replayResponse.status < 300 && customerRows.length === 1,
    `re-executing the consumed approval → HTTP ${replayResponse.status}; ${
      customerRows.length
    } enrolment row(s) for the customer afterwards`,
  );

  check(
    'Runtime health',
    'FIXTURE',
    'no uncaught page error was raised during the flow',
    pageErrors.length === 0,
    pageErrors.length === 0
      ? 'no pageerror was raised in any session'
      : pageErrors
          .map((entry) => `${entry.role}: ${entry.message}`)
          .join(' | ')
          .slice(0, 400),
  );

  /* -------------------------------------------------------------------- output */
  const summary = {
    total: checks.length,
    pass: checks.filter((entry) => entry.status === 'Pass').length,
    failed: checks.filter((entry) => entry.status === 'Failed').length,
    notRun: checks.filter((entry) => entry.status === 'Not run').length,
  };
  fs.writeFileSync(
    path.join(EVIDENCE, 'arena18-enrolment-execution.json'),
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        commit: COMMIT,
        branch: BRANCH,
        summary,
        checks,
        shots,
      },
      null,
      2,
    )}\n`,
  );

  const rows = checks
    .map(
      (entry) =>
        `| ${entry.n} | ${entry.workflow} | ${entry.kind} | \`${entry.id}\` | **${entry.status}** | ${entry.detail} |`,
    )
    .join('\n');
  const report = [
    '# ARENA 18 — customer institution enrolment execution',
    '',
    `**Generated:** ${new Date().toISOString()}`,
    `**Commit under test:** \`${COMMIT}\` (branch \`${BRANCH}\`)`,
    `**Console:** ${ARGS['admin-web']} → ${ARGS.api}`,
    '**Database:** disposable embedded PostgreSQL on 127.0.0.1:5432',
    '',
    'The enrolment change was requested by one staff member, approved by an independent checker and',
    'executed by that same checker through the console, on the strength of the approving function',
    'alone. The execution control is no longer nested inside the prepare-scoped panel.',
    '',
    'The internal approval id is never typed or pasted. The checker selects the request in the',
    'approvals inbox and the id is loaded into the decision form; the approved change is then',
    'opened from the inbox and the console shows it frozen and read-only for review before it is',
    'executed.',
    '',
    `**Checks:** ${summary.total} total · ${summary.pass} passed · ${summary.failed} failed · ${summary.notRun} not run`,
    `**Screenshots:** ${shots.length}`,
    '',
    '| # | Workflow | Kind | Check | Status | Detail |',
    '|---|---|---|---|---|---|',
    rows,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(EVIDENCE, 'arena18-enrolment-execution.md'), report);

  process.stdout.write(
    `\nARENA 18 enrolment execution: ${summary.pass}/${summary.total} passed, ${summary.failed} failed, ${shots.length} screenshots\n`,
  );
  await browser.close();
  process.exitCode = summary.failed > 0 ? 1 : 0;
})().catch(async (error) => {
  process.stdout.write(
    `ARENA 18 enrolment execution harness failed: ${error.stack || error.message}\n`,
  );
  if (browser) await browser.close().catch(() => {});
  process.exitCode = 2;
});
