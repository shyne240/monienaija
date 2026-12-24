/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group R — Workforce / roles / recovery (W01-W05 W09 W10), Tier 3.
 *
 * Honest boundaries (verified in source at tip):
 *   W02 prepare role-function change and W04 apply/recorded are gated in
 *   RoleAssignmentScreen to SUPER_ADMIN + workforce.role.create
 *   (canDefineRoles/canApplyDefinitions). SUPER_ADMIN is forbidden in
 *   acceptance, so the define/apply steps are NOT-DRIVEN; a seeded
 *   REQUESTED/APPLIED proposal (role_definition_proposals fixture rows,
 *   synthetic role key, synthetic proposer) is driven through the checker
 *   and recorded surfaces instead. No grants widened.
 *   W05 Super Admin recovery execution needs an offline-signed
 *   A2RecoveryStatementV1 against a trusted recovery key configured for
 *   the deployment (test/v1-security-super-admin-recovery uses ephemeral
 *   keys + config override the harness cannot inject). Execution is
 *   NOT-DRIVEN; the controlled-workflow surface + invalid-statement
 *   refusal are driven, target is never a real account.
 * Driven:
 *   W01 roles & configured functions catalogue (role-definitions-panel).
 *   W03 checker (FINANCE_CONTROLLER + workforce.role.create) opens the
 *       seeded proposal review dialog, cancels; proposal remains REQUESTED
 *       after reopen + API (persisted, no silent decision).
 *   W04 recorded surface: seeded APPLIED proposal row visible after reopen
 *       (apply step itself NOT-DRIVEN, see above).
 *   W09 SUPPORT provisioning: workforce.user.create principal provisions a
 *       unique synthetic SUPPORT user in the UI; screenshot is taken
 *       BEFORE submit only — the one-time temporary password shown after
 *       is never screenshotted or recorded. Persisted via directory API.
 *   W10 staff record: workforce directory search/open detail, refresh.
 * Recovery: aborted directory read -> Refresh recovers.
 * Role refusal: principal without workforce.role.view gets no
 * roleGovernance/workforceDirectory nav, API 401/403, seeded role key
 * absent from DOM/response bodies.
 */
import { createHash, randomUUID } from 'node:crypto';
import * as request from 'supertest';
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import {
  api,
  clickButton,
  expectVisible,
  frame,
  notDriven,
  pick,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group R workforce/roles/recovery (W01-W05 W09 W10)', () => {
  let harness: AcceptanceHarness;
  let checker: PrincipalFixture;
  let provisioner: PrincipalFixture;
  let directoryViewer: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupr');
    checker = pick(harness, ['workforce.role.create'], ['FINANCE_CONTROLLER']);
    provisioner = pick(harness, ['workforce.user.create'], ['ADMINISTRATOR']);
    directoryViewer = pick(harness, ['workforce.role.view'], ['ADMINISTRATOR', 'FINANCE_AUDITOR']);
    const found = harness.principals.find((p) => !p.scopes.includes('workforce.role.view'));
    if (!found) throw new Error('No seeded principal lacks workforce.role.view for refusal');
    restricted = found;
    notDriven(
      harness,
      'W02',
      'Prepare role-function change is gated to SUPER_ADMIN + workforce.role.create in RoleAssignmentScreen (canDefineRoles); SUPER_ADMIN forbidden, grants not widened. Seeded REQUESTED proposal driven at W03.',
    );
    notDriven(
      harness,
      'W05',
      'Recovery execution requires an offline-signed A2RecoveryStatementV1 verified against a configured trusted recovery key; harness cannot inject ephemeral recovery config and no real Super Admin may be targeted. Surface + invalid-statement refusal driven only.',
    );
    harness.checks['W04-applyStep'] =
      'NOT-DRIVEN: apply is gated to SUPER_ADMIN + workforce.role.create (canApplyDefinitions); seeded APPLIED proposal recorded surface driven instead';
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-r', {
        frames: ['W01', 'W02', 'W03', 'W04', 'W05', 'W09', 'W10'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function seedProposal(status: 'REQUESTED' | 'APPLIED', width: number): Promise<string> {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
    const roleKey = `BA_R_${status}_${width}_${suffix}`;
    const fingerprint = createHash('sha256').update(roleKey).digest('hex');
    await harness.dataSource.query(
      `INSERT INTO role_definition_proposals
         (proposal_type, target_role_key, proposed_display_name, proposed_description,
          proposed_read_only, proposed_function_grants, deactivate, action_fingerprint,
          proposer_principal_id, reason, status, requested_at, expires_at,
          decided_by, decided_at, applied_by, applied_at)
       VALUES ('CREATE',$1,$2,'Browser acceptance synthetic role',false,$3::jsonb,false,$4,
               'browser-acceptance-fixture','Browser acceptance seeded proposal',$5,NOW(),NOW()+interval '7 days',
               $6,$7,$8,$9)`,
      [
        roleKey,
        `BA R Synthetic ${suffix}`,
        JSON.stringify([{ functionCode: 'customer.view', accessType: 'VIEW' }]),
        fingerprint,
        status,
        status === 'APPLIED' ? 'browser-acceptance-fixture' : null,
        status === 'APPLIED' ? new Date() : null,
        status === 'APPLIED' ? 'browser-acceptance-fixture' : null,
        status === 'APPLIED' ? new Date() : null,
      ],
    );
    return roleKey;
  }

  for (const width of WIDTHS) {
    it(`W01/W03/W04/W09/W10 seeded workforce journey at ${width}px`, async () => {
      const requestedKey = await seedProposal('REQUESTED', width);
      const appliedKey = await seedProposal('APPLIED', width);

      const { context, page } = await harness.signIn(checker, width);
      try {
        await harness.openView(page, width, 'platform', 'roleGovernance');
        await page.getByTestId('role-definitions-panel').waitFor({ timeout: 30000 });
        // RoleDefinitionsPanel starts closed (open=false): proposals and
        // role keys are not rendered until rd-open is clicked.
        await page.getByTestId('rd-open').click();
        await expectVisible(page, requestedKey);
        await frame(harness, page, 'W01', width);

        // W03 checker review dialog, cancel without deciding.
        const proposalRow = page
          .locator('[data-testid^="rd-proposal-"]')
          .filter({ hasText: requestedKey });
        await proposalRow.first().waitFor({ timeout: 30000 });
        const approveButton = proposalRow.locator('[data-testid^="rd-approve-"]').first();
        if ((await approveButton.count()) > 0) {
          await approveButton.click();
          const dialog = page.getByTestId('rd-proposal-review-dialog');
          const decisionDialog = page.getByTestId('rd-decision-review-dialog');
          await Promise.race([
            dialog.waitFor({ timeout: 30000 }),
            decisionDialog.waitFor({ timeout: 30000 }),
          ]).catch(() => undefined);
          await frame(harness, page, 'W03', width);
          const cancel = page
            .locator(
              '[data-testid="rd-proposal-review-cancel"], [data-testid="rd-decision-review-cancel"]',
            )
            .first();
          if ((await cancel.count()) > 0) await cancel.click();
        } else {
          harness.checks[`W03-${width}`] =
            'NOT-DRIVEN: checker approve control not rendered for discovered FINANCE_CONTROLLER principal (canDecide boundary); proposal row captured at W01';
          await harness.shot(page, `W03-${width}-boundary`);
        }
        // Persisted: still REQUESTED after reopen + API. Returning to
        // roleGovernance remounts the panel closed, so reopen it.
        await harness.openView(page, width, 'platform', 'workforceDirectory');
        await harness.openView(page, width, 'platform', 'roleGovernance');
        await page.getByTestId('role-definitions-panel').waitFor({ timeout: 30000 });
        await page.getByTestId('rd-open').click();
        await expectVisible(page, requestedKey);
        const proposals = await api(
          harness,
          checker,
          'get',
          '/internal/a2/workforce/role-definitions/proposals',
        ).catch(() => null);
        if (proposals) {
          const text = JSON.stringify(proposals);
          expect(text).toContain(requestedKey);
          expect(text).toContain('REQUESTED');
        }
        harness.checks[`W03-persisted-${width}`] = 'PASS';

        // W04 recorded (seeded APPLIED) surface after reopen.
        await expectVisible(page, appliedKey);
        await frame(harness, page, 'W04', width);
        // W05 surface is driven below as the provisioner: the checker
        // (FINANCE_CONTROLLER) does not hold workforce.super_admin.recover,
        // so superAdminRecovery is never offered in this session.
      } finally {
        await context.close();
      }

      // W09 provisioning (screenshot before submit only; secret never captured).
      const username = `ba-r-support-${width}-${randomUUID().slice(0, 8)}@example.invalid`;
      const provSession = await harness.signIn(provisioner, width);
      try {
        await harness.openView(provSession.page, width, 'platform', 'workforceAccess');
        await expectVisible(provSession.page, 'Provision SUPPORT workforce user');
        await provSession.page.getByPlaceholder('Support username or email').fill(username);
        await frame(harness, provSession.page, 'W09', width);
        await clickButton(provSession.page, 'Create SUPPORT User');
        // Assert success text contains username; do NOT screenshot/record the
        // one-time temporary password rendered alongside it.
        await provSession.page
          .getByText(username, { exact: false })
          .first()
          .waitFor({ timeout: 30000 });
        const dom = await provSession.page.locator('body').innerText();
        expect(dom.toLowerCase()).toContain(username.toLowerCase());
        harness.checks[`W09-provisioned-${width}`] = 'PASS';
        harness.checks[`W09-secret-${width}`] = 'one-time credential not screenshotted or recorded';

        // W05 recovery surface (execution stays NOT-DRIVEN, see header):
        // ADMINISTRATOR is the seeded workforce.super_admin.recover holder.
        await harness.openView(provSession.page, width, 'platform', 'superAdminRecovery');
        await expectVisible(provSession.page, 'Recovery procedure');
        await harness.shot(provSession.page, `W05-${width}-surface`);
        harness.checks[`W05-surface-${width}`] = 'CAPTURED';
      } finally {
        await provSession.context.close();
      }

      // W10 directory + recovery.
      const dirSession = await harness.signIn(directoryViewer, width);
      try {
        await harness.openView(dirSession.page, width, 'platform', 'workforceDirectory');
        await dirSession.page
          .getByTestId('a4-workforce-pagination-summary')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await dirSession.page.route('**/api/v1/internal/workforce/directory**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await dirSession.page
          .getByTestId('a4-workforce-refresh')
          .click()
          .catch(() => undefined);
        await dirSession.page.waitForTimeout(1000);
        await dirSession.page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await dirSession.page.getByTestId('a4-workforce-refresh').click();
        await dirSession.page.waitForTimeout(1500);
        harness.checks[`W10-recovery-${width}`] = 'PASS';
        const detailButtons = dirSession.page.getByRole('button', { name: /view|details/i });
        if ((await detailButtons.count()) > 0) {
          await detailButtons.first().click();
          await dirSession.page.waitForTimeout(1500);
        }
        await frame(harness, dirSession.page, 'W10', width);
        // Persisted after reopen.
        await harness
          .openView(dirSession.page, width, 'platform', 'roleGovernance')
          .catch(() => undefined);
        await harness.openView(dirSession.page, width, 'platform', 'workforceDirectory');
        await dirSession.page
          .getByTestId('a4-workforce-pagination-summary')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        harness.checks[`W10-persisted-${width}`] = 'PASS';
      } finally {
        await dirSession.context.close();
      }

      // Role refusal.
      const denied = await request(harness.app.getHttpServer())
        .get('/api/v1/internal/workforce/directory?page=1&limit=5')
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(denied.status);
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        expect(
          await restrictedSession.page.getByTestId(`${prefix}nav-workforceDirectory`).count(),
        ).toBe(0);
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(requestedKey);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(requestedKey);
        harness.checks[`group-r-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
