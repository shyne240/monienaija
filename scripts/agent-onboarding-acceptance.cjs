#!/usr/bin/env node
/**
 * Agent onboarding acceptance walkthrough — draft → submission → review → approval → activation.
 *
 * WHAT THIS IS
 *   A real Chromium driving the REAL Admin Web dev server, which proxies to the REAL API server,
 *   which is backed by a disposable local PostgreSQL with synthetic data. Nothing is stubbed at
 *   the network layer: every screen state below comes from a genuine HTTP response, and every
 *   write goes through the same governed endpoints production would use.
 *
 *   That is deliberately different from `scripts/admin-web-browser-acceptance.cjs`, which stubs the
 *   API and is explicit that it certifies the client only. This script certifies the SEAM.
 *
 * WHY THE API IS NOT `dist/main.js`
 *   `dist/main.js` refuses to start while eight financial dependencies are unverified. That refusal
 *   is correct and is not worked around here — the launcher (`scripts/local-dev-api-server.js`)
 *   prints the verdict and the blockers on every start, binds to 127.0.0.1 only, and refuses a
 *   non-disposable target. See the PR body for the exact output.
 *
 * WHAT IT WALKS
 *   1. sign in as the maker (AGENT_NETWORK_MANAGER) with the existing local role account
 *   2. open the onboarding form and prove NO class is pre-selected
 *   3. attempt to save without a class — refused
 *   4. choose a class explicitly and watch its declared requirements appear
 *   5. save the draft, then submit it for review
 *   6. sign in as an independent reviewer and move it through review → approval
 *   7. open the pre-activation configuration review: selected class, eligible services, effective
 *      fees, commissions and limits
 *   8. activate, then verify the persisted Agent carries the class that was chosen and that the
 *      class actually governs the Agent's services
 *   9. show the missing-configuration state with a class that has no limit profile and no fee rule
 *
 * Usage:
 *   node scripts/agent-onboarding-acceptance.cjs \
 *     --executable /tmp/chromium --lib-path /tmp/al2023/lib \
 *     --admin-web http://127.0.0.1:5173 --api http://127.0.0.1:3000/api/v1 \
 *     --out docs/agent-onboarding/evidence/acceptance-20261125
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {
    executable: '/tmp/chromium',
    'lib-path': '/tmp/al2023/lib',
    'admin-web': 'http://127.0.0.1:5173',
    api: 'http://127.0.0.1:3000/api/v1',
    out: 'docs/agent-onboarding/evidence/acceptance-20261125',
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    args[argv[i].slice(2)] = argv[i + 1];
    i += 1;
  }
  return args;
}

const ARGS = parseArgs(process.argv.slice(2));
const EVIDENCE = path.resolve(ROOT, ARGS.out);

/**
 * Existing local role accounts. These are the fixtures `scripts/local-dev-seed-11-roles.js` creates;
 * they are reused verbatim so the acceptance run cannot drift from what a developer actually has.
 */
const ACCOUNTS = {
  maker: {
    email: 'agent-network-manager@monienaija.local',
    password: 'MonieNaija_AGENT_NETWORK_MANAGER_123!',
  },
  // Only AGENT_NETWORK_MANAGER and SUPER_ADMIN hold `agent.review_application` (verified against the
  // live catalogue), so SUPER_ADMIN is the only existing account that can act as an independent
  // reviewer for a maker holding AGENT_NETWORK_MANAGER. ADMINISTRATOR holds agent.view only.
  reviewer: { email: 'super-admin@monienaija.local', password: 'MonieNaija_SUPER_ADMIN_123!' },
  // Existing independent checker for the synthetic institution-affiliation approval path.
  checker: {
    email: 'finance-controller@monienaija.local',
    password: 'MonieNaija_FINANCE_CONTROLLER_123!',
  },
};

const steps = [];
const shots = [];
/* Deviations from the acceptance criteria that a human must read — recorded, not swallowed. */
const findings = [];

function record(step, detail) {
  steps.push({ step, detail });
  process.stdout.write(`  ✓ ${step}${detail ? ` — ${detail}` : ''}\n`);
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

/**
 * Read-only SQL against the same disposable database the API is using. Used only to prove that
 * what the API reported is what was actually persisted; the walkthrough itself never writes here.
 */
async function query(sql, params = []) {
  const { Client } = require('pg');
  const client = new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'monienaija',
    password: process.env.DB_PASSWORD || 'monienaija-pw',
    database: process.env.DB_NAME || 'monienaija',
  });
  await client.connect();
  try {
    const result = await client.query(sql, params);
    return result.rows;
  } finally {
    await client.end();
  }
}

/**
 * Read the same limit projection used by the Agent self-service endpoint. This is a read-only call
 * to production services and the same database; no limit usage/reservation or financial row is
 * written. It lets the browser walkthrough prove a class switch changes effective runtime limits,
 * not merely the label shown in the console.
 */
async function runtimeLimits(agentId) {
  const { DataSource } = require('typeorm');
  const {
    LimitProfileResolverService,
  } = require('../dist/limit-catalog/limit-profile-resolver.service');
  const { AgentLimitViewService } = require('../dist/agent/agent-limit-view.service');
  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    username: process.env.DB_USER || 'monienaija',
    password: process.env.DB_PASSWORD || 'monienaija-pw',
    database: process.env.DB_NAME || 'monienaija',
    synchronize: false,
    migrationsRun: false,
    entities: [],
    migrations: [],
  });
  await dataSource.initialize();
  try {
    const resolver = new LimitProfileResolverService(dataSource);
    return await new AgentLimitViewService(dataSource, resolver).getMyLimits(agentId, 'NGN');
  } finally {
    await dataSource.destroy();
  }
}

async function signIn(account) {
  const res = await api('/internal/a2/workforce/local-admin-sessions', {
    method: 'POST',
    body: { email: account.email, password: account.password },
  });
  if (![200, 201].includes(res.status)) {
    throw new Error(
      `sign-in failed for ${account.email}: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return res.body;
}

/**
 * Load the console as `session` and navigate the way an operator does: expand "Customers & agents"
 * in the rail, then choose the Agent Network leaf. Clicking the dashboard's action item would reach
 * the same view, but the rail path exercises the navigation-access gate as well as the screen.
 *
 * This has to run after every account switch: the console opens on the Dashboard, so a bare reload
 * leaves the reviewer staring at a dashboard instead of the application they are deciding on.
 */
let page;
let browser;

async function openAgentNetwork(session) {
  await page.goto(`${ARGS['admin-web']}/`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ([token, sessionId, principal]) => {
      localStorage.setItem('admin_workforce_token', token);
      localStorage.setItem('admin_workforce_session_id', sessionId);
      localStorage.setItem('admin_workforce_principal', principal);
    },
    [session.accessToken, session.sessionId, JSON.stringify(session.principal)],
  );
  await page.goto(`${ARGS['admin-web']}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle').catch(() => {});

  const section = page.getByRole('button', { name: /Customers & agents/i }).first();
  if (await section.count()) {
    await section.click();
    await page.waitForTimeout(500);
  }
  // The leaf label is permission-dependent: privileged principals see "Agents & network", the agent
  // operator workspace sees "Agent network". Match both, or the click silently lands nowhere.
  const leafName = /^(Agent network|Agents & network)$/i;
  const agentNetworkLeaf = page
    .getByRole('button', { name: leafName })
    .or(page.getByRole('link', { name: leafName }))
    .first();
  if (await agentNetworkLeaf.count()) {
    await agentNetworkLeaf.click();
  } else {
    // Fall back to the dashboard action item, which routes to the same view.
    await page
      .getByText(leafName)
      .first()
      .click()
      .catch(() => {});
  }
  await page.waitForTimeout(2000);
  // Prove the screen actually loaded instead of proceeding on a stale view.
  await page
    .getByRole('button', { name: 'New Agent Application' })
    .first()
    .waitFor({ state: 'visible', timeout: 25000 })
    .catch(() => {
      throw new Error(`Agent Network did not load for ${session.principal.scopes?.length} scopes`);
    });

  /*
   * The onboarding table is NOT loaded on mount — it is behind "Load applications". Skipping this
   * leaves an empty table that looks identical to "no applications exist", which is exactly the kind
   * of screenshot that misleads a reviewer.
   */
  const loadButton = page.getByRole('button', { name: 'Load applications' }).first();
  if (await loadButton.count()) {
    await loadButton.click();
    await page.waitForTimeout(2000);
  }
}

async function main() {
  fs.mkdirSync(EVIDENCE, { recursive: true });

  const { chromium } = require('playwright-core');
  const { inflate } = require('@sparticuz/chromium');
  const sparticuz = require('@sparticuz/chromium').default;
  // The serverless Chromium build needs its AL2023 shared libraries on the loader path.
  await inflate(path.join(ROOT, 'node_modules/@sparticuz/chromium/bin/al2023.tar.br'));

  browser = await chromium.launch({
    executablePath: ARGS.executable,
    args: [...sparticuz.args, '--no-sandbox', '--disable-dev-shm-usage'],
    headless: true,
    env: {
      ...process.env,
      LD_LIBRARY_PATH: `${ARGS['lib-path']}:${process.env.LD_LIBRARY_PATH ?? ''}`,
    },
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  page = await context.newPage();

  /** Screenshot + record a step. Every shot is a real render of a real response. */
  async function shot(name, note, target = null) {
    const file = path.join(EVIDENCE, `${String(shots.length + 1).padStart(2, '0')}-${name}.png`);
    if (target) {
      /*
       * Photograph the subject, not the whole page. The review queue accumulates applications from
       * every run, so a full-page capture is a wall of neighbouring rows in which the thing being
       * demonstrated is unreadable.
       */
      await target.screenshot({ path: file });
    } else {
      await page.screenshot({ path: file, fullPage: true });
    }
    shots.push({ file: path.relative(ROOT, file), note });
    record(name.replace(/-/g, ' '), note);
    return file;
  }

  // ---------------------------------------------------------------- synthetic identifiers
  const runTag = randomUUID().slice(0, 8).toUpperCase();
  const applicantReference = `ACC-AGT-${runTag}`;

  // ---------------------------------------------------------------- 1. sign in as maker
  const maker = await signIn(ACCOUNTS.maker);
  record(
    'maker session',
    `${ACCOUNTS.maker.email} roles=${maker.principal.roles.join(',')} scopes=${maker.principal.scopes.length}`,
  );

  await openAgentNetwork(maker);
  await shot('maker-signed-in', `signed in as ${ACCOUNTS.maker.email}; Agent Network loaded`);

  // ---------------------------------------------------------------- 2-5. onboarding
  const newApplication = page.getByRole('button', { name: 'New Agent Application' });
  await newApplication.waitFor({ state: 'visible', timeout: 30000 });
  await newApplication.click();
  await page.waitForTimeout(800);

  const classSelect = page.getByLabel('Application Agent class');
  await classSelect.waitFor({ state: 'visible', timeout: 20000 });

  // NO CLASS PRE-SELECTED. This is the assertion the whole "approved default" change exists for.
  const preselected = await classSelect.inputValue();
  const provenance = await page.getByTestId('onboarding-class-provenance').innerText();
  if (preselected !== '') {
    throw new Error(`expected no pre-selected class, found "${preselected}"`);
  }
  await shot(
    'no-class-preselected',
    `class selector empty; provenance states: "${provenance.trim()}"`,
  );

  // Saving with a class missing must be refused, and no POST may escape.
  let sawPost = false;
  const onRequest = (req) => {
    if (req.method() === 'POST' && req.url().includes('/agents/applications')) sawPost = true;
  };
  page.on('request', onRequest);
  await page.getByLabel(/Applicant reference/i).fill(applicantReference);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.waitForTimeout(600);
  const classRequiredVisible = await page.getByTestId('onboarding-class-required').count();
  await shot(
    'class-selection-required',
    `save refused without a class (notice visible=${classRequiredVisible > 0}); POST issued=${sawPost}`,
  );
  if (sawPost) throw new Error('a draft POST escaped while the class was unselected');

  // Choose explicitly, and show the class's declared requirements appear.
  const classes = await api('/internal/agents/classes', { token: maker.accessToken });
  const targetClass = classes.body.find((c) => c.code === 'DEMO_ORDINARY_L1');
  if (!targetClass) throw new Error('DEMO_ORDINARY_L1 not found in the class catalogue');
  await classSelect.selectOption(targetClass.id);
  await page.waitForTimeout(600);
  const selectedProvenance = await page.getByTestId('onboarding-class-provenance').innerText();
  await shot(
    'class-explicitly-selected',
    `selected ${targetClass.name} (${targetClass.code}); provenance: "${selectedProvenance.trim()}"`,
  );

  /*
   * Requirements declared by the class appear as required fields, one input each. Fill every one
   * that rendered: the form refuses submission on any unfilled class-declared requirement, and
   * guessing only `bvn` would leave the rest to fail later.
   */
  const declaredInfoInputs = page.getByLabel(/^Required info:/);
  const infoCount = await declaredInfoInputs.count();
  for (let i = 0; i < infoCount; i += 1) {
    const input = declaredInfoInputs.nth(i);
    const label = (await input.getAttribute('aria-label')) ?? '';
    const value = /bvn/i.test(label) ? String(Date.now()).slice(-11) : `SYNTH-${runTag}-${i + 1}`;
    await input.fill(value);
  }
  await shot(
    'class-requirements',
    infoCount > 0
      ? `${infoCount} class-declared requirement field(s) rendered and filled`
      : 'class declares no extra information requirements',
  );

  await page
    .getByLabel(/Business name/i)
    .fill(`Acceptance Agent ${runTag}`)
    .catch(() => {});
  await page
    .getByLabel(/Contact email/i)
    .fill(`acceptance-${runTag.toLowerCase()}@example.invalid`)
    .catch(() => {});
  await page
    .getByLabel('Principal contact name')
    .fill(`Acceptance Contact ${runTag}`)
    .catch(() => {});
  await page
    .getByLabel('Contact phone')
    .fill('08000000000')
    .catch(() => {});
  await page
    .getByLabel('Operating address')
    .fill(`Synthetic Acceptance Address ${runTag}`)
    .catch(() => {});
  await page
    .getByLabel('Primary evidence reference')
    .fill(`KYC-${runTag}`)
    .catch(() => {});

  /*
   * The class declares required document EVIDENCE categories, and the form renders one input per
   * category. These are references a human supplied for verification — deliberately not uploads,
   * because the local launcher keeps document uploads disabled — so fill each declared category.
   */
  const declaredDocInputs = page.getByLabel(/^Required evidence:/);
  const docCount = await declaredDocInputs.count();
  for (let i = 0; i < docCount; i += 1) {
    await declaredDocInputs.nth(i).fill(`EV-${runTag}-${i + 1}`);
  }
  if (docCount > 0) {
    record('class-required evidence', `${docCount} declared evidence reference(s) supplied`);
  }

  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.waitForTimeout(1500);
  page.off('request', onRequest);
  await shot('draft-saved', `draft created for ${applicantReference}`);

  // Find the draft through the API to get its id, then submit it from the UI.
  const drafts = await api('/internal/agents/applications', { token: maker.accessToken });
  const draft = drafts.body.find(
    (a) => a.applicantReference === applicantReference && a.status === 'DRAFT',
  );
  if (!draft) throw new Error('draft was not persisted');
  record(
    'draft persisted',
    `${draft.reference} status=${draft.status} class=${draft.agentClassId}`,
  );

  const submitButton = page.getByRole('button', { name: 'Submit application' });
  await submitButton.click();
  /*
   * Submission is a real POST — poll the API rather than trusting a screenshot delay. A fixed sleep
   * would make this assertion a race with the backend, which is exactly the kind of flake that makes
   * evidence untrustworthy.
   */
  let submitted = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const afterSubmit = await api('/internal/agents/applications', { token: maker.accessToken });
    submitted = afterSubmit.body.find((a) => a.id === draft.id);
    if (submitted && submitted.status !== 'DRAFT') break;
    await page.waitForTimeout(500);
  }
  if (!submitted || submitted.status === 'DRAFT') {
    // Diagnose instead of guessing: dump whatever the form is telling the operator.
    const bodyText = await page.locator('body').innerText();
    fs.writeFileSync(path.join(EVIDENCE, 'submit-diagnostic.txt'), bodyText);
    const errors = bodyText
      .split('\n')
      .filter((line) => /required|not confirmed|failed|cannot|must /i.test(line))
      .slice(0, 12);
    process.stdout.write(`  ! submit diagnostics: ${JSON.stringify(errors)}\n`);
  }
  await shot('submitted-for-review', `application ${draft.reference} status=${submitted?.status}`);
  if (!submitted || submitted.status !== 'SUBMITTED') {
    throw new Error(`expected SUBMITTED, got ${submitted && submitted.status}`);
  }
  record(
    'submission confirmed',
    `status=${submitted.status} submittedAt=${submitted.submittedAt} submittedBy=${submitted.submittedBy ? 'recorded' : 'MISSING'}`,
  );
  if (!submitted.submittedBy) {
    throw new Error(
      'the submission recorded no submitter, so approval independence cannot be enforced',
    );
  }

  // ------------------------------------------------- 6. what the submitter is told in the console
  /*
   * The submitting operator is looking at their own SUBMITTED row. They hold
   * `agent.review_application`, so a bare 403 would be the first they heard of the rule. The
   * console must state it where the Approve button would have been.
   */
  const ownRow = page.getByTestId(`application-row-${draft.id}`).first();
  await ownRow.waitFor({ state: 'visible', timeout: 25000 });
  const sodNotice = ownRow.getByTestId('application-sod-blocked');
  if (!(await sodNotice.count())) {
    throw new Error(
      'the submitter sees no explanation of why they cannot approve their own application',
    );
  }
  const sodNoticeText = (await sodNotice.first().innerText()).replace(/\s+/g, ' ').trim();
  if (await ownRow.getByRole('button', { name: 'Approve' }).count()) {
    throw new Error('the submitter is still offered an Approve button on their own application');
  }
  await shot(
    'submitter-cannot-approve-explained',
    `notice: "${sodNoticeText}" — and no Approve button is offered on this row`,
    ownRow,
  );

  // ---------------------------------------------------------------- 7. independent review
  const reviewer = await signIn(ACCOUNTS.reviewer);
  const admin = reviewer;
  record(
    'independent reviewer session',
    `${ACCOUNTS.reviewer.email} — a different principal from the maker (${maker.principal.principalId.slice(-8)} vs ${reviewer.principal.principalId.slice(-8)})`,
  );
  if (reviewer.principal.principalId === maker.principal.principalId) {
    throw new Error('reviewer and maker are the same principal; independence is not demonstrated');
  }

  /*
   * Separation of duties, exercised the way it actually breaks: the submitting operator holds
   * `agent.review_application`, so nothing but the guard stops them approving their own work.
   *
   * Done on a THROWAWAY second application so the walkthrough record above is only ever driven by
   * the independent reviewer. The submission is made through the submitter's own authenticated
   * session — that is what records them as the submitter.
   */
  const probe = await api('/agents/applications', {
    method: 'POST',
    body: {
      applicantReference: `ACC-SOD-${runTag}`,
      agentClassId: targetClass.id,
      businessName: `SOD Probe ${runTag}`,
      contactEmail: `sod-${runTag.toLowerCase()}@example.test`,
    },
  });
  const probeId = probe.body?.id;
  let sodAttempt = { status: 0, body: {} };
  let probeState = null;
  if (probeId) {
    await api(`/agents/applications/${probeId}/submit`, {
      token: maker.accessToken,
      method: 'POST',
    });
    sodAttempt = await api(`/internal/agents/applications/${probeId}/approve`, {
      token: maker.accessToken,
      method: 'POST',
    });
    const probeList = await api('/internal/agents/applications', { token: maker.accessToken });
    probeState = probeList.body.find((a) => a.id === probeId);
  }

  if (!probeId) {
    throw new Error(
      `probe application could not be created: HTTP ${probe.status} ${JSON.stringify(probe.body).slice(0, 240)}`,
    );
  }
  if (sodAttempt.status !== 403) {
    throw new Error(
      `the submitter's own approval was not refused: HTTP ${sodAttempt.status} ${JSON.stringify(sodAttempt.body).slice(0, 240)}`,
    );
  }
  if (probeState?.status !== 'SUBMITTED') {
    throw new Error(
      `refused self-approval still moved the application to ${probeState?.status}; the guard must fire before any state change`,
    );
  }
  if (!/separation of duties/i.test(JSON.stringify(sodAttempt.body))) {
    throw new Error(
      `refusal did not explain separation of duties: ${JSON.stringify(sodAttempt.body).slice(0, 240)}`,
    );
  }
  record(
    'self-approval refused',
    `submitter's own POST /approve -> HTTP ${sodAttempt.status} ("${sodAttempt.body?.message}"); ` +
      `application remains ${probeState.status}`,
  );

  // A different authorised checker approves the SAME application — the pair proves both halves.
  const checkerApproves = await api(`/internal/agents/applications/${probeId}/approve`, {
    token: reviewer.accessToken,
    method: 'POST',
  });
  if (checkerApproves.status !== 200 || checkerApproves.body?.status !== 'APPROVED') {
    throw new Error(
      `an independent checker could not approve the application the submitter was refused on: HTTP ${checkerApproves.status} ${JSON.stringify(checkerApproves.body).slice(0, 240)}`,
    );
  }
  record(
    'independent checker approved the same application',
    `different principal -> HTTP ${checkerApproves.status} status=${checkerApproves.body.status}`,
  );

  // And the submitter cannot sneak in afterwards, from a *different session*, on the same record.
  const secondMakerSession = await signIn(ACCOUNTS.maker);
  const crossSession = await api(`/internal/agents/applications/${probeId}/review`, {
    token: secondMakerSession.accessToken,
    method: 'POST',
  });
  record(
    'same operator, new session is still the same submitter',
    `second session (${secondMakerSession.sessionId !== maker.sessionId ? 'distinct session id' : 'same session id'}) ` +
      `/review -> HTTP ${crossSession.status}${crossSession.status === 200 ? '' : ` (${crossSession.body?.message ?? ''})`}`,
  );

  // Drive the review/approve transitions through the same governed endpoints the UI calls.
  const underReview = await api(`/internal/agents/applications/${draft.id}/review`, {
    token: reviewer.accessToken,
    method: 'POST',
  });
  record('review', `POST /review -> ${underReview.status} status=${underReview.body?.status}`);
  const approved = await api(`/internal/agents/applications/${draft.id}/approve`, {
    token: reviewer.accessToken,
    method: 'POST',
  });
  record('approval', `POST /approve -> ${approved.status} status=${approved.body?.status}`);
  if (approved.body?.status !== 'APPROVED') {
    throw new Error(
      `approval did not reach APPROVED: ${JSON.stringify(approved.body).slice(0, 300)}`,
    );
  }

  // Reload the console as the reviewer so the APPROVED row (and the pre-activation panel) render.
  await openAgentNetwork(reviewer);
  await shot(
    'approved-awaiting-activation',
    `application ${draft.reference} is APPROVED and awaiting activation`,
  );

  // ---------------------------------------------------------------- 7. pre-activation review
  /*
   * Everything below is scoped to this application's own row. Other applications (including the
   * separation-of-duties probe) are listed on the same page and also carry an "Activate agent"
   * button; matching the first one on the page activates the wrong record.
   */
  const row = page.getByTestId(`application-row-${draft.id}`).first();
  await row.waitFor({ state: 'visible', timeout: 25000 });

  const toggle = row.getByTestId('onboarding-pre-activation-toggle').first();
  await toggle.waitFor({ state: 'visible', timeout: 20000 });
  await toggle.click();
  await page.waitForTimeout(2500);

  const classText = await row.getByTestId('pre-activation-class').first().innerText();
  const servicesText = await row.getByTestId('pre-activation-services').first().innerText();
  if (/not in the loaded catalogue/i.test(classText)) {
    throw new Error(
      `the pre-activation panel could not resolve class ${targetClass.code}: "${classText.trim()}"`,
    );
  }
  if (/none/i.test(servicesText)) {
    throw new Error(
      `the pre-activation panel reported no eligible services for ${targetClass.code}: "${servicesText.trim()}"`,
    );
  }
  await shot(
    'pre-activation-class-and-services',
    `class: "${classText.trim()}" | services: "${servicesText.trim()}"`,
    row,
  );

  const pricingTable = row.getByTestId('pre-activation-pricing').first();
  const pricingText = (await pricingTable.count()) ? await pricingTable.innerText() : '(none)';
  const limitsText = (await row.getByTestId('pre-activation-limits').first().count())
    ? await row.getByTestId('pre-activation-limits').first().innerText()
    : '(none)';
  await shot(
    'pre-activation-fees-commissions-limits',
    `limits: "${limitsText.trim().slice(0, 120)}" | pricing: "${pricingText.replace(/\s+/g, ' ').trim().slice(0, 200)}"`,
    row,
  );

  const gapsVisible = await row.getByTestId('pre-activation-gaps').count();
  await shot(
    'pre-activation-gaps',
    gapsVisible > 0
      ? 'missing configuration surfaced before activation'
      : 'no configuration gaps for this class',
    row,
  );

  // ---------------------------------------------------------------- 8. activation
  await row.getByRole('button', { name: 'Activate agent' }).first().click();

  /*
   * Poll for the Agent to reach ACTIVE instead of trusting a sleep: activation allocates a
   * receiving number and audits in the same transaction, so a screenshot taken too early shows a
   * PENDING Agent and would be read as "activation did nothing".
   */
  let activatedApp = null;
  let agentStatus = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const activated = await api('/internal/agents/applications', { token: reviewer.accessToken });
    activatedApp = activated.body.find((a) => a.id === draft.id);
    if (activatedApp?.agentId) {
      const row = await api(`/internal/agents/${activatedApp.agentId}`, {
        token: reviewer.accessToken,
      });
      agentStatus = row.body?.status ?? null;
      if (agentStatus === 'ACTIVE') break;
    }
    await page.waitForTimeout(500);
  }
  await shot('activated', `application ${draft.reference} → Agent ${agentStatus}`);
  record(
    'activation receipt',
    `applicationStatus=${activatedApp?.status} agentId=${activatedApp?.agentId} agentStatus=${agentStatus} linkedAgentStatus=${activatedApp?.linkedAgentStatus}`,
  );
  if (!activatedApp?.agentId) throw new Error('activation produced no agentId');
  if (agentStatus !== 'ACTIVE') {
    throw new Error(`the Agent reached ${agentStatus}, not ACTIVE, after clicking Activate agent`);
  }

  // ---------------------------------------------------------------- 9. persisted class governs
  const agent = await api(`/internal/agents/${activatedApp.agentId}`, { token: maker.accessToken });
  const readiness = await api(`/internal/agents/${activatedApp.agentId}/class/readiness`, {
    token: maker.accessToken,
  });
  const persistedClassId = agent.body.agentClassId;
  if (persistedClassId !== targetClass.id) {
    throw new Error(
      `activated Agent carries class ${persistedClassId}, expected the explicitly chosen ${targetClass.id}`,
    );
  }
  const governingServices = (readiness.body.allowedServices ?? []).slice().sort().join(',');
  const expectedServices = (targetClass.applicableServices ?? []).slice().sort().join(',');
  if (governingServices !== expectedServices) {
    throw new Error(
      `the class does not govern the Agent's services: allowed=${governingServices} expected=${expectedServices}`,
    );
  }
  await shot(
    'activated-agent-class-persisted',
    `agents.agent_class_id = ${persistedClassId} (the chosen class), governing services: ${governingServices}`,
  );

  const history = await api(`/internal/agents/${activatedApp.agentId}/class/history`, {
    token: maker.accessToken,
  });
  record(
    'class history',
    (Array.isArray(history.body) ? history.body.length : '?') === 0
      ? 'entries=0 — this surface records class SWITCHES only, and no switch has occurred; the ' +
          'assignment came from activation, which is verified above through agents.agent_class_id'
      : `entries=${history.body.length} — the Agent has been moved between classes since activation`,
  );

  // The class on the Agent must also be the class the activation audit recorded, not just a match.
  const activationAudit = await query(
    `SELECT action, new_values->>'agentClassId' AS class_id
       FROM audit_events
      WHERE entity_type = 'AGENT' AND entity_id = $1
      ORDER BY occurred_at ASC`,
    [activatedApp.agentId],
  );
  record(
    'activation audit trail',
    activationAudit.length
      ? activationAudit
          .map((row) => `${row.action}${row.class_id ? `(class ${row.class_id.slice(0, 8)})` : ''}`)
          .join(' → ')
      : 'no AGENT audit rows recorded for this activation',
  );

  // Confirm in the database, not only through the API projection.
  const persistedRows = await query('SELECT agent_class_id, status FROM agents WHERE id = $1', [
    activatedApp.agentId,
  ]);
  if (persistedRows[0]?.agent_class_id !== targetClass.id) {
    throw new Error(
      `agents.agent_class_id is ${persistedRows[0]?.agent_class_id}, expected ${targetClass.id}`,
    );
  }
  record(
    'persisted class confirmed in the database',
    `agents row: status=${persistedRows[0].status} agent_class_id=${persistedRows[0].agent_class_id}`,
  );

  // ---------------------------------------------------------------- 10. audited class switch in the real Admin Web
  // The seeded target class differs in both service eligibility and its effective limit profile.
  const classCatalogue = await api('/internal/agents/classes', { token: admin.accessToken });
  const narrowerClass = classCatalogue.body.find((entry) => entry.code === 'DEMO_NO_FUNDING_L1');
  if (!narrowerClass) throw new Error('DEMO_NO_FUNDING_L1 not found in the class catalogue');
  const agentReference = agent.body.reference;
  const originalVersion = Number(agent.body.version);
  if (!Number.isSafeInteger(originalVersion) || originalVersion < 1) {
    throw new Error(`active Agent returned an invalid version: ${agent.body.version}`);
  }
  const limitsBeforeSwitch = await runtimeLimits(activatedApp.agentId);
  const readinessBeforeSwitch = await api(
    `/internal/agents/${activatedApp.agentId}/class/readiness`,
    { token: admin.accessToken },
  );
  const cashToWalletLimit = (limits) =>
    limits.products.find(
      (product) => product.product === 'CASH_TO_WALLET' && product.direction === 'OUTGOING',
    );
  const dailyLimit = (product) =>
    product?.windows?.find((window) => window.dimension === 'DAILY_AMOUNT')?.limitMinor ?? null;
  const limitsBefore = dailyLimit(cashToWalletLimit(limitsBeforeSwitch));
  record(
    'pre-switch runtime baseline',
    `class=${targetClass.code} allowed=${readinessBeforeSwitch.body.allowedServices.join(',')} ` +
      `CASH_TO_WALLET daily amount limit=${limitsBefore ?? 'not configured'}`,
  );

  await openAgentNetwork(admin);
  const directoryLink = page.getByRole('link', { name: 'Agent directory' }).first();
  await directoryLink.waitFor({ state: 'visible', timeout: 20000 });
  await directoryLink.click();
  const searchForm = page.getByRole('form', { name: 'Search agent directory' });
  await searchForm.getByLabel('Agent reference or ID').fill(agentReference);
  await searchForm.getByRole('button', { name: 'Search agents' }).click();
  const agentRow = page.getByRole('row').filter({ hasText: agentReference }).first();
  await agentRow.waitFor({ state: 'visible', timeout: 25000 });
  await agentRow.getByRole('button', { name: 'View' }).click();

  const assignmentPanel = page.getByRole('region', { name: 'Agent class governance assignment' });
  await assignmentPanel.waitFor({ state: 'visible', timeout: 20000 });
  const targetClassSelect = assignmentPanel.getByLabel('Target Agent class');
  await targetClassSelect.waitFor({ state: 'visible', timeout: 15000 });
  await targetClassSelect.selectOption(narrowerClass.id);
  const impactPanel = assignmentPanel.getByTestId('agent-class-impact-preview');
  await impactPanel.waitFor({ state: 'visible', timeout: 20000 });
  const impactText = (await impactPanel.innerText()).replace(/\\s+/g, ' ').trim();
  if (!/AGENT_FUNDING/.test(impactText) || !/AGENT_DEFUNDING/.test(impactText)) {
    throw new Error(`class preview did not show the funding-service withdrawal: ${impactText}`);
  }
  await shot('class-switch-impact-preview', impactText.slice(0, 320), assignmentPanel);
  await assignmentPanel.getByLabel('Acknowledge withdrawn services').check();
  await assignmentPanel
    .getByLabel('Class change reason')
    .fill('Synthetic acceptance: assign the no-funding class after outlet review.');
  await assignmentPanel.getByRole('button', { name: 'Reclassify Agent' }).click();

  // The drawer refreshes readiness and directory data after the server commits. Poll the persisted
  // API record rather than making the success toast the source of truth.
  let switchedAgent = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    switchedAgent = await api(`/internal/agents/${activatedApp.agentId}`, {
      token: admin.accessToken,
    });
    if (switchedAgent.body?.agentClassId === narrowerClass.id) break;
    await page.waitForTimeout(300);
  }
  if (switchedAgent?.body?.agentClassId !== narrowerClass.id) {
    throw new Error(
      `UI reported success but persisted class is ${switchedAgent?.body?.agentClassId}, expected ${narrowerClass.id}`,
    );
  }

  const readinessAfterSwitch = await api(
    `/internal/agents/${activatedApp.agentId}/class/readiness`,
    { token: admin.accessToken },
  );
  const allowedAfterSwitch = readinessAfterSwitch.body.allowedServices ?? [];
  if (
    !allowedAfterSwitch.includes('CASH_IN') ||
    allowedAfterSwitch.includes('AGENT_FUNDING') ||
    allowedAfterSwitch.includes('AGENT_DEFUNDING')
  ) {
    throw new Error(
      `new class did not change actual service eligibility: ${allowedAfterSwitch.join(',')}`,
    );
  }
  const limitsAfterSwitch = await runtimeLimits(activatedApp.agentId);
  const limitsAfter = dailyLimit(cashToWalletLimit(limitsAfterSwitch));
  if (limitsBefore === null || limitsAfter === null || limitsBefore === limitsAfter) {
    throw new Error(
      `class switch did not change the runtime CASH_TO_WALLET daily limit: before=${limitsBefore}, after=${limitsAfter}`,
    );
  }
  const switchHistory = await api(`/internal/agents/${activatedApp.agentId}/class/history`, {
    token: admin.accessToken,
  });
  const switchEvent = Array.isArray(switchHistory.body)
    ? switchHistory.body.find((entry) => entry.action === 'CLASS_SWITCHED')
    : null;
  if (
    !switchEvent ||
    switchEvent.previousClassId !== targetClass.id ||
    switchEvent.newClassId !== narrowerClass.id ||
    switchEvent.reason !== 'Synthetic acceptance: assign the no-funding class after outlet review.'
  ) {
    throw new Error(
      `class switch audit history is incomplete: ${JSON.stringify(switchHistory.body)}`,
    );
  }
  const switchedRows = await query('SELECT agent_class_id, version FROM agents WHERE id=$1', [
    activatedApp.agentId,
  ]);
  if (
    switchedRows[0]?.agent_class_id !== narrowerClass.id ||
    Number(switchedRows[0]?.version) <= originalVersion
  ) {
    throw new Error(
      `switch was not persisted with a new Agent version: ${JSON.stringify(switchedRows[0])}`,
    );
  }
  await shot(
    'class-switch-applied',
    `class=${narrowerClass.code}; allowed=${allowedAfterSwitch.join(',')}; ` +
      `CASH_TO_WALLET daily amount limit ${limitsBefore} → ${limitsAfter}; ` +
      `audit=${switchEvent.action} actor=${switchEvent.actor}`,
    assignmentPanel,
  );
  record(
    'audited class switch',
    `${targetClass.code} → ${narrowerClass.code}; persisted version ${originalVersion} → ${switchedRows[0].version}; ` +
      `audit actor=${switchEvent.actor} source=${switchEvent.source ?? 'WORKFORCE_MANUAL'}`,
  );
  record(
    'post-switch runtime eligibility and limits',
    `allowed=${allowedAfterSwitch.join(',')}; ` +
      `AGENT_FUNDING and AGENT_DEFUNDING denied; ` +
      `CASH_TO_WALLET DAILY_AMOUNT ${limitsBefore} → ${limitsAfter} minor units via AgentLimitViewService`,
  );

  // A second operator acting on the pre-switch drawer version is rejected at the API boundary.
  const staleSwitch = await api(`/internal/agents/${activatedApp.agentId}/class`, {
    token: maker.accessToken,
    method: 'POST',
    body: {
      targetClassId: targetClass.id,
      reason: 'Synthetic stale-version attempt from an earlier drawer snapshot',
      expectedVersion: originalVersion,
    },
  });
  if (staleSwitch.status !== 409 || !/version/i.test(JSON.stringify(staleSwitch.body))) {
    throw new Error(
      `stale class switch was not rejected with a version conflict: HTTP ${staleSwitch.status} ${JSON.stringify(staleSwitch.body)}`,
    );
  }
  const afterStaleAttempt = await api(`/internal/agents/${activatedApp.agentId}`, {
    token: admin.accessToken,
  });
  if (afterStaleAttempt.body?.agentClassId !== narrowerClass.id) {
    throw new Error('stale-version rejection changed the Agent class');
  }
  record(
    'stale-version rejection',
    `HTTP ${staleSwitch.status}; earlier version ${originalVersion} was refused; current class remains ${narrowerClass.code}`,
  );

  // Foreign-institution denial with real workforce sessions and reversible scope setup. The
  // synthetic Agent is affiliated through the governed maker/checker path; the maker receives a
  // temporary assignment to a DIFFERENT institution, then that assignment is revoked below.
  const managerPrincipalId = maker.principal.principalId;
  const priorManagerScopes = await query(
    `SELECT institution_id FROM workforce_institution_assignments
      WHERE principal_id=$1 AND status='ACTIVE'`,
    [managerPrincipalId],
  );
  if (priorManagerScopes.length > 0) {
    throw new Error(
      `refusing to alter an existing workforce institution scope: ${JSON.stringify(priorManagerScopes)}`,
    );
  }
  const demoInstitutions = await query(
    `SELECT id, reference FROM financial_institutions
      WHERE reference IN ('DEMO-MMO-001','DEMO-MFB-001') AND deleted_at IS NULL`,
  );
  const institutionByReference = new Map(demoInstitutions.map((item) => [item.reference, item.id]));
  const affiliatedInstitutionId = institutionByReference.get('DEMO-MMO-001');
  const foreignInstitutionId = institutionByReference.get('DEMO-MFB-001');
  if (!affiliatedInstitutionId || !foreignInstitutionId) {
    throw new Error('The synthetic approved/foreign institution fixtures are missing');
  }
  const affiliationBody = {
    institutionId: affiliatedInstitutionId,
    changeKind: 'ASSIGN',
    evidenceType: 'INSTITUTION_APPROVAL_LETTER',
    evidenceReference: `ACCEPTANCE-AFF-${runTag}`,
    reason: 'Synthetic foreign-institution class-scope acceptance fixture',
  };
  const affiliationRequest = await api(
    `/internal/agent-affiliations/${activatedApp.agentId}/request`,
    {
      token: maker.accessToken,
      method: 'POST',
      body: affiliationBody,
    },
  );
  if (affiliationRequest.status !== 201 || !affiliationRequest.body?.approvalId) {
    throw new Error(
      `synthetic affiliation request failed: HTTP ${affiliationRequest.status} ${JSON.stringify(affiliationRequest.body)}`,
    );
  }
  const checker = await signIn(ACCOUNTS.checker);
  const affiliationApproval = await api(
    `/internal/a2/workforce/approvals/${affiliationRequest.body.approvalId}/approve`,
    {
      token: checker.accessToken,
      method: 'POST',
      body: { comment: 'Independent checker for synthetic Agent affiliation' },
    },
  );
  if (![200, 201].includes(affiliationApproval.status)) {
    throw new Error(
      `independent affiliation checker failed: HTTP ${affiliationApproval.status} ${JSON.stringify(affiliationApproval.body)}`,
    );
  }
  const affiliationExecution = await api(
    `/internal/agent-affiliations/${activatedApp.agentId}/execute`,
    {
      token: checker.accessToken,
      method: 'POST',
      body: { ...affiliationBody, approvalId: affiliationRequest.body.approvalId },
    },
  );
  if (affiliationExecution.status !== 201) {
    throw new Error(
      `synthetic affiliation execution failed: HTTP ${affiliationExecution.status} ${JSON.stringify(affiliationExecution.body)}`,
    );
  }
  const temporaryScope = await api(`/internal/institutions/${foreignInstitutionId}/workforce`, {
    token: admin.accessToken,
    method: 'POST',
    body: { principalId: managerPrincipalId },
  });
  if (temporaryScope.status !== 201) {
    throw new Error(
      `temporary foreign workforce scope failed: HTTP ${temporaryScope.status} ${JSON.stringify(temporaryScope.body)}`,
    );
  }
  const foreignRead = await api(`/internal/agents/${activatedApp.agentId}/class/readiness`, {
    token: maker.accessToken,
  });
  const foreignSwitch = await api(`/internal/agents/${activatedApp.agentId}/class`, {
    token: maker.accessToken,
    method: 'POST',
    body: {
      targetClassId: targetClass.id,
      reason: 'Synthetic foreign-institution denial check',
      expectedVersion: Number(switchedRows[0].version),
    },
  });
  if (foreignRead.status !== 404 || foreignSwitch.status !== 404) {
    throw new Error(
      `foreign institution should hide and deny the Agent: readiness=${foreignRead.status}, switch=${foreignSwitch.status}`,
    );
  }
  const scopeRevocation = await api(
    `/internal/institutions/${foreignInstitutionId}/workforce/${encodeURIComponent(managerPrincipalId)}`,
    { token: admin.accessToken, method: 'DELETE' },
  );
  if (scopeRevocation.status !== 200) {
    throw new Error(
      `temporary workforce scope was not revoked: HTTP ${scopeRevocation.status} ${JSON.stringify(scopeRevocation.body)}`,
    );
  }
  record(
    'foreign-institution denial',
    `Agent affiliated with DEMO-MMO-001; maker assigned only to DEMO-MFB-001; readiness and class switch both returned 404; temporary scope revoked`,
  );

  // ---------------------------------------------------------------- 11. missing configuration
  /*
   * Create a class with permitted services but NO limit assignment and NO fee rule, and show what
   * staff see. Done through the catalogue + readiness surfaces rather than by faking a response, so
   * the empty state is the backend's own.
   */
  const bareCode = `ACC_BARE_${runTag}`;
  const bare = await api('/internal/agents/classes', {
    token: admin.accessToken,
    method: 'POST',
    body: {
      reference: bareCode,
      code: bareCode,
      name: `Acceptance Bare Class ${runTag}`,
      description: 'Synthetic class with services but no limits or commercial rules.',
      isActive: true,
      applicableServices: ['CASH_IN'],
    },
  });
  record('bare class created', `POST /agents/classes -> ${bare.status} ${bare.body?.code ?? ''}`);

  const bareAgents = await api('/internal/agents?limit=1', { token: admin.accessToken });
  const anyAgent = bareAgents.body.data?.[0];
  if (anyAgent) {
    // Preview what the bare class would mean for an existing Agent — the impact and readiness
    // projections are read-only, so this cannot mutate anything.
    const bareReadiness = await api(
      `/internal/agents/${anyAgent.id}/class/impact-preview?targetClassId=${bare.body.id}`,
      { token: admin.accessToken },
    );
    record(
      'bare class impact',
      `canSwitch=${bareReadiness.body?.canSwitch} losses=${(bareReadiness.body?.losses ?? []).length}`,
    );
  }

  /*
   * What staff SEE, not just what the API returns. A bare class is only rendered in the review queue
   * once an application targets it, so take one through approval and open its panel — the gaps below
   * are the panel's own render, not a restatement of the API payload.
   */
  const bareApp = await api('/agents/applications', {
    method: 'POST',
    body: {
      applicantReference: `ACC-BARE-${runTag}`,
      agentClassId: bare.body.id,
      businessName: `Bare Class Applicant ${runTag}`,
      contactEmail: `bare-${runTag.toLowerCase()}@example.test`,
    },
  });
  await api(`/agents/applications/${bareApp.body.id}/submit`, {
    token: bareApp.body.applicantAccessToken,
    method: 'POST',
  });
  const bareApproved = await api(`/internal/agents/applications/${bareApp.body.id}/approve`, {
    token: admin.accessToken,
    method: 'POST',
  });
  record(
    'bare class application approved',
    `POST /approve -> ${bareApproved.status} status=${bareApproved.body?.status}`,
  );

  await openAgentNetwork(admin);
  const bareRow = page.getByTestId(`application-row-${bareApp.body.id}`).first();
  await bareRow.waitFor({ state: 'visible', timeout: 25000 });
  await bareRow.getByTestId('onboarding-pre-activation-toggle').first().click();
  await page.waitForTimeout(3000);

  const gapsText = (await bareRow.getByTestId('pre-activation-gaps').count())
    ? await bareRow.getByTestId('pre-activation-gaps').first().innerText()
    : '';
  const bareServicesText = await bareRow.getByTestId('pre-activation-services').first().innerText();
  const barePricingText = (await bareRow.getByTestId('pre-activation-pricing').count())
    ? await bareRow.getByTestId('pre-activation-pricing').first().innerText()
    : '';
  const bareLimitsText = (await bareRow.getByTestId('pre-activation-limits').count())
    ? await bareRow.getByTestId('pre-activation-limits').first().innerText()
    : '';
  await shot(
    'missing-configuration-what-staff-see',
    `gaps rendered: "${gapsText.replace(/\s+/g, ' ').trim().slice(0, 260)}"`,
    bareRow,
  );

  if (!gapsText.trim()) {
    throw new Error(
      'a class with no limit assignment, no fee rule and no commission rule rendered no configuration gaps',
    );
  }
  // The wording has to distinguish "absent" from "zero"/"unlimited", or an operator will read a
  // missing rule as a free transaction.
  if (
    !/(not the same as unlimited|undefined|nothing would accrue)/i.test(
      `${gapsText} ${barePricingText}`,
    )
  ) {
    throw new Error(
      `missing configuration is not explained as absent: "${gapsText.replace(/\s+/g, ' ').trim()}"`,
    );
  }
  record(
    'missing configuration explained to staff',
    `services "${bareServicesText.trim()}" | limits "${bareLimitsText.replace(/\s+/g, ' ').trim().slice(0, 80)}" | ` +
      `pricing "${barePricingText.replace(/\s+/g, ' ').trim().slice(0, 120)}" | gaps ${gapsText.split('\n').filter((l) => l.trim()).length} line(s)`,
  );

  const bareLimitsRows = await query(
    `SELECT count(*)::int AS n FROM limit_assignments
      WHERE subject_type = 'AGENT_CLASS' AND subject_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    [bare.body.id],
  );
  const bareFeeRules = await query(
    `SELECT count(*)::int AS n FROM fee_rules
      WHERE agent_class_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    [bare.body.id],
  );
  record(
    'missing configuration confirmed in the database',
    `limit assignments=${bareLimitsRows[0].n}, class-scoped fee rules=${bareFeeRules[0].n}, ` +
      `class=${bare.body.code} — the gaps describe genuine absence, not a failed read`,
  );

  // ---------------------------------------------------------------- report
  await browser.close();

  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      adminWeb: ARGS['admin-web'],
      api: ARGS.api,
      browser: 'Chromium (serverless build) via playwright-core',
      note: 'Real Admin Web dev server → real API → disposable local PostgreSQL with synthetic data. No response is stubbed.',
      apiStartup:
        'API started with scripts/local-dev-api-server.js: release readiness reported as error (financial_dependencies_not_ready) and NOT bypassed; bound to 127.0.0.1 only.',
      database:
        'Disposable local PostgreSQL, fully migrated, synthetic accounts and synthetic Agent applications only.',
      productionGate:
        'dist/main.js was NOT used and was NOT modified; it still refuses to start until the release-readiness blockers clear.',
    },
    syntheticIdentifiers: {
      applicantReference,
      applicationId: draft.id,
      applicationReference: draft.reference,
      agentId: activatedApp.agentId,
      chosenClassId: targetClass.id,
      chosenClassCode: targetClass.code,
      bareClassId: bare.body.id,
      bareClassCode: bareCode,
      switchedClassId: narrowerClass.id,
      switchedClassCode: narrowerClass.code,
    },
    steps,
    screenshots: shots,
    findings,
    classLifecycle: {
      previousClassCode: targetClass.code,
      currentClassCode: narrowerClass.code,
      initialVersion: originalVersion,
      finalVersion: Number(switchedRows[0].version),
      auditAction: switchEvent.action,
      auditActor: switchEvent.actor,
      allowedServicesAfterSwitch: allowedAfterSwitch,
      cashToWalletDailyAmountLimitMinorBefore: limitsBefore,
      cashToWalletDailyAmountLimitMinorAfter: limitsAfter,
      staleVersionHttpStatus: staleSwitch.status,
      foreignInstitutionReadHttpStatus: foreignRead.status,
      foreignInstitutionSwitchHttpStatus: foreignSwitch.status,
      temporaryWorkforceScopeRevoked: scopeRevocation.status === 200,
    },
    separationOfDuties: {
      applicationId: probeId,
      selfApproveHttpStatus: sodAttempt.status,
      selfApproveMessage: sodAttempt.body?.message ?? null,
      stateAfterRefusedSelfApproval: probeState?.status,
      independentCheckerApprovalStatus: checkerApproves.status,
      independentCheckerResultingState: checkerApproves.body?.status,
    },
  };
  fs.writeFileSync(path.join(EVIDENCE, 'report.json'), JSON.stringify(report, null, 2));

  process.stdout.write(`\nEvidence written to ${path.relative(ROOT, EVIDENCE)}\n`);
  process.stdout.write(`${shots.length} screenshots, ${steps.length} recorded steps\n`);
  if (findings.length) {
    process.stdout.write(`\n${findings.length} finding(s) that require a human decision:\n`);
    for (const item of findings) process.stdout.write(`  ! ${item}\n`);
  }
}

main().catch(async (error) => {
  if (browser) await browser.close().catch(() => undefined);
  process.stderr.write(`\nacceptance walkthrough FAILED: ${error?.stack ?? error}\n`);
  fs.writeFileSync(
    path.join(EVIDENCE, 'failure.json'),
    JSON.stringify(
      { at: new Date().toISOString(), steps, shots, error: String(error?.stack ?? error) },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
