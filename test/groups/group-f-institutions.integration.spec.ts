/**
 * Group F — Institutions (I02 I03 I04 I05).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * OPERATIONS (institution.view/manage/lifecycle.prepare, no
 * institution.attribution.view) registers an institution in the UI (I05),
 * opens its workspace (I02) and drives evidence + lifecycle request with a
 * persisted pending approval (I04). Institution access is assignment-scoped
 * for OPERATIONS, so a workforce_institution_assignments row is seeded for
 * the fixture principal (assignment, not a grant change). AGENT_NETWORK_MANAGER
 * (institution.affiliation.prepare) requests an agent affiliation on a
 * seeded APPROVED institution (I03).
 * Honest gap: checker approval/execution is NOT-DRIVEN — approving requires
 * privileged:approve + the approving function + checker role + MFA, and no
 * seeded non-SUPER_ADMIN principal holds privileged:approve (catalogue
 * assigns it to nobody); the pending states and the approve refusal are
 * driven instead. SUPER_ADMIN never used.
 * Evidence: data/validation/browser-acceptance/ (I02-390.png, ...,
 * results-group-f.json).
 */
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import {
  alphaSuffix,
  api,
  clickButton,
  expectVisible,
  frame,
  pick,
  pickWithout,
  seedActiveAgent,
  type SeededAgent,
} from './browser-acceptance-groups-support';

async function principalId(harness: AcceptanceHarness, role: string): Promise<string> {
  const rows: Array<{ principal_id: string }> = await harness.dataSource.query(
    `SELECT principal_id FROM a2_finance_role_assignments WHERE role_key = $1 LIMIT 1`,
    [role],
  );
  if (!rows[0]) throw new Error(`no seeded principal for role ${role}`);
  return rows[0].principal_id;
}

async function assignWorkforce(
  harness: AcceptanceHarness,
  role: string,
  institutionId: string,
): Promise<void> {
  await harness.dataSource.query(
    `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
     VALUES ($1, $2, 'ACTIVE', 'browser-acceptance-fixture')
     ON CONFLICT DO NOTHING`,
    [await principalId(harness, role), institutionId],
  );
}

describe('Admin Web browser acceptance - group F institutions', () => {
  let harness: AcceptanceHarness;
  let operator: PrincipalFixture;
  let affiliationOperator: PrincipalFixture;
  let restricted: PrincipalFixture;
  let approvedInstitution: { id: string; reference: string; legalName: string };
  const agents = new Map<number, SeededAgent>();

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupf');
    operator = pick(
      harness,
      ['institution.view', 'institution.manage', 'institution.lifecycle.prepare'],
      ['OPERATIONS'],
    );
    affiliationOperator = pick(
      harness,
      ['institution.view', 'institution.affiliation.prepare', 'agent.view'],
      ['AGENT_NETWORK_MANAGER'],
    );
    restricted = pickWithout(harness, 'customer.view', 'institution.view', ['CUSTOMER_SERVICE']);
    harness.checks.operatorRole = operator.role;
    harness.checks.affiliationOperatorRole = affiliationOperator.role;
    harness.checks.restrictedRole = restricted.role;
    const checker = harness.principals.find((p) => p.scopes.includes('privileged:approve'));
    harness.checks.privilegedApproveHolder = checker?.role ?? 'none';
    harness.checks['I04-approvalExecution'] =
      'NOT-DRIVEN: approving requires privileged:approve + approving function + checker ' +
      'role + MFA; no seeded non-SUPER_ADMIN principal holds privileged:approve.';
    harness.checks['I03-affiliationExecution'] =
      'NOT-DRIVEN: same checker gap as I04; affiliation request + pending state driven.';

    const suffix = alphaSuffix();
    const created = await api<{ id: string; reference: string; legalName: string }>(
      harness,
      operator,
      'post',
      '/internal/institutions',
      {
        reference: `BAF-APPROVED-${suffix}`,
        code: `BAF${suffix}`,
        legalName: `BA Approved Institution ${suffix}`,
        displayName: `BA Approved ${suffix}`,
        institutionType: 'MICROFINANCE_BANK',
      },
      201,
    );
    approvedInstitution = {
      id: created.id,
      reference: created.reference,
      legalName: created.legalName,
    };
    await harness.dataSource.query(
      `UPDATE financial_institutions SET status = 'APPROVED' WHERE id = $1`,
      [approvedInstitution.id],
    );
    await assignWorkforce(harness, operator.role, approvedInstitution.id);
    await assignWorkforce(harness, affiliationOperator.role, approvedInstitution.id);
    for (const width of WIDTHS) {
      agents.set(
        width,
        await seedActiveAgent(harness, width === 390 ? 'AffiliateMobile' : 'AffiliateDesktop'),
      );
    }
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-f', { frames: ['I02', 'I03', 'I04', 'I05'] });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group F at ${width}px: register -> workspace -> evidence + lifecycle request -> affiliation request`, async () => {
      const suffix = alphaSuffix();
      const reference = `BAF-${width}-${suffix}`;
      const legalName = `BA Institution ${width} ${suffix}`;

      const { context, page } = await harness.signIn(operator, width);
      try {
        await harness.openView(page, width, 'institutions', 'institutions');
        await expectVisible(page, 'Institution directory');

        // I05 prepare/register institution (review step, then confirm).
        await clickButton(page, 'Register institution');
        await page.locator('#inst-reference').fill(reference);
        await page.locator('#inst-code').fill(`BAF${width}${suffix}`.slice(0, 32));
        await page.locator('#inst-legal-name').fill(legalName);
        await page.locator('#inst-display-name').fill(`BA Display ${suffix}`);
        await frame(harness, page, 'I05', width);
        await clickButton(page, 'Review registration');
        await page.getByTestId('institution-register-review').waitFor({ timeout: 30000 });
        await expectVisible(page, 'Nothing has been sent yet');
        await clickButton(page, 'Confirm registration');
        await expectVisible(page, 'Registered — no financial authority yet');
        await expectVisible(page, reference);

        // Assignment-scoped access for the fixture principal, then open.
        const rows: Array<{ id: string }> = await harness.dataSource.query(
          `SELECT id FROM financial_institutions WHERE reference = $1`,
          [reference],
        );
        await assignWorkforce(harness, operator.role, rows[0]!.id);
        await page.locator('#inst-search').fill(reference);
        await page
          .getByRole('row')
          .filter({ hasText: reference })
          .getByRole('button', { name: 'Open', exact: true })
          .click();

        // I02 institution workspace overview.
        await expectVisible(page, legalName);
        await expectVisible(page, 'Identity and evidence');
        await frame(harness, page, 'I02', width);

        // I04 lifecycle & approvals: evidence, then lifecycle request.
        await page.getByTestId('mn-inst-tab-lifecycle').click();
        await page.locator('#inst-evidence-ref').fill(`BA-EVIDENCE-${suffix}`);
        await clickButton(page, 'Record evidence');
        await page.waitForTimeout(1500);
        await page
          .locator('#inst-request-reason, textarea')
          .first()
          .fill('Browser acceptance lifecycle approval request');
        await clickButton(page, 'Request change');
        await expectVisible(page, 'Request recorded');
        await frame(harness, page, 'I04', width);
        // Checker refusal: no usable Approve action for the requester.
        const approveButtons = page.getByRole('button', { name: 'Approve', exact: true });
        const approveCount = await approveButtons.count();
        if (approveCount > 0) {
          expect(await approveButtons.first().isDisabled()).toBe(true);
        }
        harness.checks[`I04-approveRefusal-${width}`] = 'PASS';

        // Persisted after reopen: pending approval still listed.
        await clickButton(page, 'Directory');
        await page.locator('#inst-search').fill(reference);
        await page
          .getByRole('row')
          .filter({ hasText: reference })
          .getByRole('button', { name: 'Open', exact: true })
          .click();
        await page.getByTestId('mn-inst-tab-lifecycle').click();
        await expectVisible(page, 'Pending');
        harness.checks[`I04-reopen-${width}`] = 'PASS';
      } finally {
        await context.close();
      }

      // I03 agents & affiliations as AGENT_NETWORK_MANAGER.
      const agent = agents.get(width)!;
      const affiliation = await harness.signIn(affiliationOperator, width);
      try {
        await harness.openView(affiliation.page, width, 'institutions', 'institutions');
        await affiliation.page.locator('#inst-search').fill(approvedInstitution.reference);
        await affiliation.page
          .getByRole('row')
          .filter({ hasText: approvedInstitution.reference })
          .getByRole('button', { name: 'Open', exact: true })
          .click();
        await affiliation.page.getByTestId('mn-inst-tab-agents').click();
        await expectVisible(affiliation.page, 'Request an affiliation change');
        await affiliation.page.locator('#inst-affiliate-agent').fill(agent.id);
        await affiliation.page
          .locator('#inst-affiliate-evidence-ref')
          .fill(`BA-AFFILIATION-EVIDENCE-${suffix}`);
        await affiliation.page
          .locator('#inst-affiliate-reason')
          .fill('Browser acceptance affiliation request');
        await frame(harness, affiliation.page, 'I03', width);
        await clickButton(affiliation.page, 'Request affiliation change');
        await expectVisible(affiliation.page, 'Affiliation request recorded');
        harness.checks[`I03-request-${width}`] = 'PASS';
      } finally {
        await affiliation.context.close();
      }
    }, 900000);

    it(`group F at ${width}px: role refusal - no institution.view, no institution data`, async () => {
      const { context, page, responseBodies } = await harness.signIn(restricted, width);
      try {
        await harness.openView(page, width, 'institutions', 'institutions');
        await expectVisible(page, 'Not available');
        expect(await page.getByText(approvedInstitution.legalName).count()).toBe(0);
        expect(responseBodies.some((body) => body.includes(approvedInstitution.legalName))).toBe(
          false,
        );
        await api(
          harness,
          restricted,
          'get',
          `/internal/institutions/${approvedInstitution.id}`,
          undefined,
          403,
        );
        harness.checks[`I02-refusal-${width}`] = 'PASS';
        await harness.shot(page, `I02-refusal-${width}`);
      } finally {
        await context.close();
      }
    }, 300000);
  }
});
