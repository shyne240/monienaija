/**
 * Group D — Customer register / edit
 * (C10 C11 C12 C13 C14 C20 C24 C25 C26 C27 C28 C29, plus X06/X08 recovery
 * states which belong with this write journey).
 * Real Chromium -> Admin Web -> real API -> disposable PostgreSQL (harness).
 * The registration wizard is driven end to end at 390 and 1440 with a unique
 * synthetic identity per width as OPERATIONS (customer.create + view +
 * address/contact PII scopes). C13 (wizard identity-document metadata) is
 * honestly NOT-DRIVEN: the wizard requires customer.create while identity
 * entry requires customer.view_identity_documents + kyc.review, and no
 * seeded non-SUPER_ADMIN principal holds all three (COMPLIANCE holds the
 * identity pair without customer.create; OPERATIONS the reverse) — the
 * restricted identity step is captured as evidence instead, and C26 drives
 * identity metadata in Customer 360 as COMPLIANCE. Phone OTP: the code is
 * only delivered by SMS and hashed at rest, so the disposable-DB challenge
 * hash is pinned to a known synthetic code (product PBKDF2 parameters) and
 * verification still goes through the real UI + endpoint, including a
 * wrong-code recovery attempt first. SUPER_ADMIN never used.
 * Evidence: data/validation/browser-acceptance/ (C10-390.png, ...,
 * results-group-d.json). No secrets in evidence (document number is a
 * synthetic NIN-shaped value, masked by the UI).
 */
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import {
  alphaSuffix,
  clickButton,
  customerTab,
  digits,
  expectVisible,
  frame,
  notDriven,
  openCustomer360,
  openCustomerDirectory,
  pick,
  pickWithout,
  pinRegistrationOtp,
  syntheticPhone,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group D customer register/edit', () => {
  let harness: AcceptanceHarness;
  let operator: PrincipalFixture;
  let identityOperator: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupd');
    operator = pick(
      harness,
      [
        'customer.view',
        'customer.create',
        'customer.view_address',
        'customer.view_contact_methods',
      ],
      ['OPERATIONS'],
    );
    identityOperator = pick(
      harness,
      ['customer.view', 'customer.view_identity_documents', 'kyc.review'],
      ['COMPLIANCE'],
    );
    restricted = pickWithout(harness, 'customer.view', 'customer.create', [
      'CUSTOMER_SERVICE',
      'FINANCE_AUDITOR',
    ]);
    harness.checks.operatorRole = operator.role;
    harness.checks.identityOperatorRole = identityOperator.role;
    harness.checks.restrictedRole = restricted.role;
    // Catalogue fact behind the C13 gap, asserted from real scopes.
    const wizardIdentityHolder = harness.principals.find(
      (p) =>
        p.scopes.includes('customer.create') &&
        p.scopes.includes('customer.view_identity_documents') &&
        p.scopes.includes('kyc.review'),
    );
    harness.checks.c13ScopeHolder = wizardIdentityHolder?.role ?? 'none';
    if (!wizardIdentityHolder) {
      notDriven(
        harness,
        'C13',
        'No seeded non-SUPER_ADMIN principal holds customer.create + ' +
          'customer.view_identity_documents + kyc.review, so the wizard identity step ' +
          'renders its restricted state for every entitled operator; identity metadata ' +
          'entry itself is driven as C26 in Customer 360 (COMPLIANCE).',
      );
    }
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-d', {
        frames: [
          'C10',
          'C11',
          'C12',
          'C13',
          'C14',
          'C20',
          'C24',
          'C25',
          'C26',
          'C27',
          'C28',
          'C29',
          'X06',
          'X08',
        ],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`group D at ${width}px: register wizard -> draft saved -> 360 edits -> verify phone -> reopen`, async () => {
      const suffix = alphaSuffix();
      const firstName = `SyntheticRegister${width === 390 ? 'Mobile' : 'Desktop'}`;
      const lastName = `Customer${suffix}`;
      const displayName = `${firstName} ${lastName}`;
      const phone = syntheticPhone(suffix);
      const editedPhone = syntheticPhone(`${suffix}EDIT`);
      const email = `ba-register-${suffix.toLowerCase()}@example.invalid`;

      const { context, page } = await harness.signIn(operator, width);
      try {
        await openCustomerDirectory(harness, page, width);
        await clickButton(page, 'New Customer');
        await expectVisible(page, 'Customer details');

        // C10 customer details.
        await page.locator('#registration-first-name').fill(firstName);
        await page.locator('#registration-last-name').fill(lastName);
        await frame(harness, page, 'C10', width);
        await clickButton(page, 'Create DRAFT & continue');
        await expectVisible(page, 'Contact & verification');

        // C11 contact & verification: save, OTP request, pinned-code verify.
        await page.locator('#registration-phone').fill(phone);
        await page.locator('#registration-email').fill(email);
        await frame(harness, page, 'C11', width);
        await clickButton(page, 'Save draft & continue');
        await expectVisible(page, 'Contact details saved');
        await clickButton(page, 'Send phone OTP');
        await expectVisible(page, 'OTP request accepted');
        await pinRegistrationOtp(harness, phone, '123456');
        await page.locator('#registration-otp-code').fill('123456');
        await clickButton(page, 'Verify primary phone');
        await expectVisible(page, 'Primary phone verified');
        await clickButton(page, 'Continue to address');
        await expectVisible(page, 'Residential address');

        // C12 residential address.
        await page.locator('#registration-address-line-one').fill('12 Acceptance Close');
        await page.locator('#registration-address-city').fill('Lagos');
        await page.locator('#registration-address-state').fill('Lagos');
        await frame(harness, page, 'C12', width);
        await clickButton(page, 'Save draft & continue');
        await expectVisible(page, 'Identity documents');

        // C13 restricted identity step (see header; NOT-DRIVEN recorded).
        await expectVisible(page, 'Identity-document entry is restricted');
        await harness.shot(page, `C13-restricted-${width}`);
        await clickButton(page, 'Finish registration');

        // C14 draft saved summary, then open the saved draft in 360.
        await expectVisible(page, 'REGISTRATION SAVED');
        await expectVisible(page, displayName);
        await frame(harness, page, 'C14', width);
        await clickButton(page, 'Open Customer 360°');
        await page.getByText('CUSTOMER 360°', { exact: true }).waitFor({ timeout: 30000 });
        await customerTab(page, 'personal');

        // C29 edit personal information (editor), X08 dirty-form guard on
        // navigate-away, then review + save -> C28 saved confirmation.
        await clickButton(page, 'Review profile change');
        await page.locator('#c360-profile-editor').waitFor({ timeout: 30000 });
        const editedLastName = `${lastName}Edited`;
        await page.locator('#c360-last-name').fill(editedLastName);
        await frame(harness, page, 'C29', width);
        await clickButton(page, '← Back to directory');
        await expectVisible(page, 'Leave personal information');
        await frame(harness, page, 'X08', width);
        await clickButton(page, 'Keep working');
        await clickButton(page, 'Review changes');
        await expectVisible(page, 'Review customer profile changes');
        await clickButton(page, 'Save profile');
        await page.locator('[aria-label="Customer information saved"]').waitFor({ timeout: 30000 });
        await frame(harness, page, 'C28', width);

        // C24 add/edit contact: replace the primary phone (clears proof).
        await page
          .locator('#c360-contacts')
          .getByRole('button', { name: 'Edit', exact: true })
          .first()
          .click();
        await page.locator('#c360-contact-editor').waitFor({ timeout: 30000 });
        await page.locator('#c360-contact-phone').fill(editedPhone);
        await frame(harness, page, 'C24', width);
        await clickButton(page, 'Save contact');
        await page.locator('[aria-label="Customer information saved"]').waitFor({ timeout: 30000 });

        // C27 verify phone ownership: wrong code first (recovery: contact
        // stays unverified), then the pinned correct code.
        await page
          .locator('#c360-contacts')
          .getByRole('button', { name: 'Verify phone', exact: true })
          .first()
          .click();
        await page.locator('#c360-otp-editor').waitFor({ timeout: 30000 });
        await expectVisible(page, 'No fabricated proof');
        await frame(harness, page, 'C27', width);
        await pinRegistrationOtp(harness, editedPhone, '654321');
        await page.locator('#c360-otp-code').fill('000000');
        await page
          .locator('#c360-otp-editor')
          .getByRole('button', { name: 'Verify phone', exact: true })
          .click();
        await page.waitForTimeout(1500);
        await expectVisible(page, 'Not verified');
        harness.checks[`C27-wrongCodeRecovery-${width}`] = 'PASS';
        await page.locator('#c360-otp-code').fill('654321');
        await page
          .locator('#c360-otp-editor')
          .getByRole('button', { name: 'Verify phone', exact: true })
          .click();
        await expectVisible(page, 'Verified');
        harness.checks[`C27-verified-${width}`] = 'PASS';

        // C25 add/edit address: change city and save.
        await page
          .locator('#c360-addresses')
          .getByRole('button', { name: 'Edit', exact: true })
          .first()
          .click();
        await page.locator('#c360-address-editor').waitFor({ timeout: 30000 });
        await page.locator('#c360-address-city').fill('Ikeja');
        await frame(harness, page, 'C25', width);
        await clickButton(page, 'Save address');
        await page.locator('[aria-label="Customer information saved"]').waitFor({ timeout: 30000 });
        await expectVisible(page, 'Ikeja');

        // X06 outcome-not-confirmed: abort the profile save response, the
        // workspace must surface the unconfirmed/review state, not success.
        await clickButton(page, 'Review profile change');
        await page.locator('#c360-profile-editor').waitFor({ timeout: 30000 });
        await page.locator('#c360-middle-name').fill('Unconfirmed');
        await page.route('**/api/v1/customers/*/profile', (route) =>
          route.request().method() === 'PATCH' ? route.abort() : route.continue(),
        );
        await clickButton(page, 'Review changes');
        await clickButton(page, 'Save profile');
        await expectVisible(page, 'Review an unconfirmed or conflicting action');
        await frame(harness, page, 'X06', width);
        await page.unroute('**/api/v1/customers/*/profile');
        harness.checks[`X06-recovery-${width}`] = 'PASS';

        // C20 reopened 360 after profile edit: edited name persisted.
        await clickButton(page, '← Back to directory');
        const discard = page.getByRole('button', { name: 'Discard and leave', exact: true });
        const directorySearch = page.getByPlaceholder('Name, reference or authorized contact');
        // The dirty-form dialog may render asynchronously after Back; wait for
        // whichever surface actually arrives instead of counting immediately.
        await Promise.race([
          discard.waitFor({ timeout: 30000 }).catch(() => undefined),
          directorySearch.waitFor({ timeout: 30000 }).catch(() => undefined),
        ]);
        if ((await discard.count()) > 0 && (await discard.isVisible())) await discard.click();
        await directorySearch.waitFor({ timeout: 30000 });
        await openCustomer360(harness, page, width, `${firstName} ${editedLastName}`);
        await expectVisible(page, editedLastName);
        await frame(harness, page, 'C20', width);
      } finally {
        await context.close();
      }

      // C26 identity metadata as COMPLIANCE on the same customer.
      const identity = await harness.signIn(identityOperator, width);
      try {
        const suffix2 = alphaSuffix();
        await openCustomer360(harness, identity.page, width, `${firstName} ${lastName}Edited`);
        await customerTab(identity.page, 'personal');
        await identity.page
          .locator('#c360-identity')
          .getByRole('button', { name: 'Add document', exact: true })
          .click();
        await identity.page.locator('#c360-identity-editor').waitFor({ timeout: 30000 });
        await identity.page.locator('#c360-identity-type').selectOption('NIN');
        await identity.page.locator('#c360-document-number').fill(`9${digits(suffix2, 10)}`);
        await frame(harness, identity.page, 'C26', width);
        await clickButton(identity.page, 'Save identity details');
        await identity.page
          .locator('[aria-label="Customer information saved"]')
          .waitFor({ timeout: 30000 });
        // Persisted after reopen: masked document row is listed.
        await clickButton(identity.page, '← Back to directory');
        await openCustomer360(harness, identity.page, width, `${firstName} ${lastName}Edited`);
        await customerTab(identity.page, 'personal');
        await expectVisible(identity.page, 'Supported identity metadata');
        await expectVisible(identity.page, 'NIN');
        harness.checks[`C26-reopen-${width}`] = 'PASS';
      } finally {
        await identity.context.close();
      }
    }, 900000);

    it(`group D at ${width}px: role refusal - customer.view without customer.create cannot register`, async () => {
      const { context, page, responseBodies } = await harness.signIn(restricted, width);
      try {
        await openCustomerDirectory(harness, page, width);
        expect(await page.getByRole('button', { name: 'New Customer', exact: true }).count()).toBe(
          0,
        );
        const denied = await page.evaluate(async () => {
          const response = await fetch('/api/v1/customers', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'INDIVIDUAL' }),
          });
          return response.status;
        });
        expect([401, 403]).toContain(denied);
        expect(responseBodies.some((body) => body.includes('registration-profile'))).toBe(false);
        harness.checks[`C10-refusal-${width}`] = 'PASS';
        await harness.shot(page, `C10-refusal-${width}`);
      } finally {
        await context.close();
      }
    }, 300000);
  }
});
