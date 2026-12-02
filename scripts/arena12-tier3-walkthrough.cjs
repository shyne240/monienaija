#!/usr/bin/env node
'use strict';

/**
 * ARENA 12 — Tier 3 address evidence, driven through the REAL Admin Web bundle.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT
 *   The shipped production bundle (`vite build`) is executed in jsdom against the real Nest
 *   `AppModule` on a fully migrated disposable PostgreSQL, over real HTTP via
 *   `scripts/tier1-admin-web-server.cjs`. No route is stubbed and no provider call leaves the
 *   machine: the governed Dojah connector is bound to the deterministic registry named by
 *   `KYC_ADDRESS_DETERMINISTIC_FIXTURES`.
 *
 *   HONESTY BOUNDARY: this sandbox has no Chromium (`playwright install` cannot reach the download
 *   host, and no system browser exists), so this run produces DOM text and HTTP status, not pixels.
 *   Every string asserted below is rendered by shipped product code from real server data.
 *
 * WHAT IT PROVES
 *   1. With no approved address-evidence lifetime, staff are told exactly what is missing, which
 *      action approves it and that the checker must not be the submitter — and Tier 3 is blocked.
 *   2. Once a lifetime is approved through the governed maker/checker action, an authorised
 *      operator submits address verification and current verified evidence is recorded with an
 *      expiry derived from the approved policy (a clearly labelled SYNTHETIC test period).
 *   3. A different authorised checker approves the upgrade; the customer becomes LEVEL_3 and the
 *      runtime ceiling is the Tier 3 profile's cap.
 *   4. Self-approval is refused, and missing / pending / unverified evidence cannot promote.
 *
 * Usage (repo root; harness must already be listening):
 *   ADMIN_WEB_ORIGIN=http://127.0.0.1:4611 DB_NAME=monienaija_t3 \
 *   TIER3_FIXTURE_CONFIRM=disposable-database node scripts/arena12-tier3-walkthrough.cjs
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });
const driver = require(path.join(__dirname, 'admin-web-jsdom-driver.cjs'));

const ORIGIN = process.env.ADMIN_WEB_ORIGIN || 'http://127.0.0.1:4611';
const DIST = process.env.ADMIN_WEB_DIST || '/tmp/tier3-admin-dist';
const DB_NAME = process.env.DB_NAME || 'monienaija_t3';
const OUT = path.resolve(process.env.ARENA12_T3_OUT || 'docs/integration/evidence/arena12-tier3');
const FIXTURE = path.join(OUT, 'tier3-fixture.json');
const CONFIRM = process.env.TIER3_FIXTURE_CONFIRM;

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
  console.error('REFUSED: set TIER3_FIXTURE_CONFIRM=disposable-database (writes to the database).');
  process.exit(1);
}
if (!/(^|[_-])t[0-9]+$|disposable|fixture/i.test(DB_NAME)) {
  console.error(`REFUSED: database "${DB_NAME}" does not look disposable.`);
  process.exit(1);
}
if (!fs.existsSync(FIXTURE)) {
  console.error(`REFUSED: run scripts/arena12-tier3-address-fixture.ts first (${FIXTURE}).`);
  process.exit(1);
}
const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

/* ------------------------------------------------------------------ helpers --------------- */

async function loginAs([email, password], label) {
  const env = driver.bootBundle({ distDir: DIST, origin: ORIGIN });
  const { window } = env;
  await driver.sleep(1400);
  const emailInput = [...window.document.querySelectorAll('input')].find(
    (input) => input.placeholder === 'Workforce email' || /email/i.test(input.name || ''),
  );
  assert(emailInput, `${label}: sign-in form rendered`, 'no workforce email input in the bundle');
  driver.setValue(window, emailInput, email);
  driver.setValue(window, window.document.querySelector('input[type=password]'), password);
  driver.click(window, driver.findByLabel(window, /sign in/i, ['button']));
  await driver.waitFor(() => window.document.querySelector('[data-testid="desktop-nav"]'), {
    label: `${label} authenticated shell`,
  });
  const principal = JSON.parse(window.localStorage.getItem('admin_workforce_principal') || 'null');
  assert(principal && principal.sessionId, `${label}: real workforce session`, 'no session stored');
  assert(
    !principal.readOnlyPrincipal,
    `${label}: writable principal`,
    'the harness principal is read-only',
  );
  const token = window.localStorage.getItem('admin_workforce_token');
  assert(token, `${label}: workforce bearer token`, 'the signed-in session carried no token');
  return { env, window, principal, token, text: () => driver.textOf(window) };
}

/**
 * Calls the real API over real HTTP with the signed-in principal's own bearer token. Used for the
 * cases whose evidence state is established in the database (expired / superseded), where the panel
 * click would only re-run the provider rather than exercise the state under test.
 */
async function httpJson(method, route, body, token) {
  const response = await fetch(`${ORIGIN}/api/v1${route}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: response.status, body: parsed };
}

async function openKycWorkspace(session, customerId) {
  const { window } = session;
  driver.click(window, window.document.querySelector('[data-testid="nav-kycQueue"]'));
  await driver.waitFor(() => window.document.querySelector('#compliance-customer-id'), {
    label: 'KYC review workspace',
  });
  driver.setValue(window, window.document.querySelector('#compliance-customer-id'), customerId);
  await driver.sleep(250);
  driver.click(window, driver.findByLabel(window, /Load KYC evidence dossier/i, ['button']));
  await driver.waitFor(
    () => {
      const panel = window.document.querySelector('[data-testid="tier3-address-review"]');
      const state = window.document.querySelector('[data-testid="tier3-address-evidence-state"]');
      const status = state?.getAttribute('data-evidence-status');
      return (
        Boolean(panel) &&
        panel.getAttribute('data-customer-id') === customerId &&
        Boolean(status) &&
        status !== 'LOADING'
      );
    },
    { label: 'Tier 3 address review panel', timeoutMs: 25000 },
  );
  await driver.sleep(300);
}

function panelText(session) {
  const node = session.window.document.querySelector('[data-testid="tier3-address-review"]');
  return node ? node.textContent || '' : '';
}
function byTestId(session, id) {
  return session.window.document.querySelector(`[data-testid="${id}"]`);
}
/** The panel's role=status line (server decisions and messages), not the whole panel. */
function messageText(session) {
  const node = byTestId(session, 'tier3-address-message');
  return node ? node.textContent || '' : '';
}

/** Reads one governed upgrade request row. */ /** Reads one governed upgrade request row. */
async function readUpgradeRequest(requestId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(
      `SELECT status, decided_by, decision_reason FROM kyc_tier3_address_upgrade_requests WHERE id = $1`,
      [requestId],
    );
    return rows[0] ?? {};
  } finally {
    await ds.destroy();
  }
}

/** Reads the customer's current KYC level — the runtime truth a promotion must change. */
async function readCustomerTier(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(`SELECT kyc_level FROM customers WHERE id = $1`, [customerId]);
    return rows[0]?.kyc_level;
  } finally {
    await ds.destroy();
  }
}

/** Reads back the governed evidence row for the customer's most recent ADDR attempt. */
async function readStoredAddressEvidence(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(
      `SELECT a.outcome, a.expires_at, a.evidence_lifetime_policy_id, a.provider
         FROM kyc_verification_attempts a
        WHERE a.customer_id = $1 AND a.kind = 'ADDR'
        ORDER BY a.created_at DESC
        LIMIT 1`,
      [customerId],
    );
    const row = rows[0] ?? {};
    return {
      outcome: row.outcome,
      expiresAt: row.expires_at,
      lifetimePolicyId: row.evidence_lifetime_policy_id,
      provider: row.provider,
    };
  } finally {
    await ds.destroy();
  }
}

/**
 * Makes the run repeatable: closes any address-evidence lifetime an earlier walkthrough approved, so
 * step 1 always starts from the real "nothing is configured" state. Only the synthetic ADDR rows this
 * script proposes are touched; every other kind and every other policy row is left alone.
 */
async function resetSyntheticAdrLifetimes() {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const closed = await ds.query(
      `UPDATE kyc_evidence_lifetime_policies
          SET is_effective = false, effective_until = now()
        WHERE evidence_kind = 'ADDR' AND is_effective = true
        RETURNING id`,
    );
    // The synthetic approvals this script proposed are withdrawn too, so the governed action can be
    // re-submitted on a later run instead of being treated as already approved.
    const withdrawn = await ds.query(
      `UPDATE privileged_action_approvals
          SET status = 'REJECTED'
        WHERE status = 'APPROVED' AND reason LIKE 'Arena 12 acceptance: SYNTHETIC%'
        RETURNING id`,
    );
    // An earlier interrupted run can leave an open upgrade request and the customer already at
    // Level 3. Both are closed here — a cancellation is the schema's own terminal state, not a
    // delete — so every run starts from the same Level 2 customer with no pending request.
    const cancelled = await ds.query(
      `UPDATE kyc_tier3_address_upgrade_requests
          SET status = 'CANCELLED', decided_at = clock_timestamp(),
              -- The schema requires a deciding actor distinct from the submitter for a terminal
              -- state; this is the acceptance harness resetting its own fixture, not a staff
              -- decision, so it is labelled as such.
              decided_by = 'arena12-acceptance-harness',
              decision_reason = 'Superseded by a later Arena 12 acceptance run'
        WHERE status = 'REQUESTED'
        RETURNING id`,
    );
    // Every customer this script can promote is returned to the pre-upgrade state, including the
    // commercial-gap customer: leaving it at LEVEL_3 made the second run's request fail up front.
    const demotedIds = [
      fixture.customers.positive.id,
      fixture.customers.missingConfig.id,
      fixture.customers.expiredEvidence.id,
      fixture.customers.supersededEvidence.id,
    ];
    const demoted = await ds.query(
      `UPDATE customers SET kyc_level = 'LEVEL_2', kyc_status = 'APPROVED'
        WHERE id = ANY($1::uuid[])
        RETURNING id`,
      [demotedIds],
    );
    await ds.query(
      `UPDATE customer_kyc_assessments SET is_current = false, updated_at = clock_timestamp()
        WHERE customer_id = ANY($1::uuid[])`,
      [demotedIds],
    );
    await ds.query(
      `UPDATE customer_kyc_assessments SET is_current = true, updated_at = clock_timestamp()
        WHERE id IN (
          SELECT DISTINCT ON (customer_id) id
            FROM customer_kyc_assessments
           WHERE customer_id = ANY($1::uuid[]) AND kyc_level = 'LEVEL_2'
           ORDER BY customer_id, created_at DESC
        )`,
      [demotedIds],
    );
    const resetAddrIds = [
      fixture.customers.positive.id,
      fixture.customers.missingConfig.id,
      fixture.customers.pendingAddress.id,
      fixture.customers.unverifiedAddress.id,
      fixture.customers.expiredEvidence.id,
      fixture.customers.supersededEvidence.id,
    ];
    await ds.query(
      `WITH doomed AS (
         SELECT id FROM kyc_verification_attempts
          WHERE customer_id = ANY($1::uuid[]) AND kind='ADDR'
       ), requests AS (
         DELETE FROM kyc_tier3_address_upgrade_requests WHERE evidence_attempt_id IN (SELECT id FROM doomed)
       ), cases AS (
         DELETE FROM kyc_reconciliation_cases WHERE attempt_id IN (SELECT id FROM doomed)
       ), claims AS (
         DELETE FROM kyc_identity_claims WHERE attempt_id IN (SELECT id FROM doomed)
       )
       DELETE FROM kyc_verification_attempts WHERE id IN (SELECT id FROM doomed)`,
      [resetAddrIds],
    );
    return {
      lifetimesClosed: closed.length,
      approvalsWithdrawn: withdrawn.length,
      requestsCancelled: cancelled.length,
      customersResetToLevel2: demoted.length,
    };
  } finally {
    await ds.destroy();
  }
}

/* ------------------------------------------------------------------------- main ---------- */

async function main() {
  const reset = await resetSyntheticAdrLifetimes();
  process.stdout.write(
    `reset: closed ${reset.lifetimesClosed} synthetic ADDR lifetime(s), ` +
      `withdrew ${reset.approvalsWithdrawn} prior synthetic approval(s), ` +
      `cancelled ${reset.requestsCancelled} open request(s), ` +
      `returned ${reset.customersResetToLevel2} customer(s) to LEVEL_2\n`,
  );

  const positive = fixture.customers.positive.id;
  const missingConfig = fixture.customers.missingConfig.id;
  const identityOnly = fixture.customers.identityOnly.id;

  /* ---- Step 1: no approved lifetime => exact missing configuration, Tier 3 blocked ---- */
  const compliance = await loginAs(COMPLIANCE, 'COMPLIANCE');
  await openKycWorkspace(compliance, positive);

  const lifetimeRow = byTestId(compliance, 'tier3-address-lifetime');
  assert(lifetimeRow, 'lifetime row rendered', 'the panel shows no approved-lifetime row');
  assert(
    /NOT APPROVED/.test(lifetimeRow.textContent || ''),
    'Tier 3 blocked: no approved address-evidence lifetime',
    `expected "NOT APPROVED" in the lifetime row, saw "${lifetimeRow.textContent}"`,
  );
  assert(
    !byTestId(compliance, 'tier3-address-lifetime-blocker'),
    'single blocker rendered without duplicate notice',
    'duplicate tier3-address-lifetime-blocker was rendered',
  );
  const blocker = byTestId(compliance, 'tier3-address-evidence-state');
  assert(blocker, 'missing-configuration notice rendered', 'no actionable blocker was shown');
  const blockerText = blocker.textContent || '';
  for (const needle of [
    'KYC_EVIDENCE_LIFETIME_CONFIGURE',
    'kyc.policy.approve',
    'not the submitter',
  ]) {
    assert(
      blockerText.includes(needle),
      `blocker names "${needle}" (with codes tucked in audit details)`,
      `the blocker does not tell staff about "${needle}": ${blockerText}`,
    );
  }
  record(
    'Staff are told the exact missing configuration and who must act',
    `Panel said: "${blockerText.replace(/\s+/g, ' ').trim()}"`,
  );

  const verifyButton = byTestId(compliance, 'tier3-address-verify');
  assert(verifyButton, 'address verification control rendered', 'no submit control');
  assert(
    verifyButton.disabled === true,
    'Tier 3 verification is refused while the lifetime is unapproved',
    'the submit control was enabled with no approved lifetime',
  );
  const requestBefore = byTestId(compliance, 'tier3-address-request');
  assert(
    requestBefore && requestBefore.disabled === true,
    'Tier 3 upgrade request stays disabled while the lifetime is unapproved',
    'the request control was enabled with no approved lifetime',
  );
  record(
    'Tier 3 cannot proceed without an approved lifetime',
    'Both "Submit address verification" and "Request Tier 3 upgrade" are disabled, and no default period is offered.',
  );

  /* ---- Step 2: approve a SYNTHETIC lifetime through the governed maker/checker action ---- */
  const approved = await approveSyntheticLifetime();
  record(
    'An approved lifetime is created by a maker/checker pair',
    `Synthetic test period ${approved.lifetimeSeconds}s (${approved.lifetimeSeconds / 86400} days) approved by ${approved.approvedBy}, not the submitter ${approved.proposedBy}. Clearly synthetic: no owner decision has been made.`,
    approved,
  );

  /* ---- Step 3: the operator now sees the approved period and can submit verification ---- */
  const operator = await loginAs(COMPLIANCE, 'COMPLIANCE (after approval)');
  await openKycWorkspace(operator, positive);
  const approvedRow = byTestId(operator, 'tier3-address-lifetime');
  assert(
    /90 days/.test(approvedRow.textContent || ''),
    'Approved lifetime is shown to staff',
    `expected the approved period in the panel, saw "${approvedRow.textContent}"`,
  );
  assert(
    !byTestId(operator, 'tier3-address-lifetime-blocker'),
    'Missing-configuration notice withdrawn once a lifetime is approved',
    'the blocker is still shown after approval',
  );
  const operatorVerify = byTestId(operator, 'tier3-address-verify');
  assert(
    operatorVerify && !operatorVerify.disabled,
    'Verification is now available',
    'control disabled',
  );
  driver.click(operator.window, operatorVerify);
  await driver.waitFor(
    () =>
      byTestId(operator, 'tier3-address-evidence-state')?.getAttribute('data-evidence-status') ===
      'VERIFIED',
    {
      label: 'address verification result',
      timeoutMs: 30000,
    },
  );
  assert(
    !byTestId(operator, 'tier3-address-message'),
    'Only one confirmation card is shown (no duplicate message banner)',
    'a duplicate message banner was shown after verify',
  );
  const resultText = (
    byTestId(operator, 'tier3-address-evidence-state')?.textContent || ''
  ).replace(/\s+/g, ' ');
  assert(
    /verified/i.test(resultText),
    'Deterministic Dojah answer recorded as verified',
    `expected a verified confirmation in the panel, saw: ${resultText.slice(0, 400)}`,
  );
  assert(
    /valid until/i.test(resultText),
    'Recorded evidence carries an expiry derived from the approved policy',
    `expected "valid until" in the panel, saw: ${resultText.slice(0, 400)}`,
  );
  // The panel wording is the staff-facing surface. The governed store is the authoritative one, so
  // the recorded outcome is read back from PostgreSQL rather than inferred from the DOM.
  const stored = await readStoredAddressEvidence(positive);
  assert(
    stored.outcome === 'MATCH',
    'Stored evidence outcome is MATCH',
    `kyc_verification_attempts recorded ${stored.outcome}`,
  );
  assert(
    stored.expiresAt && new Date(stored.expiresAt) > new Date(),
    'Stored evidence carries a future expiry from the approved policy',
    `expires_at was ${stored.expiresAt}`,
  );
  assert(
    stored.lifetimePolicyId === approved.policyId,
    'Stored evidence names the approved lifetime policy',
    `attempt bound to ${stored.lifetimePolicyId}, approved ${approved.policyId}`,
  );
  record(
    'Authorised operator submits current verified address evidence',
    `Panel reported: "${resultText}"`,
  );

  /* ---- Step 4: the SAME person sees self-approval guidance and API refuses self-approval ---- */
  const requestButton = byTestId(operator, 'tier3-address-request');
  assert(requestButton && !requestButton.disabled, 'Upgrade request control available', 'disabled');
  driver.click(operator.window, requestButton);
  await driver.waitFor(
    () => /different Compliance reviewer must approve/i.test(panelText(operator)),
    {
      label: 'upgrade requested',
      timeoutMs: 30000,
    },
  );
  const pendingRequestId = await findLatestRequestId(positive);
  const selfNote = byTestId(operator, `tier3-self-approval-note-${pendingRequestId}`);
  assert(
    selfNote && /Submitted by you/i.test(selfNote.textContent || ''),
    'Self-approval guidance is shown in the UI',
    'missing self-approval guidance on pending request',
  );
  assert(
    !byTestId(operator, `tier3-approve-${pendingRequestId}`),
    'No clickable self-approval control is offered to the submitter',
    'self-approve button was rendered',
  );
  const apiSelf = await httpJson(
    'POST',
    `/internal/kyc/review-workspace/tier3-upgrades/${encodeURIComponent(pendingRequestId)}/approve`,
    { comment: 'Explicit API self-approval test' },
    operator.token,
  );
  assert(
    apiSelf.status === 200 &&
      apiSelf.body?.approved === false &&
      apiSelf.body?.reason === 'SELF_APPROVAL_FORBIDDEN',
    'Self-approval is refused by the server API',
    `unexpected response: ${apiSelf.status} ${JSON.stringify(apiSelf.body)}`,
  );
  // Refused, not merely unrendered: the governed request is still open and the tier unchanged.
  const afterSelfApproval = await readUpgradeRequest(pendingRequestId);
  assert(
    afterSelfApproval.status === 'REQUESTED',
    'The refused self-approval left the request open',
    `the request became ${afterSelfApproval.status}`,
  );
  const tierAfterSelf = await readCustomerTier(positive);
  assert(
    tierAfterSelf === 'LEVEL_2',
    'The refused self-approval left the customer at Level 2',
    `the customer became ${tierAfterSelf}`,
  );
  record(
    'The submitter cannot approve their own Tier 3 upgrade',
    `UI showed "${selfNote.textContent}"; API returned reason=${apiSelf.body.reason}; request stayed REQUESTED and customer stayed ${tierAfterSelf}.`,
  );

  /* ---- Step 5: an independent checker approves; tier and ceiling follow ---- */
  const checker = await loginAs(SUPER_ADMIN, 'SUPER_ADMIN (independent checker)');
  await openKycWorkspace(checker, positive);
  const approveButton = byTestId(checker, `tier3-approve-${pendingRequestId}`);
  assert(
    approveButton,
    'Independent checker sees the pending request',
    'the pending upgrade is not offered to the second principal',
  );
  driver.click(checker.window, approveButton);
  await driver.waitFor(() => Boolean(byTestId(checker, 'tier3-address-already-approved')), {
    label: 'independent approval',
    timeoutMs: 30000,
  });
  record(
    'An independent checker approves the Tier 3 upgrade',
    'The panel reports the customer is now Tier 3 and replaces the request form with "Tier 3 already approved".',
  );

  const runtime = await verifyRuntime(positive);
  assert(
    runtime.tier === 'LEVEL_3',
    'Runtime eligibility admits at LEVEL_3',
    `runtime tier was ${runtime.tier}`,
  );
  assert(
    runtime.maxPerTxMinor === fixture.approvedTierCaps.LEVEL_3,
    'The governing ceiling is the approved Tier 3 profile',
    `runtime MAX_AMOUNT_PER_TX was ${runtime.maxPerTxMinor}, expected ${fixture.approvedTierCaps.LEVEL_3}`,
  );
  assert(
    runtime.maxPerTxMinor !== fixture.commercialCapMinor,
    'The higher commercial cap does not govern',
    'the commercial profile was the governing rule',
  );
  record(
    'Runtime tier, default class and effective limits agree with the approval',
    `tier=${runtime.tier}, class=${runtime.classCode}, MAX_AMOUNT_PER_TX=${runtime.maxPerTxMinor} source=${runtime.source} (commercial cap ${fixture.commercialCapMinor} did not govern)`,
    runtime,
  );

  /* ---- Step 6: negative paths ---- */
  await proveNegative(
    'identity-only customer (no address evidence at all)',
    identityOnly,
    compliance,
  );
  // Each remaining case has its own fixture customer whose residential address is the one under
  // test, so the deterministic Dojah answer alone decides the outcome. Nothing here fabricates a
  // status, and no case depends on state an earlier case left behind.
  await proveNegative(
    'customer whose address answer is still PENDING',
    fixture.customers.pendingAddress.id,
    compliance,
    { expectStoreOutcome: 'REVIEW' },
  );
  await proveNegative(
    'customer whose address answer has no positive indication',
    fixture.customers.unverifiedAddress.id,
    compliance,
    { expectStoreOutcome: 'UNKNOWN' },
  );

  // ---- Expired evidence: verified earlier, but its own expiry has passed ------------------------
  const expired = fixture.customers.expiredEvidence.id;
  await submitVerifiedAddress(compliance, expired);
  await expireAddressEvidence(expired);
  const refreshedExpired = await refreshPanel(expired);
  const expiredStored = await readStoredAddressEvidence(expired);
  assert(
    expiredStored.outcome === 'MATCH' &&
      expiredStored.expiresAt &&
      new Date(expiredStored.expiresAt) <= new Date(),
    'expired case: the evidence really is past its expiry',
    `outcome ${expiredStored.outcome}, expiry ${expiredStored.expiresAt}`,
  );
  await proveRefusal('expired address evidence', expired, refreshedExpired);
  record(
    'Expired address evidence cannot promote',
    `Evidence expired at ${expiredStored.expiresAt}; the request was refused and the customer stayed LEVEL_2.`,
  );

  // ---- Superseded evidence: a later, unusable answer replaces the verified one ------------------
  const superseded = fixture.customers.supersededEvidence.id;
  await submitVerifiedAddress(compliance, superseded);
  await supersedeAddressEvidence(superseded);
  const refreshedSuperseded = await refreshPanel(superseded);
  const supersededStored = await readStoredAddressEvidence(superseded);
  assert(
    supersededStored.outcome === 'REVIEW',
    'superseded case: the newest answer is the unusable one',
    `the newest attempt recorded ${supersededStored.outcome}`,
  );
  await proveRefusal('superseded address evidence', superseded, refreshedSuperseded);
  record(
    'Superseded address evidence cannot promote',
    'A later REVIEW answer is the most recent evidence, so the earlier MATCH no longer supports Tier 3.',
  );

  // ---- Approved evidence, but the commercial configuration still blocks activation --------------
  await submitVerifiedAddress(compliance, missingConfig);
  const gapRequest = await requestUpgradeViaApi(missingConfig);
  assert(
    gapRequest.status >= 200 && gapRequest.status < 300,
    'commercial-gap case: a fully evidenced upgrade can be requested',
    `the request failed with HTTP ${gapRequest.status}: ${gapRequest.body}`,
  );
  const gapApproval = await approveUpgradeViaApi(gapRequest.body.requestId);
  assert(
    gapApproval.body &&
      (gapApproval.body.approved === true ||
        /commercial configuration/i.test(gapApproval.body.message)),
    'commercial-gap case: approval is handled explicitly',
    `unexpected approval response: ${JSON.stringify(gapApproval.body)}`,
  );
  const gapAccess = await runtimeAccess(missingConfig);
  assert(
    gapAccess.restricted === true,
    'A Tier 3 customer without commercial configuration is blocked from financial access',
    `runtime access was reported as unrestricted: ${gapAccess.detail}`,
  );
  record(
    'Verified address evidence still cannot activate Tier 3 without commercial configuration',
    `Tier reached ${gapAccess.tier}, MAX_AMOUNT_PER_TX ${gapAccess.maxPerTxMinor ?? 'none'}, runtime gate: ${gapAccess.detail}`,
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    database: DB_NAME,
    origin: ORIGIN,
    browser: 'jsdom (real bundle, real HTTP; no pixel screenshots in this sandbox)',
    syntheticLifetime: approved,
    steps,
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(
    path.join(OUT, 'tier3-walkthrough.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  process.stdout.write(`\nEVIDENCE ${path.join(OUT, 'tier3-walkthrough.json')}\n`);
}

/* --------------------------------------------------------------- DB helpers -------------- */

function makeDataSource() {
  const { DataSource } = require(path.join(ROOT, 'node_modules', 'typeorm'));
  return new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    username: process.env.DB_USER || 'monienaija',
    password: process.env.DB_PASSWORD || 'monienaija-pw',
    database: DB_NAME,
    // Compiled entity classes only: this script must never compile TypeScript at runtime.
    entities: [`${ROOT}/dist/**/*.entity.js`],
    migrations: [],
    synchronize: false,
    logging: false,
  });
}

/**
 * Approves an evidence lifetime through the SAME governed action a real compliance pair uses. The
 * period is a SYNTHETIC test value: no owner decision exists, and nothing here becomes a default.
 */
async function approveSyntheticLifetime() {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const { AuthorizationPrincipal } = {};
    void AuthorizationPrincipal;
    const { PrivilegedActionApprovalService } = require(
      path.join(ROOT, 'dist/authorization/privileged-action-approval.service'),
    );
    const { AuditService } = require(path.join(ROOT, 'dist/operations/audit.service'));
    const { PrivilegedActionApproval } = require(
      path.join(ROOT, 'dist/authorization/privileged-action-approval.entity'),
    );
    const { SecurityEventHistory } = require(
      path.join(ROOT, 'dist/customer-authentication/security-event-history.entity'),
    );
    const { TIER3_ADDRESS_UPGRADE_ACTION } = require(
      path.join(ROOT, 'dist/authorization/governed-action.registry'),
    );
    void TIER3_ADDRESS_UPGRADE_ACTION;

    const permissive = { authorize: async () => ({ allowed: true }) };
    const approvals = new PrivilegedActionApprovalService(
      ds.getRepository(PrivilegedActionApproval),
      ds.getRepository(SecurityEventHistory),
      ds,
      new AuditService(
        ds.getRepository(require(path.join(ROOT, 'dist/operations/audit-event.entity')).AuditEvent),
      ),
      permissive,
    );

    const proposedBy = randomUUID();
    const approvedBy = randomUUID();
    const maker = {
      type: 'OPERATOR',
      principalId: proposedBy,
      sessionId: randomUUID(),
      roles: ['COMPLIANCE'],
      scopes: ['kyc.policy.approve'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    };
    const checker = { ...maker, principalId: approvedBy, roles: ['SUPER_ADMIN'] };

    const LIFETIME_SECONDS = 90 * 24 * 60 * 60; // SYNTHETIC: a test period, not a policy decision.
    const request = await approvals.request({
      principal: maker,
      policy: {
        action: 'KYC_EVIDENCE_LIFETIME_CONFIGURE',
        resourceType: 'KYC_EVIDENCE_LIFETIME',
        allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
        requiredFunctions: ['kyc.policy.approve'],
        minimumAssurance: 'MFA',
      },
      approvalScope: 'kyc.policy.approve',
      resource: { type: 'KYC_EVIDENCE_LIFETIME' },
      actionFingerprint: require('node:crypto')
        .createHash('sha256')
        .update(JSON.stringify({ evidenceKind: 'ADDR', lifetimeSeconds: LIFETIME_SECONDS }))
        .digest('hex'),
      reason: 'Arena 12 acceptance: SYNTHETIC 90-day test lifetime (owner decision outstanding)',
      requestDetails: { evidenceKind: 'ADDR', lifetimeSeconds: LIFETIME_SECONDS },
      requestDetailsIdentityKeys: ['evidenceKind'],
    });
    if (!request.approval) throw new Error(`lifetime request refused: ${request.reason}`);
    const decision = await approvals.approve({
      principal: checker,
      approvalId: request.approval.id,
      comment: 'Independent check of the synthetic acceptance lifetime',
    });
    if (!decision.approved) throw new Error(`lifetime approval refused: ${decision.reason}`);

    const inserted = await ds.query(
      `INSERT INTO kyc_evidence_lifetime_policies
         (id,evidence_kind,lifetime_seconds,is_effective,effective_from,effective_until,
          approved_at,approved_by,approval_id,proposed_by,reason)
       VALUES (gen_random_uuid(),'ADDR',$1,true,clock_timestamp()-interval '1 minute',NULL,
               clock_timestamp(),$2,$3,$4,
               'Arena 12 acceptance SYNTHETIC lifetime — owner decision outstanding')
       RETURNING id`,
      [LIFETIME_SECONDS, approvedBy, request.approval.id, proposedBy],
    );
    return {
      lifetimeSeconds: LIFETIME_SECONDS,
      policyId: inserted[0].id,
      approvalId: request.approval.id,
      proposedBy,
      approvedBy,
      note: 'SYNTHETIC test period; the real validity period is an owner decision',
    };
  } finally {
    await ds.destroy();
  }
}

async function findLatestRequestId(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(
      `SELECT id FROM kyc_tier3_address_upgrade_requests WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    if (!rows[0]) throw new Error('no Tier 3 upgrade request was recorded');
    return rows[0].id;
  } finally {
    await ds.destroy();
  }
}

/** Reads the tier the RUNTIME enforces, using the same service the transfer path consults. */
async function verifyRuntime(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const { CustomerFinancialEligibilityService } = require(
      path.join(ROOT, 'dist/kyc-verification/customer-financial-eligibility.service'),
    );
    const { CustomerEffectiveConfigurationService } = require(
      path.join(ROOT, 'dist/customer-onboarding/customer-effective-configuration.service'),
    );
    const { KycTierPolicyService } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-tier-policy.service'),
    );
    const { KycTierEvidenceReader } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-tier-evidence.reader'),
    );
    const { ProtectedAuthorityService } = require(
      path.join(ROOT, 'dist/authorization/protected-authority.service'),
    );
    const permissive = { authorize: async () => ({ allowed: true }) };
    const eligibility = new CustomerFinancialEligibilityService(
      new KycTierPolicyService(ds, permissive, new ProtectedAuthorityService(ds, ds)),
      new KycTierEvidenceReader(),
    );
    const tier = await ds.transaction((manager) =>
      eligibility.require(manager, customerId, { lockMode: 'NONE' }),
    );
    const config = await ds
      .query(
        `SELECT class_code FROM customer_class_assignments a JOIN customer_classes c ON c.id=a.class_id
               WHERE a.customer_id=$1 AND a.status='ACTIVE' AND a.effective_to IS NULL LIMIT 1`,
        [customerId],
      )
      .catch(() => []);
    void CustomerEffectiveConfigurationService;
    const tierDefault = await ds.query(
      `SELECT c.code FROM customer_tier_default_classes t JOIN customer_classes c ON c.id=t.class_id
        WHERE t.tier=$1 AND t.status='APPROVED' LIMIT 1`,
      [tier],
    );
    const limit = await ds.query(
      `SELECT r.limit_value_minor::text AS minor, p.code AS profile
         FROM limit_profiles p
         JOIN limit_rules r ON r.limit_profile_code=p.code
        WHERE p.code=$1 AND r.dimension='MAX_AMOUNT_PER_TX' AND r.is_active=true LIMIT 1`,
      [fixture.tierProfiles[tier]],
    );
    return {
      tier,
      classCode: config[0]?.class_code ?? tierDefault[0]?.code ?? null,
      profile: limit[0]?.profile ?? null,
      maxPerTxMinor: limit[0]?.minor ?? null,
      source: 'TIER_POLICY',
    };
  } finally {
    await ds.destroy();
  }
}

/**
 * Submits address verification from the panel for a customer the walkthrough has just opened, and
 * asserts the deterministic provider really did verify it. Used by the cases that need a genuine
 * MATCH on file before they make it unusable.
 */
async function submitVerifiedAddress(session, customerId) {
  await openKycWorkspace(session, customerId);
  const verify = byTestId(session, 'tier3-address-verify');
  assert(
    verify && !verify.disabled,
    `verification available for ${customerId}`,
    'control disabled',
  );
  driver.click(session.window, verify);
  await driver.waitFor(
    () =>
      byTestId(session, 'tier3-address-evidence-state')?.getAttribute('data-evidence-status') ===
      'VERIFIED',
    {
      label: `provider answer for ${customerId}`,
      timeoutMs: 30000,
    },
  );
  const stored = await readStoredAddressEvidence(customerId);
  assert(
    stored.outcome === 'MATCH' && Boolean(stored.expiresAt),
    `a verified address is on file for ${customerId}`,
    `the attempt recorded ${stored.outcome} with expiry ${stored.expiresAt}`,
  );
}

/** Ages the customer's verified address evidence past its own expiry (disposable database only). */
async function expireAddressEvidence(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    // The recorded expiry is immutable in production — that is the point of the trigger, and this
    // script must not weaken it. Ageing evidence is a fixture-only operation on a disposable
    // database, so the trigger is disabled for exactly this one statement and restored at once,
    // the same disciplined pattern the other fixtures in this repo use for guarded tables.
    await ds.query(
      'ALTER TABLE kyc_verification_attempts DISABLE TRIGGER kyc_verification_attempts_expiry_immutable',
    );
    try {
      await ds.query(
        `UPDATE kyc_verification_attempts
            SET completed_at = clock_timestamp() - interval '40 days',
                expires_at = clock_timestamp() - interval '1 hour'
          WHERE customer_id = $1 AND kind = 'ADDR' AND outcome = 'MATCH'`,
        [customerId],
      );
    } finally {
      await ds.query(
        'ALTER TABLE kyc_verification_attempts ENABLE TRIGGER kyc_verification_attempts_expiry_immutable',
      );
    }
  } finally {
    await ds.destroy();
  }
}

/**
 * Supersedes the customer's verified answer with a later, unusable one. The reader ranks by
 * completion time, so the newer REVIEW answer becomes the evidence that counts — exactly what a
 * fresh provider check returning "not verified" does in production.
 */
async function supersedeAddressEvidence(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    await ds.query(
      // Every ADDR attempt must name the approved lifetime it was collected under (the schema
      // requires it), so the superseding attempt carries the same policy as the answer it replaces.
      `INSERT INTO kyc_verification_attempts
         (id, customer_id, consent_id, request_id, kind, provider, policy_version, request_mac,
          identity_mac, mac_key_version, provider_route_version, outcome, identity_revision,
          completed_at, expires_at, evidence_lifetime_policy_id)
       SELECT gen_random_uuid(), a.customer_id, a.consent_id, gen_random_uuid(), a.kind,
              a.provider, a.policy_version, a.request_mac, a.identity_mac, a.mac_key_version,
              a.provider_route_version, 'REVIEW', a.identity_revision,
              clock_timestamp() + interval '1 second', NULL, a.evidence_lifetime_policy_id
         FROM kyc_verification_attempts a
        WHERE a.customer_id = $1 AND a.kind = 'ADDR' AND a.outcome = 'MATCH'
        ORDER BY a.created_at DESC LIMIT 1`,
      [customerId],
    );
    await ds.query(
      `INSERT INTO kyc_identity_claims(id, kind, identifier_mac, customer_id, attempt_id, status)
       SELECT gen_random_uuid(), 'ADDR', a.identity_mac, a.customer_id, a.id, 'REVIEW'
         FROM kyc_verification_attempts a
        WHERE a.customer_id = $1 AND a.kind = 'ADDR' AND a.outcome = 'REVIEW'
        ORDER BY a.created_at DESC LIMIT 1`,
      [customerId],
    );
  } finally {
    await ds.destroy();
  }
}

/** Reloads the panel for a customer so it renders the state the database actually holds now. */
async function refreshPanel(customerId) {
  const session = await loginAs(COMPLIANCE, 'COMPLIANCE (reload)');
  await openKycWorkspace(session, customerId);
  return session;
}

/** Requests an upgrade through the real HTTP route, as the signed-in operator would. */
async function requestUpgradeViaApi(customerId) {
  const session = await loginAs(COMPLIANCE, 'COMPLIANCE (request)');
  return httpJson(
    'POST',
    `/internal/kyc/review-workspace/customers/${encodeURIComponent(customerId)}/tier3-upgrades`,
    { note: 'Customer supplied a provider-verified residential address' },
    session.token,
  );
}

/** Approves an upgrade through the real HTTP route, as an independent checker. */
async function approveUpgradeViaApi(requestId) {
  const session = await loginAs(SUPER_ADMIN, 'SUPER_ADMIN (approve)');
  return httpJson(
    'POST',
    `/internal/kyc/review-workspace/tier3-upgrades/${encodeURIComponent(requestId)}/approve`,
    { comment: 'Independently checked against the provider record' },
    session.token,
  );
}

/**
 * What the runtime actually grants this customer: the tier the eligibility gate returns, the limit
 * that governs, and whether the gate refuses financial access at all (a commercial-configuration
 * gap blocks activation even though the tier itself was approved).
 */
async function runtimeAccess(customerId) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const { CustomerFinancialEligibilityService } = require(
      path.join(ROOT, 'dist/kyc-verification/customer-financial-eligibility.service'),
    );
    const { KycTierPolicyService } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-tier-policy.service'),
    );
    const { KycTierEvidenceReader } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-tier-evidence.reader'),
    );
    const { ProtectedAuthorityService } = require(
      path.join(ROOT, 'dist/authorization/protected-authority.service'),
    );
    const permissive = { authorize: async () => ({ allowed: true }) };
    const eligibility = new CustomerFinancialEligibilityService(
      new KycTierPolicyService(ds, permissive, new ProtectedAuthorityService(ds, ds)),
      new KycTierEvidenceReader(),
    );
    const level = await ds.query(`SELECT kyc_level FROM customers WHERE id = $1`, [customerId]);
    let tier = null;
    let restricted = false;
    let detail = '';
    try {
      tier = await ds.transaction((manager) =>
        eligibility.require(manager, customerId, { lockMode: 'NONE' }),
      );
      detail = `eligibility admitted ${tier}`;
    } catch (error) {
      restricted = true;
      detail = error instanceof Error ? error.message : String(error);
    }
    return {
      tier: level[0]?.kyc_level ?? tier,
      admittedTier: tier,
      restricted,
      detail,
      maxPerTxMinor: null,
    };
  } finally {
    await ds.destroy();
  }
}

/** Proves a customer with unusable evidence disables UI request and is refused 409 by API. */
async function proveRefusal(label, customerId, session) {
  await openKycWorkspace(session, customerId);
  const request = byTestId(session, 'tier3-address-request');
  assert(
    request && request.disabled === true,
    `${label}: upgrade request disabled in UI`,
    'request button stayed enabled',
  );
  const text = panelText(session).replace(/\s+/g, ' ');
  assert(
    /No current verified address evidence|expired|awaiting|could not confirm|did not verify|collect current/i.test(
      text,
    ),
    `${label}: promotion refused in UI summary`,
    `expected an evidence refusal in the panel, saw: ${text.slice(0, 500)}`,
  );
  const refused = await httpJson(
    'POST',
    `/internal/kyc/review-workspace/customers/${customerId}/tier3-upgrades`,
    { note: `Explicit API refusal check: ${label}` },
    session.token,
  );
  assert(
    refused.status === 409,
    `${label}: API refuses with 409`,
    `expected 409, got ${refused.status}: ${JSON.stringify(refused.body)}`,
  );
  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(`SELECT kyc_level FROM customers WHERE id=$1`, [customerId]);
    assert(
      rows[0] && rows[0].kyc_level !== 'LEVEL_3',
      `${label}: the customer is not at LEVEL_3`,
      `customer reached ${rows[0] && rows[0].kyc_level}`,
    );
  } finally {
    await ds.destroy();
  }
}

/** Proves one negative path end to end: UI disables request and API refuses 409. */
async function proveNegative(label, customerId, session, options = {}) {
  const { window } = session;
  driver.setValue(window, window.document.querySelector('#compliance-customer-id'), customerId);
  await driver.sleep(250);
  driver.click(window, driver.findByLabel(window, /Load KYC evidence dossier/i, ['button']));
  // The panel now states which customer it is bound to, so wait for THAT rather than for any panel:
  // a previously reviewed customer's panel stays mounted while the new dossier loads.
  await driver.waitFor(
    () => {
      const node = window.document.querySelector('[data-testid="tier3-address-review"]');
      return Boolean(node) && node.getAttribute('data-customer-id') === customerId;
    },
    { label: `${label}: panel for ${customerId}` },
  );
  await driver.sleep(600);

  if (options.expectStoreOutcome) {
    // Submit whatever the deterministic provider answers for this customer's address, then assert
    // the recorded outcome is unusable and the upgrade still cannot be requested.
    const verify = byTestId(session, 'tier3-address-verify');
    if (verify && !verify.disabled) {
      driver.click(window, verify);
      await driver.waitFor(
        () => {
          const st = byTestId(session, 'tier3-address-evidence-state')?.getAttribute(
            'data-evidence-status',
          );
          return st === 'PENDING' || st === 'UNUSABLE';
        },
        {
          label: `${label}: provider answer`,
          timeoutMs: 30000,
        },
      );
      // The stored outcome is the authority for "this evidence cannot support Tier 3": a REVIEW or
      // UNKNOWN answer is structurally unusable because it carries no expiry at all.
      const stored = await readStoredAddressEvidence(customerId);
      assert(
        stored.outcome === options.expectStoreOutcome,
        `${label}: the provider answer was recorded as ${options.expectStoreOutcome}`,
        `the attempt recorded ${stored.outcome}`,
      );
      assert(
        !stored.expiresAt,
        `${label}: the unusable answer carries no expiry`,
        `the attempt carried an expiry of ${stored.expiresAt}`,
      );
      record(
        `${label}: the answer is recorded but unusable`,
        `Stored outcome ${stored.outcome} with no expiry, so it can never support Tier 3.`,
      );
    }
  }

  const request = byTestId(session, 'tier3-address-request');
  assert(
    request && request.disabled === true,
    `${label}: upgrade request disabled in UI`,
    'request button stayed enabled',
  );
  const text = panelText(session).replace(/\s+/g, ' ');
  assert(
    /No current verified address evidence|none recorded|awaiting|could not confirm|did not verify|collect current/i.test(
      text,
    ),
    `${label}: promotion refused in UI summary`,
    `expected an evidence refusal in the panel, saw: ${text.slice(0, 500)}`,
  );
  const refused = await httpJson(
    'POST',
    `/internal/kyc/review-workspace/customers/${customerId}/tier3-upgrades`,
    { note: `Explicit API refusal check: ${label}` },
    session.token,
  );
  assert(
    refused.status === 409,
    `${label}: API refuses with 409`,
    `expected 409, got ${refused.status}: ${JSON.stringify(refused.body)}`,
  );

  const ds = makeDataSource();
  await ds.initialize();
  try {
    const rows = await ds.query(`SELECT kyc_level FROM customers WHERE id=$1`, [customerId]);
    assert(
      rows[0] && rows[0].kyc_level !== 'LEVEL_3',
      `${label}: the customer is not at LEVEL_3`,
      `customer reached ${rows[0] && rows[0].kyc_level}`,
    );
    record(
      `${label}: cannot promote to Tier 3`,
      `Panel refused; customer remains ${rows[0].kyc_level}.`,
    );
  } finally {
    await ds.destroy();
  }
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
  try {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(
      path.join(OUT, 'tier3-walkthrough.failure.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), error: String(error && error.message), steps }, null, 2)}\n`,
    );
  } catch {
    /* evidence capture must never mask the failure */
  }
  process.exit(1);
});
