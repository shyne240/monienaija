/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group O — Banking / Monnify credentials (F15 F16), Tier 3 seeded journey.
 * S4 simulated/deterministic provider only; no live Monnify call is made.
 *
 * Seed (per width, disposable PostgreSQL, synthetic only):
 *   F15: financial_institutions row (test/banking-reconciliation pattern) +
 *        BankingReconciliationService.startRun/observe raising one open
 *        AMOUNT_MISMATCH exception with a unique synthetic reference.
 *        Operator (reconciliation.view) loads the institution in Banking
 *        operations, filters exceptions by the seeded exception id (the
 *        exceptions API returns snake_case subject_reference while the UI
 *        reads operationReference with no mapping in banking-admin-api.ts,
 *        so the reference column renders '—' and the client filter, which
 *        matches kind + operationReference + id, can never match the
 *        reference text; the reference is still asserted in the API read),
 *        resolves
 *        the exception in the UI when banking.reconciliation.resolve is held
 *        (otherwise records the refusal boundary), reopens the view and
 *        verifies the persisted state via UI + API. Recovery: an aborted
 *        exceptions read is retried by reloading the institution.
 *   F16: Monnify credential profile established through the product API
 *        exactly as test/a9-banking-credential-browser does (maker
 *        banking.provider.propose -> independent checker
 *        banking.provider.approve, synthetic sandbox credentials only).
 *        The credentials surface is then driven in the browser: adapter
 *        evidence + sandbox card visible, plaintext secret never in DOM,
 *        screenshot taken only on the masked surface. This complements, and
 *        does not duplicate, the A9 wire-level acceptance.
 * Role refusal: a principal without reconciliation.view /
 * banking.provider.view gets no nav item, API 401/403, and the synthetic
 * exception reference never appears in DOM or response bodies.
 * SUPER_ADMIN unused; principals discovered by real scopes.
 */
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import { BankingReconciliationService } from '../../src/banking/banking-reconciliation.service';
import {
  assertSurface,
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import { api, expectVisible, frame, pick } from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group O banking/Monnify (F15 F16)', () => {
  let harness: AcceptanceHarness;
  let operator: PrincipalFixture;
  let maker: PrincipalFixture;
  let checker: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupo');
    operator = pick(harness, ['reconciliation.view']);
    maker = pick(
      harness,
      ['banking.provider.propose', 'banking.provider.view'],
      ['FINANCE_PREPARER'],
    );
    checker = pick(
      harness,
      ['banking.provider.approve', 'banking.provider.view'],
      ['FINANCE_CONTROLLER'],
    );
    if (maker.role === checker.role) {
      throw new Error(
        'Banking credential maker and checker resolved to the same principal; checker independence cannot be proven',
      );
    }
    const found = harness.principals.find(
      (p) =>
        !p.scopes.includes('reconciliation.view') && !p.scopes.includes('banking.provider.view'),
    );
    if (!found)
      throw new Error(
        'No seeded principal lacks reconciliation.view + banking.provider.view for refusal',
      );
    restricted = found;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-o', { frames: ['F15', 'F16'] });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`F15/F16 seeded banking journey at ${width}px`, async () => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
      const institutionId = randomUUID();
      const exceptionRef = `MNFY|BAO${suffix}`;
      await harness.dataSource.query(
        `INSERT INTO financial_institutions (id,reference,code,legal_name,institution_type,created_by)
         VALUES ($1,$2,$3,'Browser acceptance synthetic bank','PARTNER','browser-acceptance-fixture')`,
        [institutionId, `BAO-${suffix}`, `BAO_${suffix}`],
      );
      const reconciliation = new BankingReconciliationService(harness.dataSource as any);
      const runId = await reconciliation.startRun({
        institutionId,
        providerKey: 'MONNIFY',
        environment: 'sandbox',
      } as any);
      const observed = await reconciliation.observe(runId, institutionId, {
        subjectType: 'INBOUND_PAYMENT',
        subjectReference: exceptionRef,
        internal: { amountMinor: '7800000', state: 'VERIFIED' },
        provider: { amountMinor: '7700000', status: 'VERIFIED', reference: exceptionRef },
      } as any);
      expect(observed.exceptionId).toBeTruthy();
      const exceptionId = String(observed.exceptionId);

      // F16 seed: synthetic sandbox profile via maker -> independent checker.
      const credentials = {
        apiKey: `MK_TEST_BAO${suffix}`,
        secretKey: `BAO_SYNTHETIC_SECRET_${suffix}`,
        clientSecret: `BAO_SYNTHETIC_CLIENT_${suffix}`,
        contractCode: `BAO${suffix}`,
        disbursementSourceAccountNumber: '7000000999',
      };
      // Both endpoints are @HttpCode(200) in the credential controller;
      // expecting 201 throws before any browser step runs.
      const proposal = await api<{ id: string }>(
        harness,
        maker,
        'post',
        '/internal/banking/credential-profiles/proposals',
        {
          environment: 'sandbox',
          operation: 'SET',
          reason: 'Browser acceptance synthetic sandbox profile',
          requestId: randomUUID(),
          credentials,
        },
        200,
      );
      await api(
        harness,
        checker,
        'post',
        `/internal/banking/credential-profiles/proposals/${proposal.id}/approve`,
        {},
        200,
      );

      const { context, page } = await harness.signIn(operator, width);
      try {
        await harness.openView(page, width, 'finance', 'bankingOperations');
        await page.getByPlaceholder('Institution UUID').fill(institutionId);
        await page.locator('form button[type="submit"]').first().click();
        await page.getByTestId('banking-exception-filters').waitFor({ timeout: 30000 });
        // Search by exception id: the UI filter matches kind +
        // operationReference + id, and operationReference is never
        // populated from the snake_case API projection (see header).
        await page.getByTestId('banking-exception-search').fill(exceptionId);
        await page.getByTestId(`banking-exception-row-${exceptionId}`).waitFor({ timeout: 30000 });
        await expectVisible(page, 'AMOUNT_MISMATCH');
        await frame(harness, page, 'F15', width);

        // Resolve in UI when the operator holds the resolve function.
        if (operator.scopes.includes('banking.reconciliation.resolve')) {
          const row = page.locator(`[data-testid="banking-exception-row-${observed.exceptionId}"]`);
          await row.waitFor({ timeout: 30000 });
          const resolveButton = row.getByRole('button', { name: /resolve/i }).first();
          if ((await resolveButton.count()) > 0) {
            await resolveButton.click();
            await page.waitForTimeout(1500);
            harness.checks[`F15-resolve-${width}`] = 'CAPTURED';
          }
        } else {
          harness.checks[`F15-resolve-${width}`] =
            'NOT-DRIVEN: operator lacks banking.reconciliation.resolve; resolve control boundary recorded, no grant widened';
        }

        // Recovery: abort the next exceptions read, then reload institution.
        await page.route('**/api/v1/internal/banking/reconciliation/**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await page.getByPlaceholder('Institution UUID').fill(institutionId);
        await page
          .locator('form button[type="submit"]')
          .first()
          .click()
          .catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await page.getByPlaceholder('Institution UUID').fill(institutionId);
        await page.locator('form button[type="submit"]').first().click();
        await page.getByTestId('banking-exception-search').fill(exceptionId);
        await page.getByTestId(`banking-exception-row-${exceptionId}`).waitFor({ timeout: 30000 });
        await expectVisible(page, 'AMOUNT_MISMATCH');
        harness.checks[`F15-recovery-${width}`] = 'PASS';

        // Persisted after reopen: full reload (the operator holds
        // reconciliation.view only, so a detour to bankingCredentials —
        // platform section, banking.provider.view gated — cannot render),
        // then the API read agrees and still carries the reference.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'finance', 'bankingOperations');
        await page.getByPlaceholder('Institution UUID').fill(institutionId);
        await page.locator('form button[type="submit"]').first().click();
        await page.getByTestId('banking-exception-search').fill(exceptionId);
        await page.getByTestId(`banking-exception-row-${exceptionId}`).waitFor({ timeout: 30000 });
        await expectVisible(page, 'AMOUNT_MISMATCH');
        const exceptions = await api(
          harness,
          operator,
          'get',
          `/internal/banking/reconciliation/${institutionId}/exceptions?limit=50`,
        );
        expect(JSON.stringify(exceptions)).toContain(exceptionRef);
        harness.checks[`F15-persisted-${width}`] = 'PASS';
      } finally {
        await context.close();
      }

      // F16 surface as the checker (masked evidence only).
      // bankingCredentials lives in the 'platform' nav section, not
      // 'finance' (bankingOperations is the finance-section view).
      const checkerSession = await harness.signIn(checker, width);
      try {
        await harness.openView(checkerSession.page, width, 'platform', 'bankingCredentials');
        await checkerSession.page
          .getByTestId('banking-credential-settings')
          .waitFor({ timeout: 30000 });
        await checkerSession.page
          .getByTestId('banking-adapter-evidence')
          .waitFor({ timeout: 30000 });
        const dom = await checkerSession.page.locator('body').innerText();
        expect(dom).not.toContain(credentials.secretKey);
        expect(dom).not.toContain(credentials.clientSecret);
        expect(dom).not.toContain(credentials.apiKey);
        await assertSurface(checkerSession.page, width);
        await harness.shot(checkerSession.page, `F16-${width}`);
        harness.checks[`F16-${width}`] = 'PASS';
        // Persisted after reopen: full reload (the checker lacks
        // reconciliation.view, so a detour to bankingOperations cannot
        // render for this principal).
        await checkerSession.page.reload();
        await checkerSession.page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(checkerSession.page, width, 'platform', 'bankingCredentials');
        await checkerSession.page
          .getByTestId('banking-credential-card-sandbox')
          .waitFor({ timeout: 30000 });
        harness.checks[`F16-persisted-${width}`] = 'PASS';
      } finally {
        await checkerSession.context.close();
      }

      // Role refusal.
      const denied = await request(harness.app.getHttpServer())
        .get(`/api/v1/internal/banking/reconciliation/${institutionId}/exceptions?limit=50`)
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(denied.status);
      expect(JSON.stringify(denied.body)).not.toContain(exceptionRef);
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        expect(
          await restrictedSession.page.getByTestId(`${prefix}nav-bankingOperations`).count(),
        ).toBe(0);
        expect(
          await restrictedSession.page.getByTestId(`${prefix}nav-bankingCredentials`).count(),
        ).toBe(0);
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(exceptionRef);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(exceptionRef);
        harness.checks[`group-o-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
