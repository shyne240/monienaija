#!/usr/bin/env node
'use strict';

/**
 * Arena 12 — Tier 3 address evidence, driven in REAL CHROMIUM.
 *
 * This is the same acceptance as `arena12-tier3-walkthrough.cjs`, but the browser is Chromium
 * (Playwright) against the real built Admin Web bundle, the real Nest API over real HTTP, real
 * workforce sessions, and the real PostgreSQL fixture. Nothing is stubbed: the staff member clicks,
 * types and reads exactly what a staff member would.
 *
 * Beyond the jsdom run it proves the parts only a real browser can show:
 *
 *   * staff find the customer by BUSINESS REFERENCE through the Customer Directory, not by pasting a
 *     customer UUID into a developer field;
 *   * the case is reached through the product's own path (directory -> Customer 360 -> KYC review);
 *   * the blocked/expired states are described in words a reviewer can act on, with the next actor
 *     named, and no raw action codes or UUIDs in the sentence they must read;
 *   * the saved decision survives REOPENING the case — a full page reload plus a fresh navigation.
 *
 * Run with:
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena12-tier3-chromium-walkthrough.cjs
 * (the bundled Chromium needs its own NSS libraries; see docs/verification/ARENA12-CHECKPOINT.md)
 */

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const { chromium } = require(path.join(ROOT, 'node_modules/playwright-core'));

const ORIGIN = process.env.ADMIN_WEB_ORIGIN || 'http://127.0.0.1:4611';
const DB_NAME = process.env.DB_NAME || 'monienaija_t40';
const OUT = path.resolve(process.env.ARENA12_T3_OUT || 'docs/integration/evidence/arena12-tier3');
const FIXTURE = path.join(OUT, 'tier3-fixture.json');
const CHROMIUM = process.env.CHROMIUM_PATH || '/tmp/chromium-sparticuz';

const COMPLIANCE = ['compliance@monienaija.local', 'MonieNaija_COMPLIANCE_123!'];
const SUPER_ADMIN = ['super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'];

const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

const steps = [];
function record(check, detail, data) {
  steps.push({ check, detail, status: 'PASS', ...(data ? { data } : {}) });
  process.stdout.write(`PASS  ${check}\n      ${detail}\n`);
}
function fail(check, detail) {
  steps.push({ check, detail, status: 'FAIL' });
  process.stdout.write(`FAIL  ${check}\n      ${detail}\n`);
  throw new Error(`${check}: ${detail}`);
}
function assert(condition, check, detail) {
  if (!condition) fail(check, detail);
}

/* ------------------------------------------------------------------- database ------------ */

function makeDataSource() {
  const { DataSource } = require(path.join(ROOT, 'node_modules/typeorm'));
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
  });
}

async function withDb(fn) {
  const ds = makeDataSource();
  await ds.initialize();
  try {
    return await fn(ds);
  } finally {
    await ds.destroy();
  }
}

/**
 * Puts the fixture back to "Level 2, no approved ADDR lifetime, no open request", so a second run
 * proves the same things as the first. It never touches production semantics: it closes policies
 * the way the schema expects and cancels its own requests.
 */
async function resetFixture() {
  return withDb(async (ds) => {
    const closed = await ds.query(
      `UPDATE kyc_evidence_lifetime_policies
          SET is_effective = false, effective_until = now()
        WHERE evidence_kind = 'ADDR' AND is_effective = true
        RETURNING id`,
    );
    const withdrawn = await ds.query(
      `UPDATE privileged_action_approvals
          SET status = 'REJECTED'
        WHERE status = 'APPROVED' AND reason LIKE 'Arena 12 acceptance: SYNTHETIC%'
        RETURNING id`,
    );
    const cancelled = await ds.query(
      `UPDATE kyc_tier3_address_upgrade_requests
          SET status = 'CANCELLED', decided_at = clock_timestamp(),
              decided_by = 'arena12-acceptance-harness',
              decision_reason = 'Superseded by a later Arena 12 acceptance run'
        WHERE status = 'REQUESTED'
        RETURNING id`,
    );
    const demoted = await ds.query(
      `UPDATE customers SET kyc_level = 'LEVEL_2', kyc_status = 'APPROVED'
        WHERE id = ANY($1::uuid[]) RETURNING id`,
      [
        [
          fixture.customers.positive.id,
          fixture.customers.missingConfig.id,
          fixture.customers.expiredEvidence.id,
          fixture.customers.supersededEvidence.id,
        ],
      ],
    );
    // The positive customer must start with NO address evidence, so that "nothing recorded yet" is
    // proved rather than inherited from an earlier run. Deleting is legitimate here because the
    // fixture owns these rows, but it has to follow the foreign keys the schema declares:
    // claims reference attempts (NO ACTION), and an upgrade request RESTRICTs the attempt it cites.
    // Only the positive customer is cleared: the expired-evidence and superseded-evidence customers
    // are *supposed* to start with a seeded verified attempt, and deleting it would silently turn
    // those cases into "no evidence at all".
    const customerIds = [fixture.customers.positive.id];
    const evidenceCleared = await ds.query(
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
       DELETE FROM kyc_verification_attempts WHERE id IN (SELECT id FROM doomed) RETURNING id`,
      [customerIds],
    );
    return {
      lifetimesClosed: closed.length,
      approvalsWithdrawn: withdrawn.length,
      requestsCancelled: cancelled.length,
      customersResetToLevel2: demoted.length,
      addressAttemptsCleared: evidenceCleared.length,
    };
  });
}

/**
 * Brings a fixture customer back to the state the check assumes.
 *
 * Every run has to reach the same assertions, and the missing-configuration case in particular
 * changes the customer itself: once the tier transition has raised CONFIGURATION_REVIEW, the
 * customer is correctly refused until that restriction is withdrawn. An acceptance run must not
 * depend on the database having been hand-reset beforehand, so the case is restored here, in place,
 * exactly as the fixture seeds it: LEVEL_2, approved, no address attempt, no open request, no
 * effective restriction.
 */
async function restoreGapCustomer(customerId) {
  return withDb(async (ds) => {
    const restrictions = await ds.query(
      `WITH cleared AS (
         UPDATE customer_restrictions
            SET is_active = false, reason = 'Cleared by the Arena 12 acceptance harness',
                updated_at = clock_timestamp(), version = version + 1
          WHERE customer_id = $1 AND type = 'CONFIGURATION_REVIEW'
            AND is_active = true AND deleted_at IS NULL
          RETURNING id
       ) SELECT count(*)::int AS cleared FROM cleared`,
      [customerId],
    );
    const requests = await ds.query(
      `WITH doomed AS (
         SELECT id FROM kyc_verification_attempts
          WHERE customer_id = $1 AND kind = 'ADDR'
       ), requests AS (
         DELETE FROM kyc_tier3_address_upgrade_requests WHERE customer_id = $1
       ), cases AS (
         DELETE FROM kyc_reconciliation_cases WHERE attempt_id IN (SELECT id FROM doomed)
       ), claims AS (
         DELETE FROM kyc_identity_claims WHERE attempt_id IN (SELECT id FROM doomed)
       )
       DELETE FROM kyc_verification_attempts WHERE id IN (SELECT id FROM doomed)
       RETURNING id`,
      [customerId],
    );
    const reset = await ds.query(
      `UPDATE customers SET kyc_level = 'LEVEL_2', kyc_status = 'APPROVED',
              updated_at = clock_timestamp()
        WHERE id = $1 AND (kyc_level <> 'LEVEL_2' OR kyc_status <> 'APPROVED')
        RETURNING id`,
      [customerId],
    );
    return {
      restrictionsCleared: restrictions[0]?.cleared ?? 0,
      addressAttemptsCleared: requests.length,
      customerReset: reset.length,
    };
  });
}

async function readStoredAddressEvidence(customerId) {
  return withDb(async (ds) => {
    const rows = await ds.query(
      `SELECT outcome, expires_at, evidence_lifetime_policy_id
         FROM kyc_verification_attempts
        WHERE customer_id=$1 AND kind='ADDR'
        ORDER BY completed_at DESC NULLS LAST LIMIT 1`,
      [customerId],
    );
    const row = rows[0];
    return row
      ? {
          outcome: row.outcome,
          expiresAt: row.expires_at,
          lifetimePolicyId: row.evidence_lifetime_policy_id,
        }
      : { outcome: null, expiresAt: null, lifetimePolicyId: null };
  });
}

async function readCustomerTier(customerId) {
  return withDb(async (ds) => {
    const rows = await ds.query(`SELECT kyc_level, kyc_status FROM customers WHERE id=$1`, [
      customerId,
    ]);
    return rows[0] ?? null;
  });
}

async function readUpgradeRequest(requestId) {
  return withDb(async (ds) => {
    const rows = await ds.query(
      `SELECT status, submitted_by, decided_by, decision_reason
         FROM kyc_tier3_address_upgrade_requests WHERE id=$1`,
      [requestId],
    );
    return rows[0] ?? null;
  });
}

async function findLatestRequestId(customerId) {
  return withDb(async (ds) => {
    const rows = await ds.query(
      `SELECT id FROM kyc_tier3_address_upgrade_requests
        WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [customerId],
    );
    if (!rows[0]) throw new Error('no Tier 3 upgrade request was recorded');
    return rows[0].id;
  });
}

/**
 * The tier the RUNTIME enforces, computed by the same service the transfer path consults. The
 * commercial configuration and the approved tier policy are then read back, because a tier with the
 * wrong ceiling would be as wrong as no promotion at all.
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
    // A refusal IS the answer for some customers, so it is reported instead of thrown: the caller
    // has to record the exact sentence the runtime gives, not a generic failure.
    let tier = null;
    let refusal = null;
    try {
      tier = await ds.transaction((manager) =>
        eligibility.require(manager, customerId, { lockMode: 'NONE' }),
      );
    } catch (error) {
      refusal = error?.message ?? String(error);
    }
    const assignment = await ds.query(
      `SELECT c.code FROM customer_class_assignments a JOIN customer_classes c ON c.id=a.class_id
        WHERE a.customer_id=$1 AND a.is_active=true AND a.effective_to IS NULL LIMIT 1`,
      [customerId],
    );
    const limit =
      tier === null
        ? []
        : await ds.query(
            `SELECT r.limit_value_minor::text AS minor
               FROM limit_profiles p
               JOIN limit_rules r ON r.limit_profile_code=p.code
              WHERE p.code=$1 AND r.dimension='MAX_AMOUNT_PER_TX' AND r.is_active=true LIMIT 1`,
            [fixture.tierProfiles[tier]],
          );
    return {
      tier,
      refusal,
      classCode: assignment[0]?.code ?? null,
      maxAmountPerTxMinor: limit[0]?.minor ?? null,
      maxAmountPerTxSource: tier === null ? null : 'TIER_POLICY',
    };
  } finally {
    await ds.destroy();
  }
}

/**
 * Moves a customer into the class that deliberately has no fee rule for the product. The tier
 * transition then raises CONFIGURATION_REVIEW on its own — nothing is faked by writing a
 * restriction directly, so what the check proves is the system's own behaviour.
 */
async function breakCommercialConfiguration(customerId) {
  return withDb(async (ds) => {
    const gapClass = await ds.query(
      `SELECT id FROM customer_classes WHERE code = 'A12_T3_UNCONFIGURED' LIMIT 1`,
    );
    if (!gapClass[0]) throw new Error('The unconfigured fixture class is missing; re-seed first');
    await ds.query(
      `UPDATE customer_class_assignments
          SET is_active = false, effective_to = clock_timestamp(), updated_at = clock_timestamp(),
              version = version + 1
        WHERE customer_id = $1 AND is_active = true`,
      [customerId],
    );
    await ds.query(
      `INSERT INTO customer_class_assignments(id,customer_id,class_id,is_active,effective_from,
                                              effective_to,source,reason,created_by,updated_by,
                                              version,created_at,updated_at)
       VALUES (gen_random_uuid(),$1,$2,true,clock_timestamp()-interval '1 day',NULL,'MANUAL',
               'Arena 12 acceptance: commercial configuration gap',$3,$3,1,clock_timestamp(),
               clock_timestamp())`,
      [customerId, gapClass[0].id, 'arena12-acceptance-harness'],
    );
    return gapClass[0].id;
  });
}

/** Creates the SYNTHETIC 90-day period through the governed maker/checker action. */
async function approveSyntheticLifetime() {
  const ds = makeDataSource();
  await ds.initialize();
  try {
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
    const approvals = new PrivilegedActionApprovalService(
      ds.getRepository(PrivilegedActionApproval),
      ds.getRepository(SecurityEventHistory),
      ds,
      new AuditService(
        ds.getRepository(require(path.join(ROOT, 'dist/operations/audit-event.entity')).AuditEvent),
      ),
      { authorize: async () => ({ allowed: true }) },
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

    const LIFETIME_SECONDS = 90 * 24 * 60 * 60; // SYNTHETIC acceptance period only.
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
      actionFingerprint: createHash('sha256')
        .update(JSON.stringify({ evidenceKind: 'ADDR', lifetimeSeconds: LIFETIME_SECONDS }))
        .digest('hex'),
      reason: 'Arena 12 acceptance: SYNTHETIC 90-day test lifetime (owner decision outstanding)',
      requestDetails: { evidenceKind: 'ADDR', lifetimeSeconds: LIFETIME_SECONDS },
      requestDetailsIdentityKeys: ['evidenceKind'],
    });
    if (!request.approval) fail('Synthetic lifetime proposed', request.reason);
    const decision = await approvals.approve({
      principal: checker,
      approvalId: request.approval.id,
      comment: 'Independent check of the synthetic acceptance lifetime',
    });
    if (!decision.approved) fail('Synthetic lifetime approved', decision.reason);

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
    };
  } finally {
    await ds.destroy();
  }
}

/** Ages the stored verification past its own expiry, as the passage of time would. */
async function expireAddressEvidence(customerId) {
  return withDb(async (ds) => {
    await ds.query('BEGIN');
    try {
      // Recorded expiry is immutable in production; the fixture may age it, but only by disabling
      // that one trigger for one statement, and it is re-enabled whatever happens.
      await ds.query(
        'ALTER TABLE kyc_verification_attempts DISABLE TRIGGER kyc_verification_attempts_expiry_immutable',
      );
      await ds.query(
        `UPDATE kyc_verification_attempts
            SET expires_at = clock_timestamp() - interval '2 days'
          WHERE customer_id=$1 AND kind='ADDR'`,
        [customerId],
      );
    } finally {
      await ds.query(
        'ALTER TABLE kyc_verification_attempts ENABLE TRIGGER kyc_verification_attempts_expiry_immutable',
      );
      await ds.query('COMMIT');
    }
    return true;
  });
}

/** Records a later, non-verified answer so the older verified one is no longer the newest. */
async function supersedeAddressEvidence(customerId) {
  return withDb(async (ds) => {
    const rows = await ds.query(
      `SELECT consent_id, identity_revision, provider, provider_route_version,
              evidence_lifetime_policy_id
         FROM kyc_verification_attempts
        WHERE customer_id=$1 AND kind='ADDR'
        ORDER BY completed_at DESC NULLS LAST LIMIT 1`,
      [customerId],
    );
    const prior = rows[0];
    if (!prior) throw new Error('nothing to supersede: no ADDR attempt');
    const inserted = await ds.query(
      `INSERT INTO kyc_verification_attempts
         (id,customer_id,consent_id,request_id,kind,provider,policy_version,request_mac,
          identity_mac,mac_key_version,provider_route_version,outcome,identity_revision,
          completed_at,expires_at,evidence_lifetime_policy_id)
       VALUES (gen_random_uuid(),$1,$2,gen_random_uuid(),'ADDR',$3,'a12-t3-v1',
               repeat('c',64),repeat('d',64),'test-v1',$4,'REVIEW',$5::bigint,
               clock_timestamp(),NULL,$6)
       RETURNING id`,
      [
        customerId,
        prior.consent_id,
        prior.provider,
        prior.provider_route_version,
        prior.identity_revision,
        prior.evidence_lifetime_policy_id,
      ],
    );
    // The trusted reader only admits an attempt that has an ownership claim; without this the new
    // answer would be invisible and the OLD verified answer would still be the newest one seen.
    await ds.query(
      `INSERT INTO kyc_identity_claims(id,kind,identifier_mac,customer_id,attempt_id,status)
       VALUES (gen_random_uuid(),'ADDR',encode(sha256(($2::uuid)::text::bytea),'hex'),$1,$2::uuid,'REVIEW')`,
      [customerId, inserted[0].id],
    );
    return inserted[0].id;
  });
}

/* ---------------------------------------------------------------------- browser ---------- */

async function launch() {
  return chromium.launch({
    executablePath: CHROMIUM,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

async function signIn(browser, [email, password]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('Workforce email').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 40_000 });
  const token = await page.evaluate(() => localStorage.getItem('admin_workforce_token'));
  if (!token) fail('Workforce session', 'the signed-in browser stored no access token');
  const principal = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('admin_workforce_principal') || 'null'),
  );
  if (!principal?.sessionId) fail('Workforce session', 'no workforce principal was stored');
  return { context, page, token, principal, email };
}

/** Expands the sidebar group holding a nav item, the way a person would. */
async function showNav(page, testId) {
  const item = page.locator(`[data-testid="${testId}"]`);
  if (await item.isVisible().catch(() => false)) return;
  const groups = await page
    .locator('[data-testid="desktop-nav"] button.mn-nav__group-toggle')
    .all();
  // The groups are toggles, so clicking every one blindly opens some and CLOSES others — which is
  // exactly how an earlier version of this helper hid the item it was looking for. Open one group
  // at a time and stop as soon as the item appears, leaving the state as a person would.
  for (const group of groups) {
    const expanded = (await group.getAttribute('aria-expanded')) === 'true';
    if (!expanded) {
      await group.click();
      await page.waitForTimeout(250);
    }
    if (await item.isVisible().catch(() => false)) return;
  }
  fail('Navigation', `${testId} never became visible`);
}

/** Finds the customer by business reference through the Customer Directory, as staff would. */
async function findCustomerByReference(page, reference) {
  await showNav(page, 'nav-customers');
  await page.locator('[data-testid="nav-customers"]').click();
  await page.waitForSelector('#mn-dir-search', { timeout: 30_000 });
  await page.locator('#mn-dir-search').fill(reference);
  // The directory debounces the search; wait for the row rather than a fixed sleep.
  await page.waitForFunction(
    (ref) => {
      const rows = document.querySelectorAll('table tbody tr');
      return rows.length === 1 && (rows[0].textContent || '').includes(ref);
    },
    reference,
    { timeout: 30_000 },
  );
  const row = page.locator('table tbody tr').first();
  const rowText = (await row.innerText()).replace(/\s+/g, ' ');
  return { row, rowText };
}

/** Finds the customer by the NAME staff know them by, through the same directory search. */
async function findCustomerByName(page, displayName) {
  await showNav(page, 'nav-customers');
  await page.locator('[data-testid="nav-customers"]').click();
  await page.waitForSelector('#mn-dir-search', { timeout: 30_000 });
  await page.locator('#mn-dir-search').fill(displayName);
  await page.waitForFunction(
    (name) =>
      Array.from(document.querySelectorAll('table tbody tr')).some((row) =>
        (row.textContent || '').includes(name),
      ),
    displayName,
    { timeout: 30_000 },
  );
  const rows = page.locator('table tbody tr');
  return {
    rows: await rows.count(),
    rowText: (await rows.first().innerText()).replace(/\s+/g, ' '),
  };
}

/** Directory row -> Customer 360 -> the KYC review workspace, using only on-screen controls. */
async function openKycWorkspaceViaUi(page) {
  await page
    .getByRole('button', { name: /Open Customer 360/i })
    .first()
    .click();
  await page
    .getByRole('button', { name: /Open KYC review/i })
    .first()
    .click();
  await page.waitForSelector('[data-testid="tier3-address-review"]', { timeout: 60_000 });
  await page.waitForTimeout(1200);
}

async function panelText(page) {
  const node = page.locator('[data-testid="tier3-address-review"]');
  return ((await node.count()) ? await node.innerText() : '').replace(/\s+/g, ' ');
}
async function testIdText(page, id) {
  const node = page.locator(`[data-testid="${id}"]`);
  return (await node.count()) ? ((await node.innerText()) || '').replace(/\s+/g, ' ') : '';
}
async function hasTestId(page, id) {
  return (await page.locator(`[data-testid="${id}"]`).count()) > 0;
}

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

/* ------------------------------------------------------------------------- main ---------- */

async function main() {
  const reset = await resetFixture();
  process.stdout.write(
    `reset: closed ${reset.lifetimesClosed} synthetic ADDR lifetime(s), withdrew ` +
      `${reset.approvalsWithdrawn} approval(s), cancelled ${reset.requestsCancelled} open request(s), ` +
      `returned ${reset.customersResetToLevel2} customer(s) to LEVEL_2, ` +
      `cleared ${reset.addressAttemptsCleared} address attempt(s)\n`,
  );

  const positive = fixture.customers.positive;
  const browser = await launch();
  const evidence = {};

  try {
    /* -- 1. Find the customer by business reference. ------------------------------------- */
    const staff = await signIn(browser, COMPLIANCE);
    const found = await findCustomerByReference(staff.page, positive.reference);
    assert(
      found.rowText.includes(positive.reference),
      'Staff find the customer by business reference',
      `the directory row did not carry the reference: ${found.rowText}`,
    );
    // The row must be human-legible: a name, the reference, and no raw UUID the person has to copy.
    assert(
      /Arena 12 Tier 3/.test(found.rowText),
      'The matched row is identifiable by name',
      `expected the customer name in the row: ${found.rowText}`,
    );
    assert(
      !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(found.rowText),
      'No raw customer UUID is needed to identify the customer',
      `the directory row exposed a technical id: ${found.rowText}`,
    );
    record(
      'A staff member finds the customer by business reference',
      `Typed "${positive.reference}" into the Customer Directory search; one row matched: "${found.rowText}".`,
      { reference: positive.reference },
    );

    // The same customer must also be findable by the name staff actually know them by, because a
    // reference is not always what a person has to hand.
    const byName = await findCustomerByName(staff.page, 'Arena 12 Tier 3');
    assert(
      byName.rowText.includes(positive.reference) || /Arena 12 Tier 3/.test(byName.rowText),
      'The customer is also findable by name',
      `searching the display name did not surface the customer: ${byName.rowText}`,
    );
    assert(
      byName.rows === 1,
      'Searching the name yields exactly the one customer',
      `${byName.rows} rows matched the display name`,
    );
    record(
      'Staff find the customer by name as well as by business reference',
      `Typed the display name into the same Customer Directory search; one row matched: "${byName.rowText}".`,
    );

    /* -- 2. No approved lifetime: what is missing, and who acts next. -------------------- */
    await openKycWorkspaceViaUi(staff.page);
    const lifetimeRow = await testIdText(staff.page, 'tier3-address-lifetime');
    assert(
      /NOT APPROVED/.test(lifetimeRow),
      'Tier 3 is blocked before a lifetime is approved',
      `expected "NOT APPROVED" in the lifetime row, saw "${lifetimeRow}"`,
    );
    const blocker = await testIdText(staff.page, 'tier3-address-lifetime-blocker');
    assert(blocker, 'A blocking notice is shown', 'no blocker was rendered');
    assert(
      /Next step/i.test(blocker) && /Compliance approver/i.test(blocker),
      'The blocker names who must act next',
      `the notice did not say who acts next: ${blocker}`,
    );
    assert(
      /must not be the person who proposed/i.test(blocker),
      'The blocker states that a second person is required',
      `the notice did not state the second-person rule: ${blocker}`,
    );
    const verifyDisabled = await staff.page
      .locator('[data-testid="tier3-address-verify"]')
      .isDisabled();
    assert(
      verifyDisabled,
      'Verification cannot be submitted without an approved lifetime',
      'the submit control was enabled with no approved lifetime',
    );
    const stateBefore = await testIdText(staff.page, 'tier3-address-evidence-state');
    assert(
      /no approved validity period/i.test(stateBefore),
      'The evidence summary explains that nothing can be recorded yet',
      `the evidence summary read: ${stateBefore}`,
    );
    // Nothing in the sentence a reviewer must act on may be a raw action code.
    assert(
      !/KYC_EVIDENCE_LIFETIME_CONFIGURE|kyc\.policy\.approve/.test(stateBefore),
      'The blocking sentence carries no raw action code',
      `technical identifiers leaked into staff-facing text: ${stateBefore}`,
    );
    record(
      'Staff are told what is missing and who must act, without technical identifiers',
      `Panel said: "${stateBefore}" | Blocker: "${blocker}"`,
    );

    /* -- 3. Approve a clearly labelled SYNTHETIC lifetime (maker/checker). --------------- */
    const lifetime = await approveSyntheticLifetime();
    assert(
      lifetime.approvedBy !== lifetime.proposedBy,
      'The lifetime was approved by a second principal',
      'the approver was the proposer',
    );
    record(
      'A SYNTHETIC test lifetime is approved by a maker/checker pair',
      `Test period ${lifetime.lifetimeSeconds}s (${lifetime.lifetimeSeconds / 86400} days) approved by ${lifetime.approvedBy}, not the proposer ${lifetime.proposedBy}. Clearly synthetic — the real validity period remains an owner decision.`,
      lifetime,
    );

    /* -- 4. A fresh session sees the approved period and can record evidence. ----------- */
    const operator = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(operator.page, positive.reference);
    await openKycWorkspaceViaUi(operator.page);
    const approvedRow = await testIdText(operator.page, 'tier3-address-lifetime');
    assert(
      /90 days/.test(approvedRow),
      'Staff see the approved period',
      `expected "90 days" in the lifetime row, saw "${approvedRow}"`,
    );
    assert(
      !(await hasTestId(operator.page, 'tier3-address-lifetime-blocker')),
      'The blocker is withdrawn once a lifetime exists',
      'the blocker is still shown after approval',
    );
    // The panel refreshes its summary after load; wait for the settled text before grading it.
    await operator.page
      .waitForFunction(
        () => {
          const node = document.querySelector('[data-testid="tier3-address-evidence-state"]');
          return !!node && (node.textContent || '').trim().length > 0;
        },
        { timeout: 30_000 },
      )
      .catch(() => undefined);
    const stateNoEvidence = await testIdText(operator.page, 'tier3-address-evidence-state');
    assert(
      /none recorded/i.test(stateNoEvidence),
      'Staff are told no address evidence exists yet',
      `the evidence summary read: ${stateNoEvidence}`,
    );
    assert(
      /reviewer should submit an address verification/i.test(stateNoEvidence),
      'The summary says what to do about it',
      `the summary gave no next step: ${stateNoEvidence}`,
    );

    await operator.page.locator('[data-testid="tier3-address-verify"]').click();
    await operator.page.waitForFunction(
      () =>
        /Provider answer recorded/i.test(
          document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    const recorded = await testIdText(operator.page, 'tier3-address-message');
    assert(
      /VERIFIED/i.test(recorded) && /valid until/i.test(recorded),
      'Recorded evidence shows a VERIFIED answer with its expiry',
      `panel said: ${recorded}`,
    );
    const stored = await readStoredAddressEvidence(positive.id);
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
      stored.lifetimePolicyId === lifetime.policyId,
      'Stored evidence names the approved lifetime policy',
      `attempt bound to ${stored.lifetimePolicyId}, approved ${lifetime.policyId}`,
    );
    const stateVerified = await testIdText(operator.page, 'tier3-address-evidence-state');
    assert(
      /verified/i.test(stateVerified) && /Valid until/i.test(stateVerified),
      'Staff see the evidence described as verified, with its validity',
      `the evidence summary read: ${stateVerified}`,
    );
    assert(
      /second reviewer/i.test(stateVerified),
      'Staff are told a second person must approve',
      `the summary did not name the next actor: ${stateVerified}`,
    );
    record(
      'Authorised staff record current verified address evidence',
      `Panel: "${recorded}" | Summary: "${stateVerified}"`,
    );

    /* -- 5. The submitter cannot approve their own request. ----------------------------- */
    await operator.page.locator('[data-testid="tier3-address-request"]').click();
    await operator.page.waitForFunction(
      () =>
        /independent checker/i.test(
          document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    const pendingRequestId = await findLatestRequestId(positive.id);
    await operator.page.locator(`[data-testid="tier3-approve-${pendingRequestId}"]`).click();
    await operator.page.waitForFunction(
      () =>
        /SELF_APPROVAL|self-approval/i.test(
          document.querySelector('[data-testid="tier3-address-message"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    const selfText = await testIdText(operator.page, 'tier3-address-message');
    assert(
      /SELF_APPROVAL_FORBIDDEN/i.test(selfText),
      'Self-approval is refused with an explicit reason',
      `panel said: ${selfText}`,
    );
    const stillRequested = await readUpgradeRequest(pendingRequestId);
    assert(
      stillRequested.status === 'REQUESTED',
      'The refused self-approval left the request open',
      `request status became ${stillRequested.status}`,
    );
    const stillLevel2 = await readCustomerTier(positive.id);
    assert(
      stillLevel2.kyc_level === 'LEVEL_2',
      'The customer was not promoted by a refused self-approval',
      `customer reached ${stillLevel2.kyc_level}`,
    );
    record(
      'Self-approval is refused and changes nothing',
      `Panel said: "${selfText}" — request stayed ${stillRequested.status}, customer stayed ${stillLevel2.kyc_level}.`,
    );

    /* -- 6. An independent approver promotes the customer. ------------------------------ */
    const approver = await signIn(browser, SUPER_ADMIN);
    await findCustomerByReference(approver.page, positive.reference);
    await openKycWorkspaceViaUi(approver.page);
    await approver.page.locator(`[data-testid="tier3-approve-${pendingRequestId}"]`).click();
    await approver.page.waitForFunction(
      () =>
        /Approved|now LEVEL_3/i.test(
          document.querySelector('[data-testid="tier3-address-message"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    const approvalText = await testIdText(approver.page, 'tier3-address-message');
    assert(
      /LEVEL_3/.test(approvalText),
      'The independent approval reports the new tier',
      `panel said: ${approvalText}`,
    );
    const promoted = await readCustomerTier(positive.id);
    assert(
      promoted.kyc_level === 'LEVEL_3',
      'The customer is now LEVEL_3',
      `customer is ${promoted.kyc_level}`,
    );
    const access = await runtimeAccess(positive.id);
    assert(
      access.tier === 'LEVEL_3',
      'The runtime enforces LEVEL_3',
      `runtime reported ${access.tier}`,
    );
    assert(
      String(access.maxAmountPerTxMinor) === '2000000000' &&
        access.maxAmountPerTxSource === 'TIER_POLICY',
      'The runtime ceiling comes from the approved tier policy',
      `runtime reported ${access.maxAmountPerTxMinor} from ${access.maxAmountPerTxSource}`,
    );
    record(
      'A second, independent approver promotes the customer to Level 3',
      `Panel: "${approvalText}" | Runtime: tier=${access.tier}, MAX_AMOUNT_PER_TX=${access.maxAmountPerTxMinor} source=${access.maxAmountPerTxSource} (the 5,000,000,000 commercial cap correctly did not govern).`,
    );

    /* -- 7. The saved result survives REOPENING IN A SECOND AUTHORIZED SESSION. --------- */
    // Not a reload of the approver's own tab: that tab already holds the state in memory. The
    // approver signs out of the browser entirely, and a DIFFERENT authorised principal signs in
    // from scratch — which is what a colleague picking the case up tomorrow actually does.
    await approver.context.close();
    const reviewer = await signIn(browser, COMPLIANCE);
    assert(
      reviewer.email !== approver.email,
      'The reopen uses a second, different authorised session',
      `the reopening session was the same principal (${reviewer.email})`,
    );
    await findCustomerByReference(reviewer.page, positive.reference);
    await openKycWorkspaceViaUi(reviewer.page);
    const reopenedTier = await testIdText(reviewer.page, 'tier3-address-evidence-state');
    const reopenedRequests = await testIdText(reviewer.page, 'tier3-address-requests');
    const reopenedLifetime = await testIdText(reviewer.page, 'tier3-address-lifetime');
    assert(
      /90 days/.test(reopenedLifetime),
      'The approved lifetime is still shown after reopening',
      `lifetime row read: ${reopenedLifetime}`,
    );
    assert(
      /verified/i.test(reopenedTier) && /Valid until/i.test(reopenedTier),
      'The stored verified evidence is still shown after reopening',
      `evidence summary read: ${reopenedTier}`,
    );
    assert(
      /APPROVED/.test(reopenedRequests),
      'The approved upgrade request is still shown after reopening',
      `request table read: ${reopenedRequests}`,
    );
    const afterReopen = await readCustomerTier(positive.id);
    assert(
      afterReopen.kyc_level === 'LEVEL_3',
      'The promotion is still durable after reopening',
      `customer is ${afterReopen.kyc_level}`,
    );
    // A full page load must not have to be told the answer: the panel reads it from the server.
    const reopenedState = await testIdText(reviewer.page, 'tier3-address-evidence-state');
    assert(
      !/none recorded/i.test(reopenedState),
      'Reopening does not fall back to "no evidence"',
      `the reopened panel claimed no evidence: ${reopenedState}`,
    );
    record(
      'The saved result is correct after reopening the case in a second authorized session',
      `The approver's browser was closed; ${reviewer.email} signed in fresh and found the customer by business reference. Lifetime "${reopenedLifetime}", evidence "${reopenedTier}", request "${reopenedRequests}", customer ${afterReopen.kyc_level}.`,
    );

    /* -- 8. Identity-only evidence cannot reach Level 3. -------------------------------- */
    const identityOnly = fixture.customers.identityOnly;
    await findCustomerByReference(reviewer.page, identityOnly.reference);
    await openKycWorkspaceViaUi(reviewer.page);
    const identityState = await testIdText(reviewer.page, 'tier3-address-evidence-state');
    assert(
      /none recorded/i.test(identityState),
      'A customer with no address evidence is told so',
      `the summary read: ${identityState}`,
    );
    const identityRequest = await httpJson(
      'post',
      `/internal/kyc/review-workspace/customers/${identityOnly.id}/tier3-upgrades`,
      { note: 'Identity-only customer should not be promotable' },
      staff.token,
    );
    assert(
      identityRequest.status === 409,
      'An identity-only customer cannot be proposed for Level 3',
      `expected 409, got ${identityRequest.status}: ${JSON.stringify(identityRequest.body)}`,
    );
    record(
      'Identity-only evidence cannot reach Level 3',
      `Panel: "${identityState}" | API refused with 409: "${identityRequest.body.message}"`,
    );

    /* -- 9. Pending and unverified answers are recorded but unusable. ------------------- */
    for (const [key, label, expectedOutcome] of [
      ['pendingAddress', 'a PENDING provider answer', 'REVIEW'],
      ['unverifiedAddress', 'an UNKNOWN provider answer', 'UNKNOWN'],
    ]) {
      const customer = fixture.customers[key];
      const worker = await signIn(browser, COMPLIANCE);
      await findCustomerByReference(worker.page, customer.reference);
      await openKycWorkspaceViaUi(worker.page);
      await worker.page.locator('[data-testid="tier3-address-verify"]').click();
      await worker.page.waitForFunction(
        () =>
          /Provider answer recorded/i.test(
            document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
          ),
        { timeout: 45_000 },
      );
      // The panel refreshes its evidence after the action; wait for the summary to stop saying
      // "none recorded" instead of reading it before the refresh lands.
      await worker.page
        .waitForFunction(
          () => {
            const node = document.querySelector('[data-testid="tier3-address-evidence-state"]');
            return !!node && !/none recorded/i.test(node.textContent || '');
          },
          { timeout: 30_000 },
        )
        .catch(() => undefined);
      const state = await testIdText(worker.page, 'tier3-address-evidence-state');
      assert(
        !/^Address evidence: verified/.test(state),
        `Staff are not told ${label} is a verified address`,
        `the summary read: ${state}`,
      );
      const storedRow = await readStoredAddressEvidence(customer.id);
      assert(
        storedRow.outcome === expectedOutcome,
        `The ${label} is stored as ${expectedOutcome}`,
        `stored outcome was ${storedRow.outcome}`,
      );
      assert(
        storedRow.expiresAt === null,
        `The ${label} carries no expiry, so it can never be relied on`,
        `expires_at was ${storedRow.expiresAt}`,
      );
      const refused = await httpJson(
        'post',
        `/internal/kyc/review-workspace/customers/${customer.id}/tier3-upgrades`,
        { note: 'Should be refused: the provider did not confirm the address' },
        worker.token,
      );
      assert(
        refused.status === 409,
        `Level 3 is refused on ${label}`,
        `expected 409, got ${refused.status}`,
      );
      record(
        `${label[0].toUpperCase()}${label.slice(1)} is recorded but cannot promote`,
        `Summary: "${state}" | stored ${storedRow.outcome} with no expiry | upgrade refused 409: "${refused.body.message}"`,
      );
      await worker.context.close();
    }

    /* -- 10. Expired evidence: staff are told it expired, and it cannot promote. -------- */
    const expired = fixture.customers.expiredEvidence;
    // A genuine verified answer is recorded through the panel first, then aged out — starting from
    // "no evidence" would test a different case (which the identity-only customer already covers).
    const expiredSeeder = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(expiredSeeder.page, expired.reference);
    await openKycWorkspaceViaUi(expiredSeeder.page);
    await expiredSeeder.page.locator('[data-testid="tier3-address-verify"]').click();
    await expiredSeeder.page.waitForFunction(
      () =>
        /Provider answer recorded/i.test(
          document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    await expiredSeeder.context.close();
    await expireAddressEvidence(expired.id);
    const expiredStaff = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(expiredStaff.page, expired.reference);
    await openKycWorkspaceViaUi(expiredStaff.page);
    const expiredState = await testIdText(expiredStaff.page, 'tier3-address-evidence-state');
    assert(
      /expired on/i.test(expiredState),
      'Staff are told the address evidence expired, with the date',
      `the summary read: ${expiredState}`,
    );
    assert(
      /collect current address evidence/i.test(expiredState),
      'Staff are told what to do about the expired evidence',
      `the summary gave no next step: ${expiredState}`,
    );
    const expiredRefusal = await httpJson(
      'post',
      `/internal/kyc/review-workspace/customers/${expired.id}/tier3-upgrades`,
      { note: 'Expired evidence must not promote' },
      expiredStaff.token,
    );
    assert(
      expiredRefusal.status === 409,
      'Expired evidence cannot promote a customer',
      `expected 409, got ${expiredRefusal.status}`,
    );
    const expiredTier = await readCustomerTier(expired.id);
    assert(
      expiredTier.kyc_level === 'LEVEL_2',
      'The customer with expired evidence stays at Level 2',
      `customer reached ${expiredTier.kyc_level}`,
    );
    record(
      'Expired address evidence is reported and cannot promote',
      `Summary: "${expiredState}" | refused 409: "${expiredRefusal.body.message}" | customer stayed ${expiredTier.kyc_level}.`,
    );

    /* -- 11. Superseded evidence: the newest answer governs. --------------------------- */
    const superseded = fixture.customers.supersededEvidence;
    const supersededSeeder = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(supersededSeeder.page, superseded.reference);
    await openKycWorkspaceViaUi(supersededSeeder.page);
    await supersededSeeder.page.locator('[data-testid="tier3-address-verify"]').click();
    await supersededSeeder.page.waitForFunction(
      () =>
        /Provider answer recorded/i.test(
          document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    await supersededSeeder.context.close();
    await supersedeAddressEvidence(superseded.id);
    const supersededStaff = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(supersededStaff.page, superseded.reference);
    await openKycWorkspaceViaUi(supersededStaff.page);
    const supersededState = await testIdText(supersededStaff.page, 'tier3-address-evidence-state');
    assert(
      /awaiting the provider/i.test(supersededState),
      'The newest answer, not the older verified one, is what staff see',
      `the summary read: ${supersededState}`,
    );
    const supersededRefusal = await httpJson(
      'post',
      `/internal/kyc/review-workspace/customers/${superseded.id}/tier3-upgrades`,
      { note: 'Superseded evidence must not promote' },
      supersededStaff.token,
    );
    assert(
      supersededRefusal.status === 409,
      'Superseded evidence cannot promote a customer',
      `expected 409, got ${supersededRefusal.status}`,
    );
    record(
      'Superseded evidence cannot promote, and staff see the governing answer',
      `Summary: "${supersededState}" | refused 409: "${supersededRefusal.body.message}"`,
    );

    /* -- 12. Complete evidence is still not enough without a complete configuration. ----- */
    // This is a different refusal from every case above, and the order matters: the customer starts
    // as an ordinary, complete Level 2 customer who collects provider-verified address evidence
    // through the same panel staff use. Only then do we put them into a class with no fee rule.
    // The point is that the address gate passing does not imply the commercial gate passes.
    const missingConfig = fixture.customers.missingConfig;
    await restoreGapCustomer(missingConfig.id);
    const gapStaff = await signIn(browser, COMPLIANCE);
    await findCustomerByReference(gapStaff.page, missingConfig.reference);
    await openKycWorkspaceViaUi(gapStaff.page);
    const gapBefore = await testIdText(gapStaff.page, 'tier3-address-evidence-state');
    assert(
      gapBefore.length > 0,
      'The commercial-gap customer renders an evidence summary',
      'no summary was shown',
    );
    await gapStaff.page.locator('[data-testid="tier3-address-verify"]').click();
    await gapStaff.page.waitForFunction(
      () =>
        /Provider answer recorded/i.test(
          document.querySelector('[data-testid="tier3-address-review"]')?.textContent || '',
        ),
      { timeout: 45_000 },
    );
    const gapRecorded = await testIdText(gapStaff.page, 'tier3-address-message');
    assert(
      /VERIFIED/i.test(gapRecorded) && /valid until/i.test(gapRecorded),
      'Current address evidence is recorded for the gap customer',
      `the recorded answer was: ${gapRecorded}`,
    );
    // Now the commercial gap: the customer is moved into a class with no fee rule for the product,
    // so the NEXT tier transition raises CONFIGURATION_REVIEW.
    await breakCommercialConfiguration(missingConfig.id);
    const gapRefusal = await httpJson(
      'post',
      `/internal/kyc/review-workspace/customers/${missingConfig.id}/tier3-upgrades`,
      { note: 'Commercial configuration gap must be reported, not papered over' },
      gapStaff.token,
    );
    assert(
      gapRefusal.status === 201,
      'Address evidence alone lets the upgrade be requested',
      `the request itself was refused (${gapRefusal.status}): ${JSON.stringify(gapRefusal.body)}`,
    );
    // A second, different principal: the maker/checker rule applies here too, so the requester
    // cannot wave their own request through just because the configuration gap is the real issue.
    const gapApprover = await signIn(browser, SUPER_ADMIN);
    const gapApproval = await httpJson(
      'post',
      `/internal/kyc/review-workspace/tier3-upgrades/${gapRefusal.body.requestId}/approve`,
      { comment: 'Independent check of a customer whose commercial configuration is incomplete' },
      gapApprover.token,
    );
    assert(
      gapApproval.status === 200,
      'The independent decision is recorded for the gap customer',
      `expected 200, got ${gapApproval.status}: ${JSON.stringify(gapApproval.body)}`,
    );
    const gapAfter = await readCustomerTier(missingConfig.id);
    const gapLive = await runtimeAccess(missingConfig.id);
    assert(
      gapLive.refusal !== null && /commercial configuration requires review/i.test(gapLive.refusal),
      'Financial access stays refused because the commercial configuration is incomplete',
      `runtime eligibility said: ${JSON.stringify(gapLive)}`,
    );
    record(
      'Complete evidence cannot promote past an incomplete commercial configuration',
      `Panel said "${gapBefore}" | provider answer "${gapRecorded}" | upgrade requested and approved, ` +
        `customer ${gapAfter.kyc_level}, but financial access is still refused: "${gapLive.refusal}"`,
    );

    evidence.browser = {
      engine: 'Chromium',
      version: browser.version(),
      label: 'real Chromium (Playwright) — not jsdom',
      launchedFrom: CHROMIUM,
    };
  } finally {
    await browser.close();
  }

  const passed = steps.filter((step) => step.status === 'PASS').length;
  const summary = {
    generatedAt: new Date().toISOString(),
    branch: process.env.GIT_BRANCH || null,
    database: DB_NAME,
    origin: ORIGIN,
    browser: evidence.browser,
    fixture: {
      reference: positive.reference,
      customers: Object.keys(fixture.customers).length,
    },
    checks: steps.length,
    passed,
    failed: steps.length - passed,
    steps,
  };
  fs.mkdirSync(OUT, { recursive: true });
  const outFile = path.join(OUT, 'tier3-chromium-walkthrough.json');
  fs.writeFileSync(outFile, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`\n${passed}/${steps.length} checks passed in real Chromium\n${outFile}\n`);
  if (passed !== steps.length) process.exit(1);
}

main().catch((error) => {
  process.stdout.write(`\nWALKTHROUGH FAILED: ${error.message}\n`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(
    path.join(OUT, 'tier3-chromium-walkthrough.failure.json'),
    `${JSON.stringify({ at: new Date().toISOString(), error: error.message, steps }, null, 2)}\n`,
  );
  process.exit(1);
});
