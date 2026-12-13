import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { normalizeNigerianPhone } from '../customer-registration/phone-normalization';
import { isSecurityCriticalNotificationEvent } from './notification-security.constants';

/**
 * The authorization a workforce delivery was CONFIRMED under, carried on its payload and re-checked
 * at dispatch. Present only for workforce messages; every other event passes `undefined` and the
 * checks below do not run.
 */
export interface PersistedWorkforceAuthorization {
  authorizedInstitutionId: string | null;
  /** The principal that authorized the message, from its attribution row. */
  senderPrincipalId?: string | null;
  /**
   * The EXACT capability the message was sent under — `notification.agent_send` or
   * `notification.staff_send`. Dispatch re-checks this function code, not merely "the sender still
   * has some active role": a principal can keep every role and lose the send function.
   */
  capabilityCode?: string | null;
}

export interface ResolvedDestination {
  channel: 'SMS' | 'PUSH' | 'EMAIL';
  destination: string | null;
  /** Identifies the exact verified customer contact selected for a preview without exposing it. */
  contactMethodId?: string;
  /**
   * PUSH only — the installation and session lineage behind the chosen row. The dispatcher turns
   * these into an opaque `registrationLink` digest so the handset can discard a notification that
   * belongs to an earlier registration. Neither value is placed in the payload as-is.
   */
  pushRegistration?: {
    installationId: string;
    lineageId: string | null;
    /**
     * Which application the destination belongs to. Selects the `android:` or `webpush:` block at
     * send time. Carried from the resolved row rather than re-derived, so the platform shape is
     * always the one the registration actually used.
     */
    appScope?: 'CUSTOMER_ANDROID' | 'AGENT_ANDROID' | 'STAFF_WEB';
  };
  reason?: string;
}

type QuerySource = { query(sql: string, params?: unknown[]): Promise<unknown> };

/** agents.id and push_device_tokens customer/agent columns are uuids; staff ids are varchar. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type RecipientType = 'CUSTOMER' | 'AGENT' | 'PHONE' | 'STAFF';
type Channel = ResolvedDestination['channel'];

@Injectable()
export class NotificationChannelResolverService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Ordinary messages honor channel preferences and require verified customer contacts.
   * An unavailable/missing preference is not consent. Database errors propagate so the
   * caller can durably retry without sending; they are never interpreted as an opt-in.
   * Security OTPs use a separate direct provider path and do not enter the outbox.
   */
  async resolve(
    recipientType: RecipientType,
    recipientId: string,
    channel: Channel,
    manager?: QuerySource,
    eventType?: string | null,
    /**
     * The authorization context the delivery was CONFIRMED under, when the producer recorded one.
     * Present only for workforce sends; absent for every pre-existing event, where the checks below
     * therefore do not run at all.
     */
    authorization?: PersistedWorkforceAuthorization,
  ): Promise<ResolvedDestination> {
    const source: QuerySource = manager ?? this.dataSource;
    const query = async <T>(sql: string, params: unknown[]): Promise<T[]> =>
      (await source.query(sql, params)) as T[];
    const missing = (reason: string): ResolvedDestination => ({
      channel,
      destination: null,
      reason,
    });

    // A recipient id that is not even shaped like an identifier cannot own a destination, and
    // passing it to a `uuid` comparison would raise a driver error mid-delivery. Answer "not
    // deliverable" instead: a malformed id is a caller bug, not a database fault, and it must not
    // surface as an unhandled query failure (which the processor would record against the
    // provider). The customer branch already tolerated this; the agent and staff branches did not.
    if (typeof recipientId !== 'string' || recipientId.length === 0 || recipientId.length > 160) {
      return missing('RECIPIENT_ID_INVALID');
    }

    if (channel === 'PUSH') {
      // ARENA 22 (expansion) — three audiences, one pipeline. Each audience's eligibility is
      // expressed against ITS OWN session lifecycle rather than a shared abstraction, because the
      // three lifecycles genuinely differ:
      //
      //   CUSTOMER  authentication_sessions, which has lineage_id and a rotate() path, so a token
      //             refresh must not look like a logout.
      //   AGENT     agent_authentication_sessions, which has NO rotation at all: every row begins
      //             at login, so the owning session id IS the login and a separate lineage would
      //             be a column with nothing to answer.
      //   STAFF     a2_workforce_sessions, keyed by a non-UUID principal id, with its own
      //             ACTIVE/REVOKED/EXPIRED vocabulary and assurance level.
      //
      // PHONE has no push surface and is refused explicitly rather than silently unmatched.
      if (recipientType === 'PHONE') return missing('PUSH_RECIPIENT_UNSUPPORTED');
      // Security-critical events are OTP/credential delivery and must never ride the outbox,
      // let alone a lock-screen-visible push channel — for ANY audience. This check is above the
      // per-audience branches precisely so a new audience cannot forget it.
      if (isSecurityCriticalNotificationEvent(eventType)) return missing('SECURITY_DIRECT_ONLY');
      if (recipientType === 'AGENT')
        return this.resolveAgentPush(query, recipientId, missing, authorization);
      if (recipientType === 'STAFF')
        return this.resolveStaffPush(query, recipientId, missing, authorization);
      const preference = await query<{ enabled: boolean | null }>(
        `SELECT notification_push_enabled AS enabled FROM customer_preferences WHERE customer_id=$1 AND deleted_at IS NULL LIMIT 1`,
        [recipientId],
      );
      if (preference[0]?.enabled === false) return missing('PUSH_OPT_OUT');
      if (preference[0]?.enabled !== true) return missing('PUSH_PREFERENCE_UNAVAILABLE');
      // Only a live, non-revoked registration for THIS customer may be addressed. The partial
      // unique indexes make at most one row match per token fingerprint, so a device that was
      // registered by a different customer is structurally unreachable here.
      //
      // ARENA 22 (hardening): eligibility is the INSTALLATION's login lineage, not "the customer
      // has some session". Two devices on one account used to make each other permanently
      // reachable: A logs out offline, B renews forever, so A's row never aged out. Now the
      // destination must still be backed by a live session in its own lineage, so A's offline
      // logout ends A's eligibility as soon as A's lineage has no live session — irrespective of
      // B. A row with no recorded lineage (pre-migration) is matched on its owning session row
      // and otherwise treated as ineligible rather than optimistically addressed.
      const tokens = await query<{
        id: string;
        device_token: string;
        installation_id: string;
        lineage_id: string | null;
      }>(
        `SELECT t.id, t.device_token, t.installation_id, t.lineage_id FROM push_device_tokens t
          WHERE t.customer_id=$1 AND t.revoked_at IS NULL AND t.app_scope='CUSTOMER_ANDROID'
            AND EXISTS (
              SELECT 1 FROM authentication_sessions s
               WHERE s.audience = 'customer-api'
                 AND s.status = 'ACTIVE'
                 AND s.revoked_at IS NULL
                 AND s.expires_at > NOW()
                 AND (
                   (t.lineage_id IS NOT NULL AND s.lineage_id = t.lineage_id)
                   OR (t.lineage_id IS NULL AND t.session_id IS NOT NULL AND s.id = t.session_id)
                 ))
          ORDER BY t.last_seen_at DESC, t.registered_at DESC LIMIT 1`,
        [recipientId],
      );
      const token = tokens[0];
      if (!token) return missing('PUSH_TOKEN_DEPENDENCY_MISSING');
      return {
        channel,
        destination: token.device_token,
        contactMethodId: token.id,
        pushRegistration: {
          installationId: token.installation_id,
          lineageId: token.lineage_id,
          appScope: 'CUSTOMER_ANDROID',
        },
      };
    }
    if (recipientType === 'AGENT') {
      if (channel !== 'SMS') return missing('AGENT_EMAIL_DEPENDENCY_MISSING');
      const contacts = await query<{
        canonical_phone: string;
        sms_enabled: boolean | null;
        ambiguous: boolean;
      }>(
        `SELECT p.canonical_phone, pref.sms_enabled,
           EXISTS (SELECT 1 FROM customer_contact_methods m JOIN customers c ON c.id=m.customer_id
             WHERE m.type='PHONE' AND m.deleted_at IS NULL AND c.deleted_at IS NULL
               AND m.normalized_value=ANY(ARRAY[p.canonical_phone,'0'||p.canonical_phone,'234'||p.canonical_phone,'+234'||p.canonical_phone]))
           OR EXISTS (SELECT 1 FROM agent_receiving_numbers n JOIN agents other ON other.id=n.agent_id
             WHERE n.receiving_number=p.canonical_phone AND n.status='ACTIVE' AND n.deleted_at IS NULL
               AND other.deleted_at IS NULL AND n.agent_id<>p.agent_id) AS ambiguous
         FROM agent_verified_phone_contacts p JOIN agents a ON a.id=p.agent_id
         LEFT JOIN agent_notification_preferences pref ON pref.agent_id=p.agent_id
         WHERE p.agent_id=$1 AND p.revoked_at IS NULL AND a.status='ACTIVE' AND a.deleted_at IS NULL`,
        [recipientId],
      );
      const contact = contacts[0];
      if (!contact) return missing('AGENT_PHONE_DEPENDENCY_MISSING');
      if (contacts.length !== 1 || contact.ambiguous) return missing('AGENT_PHONE_AMBIGUOUS');
      if (!isSecurityCriticalNotificationEvent(eventType)) {
        if (contact.sms_enabled === false) return missing('SMS_OPT_OUT');
        if (contact.sms_enabled !== true) return missing('SMS_PREFERENCE_UNAVAILABLE');
      }
      return { channel, destination: normalizeNigerianPhone(contact.canonical_phone).canonical };
    }

    const preference = async (customerId: string): Promise<string | null> => {
      if (isSecurityCriticalNotificationEvent(eventType)) return null;
      const column = channel === 'SMS' ? 'notification_sms_enabled' : 'notification_email_enabled';
      const rows = await query<{ enabled: boolean | null }>(
        `SELECT ${column} AS enabled FROM customer_preferences WHERE customer_id=$1 AND deleted_at IS NULL LIMIT 1`,
        [customerId],
      );
      if (rows[0]?.enabled === false) return `${channel}_OPT_OUT`;
      if (rows[0]?.enabled !== true) return `${channel}_PREFERENCE_UNAVAILABLE`;
      return null;
    };

    if (recipientType === 'CUSTOMER') {
      const preferenceReason = await preference(recipientId);
      if (preferenceReason) return missing(preferenceReason);
      const type = channel === 'SMS' ? 'PHONE' : 'EMAIL';
      const contacts = await query<{ id: string; normalized_value: string | null }>(
        `SELECT id, normalized_value FROM customer_contact_methods
          WHERE customer_id=$1 AND type=$2 AND deleted_at IS NULL AND verified_at IS NOT NULL
          ORDER BY is_primary DESC, verified_at DESC, created_at ASC LIMIT 1`,
        [recipientId, type],
      );
      const destination = contacts[0]?.normalized_value;
      if (!destination) return missing(`CUSTOMER_${type}_VERIFIED_MISSING`);
      if (channel === 'SMS') {
        let phone: string;
        try {
          phone = normalizeNigerianPhone(destination).canonical;
        } catch {
          return missing('CUSTOMER_PHONE_INVALID');
        }
        // The agent proof may predate this customer contact. Neither registration order nor
        // the event's typed customer ID proves who now controls a shared SMS destination.
        const agents = await query<{ id: string }>(
          `SELECT a.id FROM agent_verified_phone_contacts p JOIN agents a ON a.id=p.agent_id
           WHERE p.canonical_phone=$1 AND p.revoked_at IS NULL AND a.deleted_at IS NULL LIMIT 1`,
          [phone],
        );
        if (agents.length) return missing('CUSTOMER_PHONE_AMBIGUOUS');
        return { channel, destination: phone, contactMethodId: contacts[0]!.id };
      }
      return { channel, destination, contactMethodId: contacts[0]!.id };
    }

    // The existing C2C contract explicitly permits an unregistered beneficiary phone. It is
    // not a general exemption for ordinary CUSTOMER messages. If the number belongs to any
    // registered contact, verification and each associated customer's preference are required.
    if (recipientType === 'PHONE' && channel === 'SMS' && eventType === 'cash_to_cash.created') {
      let phone: string;
      try {
        phone = normalizeNigerianPhone(recipientId).canonical;
      } catch {
        return missing('INVALID_PHONE_RECIPIENT');
      }
      const contacts = await query<{ customer_id: string; verified_at: Date | null }>(
        `SELECT customer_id, verified_at FROM customer_contact_methods
          WHERE type='PHONE' AND normalized_value = ANY($1::text[]) AND deleted_at IS NULL`,
        [[phone, `0${phone}`, `234${phone}`, `+234${phone}`]],
      );
      const agentContacts = await query<{
        agent_id: string;
        status: string;
        sms_enabled: boolean | null;
      }>(
        `SELECT a.id AS agent_id,a.status,pref.sms_enabled FROM agent_verified_phone_contacts p
         JOIN agents a ON a.id=p.agent_id LEFT JOIN agent_notification_preferences pref ON pref.agent_id=a.id
         WHERE p.canonical_phone=$1 AND p.revoked_at IS NULL AND a.deleted_at IS NULL`,
        [phone],
      );
      if (agentContacts.length > 1 || (agentContacts.length > 0 && contacts.length > 0))
        return missing('PHONE_RECIPIENT_AMBIGUOUS');
      if (agentContacts[0]) {
        if (agentContacts[0].status !== 'ACTIVE') return missing('AGENT_INACTIVE');
        if (agentContacts[0].sms_enabled === false) return missing('SMS_OPT_OUT');
        if (agentContacts[0].sms_enabled !== true) return missing('SMS_PREFERENCE_UNAVAILABLE');
      }
      if (contacts.some((contact) => !contact.verified_at))
        return missing('PHONE_RECIPIENT_UNVERIFIED');
      for (const customerId of new Set(contacts.map((contact) => contact.customer_id))) {
        const preferenceReason = await preference(customerId);
        if (preferenceReason) return missing(preferenceReason);
      }
      return { channel, destination: phone };
    }

    return missing('UNSUPPORTED_RECIPIENT');
  }

  async resolveChannels(
    recipientType: RecipientType,
    recipientId: string,
    preferredChannels: Channel[] = ['SMS'],
    manager?: QuerySource,
  ): Promise<ResolvedDestination[]> {
    const results: ResolvedDestination[] = [];
    for (const channel of preferredChannels) {
      results.push(await this.resolve(recipientType, recipientId, channel, manager));
    }
    return results;
  }

  /**
   * AGENT push — eligibility is the agent's OWN login.
   *
   * `agent_authentication_sessions` has no rotation path (there is no `rotate()` anywhere in
   * `AgentAuthenticationService`), so every row begins at login and a session id is a login. Binding
   * to it is therefore equivalent to lineage, without inventing a column that would always equal
   * the id it was copied from.
   *
   * Suspension and termination revoke the agent's sessions (`AgentLifecycleService` →
   * `revokeAllForAgentInManager`), which makes this destination ineligible by the same predicate.
   * The agent row check is a second, independent gate: a suspended agent must not receive push even
   * if a session somehow survived.
   */
  private async resolveAgentPush(
    query: <T>(sql: string, params: unknown[]) => Promise<T[]>,
    agentId: string,
    missing: (reason: string) => ResolvedDestination,
    authorization?: PersistedWorkforceAuthorization,
  ): Promise<ResolvedDestination> {
    // Workforce messages additionally require that the RECIPIENT still holds the capacity the
    // message was authorized against. This runs before the destination lookup: a suspended
    // affiliation must suppress the send even when the device and session are perfectly healthy,
    // otherwise "destination is reachable" would be mistaken for "recipient is eligible".
    if (authorization) {
      const ineligible =
        (await this.workforceRecipientIneligible(
          query,
          'AGENT',
          agentId,
          authorization.authorizedInstitutionId,
        )) ??
        (await this.workforceSenderIneligible(
          query,
          authorization.senderPrincipalId,
          authorization.authorizedInstitutionId,
          authorization.capabilityCode,
        ));
      if (ineligible) return missing(ineligible);
    }
    // agents.id is a uuid column; a non-uuid value must resolve to "not deliverable" rather than
    // raising `invalid input syntax for type uuid` from the driver.
    if (!UUID_PATTERN.test(agentId)) return missing('AGENT_NOT_DELIVERABLE');

    const agent = await query<{ status: string }>(
      `SELECT status FROM agents WHERE id=$1 AND deleted_at IS NULL LIMIT 1`,
      [agentId],
    );
    if (!agent[0] || agent[0].status !== 'ACTIVE') return missing('AGENT_NOT_DELIVERABLE');

    const tokens = await query<{
      id: string;
      device_token: string;
      installation_id: string;
      session_id: string;
    }>(
      `SELECT t.id, t.device_token, t.installation_id, t.session_id
         FROM push_device_tokens t
        WHERE t.agent_id=$1 AND t.revoked_at IS NULL AND t.app_scope='AGENT_ANDROID'
          AND t.session_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM agent_authentication_sessions s
             WHERE s.id = t.session_id
               AND s.agent_id = t.agent_id
               AND s.audience = 'agent-api'
               AND s.status = 'ACTIVE'
               AND s.revoked_at IS NULL
               AND s.expires_at > NOW())
        ORDER BY t.last_seen_at DESC, t.registered_at DESC LIMIT 1`,
      [agentId],
    );
    const token = tokens[0];
    if (!token) return missing('PUSH_TOKEN_DEPENDENCY_MISSING');
    return {
      channel: 'PUSH',
      destination: token.device_token,
      contactMethodId: token.id,
      // The registration link binds a notification to the login that produced it. For agents the
      // login IS the session id, so that is what the digest is built over.
      pushRegistration: {
        installationId: token.installation_id,
        lineageId: token.session_id,
        appScope: 'AGENT_ANDROID',
      },
    };
  }

  /**
   * STAFF push — eligibility is a live workforce session for that principal.
   *
   * Staff web has no keystore and no installation attestation: the installation id is a value the
   * browser persists, which clearing site data destroys silently. Server-side authority therefore
   * cannot depend on the client remembering anything, and this predicate is the authority. A
   * revoked or expired workforce session ends eligibility on the next resolve, whether or not the
   * browser ever calls logout.
   *
   * `a2_workforce_sessions.principal_id` is a bounded varchar (not a UUID) and the session id is
   * the join key, so this audience is matched on its own vocabulary rather than being forced into
   * the customer or agent shape.
   */
  private async resolveStaffPush(
    query: <T>(sql: string, params: unknown[]) => Promise<T[]>,
    principalId: string,
    missing: (reason: string) => ResolvedDestination,
    authorization?: PersistedWorkforceAuthorization,
  ): Promise<ResolvedDestination> {
    if (authorization) {
      const ineligible =
        (await this.workforceRecipientIneligible(
          query,
          'STAFF',
          principalId,
          authorization.authorizedInstitutionId,
        )) ??
        (await this.workforceSenderIneligible(
          query,
          authorization.senderPrincipalId,
          authorization.authorizedInstitutionId,
          authorization.capabilityCode,
        ));
      if (ineligible) return missing(ineligible);
    }
    const tokens = await query<{
      id: string;
      device_token: string;
      installation_id: string;
      session_id: string;
    }>(
      `SELECT t.id, t.device_token, t.installation_id, t.session_id
         FROM push_device_tokens t
        WHERE t.staff_principal_id=$1 AND t.revoked_at IS NULL AND t.app_scope='STAFF_WEB'
          AND t.session_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM a2_workforce_sessions s
             WHERE s.id = t.session_id
               AND s.principal_id = t.staff_principal_id
               AND s.status = 'ACTIVE'
               AND s.revoked_at IS NULL
               AND s.expires_at > NOW())
        ORDER BY t.last_seen_at DESC, t.registered_at DESC LIMIT 1`,
      [principalId],
    );
    const token = tokens[0];
    if (!token) return missing('PUSH_TOKEN_DEPENDENCY_MISSING');
    return {
      channel: 'PUSH',
      destination: token.device_token,
      contactMethodId: token.id,
      pushRegistration: {
        installationId: token.installation_id,
        lineageId: token.session_id,
        appScope: 'STAFF_WEB',
      },
    };
  }

  /**
   * ARENA 22 — recipient-side eligibility for a WORKFORCE message at dispatch.
   *
   * The decision always uses the institution PERSISTED on the delivery. It never recomputes an
   * intersection: dispatch must confirm that the institution which was authorized still approves
   * this recipient, not pick a different institution that happens to be shared today.
   *
   * Returns a suppression reason, or `null` when the recipient is still eligible. A delivery with
   * no persisted institution is ineligible by definition — there is no context against which
   * eligibility could be true, and guessing one is precisely what must not happen.
   */
  private async workforceRecipientIneligible(
    query: <T>(sql: string, params: unknown[]) => Promise<T[]>,
    audience: 'AGENT' | 'STAFF',
    recipientId: string,
    authorizedInstitutionId: string | null,
  ): Promise<string | null> {
    if (!authorizedInstitutionId) return 'AUTHORIZATION_CONTEXT_MISSING';

    // The institution itself must still be approved and not deleted.
    const institution = await query<{ status: string; deleted_at: Date | null }>(
      `SELECT status, deleted_at FROM financial_institutions WHERE id=$1 LIMIT 1`,
      [authorizedInstitutionId],
    );
    if (!institution[0] || institution[0].deleted_at !== null) {
      return 'INSTITUTION_NOT_APPROVED';
    }
    if (institution[0].status !== 'APPROVED') return 'INSTITUTION_NOT_APPROVED';

    if (audience === 'AGENT') {
      if (!UUID_PATTERN.test(recipientId)) return 'AGENT_NOT_DELIVERABLE';
      const affiliation = await query<{ status: string; institution_id: string }>(
        `SELECT status, institution_id
           FROM institution_agent_affiliations
          WHERE agent_id=$1 AND status <> 'TERMINATED'
          ORDER BY effective_from DESC
          LIMIT 2`,
        [recipientId],
      );
      if (affiliation.length === 0) return 'RECIPIENT_AFFILIATION_REVOKED';
      if (affiliation.length > 1) return 'RECIPIENT_AFFILIATION_CONFLICTING';
      const row = affiliation[0]!;
      if (row.status === 'SUSPENDED') return 'RECIPIENT_AFFILIATION_SUSPENDED';
      if (row.status !== 'ACTIVE') return 'RECIPIENT_AFFILIATION_REVOKED';
      if (row.institution_id !== authorizedInstitutionId) {
        return 'RECIPIENT_AFFILIATION_CHANGED';
      }
      return null;
    }

    // STAFF: the recipient must still be assigned to the persisted institution.
    const assignment = await query<{ status: string }>(
      `SELECT status FROM workforce_institution_assignments
        WHERE principal_id=$1 AND institution_id=$2
        ORDER BY granted_at DESC LIMIT 1`,
      [recipientId, authorizedInstitutionId],
    );
    if (!assignment[0]) return 'RECIPIENT_ASSIGNMENT_REVOKED';
    if (assignment[0].status !== 'ACTIVE') return 'RECIPIENT_ASSIGNMENT_REVOKED';
    return null;
  }

  /**
   * ARENA 22 (Option B, owner-approved) — SENDER authority at dispatch, for WORKFORCE messages.
   *
   * Applies to individually authored custom messages only. Automatic system/transaction events
   * never carry a workforce authorization context, so they are structurally excluded: this function
   * is only reachable from a delivery that already carried one.
   *
   * Re-checks, in order: the sender is known at all; their catalogue role assignment is still
   * ACTIVE and not read-only; their institution assignment is still ACTIVE for the PERSISTED
   * institution. Any missing dependency is a REFUSAL, never a pass — if the authority cannot be
   * established, the message is not sent.
   *
   * This is a best-effort check immediately before submission: it narrows the window, it does not
   * close it, and nothing here can recall a message already accepted by the provider.
   */
  private async workforceSenderIneligible(
    query: <T>(sql: string, params: unknown[]) => Promise<T[]>,
    senderPrincipalId: string | null | undefined,
    authorizedInstitutionId: string | null,
    capabilityCode: string | null | undefined,
  ): Promise<string | null> {
    // No recorded sender means the authorization cannot be re-established.
    if (!senderPrincipalId) return 'SENDER_AUTHORITY_UNAVAILABLE';
    if (!authorizedInstitutionId) return 'AUTHORIZATION_CONTEXT_MISSING';
    // Without the exact capability the message was sent under, there is nothing to re-check
    // against. Refusing is the only safe answer: a missing code must never fall back to "any
    // active role will do", which would let an unrelated role keep the capability alive.
    if (!capabilityCode) return 'SENDER_CAPABILITY_UNKNOWN';

    const roles = await query<{ role_key: string; read_only: boolean }>(
      `SELECT a.role_key, COALESCE(r.read_only, FALSE) AS read_only
         FROM a2_finance_role_assignments a
         LEFT JOIN authorization_roles r
           ON r.role_key = a.role_key AND r.is_active = TRUE
        WHERE a.principal_id = $1 AND a.status = 'ACTIVE'`,
      [senderPrincipalId],
    );
    // No live role assignment: the sender no longer holds any workforce authority.
    if (roles.length === 0) return 'SENDER_PERMISSION_REVOKED';
    // A principal whose every remaining role is read-only has lost the right to author messages.
    if (roles.every((row) => row.read_only)) return 'SENDER_READ_ONLY';

    // THE CAPABILITY ITSELF. A role staying ACTIVE is not the same as still holding the send
    // function: the catalogue row can be deactivated while every assignment remains in place. This
    // is the check that makes Option B mean what it says.
    const granted = await query<{ id: string }>(
      `SELECT f.function_code
         FROM a2_finance_role_assignments a
         JOIN authorization_roles r
           ON r.role_key = a.role_key AND r.is_active = TRUE
         JOIN authorization_role_functions f
           ON f.role_id = r.id AND f.is_active = TRUE
        WHERE a.principal_id = $1
          AND a.status = 'ACTIVE'
          AND f.function_code = $2
        LIMIT 1`,
      [senderPrincipalId, capabilityCode],
    );
    if (granted.length === 0) return 'SENDER_CAPABILITY_REVOKED';

    const assignment = await query<{ status: string }>(
      `SELECT status FROM workforce_institution_assignments
        WHERE principal_id = $1 AND institution_id = $2
        ORDER BY granted_at DESC LIMIT 1`,
      [senderPrincipalId, authorizedInstitutionId],
    );
    // No assignment row is the same outcome as a revoked one: not authorized for this institution.
    if (!assignment[0]) return 'SENDER_INSTITUTION_SCOPE_REVOKED';
    if (assignment[0].status !== 'ACTIVE') return 'SENDER_INSTITUTION_SCOPE_REVOKED';
    return null;
  }
}
