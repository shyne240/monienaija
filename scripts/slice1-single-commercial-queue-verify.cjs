/**
 * Slice 1 — the single commercial queue, driven in a real browser on a disposable database.
 *
 * What this proves that the unit tests cannot: a person, signed in, meets ONE card per commercial
 * proposal, that card names what changes / its state / its deadline / who acts next / the action
 * open to them, Approve and Apply are separate controls that never appear together, and an expired
 * or refused action leaves the record exactly as it was.
 *
 * It writes to the database, because the whole point is to follow a real governed change from the
 * maker's proposal to the live rule. Every write below is a real product action taken through the
 * real UI, except the account seeding needed for a disposable database to have a maker and two
 * independent checkers.
 *
 *   SLICE1_DB=slice1_queue SLICE1_BASE=http://127.0.0.1:4871 SLICE1_API=http://127.0.0.1:4870 \
 *     LD_LIBRARY_PATH=/tmp/al2023lib/lib node scripts/slice1-single-commercial-queue-verify.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { chromium } = require('playwright');
const Chromium = require('@sparticuz/chromium').default;

const BASE = process.env.SLICE1_BASE || 'http://127.0.0.1:4871';
const API = process.env.SLICE1_API || 'http://127.0.0.1:4870';
const ROOT = path.join(__dirname, '..');
const EVID = path.join(ROOT, 'docs', 'integration', 'evidence', 'slice1-commercial-queue');
const SHOTS = path.join(EVID, 'shots');
const OUT = path.join(EVID, 'slice1-result.json');

const DB = {
  host: '127.0.0.1',
  port: 5432,
  user: 'monienaija',
  password: 'monienaija-pw',
  database: process.env.SLICE1_DB || 'slice1_queue',
};

/** The separation-of-duties pair: FINANCE_PREPARER makes, FINANCE_CONTROLLER checks. */
const MAKER = { email: 'finance-preparer@monienaija.local', password: 'MonieNaijaPreparer123!' };
const CHECKER = {
  email: 'finance-controller@monienaija.local',
  password: 'MonieNaijaController123!',
};
const CHECKER_B = {
  email: 'finance-controller-b@monienaija.local',
  password: 'MonieNaijaControllerB123!',
};

const DAY = 24 * 60 * 60 * 1000;
const rows = [];
const shots = [];
let db;

const nowIso = () => new Date().toISOString();
const flat = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
const bodyText = async (page) => flat(await page.locator('body').innerText());

function record(r) {
  rows.push(r);
  try {
    fs.mkdirSync(EVID, { recursive: true });
    fs.writeFileSync(
      path.join(EVID, 'slice1-rows.partial.json'),
      JSON.stringify({ database: DB.database, rows, shots }, null, 2),
    );
  } catch {}
  process.stdout.write(`ROW ${r.id} ${r.outcome === 'pass' ? 'PASS' : 'OPEN'}  ${r.area}\n`);
  return r;
}
const sql = async (query, params) => (await db.query(query, params)).rows;

// ---------------------------------------------------------------------------------------------
// Browser plumbing
// ---------------------------------------------------------------------------------------------

async function withBrowser(fn) {
  const instance = await chromium.launch({
    executablePath: await Chromium.executablePath(),
    args: Chromium.args,
    headless: true,
  });
  const context = await instance.newContext({ viewport: { width: 1500, height: 1200 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  try {
    return await fn(page);
  } finally {
    await instance.close().catch(() => {});
  }
}

async function signIn(page, account) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', account.email);
  await page.fill('#admin-login-password', account.password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });
}

async function gotoView(page, section, item) {
  const open = page.locator(`[data-testid="section-${section}"]`);
  if ((await open.getAttribute('aria-expanded')) !== 'true') {
    await open.click();
    await page.waitForTimeout(400);
  }
  await page.click(`[data-testid="${item}"]`);
  await page.waitForTimeout(3200);
}

async function shot(page, name) {
  if (!name) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  shots.push(`shots/${name}.png`);
}

async function shotCard(page, reason, name) {
  if (!name) return;
  const el = page.locator('[data-testid="commercial-proposal-card"]').filter({ hasText: reason });
  if ((await el.count()) === 0) return; // an applied proposal correctly leaves the open queue
  await el.first().screenshot({ path: path.join(SHOTS, `${name}.png`) });
  shots.push(`shots/${name}.png`);
}

/** Frames and captures the confirmation a person actually reads after a governed write. */
async function shotReceipt(page, name) {
  if (!name) return false;
  const receipt = page
    .locator('[aria-label="Applied fee receipt"], [aria-label="Applied commission receipt"]')
    .first();
  const target = (await receipt.count()) > 0 ? receipt : null;
  if (target) {
    await target.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    shots.push(`shots/${name}.png`);
    return true;
  }
  return false;
}

/**
 * The one commercial card carrying a proposal's own reason.
 *
 * Located by the card's own test id rather than by climbing sections: the whole point of the slice
 * is that there is exactly ONE card per proposal, so asking the DOM directly is also the assertion.
 */
function card(page, reason) {
  return page.locator('[data-testid="commercial-proposal-card"]').filter({ hasText: reason });
}

async function cardState(page, reason) {
  const el = card(page, reason).first();
  if ((await el.count()) === 0) return { present: false };
  return {
    present: true,
    count: await card(page, reason).count(),
    state: await el.getAttribute('data-proposal-state'),
    text: flat(await el.innerText()),
    actions: await el.locator('button').evaluateAll((els) =>
      els.map((b) => ({ label: b.innerText.trim(), disabled: b.disabled })),
    ),
  };
}

/** Waits until the card reports `state`, so a background re-read is not raced. */
async function waitForState(page, reason, state, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await cardState(page, reason);
    if (last.present && last.state === state) return last;
    await page.waitForTimeout(700);
  }
  return last ?? { present: false };
}

/** Approvals screen only: the commercial queue must be the page, not one of four surfaces. */
async function approvalsSurfaceMap(page) {
  return page.evaluate(() => {
    const top = (sel) => {
      const el = document.querySelector(sel);
      return el ? Math.round(el.getBoundingClientRect().top + window.scrollY) : null;
    };
    const headings = Array.from(document.querySelectorAll('h1,h2,h3')).map((h) =>
      (h.textContent || '').trim(),
    );
    const buttons = Array.from(document.querySelectorAll('button')).map((b) =>
      (b.textContent || '').trim(),
    );
    return {
      docHeight: document.documentElement.scrollHeight,
      heading1: headings[0] ?? null,
      queueAt: top('[data-testid="commercial-proposal-card"]'),
      routesHeading:
        headings.find((h) => /elsewhere in approvals/i.test(h)) ?? null,
      // Surfaces that used to compete with the commercial queue on this page.
      competing: {
        evaluationInbox: headings.some((h) => /approval evaluation inbox/i.test(h)),
        genericChecker: headings.some((h) => /generic checker decision/i.test(h)),
        fundingWorkspace: headings.some((h) => /funding checker workspace/i.test(h)),
      },
      apiQuotingBanners: [
        'Separate checker workflows',
        'Approval Discovery Scope',
        'Two-Step Notification Governance Note',
      ].filter((needle) => document.body.innerText.includes(needle)),
      approveButtons: buttons.filter((b) => b === 'Approve').length,
      applyButtons: buttons.filter((b) => /^Apply approved/.test(b)).length,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

async function seedAccounts() {
  const { pbkdf2Sync, randomBytes, createHash } = require('node:crypto');
  const hash = (pw) => {
    const salt = randomBytes(16);
    const derived = pbkdf2Sync(pw, salt, 10000, 32, 'sha256');
    return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  };
  const principalFor = (email) =>
    `https://idp.example.com:local-admin-credential:${createHash('sha256')
      .update(email)
      .digest('hex')
      .slice(0, 32)}`;

  for (const [account, role, scopes] of [
    [MAKER, 'FINANCE_PREPARER', ['privileged:request']],
    [CHECKER, 'FINANCE_CONTROLLER', ['privileged:approve', 'privileged:execute']],
    [CHECKER_B, 'FINANCE_CONTROLLER', ['privileged:approve', 'privileged:execute']],
  ]) {
    await sql(
      `insert into local_admin_credentials (id,email,password_hash,hash_algorithm,created_at,updated_at)
       values (gen_random_uuid(),$1,$2,'PBKDF2',now(),now())
       on conflict (email) do update set password_hash=excluded.password_hash`,
      [account.email, hash(account.password)],
    );
    const principal = principalFor(account.email);
    const existing = await sql(
      `select id from a2_finance_role_assignments where principal_id=$1 and role_key=$2 and status='ACTIVE'`,
      [principal, role],
    );
    if (existing.length === 0) {
      await sql(
        `insert into a2_finance_role_assignments
           (id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,interim,
            effective_from,effective_to,assigned_by,assigned_at,record_version,created_at,updated_at,
            initiated_scope,approval_ids,audit_references)
         values (gen_random_uuid(),$1,1,$2,$3,$4::jsonb,'ACTIVE',true,now(),now()+interval '100 years',
            'slice1-seed',now(),1,now(),now(),'SUPER_ADMIN_SCOPE','[]'::jsonb,'[]'::jsonb)`,
        [
          `s1-${role.toLowerCase()}-${account.email.split('@')[0]}`,
          principal,
          role,
          JSON.stringify(scopes),
        ],
      );
    }
  }
}

async function apiLogin(account) {
  const res = await fetch(`${API}/api/v1/internal/a2/workforce/local-admin-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(account),
  });
  const body = await res.json().catch(() => ({}));
  if (!body.accessToken) throw new Error(`login failed for ${account.email}: ${res.status}`);
  return body;
}

/**
 * Author one commercial proposal straight down the governed write path.
 *
 * Deliberately the API rather than the drawer: the drawer leg is already covered end to end by
 * scripts/commercial-authoring-ui-walkthrough.cjs, and repeating it here would make this run long
 * for no extra evidence. The slice under test is the CHECKER side, and every checker action below
 * is taken in the browser.
 */
async function authorProposal(session, domain, reason) {
  const body = {
    reason,
    productCode: 'CUSTOMER_FUNDING',
    currency: 'NGN',
    effectiveFrom: new Date(Date.now() + DAY).toISOString().slice(0, 19) + '.000Z',
  };
  if (domain === 'fee') {
    Object.assign(body, {
      customerClassCode: 'STANDARD',
      flatFeeMinor: '1730',
      percentageBps: 0,
      vatBps: 750,
      isActive: true,
    });
  }
  if (domain === 'commission') {
    Object.assign(body, {
      recipientType: 'AGENT',
      calculationModel: 'FIXED',
      calculationBasis: 'PRINCIPAL',
      flatCommissionMinor: '1210',
    });
  }
  if (domain === 'reward') {
    Object.assign(body, {
      beneficiaryType: 'CUSTOMER',
      rewardType: 'CASHBACK',
      calculationModel: 'FIXED',
      calculationBasis: 'PRINCIPAL',
      flatRewardMinor: '510',
    });
  }
  const res = await fetch(`${API}/api/v1/internal/${domain}-rules`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${session.accessToken}` },
    body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!out.approvalId) throw new Error(`${domain} authoring refused: ${res.status} ${JSON.stringify(out)}`);
  return { approvalId: out.approvalId, status: res.status, request: body };
}

async function ruleCounts() {
  const out = {};
  for (const table of ['fee_rules', 'commission_rules', 'reward_rules']) {
    out[table] = (await sql(`select count(*)::int n from ${table}`))[0].n;
  }
  return out;
}

async function approvalRow(id) {
  const rows_ = await sql(
    `select id,status,version,approved_by,consumed_at,expires_at,resource_id
       from privileged_action_approvals where id=$1`,
    [id],
  );
  const row = rows_[0];
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    approvedBy: row.approved_by,
    consumedAt: row.consumed_at,
    expiresAt: row.expires_at,
    resourceId: row.resource_id,
  };
}

// ---------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------

const DOMAINS = [
  {
    key: 'fee',
    name: 'Fee rule',
    nav: ['commercial', 'nav-feeRules'],
    applyLabel: 'Apply approved fee',
    table: 'fee_rules',
    drawer: 'Create fee rule',
  },
  {
    key: 'commission',
    name: 'Commission rule',
    nav: ['commercial', 'nav-commissionRules'],
    applyLabel: 'Apply approved commission',
    table: 'commission_rules',
    drawer: 'New commission rule',
  },
  {
    key: 'reward',
    name: 'Reward rule',
    nav: ['commercial', 'nav-rewardRules'],
    applyLabel: 'Execute approved change',
    table: 'reward_rules',
    drawer: 'New reward rule',
  },
];

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  db = new Client(DB);
  await db.connect();
  await seedAccounts();

  const meta = {
    startedAt: nowIso(),
    base: BASE,
    api: API,
    database: DB.database,
    sliceTip: process.env.SLICE1_TIP || null,
    sliceTree: process.env.SLICE1_TREE || null,
  };
  process.stdout.write(`META ${JSON.stringify(meta)}\n`);

  const makerSession = await apiLogin(MAKER);
  const checkerSession = await apiLogin(CHECKER);

  // -------------------------------------------------------------------------------------------
  // Q1 — the producer's own proposal, and the shape of the page a checker meets.
  // -------------------------------------------------------------------------------------------
  const problems = [];

  const feeProposal = await authorProposal(makerSession, 'fee', 'Slice 1 — fee application');
  {
    const seen = await withBrowser(async (page) => {
      await signIn(page, CHECKER);
      await gotoView(page, 'platform', 'nav-approvalsInbox');
      const surfaces = await approvalsSurfaceMap(page);
      const state = await waitForState(page, 'Slice 1 — fee application', 'awaiting_checker');
      await shot(page, '01-awaiting-checker');
      await shotCard(page, 'Slice 1 — fee application', '01-card-awaiting-checker');
      return { surfaces, state };
    });

    const text = seen.state.text ?? '';
    const checks = {
      oneCard: seen.state.present && seen.state.count === 1,
      namesWhatChanges: /What changes/i.test(text) && /Flat fee: NGN 17\.30/.test(text),
      namesState: /Awaiting checker/i.test(text),
      namesDeadline: /Expires in \d+\s*(min|s)/i.test(text),
      namesNextActor: /The checker acts next/i.test(text),
      offersApprove: seen.state.actions.some((a) => a.label === 'Approve'),
      // Approve and Apply are separate steps: before the approval is recorded, no Apply control
      // may exist on the card at all.
      applyNotOfferedYet: !seen.state.actions.some((a) => /^Apply approved|^Execute approved/.test(a.label)),
      // The other workflows remain on the page, but only beneath a labelled routes region: they
      // stop competing with the commercial queue, they do not disappear.
      otherWorkflowsStillReachable: seen.surfaces.routesHeading !== null,
      noApiQuotingBanners: seen.surfaces.apiQuotingBanners.length === 0,
    };
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    problems.push(...failed.map((f) => `Q1.${f}`));

    record({
      id: 'Q1',
      area: 'One card per commercial proposal',
      role: 'FINANCE_CONTROLLER',
      action: 'Open Approvals with a fee proposal awaiting a checker',
      expected:
        'Exactly one card for the proposal, naming what changes, its state, its deadline, who acts next, and offering Approve only',
      observed: `cards=${seen.state.count} state=${seen.state.state} actions=${JSON.stringify(
        seen.state.actions.map((a) => a.label),
      )}; card text: ${text.slice(0, 260)}`,
      persists: `Proposal ${feeProposal.approvalId} written by the maker through POST /internal/fee-rules on ${DB.database}.`,
      outcome: failed.length === 0 ? 'pass' : 'open',
      frame: 'shots/01-card-awaiting-checker.png',
      checks,
    });

    record({
      id: 'Q2',
      area: 'Page shape',
      role: 'FINANCE_CONTROLLER',
      action: 'Read the Approvals page around the commercial queue',
      expected:
        'The commercial queue is the page; funding, notification governance and recovery remain reachable as labelled routes; no screen quotes API paths',
      observed: JSON.stringify(seen.surfaces),
      persists: 'Counted from the rendered DOM of the built bundle served by the harness.',
      outcome:
        seen.surfaces.apiQuotingBanners.length === 0 &&
        seen.surfaces.heading1 === 'Approvals' &&
        seen.surfaces.routesHeading !== null
          ? 'pass'
          : 'open',
      frame: 'shots/01-awaiting-checker.png',
    });
  }

  // -------------------------------------------------------------------------------------------
  // Q3/Q4/Q5 — each rule type: Approve, then Apply on the SAME card.
  // -------------------------------------------------------------------------------------------
  const applied = [];
  for (const [index, domain] of DOMAINS.entries()) {
    const reason = `Slice 1 — ${domain.key} application`;
    const proposal =
      domain.key === 'fee' ? feeProposal : await authorProposal(makerSession, domain.key, reason);

    const result = await withBrowser(async (page) => {
      // The execute response names the rule the server created. Reading it from the wire keeps the
      // assertion about what the SERVICE did, not about what the screen claimed.
      let consumedRuleId = null;
      page.on('response', async (res) => {
        if (res.request().method() !== 'POST' || !/\/execute-(create|change)$|\/execute$/.test(res.url()))
          return;
        try {
          const body = await res.json();
          if (body?.id) consumedRuleId = body.id;
        } catch {}
      });

      await signIn(page, CHECKER);
      await gotoView(page, 'platform', 'nav-approvalsInbox');

      const before = await waitForState(page, reason, 'awaiting_checker');
      const approve = card(page, reason).first().getByRole('button', { name: 'Approve', exact: true });
      if ((await approve.count()) === 0) {
        return {
          stoppedAt: 'no Approve control on the card',
          before,
          actions: (before.actions ?? []).map((a) => a.label),
        };
      }
      await approve.click();
      await page.waitForTimeout(4000);

      const afterApprove = await waitForState(page, reason, 'awaiting_apply');
      await shot(page, `0${index + 2}-awaiting-apply-${domain.key}`);
      await shotCard(page, reason, `0${index + 2}-card-awaiting-apply-${domain.key}`);

      // The whole point of the slice: the SAME card carries the Apply step, and Approve is gone.
      const sameCard = afterApprove.present && afterApprove.count === 1;
      const approveGone = !afterApprove.actions.some((a) => a.label === 'Approve');
      const applyOffered = afterApprove.actions.some((a) => a.label === domain.applyLabel);
      const approveDisabled = afterApprove.actions.some(
        (a) => a.label === domain.applyLabel && a.disabled,
      );

      let afterApply = null;
      if (applyOffered && !approveDisabled) {
        await card(page, reason)
          .first()
          .getByRole('button', { name: domain.applyLabel, exact: true })
          .click();
        await page.waitForTimeout(6500);
        afterApply = await cardState(page, reason);
        // An applied rule is no longer open work, so the card leaves the open queue. What the
        // operator is left reading is the application receipt, which is what gets captured.
        await shot(page, `0${index + 2}-applied-${domain.key}`);
        const framed = await shotReceipt(page, `0${index + 2}-receipt-${domain.key}`);
        // Fee and commission open an application receipt; a reward reports its own success notice.
        // Either confirmation counts, but a page that says nothing does not.
        const confirmation = await page
          .evaluate(() => {
            const text = document.body.innerText;
            return (
              /APPROVED CHANGE [0-9a-f-]+ EXECUTED AND CONSUMED\./i.exec(text)?.[0] ??
              /Approved change [0-9a-f-]+ executed and consumed\./.exec(text)?.[0] ??
              /Fee rule change applied\.|Commission rule change applied\.|Reward rule saved\./i.exec(text)?.[0] ??
              null
            );
          })
          .catch(() => null);
        afterApply.receiptCaptured = framed;
        afterApply.confirmation = confirmation;
        afterApply.confirmed = framed || Boolean(confirmation);
        afterApply.pageText = (await bodyText(page)).slice(0, 400);
      }
      const row = await approvalRow(proposal.approvalId);
      // The rule table records no proposal id; the approval's own consumed_at records what Apply
      // created. So the check is: exactly one rule exists with the rule id the server reported.
      const reportedRuleId = consumedRuleId ?? null;
      const ruleRows = reportedRuleId
        ? await sql(`select count(*)::int n from ${domain.table} where id = $1`, [reportedRuleId])
        : [{ n: null }];
      return {
        before,
        afterApprove,
        afterApply,
        sameCard,
        approveGone,
        applyOffered,
        applyDisabled: approveDisabled,
        row,
        rulesForProposal: ruleRows[0].n,
        reportedRuleId,
        stoppedAt: applyOffered ? null : `card never offered "${domain.applyLabel}"`,
      };
    });

    const steps = {
      sameCardAfterApprove: Boolean(result.sameCard),
      approveControlRemoved: Boolean(result.approveGone),
      applyControlOffered: Boolean(result.applyOffered),
      applyControlEnabled: result.applyDisabled === false,
      confirmationShown: Boolean(result.afterApply?.confirmed),
      serverConsumedApproval: result.row?.status === 'CONSUMED',
      consumedAtRecorded: Boolean(result.row?.consumedAt),
      exactlyOneRuleCreated: (result.rulesForProposal ?? 0) === 1,
    };
    const ok = Object.values(steps).every(Boolean);
    if (!ok) problems.push(...Object.entries(steps).filter(([, v]) => !v).map(([k]) => `Q${index + 3}.${k}`));
    result.steps = steps;

    record({
      id: `Q${index + 3}`,
      area: `${domain.name}: submitted → approved → applied on one card`,
      role: 'FINANCE_CONTROLLER',
      action: `Approve the ${domain.key} proposal, then press "${domain.applyLabel}" on the same card`,
      expected:
        'After Approve the same card says the change is approved but not applied and offers only Apply; after Apply it says the rule is live; the server records the approval as consumed and exactly one rule exists',
      observed: JSON.stringify({
        stoppedAt: result.stoppedAt,
        before: result.before && {
          state: result.before.state,
          actions: (result.before.actions ?? []).map((a) => a.label),
        },
        afterApprove: result.afterApprove && {
          state: result.afterApprove.state,
          actions: (result.afterApprove.actions ?? []).map((a) => a.label),
          text: (result.afterApprove.text || '').slice(0, 260),
        },
        afterApply: result.afterApply && {
          state: result.afterApply.state ?? null,
          receiptCaptured: result.afterApply.receiptCaptured,
          confirmation: result.afterApply.confirmation,
          pageText: result.afterApply.pageText,
        },
        approvalRow: result.row && {
          status: result.row.status,
          version: result.row.version,
          consumedAt: result.row.consumedAt,
          resourceId: result.row.resourceId,
        },
        rulesCreatedForProposal: result.rulesForProposal,
        ruleId: result.reportedRuleId,
        steps: result.steps,
      }),
      persists: `Proposal ${proposal.approvalId} → row status ${result.row?.status} on ${DB.database}; evidence screenshots kept.`,
      outcome: ok ? 'pass' : 'open',
      frame: `shots/0${index + 2}-card-applied-${domain.key}.png`,
    });
    applied.push({ domain: domain.key, approvalId: proposal.approvalId, ok });
  }

  // -------------------------------------------------------------------------------------------
  // Q6 — expiry: a lapsed proposal is shown, explained, and offers no action.
  // -------------------------------------------------------------------------------------------
  {
    const reason = 'Slice 1 — expiry probe';
    const proposal = await authorProposal(makerSession, 'fee', reason);
    // Clamp the deadline to the past the way the worker would after the TTL elapsed. This is the
    // only non-UI write in the run and it exists solely to make the clock pass inside a test.
    const beforeRow = await approvalRow(proposal.approvalId);
    const rulesBefore = await ruleCounts();
    await sql(
      `update privileged_action_approvals set expires_at = now() - interval '2 minutes' where id=$1`,
      [proposal.approvalId],
    );

    // The server is the authority: a late decision must be refused even though the UI hides it.
    const late = await fetch(
      `${API}/api/v1/internal/a2/workforce/approvals/${proposal.approvalId}/approve`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${checkerSession.accessToken}`,
        },
        body: JSON.stringify({ expectedVersion: beforeRow.version }),
      },
    );
    const lateBody = await late.json().catch(() => ({}));

    const seen = await withBrowser(async (page) => {
      await signIn(page, CHECKER);
      await gotoView(page, 'platform', 'nav-approvalsInbox');
      const state = await waitForState(page, reason, 'expired');
      await shot(page, '05-expired');
      await shotCard(page, reason, '05-card-expired');
      return state;
    });
    const afterRow = await approvalRow(proposal.approvalId);
    const rulesAfter = await ruleCounts();

    const checks = {
      stillVisible: seen.present,
      saysExpired: /Expired/i.test(seen.text ?? ''),
      saysWhyItMatters: /server refuses late decisions and late applies/i.test(seen.text ?? ''),
      saysNextStep: /resubmit|Submit a new proposal/i.test(seen.text ?? ''),
      noApprove: !seen.actions?.some((a) => a.label === 'Approve'),
      noApply: !seen.actions?.some((a) => /^Apply approved|^Execute approved/.test(a.label)),
      // The service answers 201 with approved:false and reports the row as EXPIRED — a refusal, not
      // a decision. Either shape counts, but "approved: true" never can.
      serverRefusedLateDecision:
        (late.status >= 400 || lateBody.approved === false) && lateBody.approved !== true,
      // A late decision must never approve or consume the row. The service records the lapsed row
      // as EXPIRED on the way out, which is the enforcement working, so EXPIRED is expected — what
      // must not appear is APPROVED, CONSUMED, an approver, or a created rule.
      neverApproved: afterRow.status !== 'APPROVED',
      neverConsumed: afterRow.status !== 'CONSUMED' && !afterRow.consumedAt,
      noApproverRecorded: !afterRow.approvedBy,
      ruleCountUnchanged: JSON.stringify(rulesBefore) === JSON.stringify(rulesAfter),
      nothingCreated: JSON.stringify(rulesBefore) === JSON.stringify(rulesAfter),
    };
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    problems.push(...failed.map((f) => `Q6.${f}`));
    record({
      id: 'Q6',
      area: 'Expired proposal: shown, explained, refused',
      role: 'FINANCE_CONTROLLER',
      action: 'Open Approvals with a proposal whose deadline has passed, then attempt the decision the UI no longer offers',
      expected:
        'The lapsed proposal stays visible as expired with a next step, offers no Approve or Apply, the server refuses the late decision itself, and the record and rule tables are unchanged',
      observed: JSON.stringify({
        checks,
        cardText: (seen.text ?? '').slice(0, 300),
        actions: seen.actions,
        lateDecisionHttp: late.status,
        lateDecisionBody: lateBody,
        rowBefore: { status: beforeRow.status, version: beforeRow.version },
        rowAfter: { status: afterRow.status, version: afterRow.version },
        rulesBefore,
        rulesAfter,
      }),
      persists: `expires_at moved into the past for ${proposal.approvalId}; the refusal itself came from the running service.`,
      outcome: failed.length === 0 ? 'pass' : 'open',
      frame: 'shots/05-card-expired.png',
    });
  }

  // -------------------------------------------------------------------------------------------
  // Q7 — a refused approval leaves the record and the card where they were.
  // -------------------------------------------------------------------------------------------
  {
    const reason = 'Slice 1 — refused decision probe';
    const proposal = await authorProposal(makerSession, 'fee', reason);
    const beforeRow = await approvalRow(proposal.approvalId);
    const rulesBefore = await ruleCounts();

    // The maker's own session tries to decide its own proposal: separation of duties must refuse it.
    const selfDecision = await fetch(
      `${API}/api/v1/internal/a2/workforce/approvals/${proposal.approvalId}/approve`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${makerSession.accessToken}`,
        },
        body: JSON.stringify({ expectedVersion: beforeRow.version }),
      },
    );
    const selfBody = await selfDecision.json().catch(() => ({}));

    const seen = await withBrowser(async (page) => {
      await signIn(page, CHECKER);
      await gotoView(page, 'platform', 'nav-approvalsInbox');
      const state = await waitForState(page, reason, 'awaiting_checker');
      const approve = card(page, reason).first().getByRole('button', { name: 'Approve', exact: true });
      const enabled = (await approve.count()) === 1 && (await approve.isEnabled());
      // Press it, but the service will refuse because the row's version moved under the UI.
      await sql(`update privileged_action_approvals set version = version + 1 where id=$1`, [
        proposal.approvalId,
      ]);
      if (enabled) await approve.click();
      await page.waitForTimeout(4000);
      const after = await cardState(page, reason);
      await shot(page, '06-refused-decision');
      await shotCard(page, reason, '06-card-refused-decision');
      return { state, enabled, after, alert: await page.locator('[role="alert"]').allInnerTexts() };
    });
    const afterRow = await approvalRow(proposal.approvalId);
    const rulesAfter = await ruleCounts();

    const checks = {
      approverCannotSelfDecide: selfDecision.status >= 400 || selfBody.approved === false,
      cardStaysAwaitingChecker: seen.after?.state === 'awaiting_checker',
      refusalExplained: (seen.alert ?? []).join(' ').length > 0,
      stillOffersApprove: seen.after?.actions?.some((a) => a.label === 'Approve'),
      noApply: !seen.after?.actions?.some((a) => /^Apply approved/.test(a.label)),
      recordNotApplied: afterRow.status !== 'APPROVED' && afterRow.status !== 'CONSUMED',
      nothingCreated: JSON.stringify(rulesBefore) === JSON.stringify(rulesAfter),
    };
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    problems.push(...failed.map((f) => `Q7.${f}`));
    record({
      id: 'Q7',
      area: 'Refused approval: record unchanged',
      role: 'FINANCE_CONTROLLER',
      action:
        'Attempt a decision that the server refuses (the maker deciding its own proposal, and the checker approving a stale version)',
      expected:
        'The service refuses, the card stays awaiting a checker, says why, still offers Approve, and no rule is created',
      observed: JSON.stringify({
        checks,
        selfDecisionHttp: selfDecision.status,
        selfDecisionBody: selfBody,
        alert: seen.alert,
        cardStateAfter: seen.after?.state,
        rowBefore: { status: beforeRow.status, version: beforeRow.version },
        rowAfter: { status: afterRow.status, version: afterRow.version },
        rulesBefore,
        rulesAfter,
      }),
      persists: `Proposal ${proposal.approvalId} left in status ${afterRow.status} on ${DB.database}.`,
      outcome: failed.length === 0 ? 'pass' : 'open',
      frame: 'shots/06-card-refused-decision.png',
    });
  }

  // -------------------------------------------------------------------------------------------
  // Q8 — routes stay reachable for the roles that had them.
  // -------------------------------------------------------------------------------------------
  {
    const seen = await withBrowser(async (page) => {
      await signIn(page, CHECKER);
      await gotoView(page, 'platform', 'nav-approvalsInbox');
      const text = await bodyText(page);
      const reachable = {
        fundingRoute: /Agent funding & defunding/i.test(text),
        fundingWorkspace: /Funding checker workspace/i.test(text),
        notificationRoute: /Notification governance/i.test(text),
        knownReference: /Known approval reference/i.test(text),
        genericChecker: /Generic checker decision/i.test(text),
        evaluationInbox: /Approval evaluation inbox/i.test(text),
        notificationsNav: await page.locator('[data-testid="nav-notifications"]').count(),
      };
      await shot(page, '07-other-routes');
      return reachable;
    });
    const checks = {
      fundingReachable: seen.fundingRoute && seen.fundingWorkspace,
      governanceReachable: seen.notificationRoute,
      advancedReferenceReachable: seen.knownReference && seen.genericChecker,
      otherPrivilegedActionsReachable: seen.evaluationInbox,
      notificationsViewVisible: seen.notificationsNav > 0,
    };
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    problems.push(...failed.map((f) => `Q8.${f}`));
    record({
      id: 'Q8',
      area: 'Funding, governance and recovery stay reachable',
      role: 'FINANCE_CONTROLLER',
      action: 'Read the Approvals page for the non-commercial workflows that used to sit beside the queue',
      expected:
        'Funding, notification governance, the advanced known-reference path and the inbox for other privileged actions all remain reachable with the same roles',
      observed: JSON.stringify(seen),
      persists: 'Rendered DOM only; nothing was decided.',
      outcome: failed.length === 0 ? 'pass' : 'open',
      frame: 'shots/07-other-routes.png',
    });
  }

  const counts = await ruleCounts();
  const summary = {
    ...meta,
    finishedAt: nowIso(),
    domainsApplied: applied,
    ruleCountsAtEnd: counts,
    problems,
    shots,
    rows,
  };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  process.stdout.write(
    `SUMMARY ${JSON.stringify({
      rows: rows.length,
      pass: rows.filter((r) => r.outcome === 'pass').length,
      open: rows.filter((r) => r.outcome === 'open').length,
      problems,
      out: OUT,
    })}\n`,
  );
  await db.end();
}

main().catch(async (err) => {
  process.stderr.write(`FATAL ${err && err.message}\n`);
  try {
    await db?.end();
  } catch {}
  process.exit(1);
});
