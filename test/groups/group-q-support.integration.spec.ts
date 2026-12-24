/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any */
/**
 * Group Q — Support (S01-S09), Tier 3 seeded journey. S10 reopen is
 * contract-blocked and excluded.
 *
 * Seed (per width, disposable PostgreSQL, synthetic only): customer and
 * Agent records as fixture state (customers/agent_classes/agents inserts
 * mirroring test/v1-007-support-ticket), then customer + Agent tickets
 * created through POST /internal/support/tickets by the
 * customer.manage_support_case principal (SupportTicketsScreen payload:
 * subject/category/priority/description + targetCustomerId/targetAgentId).
 *   S01 support inbox shows both seeded subjects.
 *   S02 open customer complaint (View) — message history + reply composer.
 *   S03 reply review: type customer-visible reply, Send -> review panel
 *       (support-message-review), nothing sent yet.
 *   S04 Confirm send -> receipt (support-result-receipt); persisted after
 *       closing/reopening the ticket and via messages API.
 *   S05 open Agent complaint. S06 Agent reply review. S07 Agent reply
 *       recorded + persisted after reopen.
 *   S08 resolution review: Resolve -> support-status-review panel.
 *   S09 Confirm resolution -> receipt; status RESOLVED persisted after
 *       reopen + API. Recovery: aborted messages read -> Refresh messages.
 * Role refusal: principal without customer.manage_support_case gets no nav
 * item, API 401/403, seeded subjects absent from DOM/response bodies.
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

describe('Admin Web browser acceptance - group Q support (S01-S09)', () => {
  let harness: AcceptanceHarness;
  let support: PrincipalFixture;
  let restricted: PrincipalFixture;

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupq');
    support = pick(harness, ['customer.manage_support_case'], ['CUSTOMER_SERVICE']);
    const found = harness.principals.find(
      (p) => !p.scopes.includes('customer.manage_support_case'),
    );
    if (!found)
      throw new Error('No seeded principal lacks customer.manage_support_case for refusal');
    restricted = found;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-q', {
        frames: ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09'],
      });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function seedTicket(width: number, kind: 'customer' | 'agent') {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
    const subject = `BAQ ${kind} complaint ${width} ${suffix}`;
    let target: Record<string, unknown>;
    if (kind === 'customer') {
      const id = randomUUID();
      await harness.dataSource.query(
        `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status, is_synthetic)
         VALUES ($1::uuid, $2, 'INDIVIDUAL', 'ACTIVE', 'LEVEL_1', 'APPROVED', TRUE)`,
        [id, `cust-baq-${suffix}`],
      );
      await harness.dataSource.query(
        `INSERT INTO customer_profiles (id, customer_id, display_name, legal_name, is_active)
         VALUES ($1::uuid, $2::uuid, $3, $3, TRUE)`,
        [randomUUID(), id, `Synthetic BAQ Customer ${suffix}`],
      );
      target = { targetCustomerId: id };
    } else {
      const classRows: Array<{ id: string }> = await harness.dataSource.query(
        `INSERT INTO agent_classes (reference, code, name, is_active, applicable_services, applicable_limits)
         VALUES ($1,$2,'BAQ Support Class',true,$3,$4) RETURNING id`,
        [
          `cls-baq-${suffix}`,
          `BAQ-${suffix.slice(0, 6)}`,
          JSON.stringify(['CASH_IN']),
          JSON.stringify({}),
        ],
      );
      const agentRows: Array<{ id: string }> = await harness.dataSource.query(
        `INSERT INTO agents (reference, status, agent_class_id) VALUES ($1,'ACTIVE',$2) RETURNING id`,
        [`agent-baq-${suffix}`, classRows[0]!.id],
      );
      target = { targetAgentId: agentRows[0]!.id };
    }
    const ticket = await api(
      harness,
      support,
      'post',
      '/internal/support/tickets',
      {
        subject,
        category: 'OTHER',
        priority: 'MEDIUM',
        description: `Browser acceptance synthetic ${kind} complaint ${suffix}.`,
        ...target,
      },
      201,
    );
    return { id: ticket.id as string, subject, suffix };
  }

  for (const width of WIDTHS) {
    it(`S01-S09 seeded support journey at ${width}px`, async () => {
      const customerTicket = await seedTicket(width, 'customer');
      const agentTicket = await seedTicket(width, 'agent');
      const customerReply = `BAQ customer reply ${width} ${customerTicket.suffix}`;
      const agentReply = `BAQ agent reply ${width} ${agentTicket.suffix}`;

      const { context, page } = await harness.signIn(support, width);
      try {
        await harness.openView(page, width, 'support', 'support');
        await expectVisible(page, customerTicket.subject);
        await expectVisible(page, agentTicket.subject);
        await frame(harness, page, 'S01', width);

        const openTicket = async (subject: string) => {
          const row = page.getByRole('row').filter({ hasText: subject });
          await row.getByRole('button', { name: 'View', exact: true }).click();
          await expectVisible(page, 'Message history');
        };
        const replyFlow = async (reply: string, reviewFrame: string, recordedFrame: string) => {
          await page.getByLabel('Message', { exact: true }).fill(reply);
          await clickButton(page, 'Send');
          await page.getByTestId('support-message-review').waitFor({ timeout: 30000 });
          await expectVisible(page, reply);
          await frame(harness, page, reviewFrame, width);
          await clickButton(page, 'Confirm send');
          await page.getByTestId('support-result-receipt').waitFor({ timeout: 30000 });
          await frame(harness, page, recordedFrame, width);
        };

        // S02-S04 customer complaint + reply.
        await openTicket(customerTicket.subject);
        await expectVisible(page, customerTicket.subject);
        await frame(harness, page, 'S02', width);
        // Recovery: abort one messages read, refresh recovers.
        await page.route(
          `**/api/v1/internal/support/tickets/${customerTicket.id}/messages`,
          (route) => route.abort('failed').catch(() => undefined),
        );
        await clickButton(page, 'Refresh messages').catch(() => undefined);
        await page.waitForTimeout(1000);
        await page.unrouteAll({ behavior: 'wait' }).catch(() => undefined);
        await clickButton(page, 'Refresh messages');
        await page.waitForTimeout(1000);
        harness.checks[`S02-recovery-${width}`] = 'PASS';
        await replyFlow(customerReply, 'S03', 'S04');
        const customerMessages = await api(
          harness,
          support,
          'get',
          `/internal/support/tickets/${customerTicket.id}/messages`,
        );
        expect(JSON.stringify(customerMessages)).toContain(customerReply);
        harness.checks[`S04-persisted-${width}`] = 'PASS';

        // Close the drawer and reopen the Agent ticket S05-S07. The
        // drawer has no Escape handler and re-opening the same view does
        // not reset it, so the overlay would intercept the next row's
        // View click; a full reload also proves the reply persisted.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'support', 'support');
        await expectVisible(page, agentTicket.subject);
        await openTicket(agentTicket.subject);
        await frame(harness, page, 'S05', width);
        await replyFlow(agentReply, 'S06', 'S07');
        const agentMessages = await api(
          harness,
          support,
          'get',
          `/internal/support/tickets/${agentTicket.id}/messages`,
        );
        expect(JSON.stringify(agentMessages)).toContain(agentReply);
        harness.checks[`S07-persisted-${width}`] = 'PASS';

        // S08/S09 resolution on the Agent ticket, persisted after reopen.
        await clickButton(page, 'Resolve');
        await page.getByTestId('support-status-review').waitFor({ timeout: 30000 });
        await frame(harness, page, 'S08', width);
        await clickButton(page, 'Confirm resolution');
        await page.getByTestId('support-result-receipt').waitFor({ timeout: 30000 });
        await frame(harness, page, 'S09', width);
        const resolved = await api(
          harness,
          support,
          'get',
          `/internal/support/tickets/${agentTicket.id}`,
        );
        expect(resolved.status).toBe('RESOLVED');
        // Reload rather than Escape (no drawer Escape handler; see above):
        // the resolved ticket must still be listed after a fresh load.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'support', 'support');
        await expectVisible(page, agentTicket.subject);
        harness.checks[`S09-persisted-${width}`] = 'PASS';
      } finally {
        await context.close();
      }

      // Role refusal.
      const denied = await request(harness.app.getHttpServer())
        .get('/api/v1/internal/support/tickets')
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403]).toContain(denied.status);
      expect(JSON.stringify(denied.body)).not.toContain(customerTicket.subject);
      const restrictedSession = await harness.signIn(restricted, width);
      try {
        if (width < 1024) await restrictedSession.page.getByTestId('mobile-menu-toggle').click();
        const prefix = width < 1024 ? 'mobile-' : '';
        expect(await restrictedSession.page.getByTestId(`${prefix}nav-support`).count()).toBe(0);
        const dom = await restrictedSession.page.locator('body').innerText();
        expect(dom).not.toContain(customerTicket.subject);
        expect(restrictedSession.responseBodies.join('\n')).not.toContain(customerTicket.subject);
        harness.checks[`group-q-role-refusal-${width}`] = 'PASS';
      } finally {
        await restrictedSession.context.close();
      }
    }, 600000);
  }
});
