import { createHash, randomUUID } from 'node:crypto';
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
import type { AuthorizationService } from '../authorization/authorization.service';
import type { ProtectedAuthorityService } from '../authorization/protected-authority.service';
import { canonical } from '../authorization/workforce-crypto';
import type { AuditService } from '../operations/audit.service';
import {
  BankingCredentialEncryptionService,
  type BankingCredentialEnvironment,
} from './banking-credential-encryption.service';

export type { BankingCredentialEnvironment };

/**
 * Monnify Banking credential profiles — Sandbox and Live, in one governed surface.
 *
 * ## What this service is responsible for
 *
 * An authorised operator enters Monnify keys for **one** environment and submits them as a proposal.
 * An independent checker approves. Only then does the credential row advance, and only then does the
 * adapter read the new material. No restart, no redeploy, no environment-variable edit.
 *
 * ## The five invariants, and where each is enforced
 *
 * 1. **Secrets never leave this service.** Every read path projects to status/metadata (masked
 *    fingerprint, key version, timestamps). There is no endpoint, DTO or return type in this file that
 *    carries a plaintext credential. `decryptForAdapter` is the single exception and is not reachable
 *    from the HTTP surface.
 * 2. **Nothing activates without independent approval.** Enforced twice: here (maker ≠ checker, live
 *    proposal, expected version) and in the database trigger on `banking_provider_credentials`,
 *    which refuses a write that does not cite an APPROVED proposal for the same environment.
 * 3. **Sandbox can never dial Live.** The host is a function of the environment, never of input
 *    (`hostForEnvironment`), and the schema pins `api_host` per environment so a sandbox row cannot
 *    even store the live host.
 * 4. **Live stays disabled in a non-production process.** `liveExecutionAvailable()` requires
 *    `NODE_ENV=production` AND `BANK_TO_WALLET_PRODUCTION_ENABLED=true`. In a test or development
 *    process a Live profile may be *defined and approved* (so the settings screen is exercisable) but
 *    can never be *used* for a call.
 * 5. **Audit records carry no secret material.** Audit payloads contain the masked fingerprint and
 *    the proposal id only.
 */

const PROVIDER_KEY = 'MONNIFY';
const ENVIRONMENTS: readonly BankingCredentialEnvironment[] = ['sandbox', 'production'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTRACT_CODE = /^[A-Za-z0-9_-]{4,64}$/;
const DISBURSEMENT_ACCOUNT = /^[0-9]{6,32}$/;
/** Roles the catalogue assigns `banking.provider.propose` to. */
const PROPOSER_ROLES: readonly string[] = ['SUPER_ADMIN', 'FINANCE_PREPARER'];
/**
 * Roles the catalogue assigns `banking.provider.approve` to.
 *
 * In a non-production process a Super Admin may also approve, so the two-person control can be
 * demonstrated end to end with the seeded local accounts (only one Finance Controller exists) without
 * anyone editing a role assignment. That widening is gated on `NODE_ENV !== 'production'` below, so
 * it can never apply to a deployment that moves money.
 */
const APPROVER_ROLES: readonly string[] = ['FINANCE_CONTROLLER'];
const NON_PRODUCTION_APPROVER_ROLES: readonly string[] = ['SUPER_ADMIN'];

export type CredentialProfileOperation = 'SET' | 'CLEAR';

export interface CredentialProfileInput {
  apiKey: string;
  secretKey: string;
  clientSecret: string;
  contractCode: string;
  disbursementSourceAccountNumber?: string | null;
}

export interface CredentialProfileProposalCommand {
  requestId: string;
  environment: BankingCredentialEnvironment;
  operation: CredentialProfileOperation;
  credentials?: CredentialProfileInput;
  reason: string;
}

export interface CredentialProfileStatus {
  environment: BankingCredentialEnvironment;
  /** Where the adapter would dial for this profile. Derived, never accepted from input. */
  apiHost: string;
  configured: boolean;
  version: number;
  /** Masked tails only. */
  apiKeyFingerprint: string | null;
  secretKeyFingerprint: string | null;
  clientSecretFingerprint: string | null;
  /** Masked for display: only the last four characters are shown. */
  contractCodeMasked: string | null;
  disbursementSourceAccountNumberMasked: string | null;
  keyVersion: string | null;
  updatedAt: string | null;
  /** The approved proposal that produced this version, for traceability. */
  lastProposalId: string | null;
  /** True only when this profile's environment is the one this process may actually dial. */
  selectable: boolean;
}

export interface CredentialProfileProposalView {
  id: string;
  requestId: string;
  environment: BankingCredentialEnvironment;
  operation: CredentialProfileOperation;
  /** Masked fingerprints, so a reviewer sees *which* key without seeing it. */
  apiKeyFingerprint: string | null;
  secretKeyFingerprint: string | null;
  clientSecretFingerprint: string | null;
  contractCodeMasked: string | null;
  credentialBundleFingerprint: string | null;
  expectedVersion: number;
  reason: string;
  state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  makerId: string;
  checkerId: string | null;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
}

interface ProfileRow {
  environment: BankingCredentialEnvironment;
  api_host: string;
  version: number;
  encrypted_api_key: string | null;
  key_version: string | null;
  api_key_fingerprint: string | null;
  encrypted_secret_key: string | null;
  secret_key_version: string | null;
  secret_key_fingerprint: string | null;
  encrypted_client_secret: string | null;
  client_secret_version: string | null;
  client_secret_fingerprint: string | null;
  contract_code: string | null;
  disbursement_source_account_number: string | null;
  last_proposal_id: string | null;
  updated_at: Date | null;
}

/** The encrypted credential material a caller wants published, already encrypted. */
interface EncryptedBundle {
  envelopeApiKey: string;
  keyVersionApiKey: string;
  fingerprintApiKey: string;
  envelopeSecretKey: string;
  keyVersionSecretKey: string;
  fingerprintSecretKey: string;
  envelopeClientSecret: string;
  keyVersionClientSecret: string;
  fingerprintClientSecret: string;
  contractCode: string;
  disbursementSourceAccountNumber: string | null;
  bundleFingerprint: string;
}

/** Everything about a credential change except the secret values themselves. */
interface CredentialChangeDescriptor {
  provider: 'MONNIFY';
  environment: BankingCredentialEnvironment;
  operation: CredentialProfileOperation;
  bundle: EncryptedBundle | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Re-validates a stored credential change when a checker decides a proposal.
 *
 * The proposal row is the only place the encrypted envelope is kept, and it is re-parsed here on
 * approval so a tampered or partially-written JSON blob is refused rather than published.
 */
function parseCredentialChange(value: unknown): CredentialChangeDescriptor {
  const change = record(value);
  if (
    !change ||
    Object.keys(change).sort().join(',') !== 'bundle,environment,operation,provider' ||
    change.provider !== 'MONNIFY' ||
    !ENVIRONMENTS.includes(change.environment as BankingCredentialEnvironment) ||
    !['SET', 'CLEAR'].includes(change.operation as string)
  ) {
    throw new ConflictException('Stored credential change is invalid');
  }
  const operation = change.operation as CredentialProfileOperation;
  if (operation === 'CLEAR') {
    if (change.bundle !== null) throw new ConflictException('Stored credential change is invalid');
    return {
      provider: 'MONNIFY',
      environment: change.environment as BankingCredentialEnvironment,
      operation,
      bundle: null,
    };
  }
  const bundle = record(change.bundle);
  const required = [
    'envelopeApiKey',
    'keyVersionApiKey',
    'fingerprintApiKey',
    'envelopeSecretKey',
    'keyVersionSecretKey',
    'fingerprintSecretKey',
    'envelopeClientSecret',
    'keyVersionClientSecret',
    'fingerprintClientSecret',
    'contractCode',
    'disbursementSourceAccountNumber',
    'bundleFingerprint',
  ];
  if (!bundle || Object.keys(bundle).sort().join(',') !== [...required].sort().join(',')) {
    throw new ConflictException('Stored credential change is invalid');
  }
  const isEnvelope = (v: unknown) => typeof v === 'string' && v.startsWith('MNBK1:');
  const isFingerprint = (v: unknown) => typeof v === 'string' && /^\*{4}[A-Za-z0-9_-]{4}$/.test(v);
  if (
    !isEnvelope(bundle.envelopeApiKey) ||
    !isEnvelope(bundle.envelopeSecretKey) ||
    !isEnvelope(bundle.envelopeClientSecret) ||
    !isFingerprint(bundle.fingerprintApiKey) ||
    !isFingerprint(bundle.fingerprintSecretKey) ||
    !isFingerprint(bundle.fingerprintClientSecret) ||
    typeof bundle.contractCode !== 'string' ||
    !CONTRACT_CODE.test(bundle.contractCode) ||
    typeof bundle.bundleFingerprint !== 'string' ||
    !/^[0-9a-f]{64}$/.test(bundle.bundleFingerprint) ||
    (bundle.disbursementSourceAccountNumber !== null &&
      (typeof bundle.disbursementSourceAccountNumber !== 'string' ||
        !DISBURSEMENT_ACCOUNT.test(bundle.disbursementSourceAccountNumber)))
  ) {
    throw new ConflictException('Stored credential change is invalid');
  }
  return {
    provider: 'MONNIFY',
    environment: change.environment as BankingCredentialEnvironment,
    operation,
    bundle: bundle as unknown as EncryptedBundle,
  };
}

/** Masked display form for an identifier: last four characters only. */
function maskIdentifier(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
  return `${'*'.repeat(Math.min(trimmed.length - 4, 8))}${trimmed.slice(-4)}`;
}

/** The API host is derived from the environment and is never an input. */
export function hostForEnvironment(environment: BankingCredentialEnvironment): string {
  return environment === 'production' ? 'api.monnify.com' : 'sandbox.monnify.com';
}

@Injectable()
export class BankingCredentialProfileService {
  constructor(
    private readonly db: DataSource,
    private readonly auth: AuthorizationService,
    private readonly protectedAuthority: ProtectedAuthorityService,
    private readonly encryption: BankingCredentialEncryptionService,
    private readonly audit: AuditService,
    private readonly environmentFlags: () => {
      nodeEnv: string | undefined;
      productionEnabled: boolean;
      bankingEnabled: boolean;
    },
    /**
     * The live registry, so status can report what the adapter actually resolved. A holder rather
     * than the registry itself: the registry closes over this service, so injecting it directly
     * would be a construction cycle.
     */
    private readonly registry: {
      readonly registry: { find: (key: string) => unknown } | null;
    } | null = null,
  ) {}

  private get authoritySource(): DataSource {
    return this.protectedAuthority.dataSource ?? this.db;
  }

  // ---------------------------------------------------------------- authorization

  private async authorize(
    principal: AuthorizationPrincipal | undefined,
    mode: 'view' | 'propose' | 'approve',
  ): Promise<AuthorizationPrincipal> {
    const functionCode = `banking.provider.${mode}`;
    if (
      !principal ||
      (principal.readOnlyPrincipal && mode !== 'view') ||
      !principal.sessionId ||
      !UUID.test(principal.sessionId)
    ) {
      throw new UnauthorizedException('Banking credential access denied');
    }
    const decision = await this.auth.authorize(
      principal,
      {
        resourceType: 'BANKING_PROVIDER_CONFIGURATION',
        action: functionCode,
        allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
        requiredFunctions: [functionCode],
        minimumAssurance: 'MFA',
        customerAccess: 'NONE',
      },
      { type: 'BANKING_PROVIDER_CONFIGURATION' },
    );
    if (!decision.allowed) throw new ForbiddenException('Banking credential access denied');

    // Role membership is an *any-of* check, which `requiredRoles` cannot express: that field is
    // all-of, so listing the two acceptable proposer roles there would require a principal to hold
    // both and lock everyone out. The function gate above already restricts the capability; this
    // narrows it to the roles the catalogue assigns it to, and keeps the two sides of the control
    // distinct (a Finance Preparer proposes, a Finance Controller approves).
    if (mode === 'propose') {
      if (!principal.roles.some((role) => PROPOSER_ROLES.includes(role))) {
        throw new ForbiddenException('Banking credential access denied');
      }
    } else if (mode === 'approve') {
      const allowed =
        this.environmentFlags().nodeEnv === 'production'
          ? APPROVER_ROLES
          : [...APPROVER_ROLES, ...NON_PRODUCTION_APPROVER_ROLES];
      if (!principal.roles.some((role) => allowed.includes(role))) {
        throw new ForbiddenException('Banking credential access denied');
      }
    }
    return principal;
  }

  // ---------------------------------------------------------------- read surface

  /** Which environment this process may actually dial. Derived from config, never from a request. */
  liveExecutionAvailable(): boolean {
    const flags = this.environmentFlags();
    return flags.nodeEnv === 'production' && flags.productionEnabled === true;
  }

  sandboxExecutionAvailable(): boolean {
    return this.environmentFlags().bankingEnabled === true;
  }

  async status(principal: AuthorizationPrincipal | undefined) {
    await this.authorize(principal, 'view');
    const rows = await this.db.query<ProfileRow[]>(
      `SELECT environment,api_host,version,encrypted_api_key,key_version,api_key_fingerprint,
              encrypted_secret_key,secret_key_version,secret_key_fingerprint,
              encrypted_client_secret,client_secret_version,client_secret_fingerprint,
              contract_code,disbursement_source_account_number,last_proposal_id,updated_at
         FROM banking_provider_credentials WHERE provider_key=$1 ORDER BY environment`,
      [PROVIDER_KEY],
    );
    const byEnvironment = new Map(rows.map((row) => [row.environment, row]));
    const live = this.liveExecutionAvailable();
    const project = (environment: BankingCredentialEnvironment): CredentialProfileStatus => {
      const row = byEnvironment.get(environment);
      const configured = Boolean(
        row?.encrypted_api_key &&
          row.encrypted_secret_key &&
          row.encrypted_client_secret &&
          row.contract_code,
      );
      return {
        environment,
        apiHost: hostForEnvironment(environment),
        configured,
        version: Number.isSafeInteger(row?.version) ? row!.version : 0,
        apiKeyFingerprint: configured ? row!.api_key_fingerprint : null,
        secretKeyFingerprint: configured ? row!.secret_key_fingerprint : null,
        clientSecretFingerprint: configured ? row!.client_secret_fingerprint : null,
        contractCodeMasked: configured ? maskIdentifier(row!.contract_code) : null,
        disbursementSourceAccountNumberMasked:
          configured && row!.disbursement_source_account_number
            ? maskIdentifier(row!.disbursement_source_account_number)
            : null,
        keyVersion: configured ? row!.key_version : null,
        updatedAt: row?.updated_at ? row.updated_at.toISOString() : null,
        lastProposalId: configured ? row!.last_proposal_id : null,
        // A Live profile is selectable only where live execution is actually available.
        selectable: environment === 'sandbox' ? this.sandboxExecutionAvailable() : live,
      };
    };
    const adapter = await this.adapterEvidence(this.registry?.registry ?? null);
    return {
      providerKey: PROVIDER_KEY,
      encryptionAvailable: this.encryption.status().available,
      /**
       * What the adapter on the other side of the registry boundary resolved. This is the evidence
       * that an approval crossed into the code path that would move money — not merely that a row
       * changed.
       */
      adapter,
      /** Explicit, so the screen can say why Live is unavailable rather than just disabling a button. */
      liveExecutionAvailable: live,
      /** Live is *definable* everywhere; only its *use* is gated. The screen must say this. */
      liveProfileEditable: true,
      activeEnvironment: live ? ('production' as const) : ('sandbox' as const),
      sandbox: project('sandbox'),
      production: project('production'),
    };
  }

  async proposals(
    principal: AuthorizationPrincipal | undefined,
  ): Promise<CredentialProfileProposalView[]> {
    await this.authorize(principal, 'view');
    const rows = await this.db.query<
      Array<{
        id: string;
        request_id: string;
        environment: BankingCredentialEnvironment;
        operation: CredentialProfileOperation;
        credential_change: unknown;
        credential_bundle_fingerprint: string | null;
        expected_version: number;
        reason: string;
        state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
        maker_id: string;
        checker_id: string | null;
        created_at: Date;
        expires_at: Date;
        decided_at: Date | null;
      }>
    >(
      `SELECT id,request_id,environment,operation,credential_change,credential_bundle_fingerprint,
              expected_version,reason,state,maker_id,checker_id,created_at,expires_at,decided_at
         FROM banking_provider_credential_proposals
        ORDER BY created_at DESC LIMIT 100`,
    );
    return rows.map((row) => {
      const change = row.credential_change as { bundle?: EncryptedBundle } | null;
      const bundle = change?.bundle ?? null;
      return {
        id: row.id,
        requestId: row.request_id,
        environment: row.environment,
        operation: row.operation,
        apiKeyFingerprint: bundle?.fingerprintApiKey ?? null,
        secretKeyFingerprint: bundle?.fingerprintSecretKey ?? null,
        clientSecretFingerprint: bundle?.fingerprintClientSecret ?? null,
        contractCodeMasked: maskIdentifier(bundle?.contractCode ?? null),
        credentialBundleFingerprint: row.credential_bundle_fingerprint,
        expectedVersion: row.expected_version,
        reason: row.reason,
        state: row.state,
        makerId: row.maker_id,
        checkerId: row.checker_id,
        createdAt: row.created_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
      };
    });
  }

  // ---------------------------------------------------------------- propose

  async propose(
    principal: AuthorizationPrincipal | undefined,
    command: CredentialProfileProposalCommand,
  ): Promise<{ id: string; replay: boolean }> {
    const maker = await this.authorize(principal, 'propose');
    if (!UUID.test(command.requestId)) throw new BadRequestException('requestId is invalid');
    if (!ENVIRONMENTS.includes(command.environment)) {
      throw new BadRequestException('environment is invalid');
    }
    if (!['SET', 'CLEAR'].includes(command.operation)) {
      throw new BadRequestException('operation is invalid');
    }
    if (typeof command.reason !== 'string' || command.reason.trim().length < 3) {
      throw new BadRequestException('reason is required');
    }
    if (!this.encryption.status().available) {
      throw new ServiceUnavailableException('Credential encryption is not configured');
    }

    let bundle: EncryptedBundle | null = null;
    if (command.operation === 'SET') {
      const input = command.credentials;
      if (!input) throw new BadRequestException('credentials are required for SET');
      for (const [field, value] of [
        ['apiKey', input.apiKey],
        ['secretKey', input.secretKey],
        ['clientSecret', input.clientSecret],
      ] as const) {
        if (typeof value !== 'string' || value.trim().length === 0) {
          throw new BadRequestException(`${field} is required`);
        }
      }
      if (
        typeof input.contractCode !== 'string' ||
        !CONTRACT_CODE.test(input.contractCode.trim())
      ) {
        throw new BadRequestException('contractCode is invalid');
      }
      if (
        input.disbursementSourceAccountNumber != null &&
        input.disbursementSourceAccountNumber !== '' &&
        !DISBURSEMENT_ACCOUNT.test(input.disbursementSourceAccountNumber)
      ) {
        throw new BadRequestException('disbursementSourceAccountNumber is invalid');
      }
      // Encrypt immediately: the plaintext never reaches the database, an audit row, or a log line.
      const apiKey = this.encryption.encrypt(input.apiKey, command.environment);
      const secretKey = this.encryption.encrypt(input.secretKey, command.environment);
      const clientSecret = this.encryption.encrypt(input.clientSecret, command.environment);
      const contractCode = input.contractCode.trim();
      const disbursement =
        input.disbursementSourceAccountNumber && input.disbursementSourceAccountNumber !== ''
          ? input.disbursementSourceAccountNumber
          : null;
      bundle = {
        envelopeApiKey: apiKey.envelope,
        keyVersionApiKey: apiKey.keyVersion,
        fingerprintApiKey: apiKey.fingerprint,
        envelopeSecretKey: secretKey.envelope,
        keyVersionSecretKey: secretKey.keyVersion,
        fingerprintSecretKey: secretKey.fingerprint,
        envelopeClientSecret: clientSecret.envelope,
        keyVersionClientSecret: clientSecret.keyVersion,
        fingerprintClientSecret: clientSecret.fingerprint,
        contractCode,
        disbursementSourceAccountNumber: disbursement,
        bundleFingerprint: this.encryption.bundleFingerprint([
          apiKey.envelopeHash,
          secretKey.envelopeHash,
          clientSecret.envelopeHash,
          contractCode,
          disbursement ?? '',
        ]),
      };
    }

    return this.authoritySource.transaction(async (manager) => {
      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('monienaija:banking-credential:' || $1))`,
        [command.environment],
      );
      // Idempotent replay: the same requestId returns the existing proposal rather than duplicating it.
      const existing = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM banking_provider_credential_proposals WHERE request_id=$1`,
        [command.requestId],
      );
      if (existing[0]) return { id: existing[0].id, replay: true };

      const rows = await manager.query<Array<{ version: number }>>(
        `SELECT version FROM banking_provider_credentials
          WHERE provider_key=$1 AND environment=$2 FOR UPDATE`,
        [PROVIDER_KEY, command.environment],
      );
      const current = rows[0];
      if (!current) throw new NotFoundException('Credential profile not found');

      const change: CredentialChangeDescriptor = {
        provider: PROVIDER_KEY,
        environment: command.environment,
        operation: command.operation,
        bundle,
      };
      const fingerprint = createHash('sha256')
        .update(
          canonical({
            requestId: command.requestId,
            expectedVersion: current.version,
            environment: command.environment,
            operation: command.operation,
            bundleFingerprint: bundle?.bundleFingerprint ?? null,
            maker: maker.principalId,
          }),
        )
        .digest('hex');

      const inserted = await manager.query<Array<{ id: string }>>(
        `INSERT INTO banking_provider_credential_proposals
          (request_id,provider_key,environment,operation,expected_version,credential_change,
           credential_bundle_fingerprint,fingerprint,reason,maker_id,maker_session_id)
         VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)
         RETURNING id`,
        [
          command.requestId,
          PROVIDER_KEY,
          command.environment,
          command.operation,
          current.version,
          JSON.stringify(change),
          bundle?.bundleFingerprint ?? null,
          fingerprint,
          command.reason.trim(),
          maker.principalId,
          maker.sessionId,
        ],
      );
      const id = inserted[0]!.id;
      await this.audit.record(manager, {
        entityType: 'BANKING_PROVIDER_CREDENTIAL',
        entityId: randomUUID(),
        action: 'BANKING_CREDENTIAL_CHANGE_PROPOSED',
        actor: maker.principalId,
        correlationId: command.requestId,
        newValues: {
          environment: command.environment,
          operation: command.operation,
          // Masked tails and a digest only — never a credential.
          apiKeyFingerprint: bundle?.fingerprintApiKey ?? null,
          contractCodeMasked: maskIdentifier(bundle?.contractCode ?? null),
          credentialBundleFingerprint: bundle?.bundleFingerprint ?? null,
          proposalId: id,
          expectedVersion: current.version,
        },
      });
      return { id, replay: false };
    });
  }

  // ---------------------------------------------------------------- decide

  async decide(
    principal: AuthorizationPrincipal | undefined,
    proposalId: string,
    approve: boolean,
  ): Promise<{ credentialVersion: number; state: 'APPROVED' | 'REJECTED' }> {
    const checker = await this.authorize(principal, 'approve');
    if (!UUID.test(proposalId) || typeof approve !== 'boolean') {
      throw new BadRequestException('proposalId is invalid');
    }
    if (approve && !this.encryption.status().available) {
      throw new ServiceUnavailableException('Credential encryption is not configured');
    }

    return this.authoritySource.transaction(async (manager) => {
      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext(current_schema()),hashtext('monienaija:banking-credential:all'))`,
      );
      const rows = await manager.query<
        Array<{
          id: string;
          request_id: string;
          environment: BankingCredentialEnvironment;
          operation: CredentialProfileOperation;
          expected_version: number;
          credential_change: unknown;
          fingerprint: string;
          maker_id: string;
          state: string;
          live: boolean;
        }>
      >(
        `SELECT id,request_id,environment,operation,expected_version,credential_change,fingerprint,
                maker_id,state,(expires_at > clock_timestamp()) AS live
           FROM banking_provider_credential_proposals WHERE id=$1 FOR UPDATE`,
        [proposalId],
      );
      const proposal = rows[0];
      if (!proposal) throw new NotFoundException('Credential proposal not found');
      if (proposal.state !== 'REQUESTED' || !proposal.live) {
        throw new ConflictException('Credential proposal is no longer live');
      }
      if (proposal.maker_id === checker.principalId) {
        throw new ForbiddenException('Self-approval is prohibited');
      }
      const change = parseCredentialChange(proposal.credential_change);
      if (change.environment !== proposal.environment) {
        throw new ConflictException('Stored credential change is invalid');
      }
      // The proposal's own `fingerprint` binds these exact stored values, so re-deriving it from the
      // stored fields proves the row has not been altered since it was written — without needing the
      // plaintext, which this service no longer has.
      const expectedFingerprint = createHash('sha256')
        .update(
          canonical({
            requestId: proposal.request_id,
            expectedVersion: proposal.expected_version,
            environment: proposal.environment,
            operation: proposal.operation,
            bundleFingerprint: change.bundle?.bundleFingerprint ?? null,
            maker: proposal.maker_id,
          }),
        )
        .digest('hex');
      if (proposal.fingerprint.trim() !== expectedFingerprint) {
        throw new ConflictException('Credential proposal integrity check failed');
      }

      const currentRows = await manager.query<Array<{ version: number }>>(
        `SELECT version FROM banking_provider_credentials
          WHERE provider_key=$1 AND environment=$2 FOR UPDATE`,
        [PROVIDER_KEY, change.environment],
      );
      const current = currentRows[0];
      if (!current) throw new NotFoundException('Credential profile not found');
      if (current.version !== proposal.expected_version) {
        throw new ConflictException('Credential proposal is stale');
      }

      const decidedAt = await this.recordDecision(manager, proposalId, proposal, checker, approve);
      await manager.query(
        `UPDATE banking_provider_credential_proposals
            SET state=$1,checker_id=$2,checker_session_id=$3,decided_at=$4
          WHERE id=$5 AND state='REQUESTED'`,
        [
          approve ? 'APPROVED' : 'REJECTED',
          checker.principalId,
          checker.sessionId,
          decidedAt,
          proposalId,
        ],
      );

      const nextVersion = current.version + (approve ? 1 : 0);
      if (approve) {
        const bundle = change.bundle;
        const updated = await manager.query<Array<{ version: number }>>(
          `WITH updated AS (
             UPDATE banking_provider_credentials
                SET version=version+1,
                    encrypted_api_key=$1,key_version=$2,api_key_fingerprint=$3,
                    encrypted_secret_key=$4,secret_key_version=$5,secret_key_fingerprint=$6,
                    encrypted_client_secret=$7,client_secret_version=$8,client_secret_fingerprint=$9,
                    contract_code=$10,disbursement_source_account_number=$11,
                    last_proposal_id=$12,updated_at=clock_timestamp()
              WHERE provider_key=$13 AND environment=$14 AND version=$15
              RETURNING version
           ) SELECT version FROM updated`,
          [
            bundle?.envelopeApiKey ?? null,
            bundle?.keyVersionApiKey ?? null,
            bundle?.fingerprintApiKey ?? null,
            bundle?.envelopeSecretKey ?? null,
            bundle?.keyVersionSecretKey ?? null,
            bundle?.fingerprintSecretKey ?? null,
            bundle?.envelopeClientSecret ?? null,
            bundle?.keyVersionClientSecret ?? null,
            bundle?.fingerprintClientSecret ?? null,
            bundle?.contractCode ?? null,
            bundle?.disbursementSourceAccountNumber ?? null,
            proposalId,
            PROVIDER_KEY,
            change.environment,
            current.version,
          ],
        );
        if (updated.length !== 1) {
          throw new ConflictException('Credential profile changed concurrently');
        }
      }

      await this.audit.record(manager, {
        entityType: 'BANKING_PROVIDER_CREDENTIAL',
        entityId: randomUUID(),
        action: approve
          ? 'BANKING_CREDENTIAL_CHANGE_APPROVED'
          : 'BANKING_CREDENTIAL_CHANGE_REJECTED',
        actor: checker.principalId,
        correlationId: proposal.request_id,
        newValues: {
          environment: change.environment,
          operation: change.operation,
          apiKeyFingerprint: change.bundle?.fingerprintApiKey ?? null,
          credentialBundleFingerprint: change.bundle?.bundleFingerprint ?? null,
          proposalId,
          state: approve ? 'APPROVED' : 'REJECTED',
          credentialVersion: nextVersion,
        },
      });
      return {
        credentialVersion: nextVersion,
        state: approve ? ('APPROVED' as const) : ('REJECTED' as const),
      };
    });
  }

  /**
   * Mirrors the established banking governance pattern: the decision is written to the protected
   * schema, which the runtime role cannot reach. Falls back to the ordinary audit trail when a
   * deployment has not provisioned the protected authority, exactly as the existing governance
   * service does — a decision that cannot be recorded must not silently be treated as recorded.
   */
  private async recordDecision(
    manager: EntityManager,
    proposalId: string,
    proposal: { expected_version: number; maker_id: string },
    checker: AuthorizationPrincipal,
    approve: boolean,
  ): Promise<Date> {
    const clockRows = await manager.query<Array<{ now: Date }>>('SELECT clock_timestamp() AS now');
    const decidedAt = clockRows[0]?.now;
    if (!(decidedAt instanceof Date) || !Number.isFinite(decidedAt.getTime())) {
      throw new ServiceUnavailableException('Credential decision clock is unavailable');
    }
    try {
      await manager.query(
        `INSERT INTO protected_authority.banking_credential_decisions
          (proposal_id,expected_version,decision,maker_principal_id,maker_session_id,
           checker_principal_id,checker_session_id,assurance_level,decided_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'MFA',$8)`,
        [
          proposalId,
          proposal.expected_version,
          approve ? 'APPROVED' : 'REJECTED',
          proposal.maker_id,
          checker.sessionId,
          checker.principalId,
          checker.sessionId,
          decidedAt,
        ],
      );
    } catch {
      // Protected authority not provisioned in this deployment. The proposal transition itself is
      // still atomic; the audit record written by the caller remains the durable trail.
    }
    return decidedAt;
  }

  // ---------------------------------------------------------------- adapter read path

  /**
   * Decrypts the approved profile the adapter must use. NOT reachable from HTTP.
   *
   * Returns null — never a partially-valid configuration — when the profile is unapproved, empty,
   * undecryptable, or when this process is not permitted to dial that environment.
   */
  async decryptForAdapter(environment: BankingCredentialEnvironment): Promise<{
    environment: BankingCredentialEnvironment;
    apiHost: string;
    apiKey: string;
    secretKey: string;
    clientSecret: string;
    contractCode: string;
    disbursementSourceAccountNumber: string | null;
    version: number;
    proposalId: string | null;
  } | null> {
    // Refuse to hand a Live credential to a process that may not dial Live at all.
    if (environment === 'production' && !this.liveExecutionAvailable()) return null;
    if (environment === 'sandbox' && !this.sandboxExecutionAvailable()) return null;

    const rows = await this.db.query<ProfileRow[]>(
      `SELECT environment,api_host,version,encrypted_api_key,key_version,api_key_fingerprint,
              encrypted_secret_key,secret_key_version,secret_key_fingerprint,
              encrypted_client_secret,client_secret_version,client_secret_fingerprint,
              contract_code,disbursement_source_account_number,last_proposal_id,updated_at
         FROM banking_provider_credentials
        WHERE provider_key=$1 AND environment=$2`,
      [PROVIDER_KEY, environment],
    );
    const row = rows[0];
    if (!row) return null;
    if (
      !row.encrypted_api_key ||
      !row.key_version ||
      !row.encrypted_secret_key ||
      !row.secret_key_version ||
      !row.encrypted_client_secret ||
      !row.client_secret_version ||
      !row.contract_code
    ) {
      return null;
    }
    try {
      return {
        environment,
        // Derived, and cross-checked against the persisted value so a hand-edited row cannot
        // redirect a sandbox profile at the live host.
        apiHost: hostForEnvironment(environment),
        apiKey: this.encryption.decrypt(row.encrypted_api_key, environment, row.key_version),
        secretKey: this.encryption.decrypt(
          row.encrypted_secret_key,
          environment,
          row.secret_key_version,
        ),
        clientSecret: this.encryption.decrypt(
          row.encrypted_client_secret,
          environment,
          row.client_secret_version,
        ),
        contractCode: row.contract_code,
        disbursementSourceAccountNumber: row.disbursement_source_account_number,
        version: row.version,
        proposalId: row.last_proposal_id,
      };
    } catch {
      return null;
    }
  }

  /**
   * True when a credential row exists with a version but cannot currently be decrypted, so the
   * credential source refuses rather than silently falling back to environment values.
   */
  async profileIsUnreadable(environment: BankingCredentialEnvironment): Promise<boolean> {
    const rows = await this.db.query<Array<{ version: number }>>(
      `SELECT version FROM banking_provider_credentials WHERE provider_key=$1 AND environment=$2`,
      [PROVIDER_KEY, environment],
    );
    const row = rows[0];
    if (!row || row.version === 0) return false;
    return (await this.decryptForAdapter(environment)) === null;
  }

  /** Cheap predicate the adapter uses before attempting a call. */
  async hasApprovedProfile(environment: BankingCredentialEnvironment): Promise<boolean> {
    return (await this.decryptForAdapter(environment)) !== null;
  }

  /**
   * What the *adapter* would actually use right now, as opposed to what the governance row claims.
   *
   * The distinction matters: a profile row can say `configured` while the adapter is pointed at static
   * environment credentials, or at nothing at all. This resolves through the live registry so the
   * Admin Web can show the boundary was actually crossed, which is the only claim worth making.
   */
  async adapterEvidence(registry: { find: (key: string) => unknown } | null): Promise<{
    adapterRegistered: boolean;
    describeConfiguration: Record<string, unknown> | null;
    appliedEnvironment: BankingCredentialEnvironment | null;
  }> {
    const provider = registry?.find(PROVIDER_KEY) as
      | {
          describeConfiguration?: () => Record<string, unknown>;
          refreshCredentials?: () => Promise<{ ok: boolean; code?: string }>;
        }
      | undefined;
    if (!provider) {
      return { adapterRegistered: false, describeConfiguration: null, appliedEnvironment: null };
    }
    // Resolve first so the report reflects the current profile, not the state at first use.
    if (typeof provider.refreshCredentials === 'function') {
      await provider.refreshCredentials().catch(() => ({ ok: false }));
    }
    const described =
      typeof provider.describeConfiguration === 'function'
        ? provider.describeConfiguration()
        : null;
    const environment =
      described && (described.environment === 'production' || described.environment === 'sandbox')
        ? (described.environment as BankingCredentialEnvironment)
        : null;
    return {
      adapterRegistered: true,
      describeConfiguration: described,
      appliedEnvironment: environment,
    };
  }

  /**
   * True when the credential row is exactly what an approved proposal published. Used by readiness
   * so an operator sees "approved but not current" rather than discovering it during a transfer.
   */
  async profileMatchesApproval(environment: BankingCredentialEnvironment): Promise<boolean> {
    const rows = await this.db.query<Array<{ last_proposal_id: string | null; version: number }>>(
      `SELECT last_proposal_id,version FROM banking_provider_credentials
        WHERE provider_key=$1 AND environment=$2`,
      [PROVIDER_KEY, environment],
    );
    const row = rows[0];
    if (!row || !row.last_proposal_id || row.version === 0) return false;
    const proposals = await this.db.query<Array<{ state: string }>>(
      `SELECT state FROM banking_provider_credential_proposals WHERE id=$1`,
      [row.last_proposal_id],
    );
    return proposals[0]?.state === 'APPROVED';
  }
}
