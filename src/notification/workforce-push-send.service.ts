import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';

/** How long a preview may be confirmed. Short enough that a stale authorization cannot be replayed. */
export const WORKFORCE_PREVIEW_TTL_SECONDS = 5 * 60;

const UUID_AGGREGATE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_MIN = 1;
const MESSAGE_MAX = 1000;

export type WorkforceAudience = 'AGENT' | 'STAFF';

export interface SendCapabilityPolicy {
  /**
   * The function code that authorizes sending to this audience. Empty means the capability is NOT
   * granted, and the whole surface is unavailable — the state this branch ships in until the owner
   * approves `notification.agent_send` / `notification.staff_send`.
   */
  readonly functionCode: string | null;
  /**
   * Platform-wide send scope. NOT granted by any existing capability.
   *
   * `institution.attribution.view` is a READ authority over institutional attribution; it says a
   * principal may SEE across institutions, not that it may MESSAGE across them. Reusing it as a
   * send grant would silently widen a read capability into a cross-institution messaging power, so
   * it is explicitly not consulted here. A platform-wide messaging path needs its own authoritative
   * decision (a dedicated send-scope function); until one exists this is `null` and the platform
   * branch is closed for every principal.
   */
  readonly platformSendScope: string | null;
  /** Roles permitted to exercise the capability, by EXISTING catalogue role key. */
  readonly allowedRoles: readonly string[];
  /** Workforce principal types permitted on the route at all. */
  readonly allowedPrincipalTypes: readonly string[];
}

/**
 * ARENA 22 (expansion) — preview → confirm sending for the AGENT and STAFF audiences.
 *
 * Two properties define this service:
 *
 *  1. **Nothing is sent from a preview without re-verification.** A preview records an
 *     authorization decision; confirmation re-derives it. Session eligibility is explicitly NOT
 *     sufficient: a live session says the sender is logged in, not that they are still assigned to
 *     the institution, still hold the function, or that the recipient is still affiliated. Each of
 *     those can be revoked between preview and confirm, and each is checked again inside the
 *     confirming transaction.
 *
 *  2. **The authorized institution context is persisted, never re-chosen.** A staff recipient may
 *     hold active assignments in several institutions. The institution authorized at preview time is
 *     stored on the preview row and re-checked at confirm; if the sender is no longer assigned to
 *     *that* institution the send fails, even if another intersecting institution still exists.
 *
 * The capability itself is gated: with no function code configured for the audience the service
 * refuses everything with `SEND_CAPABILITY_NOT_GRANTED`, so this code cannot send until the owner
 * approves it. Dispatch remains the existing notification pipeline.
 */
@Injectable()
export class WorkforcePushSendService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly resolver: NotificationChannelResolverService,
    private readonly institutionScope: InstitutionWorkforceScopeService,
    private readonly policy: Record<WorkforceAudience, SendCapabilityPolicy>,
  ) {}

  // ── Preview ──────────────────────────────────────────────────────────────────────────────

  async createPreview(
    audience: WorkforceAudience,
    recipientId: string,
    messageValue: unknown,
    principal: AuthorizationPrincipal | undefined,
  ): Promise<unknown> {
    const sender = this.requireSender(principal);
    this.assertCapabilityGranted(audience, sender);
    const message = this.validateMessage(messageValue);
    const recipient = this.requireRecipientId(recipientId);

    const authorization = await this.resolveAuthorization(audience, recipient, sender);
    const destination = await this.resolveDestination(audience, recipient);

    const expiresAt = new Date(Date.now() + WORKFORCE_PREVIEW_TTL_SECONDS * 1000);
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `INSERT INTO workforce_push_send_previews
         (id, audience, sender_principal_id, sender_functions, authorized_institution_id,
          recipient_type, recipient_id, recipient_institution_id, destination, destination_masked,
          app_scope, push_registration_id, message, expires_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id`,
      [
        randomUUID(),
        audience,
        sender.principalId,
        JSON.stringify([...(sender.scopes ?? [])]),
        authorization.authorizedInstitutionId,
        audience,
        recipient,
        authorization.recipientInstitutionId,
        destination.destination,
        destination.destinationMasked,
        destination.appScope,
        destination.registrationId,
        message,
        expiresAt,
      ],
    );

    return {
      previewId: rows[0]!.id,
      audience,
      recipientType: audience,
      // The recipient id is an identifier, not content: it is what the sender typed.
      recipientId: recipient,
      destinationMasked: destination.destinationMasked,
      appScope: destination.appScope,
      message,
      authorizedInstitutionId: authorization.authorizedInstitutionId,
      recipientInstitutionId: authorization.recipientInstitutionId,
      expiresAt,
    };
  }

  // ── Confirm ──────────────────────────────────────────────────────────────────────────────

  async confirmPreview(
    audience: WorkforceAudience,
    previewId: string,
    principal: AuthorizationPrincipal | undefined,
  ): Promise<unknown> {
    const sender = this.requireSender(principal);
    this.assertCapabilityGranted(audience, sender);
    const key = this.requireUuid(previewId, 'previewId');

    return this.dataSource.transaction(async (manager) => {
      const rows: PreviewRow[] = await manager.query(
        `SELECT id, audience, sender_principal_id, sender_functions, authorized_institution_id,
                recipient_type, recipient_id, recipient_institution_id, destination,
                destination_masked, app_scope, push_registration_id, message, expires_at,
                delivery_id, privacy_redacted_at
           FROM workforce_push_send_previews
          WHERE id=$1 AND audience=$2
          FOR UPDATE`,
        [key, audience],
      );
      const row = rows[0];
      // A preview belonging to another sender is reported as absent, never as forbidden: the
      // existence of someone else's preview is not information this surface discloses.
      if (!row || row.sender_principal_id !== sender.principalId) {
        throw new NotFoundException('Notification preview not found.');
      }
      if (row.delivery_id) return this.deliveryResult(manager, row.delivery_id, true);
      if (row.privacy_redacted_at) {
        throw new ConflictException(
          'This preview was redacted during privacy erasure and cannot be sent.',
        );
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new ConflictException('This preview has expired. Create a new preview to continue.');
      }

      // ── Re-verify EVERY authorization input. A session being live proves none of these. ──
      await this.revalidate(manager, audience, row, sender);

      // ── Re-resolve the destination; a changed destination is never silently sent. ──
      const destination = await this.resolveDestination(
        audience,
        row.recipient_id,
        manager as unknown as { query<T>(sql: string, params?: unknown[]): Promise<T> },
      );
      if (
        destination.destination !== row.destination ||
        destination.registrationId !== row.push_registration_id
      ) {
        throw new ConflictException(
          'The recipient destination changed. Create a new preview before sending.',
        );
      }

      const deliveryId = await this.recordDelivery(manager, audience, row, destination);
      await manager.query(
        `UPDATE workforce_push_send_previews
            SET consumed_at = NOW(), delivery_id = $2
          WHERE id = $1 AND consumed_at IS NULL`,
        [row.id, deliveryId],
      );
      await manager.query(
        `INSERT INTO workforce_push_send_attributions
           (delivery_id, preview_id, sender_principal_id, authorized_institution_id, outcome)
         VALUES ($1,$2,$3,$4,'PENDING')`,
        [deliveryId, row.id, row.sender_principal_id, row.authorized_institution_id],
      );

      return this.deliveryResult(manager, deliveryId, false);
    });
  }

  // ── Authorization: the part that must be re-derived, not remembered ──────────────────────

  /**
   * Establishes, and returns, the institution context for a send.
   *
   * AGENT: the agent's OWN affiliation decides the institution (via the authoritative
   *   `institution_agent_affiliations`), then the sender must be assigned to it. Both ids are
   *   persisted; they must agree.
   * STAFF: the recipient's ACTIVE assignments are intersected with the sender's. The intersection
   *   is computed against the assignments as they exist NOW, and the result is persisted so a later
   *   confirm re-checks that exact institution.
   */
  private async resolveAuthorization(
    audience: WorkforceAudience,
    recipientId: string,
    sender: AuthorizationPrincipal,
    manager?: EntityManager,
  ): Promise<{ authorizedInstitutionId: string; recipientInstitutionId: string | null }> {
    const source = manager ?? this.dataSource;
    // Platform-wide reach is only ever granted by an explicit send scope, never inferred from a
    // read capability (see SendCapabilityPolicy.platformSendScope).
    const platformSendScope = this.policy[audience].platformSendScope;
    const platform = platformSendScope !== null && !!sender.scopes?.includes(platformSendScope);

    if (audience === 'AGENT') {
      const affiliation = await this.agentAffiliation(source, recipientId);
      if (!affiliation) throw new ForbiddenException('AGENT_NOT_AFFILIATED');
      if (affiliation.status !== 'ACTIVE') {
        throw new ForbiddenException(
          affiliation.status === 'SUSPENDED'
            ? 'AGENT_AFFILIATION_SUSPENDED'
            : 'AGENT_AFFILIATION_TERMINATED',
        );
      }
      // `APPROVED` is the only status that yields financial authority; SUSPENDED withdraws it while
      // leaving affiliations recorded. Treating "not CLOSED" as usable would let a suspended
      // institution authorize a send.
      const institution = await source.query<Array<{ id: string }>>(
        `SELECT id FROM financial_institutions
          WHERE id = $1 AND deleted_at IS NULL AND status = 'APPROVED' LIMIT 1`,
        [affiliation.institution_id],
      );
      if (!institution[0]) throw new ForbiddenException('AGENT_INSTITUTION_NOT_APPROVED');

      if (!platform) {
        const assigned = await source.query<unknown[]>(
          `SELECT 1 FROM workforce_institution_assignments
            WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE' LIMIT 1`,
          [sender.principalId, affiliation.institution_id],
        );
        if (!assigned.length) throw new ForbiddenException('SENDER_NOT_ASSIGNED_TO_INSTITUTION');
      }
      return {
        authorizedInstitutionId: affiliation.institution_id,
        recipientInstitutionId: affiliation.institution_id,
      };
    }

    // STAFF: intersection, never existence. An unassigned recipient is not implicitly everyone's
    // colleague, and the sender's own assignments bound the reach.
    const shared = await source.query<Array<{ institution_id: string }>>(
      `SELECT DISTINCT s.institution_id
         FROM workforce_institution_assignments s
         JOIN workforce_institution_assignments r
           ON r.institution_id = s.institution_id
          AND r.principal_id = $2
          AND r.status = 'ACTIVE'
        WHERE s.principal_id = $1 AND s.status = 'ACTIVE'
        ORDER BY s.institution_id
        LIMIT 2`,
      [sender.principalId, recipientId],
    );
    if (shared.length === 0) {
      const recipientAssigned = await source.query<unknown[]>(
        `SELECT 1 FROM workforce_institution_assignments
          WHERE principal_id=$1 AND status='ACTIVE' LIMIT 1`,
        [recipientId],
      );
      throw new ForbiddenException(
        recipientAssigned.length ? 'NO_SHARED_INSTITUTION' : 'RECIPIENT_NOT_ASSIGNED',
      );
    }
    if (shared.length > 1) {
      // Ambiguous. Never pick one: a silent choice would send under an institution the sender may
      // not have intended, which is exactly the failure the persisted context exists to prevent.
      throw new ConflictException('AMBIGUOUS_SHARED_INSTITUTION');
    }
    return {
      authorizedInstitutionId: shared[0]!.institution_id,
      recipientInstitutionId: null,
    };
  }

  /** Re-derives the authorization at confirm time and compares it with what was persisted. */
  private async revalidate(
    manager: EntityManager,
    audience: WorkforceAudience,
    row: PreviewRow,
    sender: AuthorizationPrincipal,
  ): Promise<void> {
    // 1. The function code must STILL be held. Revocation of a permission between preview and
    //    confirm is a refusal, not a formality.
    const policy = this.policy[audience];
    if (!policy.functionCode || !sender.scopes?.includes(policy.functionCode)) {
      throw new ForbiddenException('SEND_FUNCTION_REVOKED');
    }
    // 2. A read-only principal may never send, whatever they hold.
    if (sender.readOnlyPrincipal) throw new ForbiddenException('READ_ONLY_PRINCIPAL');

    // 3. The PERSISTED institution must still be authorized for both parties.
    //
    //    Deliberately not "recompute the intersection and compare": a staff recipient may hold two
    //    ACTIVE assignments, and recomputing could either produce a different single answer or an
    //    ambiguity that did not exist at preview time. Either way the honest result is a refusal,
    //    never a redirect to whichever institution currently satisfies a fresh computation. The
    //    institution is part of the authorization that was approved, so it is re-checked by
    //    identity, not re-derived.
    await this.assertPersistedContextStillAuthorized(manager, audience, row, sender);

    // 4. The function the preview recorded must still be among the sender's functions. Widening is
    //    harmless; a narrowed set means the recorded authorization no longer describes reality.
    const recorded: string[] = Array.isArray(row.sender_functions) ? row.sender_functions : [];
    if (recorded.includes(policy.functionCode) && !sender.scopes?.includes(policy.functionCode)) {
      throw new ForbiddenException('SEND_FUNCTION_REVOKED');
    }
  }

  /**
   * Re-checks the institution recorded on the preview, by identity, and CLOSES the check-then-act
   * window while doing so.
   *
   * AGENT: the agent's own affiliation must still be that institution, still ACTIVE, and the
   *   institution still APPROVED; the sender must still be assigned to it (or hold the platform
   *   function).
   * STAFF: both parties must still hold an ACTIVE assignment to THAT institution. Other shared
   *   institutions are irrelevant — they are not what was authorized.
   *
   * WHY `FOR SHARE`: re-reading under READ COMMITTED does not, on its own, prevent a governed change
   * from committing between this read and the delivery insert. A test drives that interleaving with
   * a parking trigger and observes the delivery being written after a revocation commits. Holding a
   * share lock on the exact rows this decision depends on makes the competing UPDATE wait until the
   * confirm transaction ends, so the authorization state cannot change underneath it. `LOCK:
   * SHARE` is the weakest lock that expresses "this row must not change while I rely on it" — it
   * does not block other readers, only writers, and only on these three narrow predicates.
   */
  private async assertPersistedContextStillAuthorized(
    manager: EntityManager,
    audience: WorkforceAudience,
    row: PreviewRow,
    sender: AuthorizationPrincipal,
  ): Promise<void> {
    const platformSendScope = this.policy[audience].platformSendScope;
    const platform = platformSendScope !== null && !!sender.scopes?.includes(platformSendScope);
    const institutionId = row.authorized_institution_id;

    if (audience === 'AGENT') {
      const affiliation = await this.agentAffiliation(manager, row.recipient_id, true);
      if (!affiliation) throw new ForbiddenException('AGENT_NOT_AFFILIATED');
      if (affiliation.status !== 'ACTIVE') {
        throw new ForbiddenException(
          affiliation.status === 'SUSPENDED'
            ? 'AGENT_AFFILIATION_SUSPENDED'
            : 'AGENT_AFFILIATION_TERMINATED',
        );
      }
      if (affiliation.institution_id !== institutionId) {
        throw new ConflictException('AUTHORIZATION_CONTEXT_CHANGED');
      }
      const approved = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM financial_institutions
          WHERE id=$1 AND deleted_at IS NULL AND status='APPROVED' LIMIT 1
          FOR SHARE`,
        [institutionId],
      );
      if (!approved[0]) throw new ForbiddenException('AGENT_INSTITUTION_NOT_APPROVED');
    }

    // The RECIPIENT must still be assigned to the persisted institution (for both audiences: an
    // agent's institutional membership is its affiliation, an staff principal's is its assignment).
    if (audience === 'STAFF') {
      const recipientAssigned = await manager.query<unknown[]>(
        `SELECT 1 FROM workforce_institution_assignments
          WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE' LIMIT 1
          FOR SHARE`,
        [row.recipient_id, institutionId],
      );
      if (!recipientAssigned.length) throw new ForbiddenException('RECIPIENT_NOT_ASSIGNED');
    }

    // The SENDER must still be authorized in the persisted institution.
    if (!platform) {
      const senderAssigned = await manager.query<unknown[]>(
        `SELECT 1 FROM workforce_institution_assignments
          WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE' LIMIT 1
          FOR SHARE`,
        [sender.principalId, institutionId],
      );
      if (!senderAssigned.length)
        throw new ForbiddenException('SENDER_NOT_ASSIGNED_TO_INSTITUTION');
    }
  }

  /** The agent's own affiliation row, read from the authoritative table. Null when absent. */
  private async agentAffiliation(
    source: EntityManager | DataSource,
    agentId: string,
    lock = false,
  ): Promise<{ institution_id: string; status: string } | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agentId)) {
      throw new ForbiddenException('AGENT_NOT_AFFILIATED');
    }
    const rows = await source.query<Array<{ institution_id: string; status: string }>>(
      `SELECT institution_id, status
         FROM institution_agent_affiliations
        WHERE agent_id = $1 AND status <> 'TERMINATED'
        ORDER BY effective_from DESC
        LIMIT 2${lock ? ' FOR SHARE' : ''}`,
      [agentId],
    );
    if (rows.length === 0) return null;
    if (rows.length > 1) throw new ConflictException('AGENT_AFFILIATION_CONFLICTING');
    return rows[0]!;
  }

  // ── Destination ──────────────────────────────────────────────────────────────────────────

  private async resolveDestination(
    audience: WorkforceAudience,
    recipientId: string,
    manager?: { query<T>(sql: string, params?: unknown[]): Promise<T> },
  ): Promise<{
    destination: string;
    destinationMasked: string;
    appScope: 'AGENT_ANDROID' | 'STAFF_WEB';
    registrationId: string;
  }> {
    const resolved = await this.resolver.resolve(
      audience,
      recipientId,
      'PUSH',
      manager as never,
      null,
    );
    if (!resolved.destination || !resolved.contactMethodId) {
      throw new ConflictException(
        `RECIPIENT_NOT_DELIVERABLE:${resolved.reason ?? 'DESTINATION_UNAVAILABLE'}`,
      );
    }
    const appScope = resolved.pushRegistration?.appScope;
    if (appScope !== 'AGENT_ANDROID' && appScope !== 'STAFF_WEB') {
      throw new ConflictException('RECIPIENT_NOT_DELIVERABLE:APP_SCOPE_UNRESOLVED');
    }
    if (appScope !== (audience === 'AGENT' ? 'AGENT_ANDROID' : 'STAFF_WEB')) {
      throw new ConflictException('RECIPIENT_NOT_DELIVERABLE:APP_SCOPE_MISMATCH');
    }
    return {
      destination: resolved.destination,
      destinationMasked: `****${resolved.destination.slice(-4)}`,
      appScope,
      registrationId: resolved.contactMethodId,
    };
  }

  private async recordDelivery(
    manager: EntityManager,
    audience: WorkforceAudience,
    row: PreviewRow,
    destination: { destination: string },
  ): Promise<string> {
    const eventType = 'workforce.push_message';
    const eventKey = `workforce-push-message:${row.id}`;
    const inserted: Array<{ id: string }> = await manager.query(
      `INSERT INTO notification_deliveries
         (event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
          channel, destination, payload, message, status, attempts, simulated_delivery,
          correlation_id, causation_id, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'PUSH',$7,$11::jsonb,$8,'PENDING',0,false,$9,$10,NOW(),NOW())
       ON CONFLICT (event_key, recipient_id, channel) DO NOTHING
       RETURNING id`,
      [
        eventType,
        eventKey,
        audience,
        // `aggregate_id` is a UUID column, but a staff principal id is VARCHAR(160). The delivery's
        // addressing lives in `recipient_id` (text); the aggregate is optional correlation, so a
        // non-UUID recipient is recorded as a null aggregate rather than coerced or truncated.
        UUID_AGGREGATE_PATTERN.test(row.recipient_id) ? row.recipient_id : null,
        audience,
        row.recipient_id,
        destination.destination,
        row.message,
        row.id,
        row.id,
        // The authorization context travels WITH the delivery so dispatch can judge eligibility
        // against the institution that was actually authorized. Persisting it here is what makes
        // "revalidate against the persisted institution" possible at dispatch without re-deriving
        // an intersection.
        JSON.stringify({
          workforceAuthorization: {
            authorizedInstitutionId: row.authorized_institution_id,
            // The EXACT capability. Dispatch re-checks this function code rather than trusting
            // that some active role still exists. Derived from the audience at confirmation time,
            // so it is a recorded fact about this message, not a value re-derived later.
            capabilityCode: this.policy[audience].functionCode,
          },
        }),
      ],
    );
    const deliveryId = inserted[0]?.id;
    if (!deliveryId) throw new ConflictException('Delivery already recorded for this preview.');
    return deliveryId;
  }

  private async deliveryResult(
    manager: EntityManager,
    deliveryId: string,
    alreadyConfirmed: boolean,
  ): Promise<unknown> {
    const rows: Array<{ status: string; last_error: string | null }> = await manager.query(
      `SELECT status, last_error FROM notification_deliveries WHERE id = $1`,
      [deliveryId],
    );
    return {
      deliveryId,
      alreadyConfirmed,
      status: rows[0]?.status ?? 'PENDING',
      suppressionReason: rows[0]?.last_error ?? null,
    };
  }

  // ── Guards and parsing ───────────────────────────────────────────────────────────────────

  private requireSender(principal: AuthorizationPrincipal | undefined): AuthorizationPrincipal {
    if (!principal) throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    return principal;
  }

  /**
   * With no function code configured the capability is NOT GRANTED, and the surface is closed to
   * everyone including PRIVILEGED. Principal type is never sufficient on its own.
   */
  private assertCapabilityGranted(
    audience: WorkforceAudience,
    sender: AuthorizationPrincipal,
  ): void {
    const policy = this.policy[audience];
    if (!policy.functionCode) throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    if (!policy.allowedPrincipalTypes.includes(sender.type)) {
      throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    }
    if (sender.readOnlyPrincipal) throw new ForbiddenException('READ_ONLY_PRINCIPAL');
    if (!sender.scopes?.includes(policy.functionCode)) {
      throw new ForbiddenException('SEND_CAPABILITY_NOT_GRANTED');
    }
  }

  private validateMessage(value: unknown): string {
    if (typeof value !== 'string') throw new ConflictException('MESSAGE_REQUIRED');
    const trimmed = value.trim();
    if (trimmed.length < MESSAGE_MIN || trimmed.length > MESSAGE_MAX) {
      throw new ConflictException('MESSAGE_LENGTH');
    }
    // Control characters would let content impersonate a system line or break the lock-screen
    // rendering contract the payload builder assumes. Checked with a codepoint loop rather than a
    // control-character regex so the check is explicit about exactly which ranges are refused.
    for (const char of trimmed) {
      const code = char.codePointAt(0) ?? 0;
      const isControl =
        (code >= 0x00 && code <= 0x08) ||
        (code >= 0x0b && code <= 0x0c) ||
        (code >= 0x0e && code <= 0x1f) ||
        code === 0x7f;
      if (isControl) throw new ConflictException('MESSAGE_CHARACTERS');
    }
    return trimmed;
  }

  private requireRecipientId(value: string): string {
    if (typeof value !== 'string' || value.length < 1 || value.length > 160) {
      throw new ConflictException('RECIPIENT_ID_INVALID');
    }
    return value;
  }

  private requireUuid(value: string, name: string): string {
    if (
      typeof value !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ) {
      throw new NotFoundException(`${name} not found.`);
    }
    return value;
  }
}

interface PreviewRow {
  id: string;
  audience: string;
  sender_principal_id: string;
  sender_functions: string[] | null;
  authorized_institution_id: string;
  recipient_type: string;
  recipient_id: string;
  recipient_institution_id: string | null;
  destination: string;
  destination_masked: string;
  app_scope: string;
  push_registration_id: string | null;
  message: string;
  expires_at: Date;
  delivery_id: string | null;
  privacy_redacted_at: Date | null;
}
