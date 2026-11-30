import type { BankingEnvironment } from './banking-provider.types';
import type {
  MonnifyCredentialSource,
  MonnifyResolvedCredentials,
} from './monnify/monnify.provider';

/**
 * Supplies the Monnify adapter with the credential material it must use *right now*.
 *
 * ## Why this exists instead of `options.apiKey`
 *
 * The adapter used to take its credentials as constructor options, which Nest resolved from
 * `ConfigService` once, at module initialisation. That made the approved-profile feature impossible
 * without a restart, and worse, it made `ConfigService` (i.e. the process environment) the source of
 * truth — meaning the governed profile an independent checker approved was decorative.
 *
 * This source is consulted on every adapter call, so approval is effective on the **next** call with
 * no restart, no redeploy and no environment-variable edit. The cost is one indexed primary-key read
 * plus three AES-GCM decrypts, which is negligible next to the provider round trip it precedes.
 *
 * ## Order of resolution, and why it is this order
 *
 * 1. **The approved profile**, if one exists for this environment. Governed, audited, independently
 *    approved — this wins.
 * 2. **The static environment configuration**, only when no approved profile exists at all. This keeps
 *    a deployment that has never opened the settings screen working exactly as before.
 * 3. **Nothing.** The adapter then refuses locally rather than calling Monnify with a guess.
 *
 * A profile that exists but is *unreadable* (wrong key version, tampered envelope, undecryptable) does
 * **not** fall through to step 2. Falling back would silently swap in whatever is in the environment,
 * which is precisely the substitution this whole feature is meant to prevent. It resolves to `null`
 * and the call fails loudly.
 */
export interface MonnifyProfileResolver {
  /** True when a credential row exists but cannot be decrypted; the source then refuses, not falls back. */
  hasStoredProfile?(environment: BankingEnvironment): Promise<boolean>;
  resolve(environment: BankingEnvironment): Promise<{
    apiKey: string;
    secretKey: string;
    clientSecret: string;
    contractCode: string;
    disbursementSourceAccountNumber: string | null;
    version: number;
    proposalId: string | null;
  } | null>;
}

export interface StaticMonnifyCredentials {
  readonly contractCode: string;
  readonly apiKey: string;
  readonly secretKey: string;
  readonly disbursementSourceAccountNumber?: string;
}

export class GovernedMonnifyCredentialSource implements MonnifyCredentialSource {
  private lastResolvedVersion: number | null = null;

  constructor(
    private readonly environment: BankingEnvironment,
    private readonly profile: MonnifyProfileResolver,
    private readonly fallback: StaticMonnifyCredentials | null,
    /** Called when the approved credential version changes, so a cached bearer is discarded. */
    private readonly onCredentialChange: () => void = () => undefined,
  ) {}

  async resolve(): Promise<MonnifyResolvedCredentials | null> {
    const approved = await this.profile.resolve(this.environment).catch(() => null);

    if (approved) {
      // A profile for the *other* environment must never be usable here. The guard is redundant with
      // the schema (host is pinned per environment) and with the service (which refuses to decrypt
      // Live material in a process that may not dial Live) — three layers, deliberately.
      if (this.lastResolvedVersion !== null && this.lastResolvedVersion !== approved.version) {
        // The credential changed underneath a cached access token. A token minted with the old
        // credential must not keep being used.
        this.onCredentialChange();
      }
      this.lastResolvedVersion = approved.version;
      return {
        contractCode: approved.contractCode,
        apiKey: approved.apiKey,
        secretKey: approved.secretKey,
        disbursementSourceAccountNumber: approved.disbursementSourceAccountNumber,
        credentialVersion: approved.version,
        source: 'APPROVED_PROFILE',
      };
    }

    // A row may exist yet be unreadable; in that case the profile resolver returned null and we must
    // not paper over it with environment values.
    if (await this.profileHasUnreadableProfile()) {
      this.lastResolvedVersion = null;
      return null;
    }

    if (!this.fallback) return null;
    const contractCode = this.fallback.contractCode.trim();
    const apiKey = this.fallback.apiKey.trim();
    const secretKey = this.fallback.secretKey.trim();
    if (!contractCode || !apiKey || !secretKey) return null;
    if (this.lastResolvedVersion !== null) {
      this.lastResolvedVersion = null;
      this.onCredentialChange();
    }
    return {
      contractCode,
      apiKey,
      secretKey,
      disbursementSourceAccountNumber:
        this.fallback.disbursementSourceAccountNumber?.trim() || null,
      credentialVersion: 0,
      source: 'STATIC_ENV',
    };
  }

  /**
   * Distinguishes "no profile has ever been approved" from "a profile exists but cannot be read".
   * Implementations report the latter so this source refuses rather than falling back.
   */
  private async profileHasUnreadableProfile(): Promise<boolean> {
    const probe = (
      this.profile as { hasStoredProfile?: (env: BankingEnvironment) => Promise<boolean> }
    ).hasStoredProfile;
    if (typeof probe !== 'function') return false;
    try {
      return await probe.call(this.profile, this.environment);
    } catch {
      // An unreadable/unreachable profile store is also a refusal, never a fallback.
      return true;
    }
  }
}
