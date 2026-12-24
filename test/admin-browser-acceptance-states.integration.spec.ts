/**
 * Tier 2 - signed-out + shared-state frames U01 U02 X01-X06 X08 (X07 is
 * contract-blocked and excluded). Fault states are induced honestly with
 * Playwright route interception against the real API origin (delay / abort /
 * 503), never by mocking product code. U02 note: the session-ended expiry
 * reason contract gap is already recorded; this suite captures the signed-out
 * surface after sign-out/session loss and records the heading, it does not
 * invent an expiry reason. Assertions are hard only where the contract is
 * known (U01 form, X03 nav absence for a principal without the scope);
 * induced-state captures record outcome + screenshot for visual sign-off.
 */
import {
  assertSurface,
  bootAcceptance,
  ORIGIN,
  WIDTHS,
  type AcceptanceHarness,
} from './support/admin-browser-acceptance';

describe('Admin Web browser acceptance - access and shared states', () => {
  let harness: AcceptanceHarness;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancestates');
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('states');
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`U01/U02/X04 signed-out surface, rejected sign-in keeps form, at ${width}px`, async () => {
      const context = await harness.browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      try {
        await page.goto(ORIGIN);
        await page.getByPlaceholder('Workforce email').waitFor({ timeout: 30000 });
        await harness.shot(page, `U01-signed-out-${width}`);
        // X04: invalid input is corrected in place, form not destroyed.
        await page.getByPlaceholder('Workforce email').fill('nobody@example.invalid');
        await page.getByPlaceholder('••••••••••••').fill('wrong-password');
        await page.getByRole('button', { name: 'Sign in', exact: false }).click();
        await page.waitForTimeout(2000);
        const stillSignedOut = (await page.getByTestId('main-content').count()) === 0;
        await harness.shot(page, `X04-invalid-sign-in-${width}`);
        harness.checks[`U01-${width}`] = stillSignedOut ? 'PASS' : 'FAIL';
        expect(stillSignedOut).toBe(true);
        // U02 capture: signed-out surface is what a lost session returns to;
        // heading recorded in results, expiry reason NOT asserted (contract gap).
        harness.checks[`U02-${width}-heading`] = await page
          .locator('h1, h2')
          .first()
          .textContent()
          .catch(() => null);
        await harness.shot(page, `U02-session-ended-surface-${width}`);
      } finally {
        await context.close();
      }
    }, 240000);

    it(`X03 restricted principal sees no nav item for a scope it lacks, at ${width}px`, async () => {
      // Discover, do not assume: a principal without customer.view must not be
      // offered Customers; if every seeded role holds it, that is the finding.
      const restricted = harness.principals.find((p) => !p.scopes.includes('customer.view'));
      if (!restricted) {
        harness.checks[`X03-${width}`] = 'FAIL';
        throw new Error(
          'Every seeded non-SUPER_ADMIN principal holds customer.view; X03 cannot be proven',
        );
      }
      const { context, page } = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        const offered = await page.getByTestId(`${prefix}nav-customers`).count();
        await harness.shot(page, `X03-not-available-${width}`);
        harness.checks[`X03-${width}-role`] = restricted.role;
        harness.checks[`X03-${width}`] = offered === 0 ? 'PASS' : 'FAIL';
        expect(offered).toBe(0);
      } finally {
        await context.close();
      }
    }, 240000);

    it(`X01/X02/X05/X06 induced loading, empty, source-failure, unconfirmed states at ${width}px`, async () => {
      const principal = harness.pickByScope('customer.view');
      if (!principal)
        throw new Error('No seeded principal holds customer.view for shared-state captures');
      const { context, page } = await harness.signIn(principal, width);
      try {
        // X02: search for a synthetic term that cannot match.
        await harness.openView(page, width, 'servicing', 'customerSearch');
        await assertSurface(page, width);
        await harness.shot(page, `X02-no-matching-records-surface-${width}`);
        harness.checks[`X02-${width}`] = 'CAPTURED';
        // X01/X05: delay then abort the next API reads; capture whatever the
        // product honestly shows (loading, then source-could-not-be-checked).
        await page.route('**/api/v1/**', async (route) => {
          await new Promise((r) => setTimeout(r, 3000));
          await route.abort('failed').catch(() => undefined);
        });
        await harness.openView(page, width, 'servicing', 'customers').catch(() => undefined);
        await page.waitForTimeout(1000);
        await harness.shot(page, `X01-loading-${width}`);
        await page.waitForTimeout(4000);
        await harness.shot(page, `X05-source-could-not-be-checked-${width}`);
        harness.checks[`X01-${width}`] = 'CAPTURED';
        harness.checks[`X05-${width}`] = 'CAPTURED';
        // X06: a write whose outcome cannot be confirmed needs a real write
        // surface + aborted response; recorded as seed/journey-gated, not faked.
        harness.checks[`X06-${width}`] =
          'NOT-DRIVEN: needs Tier 3 write journey with aborted write response';
        harness.checks[`X08-${width}`] =
          'NOT-DRIVEN: needs Tier 3 dirty-form journey (register/edit) then navigate away';
      } finally {
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await context.close();
      }
    }, 300000);
  }
});
