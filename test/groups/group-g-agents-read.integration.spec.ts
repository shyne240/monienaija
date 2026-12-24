/**
 * Group G — Agents read (G01 G02 G03 G04 G14 G15 G17 G20 G24).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * Seed mirrors test/g01-g02-agent-record-browser.integration.spec.ts: agent
 * class + approved application + lifecycle activation, funded wallet with an
 * AGENT_FUNDING ledger journal, plus a suspended decoy agent. FINANCE_AUDITOR
 * (agent.view + transaction.view) is the entitled activity reader;
 * AGENT_NETWORK_MANAGER (agent.view without transaction.view) is the
 * restricted reader and the outlets/terminals writer. Outlet + terminal are
 * created through the UI so G04 shows persisted estate after reopen.
 * SUPER_ADMIN never used; no secrets in evidence.
 * Evidence: data/validation/browser-acceptance/ (G01-390.png, ...,
 * results-group-g.json).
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
  type SeededAgent,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group G agents read', () => {
  let harness: AcceptanceHarness;
  let entitled: PrincipalFixture;
  let manager: PrincipalFixture;
  let agent: SeededAgent;
  let suspendedAgent: SeededAgent;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupg');
    entitled = pick(harness, ['agent.view', 'transaction.view'], ['FINANCE_AUDITOR']);
    manager = pick(
      harness,
      ['agent.view', 'agent.manage_outlets_terminals', 'agent.manage_classes'],
      ['AGENT_NETWORK_MANAGER'],
    );
    harness.checks.entitledRole = entitled.role;
    harness.checks.managerRole = manager.role;
    agent = await seedActiveAgent(harness, 'GroupG');
    suspendedAgent = await seedActiveAgent(harness, 'GroupGSuspended');
    await harness.dataSource.query(`UPDATE agents SET status = 'SUSPENDED' WHERE id = $1`, [
      suspendedAgent.id,
    ]);
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-g', {
        frames: ['G01', 'G02', 'G03', 'G04', 'G14', 'G15', 'G17', 'G20', 'G24'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group G at ${width}px: directory -> record tabs -> estate -> activity -> reopen`, async () => {
      const suffix = alphaSuffix();
      const outletReference = `BA-OUTLET-${width}-${suffix}`;
      const terminalReference = `BA-TERMINAL-${width}-${suffix}`;

      // Manager journey: G01/G02/G03/G04/G15/G14 + restricted activity.
      const mgr = await harness.signIn(manager, width);
      try {
        await harness.openView(mgr.page, width, 'agents', 'agents');
        await mgr.page.getByLabel('Status', { exact: true }).selectOption('ACTIVE');
        await mgr.page.getByLabel('Agent business name, reference or ID').fill(agent.reference);
        await clickButton(mgr.page, 'Search agents');
        await expectVisible(mgr.page, agent.businessName);
        await frame(harness, mgr.page, 'G01', width);
        await mgr.page
          .getByRole('row')
          .filter({ hasText: agent.reference })
          .getByRole('button', { name: 'Open Agent', exact: true })
          .click();
        await mgr.page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
        await expectVisible(mgr.page, agent.reference);
        await frame(harness, mgr.page, 'G02', width);

        // G03 services & limits (seeded class configuration).
        await agentTab(mgr.page, 'services');
        await expectVisible(mgr.page, 'Services & limits');
        await frame(harness, mgr.page, 'G03', width);

        // G04 outlets & terminals: create through the UI, then reload.
        await agentTab(mgr.page, 'outlets');
        await clickButton(mgr.page, 'Load outlets & terminals');
        await mgr.page.getByLabel('Outlet reference').fill(outletReference);
        await mgr.page.getByLabel('Outlet name').fill(`BA Outlet ${suffix}`);
        await clickButton(mgr.page, 'Create outlet');
        await expectVisible(mgr.page, outletReference);
        await mgr.page.getByLabel('Terminal reference').fill(terminalReference);
        await mgr.page.getByLabel('Terminal outlet').selectOption({ index: 1 });
        await clickButton(mgr.page, 'Create terminal');
        await expectVisible(mgr.page, terminalReference);
        await frame(harness, mgr.page, 'G04', width);

        // G15 access & support.
        await agentTab(mgr.page, 'access');
        await expectVisible(mgr.page, 'Access & support');
        await frame(harness, mgr.page, 'G15', width);

        // Restricted activity: no transaction.view, no funding data leaks.
        if (!manager.scopes.includes('transaction.view')) {
          await agentTab(mgr.page, 'activity');
          await mgr.page.waitForTimeout(1000);
          expect(await mgr.page.getByText(agent.activityReference).count()).toBe(0);
          expect(mgr.responseBodies.some((body) => body.includes(agent.activityReference))).toBe(
            false,
          );
          await api(
            harness,
            manager,
            'get',
            `/internal/agents/${agent.id}/transactions`,
            undefined,
            403,
          );
          harness.checks[`G17-refusal-${width}`] = 'PASS';
          await harness.shot(mgr.page, `G17-refusal-${width}`);
        }

        // G14 agent classes catalogue.
        await harness.openView(mgr.page, width, 'agents', 'agentClasses');
        await expectVisible(mgr.page, 'Class catalogue');
        await expectVisible(mgr.page, agent.classCode);
        await frame(harness, mgr.page, 'G14', width);
      } finally {
        await mgr.context.close();
      }

      // Entitled journey: G17 activity, G20 reopened after funding,
      // G24 reopened suspended agent.
      const ent = await harness.signIn(entitled, width);
      try {
        await openAgentRecord(harness, ent.page, width, agent);
        await agentTab(ent.page, 'activity');
        await clickButton(ent.page, 'Load unified stream');
        await expectVisible(ent.page, agent.activityReference);
        await frame(harness, ent.page, 'G17', width);

        // G20 reopened agent after funding: Back keeps directory state,
        // reopen shows the same funded record + activity persisted.
        await clickButton(ent.page, 'Back to directory');
        await ent.page
          .getByLabel('Agent business name, reference or ID')
          .waitFor({ timeout: 30000 });
        await ent.page
          .getByRole('row')
          .filter({ hasText: agent.reference })
          .getByRole('button', { name: 'Open Agent', exact: true })
          .click();
        await ent.page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
        await agentTab(ent.page, 'activity');
        await clickButton(ent.page, 'Load unified stream');
        await expectVisible(ent.page, agent.activityReference);
        await frame(harness, ent.page, 'G20', width);

        // G24 reopened suspended agent.
        await clickButton(ent.page, 'Back to directory');
        await ent.page.getByLabel('Status', { exact: true }).selectOption('SUSPENDED');
        await ent.page
          .getByLabel('Agent business name, reference or ID')
          .fill(suspendedAgent.reference);
        await clickButton(ent.page, 'Search agents');
        await ent.page
          .getByRole('row')
          .filter({ hasText: suspendedAgent.reference })
          .getByRole('button', { name: 'Open Agent', exact: true })
          .click();
        await ent.page.getByTestId('agent-record-workspace').waitFor({ timeout: 30000 });
        await expectVisible(ent.page, 'SUSPENDED');
        await frame(harness, ent.page, 'G24', width);
      } finally {
        await ent.context.close();
      }
    }, 900000);
  }
});
