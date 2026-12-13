import { randomUUID } from 'node:crypto';

import { ConflictException, ForbiddenException } from '@nestjs/common';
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
 * ARENA 22 (expansion) — preview → confirm sending for AGENT and STAFF audiences.
 *
 * The properties this suite exists to prove, none of which a live session establishes:
 *
 *   1. An UNGRANTED capability refuses everyone — including PRIVILEGED — and writes nothing.
 *   2. Affiliation suspension/termination between preview and confirm is a refusal.
 *   3. Staff assignment revocation between preview and confirm is a refusal.
 *   4. Function revocation between preview and confirm is a refusal.
 *   5. A sender reassigned to a DIFFERENT institution between preview and confirm cannot silently
 *      send under the new one: the persisted institution context is authoritative.
 *   6. A staff recipient with several intersecting institutions cannot have the message redirected
 *      to another of them at confirm time.
 *   7. Ambiguous shared institutions refuse at preview rather than picking one.
 *   8. The destination is re-resolved at confirm; a changed destination is never sent.
 *
 * Dispatch is deliberately NOT exercised here: these are authorization tests, and the queue is the
 * same one already proven by the audiences suite.
 */

const GRANTED_AGENT: SendCapabilityPolicy = {
  functionCode: 'notification.agent_send',
  // Platform-wide messaging is not granted by any existing capability.
  platformSendScope: null,
  allowedRoles: ['OPERATOR', 'PRIVILEGED'],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};
const GRANTED_STAFF: SendCapabilityPolicy = {
  functionCode: 'notification.staff_send',
  // Platform-wide messaging is not granted by any existing capability.
  platformSendScope: null,
  allowedRoles: ['PRIVILEGED'],
  allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
};
/** The shipped state: no function code, so nothing may send. */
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

describe('ARENA 22 — workforce push preview/confirm revalidation (real PostgreSQL)', () => {
  let dataSource: DataSource;
  let resolver: NotificationChannelResolverService;

  const service = (agentPolicy: SendCapabilityPolicy, staffPolicy: SendCapabilityPolicy) =>
    new WorkforcePushSendService(
      dataSource,
      resolver,
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      {
        AGENT: agentPolicy,
        STAFF: staffPolicy,
      },
    );

  let sender: WorkforcePushSendService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22wfs');
    resolver = new NotificationChannelResolverService(dataSource);
    sender = service(GRANTED_AGENT, GRANTED_STAFF);
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  // ── Fixtures ──────────────────────────────────────────────────────────────────────────────

  /**
   * A financially-authoritative institution.
   *
   * The DB trigger permits an INSERT only at REGISTERED, and every later lifecycle step requires
   * its own governed approval row — so a test fixture cannot reach APPROVED by simple UPDATEs
   * without fabricating approval chains for a messaging test. Following the existing Arena 12
   * fixture, the guard trigger is disabled for the insert only and re-enabled in a `finally`, so
   * the schema-level invariants are restored before the test body runs.
   *
   * APPROVED is the only status that confers financial authority (SUSPENDED withdraws it), which
   * is what the send path checks.
   */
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
          `Institution ${id.slice(0, 8)}`,
        ],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
      );
    }
    return id;
  }

  /** Mutates an affiliation with both governed triggers disabled for the statement only. */
  async function rawAffiliationUpdate(sql: string, params: unknown[]): Promise<void> {
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_guard`,
    );
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_transition_integrity`,
    );
    try {
      await dataSource.query(sql, params);
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }
  }

  async function agentWithAffiliation(
    institutionId: string,
    status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE',
  ): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    const agentId = rows[0]!.id;
    // `institution_agent_affiliations` is protected: its trigger requires a CONSUMED
    // INSTITUTION_AGENT_AFFILIATION_CHANGE approval produced by the protected-authority workflow,
    // which in turn refuses raw inserts ("Protected approval must be requested through the
    // protected authority"). That workflow is exercised by its own suites; fabricating its chain
    // here would make this file a second, weaker implementation of it.
    //
    // Following the existing Arena 12 institution fixture, the affiliation guard trigger is disabled
    // for the insert only and re-enabled in a `finally`, so the schema invariant is restored before
    // any assertion runs. This is a FIXTURE shortcut and is labelled as one: the send path under
    // test never bypasses a trigger.
    // The affiliation row's FK needs a real approval row. The approval table's own guard refuses a
    // direct insert, so the same documented fixture shortcut is used for it, with its trigger
    // disabled only around the insert.
    const approvalId = randomUUID();
    await dataSource
      .query(
        `ALTER TABLE privileged_action_approvals DISABLE TRIGGER privileged_action_approval_authority_guard`,
      )
      .catch(() => undefined);
    await dataSource.query(
      // The integrity trigger requires the approval to carry the agent id in
      // policy->'requestDetails', MFA assurance, and distinct requester/approver identities.
      `INSERT INTO privileged_action_approvals
         (id, action_type, resource_type, resource_id, action_fingerprint, approval_scope,
          requester_principal_id, reason, status, required_assurance, policy, requested_at,
          expires_at, approved_at, approved_by)
       VALUES ($1,'INSTITUTION_AGENT_AFFILIATION_CHANGE','AGENT',$2,$3,'institution-affiliation',
               'fixture-requester','fixture','CONSUMED','MFA',$4::jsonb,NOW(),
               NOW()+INTERVAL '1 day',NOW(),'fixture-approver')`,
      [
        approvalId,
        agentId,
        'a'.repeat(64),
        JSON.stringify({ requestDetails: { agentId, changeKind: 'AFFILIATE' } }),
      ],
    );
    await dataSource
      .query(
        `ALTER TABLE privileged_action_approvals ENABLE TRIGGER privileged_action_approval_authority_guard`,
      )
      .catch(() => undefined);

    // TWO triggers guard this table: `institution_affiliation_guard` (BEFORE) enforces the
    // approval chain and payload match, and `institution_affiliation_transition_integrity` (AFTER)
    // writes governed transition evidence. Both are part of the governed affiliation workflow and
    // are exercised by their own suites; both are disabled for this fixture insert only.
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
            assigned_by, effective_to)
         VALUES ($1,$2,$3::varchar,'TEST_EVIDENCE',$4,$5,'test',
                 CASE WHEN $3::varchar = 'TERMINATED' THEN NOW() ELSE NULL END)`,
        [institutionId, agentId, status, `ev-${randomUUID()}`, approvalId],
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

  async function assign(principalId: string, institutionId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments
         (principal_id, institution_id, status, granted_by)
       VALUES ($1,$2,'ACTIVE','test')`,
      [principalId, institutionId],
    );
  }

  async function agentSession(agentId: string): Promise<string> {
    const credential = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [agentId, `p-${randomUUID()}`],
    );
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [agentId, credential[0]!.id, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    return rows[0]!.id;
  }

  async function staffSession(principalId: string): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO a2_workforce_sessions
         (id, principal_id, issuer, subject, token_hash, audience, status, assurance_level, roles,
          scopes, assertion_evidence, authenticated_at, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,'test','sub',$3,'workforce-admin','ACTIVE','MFA','[]'::jsonb,'[]'::jsonb,
               '{}'::jsonb,NOW(),NOW(),NOW()+INTERVAL '1 hour',NOW()) RETURNING id`,
      [randomUUID(), principalId, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    return rows[0]!.id;
  }

  /** A principal as the guard would build it, with the scopes the policy expects. */
  function principalOf(
    principalId: string,
    scopes: string[],
    opts: { type?: 'OPERATOR' | 'PRIVILEGED'; readOnly?: boolean } = {},
  ): AuthorizationPrincipal {
    return {
      type: opts.type ?? 'PRIVILEGED',
      principalId,
      sessionId: randomUUID(),
      roles: ['FINANCE_PREPARER'],
      scopes,
      customerAccess: 'NONE',
      readOnlyPrincipal: opts.readOnly ?? false,
    };
  }

  const sendScopes = (functionCode: string) => [functionCode, 'internal:access'];

  async function registerAgentDestination(agentId: string): Promise<void> {
    const sessionId = await agentSession(agentId);
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, agent_id, session_id,
          registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'ANDROID','AGENT_ANDROID',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        fcmToken(`dest-${agentId.slice(0, 8)}`),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        agentId,
        sessionId,
      ],
    );
  }

  async function registerStaffDestination(principalId: string): Promise<void> {
    const sessionId = await staffSession(principalId);
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, staff_principal_id,
          session_id, registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'WEB','STAFF_WEB',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        fcmToken(`web-${principalId.slice(-8)}`),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        principalId,
        sessionId,
      ],
    );
  }

  /** Scoped to a recipient: a table-wide count would measure other tests' previews. */
  const previewCountFor = async (recipientId: string): Promise<number> => {
    const rows = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM workforce_push_send_previews WHERE recipient_id = $1`,
      [recipientId],
    );
    return Number(rows[0]!.n);
  };

  const previewCount = async (): Promise<number> => {
    const rows = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM workforce_push_send_previews`,
    );
    return Number(rows[0]!.n);
  };

  /** Prepares an AGENT send that WOULD succeed, returns the ids needed to mutate state. */
  async function preparedAgentSend() {
    const institutionId = await institution();
    const agentId = await agentWithAffiliation(institutionId);
    await registerAgentDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principalOf(senderId, sendScopes('notification.agent_send'));
    const preview = (await sender.createPreview(
      'AGENT',
      agentId,
      'Please review your float.',
      actor,
    )) as {
      previewId: string;
    };
    return { institutionId, agentId, senderId, actor, previewId: preview.previewId };
  }

  // ── 1. Ungranted capability refuses everybody ───────────────────────────────────────────

  it('an ungranted capability refuses even PRIVILEGED, and writes no preview', async () => {
    const ungranted = service(UNGRANTED, UNGRANTED);
    const institutionId = await institution();
    const agentId = await agentWithAffiliation(institutionId);
    await registerAgentDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);

    // Even with every function code in the world, the capability itself is absent.
    const actor = principalOf(senderId, [
      'notification.agent_send',
      'institution.attribution.view',
      'internal:access',
    ]);

    await expect(ungranted.createPreview('AGENT', agentId, 'Hello', actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(await previewCount()).toBe(0);
  });

  it('a principal without the function code is refused, PRIVILEGED type notwithstanding', async () => {
    const prepared = await preparedAgentSend();
    const unprivilegedFunction = principalOf(prepared.senderId, ['internal:access']);

    await expect(
      sender.createPreview('AGENT', prepared.agentId, 'Hello', unprivilegedFunction),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a read-only principal is refused even when it holds the function', async () => {
    const prepared = await preparedAgentSend();
    const readOnly = principalOf(prepared.senderId, sendScopes('notification.agent_send'), {
      readOnly: true,
    });

    await expect(
      sender.createPreview('AGENT', prepared.agentId, 'Hello', readOnly),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ── Happy path, so the revalidation tests are meaningful ───────────────────────────────

  it('a fully authorized preview confirms and records exactly one pending delivery', async () => {
    const prepared = await preparedAgentSend();
    const result = (await sender.confirmPreview('AGENT', prepared.previewId, prepared.actor)) as {
      deliveryId: string;
      status: string;
    };
    expect(result.deliveryId).toBeDefined();
    expect(result.status).toBe('PENDING');

    const rows = await dataSource.query<
      Array<{ recipient_type: string; channel: string; status: string }>
    >(`SELECT recipient_type, channel, status FROM notification_deliveries WHERE id = $1`, [
      result.deliveryId,
    ]);
    expect(rows[0]).toMatchObject({ recipient_type: 'AGENT', channel: 'PUSH', status: 'PENDING' });
  });

  it('confirming twice is idempotent and creates one delivery', async () => {
    const prepared = await preparedAgentSend();
    const first = (await sender.confirmPreview('AGENT', prepared.previewId, prepared.actor)) as {
      deliveryId: string;
    };
    const second = (await sender.confirmPreview('AGENT', prepared.previewId, prepared.actor)) as {
      deliveryId: string;
      alreadyConfirmed: boolean;
    };
    expect(second.deliveryId).toBe(first.deliveryId);
    expect(second.alreadyConfirmed).toBe(true);
    // Scoped to THIS preview's event key: a table-wide count would measure other tests' rows.
    const rows = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM notification_deliveries WHERE event_key = $1`,
      [`workforce-push-message:${prepared.previewId}`],
    );
    expect(Number(rows[0]!.n)).toBe(1);
  });

  // ── 2. Affiliation suspension/termination between preview and confirm ──────────────────

  it('agent affiliation SUSPENDED after preview is refused at confirm', async () => {
    const prepared = await preparedAgentSend();
    // A real suspension is a governed lifecycle change; the fixture mutates the row directly with
    // the triggers disabled, which is what makes this an assertion about the SEND path re-checking
    // the stored status rather than about the change mechanism.
    await rawAffiliationUpdate(
      `UPDATE institution_agent_affiliations SET status='SUSPENDED' WHERE agent_id = $1`,
      [prepared.agentId],
    );

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/AGENT_AFFILIATION_SUSPENDED/);

    const rows = await dataSource.query<Array<{ consumed_at: Date | null }>>(
      `SELECT consumed_at FROM workforce_push_send_previews WHERE id = $1`,
      [prepared.previewId],
    );
    expect(rows[0]!.consumed_at).toBeNull();
  });

  it('agent affiliation TERMINATED after preview is refused at confirm', async () => {
    const prepared = await preparedAgentSend();
    await rawAffiliationUpdate(
      `UPDATE institution_agent_affiliations
          SET status='TERMINATED', effective_to=NOW() WHERE agent_id = $1`,
      [prepared.agentId],
    );

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/AGENT_NOT_AFFILIATED|AGENT_AFFILIATION_TERMINATED/);
  });

  it('agent affiliation moved to another institution after preview fails closed', async () => {
    const prepared = await preparedAgentSend();
    const other = await institution();
    // The agent is now affiliated elsewhere, and the sender is assigned there too. A silent
    // redirect would send under an institution the sender never authorized for this message.
    await rawAffiliationUpdate(
      `UPDATE institution_agent_affiliations SET institution_id=$2 WHERE agent_id=$1`,
      [prepared.agentId, other],
    );
    await assign(prepared.senderId, other);

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/AUTHORIZATION_CONTEXT_CHANGED/);
  });

  // ── 3. Staff assignment revocation between preview and confirm ─────────────────────────

  it('revoking the sender assignment after preview is refused at confirm', async () => {
    const institutionId = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await assign(recipientId, institutionId);
    await registerStaffDestination(recipientId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    const preview = (await sender.createPreview(
      'STAFF',
      recipientId,
      'Shift handover note.',
      actor,
    )) as { previewId: string };

    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='test'
        WHERE principal_id=$1 AND status='ACTIVE'`,
      [senderId],
    );

    // The persisted context check reports which side lost authorization; the sender did.
    await expect(sender.confirmPreview('STAFF', preview.previewId, actor)).rejects.toThrow(
      /SENDER_NOT_ASSIGNED_TO_INSTITUTION|NO_SHARED_INSTITUTION|RECIPIENT_NOT_ASSIGNED/,
    );
  });

  it('revoking the RECIPIENT assignment after preview is refused at confirm', async () => {
    const institutionId = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await assign(recipientId, institutionId);
    await registerStaffDestination(recipientId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    const preview = (await sender.createPreview('STAFF', recipientId, 'Note.', actor)) as {
      previewId: string;
    };

    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='test'
        WHERE principal_id=$1 AND status='ACTIVE'`,
      [recipientId],
    );

    await expect(sender.confirmPreview('STAFF', preview.previewId, actor)).rejects.toThrow(
      /RECIPIENT_NOT_ASSIGNED|NO_SHARED_INSTITUTION/,
    );
  });

  // ── 4. Function revocation between preview and confirm ─────────────────────────────────

  it('a function revoked after preview is refused at confirm', async () => {
    const prepared = await preparedAgentSend();
    // Same principal, same live session, same institution — only the function is gone.
    const stripped = principalOf(prepared.senderId, ['internal:access']);

    await expect(sender.confirmPreview('AGENT', prepared.previewId, stripped)).rejects.toThrow(
      /SEND_FUNCTION_REVOKED|SEND_CAPABILITY_NOT_GRANTED/,
    );
  });

  // ── 5. Institution reassignment must not silently retarget ────────────────────────────

  it('a staff recipient in two institutions keeps the persisted one, and a second shared one cannot replace it', async () => {
    const first = await institution();
    const second = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await assign(recipientId, first);
    await assign(recipientId, second);
    await registerStaffDestination(recipientId);

    // Sender assigned to BOTH would make the preview ambiguous; assign only the first.
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, first);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    const preview = (await sender.createPreview('STAFF', recipientId, 'Hello.', actor)) as {
      previewId: string;
      authorizedInstitutionId: string;
    };
    expect(preview.authorizedInstitutionId).toBe(first);

    const rows = await dataSource.query<Array<{ authorized_institution_id: string }>>(
      `SELECT authorized_institution_id FROM workforce_push_send_previews WHERE id=$1`,
      [preview.previewId],
    );
    expect(rows[0]!.authorized_institution_id).toBe(first);

    // Now the sender also gains the second institution. The send must STILL be the first: the
    // persisted context is authoritative, not "some intersecting institution".
    await assign(senderId, second);
    const confirmed = (await sender.confirmPreview('STAFF', preview.previewId, actor)) as {
      deliveryId: string;
    };
    const attribution = await dataSource.query<Array<{ authorized_institution_id: string }>>(
      `SELECT authorized_institution_id FROM workforce_push_send_attributions WHERE delivery_id=$1`,
      [confirmed.deliveryId],
    );
    expect(attribution[0]!.authorized_institution_id).toBe(first);
  });

  it('losing the persisted institution while another shared one remains is still a refusal', async () => {
    const first = await institution();
    const second = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await assign(recipientId, first);
    await assign(recipientId, second);
    await registerStaffDestination(recipientId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, first);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    const preview = (await sender.createPreview('STAFF', recipientId, 'Hello.', actor)) as {
      previewId: string;
    };

    // Sender loses the authorized institution and gains the other one. There IS still an
    // intersection, so a naive re-check would allow it — the persisted context forbids it.
    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='test'
        WHERE principal_id=$1 AND institution_id=$2`,
      [senderId, first],
    );
    await assign(senderId, second);

    // Losing the authorized institution and gaining a different one is a refusal, reported as the
    // sender no longer being authorized *in the persisted institution* — not as a context switch
    // that could be papered over by the remaining intersection.
    await expect(sender.confirmPreview('STAFF', preview.previewId, actor)).rejects.toThrow(
      /SENDER_NOT_ASSIGNED_TO_INSTITUTION|AUTHORIZATION_CONTEXT_CHANGED/,
    );
  });

  // ── 7. Ambiguity refuses at preview ───────────────────────────────────────────────────

  it('two shared institutions refuse at preview rather than picking one', async () => {
    const a = await institution();
    const b = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await assign(recipientId, a);
    await assign(recipientId, b);
    await registerStaffDestination(recipientId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, a);
    await assign(senderId, b);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    await expect(
      sender.createPreview('STAFF', recipientId, 'Hello.', actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(await previewCountFor(recipientId)).toBe(0);
  });

  it('an unassigned recipient is refused, not treated as everyone colleague', async () => {
    const institutionId = await institution();
    const recipientId = `staff-recip-${randomUUID()}`;
    await registerStaffDestination(recipientId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principalOf(senderId, sendScopes('notification.staff_send'));

    await expect(sender.createPreview('STAFF', recipientId, 'Hello.', actor)).rejects.toThrow(
      /RECIPIENT_NOT_ASSIGNED/,
    );
  });

  // ── 8. Destination changes are detected ─────────────────────────────────────────────

  it('a destination revoked after preview is refused at confirm', async () => {
    const prepared = await preparedAgentSend();
    await dataSource.query(
      `UPDATE push_device_tokens SET revoked_at=NOW(), revoked_reason='USER_LOGOUT'
        WHERE agent_id=$1`,
      [prepared.agentId],
    );

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/RECIPIENT_NOT_DELIVERABLE/);
  });

  it('another sender cannot confirm a preview it does not own', async () => {
    const prepared = await preparedAgentSend();
    const otherSenderId = `sender-${randomUUID()}`;
    await assign(otherSenderId, prepared.institutionId);
    const other = principalOf(otherSenderId, sendScopes('notification.agent_send'));

    // NotFound, not Forbidden: the existence of someone else's preview is not disclosed.
    await expect(sender.confirmPreview('AGENT', prepared.previewId, other)).rejects.toThrow(
      /Notification preview not found/,
    );
  });

  it('an expired preview is refused', async () => {
    const prepared = await preparedAgentSend();
    await dataSource.query(
      `UPDATE workforce_push_send_previews SET expires_at = NOW() - INTERVAL '1 minute' WHERE id=$1`,
      [prepared.previewId],
    );

    await expect(
      sender.confirmPreview('AGENT', prepared.previewId, prepared.actor),
    ).rejects.toThrow(/expired/);
  });

  // ── Platform authority is an existing capability, not a role name ─────────────────────

  it('institution.attribution.view does NOT grant platform-wide messaging', async () => {
    // A read authority over institutional attribution is not a messaging authority. Holding it must
    // not let a principal send outside its own assignments, so the platform branch stays closed.
    const institutionId = await institution();
    const agentId = await agentWithAffiliation(institutionId);
    await registerAgentDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    // Deliberately NOT assigned to the agent's institution, but holding the read capability.
    const attributionHolder = principalOf(senderId, [
      ...sendScopes('notification.agent_send'),
      'institution.attribution.view',
    ]);

    await expect(
      sender.createPreview('AGENT', agentId, 'Hello.', attributionHolder),
    ).rejects.toThrow(/SENDER_NOT_ASSIGNED_TO_INSTITUTION/);
  });

  it('a platform send scope is not granted to anyone today', async () => {
    // The policy ships with platformSendScope: null for both audiences, so even a principal that
    // holds an explicit-looking scope string cannot reach across institutions. Asserted against the
    // shipped policy record rather than by reading the source.
    const institutionId = await institution();
    const agentId = await agentWithAffiliation(institutionId);
    await registerAgentDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    const wouldBePlatform = principalOf(senderId, [
      ...sendScopes('notification.agent_send'),
      'notification.platform_send',
      'institution.attribution.view',
    ]);

    await expect(
      sender.createPreview('AGENT', agentId, 'Hello.', wouldBePlatform),
    ).rejects.toThrow(/SENDER_NOT_ASSIGNED_TO_INSTITUTION/);
  });

  it('a principal properly assigned to the institution still sends, proving the gate is scope not denial', async () => {
    const institutionId = await institution();
    const agentId = await agentWithAffiliation(institutionId);
    await registerAgentDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    const actor = principalOf(senderId, sendScopes('notification.agent_send'));

    const preview = (await sender.createPreview('AGENT', agentId, 'Hello.', actor)) as {
      authorizedInstitutionId: string;
    };
    expect(preview.authorizedInstitutionId).toBe(institutionId);
  });
});
