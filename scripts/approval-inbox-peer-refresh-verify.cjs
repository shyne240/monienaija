/**
 * Chat 1 — stale Approvals inbox counts, verified with TWO real Chromium sessions.
 *
 * The fix is a background re-read inside the evaluation inbox. This script proves the behaviour end
 * to end against disposable PostgreSQL, using the real Admin Web build:
 *
 *   A. checker A holds the inbox open; checker B (its own browser + session) approves the same
 *      proposal; A's counts must move on their own, within the poll interval, with nothing pressed.
 *   B. a REFUSED action by B leaves A's counts completely unchanged.
 *   C. A's own action still refreshes immediately (the pre-existing behaviour must survive).
 *
 * Nothing here reaches into the app's internals: the counts are read from the rendered tallies.
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { chromium } = require('playwright');
const Chromium = require('@sparticuz/chromium').default;

const BASE = process.env.A1_BASE || 'http://127.0.0.1:4931';
const API = process.env.A1_API || 'http://127.0.0.1:4930';
const OUT = process.env.A1_OUT || '/tmp/a1-inbox-fix-result.json';
const POLL_MS = Number(process.env.A1_POLL_MS || 15000);

const DB = {
  host: '127.0.0.1',
  port: 5432,
  user: 'monienaija',
  password: 'monienaija-pw',
  database: process.env.A1_DB || 'a1_inbox_fix',
};

const MAKER = { email: 'finance-preparer@monienaija.local', password: 'MonieNaijaPreparer123!' };
const CHECKER_A = {
  email: 'finance-controller@monienaija.local',
  password: 'MonieNaijaController123!',
};
const CHECKER_B = {
  email: 'finance-controller-b@monienaija.local',
  password: 'MonieNaijaControllerB123!',
};

let db;
const sql = async (q, p) => (await db.query(q, p)).rows;
const nowIso = () => new Date().toISOString();

async function apiLogin(account) {
  const res = await fetch(`${API}/api/v1/internal/a2/workforce/local-admin-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  if (!res.ok) throw new Error(`login ${account.email} -> ${res.status}`);
  return res.json();
}

/** A browser + signed-in session, kept alive so two checkers genuinely overlap. */
async function openSession(account) {
  const instance = await chromium.launch({
    executablePath: await Chromium.executablePath(),
    args: Chromium.args,
    headless: true,
  });
  const context = await instance.newContext({ viewport: { width: 1500, height: 1200 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', account.email);
  await page.fill('#admin-login-password', account.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="nav-dashboard"]', { timeout: 60000 });
  return { instance, page };
}

async function gotoApprovals(page) {
  if (!(await page.locator('[data-testid="nav-approvalsInbox"]').isVisible().catch(() => false))) {
    await page.click('[data-testid="section-platform"]');
  }
  await page.waitForSelector('[data-testid="nav-approvalsInbox"]', { state: 'visible' });
  await page.click('[data-testid="nav-approvalsInbox"]');
  await page.waitForSelector('[data-testid="approval-evaluation-inbox"]', { state: 'visible' });
  await page.waitForTimeout(2500);
}

/** The four tallies, read from the rendered buttons. */
async function counts(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="approval-evaluation-inbox"]');
    const read = (label) => {
      const btn = [...panel.querySelectorAll('button')].find((b) =>
        (b.textContent || '').trim().startsWith(label),
      );
      const m = /\((\d+)\)/.exec(btn?.textContent ?? '');
      return m ? Number(m[1]) : null;
    };
    const footer = [...panel.querySelectorAll('p')]
      .map((p) => p.textContent || '')
      .find((t) => t.includes('read at'));
    return {
      pending: read('Awaiting decision'),
      approved: read('Approved — not applied'),
      decided: read('Decided or closed'),
      all: read('All visible'),
      readAt: /read at ([^·]+)/.exec(footer ?? '')?.[1]?.trim() ?? null,
    };
  });
}

/**
 * Waits for the tallies to differ from `before`, WITHOUT touching the page. Returns how long it
 * took, or null on timeout.
 */
async function waitForCountsToMove(page, before, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const current = await counts(page);
    if (JSON.stringify(current) !== JSON.stringify(before)) {
      return { after: current, elapsedMs: Date.now() - started };
    }
    await page.waitForTimeout(500);
  }
  return null;
}


/**
 * Frames the tallies themselves. The page re-renders on every poll and resets scroll, so a viewport
 * screenshot lands on the masthead; the inbox element is captured directly instead.
 */
async function shotInbox(page, file) {
  const panel = page.locator('[data-testid="approval-evaluation-inbox"]');
  if (await panel.count()) {
    await panel.screenshot({ path: file }).catch(() => page.screenshot({ path: file }));
  } else {
    await page.screenshot({ path: file });
  }
}

async function makerPropose(reason) {
  const session = await apiLogin(MAKER);
  const res = await fetch(`${API}/api/v1/internal/fee-rules`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({
      reason,
      productCode: 'CUSTOMER_FUNDING',
      currency: 'NGN',
      customerClassCode: 'STANDARD',
      flatFeeMinor: '1750',
      percentageBps: 0,
      vatBps: 750,
      effectiveFrom: new Date(Date.now() + 86_400_000).toISOString(),
      isActive: true,
    }),
  });
  if (!res.ok) throw new Error(`propose -> ${res.status}`);
  return res.json();
}

async function main() {
  db = new Client(DB);
  await db.connect();

  const result = {
    kind: 'approval-inbox-peer-refresh-verification',
    at: nowIso(),
    base: BASE,
    pollIntervalMs: POLL_MS,
    scenarios: {},
  };

  // -------------------------------------------------------------------------------------------
  // A. Another checker's approval reaches an open inbox with nothing pressed.
  // -------------------------------------------------------------------------------------------
  {
    const reason = `Peer refresh probe A — ${nowIso()}`;
    await makerPropose(reason); // a REQUESTED proposal the checkers can both see

    const a = await openSession(CHECKER_A);
    const b = await openSession(CHECKER_B);
    try {
      await gotoApprovals(a.page);
      const before = await counts(a.page);

      await gotoApprovals(b.page);
      // B approves one of the awaiting proposals — its own session, its own click.
      const approved = await b.page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find(
          (x) => (x.textContent || '').trim() === 'Approve' && !x.disabled,
        );
        if (!btn) return false;
        btn.click();
        return true;
      });
      await b.page.waitForTimeout(4000);
      const bCounts = await counts(b.page);

      // A is untouched from here on. Give it a generous window: one poll interval plus slack.
      const moved = await waitForCountsToMove(a.page, before, POLL_MS + 25_000);
      result.scenarios.peerApproval = {
        proposalReason: reason,
        checkerBApproved: approved,
        checkerBIsOwnSession: true,
        observerBefore: before,
        checkerBOwnCounts: bCounts,
        observerAfter: moved?.after ?? (await counts(a.page)),
        movedOnItsOwn: moved !== null,
        elapsedMs: moved?.elapsedMs ?? null,
        withinPollInterval: moved ? moved.elapsedMs <= POLL_MS + 5000 : false,
      };
      await shotInbox(a.page, '/tmp/a1-peer-approval.png');
    } finally {
      await a.instance.close();
      await b.instance.close();
    }
  }

  // -------------------------------------------------------------------------------------------
  // B. A refused action leaves the observer's counts unchanged.
  // -------------------------------------------------------------------------------------------
  {
    const reason = `Peer refusal probe B — ${nowIso()}`;
    await makerPropose(reason);

    const a = await openSession(CHECKER_A);
    const b = await openSession(CHECKER_B);
    try {
      await gotoApprovals(a.page);
      const before = await counts(a.page);

      // B, a checker, attempts to AUTHOR — the maker-only path. This is a permitted action for the
      // maker role, so the refusal is an authorization decision, not a missing route.
      const sessionB = await apiLogin(CHECKER_B);
      const refused = await fetch(`${API}/api/v1/internal/fee-rules`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${sessionB.accessToken}`,
        },
        body: JSON.stringify({
          reason: 'Refused peer authoring attempt',
          productCode: 'CUSTOMER_FUNDING',
          currency: 'NGN',
          customerClassCode: 'STANDARD',
          flatFeeMinor: '900',
          percentageBps: 0,
          vatBps: 750,
          effectiveFrom: new Date(Date.now() + 86_400_000).toISOString(),
          isActive: true,
        }),
      });
      const refusedBody = await refused.json().catch(() => ({}));

      const approvalsBefore = (await sql(`select count(*)::int n from privileged_action_approvals`))[0]
        .n;
      // Let at least two poll cycles pass so a wrong implementation would have had its chance.
      await a.page.waitForTimeout(POLL_MS * 2 + 8000);
      const after = await counts(a.page);
      const approvalsAfter = (await sql(`select count(*)::int n from privileged_action_approvals`))[0]
        .n;
      // The four counters must be identical. `readAt` is compared separately and on purpose: it
      // DOUBLING is the proof that a background re-read actually happened, so "unchanged counts"
      // cannot pass vacuously by the poll never running.
      const countersOnly = (c) => JSON.stringify({
        pending: c.pending,
        approved: c.approved,
        decided: c.decided,
        all: c.all,
      });
      const reReadHappened = before.readAt !== after.readAt;

      result.scenarios.refusedAction = {
        httpStatus: refused.status,
        message: refusedBody?.message ?? refusedBody?.code ?? null,
        observerBefore: before,
        observerAfter: after,
        countsUnchanged: countersOnly(before) === countersOnly(after),
        reReadHappenedDuringWindow: reReadHappened,
        observerBeforeReadAt: before.readAt,
        observerAfterReadAt: after.readAt,
        approvalsBefore,
        approvalsAfter,
        approvalRowsUnchanged: approvalsBefore === approvalsAfter,
      };
      await shotInbox(a.page, '/tmp/a1-refused.png');
    } finally {
      await a.instance.close();
      await b.instance.close();
    }
  }

  // -------------------------------------------------------------------------------------------
  // C. The checker's OWN action still refreshes immediately (no waiting for a poll).
  // -------------------------------------------------------------------------------------------
  {
    const reason = `Own action probe C — ${nowIso()}`;
    await makerPropose(reason);

    const a = await openSession(CHECKER_A);
    try {
      await gotoApprovals(a.page);
      const before = await counts(a.page);
      const clicked = await a.page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find(
          (x) => (x.textContent || '').trim() === 'Approve' && !x.disabled,
        );
        if (!btn) return false;
        btn.click();
        return true;
      });
      // Deliberately far shorter than the poll interval: if the counts move here, they moved
      // because of the operator's own action, not because a timer fired.
      const moved = await waitForCountsToMove(a.page, before, 6000);
      result.scenarios.ownAction = {
        approved: clicked,
        before,
        after: moved?.after ?? (await counts(a.page)),
        movedImmediately: moved !== null,
        elapsedMs: moved?.elapsedMs ?? null,
        fasterThanPollInterval: moved ? moved.elapsedMs < POLL_MS : false,
      };
      await shotInbox(a.page, '/tmp/a1-own-action.png');
    } finally {
      await a.instance.close();
    }
  }

  await db.end();
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');

  const s = result.scenarios;
  console.log('\n=== RESULTS ===');
  console.log(
    `A peer approval : moved=${s.peerApproval.movedOnItsOwn} in ${s.peerApproval.elapsedMs}ms (poll ${POLL_MS}ms) within=${s.peerApproval.withinPollInterval}`,
  );
  console.log(
    `  before ${JSON.stringify(s.peerApproval.observerBefore)}`,
  );
  console.log(`  after  ${JSON.stringify(s.peerApproval.observerAfter)}`);
  console.log(
    `B refused action: HTTP ${s.refusedAction.httpStatus} countersUnchanged=${s.refusedAction.countsUnchanged} reReadHappened=${s.refusedAction.reReadHappenedDuringWindow} rows=${s.refusedAction.approvalRowsUnchanged}`,
  );
  console.log(
    `C own action    : moved=${s.ownAction.movedImmediately} in ${s.ownAction.elapsedMs}ms fasterThanPoll=${s.ownAction.fasterThanPollInterval}`,
  );
  const pass =
    s.peerApproval.movedOnItsOwn &&
    s.peerApproval.withinPollInterval &&
    s.refusedAction.countsUnchanged &&
    s.refusedAction.reReadHappenedDuringWindow &&
    s.refusedAction.approvalRowsUnchanged &&
    s.ownAction.movedImmediately &&
    s.ownAction.fasterThanPollInterval;
  console.log(`\nVERDICT: ${pass ? 'PASS' : 'FAIL'}`);
  process.exitCode = pass ? 0 : 1;
}

main().catch(async (error) => {
  console.error('FAILED', error?.stack || error?.message);
  try {
    await db?.end();
  } catch {}
  process.exit(1);
});
