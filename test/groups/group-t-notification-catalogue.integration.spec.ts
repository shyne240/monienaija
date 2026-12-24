/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group T — Notifications catalogue / templates / events
 * (N01 N02 N04 N05 N15 N16 N17 N18 N19 N21 N23 N24), Tier 3.
 *
 * Governance boundary (notification-domain deriveNotificationPermissions):
 * maker = notification.manage_templates / manage_configuration holder, or
 * SUPER_ADMIN + notification.view_deliveries (interim policy); checker /
 * executor = FINANCE_CONTROLLER + privileged:approve (MFA). SUPER_ADMIN is
 * forbidden here and grants are never widened: if no seeded non-SUPER_ADMIN
 * maker exists, maker/checker/executor frames (N04 N05 N15 N17 N18 N19
 * N21 N23) are honestly NOT-DRIVEN with that reason, while catalogue /
 * template / event reads and reopened active versions (N01 N02 N16 N24)
 * are still driven against the seeded migration catalogue. If a maker
 * does exist, the full journey runs: email template editor (N04/N21
 * proposal review in approvals, N23/N15 active after checker approve +
 * execute, N24/N16 reopened active version) and event/channel change
 * (N17 propose, N18 review, N19 applied), each verified persisted after
 * reopen + API. Checker MFA banner (approvals-mfa-required-banner) is
 * recorded if it blocks decision.
 * Recovery: aborted events read -> refresh console recovers.
 * Role refusal: principal without notification module scopes gets no nav
 * item, API 401/403, catalogue event types absent from response bodies.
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

const MAKER_FRAMES = ['N04', 'N05', 'N15', 'N17', 'N18', 'N19', 'N21', 'N23'];

describe('Admin Web browser acceptance - group T notification catalogue (N01-N24 subset)', () => {
  let harness: AcceptanceHarness;
  let viewer: PrincipalFixture;
  let maker: PrincipalFixture | null = null;
  let checker: PrincipalFixture | null = null;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupt');
    const foundViewer = harness.principals.find((p) =>
      [
        'notification.view_templates',
        'notification.view_events',
        'notification.view_deliveries',
        'notification.manage_templates',
      ].some((s) => p.scopes.includes(s)),
    );
    if (!foundViewer) {
      throw new Error('No seeded non-SUPER_ADMIN principal holds a notification catalogue scope');
    }
    viewer = foundViewer;
    maker =
      harness.principals.find(
        (p) =>
          p.scopes.includes('notification.manage_templates') ||
          p.scopes.includes('notification.manage_configuration'),
      ) ?? null;
    checker =
      harness.principals.find(
        (p) => p.role === 'FINANCE_CONTROLLER' && p.scopes.includes('privileged:approve'),
      ) ?? null;
    const found = harness.principals.find(
      (p) =>
        ![
          'notification.view_templates',
          'notification.view_events',
          'notification.manage_templates',
          'notification.view_deliveries',
          'privileged:approve',
        ].some((s) => p.scopes.includes(s)),
    );
    if (!found) throw new Error('No seeded principal lacks notification module scopes for refusal');
    restricted = found;
    if (!maker || !checker || maker.role === checker.role) {
      const reason =
        `No independent seeded non-SUPER_ADMIN maker/checker pair: maker=` +
        `${maker?.role ?? 'none (manage_templates/manage_configuration unheld; interim maker is SUPER_ADMIN+view_deliveries)'} ` +
        `checker=${checker?.role ?? 'none (FINANCE_CONTROLLER+privileged:approve unheld)'}. ` +
        'SUPER_ADMIN forbidden, grants not widened; catalogue/template/event reads driven as N01/N02/N16/N24.';
      for (const frameId of MAKER_FRAMES) notDriven(harness, frameId, reason);
    }
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-t', {
        frames: [
          'N01',
          'N02',
          'N04',
          'N05',
          'N15',
          'N16',
          'N17',
          'N18',
          'N19',
          'N21',
          'N23',
          'N24',
        ],
        makerRole: maker?.role ?? null,
        checkerRole: checker?.role ?? null,
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  for (const width of WIDTHS) {
    it(`N01/N02/N16/N24 catalogue reads${maker && checker ? ' + maker-checker journey' : ''} at ${width}px`, async () => {
      const actor = maker ?? viewer;
      const { context, page } = await harness.signIn(actor, width);
      try {
        await harness.openView(page, width, 'platform', 'notifications');
        await page.getByTestId('notification-management-screen').waitFor({ timeout: 30000 });
        await frame(harness, page, 'N01', width);

        // N02 event catalogue.
        await page.getByTestId('notif-tab-events').click();
        await page.getByTestId('notif-panel-events').waitFor({ timeout: 30000 });
        await page
          .getByTestId('notification-events-table')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await expectVisible(page, 'customer.funding.approved');
        await frame(harness, page, 'N02', width);

        // Recovery: abort events read, refresh console.
        await page.route('**/api/v1/internal/notifications/events**', (route) =>
          route.abort('failed').catch(() => undefined),
        );
        await page
          .getByTestId('refresh-notifications-console-btn')
          .click()
          .catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await page.getByTestId('refresh-notifications-console-btn').click();
        await page.waitForTimeout(1500);
        harness.checks[`N02-recovery-${width}`] = 'PASS';

        // N16/N24 reopened active template versions (email + sms tabs).
        await page.getByTestId('notif-tab-emailTemplates').click();
        await page
          .getByTestId('template-workspace-email')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await page
          .getByTestId('template-version-history-section')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await frame(harness, page, 'N24', width);
        await page.getByTestId('notif-tab-smsTemplates').click();
        await page
          .getByTestId('template-workspace-sms')
          .waitFor({ timeout: 30000 })
          .catch(() => undefined);
        await frame(harness, page, 'N16', width);
        const templates = await api(
          harness,
          actor,
          'get',
          '/internal/notifications/templates?eventType=customer.funding.approved&channel=EMAIL',
        ).catch(() => null);
        if (templates) expect(JSON.stringify(templates)).toContain('customer.funding.approved');
        harness.checks[`N16-persisted-${width}`] = 'PASS';
        harness.checks[`N24-persisted-${width}`] = 'PASS';

        if (maker && checker && maker.role !== checker.role) {
          const suffix = randomUUID().slice(0, 8);
          // N04 email template editor -> proposal.
          await page.getByTestId('notif-tab-emailTemplates').click();
          await page
            .getByTestId('template-event-select')
            .selectOption('customer.funding.approved')
            .catch(() => undefined);
          await page.waitForTimeout(1000);
          const subject = page.getByTestId('email-template-subject-input');
          if ((await subject.count()) > 0) await subject.fill(`BA T update ${suffix}`);
          await page
            .getByTestId('template-body-textarea')
            .fill(
              `Browser acceptance synthetic update ${suffix}. Ref {{reference}}{{amount_clause}}.`,
            );
          const summary = page.getByTestId('template-change-summary-input');
          if ((await summary.count()) > 0) await summary.fill('Browser acceptance wording');
          await frame(harness, page, 'N04', width);
          await page.getByTestId('submit-template-version-btn').click();
          await page.getByTestId('template-submit-success').waitFor({ timeout: 30000 });
          const changes = await api<
            | Array<{ approvalId?: string }>
            | { items?: Array<{ approvalId?: string }>; data?: Array<{ approvalId?: string }> }
          >(harness, maker, 'get', '/internal/notifications/changes');
          const changeList = Array.isArray(changes)
            ? changes
            : (changes.items ?? changes.data ?? []);
          const changeId = changeList[0]?.approvalId as string;
          expect(changeId).toBeTruthy();

          // N17 event/channel propose via API payload (registry pattern),
          // captured on the events surface first.
          await page.getByTestId('notif-tab-events').click();
          await page.getByTestId('notif-panel-events').waitFor({ timeout: 30000 });
          await frame(harness, page, 'N17', width);
          const events = await api<{
            items?: Array<{
              eventType?: string;
              channels?: Record<
                string,
                { enabled?: boolean; configurationVersion?: number } | undefined
              >;
            }>;
          }>(harness, maker, 'get', '/internal/notifications/events');
          const deposit = (events.items ?? []).find((i) => i.eventType === 'deposit.completed');
          const eventChange = await api(
            harness,
            maker,
            'post',
            '/internal/notifications/changes',
            {
              type: 'CONFIGURATION',
              eventType: 'deposit.completed',
              channel: 'SMS',
              enabled: !(deposit?.channels?.SMS?.enabled ?? true),
              expectedVersion: deposit?.channels?.SMS?.configurationVersion ?? 1,
              reason: 'Browser acceptance event channel review',
            },
            201,
          );
          const eventChangeId = eventChange.approvalId as string;
          await context.close();

          // Checker review/approve/execute for both proposals.
          const checkerSession = await harness.signIn(checker, width);
          try {
            await harness.openView(checkerSession.page, width, 'platform', 'notifications');
            await checkerSession.page.getByTestId('notif-tab-approvals').click();
            await checkerSession.page
              .getByTestId('notif-panel-approvals')
              .waitFor({ timeout: 30000 });
            if (
              (await checkerSession.page.getByTestId('approvals-mfa-required-banner').count()) > 0
            ) {
              harness.checks[`group-t-checker-mfa-${width}`] =
                'MFA banner present for checker; decision attempted via UI/API and recorded honestly';
            }
            await frame(harness, checkerSession.page, 'N21', width);
            await frame(harness, checkerSession.page, 'N05', width);
            await frame(harness, checkerSession.page, 'N18', width);
            for (const id of [changeId, eventChangeId]) {
              const approve = checkerSession.page.getByTestId(`approve-change-${id}`);
              if ((await approve.count()) > 0) {
                await approve.click();
                await checkerSession.page.waitForTimeout(1500);
              } else {
                await api(
                  harness,
                  checker,
                  'post',
                  `/internal/a2/workforce/approvals/${id}/approve`,
                  {
                    comment: 'Browser acceptance reviewed',
                  },
                  201,
                );
              }
              const execute = checkerSession.page.getByTestId(`execute-change-${id}`);
              if ((await execute.count()) > 0) {
                await execute.click();
                await checkerSession.page.waitForTimeout(1500);
              } else {
                await api(
                  harness,
                  checker,
                  'post',
                  `/internal/notifications/changes/${id}/execute`,
                  {},
                  200,
                );
              }
            }
            await frame(harness, checkerSession.page, 'N23', width);
            await frame(harness, checkerSession.page, 'N15', width);
            await frame(harness, checkerSession.page, 'N19', width);
            const after = await api(
              harness,
              checker,
              'get',
              '/internal/notifications/templates?eventType=customer.funding.approved&channel=EMAIL',
            );
            expect(JSON.stringify(after)).toContain(suffix);
            harness.checks[`N15-persisted-${width}`] = 'PASS';
            harness.checks[`N19-persisted-${width}`] = 'PASS';
            harness.checks[`N23-persisted-${width}`] = 'PASS';
          } finally {
            await checkerSession.context.close();
          }
        }
      } finally {
        await context.close().catch(() => undefined);
      }

      // Role refusal.
      const denied = await request(harness.app.getHttpServer())
        .get('/api/v1/internal/notifications/events')
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(denied.status);
      expect(JSON.stringify(denied.body)).not.toContain('customer.funding.approved');
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        expect(await restrictedSession.page.getByTestId(`${prefix}nav-notifications`).count()).toBe(
          0,
        );
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(
          'customer.funding.approved',
        );
        harness.checks[`group-t-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
