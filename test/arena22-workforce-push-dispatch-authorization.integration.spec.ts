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
 * ARENA 22 — dispatch eligibility, split into REQUIRED GATES and BASELINE EXPOSURE.
 *
 * The owner asked for two things that are easy to conflate, so they are separated by describe block:
 *
 *   REQUIRED (must pass)   — recipient-side eligibility against the PERSISTED institution:
 *                            suspended/revoked affiliation, closed institution, staff assignment
 *                            revoked, account/session ineligible. Implemented; these are gates.
 *
 *   POLICY (baseline)      — sender-permission revocation after confirmation. It is NOT decided:
 *                            it is a policy choice with two defensible answers, so the test records
 *                            the current behaviour and is annotated as a KNOWN EXPOSURE rather than
 *                            presented as correct. See §2 of the dispatch contract doc.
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

describe('ARENA 22 — dispatch authorization, measured per condition', () => {
  let dataSource: DataSource;
  let resolver: NotificationChannelResolverService;
  let sender: WorkforcePushSendService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('arena22dispaut');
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

  // ── SETUP SHORTCUTS (trigger-disabled). The governed equivalent is the governed suite. ────

  async function institution(status = 'APPROVED'): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `ALTER TABLE financial_institutions DISABLE TRIGGER financial_institution_guard`,
    );
    try {
      await dataSource.query(
        `INSERT INTO financial_institutions
           (id, reference, code, legal_name, institution_type, status, created_by,
            operational_approved_at, operational_approved_by)
         VALUES ($1,$2,$3,$4,'MMO',$5,'test',NOW(),'test')`,
        [
          id,
          `inst-${id.slice(0, 8)}`,
          `INST_${id.slice(0, 8).toUpperCase()}`,
          `I ${id.slice(0, 8)}`,
          status,
        ],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
      );
    }
    return id;
  }

  /** SETUP SHORTCUT — both affiliation triggers are disabled around this insert. */
  async function agentAffiliatedTo(
    institutionId: string,
  ): Promise<{ agentId: string; affiliationId: string }> {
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
    let affiliationId: string;
    try {
      const aff = await dataSource.query<Array<{ id: string }>>(
        `INSERT INTO institution_agent_affiliations
           (institution_id, agent_id, status, evidence_type, evidence_reference, approval_id, assigned_by)
         VALUES ($1,$2,'ACTIVE','TEST_EVIDENCE',$3,$4,'test') RETURNING id`,
        [institutionId, agentId, `ev-${randomUUID()}`, approvalId],
      );
      affiliationId = aff[0]!.id;
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }
    return { agentId, affiliationId };
  }

  async function registerDestination(agentId: string): Promise<{ sessionId: string }> {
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
        fcmToken(`da-${agentId.slice(0, 8)}`),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        agentId,
        session[0]!.id,
      ],
    );
    return { sessionId: session[0]!.id };
  }

  /** SETUP SHORTCUT — seeds the catalogue role and its send function, both ACTIVE. */
  async function grantCapabilityToRole(roleKey: string, functionCode: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO authorization_functions
         (function_code, domain, name, description, sensitivity, v1_status, assignable)
       VALUES ($1, 'NOTIFICATION', $1, 'probe function', 'PRIVILEGED', 'BACKEND_ONLY', FALSE)
       ON CONFLICT (function_code) DO NOTHING`,
      [functionCode],
    );
    await dataSource.query(
      `INSERT INTO authorization_roles
         (role_key, display_name, description, is_active, read_only, created_by)
       VALUES ($1,$1,'probe role',TRUE,FALSE,'probe')
       ON CONFLICT (role_key) DO UPDATE SET is_active = TRUE, read_only = FALSE`,
      [roleKey],
    );
    await dataSource.query(
      `INSERT INTO authorization_role_functions
         (role_id, function_code, access_type, is_active)
       SELECT id, $2, 'EXECUTE', TRUE FROM authorization_roles WHERE role_key = $1
       ON CONFLICT (role_id, function_code) DO UPDATE SET is_active = TRUE`,
      [roleKey, functionCode],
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

  /** Confirms a real workforce message and returns everything a mutation needs. */
  async function queued() {
    const institutionId = await institution();
    const { agentId, affiliationId } = await agentAffiliatedTo(institutionId);
    const { sessionId } = await registerDestination(agentId);
    const senderId = `sender-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
       VALUES ($1,$2,'ACTIVE','test')`,
      [senderId, institutionId],
    );
    // A real, ACTIVE catalogue role assignment AND the send capability on that role. Dispatch
    // re-checks the FUNCTION CODE, so a fixture that only had a role would model a sender who never
    // held the capability.
    await grantCapabilityToRole('FINANCE_PREPARER', 'notification.agent_send');
    await dataSource.query(
      `INSERT INTO a2_finance_role_assignments
         (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
          interim, effective_from, effective_to, assigned_by, assigned_at, approval_ids,
          audit_references)
       VALUES (gen_random_uuid(),$1,1,$2,'FINANCE_PREPARER','[]'::jsonb,'ACTIVE',TRUE,
               NOW()-INTERVAL '1 minute',NOW()+INTERVAL '1 day','test',NOW(),'[]'::jsonb,'[]'::jsonb)`,
      [`probe-${randomUUID()}`, senderId],
    );
    const actor = principal(senderId);
    const preview = (await sender.createPreview('AGENT', agentId, 'Queued probe.', actor)) as {
      previewId: string;
    };
    const confirmed = (await sender.confirmPreview('AGENT', preview.previewId, actor)) as {
      deliveryId: string;
    };
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='workforce.push_message' AND channel='PUSH'`,
    );
    return { institutionId, agentId, affiliationId, sessionId, senderId, actor, ...confirmed };
  }

  const lastError = async (deliveryId: string): Promise<string | null> => {
    const rows = await dataSource.query<Array<{ last_error: string | null }>>(
      `SELECT last_error FROM notification_deliveries WHERE id=$1`,
      [deliveryId],
    );
    return rows[0]?.last_error ?? null;
  };

  const dispatch = async (deliveryId: string) => {
    const provider = new RecordingPushProvider();
    const outcome = await processor(provider).processOne(deliveryId);
    return { outcome, sent: provider.sent.length };
  };

  // ══ The five conditions ═════════════════════════════════════════════════════════════════

  // ══ REQUIRED SENDER-SIDE GATES (Option B — owner-approved) ═════════════════════════════════
  //
  // Applies to individually authored custom messages. Automatic system/transaction events never
  // carry a workforce authorization context, so they are structurally excluded rather than
  // special-cased.

  it('REQUIRED (Option B): sender assignment revoked after confirmation cancels the delivery', async () => {
    const q = await queued();
    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='probe'
        WHERE principal_id=$1`,
      [q.senderId],
    );
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('SENDER_INSTITUTION_SCOPE_REVOKED');
  });

  it('REQUIRED (Option B): sender role assignment removed cancels the delivery', async () => {
    const q = await queued();
    await dataSource.query(
      `UPDATE a2_finance_role_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='probe'
        WHERE principal_id=$1`,
      [q.senderId],
    );
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('SENDER_PERMISSION_REVOKED');
  });

  it('REQUIRED (Option B): a sender whose roles are all read-only is cancelled', async () => {
    const q = await queued();
    const role = await dataSource.query<Array<{ role_key: string }>>(
      `SELECT role_key FROM a2_finance_role_assignments WHERE principal_id=$1 LIMIT 1`,
      [q.senderId],
    );
    const roleKey = role[0]!.role_key;

    // SETUP SHORTCUT: ensure a catalogue row exists for this role key, then mark it read-only. A
    // seeded catalogue is not guaranteed in this fixture, and an UPDATE matching zero rows would
    // silently test nothing.
    await dataSource.query(
      `INSERT INTO authorization_roles
         (role_key, display_name, description, is_active, read_only, created_by)
       VALUES ($1,$1,'probe role',TRUE,TRUE,'probe')
       ON CONFLICT (role_key) DO UPDATE SET read_only = TRUE, is_active = TRUE`,
      [roleKey],
    );
    try {
      const result = await dispatch(q.deliveryId);
      expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
      expect(await lastError(q.deliveryId)).toBe('SENDER_READ_ONLY');
    } finally {
      await dataSource.query(`UPDATE authorization_roles SET read_only=FALSE WHERE role_key=$1`, [
        roleKey,
      ]);
    }
  });

  it('REQUIRED (Option B): capability removed while the ROLE stays active cancels the delivery', async () => {
    // The exact distinction the owner asked for. An ACTIVE role is not an ACTIVE capability: the
    // catalogue function row can be deactivated while every assignment remains in place. A check
    // that only looked at roles would keep sending here, so this is the test that proves Option B
    // means what it says.
    const q = await queued();

    // Confirm the sender still holds the role after the capability is withdrawn.
    await dataSource.query(
      `UPDATE authorization_role_functions SET is_active = FALSE
        WHERE function_code = 'notification.agent_send'
          AND role_id IN (SELECT id FROM authorization_roles WHERE role_key = 'FINANCE_PREPARER')`,
    );
    const stillAssigned = await dataSource.query<Array<{ n: string }>>(
      `SELECT COUNT(*)::text AS n FROM a2_finance_role_assignments
        WHERE principal_id = $1 AND status = 'ACTIVE'`,
      [q.senderId],
    );
    expect(Number(stillAssigned[0]!.n)).toBeGreaterThan(0);

    const provider = new RecordingPushProvider();
    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    expect(await lastError(q.deliveryId)).toBe('SENDER_CAPABILITY_REVOKED');
  });

  it('REQUIRED (Option B): a message recorded with NO capability code is refused', async () => {
    // Missing capability must never fall back to "any active role will do".
    const q = await queued();
    await dataSource.query(
      `UPDATE notification_deliveries
          SET payload = jsonb_set(payload, '{workforceAuthorization}',
                                  (payload->'workforceAuthorization') - 'capabilityCode')
        WHERE id = $1`,
      [q.deliveryId],
    );
    const provider = new RecordingPushProvider();
    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    expect(await lastError(q.deliveryId)).toBe('SENDER_CAPABILITY_UNKNOWN');
  });

  it('REQUIRED (Option B): a delivery with no attributable sender is cancelled', async () => {
    // Absence of the attribution row means the sender cannot be re-established. That must refuse,
    // not pass: "cannot verify" is not "authorized".
    const q = await queued();
    await dataSource.query(`DELETE FROM workforce_push_send_attributions WHERE delivery_id=$1`, [
      q.deliveryId,
    ]);
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('SENDER_AUTHORITY_UNAVAILABLE');
  });

  it('Option B does NOT touch automatic system/transaction events', async () => {
    // An ordinary customer delivery has no workforce context, so the sender gates are unreachable.
    // Proven by dispatching a customer SMS-shaped delivery and confirming the workforce reasons
    // never appear.
    const q = await queued();
    await dataSource.query(
      `UPDATE notification_deliveries
          SET event_type='agent.suspended', payload='{}'::jsonb
        WHERE id=$1`,
      [q.deliveryId],
    );
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=TRUE, version=version+1
        WHERE event_type='agent.suspended' AND channel IN ('PUSH','EVENT')`,
    );
    const provider = new RecordingPushProvider();
    const outcome = await processor(provider).processOne(q.deliveryId);
    const reason = await lastError(q.deliveryId);
    // It is not cancelled for any SENDER_* reason, which is the guarantee that matters.
    expect(reason ?? '').not.toMatch(/^SENDER_/);
    expect(['SENT', 'SKIPPED']).toContain(outcome);
  });

  it('residual race is documented: a revocation AFTER the final check cannot recall a submitted message', async () => {
    // The honest boundary. The provider records the send; a revocation landing after submission is
    // not observable to us and cannot be undone. Asserted so nobody later mistakes the check for a
    // recall mechanism.
    const q = await queued();
    const provider = new RecordingPushProvider();
    const outcome = await processor(provider).processOne(q.deliveryId);
    expect(outcome).toBe('SENT');
    expect(provider.sent).toHaveLength(1);

    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='after-the-fact'
        WHERE principal_id=$1`,
      [q.senderId],
    );
    // Already delivered; the provider was not and cannot be asked to withdraw it.
    expect(await lastError(q.deliveryId)).toBeNull();
  });

  it('REQUIRED: revocation BETWEEN confirmation and dispatch — the exact window the owner named', async () => {
    // Confirmation succeeds, then the sender is fully revoked, then dispatch runs. This is the
    // sequence that matters: the message was legitimately authorized and then lost its basis before
    // any provider submission.
    const q = await queued();
    const provider = new RecordingPushProvider();

    await dataSource.query(
      `UPDATE a2_finance_role_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='between'
        WHERE principal_id=$1`,
      [q.senderId],
    );

    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    expect(await lastError(q.deliveryId)).toBe('SENDER_PERMISSION_REVOKED');
  });

  it('REQUIRED: sender loses the INSTITUTION but keeps the role — still cancelled', async () => {
    // Separating the two authorities matters: a sender who still looks like staff but no longer
    // belongs to the institution that authorized the message must not reach it.
    const q = await queued();
    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='between'
        WHERE principal_id=$1 AND institution_id=$2`,
      [q.senderId, q.institutionId],
    );
    const provider = new RecordingPushProvider();
    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    expect(await lastError(q.deliveryId)).toBe('SENDER_INSTITUTION_SCOPE_REVOKED');
  });

  // ══ REQUIRED RECIPIENT-SIDE GATES ══════════════════════════════════════════════════════════

  it('REQUIRED: recipient affiliation SUSPENDED after confirm is suppressed', async () => {
    const q = await queued();
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_guard`,
    );
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_transition_integrity`,
    );
    try {
      await dataSource.query(
        `UPDATE institution_agent_affiliations SET status='SUSPENDED' WHERE id=$1`,
        [q.affiliationId],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('RECIPIENT_AFFILIATION_SUSPENDED');
  });

  it('REQUIRED: institution no longer APPROVED after confirm is suppressed', async () => {
    const q = await queued();
    // SETUP SHORTCUT — an institution status change is governed by TWO triggers (the foundation
    // guard and the lifecycle-integrity guard from migration 0500). Both are disabled here because
    // the point is to observe the CONSUMER, not to re-prove the governance workflow.
    for (const trigger of [
      'financial_institution_guard',
      'institution_lifecycle_integrity_guard',
      'institution_lifecycle_record_execution',
    ]) {
      await dataSource.query(`ALTER TABLE financial_institutions DISABLE TRIGGER ${trigger}`);
    }
    try {
      await dataSource.query(
        `UPDATE financial_institutions
            SET status='SUSPENDED', suspended_at=NOW()
          WHERE id=$1`,
        [q.institutionId],
      );
    } finally {
      for (const trigger of [
        'financial_institution_guard',
        'institution_lifecycle_integrity_guard',
        'institution_lifecycle_record_execution',
      ]) {
        await dataSource.query(`ALTER TABLE financial_institutions ENABLE TRIGGER ${trigger}`);
      }
    }
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('INSTITUTION_NOT_APPROVED');
  });

  it('REQUIRED: staff recipient assignment revoked after confirm is suppressed', async () => {
    // Same shape, staff recipient: revoked assignment to the institution.
    const institutionId = await institution();
    const staffPrincipalId = `staff-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
       VALUES ($1,$2,'ACTIVE','test')`,
      [staffPrincipalId, institutionId],
    );
    const sessionId = randomUUID();
    await dataSource.query(
      `INSERT INTO a2_workforce_sessions
         (id, principal_id, issuer, subject, token_hash, audience, status, assurance_level,
          roles, scopes, assertion_evidence, authenticated_at, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,'https://local-dev-identity.monienaija.invalid',$2,$3,'workforce','ACTIVE',
               'MFA','[]'::jsonb,'[]'::jsonb,'{}'::jsonb,NOW(),NOW(),
               NOW()+INTERVAL '1 hour',NOW())`,
      [sessionId, staffPrincipalId, randomUUID().replace(/-/g, '').padEnd(64, '0')],
    );
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, staff_principal_id,
          session_id, registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'WEB','STAFF_WEB',$4,$5,NOW(),NOW(),NOW())`,
      [
        randomUUID(),
        fcmToken('staff-rev'),
        randomUUID().replace(/-/g, '').padEnd(64, '0'),
        staffPrincipalId,
        sessionId,
      ],
    );

    const senderId = `sender-${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
       VALUES ($1,$2,'ACTIVE','test')`,
      [senderId, institutionId],
    );
    const staffSender = new WorkforcePushSendService(
      dataSource,
      resolver,
      new InstitutionWorkforceScopeService(dataSource, { record: async () => {} } as never),
      {
        AGENT: POLICIES.AGENT,
        STAFF: { ...POLICIES.AGENT, functionCode: 'notification.staff_send' },
      },
    );
    // A staff-capability principal: the STAFF policy requires its own function code in scopes.
    const actor: AuthorizationPrincipal = {
      ...principal(senderId),
      scopes: ['notification.staff_send', 'internal:access'],
    };
    const preview = (await staffSender.createPreview(
      'STAFF',
      staffPrincipalId,
      'Staff probe.',
      actor,
    )) as { previewId: string };
    const confirmed = (await staffSender.confirmPreview('STAFF', preview.previewId, actor)) as {
      deliveryId: string;
    };
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=true, version=version+1
        WHERE event_type='workforce.push_message' AND channel='PUSH'`,
    );

    await dataSource.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_at=NOW(), revoked_by='probe'
        WHERE principal_id=$1 AND institution_id=$2`,
      [staffPrincipalId, institutionId],
    );

    const result = await dispatch(confirmed.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(confirmed.deliveryId)).toBe('RECIPIENT_ASSIGNMENT_REVOKED');
  });

  it('REQUIRED: affiliation moved to a DIFFERENT institution is suppressed, not silently re-authorized', async () => {
    // The rule the owner set: dispatch must check the PERSISTED institution by identity. If the
    // agent is now affiliated elsewhere, the message is not re-addressed to the new institution —
    // it is refused, because that is a different authorization than the one confirmed.
    const q = await queued();
    const other = await institution();
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_guard`,
    );
    await dataSource.query(
      `ALTER TABLE institution_agent_affiliations DISABLE TRIGGER institution_affiliation_transition_integrity`,
    );
    try {
      await dataSource.query(
        `UPDATE institution_agent_affiliations SET institution_id=$2 WHERE id=$1`,
        [q.affiliationId, other],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_guard`,
      );
      await dataSource.query(
        `ALTER TABLE institution_agent_affiliations ENABLE TRIGGER institution_affiliation_transition_integrity`,
      );
    }

    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('RECIPIENT_AFFILIATION_CHANGED');
  });

  it('REQUIRED: a workforce delivery with no persisted institution is suppressed', async () => {
    // No context means no reproducible authorization; guessing one would be the silent switch.
    const q = await queued();
    await dataSource.query(`UPDATE notification_deliveries SET payload='{}'::jsonb WHERE id=$1`, [
      q.deliveryId,
    ]);
    const result = await dispatch(q.deliveryId);
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
    expect(await lastError(q.deliveryId)).toBe('AUTHORIZATION_CONTEXT_MISSING');
  });

  it('a CUSTOMER delivery with no authorization context is unaffected by these gates', async () => {
    // Regression guard: the eligibility check keys off the presence of a workforce authorization
    // context, so the pre-existing customer pipeline must behave exactly as before.
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, status, customer_type, kyc_level, kyc_status)
       VALUES ($1,$2,'ACTIVE','INDIVIDUAL','LEVEL_1','APPROVED')`,
      [customerId, `cust-${randomUUID()}`],
    );
    await dataSource.query(
      `INSERT INTO customer_preferences (customer_id, notification_push_enabled)
       VALUES ($1, TRUE)`,
      [customerId],
    );
    const token = fcmToken('cust-ctx');
    await dataSource.query(
      `INSERT INTO push_device_tokens
         (installation_id, device_token, token_hash, platform, app_scope, customer_id,
          registered_at, last_seen_at, last_refreshed_at)
       VALUES ($1,$2,$3,'ANDROID','CUSTOMER_ANDROID',$4,NOW(),NOW(),NOW())`,
      [randomUUID(), token, randomUUID().replace(/-/g, '').padEnd(64, '0'), customerId],
    );

    const resolved = await resolver.resolve('CUSTOMER', customerId, 'PUSH');
    // Resolved by the CUSTOMER branch: the workforce gates did not run and did not suppress.
    expect(resolved.reason).not.toBe('AUTHORIZATION_CONTEXT_MISSING');
    expect(resolved.reason).not.toBe('INSTITUTION_NOT_APPROVED');
    expect(resolved.reason).not.toBe('RECIPIENT_AFFILIATION_SUSPENDED');
  });

  it('REQUIRED: missing context on workforce.push_message fails CLOSED, never as an automatic event', async () => {
    // The dangerous misclassification: if a workforce custom message lost its authorization context
    // and were treated as an "automatic system event", the sender gates would be skipped entirely.
    // The event type is what decides, and it does so before any context is consulted.
    const q = await queued();
    await dataSource.query(`UPDATE notification_deliveries SET payload='{}'::jsonb WHERE id=$1`, [
      q.deliveryId,
    ]);
    const eventType = await dataSource.query<Array<{ event_type: string }>>(
      `SELECT event_type FROM notification_deliveries WHERE id=$1`,
      [q.deliveryId],
    );
    // The delivery still carries the governed workforce event identity...
    expect(eventType[0]!.event_type).toBe('workforce.push_message');

    const provider = new RecordingPushProvider();
    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    // ...and the refusal names the missing context rather than passing as a system event.
    expect(await lastError(q.deliveryId)).toBe('AUTHORIZATION_CONTEXT_MISSING');
  });

  it('REQUIRED: a workforce delivery cannot be re-labelled to dodge the sender gates', async () => {
    // Defence against the obvious bypass: relabel the event to an automatic one to skip Option B.
    // The workforce authorization context still travels on the payload, so the gates still run.
    const q = await queued();
    await dataSource.query(
      `UPDATE notification_deliveries SET event_type='agent.suspended' WHERE id=$1`,
      [q.deliveryId],
    );
    await dataSource.query(
      `UPDATE notification_event_configurations SET is_enabled=TRUE, version=version+1
        WHERE event_type='agent.suspended' AND channel IN ('PUSH','EVENT')`,
    );
    await dataSource.query(
      `UPDATE workforce_institution_assignments SET status='REVOKED', revoked_at=NOW()
        WHERE principal_id=$1`,
      [q.senderId],
    );
    const provider = new RecordingPushProvider();
    expect(await processor(provider).processOne(q.deliveryId)).toBe('SKIPPED');
    expect(provider.sent).toHaveLength(0);
    // Still judged by the sender gates, because the context is present.
    expect(await lastError(q.deliveryId)).toBe('SENDER_INSTITUTION_SCOPE_REVOKED');
  });

  it('REQUIRED: recipient session terminated after confirm is suppressed', async () => {
    const q = await queued();
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE id=$1`,
      [q.sessionId],
    );
    const result = await dispatch(q.deliveryId);
    // The ONLY one of the five that dispatch catches today.
    expect(result).toEqual({ outcome: 'SKIPPED', sent: 0 });
  });

  it('REQUIRED: recipient account suspended after confirm is suppressed', async () => {
    const q = await queued();
    // Suspending the account is modelled as the platform would: sessions die with it.
    await dataSource.query(`UPDATE agents SET status='SUSPENDED' WHERE id=$1`, [q.agentId]);
    const withLiveSession = await dispatch(q.deliveryId);
    // The resolver's own `agents.status` gate, independent of the workforce eligibility check.
    expect(withLiveSession).toEqual({ outcome: 'SKIPPED', sent: 0 });

    // Once the sessions are terminated the destination stops resolving.
    const q2 = await queued();
    await dataSource.query(`UPDATE agents SET status='SUSPENDED' WHERE id=$1`, [q2.agentId]);
    await dataSource.query(
      `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=NOW() WHERE agent_id=$1`,
      [q2.agentId],
    );
    const withoutSession = await dispatch(q2.deliveryId);
    expect(withoutSession).toEqual({ outcome: 'SKIPPED', sent: 0 });
  });
});
