#!/usr/bin/env node
'use strict';

/*
 * Arena 34 real-backend acceptance for the Support, Risk, Institution and Finance lane.
 *
 * This is intentionally bound to the disposable local stack. Mutating scenarios require the
 * explicit --allow-disposable-writes flag AND loopback API/PostgreSQL endpoints on ports 3100 and
 * 5433. Workforce fixture credentials are derived from the local-dev role seed module; no tokens
 * or passwords are written to evidence. Any business fixture writes are synthetic and target only
 * the disposable PostgreSQL database; finance acceptance is read-only.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { Client } = require('pg');
const { emailFor, passwordFor } = require('./local-dev-seed-11-roles');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const args = new Set(process.argv.slice(2));
if (args.has('--help')) {
  console.log(`Usage: node scripts/arena34-real-backend-acceptance.cjs --allow-disposable-writes [--only support,support-assignment,support-lifecycle,support-lifecycle-recovery,kyc,kyc-config,cases,institutions,institutions-reopen,finance] [--support-ticket-id UUID] [--institution-id UUID] [--out PATH]\n\nRequires the disposable local API at 127.0.0.1:3100, Admin Web at 127.0.0.1:5185, and PostgreSQL at 127.0.0.1:5433. It never sends customer-facing messages, grants workforce scope, activates providers, or creates financial fixtures against non-synthetic customers. Never point this harness at a production or shared database.`);
  process.exit(0);
}
const argValue = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const WEB_ROOT = argValue('--web-root', process.env.ARENA34_WEB_ROOT || 'http://127.0.0.1:5185');
const API_ROOT = argValue('--api-root', process.env.ARENA34_API_ROOT || 'http://127.0.0.1:3100/api/v1');
const OUT_ROOT = path.resolve(
  argValue(
    '--out',
    path.join(
      __dirname,
      '..',
      'docs/integration/evidence/arena24-package-round2/arena34-real-backend',
    ),
  ),
);
const onlyArg = argValue('--only', 'support,kyc,cases,institutions,finance');
const ONLY = new Set(onlyArg.split(',').map((part) => part.trim()).filter(Boolean));
const ALLOW_WRITES = args.has('--allow-disposable-writes');
const LOCAL_API = new URL(API_ROOT);
const LOCAL_WEB = new URL(WEB_ROOT);
const RUN_STAMP = new Date().toISOString().replace(/[-:.]/g, '').replace('Z', 'Z');
const DAY_STAMP = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const runKey = RUN_STAMP.replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
const outputDir = path.join(OUT_ROOT, runKey);
fs.mkdirSync(outputDir, { recursive: true });

const report = {
  title: 'Arena 34 real-backend browser acceptance',
  runId: runKey,
  startedAt: new Date().toISOString(),
  environment: {
    webRoot: WEB_ROOT,
    apiRoot: API_ROOT,
    databaseHost: process.env.DB_HOST || null,
    databasePort: Number(process.env.DB_PORT || 0) || null,
    databaseName: process.env.DB_NAME || null,
    disposableWritesAuthorized: ALLOW_WRITES,
    syntheticOnly: true,
  },
  checks: [],
  requests: [],
  screenshots: [],
  notes: [],
};
const apiSessions = new Map();
let browser;
let db;

function ensureSafeTargets() {
  const loopbacks = new Set(['127.0.0.1', 'localhost', '::1']);
  assert(loopbacks.has(LOCAL_API.hostname), `API target must be loopback, got ${LOCAL_API.hostname}`);
  assert(loopbacks.has(LOCAL_WEB.hostname), `Web target must be loopback, got ${LOCAL_WEB.hostname}`);
  assert.equal(Number(LOCAL_API.port || 80), 3100, 'API must be the disposable port 3100 stack');
  assert.equal(Number(process.env.DB_PORT), 5433, 'PostgreSQL must be the disposable port 5433 cluster');
  assert(loopbacks.has(process.env.DB_HOST), 'Database host must be loopback');
  assert(ALLOW_WRITES, 'Refusing writes without --allow-disposable-writes');
  assert.equal(process.env.LOCAL_DB_CONFIRMED_ISOLATED, 'yes', 'Set LOCAL_DB_CONFIRMED_ISOLATED=yes');
  assert.equal(
    process.env.LOCAL_DEV_API_CONFIRM,
    'disposable-local-database',
    'Set LOCAL_DEV_API_CONFIRM=disposable-local-database',
  );
  assert.equal(process.env.A5_PILOT_EMERGENCY_STOP, 'true', 'The local emergency stop must be enabled');
}

function logRequest(source, actor, method, route, status) {
  report.requests.push({ source, actor, method, route: route.split('?')[0], status });
}

async function getApiSession(role) {
  if (apiSessions.has(role)) return apiSessions.get(role);
  const response = await fetch(`${API_ROOT}/internal/a2/workforce/local-admin-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: emailFor(role), password: passwordFor(role) }),
  });
  const body = await response.json().catch(() => ({}));
  logRequest('setup-api', role, 'POST', '/internal/a2/workforce/local-admin-sessions', response.status);
  assert.equal(response.status, 201, `${role} local session failed: ${body.message || response.status}`);
  assert.equal(body.principal?.roles?.includes(role), true, `${role} session resolved to the wrong role`);
  const session = { role, token: body.accessToken, principal: body.principal };
  apiSessions.set(role, session);
  // Evidence contains the principal identifier, not the bearer token or session secret.
  report.sessions = report.sessions || [];
  report.sessions.push({ role, principalId: body.principal.principalId, assuranceLevel: body.principal.assuranceLevel });
  return session;
}

async function apiCall(role, method, route, payload, accepted = [200, 201, 202, 204]) {
  const session = await getApiSession(role);
  const response = await fetch(`${API_ROOT}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${session.token}`,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { text: text.slice(0, 400) };
    }
  }
  logRequest('setup-api', role, method, route, response.status);
  if (!accepted.includes(response.status)) {
    throw new Error(`${method} ${route} returned ${response.status}: ${body?.message || body?.text || 'request refused'}`);
  }
  return { status: response.status, body };
}

async function browserSession(role, label) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(30000);
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error.message || error).slice(0, 300)));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300));
  });
  page.on('response', (response) => {
    let url;
    try {
      url = new URL(response.url());
    } catch {
      return;
    }
    if (!url.pathname.includes('/api/v1/')) return;
    const route = url.pathname.replace(/^.*\/api\/v1/, '');
    logRequest('browser', `${role}:${label}`, response.request().method(), route, response.status());
  });
  page.on('dialog', async (dialog) => {
    report.dialogs = report.dialogs || [];
    report.dialogs.push({ actor: `${role}:${label}`, type: dialog.type(), message: dialog.message().slice(0, 180), action: 'accepted' });
    await dialog.accept();
  });
  await page.goto(`${WEB_ROOT}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#admin-login-email').fill(emailFor(role));
  await page.locator('#admin-login-password').fill(passwordFor(role));
  await page.evaluate(() => {
    const submit = document.querySelector('button.mn-login__submit-btn');
    if (submit?.form) submit.form.requestSubmit(submit);
    else submit?.click();
  });
  await page.locator('[data-testid="main-content"]').waitFor({ state: 'visible', timeout: 30000 });
  return { context, page, role, label, pageErrors, consoleErrors };
}

async function navigate(page, section, key) {
  const sectionButton = page.locator(`[data-testid="section-${section}"]`).first();
  const navButton = page.locator(`[data-testid="nav-${key}"]`).first();
  // Do not toggle a currently open section closed when navigating between sibling destinations.
  if (!(await navButton.isVisible())) {
    await sectionButton.waitFor({ state: 'visible' });
    await sectionButton.click();
  }
  await navButton.waitFor({ state: 'visible' });
  await navButton.click();
}

async function takeScreenshot(page, name) {
  const file = path.join(outputDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
  report.screenshots.push(path.relative(OUT_ROOT, file).split(path.sep).join('/'));
  return file;
}

async function pageRequest(page, method, pathname, action) {
  const wait = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === method && url.pathname.endsWith(pathname);
  }, { timeout: 30000 });
  await action();
  const response = await wait;
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  assert(response.ok(), `${method} ${pathname} failed with ${response.status()}: ${body?.message || 'no response detail'}`);
  return { response, body };
}

class AcceptanceBlockedError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'AcceptanceBlockedError';
    this.details = details;
  }
}

async function runCheck(id, title, fn) {
  const started = new Date().toISOString();
  console.log(`\n[${id}] ${title}`);
  try {
    const details = await fn();
    report.checks.push({ id, title, result: 'PASS', startedAt: started, completedAt: new Date().toISOString(), details: details ?? null });
    console.log(`PASS ${id}`);
    return details ?? {};
  } catch (error) {
    const message = String(error?.stack || error).slice(0, 2500);
    const blocked = error instanceof AcceptanceBlockedError;
    report.checks.push({
      id,
      title,
      result: blocked ? 'BLOCKED' : 'FAIL',
      startedAt: started,
      completedAt: new Date().toISOString(),
      ...(blocked ? { reason: String(error.message || error), details: error.details } : { error: message }),
    });
    console.error(`${blocked ? 'BLOCKED' : 'FAIL'} ${id}: ${error?.message || error}`);
    return null;
  }
}

async function readFinanceFixtureAvailability() {
  assert(db, 'Database connection is not initialized');
  const result = await db.query(`
    SELECT
      (SELECT COUNT(*)::int FROM transfers) AS transfers,
      (SELECT COUNT(*)::int FROM wallet_accounts) AS wallets,
      (SELECT COUNT(*)::int FROM ledger_journals) AS journals,
      (SELECT COUNT(*)::int FROM ledger_lines) AS lines,
      (SELECT COUNT(*)::int FROM customers WHERE is_synthetic=true) AS synthetic_customers
  `);
  return result.rows[0];
}

async function main() {
  ensureSafeTargets();
  const health = await fetch(`${API_ROOT.replace(/\/api\/v1\/?$/, '')}/api/v1/health`).then((response) => response.json());
  assert.equal(health.status, 'ok', 'Disposable API health check failed');
  const dbHost = process.env.DB_HOST;
  db = new Client({
    host: dbHost,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionTimeoutMillis: 5000,
  });
  await db.connect();
  const dbCurrent = await db.query('SELECT current_database() AS name, inet_server_addr()::text AS address, inet_server_port() AS port');
  assert.equal(dbCurrent.rows[0].name, process.env.DB_NAME);
  assert.equal(Number(dbCurrent.rows[0].port), 5433);
  const dbAddress = String(dbCurrent.rows[0].address || '').replace(/\/\d+$/, '');
  assert(['127.0.0.1', '::1'].includes(dbAddress), `PostgreSQL server address is not loopback: ${dbAddress}`);
  report.database = { name: dbCurrent.rows[0].name, address: dbAddress, port: Number(dbCurrent.rows[0].port) };

  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/tmp/chromium',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  if (ONLY.has('support')) {
    await runCheck('S01', 'Support inbox read and S02 complaint detail, assignment, internal note', async () => {
      const session = await browserSession('CUSTOMER_SERVICE', 'support');
      const { page } = session;
      await navigate(page, 'support', 'support');
      await page.getByRole('heading', { name: 'Support inbox' }).waitFor({ state: 'visible' });
      const kpis = page.getByTestId('support-ticket-kpis');
      await kpis.waitFor({ state: 'visible' });
      const initialKpis = await kpis.innerText();
      assert.match(initialKpis, /Total/i);
      assert.match(initialKpis, /Open/i);
      await takeScreenshot(page, 'S01-support-inbox');

      await page.getByRole('button', { name: '+ New support ticket' }).click();
      const form = page.getByRole('form', { name: 'Create support ticket' });
      await form.getByLabel('Ticket subject').fill(`Arena 34 synthetic complaint ${runKey}`);
      await form.getByLabel('Ticket category').selectOption('OTHER');
      await form.getByLabel('Ticket priority').selectOption('MEDIUM');
      await form.getByLabel('Target customer UUID').fill('');
      await form.getByLabel('Ticket description').fill('Disposable acceptance-only complaint; no customer or agent linked, no message sent, no money movement.');
      const created = await pageRequest(page, 'POST', '/internal/support/tickets', () =>
        form.getByRole('button', { name: 'Create support ticket' }).click(),
      );
      assert(created.body?.id, 'Ticket create receipt did not contain an id');
      assert.equal(created.body.customerId ?? null, null, 'Safe support fixture must not link a customer');
      assert.equal(created.body.agentId ?? null, null, 'Safe support fixture must not link an agent');
      await page.getByRole('dialog', { name: 'Support ticket detail' }).waitFor({ state: 'visible' });

      const assignForm = page.getByRole('form', { name: 'Assign support ticket' });
      await assignForm.getByRole('button', { name: 'Assign to me' }).click();
      const assigned = await pageRequest(page, 'POST', `/internal/support/tickets/${created.body.id}/assign`, () =>
        assignForm.getByRole('button', { name: 'Assign Ticket' }).click(),
      );
      assert.equal(assigned.body?.status, 'IN_PROGRESS', 'Assigning an open ticket should move it to IN_PROGRESS');
      await page.getByTestId('assignee-name').waitFor({ state: 'visible' });

      const note = `Arena 34 internal-only acceptance note ${runKey}; not a customer reply.`;
      await page.getByLabel('Internal operator note').check();
      const noteForm = page.getByRole('form', { name: 'Add internal note' });
      await noteForm.getByLabel('Message').fill(note);
      await page.getByText('Visible to operators only', { exact: false }).waitFor({ state: 'visible' });
      const messageResult = await pageRequest(page, 'POST', `/internal/support/tickets/${created.body.id}/messages`, () =>
        noteForm.getByRole('button', { name: 'Send' }).click(),
      );
      assert.equal(messageResult.body?.isInternal, true, 'Message response did not retain internal visibility');
      await page.getByText(note, { exact: true }).waitFor({ state: 'visible' });
      await page.getByText('Internal', { exact: true }).first().waitFor({ state: 'visible' });
      const detailText = await page.getByRole('dialog', { name: 'Support ticket detail' }).innerText();
      assert.match(detailText, /IN_PROGRESS|OPEN/);
      await takeScreenshot(page, 'S02-support-ticket-internal-note');
      const result = { ticketId: created.body.id, reference: created.body.reference, messageId: messageResult.body?.id || null, status: created.body.status, initialKpis: initialKpis.replace(/\s+/g, ' ').trim() };
      await session.context.close();
      return result;
    });
  }

  if (ONLY.has('support-assignment')) {
    await runCheck('S03-assignment-only', 'Unlinked ticket assignment persists as IN_PROGRESS; no message sent', async () => {
      const session = await browserSession('CUSTOMER_SERVICE', 'support-assignment-only');
      const { page } = session;
      await navigate(page, 'support', 'support');
      await page.getByRole('heading', { name: 'Support inbox' }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '+ New support ticket' }).click();
      const form = page.getByRole('form', { name: 'Create support ticket' });
      const subject = `Arena 34 unlinked assignment fixture ${runKey}`;
      await form.getByLabel('Ticket subject').fill(subject);
      await form.getByLabel('Ticket category').selectOption('OTHER');
      await form.getByLabel('Ticket priority').selectOption('LOW');
      await form.getByLabel('Target customer UUID').fill('');
      await form.getByLabel('Ticket description').fill('Disposable unlinked assignment fixture. No customer, no message, no notification recipient.');
      const created = await pageRequest(page, 'POST', '/internal/support/tickets', () =>
        form.getByRole('button', { name: 'Create support ticket' }).click(),
      );
      assert(created.body?.id, 'Assignment ticket receipt did not include an id');
      assert.equal(created.body.customerId ?? null, null, 'Assignment fixture must not link a customer');
      assert.equal(created.body.agentId ?? null, null, 'Assignment fixture must start unassigned');
      const detail = page.getByRole('dialog', { name: 'Support ticket detail' });
      await detail.waitFor({ state: 'visible' });
      await detail.getByText('No messages on this ticket.', { exact: true }).waitFor({ state: 'visible' });
      const assignForm = page.getByRole('form', { name: 'Assign support ticket' });
      await assignForm.getByRole('button', { name: 'Assign to me' }).click();
      const assigned = await pageRequest(page, 'POST', `/internal/support/tickets/${created.body.id}/assign`, () =>
        assignForm.getByRole('button', { name: 'Assign Ticket' }).click(),
      );
      assert.equal(assigned.body?.status, 'IN_PROGRESS', 'Assignment should move an open ticket to IN_PROGRESS');
      await page.getByTestId('assignee-name').waitFor({ state: 'visible' });
      const persisted = await db.query(
        'SELECT id,reference,status,version,customer_id,agent_id,assigned_to FROM support_tickets WHERE id=$1 LIMIT 1',
        [created.body.id],
      );
      assert.equal(persisted.rows[0]?.status, 'IN_PROGRESS');
      assert.equal(persisted.rows[0]?.customer_id, null);
      assert.equal(persisted.rows[0]?.agent_id, null, 'Support-workforce assignment is distinct from customer-agent linkage');
      assert(persisted.rows[0]?.assigned_to, 'Assigned ticket did not persist a workforce operator');
      await takeScreenshot(page, 'S03-support-assignment-persisted-no-message');
      await session.context.close();
      return {
        ticketId: created.body.id,
        reference: created.body.reference,
        customerLinked: false,
        assigned: true,
        persistedStatus: persisted.rows[0].status,
        operatorAssignmentPersisted: true,
        messageCreated: false,
        customerVisibleMessageSent: false,
      };
    });
  }

  if (ONLY.has('support-assignment-recovery')) {
    await runCheck('S03-assignment-recovery', 'Read already-persisted unlinked assignment in a fresh support session; no assignment retry or message', async () => {
      const ticketId = argValue('--support-assignment-id', '');
      assert.match(ticketId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        'Pass the UUID of the unlinked ticket assigned by the incomplete assignment attempt');
      const persisted = await db.query(
        'SELECT id,reference,status,version,customer_id,agent_id,assigned_to FROM support_tickets WHERE id=$1 LIMIT 1',
        [ticketId],
      );
      const ticket = persisted.rows[0];
      assert(ticket, 'Previously assigned synthetic support ticket was not found');
      assert.equal(ticket.status, 'IN_PROGRESS');
      assert.equal(ticket.customer_id, null);
      assert.equal(ticket.agent_id, null);
      assert(ticket.assigned_to, 'Workforce assignment did not persist');
      const deliveries = await db.query(
        'SELECT COUNT(*)::int AS count FROM notification_deliveries WHERE aggregate_id=$1',
        [ticketId],
      );
      assert.equal(Number(deliveries.rows[0]?.count), 0, 'Unlinked fixture must not create an outbound delivery');

      const session = await browserSession('CUSTOMER_SERVICE', 'support-assignment-fresh-context-recovery');
      await navigate(session.page, 'support', 'support');
      await session.page.getByLabel('Search tickets').fill(ticket.reference);
      await session.page.getByRole('button', { name: 'Search', exact: true }).click();
      const row = session.page.getByRole('row').filter({ hasText: ticket.reference });
      await row.waitFor({ state: 'visible' });
      await row.getByRole('button', { name: 'View', exact: true }).click();
      const detail = session.page.getByRole('dialog', { name: 'Support ticket detail' });
      await detail.waitFor({ state: 'visible' });
      await session.page.getByTestId('assignee-name').waitFor({ state: 'visible' });
      await detail.getByText('No messages on this ticket.', { exact: true }).waitFor({ state: 'visible' });
      await takeScreenshot(session.page, 'S03-support-assignment-fresh-context-no-message');
      await session.context.close();
      return {
        ticketId,
        reference: ticket.reference,
        status: ticket.status,
        customerLinked: false,
        agentLinked: false,
        workforceAssignmentPersisted: true,
        reopenedInFreshContext: true,
        messageCountObserved: 0,
        outboundDeliveryCount: Number(deliveries.rows[0]?.count),
        assignmentRetried: false,
      };
    });
  }

  if (ONLY.has('support-lifecycle')) {
    await runCheck('S08-S10', 'Unlinked support ticket resolve, persisted refusal and fresh-context reopen; no messages sent', async () => {
      const maker = await browserSession('CUSTOMER_SERVICE', 'support-resolution-maker');
      const { page } = maker;
      await navigate(page, 'support', 'support');
      await page.getByRole('heading', { name: 'Support inbox' }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: '+ New support ticket' }).click();
      const form = page.getByRole('form', { name: 'Create support ticket' });
      const subject = `Arena 34 unlinked resolution fixture ${runKey}`;
      await form.getByLabel('Ticket subject').fill(subject);
      await form.getByLabel('Ticket category').selectOption('OTHER');
      await form.getByLabel('Ticket priority').selectOption('LOW');
      await form.getByLabel('Target customer UUID').fill('');
      await form.getByLabel('Ticket description').fill('Disposable unlinked status-flow fixture. No customer, no agent, no message or notification recipient.');
      const created = await pageRequest(page, 'POST', '/internal/support/tickets', () =>
        form.getByRole('button', { name: 'Create support ticket' }).click(),
      );
      assert(created.body?.id, 'Unlinked ticket receipt did not include an id');
      assert.equal(created.body.customerId ?? null, null, 'Support lifecycle fixture must not link a customer');
      assert.equal(created.body.agentId ?? null, null, 'Support lifecycle fixture must not link an agent');
      const reference = created.body.reference;
      const detail = page.getByRole('dialog', { name: 'Support ticket detail' });
      await detail.waitFor({ state: 'visible' });
      await detail.getByText('No messages on this ticket.', { exact: true }).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'S08-support-resolution-before');

      const resolved = await pageRequest(page, 'POST', `/internal/support/tickets/${created.body.id}/status`, () =>
        detail.getByRole('button', { name: 'Resolve', exact: true }).click(),
      );
      assert.equal(resolved.body?.status, 'RESOLVED');
      await detail.getByText(/Status:\s*RESOLVED/).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'S09-support-resolution-receipt');
      await maker.context.close();

      const persisted = await db.query(
        `SELECT id,reference,status,version,customer_id,agent_id,resolved_at
           FROM support_tickets WHERE id=$1 LIMIT 1`,
        [created.body.id],
      );
      assert.equal(persisted.rows[0]?.status, 'RESOLVED', 'Resolved ticket state was not persisted');
      assert.equal(persisted.rows[0]?.customer_id, null);
      assert.equal(persisted.rows[0]?.agent_id, null);
      assert(persisted.rows[0]?.resolved_at, 'Resolved timestamp was not persisted');

      const refusedReopen = await apiCall(
        'CUSTOMER_SERVICE',
        'POST',
        `/internal/support/tickets/${created.body.id}/status`,
        { status: 'OPEN', version: Number(resolved.body.version) },
        [409],
      );
      assert.equal(refusedReopen.status, 409, 'Server should refuse RESOLVED → OPEN without a supported transition');
      assert.match(String(refusedReopen.body?.message || ''), /Invalid support ticket transition/i);
      const unchanged = await db.query(
        'SELECT status,version FROM support_tickets WHERE id=$1 LIMIT 1',
        [created.body.id],
      );
      assert.equal(unchanged.rows[0]?.status, 'RESOLVED', 'Refused reopen changed the ticket');
      assert.equal(Number(unchanged.rows[0]?.version), Number(persisted.rows[0]?.version));

      const reopener = await browserSession('CUSTOMER_SERVICE', 'support-resolution-reopen');
      await navigate(reopener.page, 'support', 'support');
      await reopener.page.getByLabel('Search tickets').fill(reference);
      await reopener.page.getByRole('button', { name: 'Search', exact: true }).click();
      const reopenedRow = reopener.page.getByRole('row').filter({ hasText: reference });
      await reopenedRow.waitFor({ state: 'visible' });
      await reopenedRow.getByRole('button', { name: 'View', exact: true }).click();
      const reopenedDetail = reopener.page.getByRole('dialog', { name: 'Support ticket detail' });
      await reopenedDetail.waitFor({ state: 'visible' });
      await reopenedDetail.getByText(/Status:\s*RESOLVED/).waitFor({ state: 'visible' });
      await reopenedDetail.getByText('No messages on this ticket.', { exact: true }).waitFor({ state: 'visible' });
      assert.equal(await reopenedDetail.getByRole('button', { name: 'Assign Ticket', exact: true }).isDisabled(), true,
        'Resolved ticket must not offer a reassignment write');
      await takeScreenshot(reopener.page, 'S10-support-resolution-reopened');
      await reopener.context.close();
      return {
        ticketId: created.body.id,
        reference,
        customerId: null,
        agentId: null,
        status: persisted.rows[0].status,
        statusVersion: Number(persisted.rows[0].version),
        refusedReopenStatus: refusedReopen.status,
        persistedAfterRefusal: unchanged.rows[0].status,
        reopenedFreshContext: true,
        messagesCreated: 0,
        notificationRecipient: null,
      };
    });
  }

  if (ONLY.has('support-lifecycle-recovery')) {
    await runCheck('S08-S10-recovery', 'Verify already-resolved unlinked ticket, refused reopen and fresh-session read; no second resolution write', async () => {
      const ticketId = argValue('--support-ticket-id', '');
      assert.match(ticketId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        'Pass the UUID of the synthetic ticket created by the incomplete lifecycle attempt');
      const persisted = await db.query(
        `SELECT id,reference,status,version,customer_id,agent_id,resolved_at
           FROM support_tickets WHERE id=$1 LIMIT 1`,
        [ticketId],
      );
      const ticket = persisted.rows[0];
      assert(ticket, 'Previously created lifecycle ticket was not found');
      assert.equal(ticket.status, 'RESOLVED');
      assert.equal(ticket.customer_id, null);
      assert.equal(ticket.agent_id, null);
      assert(ticket.resolved_at, 'Resolved timestamp was not persisted');

      const refusedReopen = await apiCall(
        'CUSTOMER_SERVICE',
        'POST',
        `/internal/support/tickets/${ticketId}/status`,
        { status: 'OPEN', version: Number(ticket.version) },
        [409],
      );
      assert.equal(refusedReopen.status, 409);
      assert.match(String(refusedReopen.body?.message || ''), /Invalid support ticket transition/i);
      const unchanged = await db.query(
        'SELECT status,version FROM support_tickets WHERE id=$1 LIMIT 1',
        [ticketId],
      );
      assert.equal(unchanged.rows[0]?.status, 'RESOLVED');
      assert.equal(Number(unchanged.rows[0]?.version), Number(ticket.version));

      const reopener = await browserSession('CUSTOMER_SERVICE', 'support-resolution-fresh-context-recovery');
      await navigate(reopener.page, 'support', 'support');
      await reopener.page.getByLabel('Search tickets').fill(ticket.reference);
      await reopener.page.getByRole('button', { name: 'Search', exact: true }).click();
      const row = reopener.page.getByRole('row').filter({ hasText: ticket.reference });
      await row.waitFor({ state: 'visible' });
      await row.getByRole('button', { name: 'View', exact: true }).click();
      const detail = reopener.page.getByRole('dialog', { name: 'Support ticket detail' });
      await detail.waitFor({ state: 'visible' });
      await detail.getByText(/Status:\s*RESOLVED/).waitFor({ state: 'visible' });
      await detail.getByText('No messages on this ticket.', { exact: true }).waitFor({ state: 'visible' });
      assert.equal(await detail.getByRole('button', { name: 'Assign Ticket', exact: true }).isDisabled(), true);
      await takeScreenshot(reopener.page, 'S10-support-resolution-fresh-context-recovery');
      await reopener.context.close();
      return {
        ticketId,
        reference: ticket.reference,
        persistedStatus: ticket.status,
        versionUnchangedAfterRefusal: Number(unchanged.rows[0]?.version) === Number(ticket.version),
        refusedReopenStatus: refusedReopen.status,
        reopenedInFreshContext: true,
        customerLinked: false,
        agentLinked: false,
        messageCountObserved: 0,
        secondResolutionWriteAttempted: false,
      };
    });
  }

  if (ONLY.has('kyc')) {
    await runCheck('K01-K03', 'KYC customer review, policy-dependent approval boundary, manual-hold decision and persisted receipt', async () => {
      const session = await browserSession('SUPER_ADMIN', 'kyc');
      const { page } = session;
      await navigate(page, 'compliance', 'kycQueue');
      await page.getByTestId('operational-kyc-queue-panel').waitFor({ state: 'visible' });
      const kpis = await page.getByTestId('operational-kyc-kpis').innerText();
      assert.match(kpis, /Pending|Actionable/i);
      await takeScreenshot(page, 'K01-kyc-queue');

      const targetId = '22222222-2222-4222-8222-222222222205';
      await page.getByLabel('Operational KYC status filter').selectOption('ALL');
      await page.getByRole('button', { name: `Review customer ${targetId}` }).waitFor({ state: 'visible' });
      await page.getByRole('button', { name: `Review customer ${targetId}` }).click();
      const decisionForm = page.locator('form.compliance-workspace__decision');
      await decisionForm.waitFor({ state: 'visible' });
      const approvalGuidance = page.locator('#kyc-approval-guidance');
      await approvalGuidance.waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Load KYC evidence dossier' }).click();
      await page.locator('[data-testid="kyc-evidence-dossier"]').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await page.waitForFunction(
        () => /policy/i.test(document.querySelector('#kyc-approval-guidance')?.textContent || ''),
        null,
        { timeout: 20000 },
      );
      const initialGuidance = await approvalGuidance.innerText();
      assert.match(initialGuidance, /Approval unavailable/i);
      assert.match(initialGuidance, /policy/i);
      await takeScreenshot(page, 'K01-kyc-customer-review');

      const targetSafety = await db.query(
        'SELECT id,is_synthetic FROM customers WHERE id=$1 LIMIT 1',
        [targetId],
      );
      if (targetSafety.rows[0]?.is_synthetic !== true) {
        throw new AcceptanceBlockedError(
          'K03 manual-review write not submitted: the selected customer is not explicitly marked synthetic, and the disposable database has no approved synthetic customer fixture.',
          { completedReadChecks: ['K01 queue and customer review', 'K02 policy/evidence approval boundary'], customerRecordMutated: false },
        );
      }
      const levelSelector = decisionForm.locator('select').nth(0);
      assert.equal(await levelSelector.isDisabled(), true, 'KYC level is derived from trusted evidence and must not be operator-selected');
      await decisionForm.locator('select').nth(1).selectOption('PENDING');
      await decisionForm.getByLabel('Assessment reason (optional)').fill('MANUAL_REVIEW');
      const assessment = await pageRequest(page, 'POST', `/customers/${targetId}/kyc-assessment`, async () => {
        await decisionForm.getByRole('button', { name: 'Submit Assessment' }).click();
        await page.getByRole('heading', { name: 'Confirm KYC decision?' }).waitFor({ state: 'visible' });
        await page.getByRole('button', { name: 'Confirm KYC decision', exact: true }).click();
      });
      assert.equal(assessment.body?.customerId, targetId);
      assert.equal(assessment.body?.status, 'PENDING');
      assert.equal(assessment.body?.level, 'NONE');
      await page.getByText('KYC assessment submitted.', { exact: false }).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'K02-kyc-manual-review-receipt');
      const dbAttempt = await db.query(
        `SELECT id,kyc_status AS status,kyc_level AS level,reason
           FROM customer_kyc_assessments
          WHERE customer_id=$1 AND is_current=true ORDER BY created_at DESC LIMIT 1`, [targetId],
      );
      assert.equal(dbAttempt.rows[0]?.status, 'PENDING', 'Persisted KYC assessment is not PENDING');
      assert.equal(dbAttempt.rows[0]?.level, 'NONE');
      assert.equal(dbAttempt.rows[0]?.reason, 'MANUAL_REVIEW');

      await navigate(page, 'compliance', 'kycTierPolicies');
      await page.getByRole('heading', { name: 'KYC tier policies' }).waitFor({ state: 'visible' });
      const policyText = await page.locator('[data-testid="main-content"]').innerText();
      assert.match(policyText, /Policy head version 0|No tier-policy proposals/i);
      await takeScreenshot(page, 'K08-tier-policy-unconfigured');
      const result = { customerId: targetId, assessmentId: assessment.body.id || null, decision: `${assessment.body.status}/${assessment.body.level}`, approvalBoundary: initialGuidance.replace(/\s+/g, ' ').trim(), policyVersion: 0 };
      await session.context.close();
      return result;
    });
  }

  if (ONLY.has('kyc-config')) {
    await runCheck('K07-K10', 'KYC provider and tier-policy configuration read; preserve unconfigured and no-invented-policy boundaries', async () => {
      const session = await browserSession('SUPER_ADMIN', 'kyc-configuration-read-only');
      const { page } = session;
      const requestsBefore = report.requests.length;
      await navigate(page, 'compliance', 'kycProviders');
      await page.getByRole('heading', { name: 'KYC provider management' }).waitFor({ state: 'visible' });
      const providerText = await page.locator('[data-testid="main-content"]').innerText();
      assert.match(providerText, /Routing approval is not provider readiness/i);
      assert.match(providerText, /Synthetic responses are not identity evidence/i);
      await takeScreenshot(page, 'K07-K10-provider-readiness-read-only');

      await navigate(page, 'compliance', 'kycTierPolicies');
      await page.getByRole('heading', { name: 'KYC tier policies' }).waitFor({ state: 'visible' });
      const policyText = await page.locator('[data-testid="main-content"]').innerText();
      assert.match(policyText, /Policy head version 0/i);
      assert.match(policyText, /No policy version is published/i);
      assert.match(policyText, /No tier-policy proposals/i);
      await takeScreenshot(page, 'K08-K09-tier-policy-unconfigured-read-only');
      const unexpectedWrites = report.requests.slice(requestsBefore).filter(
        (request) => request.source === 'browser' && request.method !== 'GET',
      );
      assert.equal(unexpectedWrites.length, 0, 'Configuration inspection must not propose, approve, or activate a provider');
      await session.context.close();
      return {
        role: 'SUPER_ADMIN',
        policyHeadVersion: 0,
        publishedPolicy: false,
        proposalSubmitted: false,
        providerActivated: false,
        providerCredentialsExposedInUi: false,
        writeRequests: unexpectedWrites.length,
      };
    });
  }

  if (ONLY.has('cases')) {
    await runCheck('K04-K05', 'Compliance queue and investigation drawer read; verify single comment surface without posting', async () => {
      const compliance = await browserSession('COMPLIANCE', 'compliance-cases-read');
      const { page } = compliance;
      await navigate(page, 'compliance', 'complianceCases');
      const caseNumber = 'cc-ops-aml-0001';
      const inspect = page.getByRole('button', { name: `Inspect queue case ${caseNumber}` });
      await inspect.waitFor({ state: 'visible', timeout: 30000 });
      await takeScreenshot(page, 'K04-compliance-case-queue');
      await inspect.click();
      const drawer = page.getByRole('dialog');
      await drawer.waitFor({ state: 'visible' });
      const commentHeadings = drawer.getByRole('heading', { name: /Investigation comments/ });
      await commentHeadings.waitFor({ state: 'visible' });
      const commentPanelCount = await commentHeadings.count();
      assert.equal(commentPanelCount, 1, 'Investigation comments must render once');
      await drawer.getByRole('heading', { name: /Immutable case history/ }).waitFor({ state: 'visible' });
      const commentForm = drawer.getByRole('form', { name: 'Add investigation comment' });
      assert.equal(await commentForm.count(), 1, 'At most one comment composer may be rendered');
      // The drawer and queue are read for acceptance; no comment/evidence/status/assignment write is sent.
      const caseRow = await db.query(
        'SELECT id,case_number FROM customer_compliance_cases WHERE case_number=$1 LIMIT 1',
        [caseNumber],
      );
      assert.equal(caseRow.rows[0]?.case_number, caseNumber);
      await takeScreenshot(page, 'K05-compliance-case-investigation-read-only');
      await compliance.context.close();
      return { caseNumber, caseId: caseRow.rows[0]?.id, commentPanelCount, mutationSent: false };
    });

    await runCheck('K06', 'Risk/Fraud role reads and inspects the FRAUD-only case queue', async () => {
      const risk = await browserSession('RISK_FRAUD', 'fraud-cases-read');
      await navigate(risk.page, 'compliance', 'fraudCases');
      const fraudCase = 'cc-ops-frd-0004';
      const investigate = risk.page.getByRole('button', { name: `Investigate fraud case ${fraudCase}` });
      await investigate.waitFor({ state: 'visible', timeout: 30000 });
      await investigate.click();
      const drawer = risk.page.getByRole('dialog');
      await drawer.waitFor({ state: 'visible' });
      const riskText = await drawer.innerText();
      assert.match(riskText, /FRAUD|ESCALATED|UNDER_REVIEW/i);
      await takeScreenshot(risk.page, 'K06-fraud-case-investigation-read-only');
      await risk.context.close();
      return { fraudCase, role: 'RISK_FRAUD', mutationSent: false, scopedCategory: 'FRAUD' };
    });
  }

  if (ONLY.has('institutions')) {
    await runCheck('I01-I05', 'Institution directory and synthetic registration with no operational authority; persisted and reopened', async () => {
      const superAdmin = await browserSession('SUPER_ADMIN', 'institution-directory-and-registration');
      const { page } = superAdmin;
      await navigate(page, 'institutions', 'institutions');
      await page.getByRole('heading', { name: 'Institution directory' }).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'I01-institution-directory');

      await page.getByRole('button', { name: 'Register institution' }).click();
      const ref = `A34-${runKey}`;
      const code = `A34${runKey.slice(-7).toUpperCase()}`;
      await page.locator('#inst-reference').fill(ref);
      await page.locator('#inst-code').fill(code);
      await page.locator('#inst-legal-name').fill(`Arena 34 Disposable Synthetic Institution ${runKey}`);
      await page.locator('#inst-display-name').fill(`Arena 34 Acceptance Fixture ${runKey}`);
      await page.locator('#inst-type').selectOption('PARTNER');
      await page.locator('#inst-regulator').fill('Synthetic test data — not verified');
      await page.locator('#inst-licence').fill(`NOT-A-LICENCE-${runKey}`);
      const registered = await pageRequest(page, 'POST', '/internal/institutions', () =>
        page.getByRole('button', { name: 'Register', exact: true }).click(),
      );
      assert(registered.body?.id, 'Institution registration receipt did not include an id');
      assert.equal(registered.body.status, 'REGISTERED');
      assert.equal(registered.body.operationalAuthority, false);
      const institutionId = registered.body.id;
      await page.getByText('Registered — no financial authority yet', { exact: false }).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'I05-institution-registered-no-authority');
      await superAdmin.context.close();

      const persisted = await db.query(
        'SELECT id,reference,status FROM financial_institutions WHERE id=$1 LIMIT 1',
        [institutionId],
      );
      assert.equal(persisted.rows[0]?.reference, ref, 'Institution registration did not persist');
      assert.equal(persisted.rows[0]?.status, 'REGISTERED');

      const reopener = await browserSession('SUPER_ADMIN', 'institution-registration-reopen');
      await navigate(reopener.page, 'institutions', 'institutions');
      const reopenedRow = reopener.page.getByRole('row').filter({ hasText: ref });
      await reopenedRow.waitFor({ state: 'visible' });
      await reopenedRow.getByRole('button', { name: 'Open' }).click();
      await reopener.page.getByText('Registered — no financial authority yet', { exact: false }).waitFor({ state: 'visible' });
      await takeScreenshot(reopener.page, 'I05-institution-registered-reopened');
      await reopener.context.close();

      // Scope refusal is read-only; no workforce assignment is created for OPERATIONS.
      const operations = await browserSession('OPERATIONS', 'institution-unassigned-scope');
      await navigate(operations.page, 'institutions', 'institutions');
      await operations.page.getByRole('heading', { name: 'Institution directory' }).waitFor({ state: 'visible' });
      const outOfScopeRow = operations.page.getByRole('row').filter({ hasText: ref });
      assert.equal(await outOfScopeRow.count(), 0, 'Unassigned OPERATIONS session must not see the registered institution');
      await takeScreenshot(operations.page, 'I01-institution-unassigned-scope');
      await operations.context.close();

      return {
        institutionId,
        reference: ref,
        registeredStatus: registered.body.status,
        operationalAuthority: registered.body.operationalAuthority,
        persistedAndReopened: true,
        unassignedOperationsVisible: false,
        workforceScopeGrantAttempted: false,
      };
    });

    await runCheck('I02-I04', 'Lifecycle and affiliation execution withheld without workforce scope grant', async () => {
      throw new AcceptanceBlockedError(
        'I02-I04 are intentionally not executed: the disposable fixture has no active institution workforce assignment, and this task explicitly forbids grants. Maker/checker lifecycle and affiliation writes therefore remain scope-blocked.',
        { workforceScopeGrantAttempted: false, institutionLifecycleWrite: false, affiliationWrite: false, operationalAuthorityGranted: false },
      );
    });
  }

  if (ONLY.has('institutions-reopen')) {
    await runCheck('I01-I05-recovery', 'Read persisted synthetic registration and reopen it without another registration write or authority grant', async () => {
      const institutionId = argValue('--institution-id', '');
      assert.match(institutionId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        'Pass the UUID of the synthetic institution created by the incomplete registration attempt');
      const persisted = await db.query(
        'SELECT id,reference,status,institution_type FROM financial_institutions WHERE id=$1 LIMIT 1',
        [institutionId],
      );
      const institution = persisted.rows[0];
      assert(institution, 'Previously registered synthetic institution was not found');
      assert.equal(institution.status, 'REGISTERED');
      assert.equal(institution.institution_type, 'PARTNER');

      const superAdmin = await browserSession('SUPER_ADMIN', 'institution-registration-fresh-context-recovery');
      await navigate(superAdmin.page, 'institutions', 'institutions');
      await superAdmin.page.getByRole('heading', { name: 'Institution directory' }).waitFor({ state: 'visible' });
      const row = superAdmin.page.getByRole('row').filter({ hasText: institution.reference });
      await row.waitFor({ state: 'visible' });
      await row.getByRole('button', { name: 'Open' }).click();
      await superAdmin.page.getByRole('tab', { name: 'Lifecycle & approvals' }).click();
      const guidance = superAdmin.page.getByTestId('institution-lifecycle-guidance');
      await guidance.waitFor({ state: 'visible' });
      const guidanceText = await guidance.innerText();
      assert.match(guidanceText, /Registered only\. No financial authority and no operational surface\./i);
      assert.match(guidanceText, /Financial authority:\s*not held/i);
      await takeScreenshot(superAdmin.page, 'I05-institution-registration-fresh-context-recovery');
      await superAdmin.context.close();

      const operationsRead = await apiCall('OPERATIONS', 'GET', '/internal/institutions', undefined, [200, 403]);
      const operationsPayload = JSON.stringify(operationsRead.body ?? null);
      assert(!operationsPayload.includes(institutionId), 'Unassigned OPERATIONS scope must not receive the registered institution');
      assert(!operationsPayload.includes(institution.reference), 'Unassigned OPERATIONS scope must not receive the registered institution reference');
      return {
        institutionId,
        reference: institution.reference,
        databaseStatus: institution.status,
        databaseType: institution.institution_type,
        reopenedInFreshContext: true,
        financialAuthorityText: 'not held',
        operationsListStatus: operationsRead.status,
        operationsReceivedInstitution: false,
        workforceScopeGrantAttempted: false,
        lifecycleWriteAttempted: false,
        affiliationWriteAttempted: false,
      };
    });
  }

  if (ONLY.has('finance')) {
    await runCheck('F01-F02-read-only', 'FINANCE_AUDITOR empty-history state and exact unknown-trace refusal; no fixture writes', async () => {
      const availability = await readFinanceFixtureAvailability();
      const auditor = await browserSession('FINANCE_AUDITOR', 'transaction-history-read-only');
      const { page } = auditor;
      await navigate(page, 'money', 'transfers');
      await page.getByRole('heading', { name: 'Transaction History' }).waitFor({ state: 'visible' });
      const missingReference = `A34-READONLY-NO-RECORD-${runKey}`;
      await page.getByPlaceholder('Enter a transaction reference').fill(missingReference);
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await page.getByText('No matching transactions', { exact: true }).waitFor({ state: 'visible' });
      await takeScreenshot(page, 'F02-history-no-match-read-only');

      const traceTab = page.getByRole('tab', { name: 'Transaction trace' });
      await traceTab.waitFor({ state: 'visible' });
      await traceTab.click();
      const missingTransactionId = crypto.randomUUID();
      await page.getByLabel('Transaction ID (UUID)').fill(missingTransactionId);
      const responsePromise = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return response.request().method() === 'GET' && url.pathname.endsWith(`/transfers/${missingTransactionId}`);
      }, { timeout: 30000 });
      await page.getByRole('button', { name: 'Inspect known transaction' }).click();
      const traceResponse = await responsePromise;
      assert.equal(traceResponse.status(), 404, 'Unknown read-only trace should be refused as not found');
      await page.getByRole('alert').filter({ hasText: /not found|transaction/i }).last().waitFor({ state: 'visible' });
      await takeScreenshot(page, 'F01-unknown-transaction-read-only');
      await auditor.context.close();
      return {
        role: 'FINANCE_AUDITOR',
        readOnly: true,
        history: 'successful exact-reference read returned no matching transaction',
        traceMissingRecordStatus: traceResponse.status(),
        financeFixtureAvailability: availability,
        financeFixtureWriteAttempted: false,
        nonGetBusinessRequests: report.requests.filter((request) => request.actor === 'FINANCE_AUDITOR:transaction-history-read-only' && request.method !== 'GET').length,
      };
    });
  }

  for (const session of apiSessions.values()) {
    // Explicitly drop only ephemeral authentication sessions. No business records are removed.
    await fetch(`${API_ROOT}/internal/a2/workforce/sessions/${session.principal.sessionId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'Arena 34 disposable acceptance session cleanup' }),
    }).catch(() => {});
  }
  report.completedAt = new Date().toISOString();
  report.summary = {
    passed: report.checks.filter((check) => check.result === 'PASS').length,
    blocked: report.checks.filter((check) => check.result === 'BLOCKED').length,
    failed: report.checks.filter((check) => check.result === 'FAIL').length,
    screenshots: report.screenshots.length,
    requests: report.requests.length,
  };
  report.notes.push(
    'All acceptance writes target the disposable local stack. Existing queue reads may include pre-seeded operational fixtures. No live-provider calls, customer-visible messages, workforce-scope grants, or provider activations are performed by this harness.',
    'No KYC assessment decision was submitted in the read-only/policy checks. K03 is blocked until a customer explicitly marked is_synthetic=true exists; no real-customer assessment was attempted.',
    'No finance fixture was seeded. The current disposable database has no approved synthetic transaction subjects; F01/F02 were checked with an empty exact-reference read and a read-only 404 for a generated unknown UUID. No funds moved.',
  );
  fs.writeFileSync(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nEvidence: ${path.join(outputDir, 'report.json')}`);
  console.log(JSON.stringify(report.summary, null, 2));
  if (report.summary.failed) process.exitCode = 1;
}

main()
  .catch((error) => {
    report.fatalError = String(error?.stack || error).slice(0, 3500);
    report.completedAt = new Date().toISOString();
    report.summary = { passed: report.checks.filter((check) => check.result === 'PASS').length, blocked: report.checks.filter((check) => check.result === 'BLOCKED').length, failed: report.checks.filter((check) => check.result === 'FAIL').length + 1 };
    fs.writeFileSync(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.error('ARENA34 ACCEPTANCE FAILED:', error?.message || error);
    console.error(`Evidence: ${path.join(outputDir, 'report.json')}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
    if (db) await db.end().catch(() => {});
  });
