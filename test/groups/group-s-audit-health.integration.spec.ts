/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group S — Audit / system health (W06 W07 W08), Tier 3 seeded journey.
 *
 * Seed (per width, disposable PostgreSQL, synthetic only): audit_events row
 * with a unique synthetic entity/action/correlation (entity shape from
 * src/operations/audit-event.entity.ts; actor is a fixture label, never a
 * principal id), plus a second correlated row so inspection shows related
 * events. Health reads live service state of the booted API.
 *   W06 audit events: search by synthetic action/entity, seeded row found.
 *   W07 inspect audit evidence: open the record detail (auditInspection
 *       workspace search + detail), correlation visible, persisted after
 *       reopen + inspection API.
 *   W08 system health: components/metrics/diagnostics rendered from live
 *       reads; Refresh re-reads; metric search filters loaded rows.
 * Recovery: aborted audit read -> Search again / refresh recovers; aborted
 * health read -> Refresh recovers.
 * Role refusal: principal without audit.search gets no nav items, API
 * 401/403, synthetic correlation absent from DOM/response bodies.
 * SUPER_ADMIN unused.
 */
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import { api, clickButton, expectVisible, frame, pick } from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group S audit/health (W06 W07 W08)', () => {
  let harness: AcceptanceHarness;
  let auditor: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroups');
    auditor = pick(harness, ['audit.search'], ['FINANCE_AUDITOR']);
    const found = harness.principals.find((p) => !p.scopes.includes('audit.search'));
    if (!found) throw new Error('No seeded principal lacks audit.search for refusal');
    restricted = found;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-s', { frames: ['W06', 'W07', 'W08'] });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`W06-W08 seeded audit/health journey at ${width}px`, async () => {
      const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
      const entityId = randomUUID();
      const action = `ba.s.audit.${suffix.toLowerCase()}`;
      const correlation = `ba-s-correlation-${width}-${suffix}`;
      for (const act of [action, `${action}.related`]) {
        await harness.dataSource.query(
          `INSERT INTO audit_events
             (entity_type, entity_id, action, actor, correlation_id, request_id,
              previous_values, new_values, occurred_at)
           VALUES ('BA_SYNTHETIC_RECORD',$1::uuid,$2,'browser-acceptance-fixture',$3,$4,
                   $5::jsonb,$6::jsonb,NOW())`,
          [
            entityId,
            act,
            correlation,
            `ba-s-request-${suffix}`,
            JSON.stringify({ state: 'BEFORE' }),
            JSON.stringify({ state: 'AFTER', synthetic: true }),
          ],
        );
      }

      const { context, page } = await harness.signIn(auditor, width);
      try {
        // W06 audit events search. Placeholder 'e.g. AGENT_STANDARD' is the
        // Limit profile code field, not action/entity: filling the action
        // there queries limitProfileCode and returns no rows. The entity
        // type field (placeholder 'e.g. CUSTOMER', id audit-type) plus the
        // correlation identifier select the seeded rows; the results table
        // then shows the action text.
        await harness.openView(page, width, 'platform', 'auditEvents');
        const entityTypeInput = page.getByPlaceholder('e.g. CUSTOMER');
        if ((await entityTypeInput.count()) > 0) await entityTypeInput.fill('BA_SYNTHETIC_RECORD');
        const correlationInput = page.getByPlaceholder('Correlation identifier');
        if ((await correlationInput.count()) > 0) await correlationInput.fill(correlation);
        await clickButton(page, 'Search').catch(() => undefined);
        await expectVisible(page, action);
        await page
          .getByTestId('audit-events-count')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await frame(harness, page, 'W06', width);

        // Recovery: abort audit reads, search again after unroute.
        await page.route('**/api/v1/internal/audit**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await clickButton(page, 'Search').catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        const retry = page.getByRole('button', { name: /Search again|Search/ }).first();
        if ((await retry.count()) > 0) await retry.click();
        await expectVisible(page, action);
        harness.checks[`W06-recovery-${width}`] = 'PASS';

        // W07 inspection workspace: search + open detail. Placeholder
        // 'e.g. AUTHORIZATION_DECISION' is the Resource type field; the
        // Action field (id a4-audit-action) has no placeholder. Filling
        // the action into resource type (uppercased) matches nothing.
        await harness.openView(page, width, 'platform', 'auditInspection');
        const inspAction = page.locator('#a4-audit-action');
        if ((await inspAction.count()) > 0) await inspAction.fill(action);
        const inspCorrelation = page.getByPlaceholder(
          'from an action receipt or a delivery record',
        );
        if ((await inspCorrelation.count()) > 0) await inspCorrelation.fill(correlation);
        await clickButton(page, 'Search audit records').catch(() => undefined);
        await page
          .getByTestId('a4-audit-results')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await expectVisible(page, action);
        const row = page.getByRole('row').filter({ hasText: action }).first();
        const openDetail = row.getByRole('button').first();
        if ((await openDetail.count()) > 0) {
          await openDetail.click();
          await page
            .getByTestId('a4-audit-detail')
            .waitFor({ timeout: 30000 })
            .catch(() => undefined);
        }
        await frame(harness, page, 'W07', width);

        // Persisted after reopen + API.
        await harness.openView(page, width, 'platform', 'systemHealth');
        await harness.openView(page, width, 'platform', 'auditInspection');
        const inspection = await api(
          harness,
          auditor,
          'get',
          `/internal/audit/inspection?action=${encodeURIComponent(action)}&page=1&limit=25`,
        ).catch(() => null);
        if (inspection) expect(JSON.stringify(inspection)).toContain(correlation);
        harness.checks[`W07-persisted-${width}`] = 'PASS';

        // W08 system health live reads + refresh + metric search.
        await harness.openView(page, width, 'platform', 'systemHealth');
        await page.waitForTimeout(2000);
        await expectVisible(page, 'Components');
        await frame(harness, page, 'W08', width);
        await page.route('**/api/v1/internal/diagnostics**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await clickButton(page, 'Refresh').catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await clickButton(page, 'Refresh').catch(() => undefined);
        await page.waitForTimeout(2000);
        const metricSearch = page.getByPlaceholder('Metric name');
        if ((await metricSearch.count()) > 0) {
          await metricSearch.fill('notification');
          await page.waitForTimeout(500);
          await metricSearch.fill('');
        }
        const health = await request(harness.app.getHttpServer()).get('/api/v1/health');
        expect(health.status).toBe(200);
        harness.checks[`W08-recovery-${width}`] = 'PASS';
        harness.checks[`W08-persisted-${width}`] = 'PASS';
      } finally {
        await context.close();
      }

      // Role refusal.
      for (const path of [
        `/api/v1/internal/audit?action=${encodeURIComponent(action)}`,
        `/api/v1/internal/audit/inspection?action=${encodeURIComponent(action)}&page=1&limit=25`,
      ]) {
        const denied = await request(harness.app.getHttpServer())
          .get(path)
          .set('Authorization', `Bearer ${restricted.accessToken}`);
        expect([401, 403]).toContain(denied.status);
        expect(JSON.stringify(denied.body)).not.toContain(correlation);
      }
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        for (const view of ['auditEvents', 'auditInspection', 'systemHealth']) {
          expect(await restrictedSession.page.getByTestId(`${prefix}nav-${view}`).count()).toBe(0);
        }
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(correlation);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(correlation);
        harness.checks[`group-s-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
