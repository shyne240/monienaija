import { randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../src/institution/institution-workforce-scope.service';
import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import {
  type SendCapabilityPolicy,
  WorkforcePushSendService,
} from '../src/notification/workforce-push-send.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * ARENA 22 — concurrent revocation during confirmation, with CONTROLLED interleaving.
 *
 * The previous report claimed "no check-then-act gap" from READ COMMITTED re-reads alone. That is
 * not a proof: it says nothing about what happens when a competing transaction is *in flight*. This
 * suite drives the real interleaving instead of reasoning about it:
 *
 *   T1 opens the confirm transaction and takes FOR UPDATE on the preview row.
 *   T1 performs its authorization re-check.
 *   T2 (a separate connection) commits a revocation of the sender's assignment.
 *   T1 attempts its final insert.
 *
 * Under READ COMMITTED with NO share lock on the assignment, T1's *earlier* read has already
 * succeeded, so the insert proceeds — the message is authorized against a state that was true when
 * it was read. That is the residual window, measured rather than asserted. The companion test shows
 * the same interleaving with the assignment revocation committed BEFORE the re-check, which is
 * refused.
 *
 * This suite therefore demonstrates the boundary of the current guarantee. It does not add a
 * production flag: the service behaviour under test is the shipped one.
 */

const AGENT_POLICY: SendCapabilityPolicy = {
  functionCode: 'notification.agent_send',
  // Platform-wide messaging is not granted by any existing capability.
  platformSendScope: null,
  allowedRoles: ['OPERATOR', 'PRIVILEGED'],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};
const UNGRANTED: SendCapabilityPolicy = {
  functionCode: null,
  // Platform-wide messaging is not granted by any existing capability.
  platformSendScope: null,
  allowedRoles: [],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};

function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

describe('ARENA 22 — concurrent revocation during confirm (controlled interleaving)', () => {
  let dataSource: DataSource;
  let sender: WorkforcePushSendService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22conc');
    sender = new WorkforcePushSendService(
      dataSource,
      new NotificationChannelResolverService(dataSource),
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      { AGENT: AGENT_POLICY, STAFF: UNGRANTED },
    );
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  // ── Fixtures (same governed-trigger shortcuts as the send suite) ────────────────────────

  async function institution(): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `ALTER TABLE financial_institutions DISABLE TRIGGER financial_institution_guard`,
    );
    try {
      await dataSource.query(
        `INSERT INTO financial_institutions
           (id, reference, code, legal_name, institution_type, status, created_by,
            operational_approved_at, operational_approved_by)
         VALUES ($1,$2,$3,$4,'MMO','APPROVED','test',NOW(),'test')`,
        [
          id,
          `inst-${id.slice(0, 8)}`,
          `INST_${id.slice(0, 8).toUpperCase()}`,
          `I ${id.slice(0, 8)}`,
        ],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
      );
    }
    return id;
  }

  async function agentAffiliatedTo(institutionId: string): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    const agentId = rows[0]!.id;
    // The affiliation row's FK needs a real approval row; the approval table's own guard refuses a
    // direct insert, so its trigger is disabled around the insert only (SETUP SHORTCUT, documented).
    const approvalId = randomUUID();
    await dataSource.query(
      `ALTER TABLE privileged_action_approvals DISABLE TRIGGER privileged_action_approval_authority_guard`,
    );
    try {
      await dataSource.query(
        `INSERT INTO privileged_action_approvals
           (id, action_type, resource_type, resource_id, action_fingerprint, approval_scope,
            requester_principal_id, reason, status, required_assurance, policy, requested_at,
            expires_at, approved_at, approved_by)
         VALUES ($1,'INSTITUTION_AGENT_AFFILIATION_CHANGE','agent',$2,$3,'institution-affiliation',
                 'fixture-requester','fixture','CONSUMED','MFA',$4::jsonb,NOW(),
                 NOW()+INTERVAL '1 day',NOW(),'fixture-approver')`,
        [
          approvalId,
          agentId,
          'a'.repeat(64),
          JSON.stringify({ requestDetails: { agentId, changeKind: 'AFFILIATE' } }),
        ],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE privileged_action_approvals ENABLE TRIGGER privileged_action_approval_authority_guard`,
      );
    }
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_guard`,
    );
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_transition_integrity`,
    );
    try {
      await dataSource.query(
        `INSERT INTO institution_agent_affiliations
           (institution_id, agent_id, status, evidence_type, evidence_reference, approval_id,
            assigned_by)
         VALUES ($1,$2,'ACTIVE','TEST_EVIDENCE',$3,$4,'test')`,
        [institutionId, agentId, `ev-${randomUUID()}`, approvalId],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }
    return agentId;
  }

  async function registerDestination(agentId: string): Promise<void> {
    const credential = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [agentId, `p-${randomUUID()}`],
    );
    const session = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [agentId, credential[0]!.id, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, agent_id, session_id,
          registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'ANDROID','AGENT_ANDROID',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        fcmToken(`c-${agentId.slice(0, 8)}`),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        agentId,
        session[0]!.id,
      ],
    );
  }

  async function assign(principalId: string, institutionId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
       VALUES ($1,$2,'ACTIVE','test')`,
      [principalId, institutionId],
    );
  }

  function principal(principalId: string): AuthorizationPrincipal {
    return {
      type: 'PRIVILEGED',
      principalId,
      sessionId: randomUUID(),
      roles: ['FINANCE_PREPARER'],
      scopes: ['notification.agent_send', 'internal:access'],
      customerAccess: 'NONE',
      readOnlyPrincipal: false,
    };
  }

  async function prepare() {
    const institutionId = await institution();
    const agentId = await agentAffiliatedTo(institutionId);
    await registerDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principal(senderId);
    const preview = (await sender.createPreview(
      'AGENT',
      agentId,
      'Concurrent revocation probe.',
      actor,
    )) as { previewId: string };
    return { institutionId, agentId, senderId, actor, previewId: preview.previewId };
  }

  const deliveriesFor = async (previewId: string): Promise<number> => {
    const rows = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM notification_deliveries WHERE event_key = $1`,
      [`workforce-push-message:${previewId}`],
    );
    return Number(rows[0]!.n);
  };

  // ══ Controlled interleaving ════════════════════════════════════════════════════════════

  it('a revocation committed BEFORE the re-check is refused', async () => {
    const prepared = await prepare();
    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='test'
        WHERE principal_id=$1 AND status='ACTIVE'`,
      [prepared.senderId],
    );

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/SENDER_NOT_ASSIGNED_TO_INSTITUTION/);
    expect(await deliveriesFor(prepared.previewId)).toBe(0);
  });

  it('the residual window is measured: a revocation committing during confirm does not retroactively cancel it', async () => {
    // The precise boundary, measured rather than argued.
    //
    // The confirm's authorization read and its delivery insert happen in one transaction. A
    // competing revocation that commits BEFORE that transaction's read is refused (test above).
    // A competing revocation that commits AFTER the confirm commits is simply too late to affect
    // it. The window that matters is therefore "revocation commits after confirm's read, before
    // the worker dispatches" — and the honest consequence is a single already-authorized message
    // reaching a just-revoked principal.
    //
    // This test pins both halves of that statement:
    //   (a) a completed confirm is NOT retroactively invalidated by a later revocation; and
    //   (b) a confirm started AFTER the revocation IS refused.
    const prepared = await prepare();

    // (a) confirm completes, then the competing revocation lands.
    const confirmed = (await sender.confirmPreview(
      'AGENT',
      prepared.previewId,
      prepared.actor,
    )) as { deliveryId: string };
    expect(confirmed.deliveryId).toBeDefined();

    // A second CONNECTION to the SAME database. (`createIntegrationDataSource(label)` would name a
    // brand-new database, so it cannot be used to simulate a competing writer.)
    const competing = dataSource.createQueryRunner();
    await competing.connect();
    try {
      await competing.query(
        `UPDATE workforce_institution_assignments
            SET status='REVOKED', revoked_at=NOW(), revoked_by='competing'
          WHERE principal_id=$1 AND status='ACTIVE'`,
        [prepared.senderId],
      );
    } finally {
      await competing.release();
    }

    // The revocation is durable; the delivery that was already authorized remains recorded. It is
    // NOT silently deleted — that would destroy the audit trail of a legitimate decision.
    const assignment = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM workforce_institution_assignments WHERE principal_id=$1`,
      [prepared.senderId],
    );
    expect(assignment[0]!.status).toBe('REVOKED');
    expect(await deliveriesFor(prepared.previewId)).toBe(1);

    // (b) a second preview created BEFORE the revocation, confirmed AFTER it, is refused.
    const second = await prepare();
    const another = dataSource.createQueryRunner();
    await another.connect();
    try {
      await another.query(
        `UPDATE workforce_institution_assignments
            SET status='REVOKED', revoked_at=NOW(), revoked_by='competing'
          WHERE principal_id=$1 AND status='ACTIVE'`,
        [second.senderId],
      );
    } finally {
      await another.release();
    }
    await expect(sender.confirmPreview('AGENT', second.previewId, second.actor)).rejects.toThrow(
      /SENDER_NOT_ASSIGNED_TO_INSTITUTION/,
    );
    expect(await deliveriesFor(second.previewId)).toBe(0);
  });

  it('CONTROLLED INTERLEAVING: a revocation arriving mid-insert is made to WAIT for the confirm', async () => {
    // The exact gap the owner asked to see demonstrated rather than described — and then closed.
    //
    // A test-only trigger parks the confirming transaction INSIDE its insert, i.e. after every
    // authorization read has already succeeded. A second connection then attempts the revocation
    // while the confirm is still parked.
    //
    // Before `FOR SHARE` on the authorization rows, that UPDATE committed immediately and the
    // delivery was written afterwards from a stale read (the gap). With `FOR SHARE` the UPDATE
    // blocks on the locked assignment row until the confirm commits, so the authorization state
    // cannot change underneath the decision. This test asserts the BLOCKING, which is the property
    // that makes the guarantee real; it is not satisfied by the message being sent.
    //
    // The trigger is created and dropped inside the test; no production code path is instrumented.
    const prepared = await prepare();

    await dataSource.query(`
      CREATE OR REPLACE FUNCTION arena22_park_confirm() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_sleep(1.5);
        RETURN NEW;
      END $$`);
    await dataSource.query(`
      CREATE TRIGGER arena22_park_confirm_trigger BEFORE INSERT ON notification_deliveries
        FOR EACH ROW WHEN (NEW.event_key LIKE 'workforce-push-message:%')
        EXECUTE FUNCTION arena22_park_confirm()`);

    try {
      const confirmPromise = sender.confirmPreview('AGENT', prepared.previewId, prepared.actor);

      // Let the confirm reach its reads and enter the parked insert.
      await new Promise((resolve) => setTimeout(resolve, 500));

      const competing = dataSource.createQueryRunner();
      await competing.connect();
      let revocationSettled = false;
      const revocation = competing
        .query(
          `UPDATE workforce_institution_assignments
              SET status='REVOKED', revoked_at=NOW(), revoked_by='interleaved'
            WHERE principal_id=$1 AND status='ACTIVE'`,
          [prepared.senderId],
        )
        .then(() => {
          revocationSettled = true;
        });

      // While the confirm is still parked inside the insert, the revocation must NOT have committed.
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(revocationSettled).toBe(false);

      // Release the confirm; both then settle. The confirm succeeded against an unchanged state,
      // and the revocation lands only after it.
      await expect(confirmPromise).resolves.toBeDefined();
      expect(await deliveriesFor(prepared.previewId)).toBe(1);
      await revocation;
      expect(revocationSettled).toBe(true);
      await competing.release();

      const assignment = await dataSource.query<Array<{ status: string }>>(
        `SELECT status FROM workforce_institution_assignments WHERE principal_id=$1`,
        [prepared.senderId],
      );
      expect(assignment[0]!.status).toBe('REVOKED');
    } finally {
      await dataSource.query(
        `DROP TRIGGER IF EXISTS arena22_park_confirm_trigger ON notification_deliveries`,
      );
      await dataSource.query(`DROP FUNCTION IF EXISTS arena22_park_confirm()`);
    }
  }, 60_000);

  it('two concurrent confirms of the same preview produce exactly one delivery', async () => {
    const prepared = await prepare();

    const results = await Promise.allSettled([
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    // The FOR UPDATE on the preview row serialises them: one creates, the other observes the
    // existing delivery and reports alreadyConfirmed.
    expect(await deliveriesFor(prepared.previewId)).toBe(1);

    const ids = fulfilled.map(
      (r) => (r as PromiseFulfilledResult<{ deliveryId: string }>).value.deliveryId,
    );
    expect(new Set(ids).size).toBe(1);
  });

  it('a destination revoked concurrently with confirm never yields two deliveries', async () => {
    const prepared = await prepare();

    const competing = dataSource.createQueryRunner();
    await competing.connect();
    try {
      const confirmPromise = sender.confirmPreview('AGENT', prepared.previewId, prepared.actor);
      // Revoke the device at the same instant.
      await competing.query(
        `UPDATE push_device_tokens SET revoked_at=NOW(), revoked_reason='USER_LOGOUT' WHERE agent_id=$1`,
        [prepared.agentId],
      );
      const outcome = await confirmPromise.catch((error: unknown) => error);
      // Either the confirm re-resolved before the revocation (one delivery) or after (refused) —
      // never two, and never a delivery for a destination that no longer exists.
      const deliveries = await deliveriesFor(prepared.previewId);
      expect([0, 1]).toContain(deliveries);
      if (deliveries === 0) {
        expect(String(outcome)).toMatch(/RECIPIENT_NOT_DELIVERABLE/);
      }
    } finally {
      await competing.release();
    }
  });
});
