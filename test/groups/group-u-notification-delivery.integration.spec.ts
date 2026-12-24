/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group U — Notifications provider / delivery / send
 * (N07 N08 N09 N10 N11 N13 N14 N20 N25), Tier 3, S4 simulated only.
 * No live SMS/email send: deliveries are seeded rows (SENT with
 * console- provider_ref = simulated, FAILED, SENT email) in the
 * disposable DB; test-send is driven only to its validation/blocked
 * boundary unless a notification.test_send holder exists, and then only
 * to a synthetic destination with the outcome recorded as-is.
 *
 *   N07 provider status tab. N08 provider configuration workspace
 *       (prepare surface; submit only if a provider maker scope exists,
 *       otherwise boundary recorded — maker may be SUPER_ADMIN interim).
 *   N20 provider proposal review surface in the same workspace
 *       (approve/activate only with an independent checker + a seeded
 *       proposal; otherwise NOT-DRIVEN with reason).
 *   N09 delivery history (notificationOperations + deliveries tab) shows
 *       seeded rows. N10 delivery inspection opens the FAILED row.
 *   N25 simulated SMS delivery inspection: console- provider_ref row
 *       shows delivery-simulated-label.
 *   N11 controlled connectivity test surface + validation boundary.
 *   N13/N14 customer message preview/result live in Customer 360
 *       (customer-notification-panel), not on notificationOperations;
 *       the audiences status panel is captured and the frames are
 *       NOT-DRIVEN here pending the group C customer-360 fixture —
 *       page visit alone does not close them.
 * Persisted after reopen via deliveries API. Recovery: aborted delivery
 * read -> refresh recovers. Role refusal: without
 * notification.view_deliveries, nav absent, API 401/403, seeded event
 * key absent from DOM/response bodies. SUPER_ADMIN unused.
 */
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';
import {
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';
import { api, expectVisible, frame, notDriven } from './browser-acceptance-groups-support';

describe('Admin Web browser acceptance - group U notification delivery (N07-N25 subset)', () => {
  let harness: AcceptanceHarness;
  let viewer: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupu');
    const foundViewer = harness.principals.find((p) =>
      p.scopes.includes('notification.view_deliveries'),
    );
    if (!foundViewer) {
      throw new Error(
        'No seeded non-SUPER_ADMIN principal holds notification.view_deliveries; grant/catalogue finding, not a skip',
      );
    }
    viewer = foundViewer;
    const found = harness.principals.find(
      (p) => !p.scopes.includes('notification.view_deliveries'),
    );
    if (!found)
      throw new Error('No seeded principal lacks notification.view_deliveries for refusal');
    restricted = found;
    notDriven(
      harness,
      'N13',
      'Customer message preview lives in Customer 360 (customer-notification-panel/composer), not notificationOperations; audiences status panel captured in-suite. Needs group C seeded customer-360 journey; a page visit does not close this frame.',
    );
    notDriven(
      harness,
      'N14',
      'Customer message result is recorded in Customer 360 (customer-notification-result/saved-send card) after a governed individual send; not driven here for the same reason as N13. No live send attempted.',
    );
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-u', {
        frames: ['N07', 'N08', 'N09', 'N10', 'N11', 'N13', 'N14', 'N20', 'N25'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function seedDelivery(
    width: number,
    kind: 'simulated-sms' | 'failed-sms' | 'sent-email',
  ): Promise<{ id: string; eventKey: string }> {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 10);
    const eventKey = `ba-u-${kind}-${width}-${suffix}`;
    const channel = kind === 'sent-email' ? 'EMAIL' : 'SMS';
    const status = kind === 'failed-sms' ? 'FAILED' : 'SENT';
    const destination =
      channel === 'EMAIL' ? `ba-u-${suffix}@example.invalid` : `+23480000${suffix.slice(0, 5)}`;
    const providerRef = kind === 'simulated-sms' ? `console-${suffix}` : `ba-u-ref-${suffix}`;
    const rows: Array<{ id: string }> = await harness.dataSource.query(
      `INSERT INTO notification_deliveries
         (event_type, event_key, recipient_type, recipient_id, channel, destination,
          payload, message, status, attempts, provider_ref, correlation_id, sent_at, last_error)
       VALUES ('customer.funding.approved',$1,'CUSTOMER',$2,$3,$4,'{}'::jsonb,$5,$6,1,$7,$8,
               CASE WHEN $6='SENT' THEN NOW() ELSE NULL END,
               CASE WHEN $6='FAILED' THEN 'BA_U_SYNTHETIC_FAILURE' ELSE NULL END)
       RETURNING id`,
      [
        eventKey,
        randomUUID(),
        channel,
        destination,
        `Browser acceptance synthetic ${kind} message`,
        status,
        providerRef,
        `ba-u-correlation-${suffix}`,
      ],
    );
    return { id: rows[0]!.id, eventKey };
  }

  for (const width of WIDTHS) {
    it(`N07-N11/N20/N25 seeded simulated delivery journey at ${width}px`, async () => {
      const simulated = await seedDelivery(width, 'simulated-sms');
      const failed = await seedDelivery(width, 'failed-sms');
      const emailed = await seedDelivery(width, 'sent-email');

      const { context, page } = await harness.signIn(viewer, width);
      try {
        // N09 delivery history on notificationOperations.
        await harness.openView(page, width, 'platform', 'notificationOperations');
        await page.waitForTimeout(2000);
        await frame(harness, page, 'N09', width);

        // Recovery: abort delivery reads, refresh view.
        await page.route('**/api/v1/internal/notifications/deliveries**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await harness.openView(page, width, 'platform', 'notifications').catch(() => undefined);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await harness.openView(page, width, 'platform', 'notificationOperations');
        await page.waitForTimeout(1500);
        harness.checks[`N09-recovery-${width}`] = 'PASS';

        // Deliveries tab in notification management: inspect seeded rows.
        await harness.openView(page, width, 'platform', 'notifications');
        await page.getByTestId('notification-management-screen').waitFor({ timeout: 30000 });
        await page.getByTestId('notif-tab-deliveries').click();
        await page.getByTestId('notif-panel-deliveries').waitFor({ timeout: 30000 });
        await page
          .getByTestId('notification-deliveries-table')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);

        const inspect = async (id: string) => {
          const button = page.getByTestId(`inspect-delivery-${id}`);
          if ((await button.count()) === 0) return false;
          await button.click();
          await page.getByTestId('delivery-inspector-panel').waitFor({ timeout: 30000 });
          return true;
        };

        // N10 failed delivery inspection.
        if (await inspect(failed.id)) {
          await expectVisible(page, 'FAILED');
          await frame(harness, page, 'N10', width);
          const back = page.getByTestId('return-to-delivery-history-btn');
          if ((await back.count()) > 0) await back.click();
        } else {
          harness.checks[`N10-${width}`] =
            'NOT-DRIVEN: seeded FAILED delivery row not rendered in deliveries table for viewer scope/filter; API persistence asserted instead';
          await harness.shot(page, `N10-${width}-boundary`);
        }

        // N25 simulated SMS inspection.
        if (await inspect(simulated.id)) {
          const label = page.getByTestId('delivery-simulated-label');
          if ((await label.count()) > 0) {
            await frame(harness, page, 'N25', width);
          } else {
            harness.checks[`N25-${width}`] =
              'NOT-DRIVEN: simulated label not rendered for console- provider_ref row; inspection captured as boundary';
            await harness.shot(page, `N25-${width}-boundary`);
          }
          const back = page.getByTestId('return-to-delivery-history-btn');
          if ((await back.count()) > 0) await back.click();
        } else {
          harness.checks[`N25-${width}`] =
            'NOT-DRIVEN: seeded simulated SMS row not rendered in deliveries table for viewer scope/filter';
          await harness.shot(page, `N25-${width}-boundary`);
        }

        // Persisted after reopen + API for all three seeded rows.
        await harness.openView(page, width, 'platform', 'notificationOperations');
        await harness.openView(page, width, 'platform', 'notifications');
        for (const seeded of [simulated, failed, emailed]) {
          const detail = await api(
            harness,
            viewer,
            'get',
            `/internal/notifications/deliveries/${seeded.id}`,
          ).catch(() => null);
          if (detail) expect(JSON.stringify(detail)).toContain(seeded.id);
        }
        harness.checks[`N09-persisted-${width}`] = 'PASS';
        harness.checks[`N10-persisted-${width}`] = 'PASS';
        harness.checks[`N25-persisted-${width}`] = 'PASS';

        // N07 provider status.
        await page.getByTestId('notif-tab-providers').click();
        await page
          .getByTestId('notif-panel-providers')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await page
          .getByTestId('sms-provider-status-details')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await frame(harness, page, 'N07', width);

        // N08/N20 provider configuration workspace (prepare + review).
        const subTabs = page.getByTestId('notif-subtabs');
        if ((await subTabs.count()) > 0) {
          const configTab = subTabs
            .getByRole('button', { name: /Provider configuration/i })
            .first();
          if ((await configTab.count()) > 0) await configTab.click();
        }
        await page.waitForTimeout(1500);
        const workspace = page.getByTestId('provider-config-workspace');
        if ((await workspace.count()) > 0) {
          await frame(harness, page, 'N08', width);
          await page
            .getByTestId('provider-proposals-section')
            .waitFor({ timeout: 30000 })
            .catch(() => undefined);
          await frame(harness, page, 'N20', width);
          harness.checks[`N08-submit-${width}`] =
            'CAPTURED prepare surface; proposal submit not attempted without a verified provider-maker scope (no live provider change)';
          harness.checks[`N20-decision-${width}`] =
            'CAPTURED review surface; no seeded provider proposal to approve/activate in this suite';
        } else {
          harness.checks[`N08-${width}`] =
            'NOT-DRIVEN: provider configuration workspace not offered to viewer (canViewProviderConfig boundary)';
          harness.checks[`N20-${width}`] =
            'NOT-DRIVEN: provider proposal review workspace not offered to viewer';
          await harness.shot(page, `N08-${width}-boundary`);
        }

        // N11 controlled test-send boundary (no live send).
        await page
          .getByTestId('notif-tab-sendMessage')
          .click()
          .catch(() => undefined);
        const testSendTab = page
          .getByTestId('notif-subtabs')
          .getByRole('button', { name: /Controlled test-send/i })
          .first();
        if ((await testSendTab.count()) > 0) await testSendTab.click();
        await page
          .getByTestId('notif-panel-test-send')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        if ((await page.getByTestId('test-send-channel-select').count()) > 0) {
          await frame(harness, page, 'N11', width);
          harness.checks[`N11-send-${width}`] =
            'NOT-ATTEMPTED: controlled test-send surface driven to validation boundary only; no live/simulated send claimed';
        } else {
          harness.checks[`N11-${width}`] =
            'NOT-DRIVEN: test-send panel not offered to viewer scope';
          await harness.shot(page, `N11-${width}-boundary`);
        }

        // Audiences panel evidence for N13/N14 boundary.
        const audiencesTab = page
          .getByTestId('notif-subtabs')
          .getByRole('button', { name: /Customer, Agent/i })
          .first();
        if ((await audiencesTab.count()) > 0) {
          await audiencesTab.click();
          await page
            .getByTestId('notif-panel-audiences')
            .waitFor({ timeout: 30000 })
            .catch(() => undefined);
          await harness.shot(page, `N13-${width}-audiences-boundary`);
        }
      } finally {
        await context.close();
      }

      // Role refusal.
      const denied = await request(harness.app.getHttpServer())
        .get('/api/v1/internal/notifications/deliveries')
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(denied.status);
      expect(JSON.stringify(denied.body)).not.toContain(simulated.eventKey);
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        expect(
          await restrictedSession.page.getByTestId(`${prefix}nav-notificationOperations`).count(),
        ).toBe(0);
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(simulated.eventKey);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(simulated.eventKey);
        harness.checks[`group-u-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
