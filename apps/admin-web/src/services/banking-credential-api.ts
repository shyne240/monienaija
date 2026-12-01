import { ApiClient } from './api-client';

/**
 * Monnify Banking credential profiles — Sandbox and Live, from the Admin Web.
 *
 * The shape of this client is itself a security statement: there is no field anywhere in it that
 * carries a credential *out* of the server. Reading a profile returns masked fingerprints
 * (`****7f3a`), a version, and timestamps. The only direction a secret travels is *in*, once, on
 * `propose()` — after which the server stores an encrypted envelope and never returns it.
 *
 * Two consequences worth stating plainly to whoever reads this next:
 *
 * 1. There is no "reveal" call and cannot be one. A profile can only be *replaced* by an approved
 *    change, never read back.
 * 2. `liveExecutionAvailable` is a server fact, not a UI preference. A Live profile is always
 *    *editable* — so the flow can be exercised and reviewed — but the server reports whether it may
 *    actually be dialled, and the screen must not imply otherwise.
 */

export type BankingCredentialEnvironmentName = 'sandbox' | 'production';
export type CredentialOperation = 'SET' | 'CLEAR';

export interface BankingCredentialProfileStatus {
  environment: BankingCredentialEnvironmentName;
  /** Derived server-side from the environment. Never editable, never accepted from input. */
  apiHost: string;
  configured: boolean;
  version: number;
  apiKeyFingerprint: string | null;
  secretKeyFingerprint: string | null;
  clientSecretFingerprint: string | null;
  contractCodeMasked: string | null;
  disbursementSourceAccountNumberMasked: string | null;
  keyVersion: string | null;
  updatedAt: string | null;
  lastProposalId: string | null;
  /** False when this process may not dial this environment at all. */
  selectable: boolean;
}

/**
 * What the adapter — not the governance row — actually resolved on its last check.
 *
 * This is the only field on the screen that reflects the code path that would move money, so the
 * settings view shows it alongside the profile status rather than deferring to it.
 */
export interface BankingAdapterEvidence {
  adapterRegistered: boolean;
  describeConfiguration: {
    provider?: string;
    environment?: string;
    contractCodePresent?: boolean;
    credentialSource?: 'APPROVED_PROFILE' | 'STATIC_ENV' | 'UNRESOLVED';
    credentialVersion?: number | null;
  } | null;
  appliedEnvironment: 'sandbox' | 'production' | null;
}

export interface BankingCredentialProfiles {
  providerKey: 'MONNIFY';
  adapter: BankingAdapterEvidence;
  encryptionAvailable: boolean;
  /** Whether this deployment may actually place Live calls. Reported, never assumed. */
  liveExecutionAvailable: boolean;
  /** Live can always be *defined*; only its *use* is gated. */
  liveProfileEditable: boolean;
  activeEnvironment: BankingCredentialEnvironmentName;
  sandbox: BankingCredentialProfileStatus;
  production: BankingCredentialProfileStatus;
}

export interface BankingCredentialProposal {
  id: string;
  requestId: string;
  environment: BankingCredentialEnvironmentName;
  operation: CredentialOperation;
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

export interface BankingCredentialProposeInput {
  requestId: string;
  environment: BankingCredentialEnvironmentName;
  operation: CredentialOperation;
  reason: string;
  credentials?: {
    apiKey: string;
    secretKey: string;
    clientSecret: string;
    contractCode: string;
    disbursementSourceAccountNumber?: string;
  };
}

/**
 * Request id, generated client-side so a retry of the same submission is idempotent rather than a
 * duplicate proposal. Matches the KYC governance convention.
 */
export function bankingCredentialRequestId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  // RFC 4122 v4 layout.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const BankingCredentialProfileApi = {
  status: () => ApiClient.get<BankingCredentialProfiles>('/internal/banking/credential-profiles'),
  proposals: () =>
    ApiClient.get<BankingCredentialProposal[]>('/internal/banking/credential-profiles/proposals'),
  propose: (input: BankingCredentialProposeInput) =>
    ApiClient.post<{ id: string; replay: boolean }>(
      '/internal/banking/credential-profiles/proposals',
      input,
    ),
  approve: (proposalId: string) =>
    ApiClient.post<{ credentialVersion: number; state: 'APPROVED' }>(
      `/internal/banking/credential-profiles/proposals/${proposalId}/approve`,
      {},
    ),
  reject: (proposalId: string) =>
    ApiClient.post<{ credentialVersion: number; state: 'REJECTED' }>(
      `/internal/banking/credential-profiles/proposals/${proposalId}/reject`,
      {},
    ),
};
