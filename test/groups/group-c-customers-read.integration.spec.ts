/**
 * Group C — Customers read / 360 (C01 C02 C03 C05 C06 C07 C08 C09 C22 M01 U03).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * Seed: synthetic ACTIVE customer (profile/contact/address via the workforce
 * API as OPERATIONS), wallet + CASH_IN journal, institution + enrolment row,
 * plus a DRAFT customer for C22. Principals discovered by real scopes:
 * OPERATIONS (customer.view/create/view_wallets/view_transactions/address/
 * contact/support), FINANCE_AUDITOR or COMPLIANCE for C08
 * (institution.attribution.view gates the enrolment read), and a
 * customer.view holder without customer.view_wallets for the refusal journey.
 * SUPER_ADMIN never used; no grants widened. Every frame is driven at 390 and
 * 1440 with the synthetic record visible; page visits alone do not close a
 * frame. Evidence: data/validation/browser-acceptance/ (C01-390.png, ...,
 * results-group-c.json). No passwords/tokens/principal ids in evidence.
 */
import { randomUUID } from 'node:crypto';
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
  customerTab,
  expectVisible,
  frame,
  openCustomer360,
  openCustomerDirectory,
  pick,
  pickWithout,
  seedCustomer,
  seedCustomerWalletActivity,
  setCustomerStatus,
  type SeededCustomer,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group C customers read/360', () => {
  let harness: AcceptanceHarness;
  let operator: PrincipalFixture;
  let enrolmentViewer: PrincipalFixture;
  let restricted: PrincipalFixture;
  let customer: SeededCustomer;
  let draft: SeededCustomer;
  let institutionName = '';
  const activityReference = `BA-C-ACT-${alphaSuffix()}`;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupc');
    operator = pick(
      harness,
      [
        'customer.view',
        'customer.create',
        'customer.view_wallets',
        'customer.view_transactions',
        'customer.view_address',
        'customer.view_contact_methods',
        'customer.manage_support_case',
      ],
      ['OPERATIONS'],
    );
    enrolmentViewer = pick(
      harness,
      ['customer.view', 'institution.attribution.view', 'institution.view'],
      ['FINANCE_AUDITOR', 'COMPLIANCE'],
    );
    restricted = pickWithout(harness, 'customer.view', 'customer.view_wallets', [
      'FINANCE_AUDITOR',
      'COMPLIANCE',
      'ADMINISTRATOR',
    ]);
    harness.checks.operatorRole = operator.role;
    harness.checks.enrolmentViewerRole = enrolmentViewer.role;
    harness.checks.restrictedRole = restricted.role;

    customer = await seedCustomer(harness, operator, 'Read');
    await setCustomerStatus(harness, customer.id, 'ACTIVE');
    await seedCustomerWalletActivity(harness, customer.id, activityReference);
    draft = await seedCustomer(harness, operator, 'Draft');

    // Institution + enrolment fixture (C08): registered through the real API
    // by an institution.manage holder, enrolment row seeded in the disposable
    // DB (the governed maker-checker enrolment write is group F territory).
    const institutionManager = pick(
      harness,
      ['institution.manage', 'institution.view'],
      ['OPERATIONS'],
    );
    const suffix = alphaSuffix();
    institutionName = `BA Read Synthetic Bank ${suffix}`;
    const institution = await api<{ id: string }>(
      harness,
      institutionManager,
      'post',
      '/internal/institutions',
      {
        reference: `BA-C-INST-${suffix}`,
        code: `BAC${suffix}`,
        legalName: institutionName,
        displayName: institutionName,
        institutionType: 'MICROFINANCE_BANK',
      },
      201,
    );
    await harness.dataSource.query(
      `INSERT INTO customer_institution_enrolments
         (reference, customer_id, institution_id, status, status_reason,
          financial_eligibility, kyc_reuse_authorized, approval_id,
          effective_from, created_by, updated_by)
       VALUES ($1,$2,$3,'ACTIVE','Browser acceptance synthetic enrolment',
               'PENDING_KYC',false,$4,clock_timestamp(),
               'browser-acceptance-fixture','browser-acceptance-fixture')`,
      [`BA-C-ENR-${suffix}`, customer.id, institution.id, randomUUID()],
    );
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-c', {
        frames: ['C01', 'C02', 'C03', 'C05', 'C06', 'C07', 'C08', 'C09', 'C22', 'M01', 'U03'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group C at ${width}px: directory -> 360 tabs -> draft -> record search, synthetic record visible throughout`, async () => {
      const { context, page } = await harness.signIn(operator, width);
      try {
        // C01 directory: search narrows to the synthetic ACTIVE customer.
        await openCustomerDirectory(harness, page, width);
        await page
          .getByPlaceholder('Name, reference or authorized contact')
          .fill(customer.displayName);
        const row = page
          .getByRole('row')
          .filter({ has: page.getByText(customer.displayName, { exact: false }) });
        await row.first().waitFor({ timeout: 30000 });
        await expectVisible(page, 'Active');
        await frame(harness, page, 'C01', width);

        // C02 Customer 360 overview.
        await page
          .getByRole('button', {
            name: `Open Customer 360° for ${customer.displayName}`,
            exact: true,
          })
          .first()
          .click();
        await page.getByText('CUSTOMER 360°', { exact: true }).waitFor({ timeout: 30000 });
        await expectVisible(page, customer.displayName);
        await frame(harness, page, 'C02', width);
        if (width === 390) {
          // M01 is the 390px adaptation of the same 360 overview.
          await expectVisible(page, 'Next servicing task');
          await frame(harness, page, 'M01', width);
        }

        // C03 personal information & contact: saved profile/contact/address.
        await customerTab(page, 'personal');
        await expectVisible(page, 'Personal information');
        await expectVisible(page, customer.displayName);
        await expectVisible(page, 'Phones and email');
        await frame(harness, page, 'C03', width);

        // C05 address evidence & physical verification surface.
        await customerTab(page, 'proof');
        await expectVisible(page, 'Proof of Address');
        await expectVisible(page, 'Physical address verification');
        await frame(harness, page, 'C05', width);

        // C06 wallets: seeded NGN wallet with ledger balance.
        await customerTab(page, 'wallets');
        await expectVisible(page, 'Wallet summary');
        await expectVisible(page, 'NGN');
        await frame(harness, page, 'C06', width);

        // C07 activity: seeded CASH_IN journal reference is listed.
        await customerTab(page, 'activity');
        await expectVisible(page, 'Recorded activity');
        await expectVisible(page, activityReference);
        await frame(harness, page, 'C07', width);

        // C09 access & support: account/phone state + servicing actions,
        // no credential issuance offered.
        await customerTab(page, 'access');
        await expectVisible(page, 'Customer access');
        await expectVisible(page, 'Credential issuance remains unavailable');
        await expectVisible(page, 'Open customer support');
        await frame(harness, page, 'C09', width);

        // Back to directory keeps the search; reopen proves persistence.
        await clickButton(page, '← Back to directory');
        await page
          .getByPlaceholder('Name, reference or authorized contact')
          .waitFor({ timeout: 30000 });
        expect(
          await page.getByPlaceholder('Name, reference or authorized contact').inputValue(),
        ).toBe(customer.displayName);
        await openCustomer360(harness, page, width, customer.displayName);
        await expectVisible(page, customer.displayName);
        harness.checks[`C02-reopen-${width}`] = 'PASS';
        await clickButton(page, '← Back to directory');

        // C22 saved draft: DRAFT customer overview shows the saved-draft cards.
        await openCustomer360(harness, page, width, draft.displayName);
        await expectVisible(page, 'Saved profile');
        await expectVisible(page, 'No automatic activation');
        await frame(harness, page, 'C22', width);
        await clickButton(page, '← Back to directory');

        // U03 record search: find the synthetic customer and open the result.
        await harness.openView(page, width, 'servicing', 'customerSearch');
        await page
          .getByLabel('Name, business reference or permitted exact identifier')
          .fill(customer.displayName);
        await expectVisible(page, customer.displayName);
        await frame(harness, page, 'U03', width);
      } finally {
        await context.close();
      }
    }, 600000);

    it(`group C at ${width}px: C08 institution relationships as attribution viewer; restricted wallet refusal`, async () => {
      // C08 needs institution.attribution.view (enrolment read gate).
      const entitled = await harness.signIn(enrolmentViewer, width);
      try {
        await openCustomer360(harness, entitled.page, width, customer.displayName);
        await customerTab(entitled.page, 'institutions');
        await entitled.page.getByTestId('customer-institution-panel').waitFor({ timeout: 30000 });
        await expectVisible(entitled.page, 'Institution enrolments');
        await expectVisible(entitled.page, institutionName);
        await expectVisible(entitled.page, 'Active');
        await frame(harness, entitled.page, 'C08', width);
      } finally {
        await entitled.context.close();
      }

      // Role refusal: customer.view without customer.view_wallets gets the
      // restricted wallet state and no wallet data in DOM or API bodies.
      const refused = await harness.signIn(restricted, width);
      try {
        await openCustomer360(harness, refused.page, width, customer.displayName);
        await customerTab(refused.page, 'wallets');
        await expectVisible(
          refused.page,
          'Wallet information is restricted to authorized wallet viewers',
        );
        const dom = await refused.page.locator('body').innerText();
        expect(dom).not.toContain(activityReference);
        expect(refused.responseBodies.some((body) => body.includes(activityReference))).toBe(false);
        const denied = await api(
          harness,
          restricted,
          'get',
          `/internal/customers/${customer.id}/wallets`,
          undefined,
          403,
        ).catch((error: Error) => error);
        expect(denied).not.toBeInstanceOf(Error);
        harness.checks[`C06-refusal-${width}`] = 'PASS';
        await harness.shot(refused.page, `C06-refusal-${width}`);
      } finally {
        await refused.context.close();
      }
    }, 600000);
  }

  it('M01 at 1440px is the desktop overview already captured as C02 (390px frame)', () => {
    // M01 is explicitly the 390px adaptation; the 1440 counterpart is C02.
    harness.checks['M01-1440'] = 'NOT-DRIVEN';
    harness.checks['M01-notDrivenReason'] =
      'M01 is the Customer 360 390px adaptation frame; driven at 390px, desktop overview is C02-1440';
  });
});
