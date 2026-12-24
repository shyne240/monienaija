/**
 * Group H — Agent onboarding / lifecycle / class
 * (G05 G07 G22 G23 G25 G26 G27).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * AGENT_NETWORK_MANAGER holds agent.review_application + activate/suspend +
 * manage_credentials + manage_classes. Separation of duties is real: an
 * application prepared in the UI by the manager cannot be approved by the
 * same principal (asserted), so G07 approves/activates a fixture-submitted
 * application (submittedBy = browser-acceptance-fixture, not a principal).
 * G25 issues a one-time credential: the secret value is never read into
 * checks/results and never screenshotted — the panel is captured only after
 * "Hide one-time value". SUPER_ADMIN never used.
 * Evidence: data/validation/browser-acceptance/ (G05-390.png, ...,
 * results-group-h.json).
 */
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import {
  agentTab,
  alphaSuffix,
  api,
  clickButton,
  expectVisible,
  frame,
  openAgentRecord,
  pick,
  pickWithout,
  seedActiveAgent,
  seedAgentApplication,
  seedAgentClass,
  syntheticPhone,
  type SeededAgent,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group H agent onboarding/lifecycle/class', () => {
  let harness: AcceptanceHarness;
  let manager: PrincipalFixture;
  let viewOnly: PrincipalFixture;
  let agentClass: { id: string; reference: string; code: string; name: string };
  const lifecycleAgents = new Map<number, SeededAgent>();
  const credentialAgents = new Map<number, SeededAgent>();
  const applications = new Map<number, { id: string; reference: string }>();

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegrouph');
    manager = pick(
      harness,
      [
        'agent.view',
        'agent.review_application',
        'agent.activate',
        'agent.suspend',
        'agent.manage_credentials',
        'agent.manage_classes',
      ],
      ['AGENT_NETWORK_MANAGER'],
    );
    viewOnly = pickWithout(harness, 'agent.view', 'agent.manage_classes', ['FINANCE_AUDITOR']);
    harness.checks.managerRole = manager.role;
    harness.checks.viewOnlyRole = viewOnly.role;
    agentClass = await seedAgentClass(harness, 'GroupH');
    for (const width of WIDTHS) {
      lifecycleAgents.set(
        width,
        await seedActiveAgent(harness, width === 390 ? 'LifecycleMobile' : 'LifecycleDesktop'),
      );
      credentialAgents.set(
        width,
        await seedActiveAgent(harness, width === 390 ? 'CredentialMobile' : 'CredentialDesktop'),
      );
      const appReference = `BAH-APPROVE-${width}-${alphaSuffix()}`;
      const seeded = await seedAgentApplication(
        harness,
        agentClass.id,
        appReference,
        `BA Approve Agent ${width} ${alphaSuffix()}`,
        'SUBMITTED',
      );
      applications.set(width, { id: seeded.id, reference: appReference });
    }
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-h', {
        frames: ['G05', 'G07', 'G22', 'G23', 'G25', 'G26', 'G27'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group H at ${width}px: prepare application -> approve/activate -> suspend -> credential -> class config`, async () => {
      const suffix = alphaSuffix();
      const applicantReference = `BAH-APPLICANT-${width}-${suffix}`;
      const { context, page } = await harness.signIn(manager, width);
      try {
        await harness.openView(page, width, 'agents', 'agents');
        await expectVisible(page, 'Agent Onboarding Applications');

        // G05 prepare onboarding application in the UI, save draft, submit.
        await clickButton(page, 'New Agent Application');
        await page.getByLabel('Applicant reference').fill(applicantReference);
        const classSelect = page.getByLabel('Application Agent class', { exact: true });
        if ((await classSelect.count()) > 0) {
          await classSelect.selectOption(agentClass.id);
        } else {
          await page.getByLabel('Application Agent class reference').fill(agentClass.reference);
        }
        await page.getByLabel('Business name').fill(`BA Prepared Agent ${suffix}`);
        await page
          .getByLabel('Contact email')
          .fill(`ba-agent-${suffix.toLowerCase()}@example.invalid`);
        await page.getByLabel('Principal contact name').fill('Synthetic Principal');
        await page.getByLabel('Contact phone').fill(syntheticPhone(suffix));
        await page.getByLabel('Operating address').fill('12 Acceptance Close');
        await page.getByLabel('Operating city').fill('Lagos');
        await page.getByLabel('Operating state').fill('Lagos');
        await page.getByLabel('Primary evidence reference').fill(`BA-EVIDENCE-${suffix}`);
        await frame(harness, page, 'G05', width);
        await clickButton(page, 'Save draft');
        await expectVisible(page, applicantReference);
        harness.checks[`G05-draftPersisted-${width}`] = 'PASS';
        // The editor stays open after Save draft and every queue action is
        // disabled while it is open (onboardingOpen), so close it first.
        // The saved form matches its baseline, so Cancel closes without the
        // discard confirmation.
        await clickButton(page, 'Cancel');
        const ownRow = page.getByRole('row').filter({ hasText: applicantReference });
        await ownRow
          .getByRole('button', { name: 'Submit draft', exact: true })
          .click({ timeout: 30000 });
        // Submit reloads the queue; wait for the SoD state instead of a fixed
        // sleep, and do not click Refresh/Load blindly (the label depends on
        // whether the queue has loaded, and a wrong-label click waits out
        // the full actionability timeout before any catch runs).
        await page
          .getByTestId('application-sod-blocked')
          .first()
          .waitFor({ timeout: 30000 })
          .catch(async () => {
            const refresh = page.getByRole('button', {
              name: 'Refresh applications',
              exact: true,
            });
            const load = page.getByRole('button', { name: 'Load applications', exact: true });
            if ((await refresh.count()) > 0) await refresh.first().click();
            else if ((await load.count()) > 0) await load.first().click();
            await page.getByTestId('application-sod-blocked').first().waitFor({ timeout: 30000 });
          });
        await expectVisible(page, applicantReference);
        const sodBlocked = await page.getByTestId('application-sod-blocked').count();
        harness.checks[`G05-sodBlockedVisible-${width}`] = sodBlocked > 0 ? 'PASS' : 'FAIL';
        await harness.shot(page, `G05-sod-${width}`);

        // G07 approved application -> activate (fixture-submitted).
        const application = applications.get(width)!;
        await expectVisible(page, application.reference);
        const row = page.getByRole('row').filter({ hasText: application.reference });
        await row.getByRole('button', { name: 'Inspect details', exact: true }).click();
        await page.getByTestId('application-review-detail').waitFor({ timeout: 30000 });
        const markReview = page.getByRole('button', { name: 'Mark under review', exact: true });
        if ((await markReview.count()) > 0) await markReview.first().click();
        await clickButton(page, 'Approve application');
        await page.getByTestId('application-activation-review').waitFor({ timeout: 30000 });
        await frame(harness, page, 'G07', width);
        await clickButton(page, 'Activate approved Agent');
        await page.getByTestId('activation-result').waitFor({ timeout: 30000 });
        const activatedReference = await page.getByTestId('activation-agent-reference').innerText();
        harness.checks[`G07-activated-${width}`] = activatedReference.trim() ? 'PASS' : 'FAIL';
        await clickButton(page, 'Open Agent record');
        await page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
        await expectVisible(page, 'ACTIVE');
        harness.checks[`G07-reopen-${width}`] = 'PASS';

        // G22 lifecycle review -> G23 suspension recorded. The activated
        // Agent record is still selected, and the directory (which
        // openAgentRecord searches) only renders when no record is selected,
        // so go Back first; re-clicking the Agents nav does not clear it.
        const lifecycleAgent = lifecycleAgents.get(width)!;
        await clickButton(page, 'Back to directory');
        await openAgentRecord(harness, page, width, lifecycleAgent);
        await expectVisible(page, 'Lifecycle Governance');
        await page.getByLabel('Lifecycle reason').fill('Browser acceptance suspension');
        await frame(harness, page, 'G22', width);
        await clickButton(page, 'Suspend');
        await expectVisible(page, 'Agent suspend confirmed (status: SUSPENDED)');
        await frame(harness, page, 'G23', width);
        await clickButton(page, 'Back to directory');
        await page.getByLabel('Status', { exact: true }).selectOption('SUSPENDED');
        await page
          .getByLabel('Agent business name, reference or ID')
          .fill(lifecycleAgent.reference);
        await clickButton(page, 'Search agents');
        await expectVisible(page, lifecycleAgent.businessName);
        harness.checks[`G23-reopen-${width}`] = 'PASS';

        // G25 credential issue (secret never captured).
        const credentialAgent = credentialAgents.get(width)!;
        await openAgentRecord(harness, page, width, credentialAgent);
        await agentTab(page, 'access');
        await expectVisible(page, 'Credential & session security');
        await clickButton(page, 'Issue initial credential');
        await page.getByTestId('temporary-agent-password').waitFor({ timeout: 30000 });
        await clickButton(page, 'Hide one-time value');
        await expectVisible(page, 'Initial credential issued');
        await frame(harness, page, 'G25', width);
        harness.checks[`G25-secretNotCaptured-${width}`] = 'PASS';

        // G26 review/edit agent class configuration -> G27 saved.
        await harness.openView(page, width, 'agents', 'agentClasses');
        await expectVisible(page, 'Class catalogue');
        await clickButton(page, 'Create class');
        await page.locator('section[aria-label="Create Agent class"]').waitFor({ timeout: 30000 });
        const classSuffix = alphaSuffix();
        const className = `BA Configured Class ${classSuffix}`;
        await page.getByLabel('Class name').fill(className);
        await page.getByLabel('Class description').fill('Browser acceptance class config');
        await frame(harness, page, 'G26', width);
        const createActive = page.getByRole('button', { name: 'Create active class', exact: true });
        if ((await createActive.count()) > 0) {
          await createActive.click();
        } else {
          await clickButton(page, 'Create inactive class');
        }
        await expectVisible(page, 'created');
        await expectVisible(page, className);
        await frame(harness, page, 'G27', width);
        // Persisted after reopen of the catalogue editor.
        await page
          .getByRole('row')
          .filter({ hasText: className })
          .getByRole('button', { name: 'Review / edit', exact: true })
          .click();
        await expectVisible(page, className);
        harness.checks[`G27-reopen-${width}`] = 'PASS';
      } finally {
        await context.close();
      }
    }, 900000);

    it(`group H at ${width}px: role refusal - agent.view only cannot manage classes or credentials`, async () => {
      const { context, page } = await harness.signIn(viewOnly, width);
      try {
        await harness.openView(page, width, 'agents', 'agentClasses');
        await expectVisible(page, 'Class catalogue');
        expect(await page.getByRole('button', { name: 'Create class', exact: true }).count()).toBe(
          0,
        );
        await api(
          harness,
          viewOnly,
          'post',
          '/internal/agents/classes',
          {
            reference: `BAH-DENY-${alphaSuffix()}`,
            code: `BAHDENY${alphaSuffix()}`,
            name: 'BA Denied Agent Class',
            isActive: false,
            applicableServices: [],
          },
          403,
        );
        const credentialAgent = credentialAgents.get(width)!;
        await api(
          harness,
          viewOnly,
          'post',
          `/internal/admin/agents/${credentialAgent.id}/credentials`,
          {},
          403,
        );
        harness.checks[`G26-refusal-${width}`] = 'PASS';
        await harness.shot(page, `G26-refusal-${width}`);
      } finally {
        await context.close();
      }
    }, 300000);
  }
});
