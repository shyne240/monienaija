#!/usr/bin/env node
/*
 * Arena24 shell integration checks (read-only), run after the Arena34 lane merge.
 *
 * Modes:
 *   filters   Institution directory search/status survive a round-trip through an institution
 *             workspace (COMPLIANCE role).
 *   roles     Protected navigation items visible per role (real backend, no fixtures).
 *   focus     Forward (Tab) and reverse (Shift+Tab) keyboard focus, plus programmatic focus of each
 *             workspace control after scrolling to the bottom: is any page content hidden under the
 *             sticky command bar / compact top bar? (CUSTOMER_SERVICE, Support Inbox.)
 *   views     Opens one nav item (argument 6), records page overflow, out-of-viewport elements outside
            local scrollers, and saves a screenshot. Read-only.
  table     Support queue wide table stays in its local scroll region; document width == viewport;
 *             row action controls are focusable.
 *   compact   Compact drawer opens, Escape closes it and returns focus to the menu toggle; an
 *             authorised item closes it and navigates.
 *
 * Evidence boundary: login, navigation and role gates use the REAL local backend. Support ticket
 * and institution LIST/DETAIL GET responses are route-intercepted SYNTHETIC FIXTURES (the disposable
 * database holds no such rows). Every fixture response is counted and labelled. Every non-GET API
 * request except the local-admin login POST is aborted and recorded; the run must show zero
 * observed writes.
 *
 * Credentials are read at runtime from MN_<ROLE>_PASSWORD or the local-dev seed module. None is
 * written to disk. Target must be loopback.
 *
 * Usage: node scripts/arena24-shell-integration-checks.cjs <mode> <ROLE> <width> [height] [outDir]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MODES = ['filters', 'roles', 'focus', 'table', 'compact', 'views', 'direct'];
const NAV_ARG = process.argv[7] || 'Support Inbox';
const [mode, role, widthArg, heightArg, outArg] = process.argv.slice(2);
function fail(msg) {
  console.error(msg);
  process.exit(2);
}
if (!MODES.includes(mode)) fail(`Usage: node scripts/arena24-shell-integration-checks.cjs <${MODES.join('|')}> <ROLE> <width> [height] [outDir]`);
if (!role || !/^[A-Z_]+$/.test(role)) fail('Role must be an uppercase role name, e.g. CUSTOMER_SERVICE.');
const width = Number(widthArg || 1440);
const height = Number(heightArg || 800);

const BASE = process.env.ARENA24_WEB_URL || 'http://127.0.0.1:5173/';
const LOCAL = new URL(BASE);
if (!['127.0.0.1', 'localhost', '::1'].includes(LOCAL.hostname)) fail('Web target must be loopback.');

const { chromium } = require('playwright');
const seed = require('./local-dev-seed-11-roles.js');

const LOGIN_PATH = '/api/v1/internal/a2/workforce/local-admin-sessions';
const OUT_DIR = path.resolve(
  outArg || path.join(__dirname, '..', 'docs/integration/evidence/arena24-package-round2/shell-integration-a34'),
);
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---- Synthetic fixtures (labelled; no real identifiers) -------------------------------------
const FIXTURE_TICKETS = Array.from({ length: 6 }, (_, i) => ({
  id: `fixture-ticket-${i + 1}`,
  reference: `FX-T-${100 + i}`,
  category: 'GENERAL',
  status: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'OPEN', 'RESOLVED', 'OPEN'][i],
  priority: i % 2 ? 'HIGH' : 'NORMAL',
  subject: `Synthetic fixture ticket ${i + 1}`,
  description: 'Synthetic fixture row for shell layout checks.',
  customerId: null,
  agentId: null,
  assignedTo: null,
  assignedToName: null,
  assigneeState: 'UNASSIGNED',
  createdAt: '2026-12-10T09:00:00.000Z',
  updatedAt: '2026-12-10T09:00:00.000Z',
  version: 1,
}));
const FIXTURE_INSTITUTIONS = [
  ['FX-INST-A', 'Fixture Alpha Bank', 'APPROVED'],
  ['FX-INST-B', 'Fixture Beta Microfinance', 'REGISTERED'],
  ['FX-INST-C', 'Fixture Gamma Switch', 'SUSPENDED'],
  ['FX-INST-D', 'Fixture Delta Cooperative', 'APPROVED'],
].map(([code, name, status], i) => ({
  id: `fixture-institution-${i + 1}`,
  reference: code,
  code,
  legalName: `${name} Limited`,
  displayName: name,
  institutionType: 'BANK',
  regulatorName: null,
  licenceReference: null,
  evidenceReference: null,
  evidenceDigest: null,
  status,
  statusReason: null,
  operationalAuthority: status === 'APPROVED',
  operationalApprovedAt: null,
  suspendedAt: null,
  closedAt: null,
  version: 1,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
}));

function fixtureFor(method, p) {
  if (method !== 'GET') return null;
  if (p === '/api/v1/internal/support/tickets') {
    return { items: FIXTURE_TICKETS, pagination: { total: FIXTURE_TICKETS.length }, counts: {} };
  }
  if (p.startsWith('/api/v1/internal/support/tickets/') && !p.endsWith('/messages')) {
    const t = FIXTURE_TICKETS.find((x) => p.endsWith(x.id));
    if (t) return t;
  }
  if (p.startsWith('/api/v1/internal/support/tickets/') && p.endsWith('/messages')) return [];
  if (p === '/api/v1/internal/support/assignable-staff') return [];
  if (p === '/api/v1/internal/institutions') return FIXTURE_INSTITUTIONS;
  if (p === '/api/v1/internal/institutions/attribution-gaps' || p === '/api/v1/internal/institutions/attribution-gaps/summary') return [];
  if (p.startsWith('/api/v1/internal/institutions/fixture-institution-')) {
    const id = p.split('/').pop();
    return FIXTURE_INSTITUTIONS.find((x) => x.id === id) || null;
  }
  return null;
}

// ---- Session -----------------------------------------------------------------------------------
const password = process.env[`MN_${role}_PASSWORD`] || seed.passwordFor(role);
if (!password) fail(`No password available for ${role}.`);
const email = seed.emailFor(role);

const report = {
  mode,
  role,
  width,
  height,
  webTarget: BASE,
  startedAt: new Date().toISOString(),
  fixtureSource: 'route-intercepted synthetic GET responses (support tickets, institutions); real backend otherwise',
  fixtureResponses: {},
  blockedWrites: [],
  observedWrites: [],
  checks: [],
  results: {},
};
function check(name, ok, detail) {
  report.checks.push({ name, ok: !!ok, ...(detail !== undefined ? { detail } : {}) });
}

async function launch() {
  const opts = { args: ['--no-sandbox'] };
  if (process.env.BROWSER_EXECUTABLE_PATH) opts.executablePath = process.env.BROWSER_EXECUTABLE_PATH;
  if (process.env.BROWSER_LIBRARY_PATH) opts.env = { ...process.env, LD_LIBRARY_PATH: process.env.BROWSER_LIBRARY_PATH };
  const browser = await chromium.launch(opts);
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method !== 'GET' && !(method === 'POST' && url.pathname === LOGIN_PATH)) {
      report.blockedWrites.push(`${method} ${url.pathname}`);
      return route.abort();
    }
    const body = fixtureFor(method, url.pathname);
    if (body !== null) {
      report.fixtureResponses[url.pathname.replace(/\/fixture-[a-z-]+-\d+/, '/:id')] =
        (report.fixtureResponses[url.pathname.replace(/\/fixture-[a-z-]+-\d+/, '/:id')] || 0) + 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    return route.continue();
  });
  page.on('response', (r) => {
    const m = r.request().method();
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(m) && r.url().includes('/api/v1/') && !r.url().endsWith(LOGIN_PATH)) {
      report.observedWrites.push(`${m} ${new URL(r.url()).pathname} -> ${r.status()}`);
    }
  });
  return { browser, page };
}

async function login(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', email);
  await page.fill('#admin-login-password', password);
  await page.click('button[type="submit"]');
  // Attached, not visible: the desktop sidebar is hidden at compact widths and the toggle is hidden at desktop.
  await page.waitForFunction(() => !!document.querySelector('[data-testid="desktop-nav"]') || !!document.querySelector('[data-testid="mobile-menu-toggle"]'), null, { timeout: 30000 });
  await page.waitForTimeout(800);
}

const isCompact = () => width < 1024;

async function openNavItem(page, label) {
  if (isCompact()) {
    const toggle = page.getByTestId('mobile-menu-toggle');
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
      await page.waitForTimeout(300);
    }
    // Drawer: scope to the drawer, open the section that owns the item, then click it.
    const drawer = page.getByTestId('mobile-nav');
    const item = drawer.locator('.mn-nav__item').filter({ hasText: label }).first();
    if (!(await item.isVisible().catch(() => false))) {
      const group = drawer.locator('.mn-nav__group').filter({ has: page.locator('.mn-nav__item', { hasText: label }) }).first();
      const toggle = group.locator('.mn-nav__group-toggle');
      if ((await toggle.getAttribute('aria-expanded').catch(() => null)) !== 'true') await toggle.click();
      await page.waitForTimeout(300);
    }
    await drawer.locator('.mn-nav__item').filter({ hasText: label }).first().click({ timeout: 10000 });
  } else {
    // Desktop: the sidebar may be collapsed to the icon rail. Find the section that owns the item,
    // open it (rail button first, then its section toggle), then click the item.
    const item = page.locator('[data-testid="desktop-nav"] .mn-nav__item').filter({ hasText: label }).first();
    if (!(await item.isVisible().catch(() => false))) {
      const group = page.locator('[data-testid="desktop-nav"] .mn-nav__group').filter({ has: page.locator('.mn-nav__item', { hasText: label }) }).first();
      const title = ((await group.locator('.mn-nav__group-title').textContent().catch(() => '')) || '').trim();
      const railButton = page.locator(`.one-rail button[aria-label="Open ${title} navigation"]`);
      if (title && (await railButton.count()) > 0) {
        await railButton.first().click();
      } else {
        const toggle = group.locator('.mn-nav__group-toggle');
        if ((await toggle.getAttribute('aria-expanded').catch(() => null)) !== 'true') await toggle.click();
      }
      await page.waitForTimeout(300);
    }
    await page.locator('[data-testid="desktop-nav"] .mn-nav__item').filter({ hasText: label }).first().click({ timeout: 10000 });
  }
  await page.waitForTimeout(1200);
}

// Measure: bottom of the sticky stack (command bar, and compact top bar when present).
const stackBottom = (page) =>
  page.evaluate(() => {
    const els = [...document.querySelectorAll('.mn-shell__topbar, .one-command-bar')];
    const bottoms = els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height > 0 && r.top <= 1)
      .map((r) => r.bottom);
    return Math.max(0, ...bottoms);
  });

// Workspace controls (focusable, visible, not inside sticky chrome or the sidebar).
// Tall scroll regions (tabindex=0) are judged by their top edge: a region taller than the viewport is
// normal, so only a top edge outside the viewport counts as off-screen.
const CONTROL_SELECTOR = 'button, a[href], input, select, textarea, summary, [tabindex="0"]';
async function markWorkspaceControls(page) {
  return page.evaluate((sel) => {
    const main = document.getElementById('mn-main-workspace') || document.querySelector('main');
    if (!main) return -1;
    const list = [...main.querySelectorAll(sel)].filter(
      (el) => !el.closest('.one-command-bar, .mn-shell__topbar, .mn-shell__sidebar') && !el.disabled && el.getClientRects().length,
    );
    window.__arenaControls = list;
    return list.length;
  }, CONTROL_SELECTOR);
}

// ---- Modes -------------------------------------------------------------------------------------
async function runFilters(page) {
  await login(page);
  await openNavItem(page, 'Institution directory');
  await page.waitForTimeout(800);
  const search = page.locator('#inst-search');
  const status = page.locator('#inst-status-filter');
  check('directory search field present', (await search.count()) > 0);
  await search.fill('Fixture Alpha');
  await status.selectOption('APPROVED');
  await page.waitForTimeout(400);
  const before = await page.getByText('Fixture Alpha Bank', { exact: false }).count();
  const hiddenBefore = await page.getByText('Fixture Beta Microfinance', { exact: false }).count();
  check('filter narrows directory before navigation', before >= 1 && hiddenBefore === 0, { before, hiddenBefore });

  // Open the matching institution workspace through its row action.
  const row = page.locator('li, tr, article, div').filter({ hasText: 'Fixture Alpha Bank' }).last();
  await row.getByRole('button').first().click();
  await page.waitForTimeout(1500);
  // Desktop labels the return control "Institution directory"; compact widths use "Directory".
  const backBtn = page.getByRole('button', { name: /^(Institution directory|Directory)$/ }).first();
  const reachedWorkspace = (await backBtn.count()) > 0;
  check('institution workspace opened', reachedWorkspace);

  await backBtn.click();
  await page.waitForTimeout(1200);
  const searchAfter = await page.locator('#inst-search').inputValue().catch(() => null);
  const statusAfter = await page.locator('#inst-status-filter').inputValue().catch(() => null);
  check('search survives workspace round-trip', searchAfter === 'Fixture Alpha', { searchAfter });
  check('status survives workspace round-trip', statusAfter === 'APPROVED', { statusAfter });
  const afterCount = await page.getByText('Fixture Alpha Bank', { exact: false }).count();
  const hiddenAfter = await page.getByText('Fixture Beta Microfinance', { exact: false }).count();
  check('restored directory still filtered', afterCount >= 1 && hiddenAfter === 0, { afterCount, hiddenAfter });
  report.results.filters = { searchAfter, statusAfter, afterCount };
}

const ROLE_EXPECT = {
  CUSTOMER_SERVICE: { present: ['Support Inbox'], absent: ['Fraud cases', 'Compliance cases', 'KYC providers', 'Institution directory'] },
  COMPLIANCE: { present: ['Compliance cases', 'KYC providers', 'Institution directory'], absent: ['Fraud cases', 'Support Inbox'] },
  RISK_FRAUD: { present: ['Fraud cases'], absent: ['Support Inbox', 'Compliance cases', 'Institution directory'] },
};
async function visibleNavLabels(page) {
  const labels = await page.evaluate(() => {
    const nav = document.querySelector('[data-testid="desktop-nav"]') || document.querySelector('.mn-shell__sidebar');
    if (!nav) return [];
    return [...nav.querySelectorAll('button, a')].map((el) => (el.textContent || '').trim()).filter(Boolean);
  });
  return labels;
}
async function runRoles(page) {
  await login(page);
  const groups = await page.locator('[data-testid="desktop-nav"]').getByText('Administration', { exact: true }).count();
  if (groups) {
    await page.locator('[data-testid="desktop-nav"]').getByText('Administration', { exact: true }).first().click();
    await page.waitForTimeout(400);
  }
  const labels = await visibleNavLabels(page);
  const expect = ROLE_EXPECT[role];
  report.results.navLabels = labels.filter((l) => l.length < 60);
  if (expect) {
    for (const want of expect.present) check(`role ${role}: "${want}" visible`, labels.some((l) => l.includes(want)));
    for (const no of expect.absent) check(`role ${role}: "${no}" not visible`, !labels.some((l) => l.includes(no)));
  } else {
    report.results.note = 'no expectation table for this role; labels recorded only';
  }
}

async function runFocus(page) {
  await login(page);
  await openNavItem(page, NAV_ARG);
  await page.waitForTimeout(800);
  const controls = await markWorkspaceControls(page);
  report.results.controlCount = controls;
  const offending = [];
  // (a) programmatic focus of each control after scrolling to the bottom (browser auto-scroll rule)
  for (let i = 0; i < controls; i++) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.evaluate((idx) => {
      const el = window.__arenaControls[idx];
      el && el.focus();
    }, i);
    await page.waitForTimeout(60);
    const m = await page.evaluate((idx) => {
      const el = window.__arenaControls[idx];
      const r = el.getBoundingClientRect();
      const cls = String(el.className || '');
      return { focused: document.activeElement === el, top: r.top, bottom: r.bottom, skip: cls.includes('mn-skip-link'), tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30) };
    }, i);
    const sb = await stackBottom(page);
    if (m.focused && !m.skip && m.bottom > 0 && m.top < sb) offending.push({ i, top: Math.round(m.top), stackBottom: Math.round(sb), tag: m.tag, label: m.label });
  }
  check('programmatic focus of workspace controls is not hidden under sticky chrome', offending.length === 0, { checked: controls, offending: offending.length });
  report.results.programmaticOffending = offending;

  // (b) keyboard Tab and Shift+Tab sequences from the workspace
  for (const dir of ['forward', 'reverse']) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.getElementById('mn-main-workspace')?.focus({ preventScroll: true }));
    const presses = dir === 'forward' ? 30 : 30;
    if (dir === 'reverse') for (let j = 0; j < 30; j++) await page.keyboard.press('Tab');
    const bad = [];
    for (let i = 0; i < presses; i++) {
      await page.keyboard.press(dir === 'forward' ? 'Tab' : 'Shift+Tab');
      await page.waitForTimeout(50);
      const m = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const r = el.getBoundingClientRect();
        const chrome = !!el.closest('.one-command-bar, .mn-shell__topbar, .mn-shell__sidebar');
        const skip = String(el.className || '').includes('mn-skip-link');
        let scroller = null;
        for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { scroller = (n.id || n.className || n.tagName).toString().slice(0, 40); break; }
        }
        return { top: r.top, bottom: r.bottom, chrome, skip, vh: innerHeight, tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), scroller };
      });
      if (!m || m.chrome || m.skip) continue;
      const sb = await stackBottom(page);
      if (m.top < sb && m.bottom > 0) bad.push({ i, top: Math.round(m.top), stackBottom: Math.round(sb), tag: m.tag, label: m.label, scroller: m.scroller });
      else if (m.top < 0 || m.top > m.vh) bad.push({ i, offscreen: true, top: Math.round(m.top), tag: m.tag, label: m.label, scroller: m.scroller });
    }
    check(`${dir} keyboard focus visible below sticky chrome`, bad.length === 0, { offending: bad.length });
    report.results[`${dir}Offending`] = bad;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT_DIR, `focus-${role.toLowerCase()}-${width}.png`) });
}

async function runTable(page) {
  await login(page);
  await openNavItem(page, 'Support Inbox');
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => {
    const table = document.querySelector('main table, [role="main"] table, table');
    if (!table) return { hasTable: false };
    let scroller = table.parentElement;
    while (scroller && getComputedStyle(scroller).overflowX === 'visible') scroller = scroller.parentElement;
    const actions = [...table.querySelectorAll('button, a[href]')].filter((el) => el.getClientRects().length);
    return {
      hasTable: true,
      scrollerOverflowX: scroller ? getComputedStyle(scroller).overflowX : null,
      scrollerIsLocal: !!scroller && scroller !== document.documentElement && scroller !== document.body,
      tableWidth: Math.round(table.getBoundingClientRect().width),
      viewport: innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      rowActionCount: actions.length,
    };
  });
  report.results.table = info;
  check('support queue table present', info.hasTable);
  if (info.hasTable) {
    check('document width equals viewport (no page-level horizontal overflow)', info.docScrollWidth <= info.viewport, { docScrollWidth: info.docScrollWidth, viewport: info.viewport });
    check('wide table is contained in a local scroll region or fits', info.tableWidth <= info.viewport || info.scrollerIsLocal, info);
    check('row actions present', info.rowActionCount > 0, { rowActionCount: info.rowActionCount });
  }
}

// Direct-URL refusal: the shell has no path routes; views are state-selected. A deep link to a
// restricted view must not load its protected data. Two probes: (a) no session, (b) signed in with a
// role that lacks the view. Records every protected GET.
const PROTECTED = ['/api/v1/internal/institutions', '/api/v1/internal/compliance-cases', '/api/v1/internal/support/tickets', '/api/v1/internal/kyc/', '/api/v1/internal/fraud'];
async function runDirect(page) {
  const probes = [
    { id: 'no-session', url: 'institutions', signIn: false },
    { id: 'deep-link-institutions-as-' + role.toLowerCase(), url: '#institutions', signIn: true },
    { id: 'deep-link-compliance-as-' + role.toLowerCase(), url: '#compliance-cases', signIn: true },
  ];
  const results = [];
  for (const pr of probes) {
    const hits = [];
    const onReq = (r) => { const u = new URL(r.url()); if (PROTECTED.some((x) => u.pathname.startsWith(x))) hits.push(r.method() + ' ' + u.pathname); };
    page.on('request', onReq);
    // Fresh session per probe: clear storage so a prior sign-in cannot leak into this probe.
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} });
    await page.context().clearCookies();
    await page.goto(BASE, { waitUntil: 'networkidle' });
    if (pr.signIn) await login(page);
    hits.length = 0;
    await page.goto(BASE + pr.url, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(1500);
    const state = await page.evaluate(() => ({
      loginVisible: !!document.querySelector('#admin-login-email'),
      heading: (document.querySelector('#mn-main-workspace h1, main h1') || {}).textContent || null,
    }));
    page.off('request', onReq);
    results.push({ probe: pr.id, protectedRequests: hits.length, protectedSample: hits.slice(0, 3), ...state });
  }
  report.results.direct = results;
  for (const r of results) check(`direct URL ${r.probe}: no protected request`, r.protectedRequests === 0, { requests: r.protectedRequests });
}

async function runViews(page, navLabel) {
  await login(page);
  await openNavItem(page, navLabel);
  await page.waitForTimeout(1200);
  const m = await page.evaluate(() => {
    const vw = innerWidth;
    const offenders = [];
    for (const el of document.querySelectorAll('main *, [role="main"] *, #mn-main-workspace *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > vw + 1) {
        let inScroller = false;
        for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll' || cs.overflowX === 'hidden' || cs.overflowX === 'clip') && n.clientWidth < n.scrollWidth) { inScroller = true; break; }
        }
        if (!inScroller) offenders.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 40), right: Math.round(r.right) });
      }
    }
    const h1 = document.querySelector('#mn-main-workspace h1, main h1');
    return {
      viewport: vw,
      docScrollWidth: document.documentElement.scrollWidth,
      heading: h1 ? h1.textContent.trim().slice(0, 80) : null,
      unscrolledOverflow: offenders.length,
      overflowSample: offenders.slice(0, 5),
      tables: [...document.querySelectorAll('main table, #mn-main-workspace table')].map((t) => {
        let sc = t.parentElement; while (sc && getComputedStyle(sc).overflowX === 'visible') sc = sc.parentElement;
        return { tableWidth: Math.round(t.getBoundingClientRect().width), localScroller: !!sc && sc !== document.body && sc !== document.documentElement };
      }),
      drawerOpen: !!document.querySelector('[data-testid="mobile-nav"]') && document.querySelector('[data-testid="mobile-nav"]').getBoundingClientRect().width > 0,
    };
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  const shot = path.join(OUT_DIR, `views-${navLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${role.toLowerCase()}-${width}.png`);
  await page.screenshot({ path: shot });
  report.results.views = { navLabel, ...m, screenshot: path.basename(shot) };
  check('document width equals viewport', m.docScrollWidth <= m.viewport, { docScrollWidth: m.docScrollWidth, viewport: m.viewport });
  check('no element overflows the viewport outside a local scroller', m.unscrolledOverflow === 0, { count: m.unscrolledOverflow });
  check('a heading is rendered in the workspace', !!m.heading, { heading: m.heading });
}

async function runCompact(page) {
  await login(page);
  // Drawer checks (open, Escape, focus return, navigate) use the nav item in argument 7.
  const toggle = page.getByTestId('mobile-menu-toggle');
  const hasToggle = await toggle.isVisible().catch(() => false);
  check('compact menu toggle visible', hasToggle || !isCompact());
  if (!isCompact()) {
    report.results.compact = 'skipped: not a compact width';
    return;
  }
  await toggle.click();
  await page.waitForTimeout(400);
  const drawerOpen = await page.getByTestId('mobile-menu-close').isVisible().catch(() => false);
  check('compact drawer opens', drawerOpen);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const closedAfterEsc = !(await page.getByTestId('mobile-menu-close').isVisible().catch(() => false));
  check('Escape closes compact drawer', closedAfterEsc);
  const focusedIsToggle = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'mobile-menu-toggle');
  check('focus returns to the menu toggle', focusedIsToggle);

  // Close button dismissal: closes the drawer and returns focus to the toggle.
  await toggle.click();
  await page.waitForTimeout(300);
  await page.getByTestId('mobile-menu-close').click();
  await page.waitForTimeout(300);
  const closedByButton = !(await page.getByTestId('mobile-menu-close').isVisible().catch(() => false));
  const focusAfterButton = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'mobile-menu-toggle');
  check('close button dismisses the drawer', closedByButton);
  check('focus returns to the menu toggle after the close button', focusAfterButton);

  // Backdrop dismissal: a tap outside the drawer (right-hand strip) closes it and returns focus.
  await toggle.click();
  await page.waitForTimeout(300);
  const drawerBox = await page.getByTestId('mobile-nav').boundingBox();
  const tapX = Math.min(width - 8, (drawerBox ? drawerBox.x + drawerBox.width : width - 8) + 20);
  await page.mouse.click(tapX, Math.min(300, height - 40));
  await page.waitForTimeout(300);
  const closedByBackdrop = !(await page.getByTestId('mobile-menu-close').isVisible().catch(() => false));
  const focusAfterBackdrop = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'mobile-menu-toggle');
  check('backdrop tap dismisses the drawer', closedByBackdrop, { tapX, tapY: Math.min(300, height - 40) });
  check('focus returns to the menu toggle after backdrop dismissal', focusAfterBackdrop);

  // Local scrolling: each drawer group is opened in turn (groups are accordion-style); when a group's
  // list is taller than the drawer nav, the nav must scroll internally and the page must not move.
  await toggle.click();
  await page.waitForTimeout(300);
  const groupCount = await page.getByTestId('mobile-nav').locator('.mn-nav__group-toggle').count();
  const states = [];
  for (let g = 0; g < groupCount; g++) {
    await page.getByTestId('mobile-nav').locator('.mn-nav__group-toggle').nth(g).click().catch(() => {});
    await page.waitForTimeout(150);
    const st = await page.evaluate(() => {
      const nav = document.querySelector('[data-testid="mobile-nav"] .mn-nav--drawer');
      const drawer = document.querySelector('[data-testid="mobile-nav"]');
      if (!nav || !drawer) return { found: false };
      // The scroll container is whichever of the drawer or its nav is overflow-scrollable.
      const isScroller = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
      const scroller = isScroller(nav) ? nav : isScroller(drawer) ? drawer : null;
      const items = [...drawer.querySelectorAll('.mn-nav__items:not([hidden]) .mn-nav__item')];
      const last = items[items.length - 1];
      const drawerTop = drawer.getBoundingClientRect().top;
      const base = { found: true, group: (drawer.querySelector('.mn-nav__group-toggle[aria-expanded="true"] .mn-nav__group-title') || {}).textContent || null, scroller: scroller ? (scroller === nav ? 'nav' : 'drawer') : 'none', scrollable: !!scroller, overflowY: scroller ? getComputedStyle(scroller).overflowY : null };
      if (!scroller) return { ...base, lastVisibleAtStart: last ? last.getBoundingClientRect().bottom <= innerHeight + 1 : true, scrolled: false, pageMoved: false, reachedLast: null };
      const before = scroller.scrollTop;
      scroller.scrollTop = scroller.scrollHeight;
      const scrolled = scroller.scrollTop > before;
      const reachedLast = last ? last.getBoundingClientRect().bottom <= innerHeight + 1 : true;
      const pageMoved = window.scrollY !== 0 || drawer.getBoundingClientRect().top !== drawerTop;
      scroller.scrollTop = before;
      return { ...base, scrolled, reachedLast, pageMoved };
    });
    states.push(st);
  }
  const scrollableStates = states.filter((s) => s.found && s.scrollable);
  report.results.drawerScroll = { viewport: { width, height }, groups: states.length, scrollableGroups: scrollableStates.length, states };
  if (scrollableStates.length > 0) {
    check('drawer groups scroll locally when taller than the drawer', scrollableStates.every((s) => s.scrolled && s.reachedLast && !s.pageMoved), { scrollableGroups: scrollableStates.length });
  } else {
    report.results.drawerScroll.note = 'no drawer group exceeds the drawer height at this viewport; local scroll not exercised';
  }
  // Close the drawer again (Escape) before navigating; openNavItem re-opens it for the item click.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await openNavItem(page, NAV_ARG);
  const stillOpen = await page.getByTestId('mobile-menu-close').isVisible().catch(() => false);
  check('authorised item closes the drawer and navigates', !stillOpen);
  const docW = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth }));
  check('document width equals viewport in compact layout', docW.sw <= docW.vw, docW);
}

(async () => {
  const { browser, page } = await launch();
  try {
    if (mode === 'filters') await runFilters(page);
    if (mode === 'roles') await runRoles(page);
    if (mode === 'focus') await runFocus(page);
    if (mode === 'table') await runTable(page);
    if (mode === 'compact') await runCompact(page);
    if (mode === 'views') await runViews(page, NAV_ARG);
    if (mode === 'direct') await runDirect(page);
  } catch (e) {
    check('run completed without error', false, String(e.message).slice(0, 300));
  } finally {
    report.finishedAt = new Date().toISOString();
    report.summary = {
      checks: report.checks.length,
      failed: report.checks.filter((c) => !c.ok).length,
      blockedWrites: report.blockedWrites.length,
      observedWrites: report.observedWrites.length,
    };
    const slug = mode === 'views' && report.results.views ? `-${report.results.views.navLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
    const file = path.join(OUT_DIR, `${mode}${slug}-${role.toLowerCase()}-${width}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report.summary));
    await browser.close();
    process.exit(report.summary.failed === 0 && report.summary.observedWrites === 0 ? 0 : 1);
  }
})();
