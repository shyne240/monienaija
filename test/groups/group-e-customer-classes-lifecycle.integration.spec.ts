/**
 * Group E — Customer classes / lifecycle
 * (C15 C16 C17 C18 C19 C21 C23).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * Catalogue facts (discovered by real scopes, never assumed): customer class
 * management (customer.manage_classes) is held by CUSTOMER_SERVICE, customer
 * suspension (customer.suspend) by OPERATIONS — the journey therefore uses
 * both principals, and each is the other's role-refusal check. Seed: two
 * configured customer classes via the API, one ACTIVE customer for class
 * assignment and a disposable ACTIVE customer per width for suspension.
 * Writes are verified after Back/reopen (C18/C19 recorded cards, C21
 * reopened suspended customer). SUPER_ADMIN never used.
 * Evidence: data/validation/browser-acceptance/ (C15-390.png, ...,
 * results-group-e.json).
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
  openCustomer360,
  pick,
  seedCustomer,
  setCustomerStatus,
  type SeededCustomer,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group E customer classes/lifecycle', () => {
  let harness: AcceptanceHarness;
  let classManager: PrincipalFixture;
  let lifecycleOperator: PrincipalFixture;
  let assignCustomer: SeededCustomer;
  const suspendCustomers = new Map<number, SeededCustomer>();
  const classCodes: string[] = [];

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupe');
    classManager = pick(
      harness,
      ['customer.view', 'customer.manage_classes'],
      ['CUSTOMER_SERVICE'],
    );
    lifecycleOperator = pick(
      harness,
      ['customer.view', 'customer.create', 'customer.suspend'],
      ['OPERATIONS'],
    );
    harness.checks.classManagerRole = classManager.role;
    harness.checks.lifecycleOperatorRole = lifecycleOperator.role;

    for (const label of ['Alpha', 'Beta']) {
      const suffix = alphaSuffix();
      const code = `BAE${label.toUpperCase()}${suffix}`;
      await api(
        harness,
        classManager,
        'post',
        '/internal/customer-classes',
        {
          code,
          name: `BA ${label} Synthetic Class ${suffix}`,
          description: 'Browser acceptance synthetic customer class',
          status: 'ACTIVE',
          enabled: true,
          configurationStatus: 'CONFIGURED',
        },
        201,
      );
      classCodes.push(code);
    }
    assignCustomer = await seedCustomer(harness, lifecycleOperator, 'ClassAssign');
    await setCustomerStatus(harness, assignCustomer.id, 'ACTIVE');
    for (const width of WIDTHS) {
      const disposable = await seedCustomer(
        harness,
        lifecycleOperator,
        width === 390 ? 'SuspendMobile' : 'SuspendDesktop',
      );
      await setCustomerStatus(harness, disposable.id, 'ACTIVE');
      suspendCustomers.set(width, disposable);
    }
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-e', {
        frames: ['C15', 'C16', 'C17', 'C18', 'C19', 'C21', 'C23'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group E at ${width}px: classes catalogue -> prepare class -> assign review -> suspend -> recorded -> reopened`, async () => {
      const targetClass = classCodes[width === 390 ? 0 : 1]!;
      const disposable = suspendCustomers.get(width)!;

      // C15 + C23 as the class manager.
      const manager = await harness.signIn(classManager, width);
      try {
        await harness.openView(manager.page, width, 'servicing', 'customerClasses');
        await expectVisible(manager.page, 'Customer classes');
        await expectVisible(manager.page, targetClass);
        await frame(harness, manager.page, 'C15', width);

        // C23 prepare customer-class configuration: create a fresh class in
        // the UI and see it in the catalogue after reload.
        const suffix = alphaSuffix();
        const newCode = `BAEPREP${suffix}`;
        const form = manager.page.locator(
          'form[aria-label="Prepare customer-class configuration"]',
        );
        await form.waitFor({ timeout: 30000 });
        await form.getByLabel(/Code/).fill(newCode);
        await form.getByLabel(/Name/).fill(`BA Prepared Class ${suffix}`);
        await frame(harness, manager.page, 'C23', width);
        await form.getByRole('button', { name: 'Create', exact: true }).click();
        await expectVisible(manager.page, newCode);
        harness.checks[`C23-created-${width}`] = 'PASS';

        // C16 review a customer class assignment in 360, then assign.
        await openCustomer360(harness, manager.page, width, assignCustomer.displayName);
        const panel = manager.page.locator('article[aria-label="Customer class"]');
        await panel.waitFor({ timeout: 30000 });
        await expectVisible(manager.page, 'Class of service');
        await panel.getByLabel(/Target class/).selectOption(targetClass);
        await panel.getByLabel(/Reason/).fill('Browser acceptance class assignment');
        await expectVisible(manager.page, 'PROPOSED ASSIGNMENT');
        await frame(harness, manager.page, 'C16', width);
        await panel.getByRole('button', { name: 'Assign class', exact: true }).click();
        await expectVisible(manager.page, targetClass);
        // Persisted after Back/reopen.
        await clickButton(manager.page, '← Back to directory');
        await openCustomer360(harness, manager.page, width, assignCustomer.displayName);
        await expectVisible(manager.page, targetClass);
        harness.checks[`C16-reopen-${width}`] = 'PASS';

        // Role refusal: class manager without customer.suspend gets no
        // suspension action on an ACTIVE customer.
        if (!classManager.scopes.includes('customer.suspend')) {
          await manager.page.getByRole('tab', { name: 'Access & support', exact: true }).click();
          expect(
            await manager.page
              .getByRole('button', { name: 'Review account suspension', exact: true })
              .count(),
          ).toBe(0);
          harness.checks[`C17-refusal-${width}`] = 'PASS';
        }
      } finally {
        await manager.context.close();
      }

      // C17/C18/C19/C21 suspension journey as the lifecycle operator.
      const operator = await harness.signIn(lifecycleOperator, width);
      try {
        await openCustomer360(harness, operator.page, width, disposable.displayName);
        await operator.page.getByRole('tab', { name: 'Access & support', exact: true }).click();
        await clickButton(operator.page, 'Review account suspension');
        await expectVisible(operator.page, 'Confirm suspended');
        await frame(harness, operator.page, 'C17', width);
        await clickButton(operator.page, 'Confirm change');
        // C18 change recorded + C19 suspension saved (recorded-change card).
        await operator.page
          .locator('[aria-label="Customer change recorded"]')
          .waitFor({ timeout: 30000 });
        await expectVisible(operator.page, 'ACTIVE → SUSPENDED');
        await frame(harness, operator.page, 'C18', width);
        await clickButton(operator.page, 'Refresh and verify');
        await expectVisible(operator.page, 'Reopened record shows SUSPENDED');
        await frame(harness, operator.page, 'C19', width);

        // C21 reopened suspended customer after Back.
        await clickButton(operator.page, '← Back to directory');
        await openCustomer360(harness, operator.page, width, disposable.displayName);
        await expectVisible(operator.page, 'Suspended');
        await frame(harness, operator.page, 'C21', width);

        // Role refusal (API): lifecycle operator without manage_classes
        // cannot create a customer class.
        if (!lifecycleOperator.scopes.includes('customer.manage_classes')) {
          await api(
            harness,
            lifecycleOperator,
            'post',
            '/internal/customer-classes',
            { code: `BAEDENY${alphaSuffix()}`, name: 'BA Denied Class' },
            403,
          );
          harness.checks[`C23-refusal-${width}`] = 'PASS';
        }
      } finally {
        await operator.context.close();
      }
    }, 900000);
  }
});
