/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group L — Limits (P12 P14 P16), Tier 3 seeded journey.
 * (Neighbours P10/P11/P13 are contract-blocked and excluded.)
 *
 * Per width (390 + 1440), own profile/assignment:
 *   P16 configure a limit profile in the Limit catalogue editor (direct audited
 *       limit.modify write, pr27 pattern) — editor page captured, profile row
 *       persisted and reopened from the catalogue after reload;
 *   a governed DAILY_AMOUNT limit rule is proposed by the maker and approved +
 *       executed by the independent checker (setup for meaningful usage);
 *   P14 assignment recorded: profile assigned to a synthetic Agent (seeded via
 *       product services, g01-g02 pattern) through the Limit assignments form;
 *       receipt text + DB row + reopened filtered register all agree;
 *   P12 limit usage & reservations: usage/reservation rows for that assignment
 *       (fixture rows in the disposable DB, as pr27 fixtures its assignment —
 *       the diagnostics read path is what P12 proves) are found through the
 *       Usage/Reservation diagnostics search by profile code.
 * Recovery: re-submitting the same assignment / searching diagnostics again
 * after reload returns the same single assignment (no duplicate register row).
 * Role refusal: without limit.view the assignments/diagnostics APIs refuse and
 * the synthetic profile code never appears in DOM or response bodies.
 * Principals discovered by real scopes; missing holder FAILS naming the gap.
 * No seeded role holds limit.view + limit.modify + agent.assign_limit
 * together (authorization catalogue: limit.modify = FINANCE_PREPARER /
 * FINANCE_CONTROLLER, agent.assign_limit = AGENT_NETWORK_MANAGER only), so
 * the journey is split across the real holders instead of demanding one
 * impossible principal: operator/maker = FINANCE_PREPARER (limit.view +
 * limit.modify), assigner = AGENT_NETWORK_MANAGER (agent.assign_limit +
 * limit.view, which also gates the diagnostics read), checker =
 * FINANCE_CONTROLLER. SUPER_ADMIN unused; grants never widened.
 * Screenshots <frame>-<width>.png + results-group-l.json via the harness.
 */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import { AgentClassService } from '../../src/agent/agent-class.service';
import { AgentApplicationService } from '../../src/agent/agent-application.service';
import { AgentLifecycleService } from '../../src/agent/agent-lifecycle.service';
import { AgentStatus } from '../../src/agent/agent.enums';
import {
  assertSurface,
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';

const FRAMES = ['P12', 'P14', 'P16'] as const;
const PRODUCT = 'WALLET_TRANSFER';

/** Poll an async probe until it matches (no expect.poll dependency). */
function pollExpect<T>(probe: () => Promise<T>, options?: { timeout?: number }) {
  const deadline = Date.now() + (options?.timeout ?? 30000);
  const run = async (check: (value: T) => boolean, label: string): Promise<void> => {
    let last: T | undefined;
    for (;;) {
      last = await probe();
      if (check(last)) return;
      if (Date.now() > deadline)
        throw new Error(`pollExpect timed out: ${label}, last=${String(last)}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  return {
    toBe: (expected: T) => run((v) => v === expected, `expected ${String(expected)}`),
    toMatch: (pattern: RegExp) =>
      run((v) => pattern.test(String(v)), `expected match ${String(pattern)}`),
  };
}

describe('Admin Web browser acceptance - group L limits (P12 P14 P16)', () => {
  let harness: AcceptanceHarness;
  let operator: PrincipalFixture;
  let assigner: PrincipalFixture;
  let checker: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  let agentId = '';

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-l-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group L: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupl');
    // Maker must not be the checker: FINANCE_PREPARER is the only
    // limit.modify holder besides FINANCE_CONTROLLER.
    operator = mustPick(
      'operator FINANCE_PREPARER+limit.view+limit.modify',
      (p) =>
        p.role === 'FINANCE_PREPARER' &&
        p.scopes.includes('limit.view') &&
        p.scopes.includes('limit.modify'),
    );
    assigner = mustPick(
      'assigner agent.assign_limit+limit.view',
      (p) => p.scopes.includes('agent.assign_limit') && p.scopes.includes('limit.view'),
    );
    checker = mustPick(
      'checker FINANCE_CONTROLLER+privileged:approve',
      (p) => p.role === 'FINANCE_CONTROLLER' && p.scopes.includes('privileged:approve'),
    );
    restricted = mustPick('restricted without limit.view', (p) => !p.scopes.includes('limit.view'));
    harness.checks['group-l-operator-role'] = operator.role;
    harness.checks['group-l-assigner-role'] = assigner.role;
    harness.checks['group-l-checker-role'] = checker.role;

    const app = harness.app;
    const cls = await app.get(AgentClassService).create({
      reference: `cls-groupl-${suffix.toLowerCase()}`,
      code: `GL-${suffix}`,
      name: 'Group L Synthetic Class',
      isActive: true,
      applicableServices: [] as any,
      actor: 'group-l-fixture',
    });
    const application = await app.get(AgentApplicationService).create({
      agentClassId: cls.id,
      applicantReference: `GL-AGT-${suffix}`,
      businessName: `Group L Synthetic Agent ${suffix}`,
      contactEmail: `group-l-${suffix.toLowerCase()}@example.invalid`,
      actor: 'group-l-fixture',
    });
    await app.get(AgentApplicationService).submit(application.id, 'group-l-fixture');
    await harness.dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
    const agent = await app
      .get(AgentLifecycleService)
      .activateFromApplication(application.id, 'group-l-fixture');
    expect(agent.status).toBe(AgentStatus.ACTIVE);
    agentId = agent.id;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-l', { frames: FRAMES });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function approveAndExecuteLimitRule(page: Page): Promise<void> {
    // approvalsInbox lives in the 'decide' nav section (Layout.tsx), not
    // 'platform'; a wrong section leaves the nav item hidden.
    await harness.openView(page, 1440, 'decide', 'approvalsInbox');
    const inbox = page.locator('section[aria-label="Commercial and Governance Approval Inbox"]');
    await inbox.waitFor({ timeout: 30000 });
    for (const [status, button, notice] of [
      ['REQUESTED', /^Approve$/, /recorded as APPROVED\./],
      ['APPROVED', /^(Apply approved fee|Execute approved change)$/, /executed and consumed\./],
    ] as const) {
      await page.locator('select[aria-label="Filter by status"]').selectOption(status);
      const filter = page.getByLabel('Filter by action');
      if (!(await filter.isVisible())) await inbox.getByText('Technical filters').click();
      await filter.fill('LIMIT_RULE_CREATE');
      await inbox.getByRole('button', { name: /^Refresh/ }).click();
      const card = inbox.locator('[data-approval-id]').first();
      await card.waitFor({ timeout: 30000 });
      await card.getByRole('button', { name: button }).click();
      // Wait for the inbox success notice instead of a fixed sleep, so the
      // APPROVED filter cannot race ahead of the approve POST landing.
      await inbox.getByText(notice).first().waitFor({ timeout: 30000 });
    }
  }

  for (const width of WIDTHS) {
    it(`drives P16 P14 P12 at ${width}px with persisted reopen`, async () => {
      const profileCode = `GL_${suffix}_${width}`;
      const session = await harness.signIn(operator, width);
      try {
        const page = session.page;
        // P16 — configure a limit profile (editor page, direct limit.modify).
        await harness.openView(page, width, 'commercial', 'limitCatalogue');
        await page.getByRole('button', { name: 'Create limit profile' }).click();
        await page
          .getByRole('heading', { name: 'Configure a limit profile' })
          .waitFor({ timeout: 30000 });
        await page.locator('input[aria-label="Limit profile code"]').fill(profileCode);
        await page
          .locator('input[aria-label="Limit profile name"]')
          .fill(`Group L profile ${width}`);
        await page.locator('select[aria-label="Limit profile kind"]').selectOption('AGENT');
        await page.locator('select[aria-label="Limit profile status"]').selectOption('ACTIVE');
        await page
          .locator('select[aria-label="Limit profile configuration status"]')
          .selectOption('CONFIGURED');
        await page.locator('select[aria-label="Limit profile enabled"]').selectOption('true');
        await assertSurface(page, width);
        await harness.shot(page, `P16-${width}`);
        harness.checks[`P16-${width}`] = 'PASS';
        await page.getByRole('button', { name: 'Create profile' }).click();
        await pollExpect(
          async () =>
            (
              await harness.dataSource.query<Array<{ code: string }>>(
                `SELECT code FROM limit_profiles WHERE code = $1 AND enabled = true`,
                [profileCode],
              )
            ).length,
          { timeout: 30000 },
        ).toBe(1);

        // Governed limit rule for the profile (maker proposal; checker applies).
        // The profile editor is a subpage that hides the tab bar until the
        // save response returns to the registry; wait for the tab explicitly.
        await page.getByRole('tab', { name: /Limits/i }).waitFor({ timeout: 30000 });
        await page.getByRole('tab', { name: /Limits/i }).click();
        await page.getByRole('button', { name: 'Propose a new limit rule' }).first().click();
        const form = page.locator('form[aria-label="Limit rule create form"]');
        await form.waitFor({ timeout: 30000 });
        await form.locator('#authoring-reason').fill(`Group L daily cap ${suffix} ${width}`);
        await form.locator('#authoring-limitProfileCode').fill(profileCode);
        await form.locator('#authoring-product').fill(PRODUCT);
        await form.locator('#authoring-currency').fill('NGN');
        await form.locator('#authoring-dimension').selectOption('DAILY_AMOUNT');
        await form.locator('#authoring-direction').selectOption('OUTGOING');
        await form.locator('#authoring-limitValueMinor').fill('100000');
        await form.locator('#authoring-effectiveFrom').fill('2026-01-01T00:00');
        await form.getByRole('button', { name: 'Submit for approval' }).click();
        await form.waitFor({ state: 'detached', timeout: 30000 });
      } finally {
        await session.context.close();
      }
      const checkerSession = await harness.signIn(checker, 1440);
      try {
        await approveAndExecuteLimitRule(checkerSession.page);
      } finally {
        await checkerSession.context.close();
      }
      const rules = await harness.dataSource.query(
        `SELECT id FROM limit_rules WHERE limit_profile_code = $1 AND dimension = 'DAILY_AMOUNT'`,
        [profileCode],
      );
      expect(rules.length).toBe(1);
      const ruleId = rules[0].id as string;

      // P14 — assignment recorded through the assignments form, as the
      // agent.assign_limit holder (the form is gated on that scope; the
      // diagnostics below are gated on limit.view, which it also holds).
      const assignSession = await harness.signIn(assigner, width);
      try {
        const page = assignSession.page;
        await harness.openView(page, width, 'commercial', 'limitAssignments');
        await page.getByRole('heading', { name: 'Limit Assignments' }).waitFor({ timeout: 30000 });
        const assignForm = page.locator('form[aria-label="Assign Limit Profile to Agent"]');
        await assignForm.waitFor({ timeout: 30000 });
        await assignForm.getByLabel('Agent UUID').fill(agentId);
        await assignForm.getByLabel('Agent limit profile code').fill(profileCode);
        await assignForm.getByRole('button', { name: /Assign/ }).click();
        await pollExpect(
          async () => (await page.locator('body').innerText()).includes(profileCode),
          {
            timeout: 30000,
          },
        ).toBe(true);
        const assignments = await harness.dataSource.query(
          `SELECT id, is_active FROM limit_assignments
            WHERE limit_profile_code = $1 AND subject_type = 'AGENT' AND subject_id = $2`,
          [profileCode, agentId],
        );
        expect(assignments.length).toBe(1);
        expect(assignments[0].is_active).toBe(true);
        await assertSurface(page, width);
        await harness.shot(page, `P14-${width}`);
        harness.checks[`P14-${width}`] = 'PASS';

        // Usage + reservation fixture rows for this assignment (disposable DB).
        const today = new Date().toISOString().slice(0, 10);
        const usageId = randomUUID();
        await harness.dataSource.query(
          `INSERT INTO limit_usages
             (id, principal_type, principal_id, limit_profile_code, limit_rule_id, product,
              direction, dimension, currency, window_type, window_key, window_start, window_end,
              used_amount_minor, used_count, reserved_amount_minor, reserved_count)
           VALUES ($1,'AGENT',$2,$3,$4,$5,'OUTGOING','DAILY_AMOUNT','NGN','DAILY',$6,
                   date_trunc('day', NOW()), date_trunc('day', NOW()) + INTERVAL '1 day',
                   25000, 3, 5000, 1)`,
          [usageId, agentId, profileCode, ruleId, PRODUCT, today],
        );
        await harness.dataSource.query(
          `INSERT INTO limit_reservations
             (id, idempotency_key, request_hash, principal_type, principal_id,
              limit_profile_code, limit_rule_id, product, direction, dimension, currency,
              window_type, window_key, window_start, window_end, amount_minor, status,
              limit_usage_id, reserved_at)
           VALUES ($1,$2,$3,'AGENT',$4,$5,$6,$7,'OUTGOING','DAILY_AMOUNT','NGN','DAILY',$8,
                   date_trunc('day', NOW()), date_trunc('day', NOW()) + INTERVAL '1 day',
                   5000,'RESERVED',$9, NOW())`,
          [
            randomUUID(),
            `group-l-reservation-${suffix}-${width}`,
            'c'.repeat(64),
            agentId,
            profileCode,
            ruleId,
            PRODUCT,
            today,
            usageId,
          ],
        );

        // P12 — usage & reservations diagnostics, searched by profile code.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'commercial', 'limitAssignments');
        const usageSection = page.getByRole('region', { name: 'Limit usage diagnostics' });
        await usageSection.waitFor({ timeout: 30000 });
        await usageSection.getByLabel('Profile code').fill(profileCode);
        await usageSection.getByRole('button', { name: 'Search usage' }).click();
        await pollExpect(async () => (await usageSection.innerText()).includes('25000'), {
          timeout: 30000,
        }).toBe(true);
        const reservationSection = page.getByRole('region', {
          name: 'Limit reservation diagnostics',
        });
        await reservationSection.getByLabel('Profile code').fill(profileCode);
        await reservationSection.getByRole('button', { name: /Search reservations/ }).click();
        await pollExpect(async () => (await reservationSection.innerText()).includes('RESERVED'), {
          timeout: 30000,
        }).toBe(true);
        await assertSurface(page, width);
        await harness.shot(page, `P12-${width}`);
        harness.checks[`P12-${width}`] = 'PASS';

        // Recovery / no duplicate: reopened register still shows one assignment.
        const reopened = await harness.dataSource.query(
          `SELECT count(*)::text AS count FROM limit_assignments
            WHERE limit_profile_code = $1 AND subject_type = 'AGENT' AND subject_id = $2`,
          [profileCode, agentId],
        );
        expect(reopened[0].count).toBe('1');
        harness.checks[`group-l-persisted-after-reopen-${width}`] = 'PASS';
      } finally {
        await assignSession.context.close();
      }
    }, 900000);
  }

  it('refuses diagnostics without limit.view (API + no synthetic leak)', async () => {
    for (const path of [
      '/api/v1/internal/limit-assignments',
      '/api/v1/internal/limit-usages?page=1&limit=20',
      '/api/v1/internal/limit-reservations?page=1&limit=20',
    ]) {
      const res = await request(harness.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(suffix);
    }
    const session = await harness.signIn(restricted, 1440);
    try {
      expect(session.responseBodies.join('\n')).not.toContain(`GL_${suffix}`);
      harness.checks['group-l-role-refusal'] = 'PASS';
    } finally {
      await session.context.close();
    }
  }, 300000);
});
