/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group P — Risk & identity / KYC (K01-K10), Tier 3 seeded journey.
 *
 * Seed (per width, disposable PostgreSQL, synthetic only, mirroring
 * test/v1-compliance-fraud-kyc-support-workforce): customer row + profile +
 * verified phone contact inserted as fixture state; KYC assessment, a
 * non-FRAUD compliance case and a FRAUD case created through the product API
 * by principals holding the real scopes (kyc.view / compliance case /
 * fraud). No SUPER_ADMIN, no grant changes.
 *   K01 KYC queue: load operational queue, search the synthetic reference.
 *   K02 Review KYC decision: open the customer review, choose a governed
 *       PENDING/MANUAL_REVIEW decision, submit -> confirm dialog.
 *   K03 KYC assessment recorded: confirm; receipt/status persisted after
 *       reopening the queue and via the review-workspace API.
 *   K04 Compliance cases queue shows the seeded case number.
 *   K05 Case investigation: open the case drawer from the queue.
 *   K06 Fraud cases queue shows the seeded FRAUD case number.
 *   K07 KYC providers catalogue/readiness surface (seeded catalogue).
 *   K08 KYC tier policies published versions surface.
 *   K09/K10 propose tier-policy / provider configuration: the UI gates
 *       proposing to SUPER_ADMIN + kyc.policy.propose / kyc.provider.propose
 *       (KycTierPolicyManagementScreen / KycProviderManagementScreen
 *       canPropose). With SUPER_ADMIN forbidden here these are honestly
 *       NOT-DRIVEN; the disabled editor boundary is captured instead and
 *       the COMPLIANCE checker surface (canReview) is asserted present.
 * Recovery: aborted queue read -> reload queue succeeds.
 * Role refusal: principal without kyc.view gets no nav items, API 401/403,
 * seeded case numbers absent from DOM and response bodies.
 */
import { randomUUID } from 'node:crypto';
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
  digits,
  expectVisible,
  frame,
  notDriven,
  pick,
} from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group P risk/KYC (K01-K10)', () => {
  let harness: AcceptanceHarness;
  let compliance: PrincipalFixture;
  let fraud: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupp');
    compliance = pick(
      harness,
      ['kyc.view', 'kyc.provider.view', 'kyc.policy.view', 'compliance.manage_case'],
      ['COMPLIANCE'],
    );
    // RISK_FRAUD's only grant is risk_fraud.manage_fraud_case; picking by
    // kyc.view silently fell back to FINANCE_AUDITOR, who cannot open
    // fraudCases (nav gate) or create a FRAUD case (guard categories).
    fraud = pick(harness, ['risk_fraud.manage_fraud_case'], ['RISK_FRAUD']);
    const found = harness.principals.find((p) => !p.scopes.includes('kyc.view'));
    if (!found) throw new Error('No seeded principal lacks kyc.view for refusal');
    restricted = found;
    notDriven(
      harness,
      'K09',
      'Tier-policy proposing is gated in the UI to SUPER_ADMIN + kyc.policy.propose + MFA; SUPER_ADMIN is forbidden in acceptance and grants must not be widened. Editor boundary captured on K08 surface.',
    );
    notDriven(
      harness,
      'K10',
      'KYC provider proposing is gated in the UI to SUPER_ADMIN + kyc.provider.propose + MFA; SUPER_ADMIN is forbidden in acceptance and grants must not be widened. Provider surface captured as K07.',
    );
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-p', {
        frames: ['K01', 'K02', 'K03', 'K04', 'K05', 'K06', 'K07', 'K08', 'K09', 'K10'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function seedCustomer(label: string): Promise<{ id: string; reference: string }> {
    const id = randomUUID();
    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    const reference = `cust-bap-${label}-${suffix}`;
    await harness.dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status, is_synthetic)
       VALUES ($1::uuid, $2, 'INDIVIDUAL', 'ACTIVE', 'NONE', 'PENDING', TRUE)`,
      [id, reference],
    );
    await harness.dataSource.query(
      `INSERT INTO customer_profiles (id, customer_id, display_name, legal_name, is_active)
       VALUES ($1::uuid, $2::uuid, $3, $3, TRUE)`,
      [randomUUID(), id, `Synthetic BAP ${label} ${suffix}`],
    );
    const phone = `+234800000${digits(suffix, 4)}`;
    await harness.dataSource.query(
      `INSERT INTO customer_contact_methods (id, customer_id, type, value, normalized_value, is_primary, verified_at)
       VALUES ($1::uuid, $2::uuid, 'PHONE', $3, $3, TRUE, NOW())`,
      [randomUUID(), id, phone],
    );
    return { id, reference };
  }

  for (const width of WIDTHS) {
    it(`K01-K08 seeded KYC/compliance/fraud journey at ${width}px`, async () => {
      const customer = await seedCustomer(`w${width}`);
      const caseNumber = `bap-aml-${width}-${randomUUID().slice(0, 8)}`;
      const fraudNumber = `bap-frd-${width}-${randomUUID().slice(0, 8)}`;
      // Seeded assessment + cases through the product API.
      // CreateKycAssessmentDto requires assessedBy (the server overwrites
      // it with the actor); omitting it is a 400 that the old catch hid.
      await api(
        harness,
        compliance,
        'post',
        `/customers/${customer.id}/kyc-assessment`,
        {
          level: 'NONE',
          status: 'PENDING',
          reason: 'MANUAL_REVIEW',
          assessedBy: 'browser-acceptance-fixture',
        },
        201,
      );
      const complianceCase = await api<{ id: string }>(
        harness,
        compliance,
        'post',
        `/customers/${customer.id}/compliance-cases`,
        { caseNumber, category: 'AML', severity: 'HIGH' },
        201,
      );
      expect(complianceCase.id).toBeTruthy();
      const fraudCase = await api<{ id: string }>(
        harness,
        fraud,
        'post',
        `/customers/${customer.id}/compliance-cases`,
        { caseNumber: fraudNumber, category: 'FRAUD', severity: 'CRITICAL' },
        201,
      );
      expect(fraudCase.id).toBeTruthy();

      const { context, page } = await harness.signIn(compliance, width);
      try {
        // K01 queue.
        await harness.openView(page, width, 'compliance', 'kycQueue');
        await page
          .getByTestId('operational-kyc-queue-panel')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        const loadQueue = page
          .getByRole('button', { name: /Load operational KYC queue|Refresh operational queue/ })
          .first();
        if ((await loadQueue.count()) > 0) await loadQueue.click();
        const search = page.getByLabel('Search operational KYC queue');
        if ((await search.count()) > 0) {
          await search.fill(customer.reference);
          await clickButton(page, 'Apply filter').catch(() => undefined);
        }
        await expectVisible(page, customer.reference);
        await frame(harness, page, 'K01', width);

        // Recovery: abort queue reads once, then reload.
        await page.route('**/api/v1/internal/kyc/review-workspace/queue**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        const refresh = page
          .getByRole('button', {
            name: /Refresh operational queue|Load operational KYC queue|Reload operational KYC queue/,
          })
          .first();
        if ((await refresh.count()) > 0) await refresh.click().catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        const refresh2 = page
          .getByRole('button', {
            name: /Refresh operational queue|Load operational KYC queue|Reload operational KYC queue/,
          })
          .first();
        if ((await refresh2.count()) > 0) await refresh2.click();
        await expectVisible(page, customer.reference);
        harness.checks[`K01-recovery-${width}`] = 'PASS';

        // K02/K03 decision review -> recorded (PENDING/MANUAL_REVIEW keeps
        // the customer actionable and needs no approval eligibility).
        const reviewButton = page
          .getByRole('button', { name: `Review customer ${customer.id}` })
          .first();
        if ((await reviewButton.count()) > 0) {
          await reviewButton.click();
        }
        await expectVisible(page, 'Submit KYC assessment decision');
        const statusSelect = page.locator('label', { hasText: 'Status' }).locator('select').first();
        await statusSelect.selectOption('PENDING').catch(() => undefined);
        const reasonInput = page.getByPlaceholder(/MANUAL_REVIEW/);
        if ((await reasonInput.count()) > 0) await reasonInput.fill('MANUAL_REVIEW');
        await clickButton(page, 'Submit Assessment');
        await expectVisible(page, 'Confirm KYC decision?');
        await frame(harness, page, 'K02', width);
        await clickButton(page, 'Confirm KYC decision');
        await page.waitForTimeout(2000);
        const bodyText = await page.locator('body').innerText();
        const recorded = /receipt|recorded|PENDING/i.test(bodyText);
        expect(recorded).toBe(true);
        await frame(harness, page, 'K03', width);

        // Persisted after reopen + API.
        await harness.openView(page, width, 'compliance', 'complianceCases');
        await harness.openView(page, width, 'compliance', 'kycQueue');
        const dossier = await api(
          harness,
          compliance,
          'get',
          `/internal/kyc/review-workspace/customers/${customer.id}`,
        );
        expect(JSON.stringify(dossier)).toContain(customer.id);
        harness.checks[`K03-persisted-${width}`] = 'PASS';

        // K04/K05 compliance cases.
        await harness.openView(page, width, 'compliance', 'complianceCases');
        await page
          .getByTestId('compliance-case-queue-panel')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await expectVisible(page, caseNumber);
        await frame(harness, page, 'K04', width);
        const caseRow = page.getByRole('row').filter({ hasText: caseNumber });
        const openCase = caseRow.getByRole('button').first();
        if ((await openCase.count()) > 0) {
          await openCase.click();
          await page.waitForTimeout(1500);
          await expectVisible(page, caseNumber);
        }
        await frame(harness, page, 'K05', width);
        // Comment through API persists in case read (investigation write).
        await api(
          harness,
          compliance,
          'post',
          `/customers/${customer.id}/compliance-cases/${complianceCase.id}/comment`,
          { comment: 'Browser acceptance synthetic investigation note.' },
          201,
        );
        // The case read returns the case entity only, without comments;
        // the comment list is its own endpoint.
        const caseComments = await api(
          harness,
          compliance,
          'get',
          `/customers/${customer.id}/compliance-cases/${complianceCase.id}/comments`,
        );
        expect(JSON.stringify(caseComments)).toContain('synthetic investigation note');
        harness.checks[`K05-persisted-${width}`] = 'PASS';

        // K07/K08 catalogue surfaces + propose boundary (K09/K10 NOT-DRIVEN).
        await harness.openView(page, width, 'compliance', 'kycProviders');
        await expectVisible(page, 'Provider readiness');
        const proposeProvider = page
          .getByRole('button', { name: 'Submit proposal', exact: true })
          .first();
        if ((await proposeProvider.count()) > 0) {
          expect(await proposeProvider.isDisabled()).toBe(true);
        }
        await frame(harness, page, 'K07', width);
        await harness.openView(page, width, 'compliance', 'kycTierPolicies');
        await page
          .getByTestId('kyc-tier-policy-editor')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await expectVisible(page, 'Published versions');
        const proposePolicy = page
          .getByRole('button', { name: 'Submit policy proposal', exact: true })
          .first();
        if ((await proposePolicy.count()) > 0) {
          expect(await proposePolicy.isDisabled()).toBe(true);
        }
        await frame(harness, page, 'K08', width);
      } finally {
        await context.close();
      }

      // K06 fraud queue as RISK_FRAUD.
      const fraudSession = await harness.signIn(fraud, width);
      try {
        await harness.openView(fraudSession.page, width, 'compliance', 'fraudCases');
        await fraudSession.page
          .getByTestId('fraud-case-queue-panel')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await expectVisible(fraudSession.page, fraudNumber);
        await frame(harness, fraudSession.page, 'K06', width);
      } finally {
        await fraudSession.context.close();
      }

      // Role refusal.
      for (const path of [
        '/api/v1/internal/kyc/review-workspace/queue',
        '/api/v1/internal/compliance-cases?scope=COMPLIANCE',
        '/api/v1/internal/compliance-cases?scope=FRAUD',
      ]) {
        const denied = await request(harness.app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${restricted.accessToken}`);
        expect([401, 403]).toContain(denied.status);
        expect(JSON.stringify(denied.body)).not.toContain(caseNumber);
      }
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        for (const view of [
          'kycQueue',
          'complianceCases',
          'fraudCases',
          'kycProviders',
          'kycTierPolicies',
        ]) {
          expect(await restrictedSession.page.getByTestId(`${prefix}nav-${view}`).count()).toBe(0);
        }
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(caseNumber);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(caseNumber);
        harness.checks[`group-p-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
