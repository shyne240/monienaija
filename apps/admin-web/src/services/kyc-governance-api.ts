import { ApiClient } from './api-client';

export type KycIdentityKind = 'BVN' | 'NIN';
export type KycAssuranceCapability = 'ADDRESS_VERIFICATION' | 'ENHANCED_DUE_DILIGENCE';
export type KycProviderCapability = KycIdentityKind | KycAssuranceCapability;
export const KYC_PROVIDER_CAPABILITIES: readonly KycProviderCapability[] = [
  'BVN',
  'NIN',
  'ADDRESS_VERIFICATION',
  'ENHANCED_DUE_DILIGENCE',
];
export type KycProviderCode = 'MONNIFY' | 'DOJAH' | 'PREMBLY' | 'SYNTHETIC';

export interface KycProviderSetting {
  enabled: boolean;
  capabilities: KycProviderCapability[];
}
export interface KycProviderRoute {
  primary: KycProviderCode | null;
  fallback: KycProviderCode | null;
}
export interface KycProviderConfiguration {
  providers: Record<KycProviderCode, KycProviderSetting>;
  routes: Record<KycProviderCapability, KycProviderRoute>;
}
export interface KycProviderCatalogueCapability {
  code: KycProviderCapability;
  candidate: boolean;
  confirmed: boolean;
  ready: boolean;
}
export interface KycProviderCatalogueItem {
  code: KycProviderCode;
  candidateCapabilities: KycProviderCapability[];
  confirmedCapabilities: KycProviderCapability[];
  testOnly: boolean;
  ready: boolean;
  capabilities: KycProviderCatalogueCapability[];
}
export interface KycProviderWorkspace {
  version: number;
  configuration: KycProviderConfiguration;
  catalogue: KycProviderCatalogueItem[];
}
export interface KycProviderProposal {
  id: string;
  request_id: string;
  expected_version: number;
  configuration: KycProviderConfiguration;
  reason_code: 'INITIAL_SETUP' | 'ROUTING_CHANGE' | 'PROVIDER_DISABLE';
  maker_id: string;
  state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  created_at: string;
  expires_at: string;
}
export interface KycProviderHistory {
  version: number;
  proposal_id: string;
  configuration: KycProviderConfiguration;
  maker_id: string;
  checker_id: string;
  reason_code: string;
  applied_at: string;
}

export interface PremblyCredentialEnvironmentStatus {
  configured: boolean;
  version: number;
  fingerprint: string | null;
  keyVersion: string | null;
  updatedAt: string | null;
}

export interface PremblyCredentialStatus {
  provider: 'PREMBLY';
  encryptionAvailable: boolean;
  sandboxTestEnabled: boolean;
  productionReleased: boolean;
  sandbox: PremblyCredentialEnvironmentStatus;
  production: PremblyCredentialEnvironmentStatus;
}

export interface PremblyCredentialProposal {
  id: string;
  expectedRouteVersion: number;
  expectedCredentialVersion: number;
  environment: 'sandbox' | 'production';
  operation: 'SET' | 'CLEAR';
  fingerprint: string | null;
  makerId: string;
  state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  expiresAt: string;
}

export interface PremblyConnectionTestResult {
  source: 'ACTUAL_PREMBLY_SANDBOX';
  environment: 'sandbox';
  operation: 'BVN_BASIC_TEST_DATA';
  outcome: 'CONNECTED' | 'AUTH_FAILED' | 'INDETERMINATE';
  httpStatus: number | null;
  responseCode: string | null;
  testedAt: string;
}

export type TierEvidenceCode =
  | 'BVN'
  | 'NIN'
  | 'PHONE'
  | 'BIOMETRIC'
  | 'ADDRESS'
  | 'ADDRESS_VERIFICATION'
  | 'UTILITY_BILL'
  | 'GPS'
  | 'IDENTITY_DOCUMENT'
  | 'DATE_OF_BIRTH'
  | 'OCCUPATION'
  | 'SOURCE_OF_FUNDS'
  | 'SOURCE_OF_WEALTH'
  | 'BUSINESS_PURPOSE'
  | 'PEP_SCREENING'
  | 'SANCTIONS_SCREENING'
  | 'CUSTOMER_RISK_ASSESSMENT'
  | 'ENHANCED_DUE_DILIGENCE';
export interface KycTierRequirements {
  all: TierEvidenceCode[];
  any: TierEvidenceCode[][];
}
export interface KycTierPolicyDefinition {
  regulatoryRequirementsConfirmed: true;
  effectiveFrom: string;
  effectiveUntil: string | null;
  regulatory: {
    LEVEL_1: KycTierRequirements;
    LEVEL_2: KycTierRequirements;
    LEVEL_3: KycTierRequirements;
  };
  operator: {
    LEVEL_1: KycTierRequirements;
    LEVEL_2: KycTierRequirements;
    LEVEL_3: KycTierRequirements;
  };
}
export interface KycTierPolicyVersion {
  version: number;
  definition: KycTierPolicyDefinition;
  maker_id: string;
  checker_id: string;
  approved_at: string;
}
export interface KycTierPolicyProposal {
  id: string;
  definition: KycTierPolicyDefinition;
  state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  maker_id: string;
  expected_version: number;
  expires_at: string;
}

export const KycProviderGovernanceApi = {
  workspace: () => ApiClient.get<KycProviderWorkspace>('/internal/kyc/providers'),
  history: () => ApiClient.get<KycProviderHistory[]>('/internal/kyc/providers/history'),
  proposals: () => ApiClient.get<KycProviderProposal[]>('/internal/kyc/providers/proposals'),
  propose: (input: {
    requestId: string;
    expectedVersion: number;
    configuration: KycProviderConfiguration;
    reason: 'INITIAL_SETUP' | 'ROUTING_CHANGE' | 'PROVIDER_DISABLE';
  }) => ApiClient.post<{ id: string; replay: boolean }>('/internal/kyc/providers/proposals', input),
  approve: (proposalId: string) =>
    ApiClient.post<{ version: number; state: 'APPROVED' }>(
      `/internal/kyc/providers/proposals/${encodeURIComponent(proposalId)}/approve`,
    ),
  reject: (proposalId: string) =>
    ApiClient.post<{ version: number; state: 'REJECTED' }>(
      `/internal/kyc/providers/proposals/${encodeURIComponent(proposalId)}/reject`,
    ),
};

export const PremblyCredentialApi = {
  status: () =>
    ApiClient.get<PremblyCredentialStatus>('/internal/kyc/providers/prembly/credentials'),
  proposals: () =>
    ApiClient.get<PremblyCredentialProposal[]>(
      '/internal/kyc/providers/prembly/credential-proposals',
    ),
  propose: (input: {
    requestId: string;
    environment: 'sandbox' | 'production';
    operation: 'SET' | 'CLEAR';
    apiKey?: string;
  }) =>
    ApiClient.post<{ id: string; replay: boolean }>(
      '/internal/kyc/providers/prembly/credential-proposals',
      input,
    ),
  approve: (proposalId: string) =>
    ApiClient.post<{ credentialVersion: number; state: 'APPROVED' }>(
      `/internal/kyc/providers/prembly/credential-proposals/${encodeURIComponent(proposalId)}/approve`,
    ),
  reject: (proposalId: string) =>
    ApiClient.post<{ credentialVersion: number; state: 'REJECTED' }>(
      `/internal/kyc/providers/prembly/credential-proposals/${encodeURIComponent(proposalId)}/reject`,
    ),
  testSandboxConnection: () =>
    ApiClient.post<PremblyConnectionTestResult>(
      '/internal/kyc/providers/prembly/test-connection',
      {},
    ),
};

export const TIER_EVIDENCE_CODES: readonly TierEvidenceCode[] = [
  'BVN',
  'NIN',
  'PHONE',
  'BIOMETRIC',
  'ADDRESS',
  'ADDRESS_VERIFICATION',
  'UTILITY_BILL',
  'GPS',
  'IDENTITY_DOCUMENT',
  'DATE_OF_BIRTH',
  'OCCUPATION',
  'SOURCE_OF_FUNDS',
  'SOURCE_OF_WEALTH',
  'BUSINESS_PURPOSE',
  'PEP_SCREENING',
  'SANCTIONS_SCREENING',
  'CUSTOMER_RISK_ASSESSMENT',
  'ENHANCED_DUE_DILIGENCE',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value === value.trim();
const isDateText = (value: unknown): value is string =>
  isText(value) && Number.isFinite(Date.parse(value));

function validEvidenceList(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every((code) => TIER_EVIDENCE_CODES.includes(code as TierEvidenceCode)) &&
    new Set(value).size === value.length
  );
}

function validRequirements(value: unknown): boolean {
  if (!isRecord(value) || !validEvidenceList(value.all)) return false;
  if (!Array.isArray(value.any)) return false;
  const groups = new Set<string>();
  for (const group of value.any) {
    if (!Array.isArray(group) || group.length === 0 || !validEvidenceList(group)) return false;
    const key = [...group].sort().join('|');
    if (groups.has(key)) return false;
    groups.add(key);
  }
  return true;
}

function validTierLevels(value: unknown): boolean {
  return (
    isRecord(value) &&
    validRequirements(value.LEVEL_1) &&
    validRequirements(value.LEVEL_2) &&
    validRequirements(value.LEVEL_3)
  );
}

/**
 * A recorded tier-policy definition is only usable as the editor baseline when
 * every level carries documented evidence codes and a coherent effective
 * window. Anything else fails the read closed instead of seeding a proposal
 * from a partially understood policy.
 */
export function validKycTierPolicyDefinition(value: unknown): value is KycTierPolicyDefinition {
  return (
    isRecord(value) &&
    value.regulatoryRequirementsConfirmed === true &&
    isDateText(value.effectiveFrom) &&
    (value.effectiveUntil === null ||
      (isDateText(value.effectiveUntil) &&
        Date.parse(value.effectiveUntil) > Date.parse(value.effectiveFrom))) &&
    validTierLevels(value.regulatory) &&
    validTierLevels(value.operator)
  );
}

export function validKycTierPolicyVersions(value: unknown): value is KycTierPolicyVersion[] {
  if (!Array.isArray(value)) return false;
  let previous = Number.POSITIVE_INFINITY;
  for (const item of value) {
    if (!isRecord(item)) return false;
    if (!Number.isSafeInteger(item.version) || (item.version as number) < 1) return false;
    // The editor treats the first row as the head version, so the read must
    // actually be in strictly descending version order.
    if ((item.version as number) >= previous) return false;
    previous = item.version as number;
    if (!validKycTierPolicyDefinition(item.definition)) return false;
    if (!isText(item.maker_id) || !isText(item.checker_id) || !isDateText(item.approved_at))
      return false;
  }
  return true;
}

export function validKycTierPolicyProposals(value: unknown): value is KycTierPolicyProposal[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !isText(item.id) || ids.has(item.id)) return false;
    ids.add(item.id);
    if (!validKycTierPolicyDefinition(item.definition)) return false;
    if (!['REQUESTED', 'APPROVED', 'REJECTED'].includes(item.state as string)) return false;
    if (!isText(item.maker_id)) return false;
    if (!Number.isSafeInteger(item.expected_version) || (item.expected_version as number) < 0)
      return false;
    if (!isDateText(item.expires_at)) return false;
  }
  return true;
}

export const KycTierPolicyApi = {
  versions: async (): Promise<KycTierPolicyVersion[]> => {
    const value: unknown = await ApiClient.get('/internal/kyc/tier-policies');
    if (!validKycTierPolicyVersions(value))
      throw new Error('Published tier-policy versions could not be verified.');
    return value;
  },
  proposals: async (): Promise<KycTierPolicyProposal[]> => {
    const value: unknown = await ApiClient.get('/internal/kyc/tier-policies/proposals');
    if (!validKycTierPolicyProposals(value))
      throw new Error('Tier-policy proposals could not be verified.');
    return value;
  },
  propose: (input: {
    requestId: string;
    expectedVersion: number;
    definition: KycTierPolicyDefinition;
  }) =>
    ApiClient.post<{ id: string; replay: boolean }>('/internal/kyc/tier-policies/proposals', input),
  approve: (proposalId: string) =>
    ApiClient.post<{ version: number; state: 'APPROVED' }>(
      `/internal/kyc/tier-policies/proposals/${encodeURIComponent(proposalId)}/approve`,
    ),
  reject: (proposalId: string) =>
    ApiClient.post<{ version: number; state: 'REJECTED' }>(
      `/internal/kyc/tier-policies/proposals/${encodeURIComponent(proposalId)}/reject`,
    ),
};

export function createKycRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  throw new Error('This browser is not secure enough. Open the page again from the right address.');
}
