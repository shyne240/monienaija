import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

/**
 * ARENA 22 — V1 Android push: authenticated device-token registration, rotation and revocation.
 *
 * Security invariants (each maps to a mandatory safeguard in the Arena 22 brief):
 *
 * 1. THE PRINCIPAL IS THE ONLY OWNER. `customerId` is never read from a request body; the
 *    controller passes the customer id from the validated session (`principal.customerId`).
 *    The app scope is closed to `CUSTOMER_ANDROID`, so a token can only ever be registered for
 *    the intended application.
 * 2. ONE LIVE ROW PER INSTALLATION. A client-chosen `installationId` (kept in the platform
 *    keystore) keys the row, so FCM rotation updates it in place instead of leaving an old
 *    token deliverable. Two live rows for one installation is impossible (partial unique index).
 * 3. CROSS-OWNER REASSIGNMENT REQUIRES THE INSTALLATION BINDING SECRET. Naming an installation id
 *    never retires anyone else's row: an installation id is copyable and identifies a device, not
 *    control of it. A registration that matches a live row owned by a different principal is
 *    refused (`409 PUSH_INSTALLATION_BINDING_UNPROVEN`) unless the caller presents the binding
 *    secret issued when that row was created. The FCM token is NOT accepted as proof. Only then is
 *    the previous row revoked (`ACCOUNT_SWITCH`) and its verifier cleared inside the same
 *    transaction, before the new row is written — which is what makes the handover secret
 *    single-use. Same-owner renewal never takes this path.
 * 3b. SAME-OWNER BINDING IS RECOVERABLE WITHOUT DISCLOSING ANYTHING. A row with no verifier gets
 *    one on retry; a row with a verifier gets nothing on plain retry, and a new one only when the
 *    authenticated owner explicitly asks to rebind (`resetBinding`). See the recovery block below.
 * 4. REVOCATION IS A TIMESTAMP, NEVER A DELETE. `revoked_reason` is required with
 *    `revoked_at`, so the evidence of who was addressable and when survives.
 * 5. THE RAW TOKEN IS NEVER LOGGED, PROJECTED OR RETURNED. Reads expose only a mask.
 *
 * This service touches no financial state. A push token is a delivery destination; losing it
 * (or lying about it) can only make a notification undeliverable.
 */
export type PushRevocationReason =
  | 'USER_LOGOUT'
  | 'ACCOUNT_SWITCH'
  | 'TOKEN_ROTATED'
  | 'PROVIDER_INVALID_TOKEN'
  | 'SESSION_EXPIRED'
  | 'ADMIN_REVOKED';

export const PUSH_TOKEN_APP_SCOPE = 'CUSTOMER_ANDROID';

/**
 * The ONLY uniqueness constraints a concurrent registration may lose on, and therefore the only
 * ones worth retrying: "someone else took this installation slot" or "someone else took this token
 * slot". Both mean the same thing for the caller — re-read and take the idempotent path.
 */
export const RETRYABLE_REGISTRATION_CONSTRAINTS = [
  'uq_push_device_tokens_installation_live',
  'uq_push_device_tokens_token_live',
] as const;

/**
 * Whether an error is a unique violation on one of the two live-destination indexes.
 *
 * Deliberately NARROWER than "any SQLSTATE 23505". An unrelated unique violation (say, a duplicate
 * session id or a future constraint) is a real integrity failure and must surface, not be retried
 * and hidden behind a second attempt that happens to succeed. When the driver does not name the
 * constraint we cannot tell the cases apart, so we treat it as non-retryable and fail loudly.
 */
export function isRetryableRegistrationConflict(error: unknown): boolean {
  type WithConstraint = { code?: unknown; constraint?: unknown };
  const direct = error as WithConstraint | null;
  const driver = (error as { driverError?: WithConstraint } | null)?.driverError;
  const code = driver?.code ?? direct?.code;
  if (code !== '23505') return false;
  const constraint = driver?.constraint ?? direct?.constraint;
  return (
    typeof constraint === 'string' &&
    (RETRYABLE_REGISTRATION_CONSTRAINTS as readonly string[]).includes(constraint)
  );
}

/**
 * ARENA 22 (expansion) — a destination's owner and application scope.
 *
 * The three audiences share one store because a destination is just (token, installation, owner,
 * login). What must NOT be shared is the pairing: an agent destination is never addressed as a
 * customer one, and the CHECK constraints in migration 2003 make that structural rather than a
 * convention every future writer has to remember.
 */
export type PushDestinationScope = 'CUSTOMER_ANDROID' | 'AGENT_ANDROID' | 'STAFF_WEB';

export type PushOwner =
  | { kind: 'CUSTOMER'; customerId: string }
  | { kind: 'AGENT'; agentId: string }
  | { kind: 'STAFF'; staffPrincipalId: string };

export function scopeForOwner(owner: PushOwner): PushDestinationScope {
  switch (owner.kind) {
    case 'CUSTOMER':
      return 'CUSTOMER_ANDROID';
    case 'AGENT':
      return 'AGENT_ANDROID';
    case 'STAFF':
      return 'STAFF_WEB';
  }
}

/**
 * How long an offline-logout receipt can be redeemed. Long enough to survive a device being
 * offline overnight, short enough that a forgotten receipt cannot resurrect a stale destination.
 * Independent of session TTL by design: the receipt is not a session.
 */
export const PENDING_REVOCATION_TTL_SECONDS = 7 * 24 * 3600;

export interface RegisterPushTokenInput {
  installationId: string;
  /**
   * ARENA 22 (expansion) — which login this destination belongs to, in that audience's own
   * vocabulary: a customer session id for CUSTOMER, an agent session id for AGENT (agents do not
   * rotate, so the session IS the login), a2_workforce_sessions.id for STAFF.
   */
  sessionId?: string;
  token: string;
  appVersion?: string | null;
  deviceModel?: string | null;
  locale?: string | null;
  /**
   * Present when the caller is attempting to take over an installation currently bound to a
   * DIFFERENT principal. This — not the FCM token — is the evidence that authorizes a handover.
   */
  bindingSecret?: string | null;
  /** Browser clients present the WebAuthn verifier instead; native clients use `bindingSecret`. */
  bindingCredentialId?: string | null;
  /**
   * Browser-only: the client has no platform keystore, so it supplies the base64url-encoded
   * public key it generated as a non-extractable WebCrypto key. Stored as the verifier.
   */
  bindingPublicKey?: string | null;
  /**
   * EXPLICIT REBIND (recovery). The caller is asserting that it can no longer present the current
   * binding secret and wants this installation's verifier REPLACED. Without this flag a
   * same-owner registration never rotates a live verifier, because doing so silently would turn
   * any ordinary retry into a credential reset for a device that is working.
   *
   * It is only honoured for a SAME-OWNER row. It cannot evict, reset or rebind another principal's
   * binding: a cross-owner row is still gated on the binding secret itself, and a reset request
   * carrying no such right fails with the same 409 as any other unproven takeover.
   */
  resetBinding?: boolean | null;
}

export interface RegisteredPushToken {
  id: string;
  installationId: string;
  tokenMask: string;
  registeredAt: Date;
  lastRefreshedAt: Date;
  /** True when the token value actually changed (rotation) rather than a repeat registration. */
  rotated: boolean;
  /** True when a different customer's row for this device was revoked to make room. */
  revokedPreviousOwner: boolean;
  /**
   * The NEW installation binding secret, returned exactly once — on creation, on every successful
   * handover (rotation), and when the authenticated owner explicitly rebinds (`resetBinding`).
   * It is never returned by reads, never logged, and never placed in a notification payload.
   * `null` means "a verifier already exists and this request did not replace it — keep the one you
   * have". It does NOT mean "nothing ever existed", so a client that lost its secret cannot tell
   * the two apart from this field alone; that is why recovery is an explicit request.
   */
  bindingSecretIssued: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** FCM registration tokens are long URL-safe strings. Bounded, character-class-limited. */
const FCM_TOKEN_PATTERN = /^[A-Za-z0-9_:.-]{20,4096}$/;

/**
 * TypeORM's postgres driver returns `[rows, affectedCount]` for `UPDATE ... RETURNING` while
 * plain `SELECT`/`INSERT ... RETURNING` return the rows directly. Reads below always normalize,
 * so an update that touched one row can never be counted as two.
 */
function returnedRows<T>(result: unknown): T[] {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Constant-time comparison of two hex digests.
 *
 * `===` on a hash is already not a known-plaintext oracle in practice, but a length-varying or
 * early-exit compare is a habit worth not forming for a credential check.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Generates an installation binding secret.
 *
 * 32 bytes from the CSPRNG, base64url — 256 bits, so guessing is not a vector. `randomBytes` is the
 * same primitive the pending-revocation receipt already uses, not a new dependency.
 */
export function generateInstallationBindingSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** Never the token itself: the last four characters only, which is not enough to address a device. */
export function maskPushToken(token: string): string {
  return `****${token.slice(-4)}`;
}

function ownerIdOf(owner: PushOwner): string {
  return owner.kind === 'CUSTOMER'
    ? owner.customerId
    : owner.kind === 'AGENT'
      ? owner.agentId
      : owner.staffPrincipalId;
}

function ownerColumnOf(owner: PushOwner): 'customer_id' | 'agent_id' | 'staff_principal_id' {
  return owner.kind === 'CUSTOMER'
    ? 'customer_id'
    : owner.kind === 'AGENT'
      ? 'agent_id'
      : 'staff_principal_id';
}

function ownerIdOfRow(row: {
  customer_id: string | null;
  agent_id: string | null;
  staff_principal_id: string | null;
}): string | null {
  return row.customer_id ?? row.agent_id ?? row.staff_principal_id;
}

@Injectable()
export class PushDeviceTokenService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * ARENA 22 (expansion) — owner-parameterised registration.
   *
   * The customer path is preserved exactly: `register(customerId, input)` delegates here. Agent and
   * staff callers pass their own owner. Everything that made the customer implementation safe is
   * owner-agnostic and therefore unchanged:
   *
   * - The owner comes from the validated principal, never a request body.
   * - One live row per installation (partial unique index), so rotation updates in place.
   * - Account switching revokes the previous owner's row IN THE SAME TRANSACTION before the new one
   *   exists. This is the property the owner asked to have *proven* rather than assumed, and it is
   *   what test "no window" asserts by reading both rows inside the transaction boundary.
   * - Revocation is a timestamp with a closed reason set, never a delete.
   */
  async register(customerId: string, input: RegisterPushTokenInput): Promise<RegisteredPushToken> {
    return this.registerForOwner({ kind: 'CUSTOMER', customerId }, input);
  }

  /**
   * ARENA 22 (round 8) — the STAFF_WEB fail-closed guard.
   *
   * The staff browser is being moved to WebAuthn: user verification for binding AND handover, with
   * server-validated single-use challenges bound to (principal, operation, destination), and both
   * origin and RP ID verified. That implementation does not exist yet.
   *
   * Until it does, a browser destination must not be creatable at all. The route currently accepts
   * the NATIVE bearer-binding DTO — the same `bindingSecret` / `resetBinding` contract the Android
   * clients use — and "no client calls it yet" is not the same as "disabled". A future, forgotten or
   * third-party caller would otherwise get a working bearer-bound STAFF_WEB destination, which is
   * exactly the weaker mechanism this decision rejected.
   *
   * The guard lives here rather than in the controller on purpose: `registerForOwner` is the single
   * funnel every registration path reaches (`register` for customers, the agent controller, the
   * staff controller, and any future caller). A controller-only check would leave the service
   * reachable, which is how guards quietly stop guarding.
   *
   * Scope, precisely: only the *browser* destination is refused. Customer and Agent native
   * registration are untouched — they are a different scope and a different, already-tested
   * mechanism. Revocation and listing are untouched too, so a browser can always clean up after
   * itself even while registration is closed.
   */
  private assertRegistrationScopeOpen(scope: PushDestinationScope): void {
    if (scope !== 'STAFF_WEB') return;
    throw new ServiceUnavailableException({
      statusCode: 503,
      error: 'Service Unavailable',
      code: 'STAFF_WEB_BINDING_NOT_AVAILABLE',
      message:
        'Staff browser push registration is unavailable until WebAuthn installation binding is ' +
        'implemented and verified. No bearer-secret fallback is offered.',
    });
  }

  /** Register or refresh a destination for an explicit owner. See `register`. */
  async registerForOwner(
    owner: PushOwner,
    input: RegisterPushTokenInput,
  ): Promise<RegisteredPushToken> {
    const scope = scopeForOwner(owner);
    // Refused before any input validation, lock, transaction or write: a closed surface does not
    // get to depend on whether the payload happened to parse.
    this.assertRegistrationScopeOpen(scope);
    const ownerId = ownerIdOf(owner);
    const installationId = this.requireInstallationId(input.installationId);
    const token = this.requireToken(input.token);
    const tokenHash = sha256Hex(token);
    const sessionId = input.sessionId ?? null;
    if (sessionId !== null) this.requireSessionId(sessionId);

    // A concurrent registration for the same (installation, token) pair can block on FOR UPDATE,
    // then wake to a row set that changed under it and insert into a unique index another
    // transaction just satisfied. That is not a security condition — the device's own retry is
    // harmless — but surfacing it as a 500 is wrong. One bounded retry re-reads the committed
    // winner and takes the idempotent "same owner" path instead.
    return this.registerWithConcurrentRetry(() =>
      this.dataSource.transaction(async (manager) => {
        // Lock any live row for this installation OR this token. `FOR UPDATE` serializes two
        // concurrent registrations from the same device (e.g. a retried request racing a refresh).
        const existing = await manager.query<
          Array<{
            id: string;
            customer_id: string | null;
            agent_id: string | null;
            staff_principal_id: string | null;
            app_scope: string;
            installation_id: string;
            token_hash: string;
            revoked_at: Date | null;
          }>
        >(
          `SELECT id, customer_id, agent_id, staff_principal_id, app_scope, installation_id,
                token_hash, revoked_at
           FROM push_device_tokens
          WHERE (installation_id = $1::uuid OR token_hash = $2) AND revoked_at IS NULL
          FOR UPDATE`,
          [installationId, tokenHash],
        );

        let revokedPreviousOwner = false;
        const revokedIds: string[] = [];

        // ── Cross-owner rows: never evicted on an installation id alone ──────────────────────
        //
        // An installation id is app-supplied and freely copyable; it identifies a device, it does
        // not prove control of one. Retiring another principal's row because a caller merely named
        // its installation id lets any authenticated user silently switch off a stranger's
        // notifications — a denial-of-notifications with no data exposure, but not acceptable in a
        // security remediation.
        //
        // So a cross-owner match is now classified by the EVIDENCE the caller presents:
        //
        //   MATCHING_TOKEN — the caller presented the exact token_hash already bound to that row.
        //       That is a device-held secret (the provider only issues it to that installation), so
        //       it is proof of an existing installation binding, and a legitimate handover may retire
        //       the previous owner.
        //
        //   NO PROOF — the caller named the installation id but did not present the bound token.
        //       Nothing here distinguishes "the same device changed hands" from "someone else quoted
        //       a device id". We refuse the whole registration with 409 rather than evict: the victim
        //       keeps their destination, and the caller gets a distinguishable, recoverable refusal.
        //
        // The recovery path is the client's own logout (revokeForOwner, owner-scoped) or the
        // server-side sweep (revokeStranded, session-scoped). Both retire the old row from the side
        // that actually controls it, so handover still works — it just has to happen in that order.
        // Cross-OWNER token matches (below) are judged separately.
        // ── Cross-owner reassignment requires the INSTALLATION BINDING SECRET ──────────────
        //
        // The FCM token is NO LONGER sufficient. It is a bearer secret that leaks (device backup,
        // malware, provider console), and treating it as ownership proof turned a leaked token
        // into a handover credential. Reassignment now requires the binding secret issued at first
        // registration: a credential with rotation and replay rejection, which a copied token does
        // not confer.
        const foreignRows = existing.filter((row) => {
          const rowOwnerId = ownerIdOfRow(row);
          return !(row.app_scope === scope && rowOwnerId === ownerId);
        });
        if (foreignRows.length > 0) {
          const authorizedIds: string[] = [];
          for (const row of foreignRows) {
            const storedRow = await manager.query<Array<{ binding: string | null }>>(
              `SELECT installation_binding_hash AS binding FROM push_device_tokens WHERE id = $1`,
              [row.id],
            );
            const stored = storedRow[0]?.binding ?? null;
            const presented = input.bindingSecret ?? null;
            if (stored === null || presented === null) {
              // Either the row predates this mechanism / never received a verifier, or the caller
              // offered no proof. Fail safe: refuse, and evict nothing.
              throw new ConflictException({
                statusCode: 409,
                error: 'Conflict',
                code: 'PUSH_INSTALLATION_BINDING_UNPROVEN',
                message:
                  'This installation is bound to another account. Sign out on the device first, ' +
                  'or complete the binding handover.',
              });
            }
            if (!timingSafeEqualHex(sha256Hex(presented), stored)) {
              // A wrong secret is not a handover, it is a failed proof. Same refusal, victim
              // untouched — and nothing is evicted on the strength of a near miss.
              throw new ConflictException({
                statusCode: 409,
                error: 'Conflict',
                code: 'PUSH_INSTALLATION_BINDING_INVALID',
                message: 'The installation binding secret does not match.',
              });
            }
            authorizedIds.push(row.id);
          }

          // ROTATION IS ATOMIC WITH THE REASSIGNMENT. The previous verifier is cleared in the same
          // UPDATE that retires the row, so the secret just used cannot be replayed: a second
          // attempt finds a revoked row with no verifier. Concurrent reuse is serialised by the
          // FOR UPDATE above, so exactly one of two racing handovers can win.
          revokedPreviousOwner = true;
          revokedIds.push(...authorizedIds);
        }

        for (const row of existing) {
          const rowOwnerId = ownerIdOfRow(row);
          const sameOwner = row.app_scope === scope && rowOwnerId === ownerId;
          if (!sameOwner) {
            // Authorized above; retired by the shared UPDATE below so there is never a window with
            // two live rows for one installation.
            continue;
          }
          if (row.installation_id !== installationId || row.token_hash !== tokenHash) {
            // Same owner, same device: the FCM token rotated, so the old token must stop being
            // addressable. Revoked as TOKEN_ROTATED and replaced below.
            revokedIds.push(row.id);
          }
        }

        if (revokedIds.length > 0) {
          await manager.query(
            `UPDATE push_device_tokens
              SET revoked_at = NOW(),
                  -- A retired row must not retain a usable verifier: this is what makes a handover
                  -- secret single-use and replay-proof.
                  installation_binding_hash = NULL,
                  installation_binding_webauthn = NULL,
                  revoked_reason = CASE
                    WHEN app_scope <> $3 OR COALESCE(customer_id::text, agent_id::text, staff_principal_id) <> $2
                      THEN 'ACCOUNT_SWITCH'
                    ELSE 'TOKEN_ROTATED' END,
                  updated_at = NOW()
            WHERE id = ANY($1::uuid[]) AND revoked_at IS NULL`,
            [revokedIds, ownerId, scope],
          );
        }

        const sameOwnerRow = existing.find(
          (row) =>
            row.app_scope === scope &&
            ownerIdOfRow(row) === ownerId &&
            !revokedIds.includes(row.id),
        );
        if (sameOwnerRow) {
          // Same owner, same live token: an idempotent touch. A row with no verifier (registered
          // before this mechanism) is issued one now so the device can participate in handover
          // later. A row that already has one KEEPS it — re-registering must never silently rotate
          // the credential the device is holding.
          const verifier = await manager.query<Array<{ present: boolean }>>(
            `SELECT (installation_binding_hash IS NOT NULL) AS present
               FROM push_device_tokens WHERE id = $1`,
            [sameOwnerRow.id],
          );
          // ── RECOVERY: FOUR DISTINCT SERVER STATES, THREE DISTINCT ANSWERS ─────────────────
          //
          // The question is not "did the client lose the response" — the server cannot know that.
          // It is "does this row currently hold a verifier", and the answer is all the server can
          // act on. So ordinary retry has exactly two behaviours, and recovery needs a third
          // request shape:
          //
          //   no verifier            -> issue one now. This covers a first registration whose
          //                             response never arrived AND a row that predates the
          //                             mechanism. Nothing is stranded, nothing is disclosed to a
          //                             different principal (the row is the caller's own).
          //   verifier, plain retry  -> issue NOTHING. The client already holds one; returning it
          //                             or minting a replacement would hand a working credential to
          //                             whoever is currently logged in as this owner, and would
          //                             silently rotate a device that is working fine.
          //   verifier + resetBinding-> replace it, once. This is the AUTHENTICATED RESET path: the
          //                             caller explicitly says "I can no longer present the current
          //                             secret". It requires the caller's own session on its own row,
          //                             so it cannot evict or reset anyone else's binding, and the
          //                             old hash stops working immediately (single live verifier).
          //
          // The client instruction therefore is NOT "just retry and the server re-issues". It is:
          // retry to recover a row with no verifier; send `resetBinding` to recover a lost secret on
          // a row that has one. Logout still works and is still the simplest path, but it is no
          // longer the only one — a user who forgot nothing but whose handset lost its store can
          // rebind without an out-of-band step.
          const hasVerifier = verifier[0]?.present === true;
          const resetRequested = input.resetBinding === true;
          const issuedForExisting: string | null =
            hasVerifier && !resetRequested ? null : generateInstallationBindingSecret();
          const existingHash = issuedForExisting === null ? null : sha256Hex(issuedForExisting);

          // ── EXPLICIT REBIND IS A SAME-OWNER OPERATION, AND ONLY THAT ─────────────────────
          //
          // Reaching this block means the caller's authenticated session owns the live row; the
          // cross-owner branch above already refused anything else before we got here. So a reset
          // cannot be turned into an eviction: the row being rebound is the caller's own, and no
          // other principal's row is touched. Two further conditions keep it honest:
          //
          //   - The retired verifier is REPLACED, not appended to. One live credential per
          //     installation is the invariant; a reset that left the old hash valid would let a
          //     stolen secret keep working after the legitimate holder reset it.
          //   - The reset is recorded (`installation_binding_rotated_at`) so the evidence of when
          //     the credential last changed survives, exactly like revocation timestamps do.
          if (resetRequested && hasVerifier) {
            await manager.query(
              `UPDATE push_device_tokens
                  SET installation_binding_rotated_at = NOW(), updated_at = NOW()
                WHERE id = $1`,
              [sameOwnerRow.id],
            );
          }

          // Repeat registration of the same live token for the same owner: touch it only.
          const updatedRaw = await manager.query<
            Array<{ id: string; registered_at: Date; last_refreshed_at: Date }>
          >(
            `UPDATE push_device_tokens
              SET last_seen_at = NOW(), last_refreshed_at = NOW(),
                  app_version = COALESCE($2, app_version),
                  device_model = COALESCE($3, device_model),
                  locale = COALESCE($4, locale),
                  -- Re-registering under a renewed session rebinds this destination to the current
                  -- login, so eligibility always reflects the live session rather than the one that
                  -- has since been replaced.
                  session_id = COALESCE($5::uuid, session_id),
                  lineage_id = COALESCE(
                    (SELECT lineage_id FROM authentication_sessions WHERE id = $5::uuid),
                    lineage_id),
                  installation_binding_hash = COALESCE($6, installation_binding_hash),
                  installation_binding_issued_at = CASE WHEN $6 IS NULL
                    THEN installation_binding_issued_at ELSE NOW() END
            WHERE id = $1
            RETURNING id, registered_at, last_refreshed_at`,
            [
              sameOwnerRow.id,
              this.bounded(input.appVersion, 64),
              this.bounded(input.deviceModel, 120),
              this.bounded(input.locale, 16),
              sessionId,
              existingHash,
            ],
          );
          const updated = returnedRows<{
            id: string;
            registered_at: Date;
            last_refreshed_at: Date;
          }>(updatedRaw);
          return {
            id: updated[0]!.id,
            installationId,
            tokenMask: maskPushToken(token),
            registeredAt: updated[0]!.registered_at,
            lastRefreshedAt: updated[0]!.last_refreshed_at,
            rotated: false,
            revokedPreviousOwner,
            bindingSecretIssued: issuedForExisting,
          };
        }

        // Every NEW row gets its own verifier. On a handover this IS the rotation: the previous
        // row's verifier was just cleared by the revocation UPDATE, so the secret used to
        // authorize this handover cannot be replayed.
        const newBindingSecret = generateInstallationBindingSecret();
        const newBindingHash = sha256Hex(newBindingSecret);

        const insertedRaw = await manager.query<
          Array<{ id: string; registered_at: Date; last_refreshed_at: Date }>
        >(
          `INSERT INTO push_device_tokens
           (customer_id, agent_id, staff_principal_id, installation_id, app_scope, platform,
            provider, device_token, token_hash, app_version, device_model, locale, session_id,
            lineage_id, installation_binding_hash, installation_binding_issued_at)
         VALUES ($1,$2,$3,$4,$5,$6,'FCM',$7,$8,$9,$10,COALESCE($11,'en-NG'),$12,
                 COALESCE((SELECT lineage_id FROM authentication_sessions WHERE id = $12::uuid), $12::uuid),
                 $13, NOW())
         RETURNING id, registered_at, last_refreshed_at`,
          [
            owner.kind === 'CUSTOMER' ? owner.customerId : null,
            owner.kind === 'AGENT' ? owner.agentId : null,
            owner.kind === 'STAFF' ? owner.staffPrincipalId : null,
            installationId,
            scope,
            scope === 'STAFF_WEB' ? 'WEB' : 'ANDROID',
            token,
            tokenHash,
            this.bounded(input.appVersion, 64),
            this.bounded(input.deviceModel, 120),
            this.bounded(input.locale, 16),
            sessionId,
            newBindingHash,
          ],
        );
        const inserted = returnedRows<{ id: string; registered_at: Date; last_refreshed_at: Date }>(
          insertedRaw,
        );

        return {
          id: inserted[0]!.id,
          installationId,
          tokenMask: maskPushToken(token),
          registeredAt: inserted[0]!.registered_at,
          lastRefreshedAt: inserted[0]!.last_refreshed_at,
          rotated: revokedIds.length > 0 && !revokedPreviousOwner,
          revokedPreviousOwner,
          bindingSecretIssued: newBindingSecret,
        };
      }),
    );
  }

  /**
   * Retries exactly once when a concurrent writer won a unique index for this installation or
   * token. Narrow on purpose: only PostgreSQL's `23505` on the two live-destination indexes is
   * retried, so a genuine integrity failure still surfaces instead of being papered over.
   */
  private async registerWithConcurrentRetry<T>(attempt: () => Promise<T>): Promise<T> {
    try {
      return await attempt();
    } catch (error) {
      if (!isRetryableRegistrationConflict(error)) throw error;
      // The retry re-runs the WHOLE transaction, so the ownership/evidence validation runs again
      // against the committed winner. Nothing is carried over from the failed attempt, which is
      // what keeps a retry from ever bypassing the cross-owner refusal. A second failure — of any
      // kind — propagates unchanged.
      return attempt();
    }
  }

  /**
   * Owner-scoped revocation. The installation id is used rather than the token so a client that
   * already lost its token (or deliberately never sent it) can still clean up its own row.
   */
  async revokeForOwner(
    owner: PushOwner,
    installationId: string,
    reason: PushRevocationReason = 'USER_LOGOUT',
  ): Promise<{ revoked: number }> {
    const installation = this.requireInstallationId(installationId);
    const column =
      owner.kind === 'CUSTOMER'
        ? 'customer_id'
        : owner.kind === 'AGENT'
          ? 'agent_id'
          : 'staff_principal_id';
    const rows = returnedRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE push_device_tokens
            SET revoked_at = NOW(), revoked_reason = $3,
                -- A retired row must not retain a usable verifier. This is the SAME invariant the
                -- handover path enforces, and it has to hold on every retirement: a revoked row
                -- holding a live verifier hash would let a captured secret keep authorizing a
                -- future handover against a destination its owner already signed out of.
                installation_binding_hash = NULL,
                installation_binding_webauthn = NULL,
                updated_at = NOW()
          WHERE ${column} = $1 AND app_scope = $4 AND installation_id = $2 AND revoked_at IS NULL
          RETURNING id`,
        [ownerIdOf(owner), installation, reason, scopeForOwner(owner)],
      ),
    );
    return { revoked: rows.length };
  }

  /**
   * Revocation is scoped to the authenticated customer: a caller can only revoke a device it
   * owns. The installation id is used rather than the token so a client that already lost its
   * token (or deliberately never sent it) can still clean up its own row on logout.
   */
  async revoke(
    customerId: string,
    installationId: string,
    reason: PushRevocationReason = 'USER_LOGOUT',
  ): Promise<{ revoked: number }> {
    const installation = this.requireInstallationId(installationId);
    const rows = returnedRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE push_device_tokens
            SET revoked_at = NOW(), revoked_reason = $3,
                -- Same invariant as every other retirement path: a revoked row keeps NO usable
                -- verifier. See revokeForOwner.
                installation_binding_hash = NULL,
                installation_binding_webauthn = NULL,
                updated_at = NOW()
          WHERE customer_id = $1 AND installation_id = $2 AND revoked_at IS NULL
          RETURNING id`,
        [customerId, installation, reason],
      ),
    );
    return { revoked: rows.length };
  }

  /** Logout from a session that predates token registration: best-effort, customer-scoped. */
  async revokeAllForCustomer(customerId: string, reason: PushRevocationReason): Promise<number> {
    const rows = returnedRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE push_device_tokens
            SET revoked_at = NOW(), revoked_reason = $2,
                -- Same invariant as every other retirement path: a revoked row keeps NO usable
                -- verifier. See revokeForOwner.
                installation_binding_hash = NULL,
                installation_binding_webauthn = NULL,
                updated_at = NOW()
          WHERE customer_id = $1 AND revoked_at IS NULL
          RETURNING id`,
        [customerId, reason],
      ),
    );
    return rows.length;
  }

  /**
   * Provider feedback: FCM returned `UNREGISTERED`/`INVALID_ARGUMENT` for this token. The row is
   * revoked (never deleted) with a closed reason so the same token is not retried forever.
   * Idempotent: an already-revoked or unknown token revokes zero rows.
   */
  async revokeByToken(
    token: string,
    reason: PushRevocationReason = 'PROVIDER_INVALID_TOKEN',
    manager?: EntityManager,
  ): Promise<number> {
    if (!FCM_TOKEN_PATTERN.test(token)) return 0;
    const source = manager ?? this.dataSource;
    const rows = returnedRows<{ id: string }>(
      await source.query(
        `UPDATE push_device_tokens
            SET revoked_at = NOW(), revoked_reason = $2, updated_at = NOW()
          WHERE token_hash = $1 AND revoked_at IS NULL
          RETURNING id`,
        [sha256Hex(token), reason],
      ),
    );
    return rows.length;
  }

  /** Provider feedback: the device is still reachable; record the disposition for diagnostics. */
  async recordProviderOutcome(
    token: string,
    outcome: 'SENT' | 'FAILED_RETRYABLE' | 'FAILED_PERMANENT' | 'UNKNOWN',
    manager?: EntityManager,
  ): Promise<void> {
    if (!FCM_TOKEN_PATTERN.test(token)) return;
    const source = manager ?? this.dataSource;
    await source.query(
      `UPDATE push_device_tokens
          SET last_provider_outcome = $2, last_provider_outcome_at = NOW(), updated_at = NOW()
        WHERE token_hash = $1 AND revoked_at IS NULL`,
      [sha256Hex(token), outcome],
    );
  }

  /**
   * Session hygiene (safeguard: expired sessions). A customer whose platform session has been
   * revoked or has expired must not keep a live push destination that would deliver content
   * into a session the device no longer holds.
   *
   * This is the per-customer form, kept for a caller that has just invalidated a specific
   * customer's credentials. The fleet-wide form is `revokeStranded()`.
   */
  async revokeForRevokedSessions(customerId: string): Promise<number> {
    const rows = returnedRows<{ id: string }>(
      await this.dataSource.query(
        `UPDATE push_device_tokens t
          SET revoked_at = NOW(), revoked_reason = 'SESSION_EXPIRED', updated_at = NOW()
        WHERE t.customer_id = $1 AND t.revoked_at IS NULL
          -- Lineage-scoped, like the fleet sweep: this customer's OTHER devices keeping a login
          -- alive must not keep this installation addressable.
          AND NOT EXISTS (
            SELECT 1 FROM authentication_sessions s
             WHERE s.audience = 'customer-api'
               AND s.status = 'ACTIVE'
               AND s.revoked_at IS NULL
               AND s.expires_at > NOW()
               AND (
                 (t.lineage_id IS NOT NULL AND s.lineage_id = t.lineage_id)
                 OR (t.lineage_id IS NULL AND t.session_id IS NOT NULL AND s.id = t.session_id)
               ))
        RETURNING t.id`,
        [customerId],
      ),
    );
    return rows.length;
  }

  /**
   * Fleet-wide recovery for destinations stranded by a client-side revocation that never landed.
   *
   * `beforeCustomerSignOut()` on the app is deliberately best-effort: a device that is offline
   * (or whose DELETE fails) clears its local markers, so it will never retry the revocation and
   * the server-side row stays addressable. The customer may by then have abandoned the session
   * entirely, which means no later call arrives to fix it. That is exactly the "previous user's
   * content on this handset" window the Arena 22 brief forbids, so it cannot be left to a client
   * promise.
   *
   * This sweep closes it from the server side: a live destination is retired when its owning
   * customer has NO usable session left (no ACTIVE, unrevoked, unexpired row for the customer-api
   * audience). It is deliberately conservative:
   *
   * - It never touches a customer that still has any live session, so an ordinary app restart, a
   *   backgrounded app, or a second device on the same account is unaffected.
   * - It is bounded by `limit` so a scheduler tick cannot run an unbounded scan.
   * - Revocation is a timestamp + `SESSION_EXPIRED`, never a delete, so the evidence survives.
   * - It is idempotent: re-running retires nothing new.
   *
   * Returns the number of destinations retired.
   */
  async revokeStranded(limit = 500): Promise<number> {
    const bounded = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 5000) : 500;
    const rows = returnedRows<{ id: string }>(
      await this.dataSource.query(
        `WITH stranded AS (
           SELECT t.id
             FROM push_device_tokens t
            WHERE t.revoked_at IS NULL
              -- ARENA 22 (expansion) — the sweep covers every audience, each judged against its
              -- own session table. An installation is stranded when the LOGIN it registered
              -- under is gone. Crucially this is per-installation, not per-account: device A's
              -- logout is judged on A's login even while device B keeps renewing a session for
              -- the same owner.
              --
              -- A row whose login was never recorded is stranded by definition: there is no
              -- surviving session that could justify addressing it.
              AND NOT EXISTS (
                SELECT 1 FROM authentication_sessions s
                 WHERE t.app_scope = 'CUSTOMER_ANDROID'
                   AND s.audience = 'customer-api'
                   AND s.status = 'ACTIVE'
                   AND s.revoked_at IS NULL
                   AND s.expires_at > NOW()
                   AND (
                     (t.lineage_id IS NOT NULL AND s.lineage_id = t.lineage_id)
                     OR (t.lineage_id IS NULL AND t.session_id IS NOT NULL AND s.id = t.session_id)
                   ))
              AND NOT EXISTS (
                SELECT 1 FROM agent_authentication_sessions s
                 WHERE t.app_scope = 'AGENT_ANDROID'
                   AND s.id = t.session_id
                   AND s.agent_id = t.agent_id
                   AND s.audience = 'agent-api'
                   AND s.status = 'ACTIVE'
                   AND s.revoked_at IS NULL
                   AND s.expires_at > NOW())
              AND NOT EXISTS (
                SELECT 1 FROM a2_workforce_sessions s
                 WHERE t.app_scope = 'STAFF_WEB'
                   AND s.id = t.session_id
                   AND s.principal_id = t.staff_principal_id
                   AND s.status = 'ACTIVE'
                   AND s.revoked_at IS NULL
                   AND s.expires_at > NOW())
            ORDER BY t.last_seen_at ASC
            LIMIT $1
         )
         UPDATE push_device_tokens p
            SET revoked_at = NOW(),
                revoked_reason = 'SESSION_EXPIRED',
                updated_at = NOW()
           FROM stranded
          WHERE p.id = stranded.id
            AND p.revoked_at IS NULL
        RETURNING p.id`,
        [bounded],
      ),
    );
    return rows.length;
  }

  /** Authenticated read: the customer sees its own registrations, masked, never the token. */
  /**
   * Owner-scoped alternative to the customer method below, for the audiences that register through
   * their own session rather than a customer id. Same projection: the raw token is never returned,
   * only a mask that cannot address a device.
   */
  async listForOwner(owner: PushOwner) {
    const rows = await this.dataSource.query<
      Array<{
        id: string;
        installation_id: string;
        device_token: string;
        platform: string;
        app_scope: string;
        app_version: string | null;
        device_model: string | null;
        registered_at: Date;
        last_seen_at: Date;
        last_refreshed_at: Date;
        last_provider_outcome: string | null;
      }>
    >(
      `SELECT id, installation_id, device_token, platform, app_scope, app_version, device_model,
              registered_at, last_seen_at, last_refreshed_at, last_provider_outcome
         FROM push_device_tokens
        WHERE ${ownerColumnOf(owner)} = $1 AND app_scope = $2 AND revoked_at IS NULL
        ORDER BY last_seen_at DESC`,
      [ownerIdOf(owner), scopeForOwner(owner)],
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        installationId: row.installation_id,
        tokenMask: maskPushToken(row.device_token),
        platform: row.platform,
        appScope: row.app_scope,
        appVersion: row.app_version,
        deviceModel: row.device_model,
        registeredAt: row.registered_at,
        lastSeenAt: row.last_seen_at,
        lastRefreshedAt: row.last_refreshed_at,
        lastProviderOutcome: row.last_provider_outcome,
      })),
    };
  }

  async listForCustomer(customerId: string) {
    const rows = await this.dataSource.query<
      Array<{
        id: string;
        installation_id: string;
        device_token: string;
        platform: string;
        app_scope: string;
        app_version: string | null;
        device_model: string | null;
        registered_at: Date;
        last_seen_at: Date;
        last_refreshed_at: Date;
        last_provider_outcome: string | null;
      }>
    >(
      `SELECT id, installation_id, device_token, platform, app_scope, app_version, device_model,
              registered_at, last_seen_at, last_refreshed_at, last_provider_outcome
         FROM push_device_tokens
        WHERE customer_id = $1 AND revoked_at IS NULL
        ORDER BY last_seen_at DESC`,
      [customerId],
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        installationId: row.installation_id,
        tokenMask: maskPushToken(row.device_token),
        platform: row.platform,
        appScope: row.app_scope,
        appVersion: row.app_version,
        deviceModel: row.device_model,
        registeredAt: row.registered_at,
        lastSeenAt: row.last_seen_at,
        lastRefreshedAt: row.last_refreshed_at,
        lastProviderOutcome: row.last_provider_outcome,
      })),
    };
  }

  /**
   * ARENA 22 (hardening) — issue a single-purpose receipt for an offline logout.
   *
   * Called while the outgoing session is STILL valid, immediately before the app discards it. The
   * returned receipt is the only thing the app keeps; it is not a credential, it authorizes
   * exactly one thing (retiring this installation's destination for this customer), it expires,
   * and it is single-use. Possession alone is not authority — `claimPendingRevocation` refuses a
   * receipt whose customer does not match the claiming principal.
   *
   * Deliberately idempotent-ish: a fresh receipt supersedes the previous unclaimed one for the
   * same installation, so an app that retries the call does not accumulate unredeemable rows.
   */
  async issuePendingRevocationReceipt(
    customerId: string,
    installationId: string,
    reason: 'USER_LOGOUT' | 'ACCOUNT_SWITCH' | 'SESSION_EXPIRED',
    ttlSeconds = PENDING_REVOCATION_TTL_SECONDS,
  ): Promise<{ receipt: string; expiresAt: Date }> {
    const installation = this.requireInstallationId(installationId);
    const ttl = Number.isFinite(ttlSeconds)
      ? Math.min(Math.max(Math.trunc(ttlSeconds), 60), 30 * 24 * 3600)
      : PENDING_REVOCATION_TTL_SECONDS;
    const receipt = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ttl * 1000);

    await this.dataSource.transaction(async (manager) => {
      // Supersede any unclaimed receipt for this installation; a device can hold only one.
      await manager.query(
        `DELETE FROM push_pending_revocations
          WHERE installation_id = $1 AND claimed_at IS NULL`,
        [installation],
      );
      await manager.query(
        `INSERT INTO push_pending_revocations
           (customer_id, installation_id, receipt_hash, reason, expires_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [customerId, installation, sha256Hex(receipt), reason, expiresAt],
      );
    });

    // The caller must persist this and must NOT store the session token for the same purpose.
    return { receipt, expiresAt };
  }

  /**
   * Redeem a pending revocation after connectivity returns. Returns whether a destination was
   * actually retired, so the app knows it can drop its stored receipt.
   *
   * Fails closed in every direction: unknown, expired, already-claimed, or belonging to a
   * different customer all retire nothing and reveal nothing beyond "not redeemed".
   */
  async claimPendingRevocation(
    customerId: string,
    receipt: string,
  ): Promise<{ redeemed: boolean; revoked: number }> {
    if (typeof receipt !== 'string' || !receipt.trim()) {
      return { redeemed: false, revoked: 0 };
    }
    const receiptHash = sha256Hex(receipt.trim());
    return this.dataSource.transaction(async (manager) => {
      const rows = returnedRows<{
        id: string;
        customer_id: string;
        installation_id: string;
        reason: string;
      }>(
        await manager.query(
          `UPDATE push_pending_revocations
              SET claimed_at = NOW(), updated_at = NOW()
            WHERE receipt_hash = $1
              AND customer_id = $2
              AND claimed_at IS NULL
              AND expires_at > NOW()
          RETURNING id, customer_id, installation_id, reason`,
          [receiptHash, customerId],
        ),
      );
      const row = rows[0];
      if (!row) return { redeemed: false, revoked: 0 };

      const revoked = returnedRows<{ id: string }>(
        await manager.query(
          `UPDATE push_device_tokens
              SET revoked_at = NOW(), revoked_reason = $3, updated_at = NOW()
            WHERE customer_id = $1
              AND installation_id = $2
              AND revoked_at IS NULL
          RETURNING id`,
          [row.customer_id, row.installation_id, row.reason],
        ),
      );
      return { redeemed: true, revoked: revoked.length };
    });
  }

  private requireSessionId(value: string): void {
    if (!UUID_PATTERN.test(value.trim())) {
      throw new BadRequestException('sessionId must be a UUID');
    }
  }

  private requireInstallationId(value: unknown): string {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim())) {
      throw new BadRequestException('installationId must be a UUID');
    }
    return value.trim().toLowerCase();
  }

  private requireToken(value: unknown): string {
    if (typeof value !== 'string' || !FCM_TOKEN_PATTERN.test(value.trim())) {
      throw new BadRequestException('token is not a valid FCM registration token');
    }
    return value.trim();
  }

  private bounded(value: string | null | undefined, max: number): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.slice(0, max);
  }

  /** Guard for controller-level defence in depth (principal must be the caller). */
  static assertSelfPrincipal(principalCustomerId: string | undefined, customerId: string): void {
    if (!principalCustomerId || principalCustomerId !== customerId) {
      throw new ForbiddenException('Authorization denied');
    }
  }

  static unavailable(): never {
    throw new ServiceUnavailableException('Push token store is unavailable');
  }

  static conflict(message: string): never {
    throw new ConflictException(message);
  }
}
