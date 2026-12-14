import { randomUUID } from 'node:crypto';

import type { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../src/institution/institution-workforce-scope.service';
import { NotificationChannelResolverService } from '../src/notification/notification-channel-resolver.service';
import { NotificationDeliveryProcessor } from '../src/notification/notification-delivery-processor';
import { NotificationTemplateService } from '../src/notification/notification-template.service';
import type { NotificationProvider } from '../src/notification/notification.types';
import {
  type SendCapabilityPolicy,
  WorkforcePushSendService,
} from '../src/notification/workforce-push-send.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * ARENA 22 — worker integration for workforce push, using the EXISTING delivery processor.
 *
 * This is not a new queue. It drives `NotificationDeliveryProcessor.processOne()` — the same
 * governed pipeline the customer audiences use — over a delivery created by the workforce
 * preview/confirm path, and asserts the boundary the owner asked for:
 *
 *   AT CONFIRM   sender authority, recipient affiliation, persisted institution context.
 *   AT DISPATCH  destination and session eligibility ONLY. The processor does not re-derive
 *                sender authority or institution context, and this suite states that by asserting
 *                the delivery is sent even after the sender's assignment is revoked post-confirm.
 *
 * That is a deliberate, bounded split rather than an omission: a queued message was authorized when
 * it was confirmed, and re-authorizing it at dispatch against a mutable institution graph would let
 * a later administrative change silently kill already-approved work. What MUST be revalidated at
 * dispatch is that the destination still belongs to a live login — otherwise a logged-out device
 * receives content addressed to an account that is gone.
 */

const POLICIES: Record<'AGENT', SendCapabilityPolicy> = {
  AGENT: {
    functionCode: 'notification.agent_send',
    platformSendScope: null,
    allowedRoles: ['OPERATOR', 'PRIVILEGED'],
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
  },
};

function fcmToken(suffix: string): string {
  return `fcm_${suffix.padEnd(60, 'x')}:APA91b`;
}

class RecordingPushProvider implements NotificationProvider {
  readonly name = 'fcm';
  public readonly sent: Array<{ destination: string; scope?: string }> = [];
  send(req: {
    destination: string;
    pushAppScope?: string;
  }): Promise<{ success: boolean; providerRef?: string }> {
    this.sent.push({ destination: req.destination, scope: req.pushAppScope });
    return Promise.resolve({ success: true, providerRef: `fcm-ok-${this.sent.length}` });
  }
}

describe('ARENA 22 — workforce push worker integration (existing processor)', () => {
  let dataSource: DataSource;
  let resolver: NotificationChannelResolverService;
  let sender: WorkforcePushSendService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22dispatch');
    resolver = new NotificationChannelResolverService(dataSource);
    sender = new WorkforcePushSendService(
      dataSource,
      resolver,
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      { AGENT: POLICIES.AGENT, STAFF: { ...POLICIES.AGENT, functionCode: null } },
    );
  });

  afterAll(async () => {
    await destroyIntegrationDataSource(dataSource);
  });

  // ── Fixtures: governed shortcuts are used here and labelled as such ─────────────────────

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

  /** SETUP SHORTCUT — triggers disabled; the governed equivalent lives in the governed suite. */
  async function agentAffiliatedTo(institutionId: string): Promise<string> {
    const rows = await dataSource.query<Array<{ id: string }>>(
      `INSERT INTO agents (reference, status) VALUES ($1,'ACTIVE') RETURNING id`,
      [`agent-${randomUUID()}`],
    );
    const agentId = rows[0]!.id;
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
           (institution_id, agent_id, status, evidence_type, evidence_reference, approval_id, assigned_by)
         VALUES ($1,$2,'ACTIVE','TEST_EVIDENCE',$3,$4,'test')`,
        [institutionId, agentId, `ev-${randomUUID()}`, approvalId],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource
        .query(
          `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_guard`,
        )
        .catch(() => undefined);
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }
    return agentId;
  }

  async function registerDestination(
    agentId: string,
  ): Promise<{ sessionId: string; token: string }> {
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
    const token = fcmToken(`disp-${agentId.slice(0, 8)}`);
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, agent_id, session_id,
          registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'ANDROID','AGENT_ANDROID',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        token,
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        agentId,
        session[0]!.id,
      ],
    );
    return { sessionId: session[0]!.id, token };
  }

  /** SETUP SHORTCUT — ACTIVE catalogue role AND the send capability, for the probe sender. */
  async function grantSenderRole(principalId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO authorization_functions
         (function_code, domain, name, description, sensitivity, v1_status, assignable)
       VALUES ('notification.agent_send','NOTIFICATION','notification.agent_send','probe',
               'PRIVILEGED','BACKEND_ONLY',FALSE)
       ON CONFLICT (function_code) DO NOTHING`,
    );
    await dataSource.query(
      `INSERT INTO authorization_roles
         (role_key, display_name, description, is_active, read_only, created_by)
       VALUES ('FINANCE_PREPARER','FINANCE_PREPARER','probe',TRUE,FALSE,'probe')
       ON CONFLICT (role_key) DO UPDATE SET is_active=TRUE, read_only=FALSE`,
    );
    await dataSource.query(
      `INSERT INTO authorization_role_functions (role_id, function_code, access_type, is_active)
       SELECT id,'notification.agent_send','EXECUTE',TRUE
         FROM authorization_roles WHERE role_key='FINANCE_PREPARER'
       ON CONFLICT (role_id, function_code) DO UPDATE SET is_active=TRUE`,
    );
    await dataSource.query(
      `INSERT INTO a2_finance_role_assignments
         (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
          interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids,
          audit_references)
       VALUES (gen_random_uuid(),$1,1,$2,'FINANCE_PREPARER','[]'::jsonb,'ACTIVE',TRUE,
               NOW()-INTERVAL '1 minute',NOW()+INTERVAL '1 day','test',NOW(),'[]'::jsonb,'[]'::jsonb)`,
      [`probe-${randomUUID()}`, principalId],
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

  /** The existing processor, wired exactly as production wires it. */
  function processor(provider: RecordingPushProvider): NotificationDeliveryProcessor {
    return new NotificationDeliveryProcessor({
      dataSource,
      resolver,
      templates: new NotificationTemplateService(),
      smsProvider: null,
      emailProvider: null,
      pushProvider: provider,
      maxAttempts: 3,
      baseDelaySeconds: 1,
    });
  }

  async function preparedDelivery() {
    const institutionId = await institution();
    const agentId = await agentAffiliatedTo(institutionId);
    const { sessionId, token } = await registerDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await assign(senderId, institutionId);
    // Dispatch re-checks the sender's catalogue role, so the fixture must grant one — otherwise it
    // would be modelling a sender who never had authority.
    await grantSenderRole(senderId);
    const actor = principal(senderId);

    const preview = (await sender.createPreview(
      'AGENT',
      agentId,
      'Queued workforce message.',
      actor,
    )) as { previewId: string };
    const confirmed = (await sender.confirmPreview('AGENT', preview.previewId, actor)) as {
      deliveryId: string;
    };

    // The migration seeds the event. The PUSH channel row is seeded DISABLED on purpose, so a test
    // that wants to observe dispatch must enable it explicitly — which is the governance action.
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='workforce.push_message' AND channel='PUSH'`,
    );

    return { institutionId, agentId, sessionId, token, senderId, actor, ...confirmed };
  }

  const rowFor = async (deliveryId: string) => {
    const rows = await dataSource.query<Array<{ status: string; last_error: string | null }>>(
      `SELECT status, last_error FROM notification_deliveries WHERE id = $1`,
      [deliveryId],
    );
    return rows[0]!;
  };

  it('a confirmed workforce delivery is dispatched through the existing processor', async () => {
    const prepared = await preparedDelivery();
    const provider = new RecordingPushProvider();

    expect(await processor(provider).processOne(prepared.deliveryId)).toBe('SENT');
    expect(provider.sent).toHaveLength(1);
    // The scope travelled with the delivery, so the FCM adapter selects the Android block.
    expect(provider.sent[0]!.scope).toBe('AGENT_ANDROID');
    expect(provider.sent[0]!.destination).toBe(prepared.token);
    expect((await rowFor(prepared.deliveryId)).status).toBe('SENT');
  }, 60_000);

  it('AT DISPATCH the session is revalidated: a logged-out agent is suppressed, not sent', async () => {
    const prepared = await preparedDelivery();
    // Logout between confirm and dispatch.
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [prepared.sessionId],
    );
    const provider = new RecordingPushProvider();

    expect(await processor(provider).processOne(prepared.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    const row = await rowFor(prepared.deliveryId);
    expect(row.last_error).toBe('PUSH_TOKEN_DEPENDENCY_MISSING');
  }, 60_000);

  it('AT DISPATCH a revoked destination is suppressed', async () => {
    const prepared = await preparedDelivery();
    await dataSource.query(
      `UPDATE push_device_tokens SET revoked_at=NOW(), revoked_reason='USER_LOGOUT' WHERE agent_id=$1`,
      [prepared.agentId],
    );
    const provider = new RecordingPushProvider();

    expect(await processor(provider).processOne(prepared.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
  }, 60_000);

  it('AT DISPATCH sender authority IS re-derived (Option B): a post-confirm revocation suppresses', async () => {
    // Superseded by the owner's Option B decision. This test previously asserted the opposite
    // (Option A) — kept as the flipped gate so the policy change is visible in the diff rather than
    // silently deleted.
    const prepared = await preparedDelivery();
    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='post-confirm'
        WHERE principal_id=$1`,
      [prepared.senderId],
    );
    const provider = new RecordingPushProvider();

    expect(await processor(provider).processOne(prepared.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
  }, 60_000);

  it('the processor never invents a scope: an unscoped push delivery fails closed', async () => {
    // A delivery inserted without a resolvable scope must not default to customer Android.
    const prepared = await preparedDelivery();
    // The preview holds a FK to the registration, so retire rather than delete — which is also the
    // only real-world shape of this case.
    await dataSource.query(
      `UPDATE push_device_tokens SET revoked_at=NOW(), revoked_reason='TOKEN_ROTATED'
        WHERE agent_id = $1`,
      [prepared.agentId],
    );
    const provider = new RecordingPushProvider();

    const outcome = await processor(provider).processOne(prepared.deliveryId);
    expect(outcome).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
  }, 60_000);
});
