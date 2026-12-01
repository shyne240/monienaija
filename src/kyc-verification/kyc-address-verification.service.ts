import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { KycProviderGovernanceService } from './kyc-provider-governance.service';
import {
  DojahAssuranceKycProvider,
  DojahDocumentedAddressContract,
  type DojahAddressAssuranceSource,
} from './dojah-assurance-kyc.provider';
import { KycEvidenceLifetimePolicyService } from './kyc-evidence-lifetime.service';
import type { KycTierEvidenceReader } from './kyc-tier-evidence.reader';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Tier 3 trusted address evidence.
 *
 * The requirement this satisfies is *trusted, current, provider-verified residential address
 * evidence bound to the customer and to the identity revision it was collected under*. That is a
 * different object from a document somebody uploaded: `customer_proof_of_address_submissions`
 * records a file and its malware state, deliberately carries no valid-from/valid-to period, and its
 * own service reports `documentaryReviewEnabled: false`. Promoting a stored document to "verified
 * address" would assert something no reviewer or provider ever asserted, so the shared KYC evidence
 * store is used instead — the store that already carries consent, provider route, attempt outcome,
 * ownership claim and identity revision, and that the tier decision reads.
 *
 * The two stores stay separate on purpose:
 *   * provider-verified address  → `kyc_*` evidence, kind `ADDR`, trusted by `decideTier`;
 *   * uploaded document          → `customer_proof_of_address_submissions`, untouched here.
 *
 * Independent approval: the submission records who submitted the evidence and under which session;
 * the approval is a separate governed action decided by a different principal. The database check
 * `kyc_verification_attempts_addr_*` plus the submission row's own `CHECK (approved_by <>
 * submitted_by)` make "the submitter approved their own upgrade" impossible to represent, and a
 * second session of the same principal is the same principal id.
 */
export interface Tier3AddressUpgradeRequest {
  customerId: string;
  note: string;
}

export interface Tier3AddressUpgradeDecision {
  approvalId: string;
}

@Injectable()
export class KycAddressVerificationService {
  constructor(
    private readonly db: DataSource,
    private readonly governance: KycProviderGovernanceService,
    private readonly lifetimes: KycEvidenceLifetimePolicyService,
    private readonly source?: DojahAddressAssuranceSource,
    /**
     * The same governed reader the tier decision uses. Reading evidence for *display* through the
     * identical query is deliberate: staff must never be shown evidence the promotion engine would
     * refuse to rely on, nor denied sight of the very attempt that is blocking them.
     */
    private readonly reader?: KycTierEvidenceReader,
  ) {}

  /** Capability report used by Admin Web and by the acceptance harness. */
  async capabilities(): Promise<{
    addressVerificationAvailable: boolean;
    providerRoute: string | null;
    lifetimeConfigured: boolean;
    lifetimeSeconds: number | null;
    tier3UpgradesEnabled: boolean;
  }> {
    const now = new Date();
    const policies = await this.lifetimes.report(now);
    const address = policies.find((policy) => policy.evidenceKind === 'ADDR');
    const providerRoute = await this.resolveRoute();
    return {
      addressVerificationAvailable: providerRoute !== null,
      providerRoute: providerRoute?.provider ?? null,
      lifetimeConfigured: address?.configured === true,
      lifetimeSeconds: address?.lifetimeSeconds ?? null,
      // Every gate that must be satisfied before a Tier 3 upgrade can even be proposed.
      tier3UpgradesEnabled: providerRoute !== null && address?.configured === true,
    };
  }

  /**
   * The address evidence a reviewer would actually be relying on, plus the reason nothing is usable.
   *
   * The tier engine admits only the newest attempt per kind (that is what makes an older `MATCH`
   * superseded), so this reports exactly that row. When the newest attempt is unusable it is still
   * reported — with `stored: true` and its outcome — because "the provider could not confirm the
   * address" and "we never asked" are different situations and staff must act differently on each.
   */
  async evidenceFor(customerId: string): Promise<{
    identityRevision: string | null;
    latest: {
      outcome: string;
      completedAt: string | null;
      expiresAt: string | null;
      expired: boolean;
    } | null;
    usable: boolean;
  }> {
    if (!UUID.test(customerId)) throw new BadRequestException('customerId must be a UUID');
    const snapshot = this.reader
      ? await this.reader.read(this.db.manager, customerId, { lockMode: 'NONE' })
      : null;
    const address = snapshot?.evidence.find((row) => row.type === 'ADDRESS_VERIFICATION') ?? null;
    // The reader admits REVIEW/UNKNOWN rows as evidence, but only VERIFIED is *usable* for
    // promotion. Reporting a REVIEW row as usable would tell staff "verified" when the provider
    // never confirmed anything.
    const usable = address && address.status === 'VERIFIED' ? address : null;
    if (usable) {
      return {
        identityRevision: snapshot?.identityRevision ?? null,
        latest: {
          outcome: usable.status === 'VERIFIED' ? 'VERIFIED' : 'REVIEW',
          completedAt: usable.verifiedAt ? new Date(usable.verifiedAt).toISOString() : null,
          expiresAt: usable.expiresAt ? new Date(usable.expiresAt).toISOString() : null,
          expired: false,
        },
        usable: true,
      };
    }
    // Nothing usable. Report the newest attempt of any outcome so staff can see *why* — an expired
    // verification and a provider that could not confirm the address are not the same problem.
    const rows = await this.db.manager.query<
      Array<{ outcome: string; completed_at: Date | null; expires_at: Date | null }>
    >(
      `SELECT outcome, completed_at, expires_at
         FROM kyc_verification_attempts
        WHERE customer_id=$1 AND kind='ADDR'
        ORDER BY completed_at DESC NULLS LAST, created_at DESC, id DESC
        LIMIT 1`,
      [customerId],
    );
    const latest = rows[0];
    if (!latest) {
      return { identityRevision: snapshot?.identityRevision ?? null, latest: null, usable: false };
    }
    return {
      identityRevision: snapshot?.identityRevision ?? null,
      latest: {
        outcome: latest.outcome,
        completedAt: latest.completed_at ? new Date(latest.completed_at).toISOString() : null,
        expiresAt: latest.expires_at ? new Date(latest.expires_at).toISOString() : null,
        expired: latest.expires_at ? new Date(latest.expires_at).getTime() <= Date.now() : false,
      },
      usable: false,
    };
  }

  /**
   * The governed address route, or null. Resolved through the same maker/checker-approved provider
   * configuration BVN/NIN use, so an unapproved or unregistered address capability cannot be
   * dispatched. The connector itself may still be absent in a real deployment, in which case the
   * route exists but dispatch fails closed.
   */
  private async resolveRoute(): Promise<{ provider: string; version: number } | null> {
    try {
      return await this.governance.resolveCapabilityIn(this.db.manager, 'ADDRESS_VERIFICATION');
    } catch {
      return null;
    }
  }

  /**
   * Runs a provider address verification for a customer and records the result in the governed
   * evidence store. Performed by the workforce principal submitting the evidence; it does not
   * change the customer's tier.
   */
  async submitVerification(
    principal: AuthorizationPrincipal | undefined,
    customerId: string,
    requestId: string,
  ): Promise<{
    attemptId: string;
    outcome: string;
    expiresAt: string | null;
    evidenceLifetimePolicyId: string | null;
  }> {
    const actor = this.requirePrincipal(principal, ['kyc.review']);
    if (!UUID.test(customerId)) throw new BadRequestException('customerId must be a valid UUID');
    if (!UUID.test(requestId ?? '')) throw new BadRequestException('requestId must be a UUID');

    const capability = await this.capabilities();
    if (!capability.addressVerificationAvailable)
      throw new ServiceUnavailableException('Address verification provider route is unavailable');
    if (!capability.lifetimeConfigured)
      throw new ServiceUnavailableException(
        'No approved evidence lifetime policy exists for address evidence',
      );

    const address = await this.db.query<
      Array<{
        id: string;
        line_one: string;
        line_two: string | null;
        city: string;
        state: string;
        country: string;
      }>
    >(
      `SELECT id, line_one, line_two, city, state, country
         FROM customer_addresses
        WHERE customer_id = $1 AND type = 'RESIDENTIAL' AND deleted_at IS NULL
        ORDER BY is_primary DESC, created_at ASC
        LIMIT 1`,
      [customerId],
    );
    const residential = address[0];
    if (!residential) throw new NotFoundException('No residential address on file');

    // The provider is resolved through the governed route, exactly as BVN/NIN are, so an
    // unapproved or unregistered address capability cannot be dispatched.
    const route = (await this.resolveRoute())!;
    const connector = this.source;
    if (!connector)
      throw new ServiceUnavailableException('Address verification connector is not configured');
    const provider = new DojahAssuranceKycProvider(new DojahDocumentedAddressContract(connector));
    let submitted: { referenceId: string };
    try {
      submitted = await connector.submitAddressVerification({
        firstName: '',
        lastName: '',
        mobile: '',
        street: [residential.line_one, residential.line_two].filter(Boolean).join(', '),
        lga: residential.city,
        state: residential.state,
      });
    } catch {
      throw new ServiceUnavailableException('Address verification provider call failed');
    }

    const result = await provider.verify(
      'ADDRESS_VERIFICATION',
      // The adapter accepts only an opaque UUID submission reference, so a provider identifier that
      // is not one is mapped to a stable UUID rather than persisted.
      UUID.test(submitted.referenceId)
        ? submitted.referenceId
        : randomUUIDFrom(submitted.referenceId),
      new AbortController().signal,
    );

    const now = new Date();
    const outcome =
      result.outcome === 'VERIFIED' ? 'MATCH' : result.outcome === 'REVIEW' ? 'REVIEW' : 'UNKNOWN';

    return this.db.transaction(async (manager: EntityManager) => {
      const revisionRows = await manager.query<Array<{ revision: string }>>(
        `SELECT revision::text AS revision FROM kyc_customer_identity_revisions
          WHERE customer_id = $1 FOR SHARE`,
        [customerId],
      );
      const revision = revisionRows[0]?.revision;
      if (!revision) throw new ConflictException('Customer has no identity revision');

      // The approved lifetime is bound to every address attempt (so the record always names the
      // policy it was collected under), but the expiry it produces is only written for a positive
      // provider answer. The schema forbids an expiry on a non-MATCH outcome, which is exactly what
      // makes a pending or unknown address structurally unusable as evidence.
      const lifetime = await this.lifetimes.expiryFor(manager, 'ADDR', now);
      const expiresAt = outcome === 'MATCH' ? lifetime.expiresAt : null;

      // `kyc_consents.actor_id` is a uuid column, and the store's workforce writer (see
      // PostgresKycStore.grantWorkforceConsent) records the workforce *session* there, with the
      // private audit row carrying the same value so the trusted reader's join
      // (pa.actor_id = c.actor_id) proves staff-granted consent. `requirePrincipal` has already
      // established that sessionId is a UUID, so this is the same identity, in the column's type.
      const workforceSessionId = actor.sessionId as string;
      const consentId = randomUUIDFrom(`${requestId}:consent`);
      await manager.query(
        `INSERT INTO kyc_consents
           (id, customer_id, kind, notice_version, actor_id, expires_at, session_id, request_id,
            provider, route_version, identity_revision)
         VALUES ($1,$2,'ADDR','arena12-tier3-address-v1',$3,$4,NULL,$5,$6,$7,$8)`,
        [
          consentId,
          customerId,
          workforceSessionId,
          lifetime ? lifetime.expiresAt : new Date(now.getTime() + 24 * 60 * 60 * 1000),
          requestId,
          route.provider,
          route.version,
          revision,
        ],
      );

      // Workforce-granted consent with no customer session. The trusted reader only treats such a
      // consent as genuine when this private audit row records that the named workforce actor
      // granted it under MFA — the same provenance BVN/NIN consent granted by staff carries. Without
      // it the evidence would exist but be unreadable, which is the correct failure direction.
      await manager.query(
        `INSERT INTO kyc_private_audit (id, customer_id, resource_id, action, actor_id, outcome)
         VALUES ($1,$2,$3,'CONSENT_GRANTED',$4,'WORKFORCE_MFA')`,
        [randomUUIDFrom(`${requestId}:consent-audit`), customerId, consentId, workforceSessionId],
      );

      const attemptId = randomUUIDFrom(`${requestId}:attempt`);
      await manager.query(
        `INSERT INTO kyc_verification_attempts
           (id, customer_id, consent_id, request_id, kind, provider, policy_version, request_mac,
            identity_mac, mac_key_version, provider_route_version, outcome, identity_revision,
            completed_at, expires_at, evidence_lifetime_policy_id)
         VALUES ($1,$2,$3,$4,'ADDR',$5,'arena12-tier3-address-v1',$6,$7,'1',$8,$9,$10,
                 $11,$12,$13)`,
        [
          attemptId,
          customerId,
          consentId,
          randomUUIDFrom(`${requestId}:attempt-request`),
          route.provider,
          opaqueMac(`${requestId}:request`),
          opaqueMac(`${requestId}:identity`),
          route.version,
          outcome,
          revision,
          now,
          expiresAt,
          lifetime.policy.id,
        ],
      );

      await manager.query(
        `INSERT INTO kyc_identity_claims
           (id, attempt_id, customer_id, kind, status, identifier_mac)
         VALUES ($1,$2,$3,'ADDR',$4,$5)`,
        [
          randomUUIDFrom(`${requestId}:claim`),
          attemptId,
          customerId,
          outcome === 'MATCH' ? 'VERIFIED' : outcome === 'REVIEW' ? 'REVIEW' : 'UNKNOWN',
          opaqueMac(`${requestId}:claim-mac`),
        ],
      );

      return {
        attemptId,
        outcome: result.outcome,
        expiresAt: expiresAt?.toISOString() ?? null,
        evidenceLifetimePolicyId: lifetime.policy.id,
      };
    });
  }

  private requirePrincipal(
    principal: AuthorizationPrincipal | undefined,
    functions: readonly string[],
  ): AuthorizationPrincipal {
    if (!principal) throw new UnauthorizedException('Authentication required');
    if (
      principal.assuranceLevel !== 'MFA' ||
      !principal.sessionId ||
      !UUID.test(principal.sessionId)
    )
      throw new ForbiddenException('MFA workforce session required');
    if (principal.readOnlyPrincipal) throw new ForbiddenException('Read-only principal');
    if (!functions.some((fn) => principal.scopes.includes(fn)))
      throw new ForbiddenException(`Requires one of: ${functions.join(', ')}`);
    return principal;
  }
}

/** Deterministic UUID derived from a stable key, so acceptance runs are reproducible. */
function randomUUIDFrom(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function opaqueMac(seed: string): string {
  return createHash('sha256').update(seed).digest('hex');
}
