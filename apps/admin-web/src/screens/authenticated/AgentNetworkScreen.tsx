import './operational-surfaces.css';
import './agent-network-redesign.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader, ScrollRegion } from '../../design-system/primitives';
import { EmptyState, ErrorState, LoadingState } from '../../design-system/workflow-states';
import { formatMinorUnits } from '../../utils/financial-display';
import { ApiClient } from '../../services/api-client';
import {
  CANONICAL_AGENT_SERVICES,
  createAgentApplicationDraft,
  extractClassRequirementKeys,
  submitAgentApplicationDraft,
  updateAgentApplicationDraft,
  updateAgentOutletMetadata,
  updateAgentTerminalMetadata,
} from '../../services/ordinary-agent-admin-api';
import { useAuthStore } from '../../store/auth-store';
import { AgentFundingPanel } from './AgentFundingPanel';
import { AgentFundingDenied, capabilitiesFromScopes } from './AgentFundingDenied';
import { AgentCredentialPanel } from './AgentCredentialPanel';
import {
  AgentClassAssignmentPanel,
  type AgentClassOption,
} from '../../components/AgentClassAssignmentPanel';
import {
  type AgentClassHistoryEntry,
  type AgentClassImpact,
  type AgentClassOnboardingDefault,
  type AgentClassReadiness,
  fetchAgentClassHistory,
  fetchAgentClassOnboardingDefault,
  fetchAgentClassReadiness,
  previewAgentClassImpact,
  switchAgentClass,
} from '../../services/agent-class-lifecycle-api';
import { AgentOnboardingPreActivationPanel } from '../../components/AgentOnboardingPreActivationPanel';
import { AgentUnifiedHistoryPanel } from '../../components/AgentUnifiedHistoryPanel';
import { AgentTransactionPinSupportPanel } from '../../components/AgentTransactionPinSupportPanel';

interface Agent {
  id: string;
  reference: string;
  status: string;
  agentClassId: string | null;
  originApplicationId?: string | null;
  /**
   * Recorded business name from the origin onboarding application, when one was recorded.
   * Display and search context only: the reference stays the Agent's identifier, and rows with
   * the same (or no) name are told apart by it.
   */
  businessName?: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Optimistic-lock version, returned by GET /internal/agents/:id. Optional because older mocks and
   * fixtures may omit it; when absent the switch simply omits `expectedVersion` and the server
   * still serializes concurrent switches on the Agent row lock.
   */
  version?: number;
}

const DIRECTORY_PAGE_SIZE = 20;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_DIRECTORY_FILTERS = { search: '', agentClassId: '', aggregatorId: '', sort: 'newest' };

interface AgentClassFullOption extends AgentClassOption {
  reference?: string;
  requiredInformation?: unknown | null;
  requiredDocumentCategories?: unknown | null;
  /** Server-assigned creation time. Ordering is NOT approval: only a policy or configuration
   *  record can appoint an onboarding default, so nothing here is treated as one. */
  createdAt?: string;
  applicableServices?: unknown;
}

interface AgentFinancialPosition {
  agentId: string;
  currency: string;
  balanceMinor: string;
  availableBalanceMinor?: string;
  walletExists: boolean;
  walletId: string | null;
  status?: string | null;
}

interface AgentReceivingNumberView {
  agentId: string;
  receivingNumber: string | null;
  status: string;
}

interface AgentApplicationRecord {
  id: string;
  reference: string;
  agentClassId: string;
  status: 'DRAFT' | 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | string;
  applicantReference: string;
  businessName: string | null;
  contactEmail: string | null;
  payload?: Record<string, unknown> | null;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  version?: number;
  agentId: string | null;
  linkedAgentStatus?: string | null;
  rejectionReason: string | null;
  createdAt: string;
  /**
   * Computed server-side: true when the signed-in operator is the one who submitted this
   * application, in which case they may not approve it. Only the boolean is sent — other
   * operators' principal ids never reach the browser.
   */
  selfSubmitted?: boolean;
}

interface AgentApplicationFormState {
  applicantReference: string;
  agentClassId: string;
  agentClassReference: string;
  businessName: string;
  contactEmail: string;
  contactPersonName: string;
  contactPhone: string;
  businessAddress: string;
  city: string;
  state: string;
  registrationNumber: string;
  kycDocumentReference: string;
  notes: string;
  classInformation: Record<string, string>;
  documentEvidence: Record<string, string>;
  preservedExtraPayload: Record<string, unknown>;
}

const EMPTY_APPLICATION_FORM: AgentApplicationFormState = {
  applicantReference: '',
  agentClassId: '',
  agentClassReference: '',
  businessName: '',
  contactEmail: '',
  contactPersonName: '',
  contactPhone: '',
  businessAddress: '',
  city: '',
  state: '',
  registrationNumber: '',
  kycDocumentReference: '',
  notes: '',
  classInformation: {},
  documentEvidence: {},
  preservedExtraPayload: {},
};

const KNOWN_PAYLOAD_KEYS = new Set([
  'contactPersonName',
  'contactPhone',
  'businessAddress',
  'city',
  'state',
  'registrationNumber',
  'kycDocumentReference',
  'notes',
  'classInformation',
  'documentEvidence',
]);

function stringField(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

/** Recorded text the console may present as verified: unpadded and control-free. */
export function isVerifiedRecordedText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.trim() === value &&
    !CONTROL_CHARACTER_PATTERN.test(value)
  );
}

function isVerifiedNullableText(value: unknown): boolean {
  return value === null || value === undefined || isVerifiedRecordedText(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isVerifiedTimestamp(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    isVerifiedRecordedText(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function stringMapField(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // Only recorded strings are editable evidence. Coercing an object/number/boolean
    // here would write "[object Object]" (or a guessed rendering) back over the
    // recorded class information on the next draft save.
    if (typeof v === 'string' && isVerifiedRecordedText(k)) out[k] = v;
  }
  return out;
}

export function hydrateApplicationForm(record: AgentApplicationRecord): AgentApplicationFormState {
  const rawPayload =
    record.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
      ? record.payload
      : {};
  const preservedExtraPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawPayload)) {
    if (!KNOWN_PAYLOAD_KEYS.has(k)) preservedExtraPayload[k] = v;
  }

  return {
    applicantReference: stringField(record.applicantReference),
    agentClassId: stringField(record.agentClassId),
    agentClassReference: '',
    businessName: stringField(record.businessName),
    contactEmail: stringField(record.contactEmail),
    contactPersonName: stringField(rawPayload.contactPersonName),
    contactPhone: stringField(rawPayload.contactPhone),
    businessAddress: stringField(rawPayload.businessAddress),
    city: stringField(rawPayload.city),
    state: stringField(rawPayload.state),
    registrationNumber: stringField(rawPayload.registrationNumber),
    kycDocumentReference: stringField(rawPayload.kycDocumentReference),
    notes: stringField(rawPayload.notes),
    classInformation: stringMapField(rawPayload.classInformation),
    documentEvidence: stringMapField(rawPayload.documentEvidence),
    preservedExtraPayload,
  };
}

function buildApplicationPayload(form: AgentApplicationFormState): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...form.preservedExtraPayload };
  if (form.contactPersonName.trim()) payload.contactPersonName = form.contactPersonName.trim();
  if (form.contactPhone.trim()) payload.contactPhone = form.contactPhone.trim();
  if (form.businessAddress.trim()) payload.businessAddress = form.businessAddress.trim();
  if (form.city.trim()) payload.city = form.city.trim();
  if (form.state.trim()) payload.state = form.state.trim();
  if (form.registrationNumber.trim()) payload.registrationNumber = form.registrationNumber.trim();
  if (form.kycDocumentReference.trim())
    payload.kycDocumentReference = form.kycDocumentReference.trim();
  if (form.notes.trim()) payload.notes = form.notes.trim();

  const cleanedClassInfo: Record<string, string> = {};
  for (const [k, v] of Object.entries(form.classInformation)) {
    if (v.trim()) cleanedClassInfo[k] = v.trim();
  }
  if (Object.keys(cleanedClassInfo).length > 0) payload.classInformation = cleanedClassInfo;

  const cleanedDocs: Record<string, string> = {};
  for (const [k, v] of Object.entries(form.documentEvidence)) {
    if (v.trim()) cleanedDocs[k] = v.trim();
  }
  if (Object.keys(cleanedDocs).length > 0) payload.documentEvidence = cleanedDocs;

  return payload;
}

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LimitCatalogOption {
  code: string;
  name?: string;
  isActive?: boolean;
}

interface WalletTransferRow {
  id: string;
  direction?: string;
  amountMinor: string;
  currency: string;
  status: string;
  reference?: string | null;
  createdAt: string;
}

interface AgentCashToCashRow {
  id: string;
  beneficiaryPhoneMasked: string;
  principalMinor: string;
  currency: string;
  status: string;
  redemptionMethod: string | null;
  reference: string | null;
  createdAt: string;
}

// These two endpoints have different identities: wallet history uses transferId,
// while Cash-to-Cash rows carry an Agent id and an already masked phone.
function walletHistoryRows(response: any): WalletTransferRow[] | null {
  if (!Array.isArray(response?.items) || response.items.length > 10) return null;
  const ids = new Set<string>();
  const rows: WalletTransferRow[] = [];
  for (const row of response.items) {
    if (
      !row ||
      typeof row.transferId !== 'string' ||
      !row.transferId ||
      ids.has(row.transferId) ||
      !['SENT', 'RECEIVED'].includes(row.direction) ||
      typeof row.amountMinor !== 'string' ||
      !/^-?\d+$/.test(row.amountMinor) ||
      typeof row.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(row.currency) ||
      typeof row.status !== 'string' ||
      !row.status ||
      (row.reference !== null && typeof row.reference !== 'string')
    )
      return null;
    ids.add(row.transferId);
    rows.push({
      id: row.transferId,
      direction: row.direction,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.status,
      reference: row.reference,
      createdAt: row.createdAt,
    });
  }
  return rows;
}
function c2cHistoryRows(response: any, agentId: string): AgentCashToCashRow[] | null {
  if (!Array.isArray(response?.data) || response.data.length > 10) return null;
  const ids = new Set<string>();
  const rows: AgentCashToCashRow[] = [];
  for (const row of response.data) {
    if (
      !row ||
      typeof row.id !== 'string' ||
      !row.id ||
      ids.has(row.id) ||
      row.agentId !== agentId ||
      typeof row.beneficiaryPhoneMasked !== 'string' ||
      !/^•{4,}(?:\d{4})?$/.test(row.beneficiaryPhoneMasked) ||
      typeof row.principalMinor !== 'string' ||
      !/^-?\d+$/.test(row.principalMinor) ||
      typeof row.currency !== 'string' ||
      !/^[A-Z]{3}$/.test(row.currency) ||
      !['UNCLAIMED', 'CLAIMED', 'EXPIRED'].includes(row.status) ||
      (row.reference !== null && typeof row.reference !== 'string') ||
      ![null, 'CUSTOMER_WALLET', 'AGENT_CASH'].includes(row.redemptionMethod)
    )
      return null;
    ids.add(row.id);
    rows.push({
      id: row.id,
      beneficiaryPhoneMasked: row.beneficiaryPhoneMasked,
      principalMinor: row.principalMinor,
      currency: row.currency,
      status: row.status,
      reference: row.reference,
      redemptionMethod: row.redemptionMethod,
      createdAt: row.createdAt,
    });
  }
  return rows;
}

interface OutletRecord {
  id: string;
  agentId: string;
  reference: string;
  code: string | null;
  name: string;
  displayName: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  status: string;
  version: number;
}

interface TerminalRecord {
  id: string;
  agentId: string;
  outletId: string;
  reference: string;
  code: string | null;
  label: string | null;
  serialNumber: string | null;
  status: string;
  version: number;
}

type EstateInspection =
  | { kind: 'outlet'; outlet: OutletRecord; terminals: TerminalRecord[] }
  | { kind: 'terminal'; terminal: TerminalRecord };

interface AgentLimitAssignmentRecord {
  id: string;
  limitProfileCode: string;
  subjectType: string;
  subjectId: string | null;
  precedence?: number;
  isActive: boolean;
  version?: number;
  effectiveFrom?: string | null;
}

export function validOutlet(value: any, agentId: string): value is OutletRecord {
  return (
    isPlainRecord(value) &&
    isVerifiedRecordedText(value.id) &&
    !/\s/.test(value.id) &&
    value.agentId === agentId &&
    isVerifiedRecordedText(value.reference) &&
    // Creation and metadata saves both require a name of at least two characters;
    // a blank recorded name is not a verified outlet identity.
    isVerifiedRecordedText(value.name) &&
    value.name.length >= 2 &&
    ['code', 'displayName', 'addressLine', 'city', 'state', 'country'].every((key) =>
      isVerifiedNullableText(value[key]),
    ) &&
    ['ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(value.status as string) &&
    Number.isSafeInteger(value.version) &&
    (value.version as number) > 0
  );
}
export function validTerminal(value: any, agentId: string): value is TerminalRecord {
  return (
    isPlainRecord(value) &&
    isVerifiedRecordedText(value.id) &&
    !/\s/.test(value.id) &&
    value.agentId === agentId &&
    isVerifiedRecordedText(value.outletId) &&
    !/\s/.test(value.outletId) &&
    isVerifiedRecordedText(value.reference) &&
    ['code', 'label', 'serialNumber'].every((key) => isVerifiedNullableText(value[key])) &&
    ['ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(value.status as string) &&
    Number.isSafeInteger(value.version) &&
    (value.version as number) > 0
  );
}

function hasDuplicateEstateIdentity(
  rows: Array<{ id: string; reference: string; code: string | null }>,
): boolean {
  const ids = new Set<string>();
  const references = new Set<string>();
  const codes = new Set<string>();
  for (const row of rows) {
    // Codes are recorded upper-cased on creation, so identity is case-insensitive.
    const code = row.code?.toUpperCase();
    if (ids.has(row.id) || references.has(row.reference) || (code && codes.has(code)))
      return true;
    ids.add(row.id);
    references.add(row.reference);
    if (code) codes.add(code);
  }
  return false;
}

/**
 * G04: the whole estate read is verified together, so a terminal cannot be
 * presented under an outlet outside this Agent's estate and two outlets or
 * terminals cannot share the reference/code staff use to tell them apart.
 */
export function validEstateLists(
  outletRows: unknown,
  terminalRows: unknown,
  agentId: string,
): outletRows is OutletRecord[] {
  if (
    !Array.isArray(outletRows) ||
    !outletRows.every((row) => validOutlet(row, agentId)) ||
    !Array.isArray(terminalRows) ||
    !terminalRows.every((row) => validTerminal(row, agentId)) ||
    hasDuplicateEstateIdentity(outletRows) ||
    hasDuplicateEstateIdentity(terminalRows)
  )
    return false;
  const serials = terminalRows
    .map((row) => row.serialNumber)
    .filter((serial): serial is string => serial != null);
  if (new Set(serials).size !== serials.length) return false;
  const outletIds = new Set(outletRows.map((row) => row.id));
  return terminalRows.every((row) => outletIds.has(row.outletId));
}
function validAgentLimit(value: any, agentId: string): value is AgentLimitAssignmentRecord {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof value.id === 'string' &&
    !!value.id.trim() &&
    value.subjectType === 'AGENT' &&
    value.subjectId === agentId &&
    typeof value.limitProfileCode === 'string' &&
    !!value.limitProfileCode.trim() &&
    typeof value.isActive === 'boolean' &&
    Number.isSafeInteger(value.version) &&
    value.version > 0
  );
}
/** G20: an Agent row/detail is only reopened when its recorded identity verifies. */
export function validAgentRecord(value: any): value is Agent {
  return (
    isPlainRecord(value) &&
    isVerifiedRecordedText(value.id) &&
    !/\s/.test(value.id) &&
    isVerifiedRecordedText(value.reference) &&
    ['PENDING', 'ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(value.status as string) &&
    isVerifiedNullableText(value.agentClassId) &&
    isVerifiedNullableText(value.originApplicationId) &&
    isVerifiedNullableText(value.businessName) &&
    (value.createdAt === undefined || isVerifiedTimestamp(value.createdAt as string)) &&
    (value.updatedAt === undefined || isVerifiedTimestamp(value.updatedAt as string)) &&
    (value.version === undefined ||
      (Number.isSafeInteger(value.version) && (value.version as number) > 0))
  );
}

/**
 * G20: the reopened Agent's financial position. Optional fields stay optional
 * (older projections omit them), but a carried balance, currency or wallet
 * identity must verify, and "no wallet" cannot hide a recorded wallet id.
 */
export function validAgentFinancialPosition(
  value: any,
  agentId: string,
): value is AgentFinancialPosition {
  return (
    isPlainRecord(value) &&
    value.agentId === agentId &&
    typeof value.walletExists === 'boolean' &&
    (value.walletExists
      ? isVerifiedRecordedText(value.walletId) && !/\s/.test(value.walletId)
      : value.walletId === null || value.walletId === undefined) &&
    (value.currency === undefined ||
      (typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency))) &&
    (value.balanceMinor === undefined ||
      (typeof value.balanceMinor === 'string' && /^-?\d+$/.test(value.balanceMinor))) &&
    (value.availableBalanceMinor === undefined ||
      (typeof value.availableBalanceMinor === 'string' &&
        /^-?\d+$/.test(value.availableBalanceMinor))) &&
    isVerifiedNullableText(value.status)
  );
}

/** G22: an audit reason staff typed must reach the record exactly as readable text. */
export function validLifecycleReason(value: string): boolean {
  return !CONTROL_CHARACTER_PATTERN.test(value);
}

/**
 * G23: a lifecycle receipt is only "recorded" when it echoes this Agent, the
 * requested status and, where carried, the same reference/class with an
 * advanced version. Absent optional fields stay absent rather than invented.
 */
export function validAgentLifecycleReceipt(
  value: any,
  agent: Pick<Agent, 'id' | 'reference' | 'agentClassId' | 'version'>,
  expectedStatus: string,
): boolean {
  return (
    isPlainRecord(value) &&
    value.id === agent.id &&
    value.status === expectedStatus &&
    (value.reference === undefined || value.reference === agent.reference) &&
    (value.agentClassId === undefined || value.agentClassId === agent.agentClassId) &&
    (value.version === undefined ||
      (Number.isSafeInteger(value.version) &&
        (value.version as number) > 0 &&
        (agent.version === undefined || (value.version as number) > agent.version))) &&
    (value.updatedAt === undefined || isVerifiedTimestamp(value.updatedAt as string))
  );
}

function operationUncertain(error: any): boolean {
  return ![400, 401, 403, 404, 422].includes(error?.status);
}
const nullableTrim = (value: string) => value.trim() || null;

export interface AgentNetworkScreenProps {
  initialAgentId?: string;
  initialOpenApplications?: boolean;
  onNavigateToSupportTickets?: (agentId: string) => void;
  onAgentGuardChange?: (guarded: boolean, busy: boolean) => void;
  /** Opens a posted funding journal in the existing Ledger workspace. */
  onOpenJournal?: (journalId: string) => void;
}

function formatMinor(minorRaw: string | undefined | null, currency?: string): string {
  if (minorRaw === undefined || minorRaw === null) return 'Amount unavailable';
  if (!currency) return `${formatMinorUnits(minorRaw, '').trim()} (currency unavailable)`;
  if (currency !== 'NGN') return formatMinorUnits(minorRaw, currency);
  try {
    const minor = BigInt(minorRaw);
    const negative = minor < 0n;
    const abs = negative ? -minor : minor;
    const whole = (abs / 100n).toLocaleString('en-NG');
    const frac = String(abs % 100n).padStart(2, '0');
    return `${negative ? '-' : ''}${currency} ${whole}.${frac}`;
  } catch {
    return `${currency} ${minorRaw}`;
  }
}

/** A reopened Agent record is shown as recorded state, so every carried field must verify:
 * a malformed class/name/date/version must not seed the workspace or a class switch. */
export function validAgentDetail(value: unknown, requestedId: string): value is Agent {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const agent = value as Record<string, unknown>;
  const text = (field: unknown): field is string =>
    typeof field === 'string' &&
    field.trim() !== '' &&
    field === field.trim() &&
    !/[\u0000-\u001f\u007f]/.test(field);
  const optionalText = (field: unknown) => field === null || field === undefined || text(field);
  const time = (field: unknown) =>
    field === undefined ||
    (typeof field === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(field) &&
      Number.isFinite(Date.parse(field)));
  return (
    typeof agent.id === 'string' &&
    agent.id.toLowerCase() === requestedId.toLowerCase() &&
    text(agent.reference) &&
    ['PENDING', 'ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(agent.status as string) &&
    optionalText(agent.agentClassId) &&
    optionalText(agent.originApplicationId) &&
    optionalText(agent.businessName) &&
    time(agent.createdAt) &&
    time(agent.updatedAt) &&
    (typeof agent.createdAt !== 'string' ||
      typeof agent.updatedAt !== 'string' ||
      Date.parse(agent.updatedAt) >= Date.parse(agent.createdAt)) &&
    (agent.version === undefined ||
      (Number.isSafeInteger(agent.version) && (agent.version as number) >= 1))
  );
}

export function canPerformAgentLifecycle(
  action: 'suspend' | 'terminate' | 'reactivate' | 'activate',
  currentStatus: string,
): boolean {
  switch (action) {
    case 'activate':
      return currentStatus === 'PENDING';
    case 'suspend':
      return currentStatus === 'ACTIVE';
    case 'reactivate':
      return currentStatus === 'SUSPENDED';
    case 'terminate':
      // An unknown recorded status is not a licence to terminate.
      return ['PENDING', 'ACTIVE', 'SUSPENDED'].includes(currentStatus);
    default:
      return false;
  }
}

function estateCreationPath(
  agentId: string,
  collection: 'outlets' | 'terminals',
  aggregatorId: string,
) {
  const base = aggregatorId
    ? `/internal/aggregators/${encodeURIComponent(aggregatorId)}`
    : '/internal';
  return `${base}/agents/${encodeURIComponent(agentId)}/${collection}`;
}

function EstateAggregatorField({
  kind,
  value,
  disabled,
  onChange,
}: {
  kind: 'Outlet' | 'Terminal';
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="agent-sites__field">
      <span>{kind} aggregator ID (optional)</span>
      <input
        value={value}
        maxLength={36}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <small>Checks an active relationship to this Agent; it does not change ownership.</small>
    </label>
  );
}

const EMPTY_OUTLET_FORM = {
  aggregatorId: '',
  reference: '',
  code: '',
  name: '',
  displayName: '',
  addressLine: '',
  city: '',
  state: '',
  country: '',
};

const EMPTY_TERMINAL_FORM = {
  aggregatorId: '',
  reference: '',
  code: '',
  outletId: '',
  label: '',
  serialNumber: '',
};

export const AgentNetworkScreen: React.FC<AgentNetworkScreenProps> = (props) => {
  const { principal, sessionId } = useAuthStore();
  const contextKey = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <AgentNetworkWorkspace key={contextKey} {...props} />;
};

const AgentNetworkWorkspace: React.FC<AgentNetworkScreenProps> = ({
  initialAgentId,
  initialOpenApplications,
  onNavigateToSupportTickets,
  onAgentGuardChange,
  onOpenJournal,
}) => {
  const { principal } = useAuthStore();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [fundingGuard, setFundingGuard] = useState(false);
  const [fundingBusy, setFundingBusy] = useState(false);
  const reportFundingGuard = useCallback((guarded: boolean, busy: boolean) => {
    setFundingGuard(guarded);
    setFundingBusy(busy);
  }, []);
  const mayChangeFundingTarget = () =>
    !fundingBusy &&
    (!fundingGuard ||
      window.confirm(
        'Change funding target? Unsaved entries and local review locks will be lost. An earlier request or posting may have occurred; inspect funding, approval, ledger and audit records.',
      ));
  const [credentialGuard, setCredentialGuard] = useState(false);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [lifecycleUnconfirmed, setLifecycleUnconfirmed] = useState(false);
  const [lifecycleReviewStatus, setLifecycleReviewStatus] = useState<string | null>(null);
  const [lifecycleReviewBusy, setLifecycleReviewBusy] = useState(false);
  const lifecycleInFlight = useRef(false);
  const reportCredentialGuard = useCallback((guarded: boolean, busy: boolean) => {
    setCredentialGuard(guarded);
    setCredentialBusy(busy);
  }, []);
  useEffect(() => () => onAgentGuardChange?.(false, false), [onAgentGuardChange]);
  const hasFn = (code: string) => principal?.scopes.includes(code) ?? false;
  const canView = hasFn('agent.view');
  const canManageFunding =
    (principal?.roles.includes('AGENT_NETWORK_MANAGER') === true ||
      principal?.roles.includes('FINANCE_CONTROLLER') === true) &&
    (hasFn('agent.fund') || hasFn('agent.defund'));
  const canSuspend = hasFn('agent.suspend') && !principal?.readOnlyPrincipal;
  const canTerminate = hasFn('agent.terminate') && !principal?.readOnlyPrincipal;
  const canReactivate = hasFn('agent.reactivate') && !principal?.readOnlyPrincipal;
  const canActivate = hasFn('agent.activate') && !principal?.readOnlyPrincipal;
  const canLifecycle = canSuspend || canTerminate || canReactivate || canActivate;
  const canManageCredentials = hasFn('agent.manage_credentials') && !principal?.readOnlyPrincipal;
  const canReviewApplications =
    hasFn('agent.review_application') &&
    (principal?.type === 'OPERATOR' || principal?.type === 'PRIVILEGED');
  const canChangeApplications = canReviewApplications && !principal?.readOnlyPrincipal;
  const isOperatorOrPrivilegedWorkforce = ['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(
    principal?.type ?? '',
  );
  const canManageOutletsTerminals =
    isOperatorOrPrivilegedWorkforce &&
    hasFn('agent.manage_outlets_terminals') &&
    !principal?.readOnlyPrincipal;
  const canAssignLimit =
    isOperatorOrPrivilegedWorkforce && hasFn('agent.assign_limit') && !principal?.readOnlyPrincipal;
  const canViewReceivingNumber = canView && isOperatorOrPrivilegedWorkforce;
  // Recent/unified Agent activity is transaction data: it requires BOTH agent.view
  // (to open the Agent record) and transaction.view, matching the API gate on
  // GET /internal/agents/:id/transactions. Without transaction.view the Activity
  // tab shows a restricted state and no unified-history request is made.
  const canViewUnifiedHistory =
    canView && isOperatorOrPrivilegedWorkforce && hasFn('transaction.view');
  const unifiedHistoryRestricted =
    canView && isOperatorOrPrivilegedWorkforce && !hasFn('transaction.view');
  const canManageClasses = hasFn('agent.manage_classes') && !principal?.readOnlyPrincipal;
  const canViewLimitCatalog = isOperatorOrPrivilegedWorkforce && hasFn('limit.view');
  const canViewTransactions = hasFn('transaction.view') && isOperatorOrPrivilegedWorkforce;
  const canManageSupport = hasFn('customer.manage_support_case');

  const lifecycleFunctions = {
    suspend: 'agent.suspend',
    terminate: 'agent.terminate',
    reactivate: 'agent.reactivate',
    activate: 'agent.activate',
  } as const;

  const [agents, setAgents] = useState<Agent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [directoryDraft, setDirectoryDraft] = useState(EMPTY_DIRECTORY_FILTERS);
  const [directoryFilters, setDirectoryFilters] = useState(EMPTY_DIRECTORY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [fundingTargetAgentId, setFundingTargetAgentId] = useState('');
  /**
   * Read-back identity for the funding target. Staff pick the Agent by its recorded business name,
   * so the panel echoes the name plus the Agent reference — never only the internal UUID, which is
   * exactly the value nobody should have to recognise or copy to confirm the right Agent.
   */
  const [fundingTargetIdentity, setFundingTargetIdentity] = useState<{
    reference: string | null;
    businessName: string | null;
  }>({ reference: null, businessName: null });
  const fundingTargetName = fundingTargetIdentity.businessName?.trim() || '';
  const fundingTargetReference = fundingTargetIdentity.reference || '';

  // Selected agent drawer state
  const [selected, setSelected] = useState<Agent | null>(null);
  const [position, setPosition] = useState<AgentFinancialPosition | null>(null);
  const [detailError, setDetailError] = useState('');
  const [lifecycleReason, setLifecycleReason] = useState('');
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');

  // Receiving number sub-panel
  const [receivingInfo, setReceivingInfo] = useState<AgentReceivingNumberView | null>(null);
  const [receivingLoading, setReceivingLoading] = useState(false);
  const [receivingError, setReceivingError] = useState('');
  const [receivingNotEntitled, setReceivingNotEntitled] = useState(false);

  // Outlets & terminals sub-panel
  const [outletsLoaded, setOutletsLoaded] = useState(false);
  const [outletsLoading, setOutletsLoading] = useState(false);
  const [outletsError, setOutletsError] = useState('');
  const [outletsMsg, setOutletsMsg] = useState('');
  const [outletBoundaryMsg, setOutletBoundaryMsg] = useState('');
  const [terminalBoundaryMsg, setTerminalBoundaryMsg] = useState('');
  const [outlets, setOutlets] = useState<OutletRecord[]>([]);
  const [terminals, setTerminals] = useState<TerminalRecord[]>([]);
  const [outletForm, setOutletForm] = useState(EMPTY_OUTLET_FORM);
  const [terminalForm, setTerminalForm] = useState(EMPTY_TERMINAL_FORM);
  const [outletBusy, setOutletBusy] = useState(false);

  // Outlet / terminal metadata inline editors (Arena 1 integration boundary)
  const [editingOutletId, setEditingOutletId] = useState<string | null>(null);
  const [editingOutletForm, setEditingOutletForm] = useState({
    name: '',
    displayName: '',
    code: '',
    addressLine: '',
    city: '',
    state: '',
    country: '',
    expectedVersion: undefined as number | undefined,
  });
  const [editingTerminalId, setEditingTerminalId] = useState<string | null>(null);
  const [editingTerminalForm, setEditingTerminalForm] = useState({
    label: '',
    serialNumber: '',
    code: '',
    expectedVersion: undefined as number | undefined,
  });

  // Per-agent limits sub-panel
  const [limitsLoaded, setLimitsLoaded] = useState(false);
  const [limitsLoading, setLimitsLoading] = useState(false);
  const [limitsError, setLimitsError] = useState('');
  const [limitsMsg, setLimitsMsg] = useState('');
  const [agentLimits, setAgentLimits] = useState<AgentLimitAssignmentRecord[]>([]);
  const [newLimitProfileCode, setNewLimitProfileCode] = useState('');
  const [limitsBusy, setLimitsBusy] = useState(false);
  const [limitUnconfirmed, setLimitUnconfirmed] = useState(false);
  const [limitReviewReady, setLimitReviewReady] = useState(false);
  const [limitPage, setLimitPage] = useState(1);
  const [limitHasNext, setLimitHasNext] = useState(false);
  const [limitTotal, setLimitTotal] = useState(0);
  const limitWriteInFlight = useRef(false);
  const limitReadGeneration = useRef(0);
  const [outletUnconfirmed, setOutletUnconfirmed] = useState(false);
  const [outletReviewReady, setOutletReviewReady] = useState(false);
  const outletWriteInFlight = useRef(false);
  const [estateInspection, setEstateInspection] = useState<{
    label: string;
    data?: EstateInspection;
    error?: string;
  } | null>(null);
  const estateInspectionGeneration = useRef(0);
  const closeEstateInspection = () => {
    estateInspectionGeneration.current += 1;
    setEstateInspection(null);
  };
  const outletReadGeneration = useRef(0);
  const outletDraft =
    Object.values(outletForm).some((value) => value.trim()) ||
    Object.entries(terminalForm).some(([key, value]) => key !== 'outletId' && value.trim()) ||
    Boolean(editingOutletId || editingTerminalId);
  // Agent applications queue + onboarding form (scope: agent.review_application)
  const [applicationsLoaded, setApplicationsLoaded] = useState(false);
  const [applicationsLoading, setApplicationsLoading] = useState(false);
  const [applicationsError, setApplicationsError] = useState('');
  const [applicationsNeedRefresh, setApplicationsNeedRefresh] = useState(false);
  const [applicationsReviewPending, setApplicationsReviewPending] = useState(false);
  const [applicationsReviewReady, setApplicationsReviewReady] = useState(false);
  const applicationsReadGeneration = useRef(0);
  const applicationsUncertaintyVersion = useRef(0);
  const [applicationsMsg, setApplicationsMsg] = useState('');
  const [applications, setApplications] = useState<AgentApplicationRecord[]>([]);
  const [applicationStatusFilter, setApplicationStatusFilter] = useState('');
  const [inspectedApplication, setInspectedApplication] = useState<AgentApplicationRecord | null>(
    null,
  );
  const [inspectAppLoading, setInspectAppLoading] = useState(false);
  // G06/G07: the Agent created by the last activation in this session, shown as the result step.
  const [activationResult, setActivationResult] = useState<{
    applicationId: string;
    agentId: string;
    reference: string;
  } | null>(null);
  // Tracks which application the review detail shows, so decisions refresh that record.
  const inspectedIdRef = useRef<string | null>(null);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [applicationBusyId, setApplicationBusyId] = useState<string | null>(null);

  // New / Draft onboarding editor state
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingDraftRef, setEditingDraftRef] = useState<string | null>(null);
  const [editingDraftVersion, setEditingDraftVersion] = useState<number | undefined>(undefined);
  const [applicationForm, setApplicationForm] =
    useState<AgentApplicationFormState>(EMPTY_APPLICATION_FORM);
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState('');
  const applicationActionRef = useRef(false);
  const [onboardingUnconfirmed, setOnboardingUnconfirmed] = useState(false);
  const [confirmDiscardApplication, setConfirmDiscardApplication] = useState(false);
  const applicationBaseline = useRef<AgentApplicationFormState>(EMPTY_APPLICATION_FORM);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const cancelApplicationRef = useRef<HTMLButtonElement>(null);
  const detailGuard =
    credentialGuard ||
    credentialBusy ||
    lifecycleUnconfirmed ||
    lifecycleBusy ||
    lifecycleReviewBusy ||
    outletDraft ||
    outletBusy ||
    outletUnconfirmed ||
    Boolean(newLimitProfileCode.trim()) ||
    limitsBusy ||
    limitUnconfirmed;
  const detailBusy =
    credentialBusy || lifecycleBusy || lifecycleReviewBusy || outletBusy || limitsBusy;
  const applicationDraft =
    onboardingOpen &&
    JSON.stringify(applicationForm) !== JSON.stringify(applicationBaseline.current);
  const applicationGuard =
    applicationDraft ||
    onboardingUnconfirmed ||
    applicationsReviewPending ||
    onboardingBusy ||
    Boolean(applicationBusyId) ||
    Object.values(rejectReasons).some((reason) => reason.trim());
  const agentGuard = detailGuard || applicationGuard || fundingGuard;
  const agentBusy = detailBusy || fundingBusy || onboardingBusy || Boolean(applicationBusyId);
  useEffect(() => {
    onAgentGuardChange?.(agentGuard, agentBusy);
  }, [onAgentGuardChange, agentGuard, agentBusy]);
  useEffect(() => {
    if (!agentGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [agentGuard]);
  const mayLeaveAgent = () => {
    if (
      detailBusy ||
      lifecycleInFlight.current ||
      outletWriteInFlight.current ||
      limitWriteInFlight.current
    )
      return false;
    return (
      !detailGuard ||
      window.confirm(
        'Leave this Agent? Unsaved outlet, terminal or limit entries, a visible one-time credential, and local review locks will be lost. An action may have occurred; inspect Agent records and audit history before acting again.',
      )
    );
  };

  useEffect(() => {
    if (confirmDiscardApplication) keepEditingRef.current?.focus();
  }, [confirmDiscardApplication]);

  // On-demand catalogs & transaction observability
  type AgentRecordTab = 'overview' | 'services' | 'outlets' | 'activity' | 'funding' | 'access';
  const [recordTab, setRecordTab] = useState<AgentRecordTab>('overview');
  // Focus: opening a record moves focus to its heading; returning moves it to the directory heading.
  const workspaceHeadingRef = useRef<HTMLElement>(null);
  const directoryWasReplaced = useRef(false);
  const openedAgentId = selected?.id ?? null;
  useEffect(() => {
    if (openedAgentId) {
      directoryWasReplaced.current = true;
      workspaceHeadingRef.current?.focus();
    } else if (directoryWasReplaced.current) {
      directoryWasReplaced.current = false;
      document.getElementById('agent-directory')?.focus();
    }
  }, [openedAgentId]);
  // Each Agent opens on Overview; switching Agents must not carry a previous tab across.
  useEffect(() => {
    setRecordTab('overview');
  }, [selected?.id]);
  const [classCatalog, setClassCatalog] = useState<AgentClassFullOption[]>([]);
  /**
   * Catalogue read failure, kept LOCAL to the class section. It must not reuse `actionErr`: a
   * catalogue read is a supporting lookup, and a failed lookup must not look like a failed Agent
   * action (or overwrite an unrelated lifecycle message).
   */
  const [classCatalogError, setClassCatalogError] = useState('');
  /**
   * The backend's answer to "is there an approved default class?".
   *
   * `null` until it has been read. Its `explicitSelectionRequired` flag — not any client-side
   * ordering — decides whether the onboarding form may pre-select anything.
   */
  const [classOnboardingDefault, setClassOnboardingDefault] =
    useState<AgentClassOnboardingDefault | null>(null);
  // V1-AGENT-CLASS-LIFECYCLE-01 — readiness/impact/history for the inspected Agent. Kept separate
  // from `classCatalog` (the catalogue) so a failed projection never blanks out class names.
  const [classReadiness, setClassReadiness] = useState<AgentClassReadiness | null>(null);
  const [classImpact, setClassImpact] = useState<AgentClassImpact | null>(null);
  const [classImpactError, setClassImpactError] = useState('');
  const [classImpactLoading, setClassImpactLoading] = useState(false);
  const [classHistory, setClassHistory] = useState<AgentClassHistoryEntry[] | null>(null);
  const [classHistoryError, setClassHistoryError] = useState('');
  const [classHistoryLoading, setClassHistoryLoading] = useState(false);
  const [classReadinessError, setClassReadinessError] = useState('');
  const classReadGeneration = useRef(0);
  const classImpactGeneration = useRef(0);
  const classHistoryGeneration = useRef(0);
  const [classCatalogLoading, setClassCatalogLoading] = useState(false);
  const [limitCatalog, setLimitCatalog] = useState<LimitCatalogOption[]>([]);
  const [limitCatalogLoading, setLimitCatalogLoading] = useState(false);
  const [limitCatalogLoaded, setLimitCatalogLoaded] = useState(false);
  const [limitCatalogPage, setLimitCatalogPage] = useState(1);
  const [limitCatalogTotal, setLimitCatalogTotal] = useState(0);
  const [limitCatalogHasNext, setLimitCatalogHasNext] = useState(false);
  const [limitCatalogError, setLimitCatalogError] = useState('');
  const catalogRequest = useRef(0);
  const [agentHistoryLoaded, setAgentHistoryLoaded] = useState(false);
  const [agentHistoryLoading, setAgentHistoryLoading] = useState(false);
  const [agentHistoryError, setAgentHistoryError] = useState('');
  const [walletHistoryState, setWalletHistoryState] = useState<
    'unavailable' | 'no-wallet' | 'loaded' | 'failed'
  >('unavailable');
  const [c2cHistoryState, setC2cHistoryState] = useState<'loaded' | 'failed'>('failed');
  const agentHistoryRequest = useRef(0);
  const [walletTransfers, setWalletTransfers] = useState<WalletTransferRow[]>([]);
  const [agentC2CRows, setAgentC2CRows] = useState<AgentCashToCashRow[]>([]);
  const [detailLookup, setDetailLookup] = useState<{ id: string; error?: string } | null>(null);
  const detailLookupGeneration = useRef(0);

  const selectedAgentId = useRef<string | null>(null);
  const positionRequest = useRef(0);
  const receivingRequest = useRef(0);
  const resetReceivingLookup = () => {
    receivingRequest.current += 1;
    setReceivingLoading(false);
    setReceivingInfo(null);
    setReceivingError('');
    setReceivingNotEntitled(false);
  };

  useEffect(
    () => () => {
      positionRequest.current += 1;
      detailLookupGeneration.current += 1;
      selectedAgentId.current = null;
    },
    [],
  );

  const loadPosition = async (agentId: string) => {
    if (selectedAgentId.current !== agentId) return;
    const request = ++positionRequest.current;
    agentHistoryRequest.current += 1;
    setAgentHistoryLoading(false);
    setAgentHistoryLoaded(false);
    setPosition(null);
    setDetailError('');
    try {
      const pos = await ApiClient.get<AgentFinancialPosition>(
        `/internal/agents/${encodeURIComponent(agentId)}/financial-position`,
      );
      if (request !== positionRequest.current || selectedAgentId.current !== agentId) return;
      if (!validAgentFinancialPosition(pos, agentId))
        throw new Error('Financial position did not match the selected Agent.');
      setPosition(pos);
    } catch (e: any) {
      if (request === positionRequest.current && selectedAgentId.current === agentId)
        setDetailError(e?.message || 'Failed to load financial position');
    }
  };

  /**
   * Readiness for the CURRENT class, from the live capability gate.
   *
   * Deliberately silent about *why* a request failed beyond surfacing the message: an unreadable
   * projection must never be presented as "everything is permitted".
   */
  const loadClassReadiness = async (agentId: string) => {
    const generation = ++classReadGeneration.current;
    setClassReadinessError('');
    try {
      const readiness = await fetchAgentClassReadiness(agentId);
      if (
        generation !== classReadGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      if (!readiness || readiness.agentId !== agentId || !Array.isArray(readiness.deniedServices))
        throw new Error('Class readiness response could not be verified.');
      setClassReadiness(readiness);
    } catch (e: any) {
      if (
        generation !== classReadGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      setClassReadiness(null);
      setClassReadinessError(e?.message || 'Unable to read Agent class readiness.');
    }
  };

  /** Audit-derived switch history. A null result means "not read yet", never "no changes". */
  const loadClassHistory = async (agentId: string) => {
    const generation = ++classHistoryGeneration.current;
    setClassHistoryLoading(true);
    setClassHistoryError('');
    try {
      const rows = await fetchAgentClassHistory(agentId);
      if (
        generation !== classHistoryGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      if (!Array.isArray(rows)) throw new Error('Class history response could not be verified.');
      setClassHistory(rows);
    } catch (e: any) {
      if (
        generation !== classHistoryGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      setClassHistory(null);
      setClassHistoryError(e?.message || 'Unable to read Agent class history.');
    } finally {
      if (generation === classHistoryGeneration.current && mountedRef.current)
        setClassHistoryLoading(false);
    }
  };

  /** Read-only impact preview for a candidate target class. */
  const loadClassImpact = async (agentId: string, targetClassId: string) => {
    const generation = ++classImpactGeneration.current;
    setClassImpactLoading(true);
    setClassImpactError('');
    setClassImpact(null);
    try {
      const impact = await previewAgentClassImpact(agentId, targetClassId);
      if (
        generation !== classImpactGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      if (!impact || impact.agentId !== agentId || impact.targetClass?.id !== targetClassId)
        throw new Error('Impact preview did not match the selected Agent and class.');
      setClassImpact(impact);
    } catch (e: any) {
      if (
        generation !== classImpactGeneration.current ||
        selectedAgentId.current !== agentId ||
        !mountedRef.current
      )
        return;
      setClassImpact(null);
      setClassImpactError(e?.message || 'Unable to preview the impact of this class change.');
    } finally {
      if (generation === classImpactGeneration.current && mountedRef.current)
        setClassImpactLoading(false);
    }
  };

  /**
   * Governed switch. The server is the authority: on success the drawer adopts the returned class
   * and version, then readiness/history are re-read so the operator sees the NEW truth rather than
   * a locally optimistic guess. A failure is surfaced verbatim (409 stale version included).
   */
  const reclassifyAgent = async (agentId: string, targetClassId: string, reason: string) => {
    if (!canManageClasses) throw new Error('Reclassification requires agent.manage_classes.');
    if (selectedAgentId.current !== agentId) throw new Error('The inspected Agent has changed.');
    const current = agents.find((row) => row.id === agentId) ?? selected;
    const result = await switchAgentClass(agentId, {
      targetClassId,
      reason,
      ...(typeof current?.version === 'number' && current.version > 0
        ? { expectedVersion: current.version }
        : {}),
    });
    if (!mountedRef.current || selectedAgentId.current !== agentId)
      throw new Error('The inspected Agent changed before the switch completed.');
    if (!result || result.agentId !== agentId || result.currentClassId !== targetClassId)
      throw new Error('Reclassification receipt did not match the requested Agent and class.');
    setSelected((row) =>
      row && row.id === agentId ? { ...row, agentClassId: result.currentClassId } : row,
    );
    setClassImpact(null);
    classImpactGeneration.current += 1;
    await Promise.all([
      loadClassReadiness(agentId),
      loadClassHistory(agentId),
      refreshDirectory.current(),
    ]);
  };

  const openDetail = async (a: Agent) => {
    if (
      !canView ||
      (selectedAgentId.current === a.id && detailGuard) ||
      (selectedAgentId.current !== a.id && !mayLeaveAgent())
    )
      return;
    detailLookupGeneration.current += 1;
    setDetailLookup(null);
    if (selectedAgentId.current !== a.id) {
      setLifecycleUnconfirmed(false);
      setLifecycleReviewStatus(null);
      setOutletUnconfirmed(false);
      setOutletReviewReady(false);
      setOutletForm(EMPTY_OUTLET_FORM);
      setTerminalForm(EMPTY_TERMINAL_FORM);
      setLimitUnconfirmed(false);
      setLimitReviewReady(false);
    }
    closeEstateInspection();
    outletReadGeneration.current += 1;
    limitReadGeneration.current += 1;
    selectedAgentId.current = a.id;
    setSelected(a);
    setPosition(null);
    setDetailError('');
    agentHistoryRequest.current += 1;
    setAgentHistoryLoading(false);
    catalogRequest.current += 1;
    setLimitCatalogLoading(false);
    setLimitCatalogLoaded(false);
    setLimitCatalog([]);
    setLimitCatalogError('');
    setLifecycleReason('');
    setActionMsg('');
    setActionErr('');
    resetReceivingLookup();
    setOutletsLoaded(false);
    setOutletsLoading(false);
    setOutlets([]);
    setTerminals([]);
    setOutletsError('');
    setOutletsMsg('');
    setOutletBoundaryMsg('');
    setTerminalBoundaryMsg('');
    setEditingOutletId(null);
    setEditingTerminalId(null);
    setLimitsLoaded(false);
    setLimitsLoading(false);
    setLimitPage(1);
    setLimitHasNext(false);
    setLimitTotal(0);
    setAgentLimits([]);
    setLimitsError('');
    setLimitsMsg('');
    setNewLimitProfileCode('');
    setAgentHistoryLoaded(false);
    setAgentHistoryError('');
    setWalletTransfers([]);
    setAgentC2CRows([]);
    // A different Agent means every class projection is stale; bump each generation so a late
    // response for the previous Agent cannot land on the new drawer.
    classReadGeneration.current += 1;
    classImpactGeneration.current += 1;
    classHistoryGeneration.current += 1;
    setClassReadiness(null);
    setClassReadinessError('');
    setClassImpact(null);
    setClassImpactError('');
    setClassImpactLoading(false);
    setClassHistory(null);
    setClassHistoryError('');
    setClassHistoryLoading(false);
    await loadPosition(a.id);
    if (canView) {
      // Class names, the readiness panel and any class switch all need the catalogue. Resolving it
      // once per drawer open removes the "click Resolve class name first" dead end; the loader is
      // a no-op while a read is in flight.
      if (classCatalog.length === 0) void loadClassCatalog();
      void loadClassReadiness(a.id);
    }
  };

  const openCurrentDetail = useRef(openDetail);
  openCurrentDetail.current = openDetail;
  const findAgentDetail = (id: string) => {
    if (!canView) return null;
    const generation = ++detailLookupGeneration.current;
    const valid = () => mountedRef.current && generation === detailLookupGeneration.current;
    setDetailLookup({ id });
    void (async () => {
      try {
        const fetched = await ApiClient.get<Agent>(`/internal/agents/${encodeURIComponent(id)}`);
        if (!valid()) return;
        if (
          !validAgentRecord(fetched) ||
          fetched.id.toLowerCase() !== id.toLowerCase() ||
          !validAgentDetail(fetched, id)
        )
          throw new Error('Agent detail did not match the requested Agent.');
        setDetailLookup(null);
        // Use the current write/draft guards, not those captured when the request started.
        await openCurrentDetail.current(fetched);
      } catch (e: any) {
        if (!valid()) return;
        setDetailLookup({
          id,
          error:
            e?.status === 403
              ? 'You are not entitled to view this Agent.'
              : e?.status === 404
                ? 'Agent not found.'
                : e?.message || 'Failed to open Agent details.',
        });
      }
    })();
    return generation;
  };

  useEffect(() => {
    if (!initialAgentId || !canView) return;
    const generation = findAgentDetail(initialAgentId);
    return () => {
      if (detailLookupGeneration.current === generation) {
        detailLookupGeneration.current += 1;
        if (mountedRef.current) setDetailLookup(null);
      }
    };
  }, [initialAgentId, canView]);

  const agentListRequest = useRef(0);
  const params = new URLSearchParams({ page: String(page), limit: String(DIRECTORY_PAGE_SIZE) });
  if (statusFilter) params.set('status', statusFilter);
  if (directoryFilters.search) params.set('search', directoryFilters.search);
  if (directoryFilters.agentClassId) params.set('agentClassId', directoryFilters.agentClassId);
  if (directoryFilters.aggregatorId) params.set('aggregatorId', directoryFilters.aggregatorId);
  if (directoryFilters.sort !== 'newest') params.set('sort', directoryFilters.sort);
  const directoryPath = `/internal/agents?${params.toString()}`;
  const currentDirectoryPath = useRef(directoryPath);
  currentDirectoryPath.current = directoryPath;

  const fetchAgents = async () => {
    if (!canView || !mountedRef.current || currentDirectoryPath.current !== directoryPath) return;
    const request = ++agentListRequest.current;
    const valid = () =>
      mountedRef.current &&
      request === agentListRequest.current &&
      currentDirectoryPath.current === directoryPath;
    setLoading(true);
    setError('');
    try {
      const res = await ApiClient.get<{
        data: Agent[];
        total: number;
        page: number;
        limit: number;
      }>(directoryPath);
      if (!valid()) return;
      if (
        !res ||
        !Array.isArray(res.data) ||
        !Number.isSafeInteger(res.total) ||
        res.total < res.data.length ||
        res.data.length > DIRECTORY_PAGE_SIZE ||
        (res.page !== undefined && res.page !== page) ||
        (res.limit !== undefined && res.limit !== DIRECTORY_PAGE_SIZE) ||
        !res.data.every((row) => validAgentRecord(row)) ||
        new Set(res.data.map((row) => row.id)).size !== res.data.length ||
        new Set(res.data.map((row) => row.reference)).size !== res.data.length
      )
        throw new Error('Agent list returned an invalid response.');
      const lastPage = Math.max(1, Math.ceil(res.total / DIRECTORY_PAGE_SIZE));
      if (page > lastPage) {
        setPage(lastPage);
        return;
      }
      setAgents(res.data);
      setTotal(res.total);
    } catch (e: any) {
      if (valid()) setError(e?.message || 'Failed to load agents');
    } finally {
      if (valid()) setLoading(false);
    }
  };
  // Mutations may finish after a filter change; refresh the current page, not the old query.
  const refreshDirectory = useRef(fetchAgents);
  refreshDirectory.current = fetchAgents;
  // Class names in the directory come from the catalogue. Load it once on mount for principals
  // with agent.view (the same read the drawer uses), so rows show names instead of raw IDs.
  // The loader is a no-op while a read is in flight, and a failure leaves the fallback in place.
  useEffect(() => {
    if (canView && classCatalog.length === 0) void loadClassCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView]);

  useEffect(() => {
    if (canView) void fetchAgents();
    return () => {
      agentListRequest.current += 1;
    };
  }, [directoryPath, canView]);

  const loadClassCatalog = async () => {
    if (!canView || classCatalogLoading) return;
    setClassCatalogLoading(true);
    setClassCatalogError('');
    try {
      const res: any = await ApiClient.get('/internal/agents/classes');
      const rows = Array.isArray(res) ? res : res?.data || [];
      setClassCatalog(Array.isArray(rows) ? rows : []);
    } catch (e: any) {
      setClassCatalogError(e?.message || 'Failed to load Agent class catalog');
    } finally {
      setClassCatalogLoading(false);
    }
    /*
     * Read the default separately. A failure here must NOT blank the catalogue: an operator can
     * still choose a class by hand, and the form simply keeps requiring an explicit selection
     * (`classOnboardingDefault` stays null, which is treated exactly like "no approved default").
     */
    try {
      setClassOnboardingDefault(await fetchAgentClassOnboardingDefault());
    } catch {
      setClassOnboardingDefault(null);
    }
  };

  const loadApplications = async () => {
    if (!canReviewApplications) return;
    /*
     * The review queue renders each application's class by looking it up in `classCatalog`. Loading
     * the queue without the catalogue produced a table where an APPROVED row could not resolve its
     * own class — the pre-activation panel then told the operator "this class is not in the loaded
     * catalogue, do not activate", on a class that does exist. Fetch both together.
     */
    if (canView && classCatalog.length === 0) {
      void loadClassCatalog();
    }
    const generation = ++applicationsReadGeneration.current;
    const uncertaintyAtStart = applicationsUncertaintyVersion.current;
    setApplicationsLoading(true);
    setApplicationsReviewReady(false);
    setApplicationsError('');
    try {
      const res: unknown = await ApiClient.get('/internal/agents/applications');
      const rows = Array.isArray(res)
        ? res
        : res && typeof res === 'object' && Array.isArray((res as { data?: unknown }).data)
          ? (res as { data: unknown[] }).data
          : null;
      if (
        !rows ||
        rows.some(
          (row) =>
            !row ||
            typeof row !== 'object' ||
            typeof (row as AgentApplicationRecord).id !== 'string' ||
            !(row as AgentApplicationRecord).id ||
            typeof (row as AgentApplicationRecord).reference !== 'string' ||
            !['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'].includes(
              (row as AgentApplicationRecord).status,
            ) ||
            typeof (row as AgentApplicationRecord).applicantReference !== 'string' ||
            typeof (row as AgentApplicationRecord).agentClassId !== 'string',
        )
      )
        throw new Error('Application queue response could not be verified.');
      if (!mountedRef.current || generation !== applicationsReadGeneration.current) return;
      setApplications(rows as AgentApplicationRecord[]);
      setApplicationsLoaded(true);
      if (uncertaintyAtStart === applicationsUncertaintyVersion.current) {
        if (applicationsReviewPending) setApplicationsReviewReady(true);
        else setApplicationsNeedRefresh(false);
      }
    } catch (e: any) {
      if (!mountedRef.current || generation !== applicationsReadGeneration.current) return;
      setApplicationsLoaded(false);
      setApplicationsNeedRefresh(true);
      setApplicationsError(e?.message || 'Failed to load Agent applications');
    } finally {
      if (mountedRef.current && generation === applicationsReadGeneration.current)
        setApplicationsLoading(false);
    }
  };

  useEffect(() => {
    if (initialOpenApplications && canReviewApplications) {
      void loadApplications();
    }
  }, [initialOpenApplications, canReviewApplications]);

  const startNewApplication = () => {
    if (
      !canChangeApplications ||
      onboardingOpen ||
      applicationActionRef.current ||
      applicationsLoading ||
      applicationsNeedRefresh
    )
      return;
    setOnboardingUnconfirmed(false);
    setOnboardingOpen(true);
    setEditingDraftId(null);
    setEditingDraftRef(null);
    setEditingDraftVersion(undefined);
    setOnboardingError('');
    setApplicationsError('');
    setApplicationsMsg('');
    // The class decides which services the applicant's Agent may ever perform — and therefore its
    // fees, commissions and limits — so it is NEVER pre-filled from list order. The oldest active
    // class is an ordering accident, not an approval, and a default is offered only when a policy
    // or configuration record appoints one (`selectedDefaultClass`, always null today). The operator
    // must choose.
    const initial = { ...EMPTY_APPLICATION_FORM };
    applicationBaseline.current = initial;
    setApplicationForm(initial);
    if (canView && classCatalog.length === 0) {
      void loadClassCatalog();
    }
  };

  const openDraftEditor = async (app: AgentApplicationRecord) => {
    if (
      !canChangeApplications ||
      onboardingBusy ||
      onboardingOpen ||
      applicationActionRef.current ||
      applicationsLoading ||
      applicationsNeedRefresh
    )
      return;
    applicationActionRef.current = true;
    setOnboardingBusy(true);
    setOnboardingError('');
    setApplicationsError('');
    setApplicationsMsg('');
    try {
      if (canView && classCatalog.length === 0) {
        void loadClassCatalog();
      }
      const fresh = await ApiClient.get<AgentApplicationRecord>(
        `/internal/agents/applications/${encodeURIComponent(app.id)}`,
      );
      if (!mountedRef.current) return;
      if (
        !fresh ||
        fresh.id !== app.id ||
        fresh.status !== 'DRAFT' ||
        !Number.isSafeInteger(fresh.version) ||
        (fresh.version ?? 0) < 1
      )
        throw new Error('Draft details could not be verified. Refresh the queue before editing.');
      setOnboardingUnconfirmed(false);
      setEditingDraftId(fresh.id);
      setEditingDraftRef(fresh.reference);
      setEditingDraftVersion(fresh.version);
      const initial = hydrateApplicationForm(fresh);
      applicationBaseline.current = initial;
      setApplicationForm(initial);
      setOnboardingOpen(true);
    } catch (e: any) {
      if (mountedRef.current)
        setApplicationsError(e?.message || 'Failed to open draft application for editing');
    } finally {
      applicationActionRef.current = false;
      if (mountedRef.current) setOnboardingBusy(false);
    }
  };

  /**
   * The ONLY class the console may pre-select, or `null`.
   *
   * Sourced from `GET /internal/agents/classes/default`, which reports a class only when an approved
   * policy or configuration record appoints one. It is `null` today — no `is_default` column and no
   * agent-class default policy exists — so the onboarding form requires an explicit choice. Believing
   * a rule in the client instead is how "oldest row wins" quietly becomes policy.
   */
  const selectedDefaultClassId =
    classOnboardingDefault && !classOnboardingDefault.explicitSelectionRequired
      ? (classOnboardingDefault.approvedDefault?.id ?? '')
      : '';
  const selectedDefaultClass =
    classCatalog.find((c) => c.id === selectedDefaultClassId) ?? null;
  const selectedOnboardingClass = classCatalog.find((c) => c.id === applicationForm.agentClassId);
  const requiredInfoKeys = extractClassRequirementKeys(
    selectedOnboardingClass?.requiredInformation,
  );
  const requiredDocKeys = extractClassRequirementKeys(
    selectedOnboardingClass?.requiredDocumentCategories,
  );

  const validateApplicationForm = (mode: 'draft' | 'submit'): string | null => {
    const textFields = [
      applicationForm.applicantReference,
      applicationForm.agentClassReference,
      applicationForm.businessName,
      applicationForm.contactEmail,
      applicationForm.contactPersonName,
      applicationForm.contactPhone,
      applicationForm.businessAddress,
      applicationForm.city,
      applicationForm.state,
      applicationForm.registrationNumber,
      applicationForm.kycDocumentReference,
      applicationForm.notes,
      ...Object.values(applicationForm.classInformation),
      ...Object.values(applicationForm.documentEvidence),
    ];
    if (textFields.some((value) => CONTROL_CHARACTER_PATTERN.test(value))) {
      return 'Application fields must not contain control characters.';
    }
    if (!editingDraftId) {
      const ref = applicationForm.applicantReference.trim();
      if (ref.length < 3 || ref.length > 160) {
        return 'Applicant reference is required (3–160 characters) and becomes the canonical Agent reference on approval.';
      }
    }
    if (!applicationForm.agentClassId.trim() && !applicationForm.agentClassReference.trim()) {
      return 'An active Agent Class selection (or class reference) is required.';
    }
    if (
      applicationForm.contactEmail.trim() &&
      !SIMPLE_EMAIL_PATTERN.test(applicationForm.contactEmail.trim())
    ) {
      return 'Contact email must be a valid email address.';
    }
    if (mode === 'submit') {
      if (!applicationForm.businessName.trim()) {
        return 'Business / trading name is required before submitting an application.';
      }
      if (!applicationForm.contactEmail.trim()) {
        return 'Contact email is required before submitting an application.';
      }
      if (!applicationForm.contactPersonName.trim()) {
        return 'Principal contact name is required before submitting an application.';
      }
      if (!applicationForm.contactPhone.trim()) {
        return 'Contact phone is required before submitting an application.';
      }
      if (!applicationForm.businessAddress.trim()) {
        return 'Operating address is required before submitting an application.';
      }
      if (!applicationForm.kycDocumentReference.trim()) {
        return 'Primary KYC / evidence reference is required before submitting an application.';
      }
      for (const infoKey of requiredInfoKeys) {
        if (!(applicationForm.classInformation[infoKey] || '').trim()) {
          return `Class-required applicant information "${infoKey}" must be completed before submission.`;
        }
      }
      for (const docKey of requiredDocKeys) {
        if (!(applicationForm.documentEvidence[docKey] || '').trim()) {
          return `Class-required document evidence "${docKey}" must be provided before submission.`;
        }
      }
    }
    return null;
  };

  const persistDraftInternal = async () => {
    const payload = buildApplicationPayload(applicationForm);
    if (!editingDraftId) {
      const created = await createAgentApplicationDraft({
        applicantReference: applicationForm.applicantReference,
        agentClassId: applicationForm.agentClassId || undefined,
        agentClassReference: !applicationForm.agentClassId
          ? applicationForm.agentClassReference || undefined
          : undefined,
        businessName: applicationForm.businessName || undefined,
        contactEmail: applicationForm.contactEmail || undefined,
        payload,
      });
      if (!mountedRef.current) throw new Error('Workspace changed before draft was confirmed.');
      setEditingDraftId(created.id);
      setEditingDraftRef(created.reference);
      setEditingDraftVersion(created.version);
      return created;
    }

    const updated = await updateAgentApplicationDraft(editingDraftId, {
      agentClassId: applicationForm.agentClassId || undefined,
      businessName: applicationForm.businessName,
      contactEmail: applicationForm.contactEmail,
      payload,
      expectedVersion: editingDraftVersion,
    });
    if (!mountedRef.current) throw new Error('Workspace changed before draft was confirmed.');
    setEditingDraftRef(updated.reference);
    setEditingDraftVersion(updated.version);
    return updated;
  };

  const saveApplicationDraft = async () => {
    if (
      !canChangeApplications ||
      onboardingBusy ||
      onboardingUnconfirmed ||
      confirmDiscardApplication ||
      applicationActionRef.current
    )
      return;
    const validationErr = validateApplicationForm('draft');
    if (validationErr) {
      setOnboardingError(validationErr);
      return;
    }
    applicationActionRef.current = true;
    setOnboardingBusy(true);
    setOnboardingError('');
    setApplicationsError('');
    setApplicationsMsg('');
    try {
      const saved = await persistDraftInternal();
      if (!mountedRef.current) return;
      applicationBaseline.current = applicationForm;
      setApplicationsMsg(
        `Draft application ${saved.reference} saved${saved.version != null ? ` (v${saved.version})` : ''}.`,
      );
      await loadApplications();
    } catch (e: any) {
      if (mountedRef.current) {
        applicationsUncertaintyVersion.current++;
        setApplicationsNeedRefresh(true);
        setApplicationsReviewPending(true);
        setApplicationsReviewReady(false);
        setOnboardingUnconfirmed(true);
        setOnboardingError(
          `Draft outcome not confirmed. Review the application queue before retrying. ${e?.message || ''}`,
        );
      }
    } finally {
      applicationActionRef.current = false;
      if (mountedRef.current) setOnboardingBusy(false);
    }
  };

  const submitApplicationFromEditor = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canChangeApplications ||
      onboardingBusy ||
      onboardingUnconfirmed ||
      confirmDiscardApplication ||
      applicationActionRef.current
    )
      return;
    const validationErr = validateApplicationForm('submit');
    if (validationErr) {
      setOnboardingError(validationErr);
      return;
    }
    applicationActionRef.current = true;
    setOnboardingBusy(true);
    setOnboardingError('');
    setApplicationsError('');
    setApplicationsMsg('');
    try {
      const savedDraft = await persistDraftInternal();
      if (!mountedRef.current) return;
      const submitted = await submitAgentApplicationDraft(savedDraft.id, savedDraft.reference);
      if (!mountedRef.current) return;
      setOnboardingOpen(false);
      setEditingDraftId(null);
      setEditingDraftRef(null);
      setEditingDraftVersion(undefined);
      setApplicationForm(EMPTY_APPLICATION_FORM);
      setApplicationsMsg(
        `Application ${submitted.reference || savedDraft.reference} submitted for review.`,
      );
      await loadApplications();
    } catch (e: any) {
      if (mountedRef.current) {
        applicationsUncertaintyVersion.current++;
        setApplicationsNeedRefresh(true);
        setApplicationsReviewPending(true);
        setApplicationsReviewReady(false);
        setOnboardingUnconfirmed(true);
        setOnboardingError(
          `Application outcome not confirmed. Review the application queue before retrying. ${e?.message || ''}`,
        );
      }
    } finally {
      applicationActionRef.current = false;
      if (mountedRef.current) setOnboardingBusy(false);
    }
  };

  const submitDraftFromQueue = async (app: AgentApplicationRecord) => {
    if (
      !canChangeApplications ||
      applicationBusyId ||
      onboardingOpen ||
      applicationActionRef.current ||
      applicationsLoading ||
      applicationsNeedRefresh
    )
      return;
    applicationActionRef.current = true;
    setApplicationBusyId(app.id);
    setApplicationsError('');
    setApplicationsMsg('');
    try {
      await submitAgentApplicationDraft(app.id, app.reference);
      if (!mountedRef.current) return;
      setApplicationsMsg(`Draft application ${app.reference} submitted for review.`);
      await loadApplications();
    } catch (e: any) {
      if (mountedRef.current) {
        applicationsUncertaintyVersion.current++;
        setApplicationsNeedRefresh(true);
        setApplicationsReviewPending(true);
        setApplicationsReviewReady(false);
        setApplicationsError(
          `Submission outcome not confirmed. Refresh and inspect the application before retrying. ${e?.message || ''}`,
        );
      }
    } finally {
      applicationActionRef.current = false;
      if (mountedRef.current) setApplicationBusyId(null);
    }
  };

  const loadLimitCatalog = async (page = 1) => {
    const agentId = selectedAgentId.current;
    if (!canViewLimitCatalog || limitCatalogLoading || !agentId) return;
    const request = ++catalogRequest.current;
    const valid = () =>
      mountedRef.current &&
      request === catalogRequest.current &&
      selectedAgentId.current === agentId;
    setLimitCatalogLoading(true);
    setLimitCatalogLoaded(false);
    setLimitCatalogError('');
    try {
      const res: any = await ApiClient.get(`/internal/limit-profiles?page=${page}&limit=20`);
      if (!valid()) return;
      if (
        !res ||
        !Array.isArray(res.data) ||
        res.page !== page ||
        res.limit !== 20 ||
        !Number.isSafeInteger(res.total) ||
        res.total < 0 ||
        res.totalPages !== Math.ceil(res.total / 20) ||
        res.hasNextPage !== page < res.totalPages ||
        res.data.length > 20 ||
        res.data.length > res.total
      )
        throw new Error('Invalid limit catalogue page.');
      const seen = new Set<string>();
      const rows: LimitCatalogOption[] = res.data.map((profile: any) => {
        if (
          !profile ||
          typeof profile.code !== 'string' ||
          !/^[A-Z0-9_]{3,80}$/.test(profile.code) ||
          seen.has(profile.code) ||
          typeof profile.name !== 'string' ||
          !profile.name.trim()
        )
          throw new Error('Invalid limit catalogue page.');
        seen.add(profile.code);
        return { code: profile.code, name: profile.name };
      });
      setLimitCatalog(rows);
      setLimitCatalogPage(page);
      setLimitCatalogTotal(res.total);
      setLimitCatalogHasNext(res.hasNextPage);
      setLimitCatalogLoaded(true);
    } catch (e: any) {
      if (valid()) {
        setLimitCatalog([]);
        setLimitCatalogError(e?.message || 'Failed to load limit profile catalog');
      }
    } finally {
      if (valid()) setLimitCatalogLoading(false);
    }
  };

  const loadAgentTransactions = async (
    agentId: string,
    currentPosition: AgentFinancialPosition | null,
  ) => {
    if (!canViewTransactions || agentHistoryLoading || selectedAgentId.current !== agentId) return;
    const request = ++agentHistoryRequest.current;
    const valid = () =>
      mountedRef.current &&
      request === agentHistoryRequest.current &&
      selectedAgentId.current === agentId;
    setAgentHistoryLoading(true);
    setAgentHistoryLoaded(false);
    setAgentHistoryError('');
    const walletId =
      currentPosition?.agentId === agentId &&
      currentPosition.walletExists === true &&
      typeof currentPosition.walletId === 'string' &&
      currentPosition.walletId
        ? currentPosition.walletId
        : null;
    const noWallet =
      currentPosition?.agentId === agentId &&
      currentPosition.walletExists === false &&
      currentPosition.walletId === null;
    const c2cPromise = ApiClient.get<any>(
      `/internal/admin/cash-to-cash/transfers?page=1&limit=10&agentId=${encodeURIComponent(agentId)}`,
    );
    const walletPromise = walletId
      ? ApiClient.get<any>(`/wallets/${encodeURIComponent(walletId)}/transactions?page=1&limit=10`)
      : null;
    const [c2cOutcome, walletOutcome] = await Promise.allSettled([c2cPromise, walletPromise]);
    if (!valid()) return;
    const errors: string[] = [];
    const c2cRows =
      c2cOutcome.status === 'fulfilled' ? c2cHistoryRows(c2cOutcome.value, agentId) : null;
    const walletRows =
      walletOutcome.status === 'fulfilled' && walletId
        ? walletHistoryRows(walletOutcome.value)
        : null;
    if (c2cRows) {
      setAgentC2CRows(c2cRows);
      setC2cHistoryState('loaded');
    } else {
      setAgentC2CRows([]);
      setC2cHistoryState('failed');
      errors.push(
        c2cOutcome.status === 'rejected'
          ? (c2cOutcome.reason as Error)?.message || 'Failed to load Cash-to-Cash history'
          : 'Cash-to-Cash history returned an invalid response.',
      );
    }
    if (!walletId) {
      setWalletTransfers([]);
      setWalletHistoryState(noWallet ? 'no-wallet' : 'unavailable');
    } else if (walletRows) {
      setWalletTransfers(walletRows);
      setWalletHistoryState('loaded');
    } else {
      setWalletTransfers([]);
      setWalletHistoryState('failed');
      errors.push(
        walletOutcome.status === 'rejected'
          ? (walletOutcome.reason as Error)?.message || 'Failed to load wallet transfers'
          : 'Wallet history returned an invalid response.',
      );
    }
    setAgentHistoryLoaded(true);
    setAgentHistoryError(errors.join(' · '));
    setAgentHistoryLoading(false);
  };

  const doLifecycle = async (action: keyof typeof lifecycleFunctions, id: string) => {
    if (
      principal?.readOnlyPrincipal ||
      !hasFn(lifecycleFunctions[action]) ||
      lifecycleBusy ||
      lifecycleInFlight.current ||
      lifecycleUnconfirmed ||
      credentialGuard ||
      credentialBusy ||
      outletDraft ||
      outletBusy ||
      outletUnconfirmed ||
      newLimitProfileCode.trim() ||
      limitsBusy ||
      limitUnconfirmed ||
      !selected ||
      selected.id !== id ||
      !canPerformAgentLifecycle(action, selected.status)
    )
      return;
    if (!validLifecycleReason(lifecycleReason)) {
      setActionErr('Lifecycle reason must not contain control characters.');
      return;
    }
    if (
      action === 'terminate' &&
      !window.confirm(
        `Terminate Agent ${selected.reference}? This is irreversible, revokes its receiving number and invalidates sessions. Residual float is not moved automatically.`,
      )
    )
      return;
    lifecycleInFlight.current = true;
    setLifecycleBusy(true);
    setLifecycleReviewStatus(null);
    setActionErr('');
    setActionMsg('');
    try {
      const reasonText = lifecycleReason.trim() || `${action} via Admin Web`;
      const payload = action === 'suspend' || action === 'terminate' ? { reason: reasonText } : {};
      const updated: any = await ApiClient.post(
        `/internal/admin/agents/${encodeURIComponent(id)}/${action}`,
        payload,
      );
      if (!mountedRef.current || selectedAgentId.current !== id) return;
      const expected =
        action === 'suspend' ? 'SUSPENDED' : action === 'terminate' ? 'TERMINATED' : 'ACTIVE';
      if (!validAgentLifecycleReceipt(updated, selected, expected))
        throw new Error('Lifecycle receipt did not match the Agent and requested status.');
      setSelected((cur) =>
        cur && cur.id === id
          ? {
              ...cur,
              status: expected,
              ...(Number.isSafeInteger(updated.version) ? { version: updated.version } : {}),
            }
          : cur,
      );
      resetReceivingLookup();
      setActionMsg(
        `Agent ${action} confirmed (status: ${expected}). Review the Agent record and audit history for details.`,
      );
      setLifecycleReason('');
      await Promise.all([
        refreshDirectory.current(),
        loadPosition(id),
        applicationsLoaded ? loadApplications() : Promise.resolve(),
      ]);
    } catch (e: any) {
      if (!mountedRef.current || selectedAgentId.current !== id) return;
      const status = typeof e?.status === 'number' ? e.status : undefined;
      if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
        setActionErr(e?.message || `${action} was rejected.`);
      } else {
        setLifecycleUnconfirmed(true);
        setLifecycleReviewStatus(null);
        setActionErr(
          'Agent lifecycle outcome is unconfirmed or conflicted. Refresh the matching Agent and independently review its audit history before another lifecycle action.',
        );
      }
    } finally {
      lifecycleInFlight.current = false;
      if (mountedRef.current) setLifecycleBusy(false);
    }
  };

  const reviewLifecycle = async () => {
    if (!selected || !lifecycleUnconfirmed || lifecycleReviewBusy || lifecycleInFlight.current)
      return;
    const id = selected.id;
    lifecycleInFlight.current = true;
    setLifecycleReviewBusy(true);
    setLifecycleReviewStatus(null);
    try {
      const fresh = await ApiClient.get<Agent>(`/internal/agents/${encodeURIComponent(id)}`);
      if (!mountedRef.current || selectedAgentId.current !== id) return;
      if (
        !validAgentRecord(fresh) ||
        fresh.id !== id ||
        fresh.reference !== selected.reference
      )
        throw new Error(
          'Agent review response did not match the selected Agent or a known status.',
        );
      setSelected((current) =>
        current && current.id === id
          ? {
              ...current,
              status: fresh.status,
              agentClassId: fresh.agentClassId ?? current.agentClassId,
              ...(fresh.version !== undefined ? { version: fresh.version } : {}),
            }
          : current,
      );
      resetReceivingLookup();
      setLifecycleReviewStatus(fresh.status);
      setActionErr('');
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === id)
        setActionErr(e?.message || 'Unable to load the Agent for review.');
    } finally {
      lifecycleInFlight.current = false;
      if (mountedRef.current) setLifecycleReviewBusy(false);
    }
  };

  const loadReceivingNumber = async (agentId: string) => {
    if (
      !canViewReceivingNumber ||
      receivingLoading ||
      receivingNotEntitled ||
      selectedAgentId.current !== agentId
    )
      return;
    const request = ++receivingRequest.current;
    const valid = () =>
      mountedRef.current &&
      selectedAgentId.current === agentId &&
      receivingRequest.current === request;
    setReceivingLoading(true);
    setReceivingError('');
    setReceivingInfo(null);
    try {
      const view = await ApiClient.get<AgentReceivingNumberView>(
        `/internal/agents/${encodeURIComponent(agentId)}/receiving-number`,
      );
      if (!valid()) return;
      if (!view || view.agentId !== agentId)
        throw new Error('Receiving number response did not match the selected Agent.');
      setReceivingInfo(view);
    } catch (e: any) {
      if (!valid()) return;
      if (e?.status === 403) {
        setReceivingNotEntitled(true);
      } else {
        setReceivingError(e?.message || 'Failed to load receiving number');
      }
    } finally {
      if (valid()) setReceivingLoading(false);
    }
  };

  const loadOutletsAndTerminals = async (agentId: string) => {
    closeEstateInspection();
    const request = ++outletReadGeneration.current;
    const valid = () =>
      mountedRef.current &&
      request === outletReadGeneration.current &&
      selectedAgentId.current === agentId;
    setOutletsLoading(true);
    setOutletsLoaded(false);
    setOutletReviewReady(false);
    setOutletsError('');
    try {
      const [outletRows, terminalRows] = await Promise.all([
        ApiClient.get<OutletRecord[]>(`/internal/agents/${encodeURIComponent(agentId)}/outlets`),
        ApiClient.get<TerminalRecord[]>(
          `/internal/agents/${encodeURIComponent(agentId)}/terminals`,
        ),
      ]);
      if (!valid()) return;
      if (!validEstateLists(outletRows, terminalRows, agentId))
        throw new Error(
          'Invalid or cross-Agent outlet/terminal response, or a terminal outside the selected Agent’s estate. Refresh both lists.',
        );
      setOutlets(outletRows);
      setTerminals(terminalRows);
      setOutletsLoaded(true);
      if (outletUnconfirmed) setOutletReviewReady(true);
      setTerminalForm((cur) => {
        const active = outletRows.filter((outlet) => outlet.status === 'ACTIVE');
        if (active.some((outlet) => outlet.id === cur.outletId)) return cur;
        // Never silently change the parent of a partially entered terminal on refresh.
        const hasDraft = Object.entries(cur).some(
          ([key, value]) => key !== 'outletId' && value.trim(),
        );
        return {
          ...cur,
          outletId: !hasDraft && !cur.outletId && active.length === 1 ? active[0]!.id : '',
        };
      });
    } catch (e: any) {
      if (valid()) {
        setOutletsError(e?.message || 'Failed to load outlets and terminals');
        setOutletsLoaded(false);
      }
    } finally {
      if (valid()) setOutletsLoading(false);
    }
  };

  const inspectEstateRecord = async (
    kind: 'outlet' | 'terminal',
    row: OutletRecord | TerminalRecord,
  ) => {
    const agentId = selectedAgentId.current;
    if (!agentId || !outletsLoaded || row.agentId !== agentId || outletWriteInFlight.current)
      return;
    const generation = ++estateInspectionGeneration.current;
    const valid = () =>
      mountedRef.current &&
      selectedAgentId.current === agentId &&
      generation === estateInspectionGeneration.current;
    const label = kind === 'outlet' ? 'Outlet record details' : 'Terminal record details';
    const id = encodeURIComponent(row.id);
    setEstateInspection({ label });
    try {
      let data: EstateInspection;
      if (kind === 'outlet') {
        const [outlet, assigned] = await Promise.all([
          ApiClient.get<OutletRecord>(`/internal/outlets/${id}`),
          ApiClient.get<TerminalRecord[]>(`/internal/outlets/${id}/terminals`),
        ]);
        if (
          !validOutlet(outlet, agentId) ||
          outlet.id !== row.id ||
          !Array.isArray(assigned) ||
          !assigned.every(
            (terminal) => validTerminal(terminal, agentId) && terminal.outletId === row.id,
          ) ||
          hasDuplicateEstateIdentity(assigned)
        )
          throw new Error('Outlet and terminal details did not match the selected records.');
        data = { kind, outlet, terminals: assigned };
      } else {
        const terminal = await ApiClient.get<TerminalRecord>(`/internal/terminals/${id}`);
        if (
          !validTerminal(terminal, agentId) ||
          terminal.id !== row.id ||
          !('outletId' in row) ||
          terminal.outletId !== row.outletId
        )
          throw new Error('Terminal details did not match the selected record.');
        data = { kind, terminal };
      }
      if (valid()) setEstateInspection({ label, data });
    } catch (e: any) {
      if (valid())
        setEstateInspection({ label, error: e?.message || 'Unable to load record details.' });
    }
  };

  const outletFailure = (error: any, operation: string) => {
    if (operationUncertain(error)) {
      setOutletUnconfirmed(true);
      setOutletReviewReady(false);
      setOutletsError(
        `${operation} outcome is unconfirmed or conflicted. Refresh and independently review records and audit history before another action.${error?.message ? ` ${error.message}` : ''}`,
      );
    } else setOutletsError(error?.message || `${operation} was rejected.`);
  };

  const createOutlet = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selected ||
      selected.status !== 'ACTIVE' ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    if (editingOutletId || editingTerminalId) return;
    const reference = outletForm.reference.trim();
    const name = outletForm.name.trim();
    const code = outletForm.code.trim();
    if (reference.length < 3 || name.length < 2) {
      setOutletsError('Outlet reference (min 3 chars) and name (min 2 chars) are required.');
      return;
    }
    if (code && (code.length < 3 || code.length > 80)) {
      setOutletsError('Outlet code must be 3–80 characters when provided.');
      return;
    }
    const aggregatorId = outletForm.aggregatorId.trim();
    if (aggregatorId && !UUID_PATTERN.test(aggregatorId)) {
      setOutletsError('Aggregator ID must be a UUID.');
      return;
    }
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    setOutletBoundaryMsg('');
    try {
      const body: Record<string, string> = { reference, name };
      if (code) body.code = code;
      if (outletForm.displayName.trim()) body.displayName = outletForm.displayName.trim();
      if (outletForm.addressLine.trim()) body.addressLine = outletForm.addressLine.trim();
      if (outletForm.city.trim()) body.city = outletForm.city.trim();
      if (outletForm.state.trim()) body.state = outletForm.state.trim();
      if (outletForm.country.trim()) body.country = outletForm.country.trim();
      const receipt = await ApiClient.post<OutletRecord>(
        estateCreationPath(selected.id, 'outlets', aggregatorId),
        body,
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      if (
        !validOutlet(receipt, selected.id) ||
        receipt.reference !== reference ||
        receipt.name !== name ||
        receipt.status !== 'ACTIVE' ||
        receipt.version !== 1 ||
        receipt.code !== (code ? code.toUpperCase() : null) ||
        receipt.displayName !== (body.displayName ?? null) ||
        receipt.addressLine !== (body.addressLine ?? null) ||
        receipt.city !== (body.city ?? null) ||
        receipt.state !== (body.state ?? null) ||
        receipt.country !== (body.country ?? 'NG')
      )
        throw new Error('Outlet receipt did not match the request.');
      setOutletForm(EMPTY_OUTLET_FORM);
      setOutletsMsg(`Outlet ${reference} created.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, 'Outlet creation');
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const startEditOutlet = (outlet: OutletRecord) => {
    if (outletBusy || outletsLoading || outletUnconfirmed) return;
    if (editingOutletId === outlet.id && !editingTerminalId) return;
    if (
      (editingOutletId || editingTerminalId) &&
      !window.confirm('Discard the current outlet or terminal editor before opening another?')
    )
      return;
    setEditingTerminalId(null);
    setEditingOutletId(outlet.id);
    setOutletBoundaryMsg('');
    setOutletsError('');
    setOutletsMsg('');
    setEditingOutletForm({
      name: outlet.name ?? '',
      displayName: outlet.displayName ?? '',
      code: outlet.code ?? '',
      addressLine: outlet.addressLine ?? '',
      city: outlet.city ?? '',
      state: outlet.state ?? '',
      country: outlet.country ?? '',
      expectedVersion: outlet.version,
    });
  };

  const saveOutletMetadata = async (event: React.FormEvent, outlet: OutletRecord) => {
    event.preventDefault();
    if (
      !selected ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    if (
      editingOutletId !== outlet.id ||
      !Number.isSafeInteger(editingOutletForm.expectedVersion) ||
      (editingOutletForm.expectedVersion ?? 0) < 1
    )
      return;
    if (editingOutletForm.name.trim().length < 2) {
      setOutletsError('Outlet name must be at least 2 characters.');
      return;
    }
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    setOutletBoundaryMsg('');
    try {
      const outcome = await updateAgentOutletMetadata(outlet.id, {
        name: editingOutletForm.name,
        displayName: editingOutletForm.displayName,
        addressLine: editingOutletForm.addressLine,
        city: editingOutletForm.city,
        state: editingOutletForm.state,
        country: editingOutletForm.country,
        expectedVersion: editingOutletForm.expectedVersion,
      });
      if (outcome.status === 'BLOCKED') {
        setOutletBoundaryMsg(outcome.message);
        return;
      }
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      const receipt = outcome.data;
      if (
        !validOutlet(receipt, selected.id) ||
        receipt.id !== outlet.id ||
        receipt.version !== (editingOutletForm.expectedVersion ?? 0) + 1 ||
        receipt.name !== editingOutletForm.name.trim() ||
        receipt.displayName !== nullableTrim(editingOutletForm.displayName) ||
        receipt.addressLine !== nullableTrim(editingOutletForm.addressLine) ||
        receipt.city !== nullableTrim(editingOutletForm.city) ||
        receipt.state !== nullableTrim(editingOutletForm.state) ||
        receipt.country !== nullableTrim(editingOutletForm.country)
      )
        throw new Error('Outlet metadata receipt did not match the request.');
      setEditingOutletId(null);
      setOutletsMsg(`Outlet ${outlet.reference} metadata updated.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, 'Outlet metadata update');
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const doOutletLifecycle = async (
    outletId: string,
    action: 'suspend' | 'reactivate' | 'terminate',
  ) => {
    if (
      !selected ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    const current = outlets.find((row) => row.id === outletId);
    if (
      editingOutletId ||
      editingTerminalId ||
      !current ||
      (action === 'suspend' && current.status !== 'ACTIVE') ||
      (action === 'reactivate' &&
        (current.status !== 'SUSPENDED' || selected.status !== 'ACTIVE')) ||
      (action === 'terminate' && current.status === 'TERMINATED')
    )
      return;
    if (
      action === 'terminate' &&
      !window.confirm(`Terminate outlet ${current.reference}? This action cannot be undone.`)
    )
      return;
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    try {
      const receipt = await ApiClient.post<OutletRecord>(
        `/internal/outlets/${encodeURIComponent(outletId)}/${action}`,
        { expectedVersion: current.version },
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      const expected =
        action === 'suspend' ? 'SUSPENDED' : action === 'terminate' ? 'TERMINATED' : 'ACTIVE';
      if (
        !validOutlet(receipt, selected.id) ||
        receipt.id !== outletId ||
        receipt.reference !== current.reference ||
        receipt.code !== current.code ||
        receipt.status !== expected ||
        receipt.version !== current.version + 1
      )
        throw new Error('Outlet lifecycle receipt did not match the request.');
      setOutletsMsg(`Outlet ${action} succeeded.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, `Outlet ${action}`);
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const createTerminal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selected ||
      selected.status !== 'ACTIVE' ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    if (editingOutletId || editingTerminalId) return;
    const reference = terminalForm.reference.trim();
    const code = terminalForm.code.trim();
    const outletId = terminalForm.outletId.trim();
    if (reference.length < 3 || !outletId) {
      setOutletsError('Terminal reference (min 3 chars) and an outlet selection are required.');
      return;
    }
    if (!outlets.some((outlet) => outlet.id === outletId && outlet.status === 'ACTIVE')) {
      setOutletsError('Select an active outlet assigned to this Agent.');
      return;
    }
    if (code && (code.length < 3 || code.length > 80)) {
      setOutletsError('Terminal code must be 3–80 characters when provided.');
      return;
    }
    const aggregatorId = terminalForm.aggregatorId.trim();
    if (aggregatorId && !UUID_PATTERN.test(aggregatorId)) {
      setOutletsError('Aggregator ID must be a UUID.');
      return;
    }
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    setTerminalBoundaryMsg('');
    try {
      const body: Record<string, string> = { reference, outletId };
      if (code) body.code = code;
      if (terminalForm.label.trim()) body.label = terminalForm.label.trim();
      if (terminalForm.serialNumber.trim()) body.serialNumber = terminalForm.serialNumber.trim();
      const receipt = await ApiClient.post<TerminalRecord>(
        estateCreationPath(selected.id, 'terminals', aggregatorId),
        body,
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      if (
        !validTerminal(receipt, selected.id) ||
        receipt.reference !== reference ||
        receipt.outletId !== outletId ||
        receipt.status !== 'ACTIVE' ||
        receipt.version !== 1 ||
        receipt.code !== (code ? code.toUpperCase() : null) ||
        receipt.label !== (body.label ?? null) ||
        receipt.serialNumber !== (body.serialNumber ?? null)
      )
        throw new Error('Terminal receipt did not match the request.');
      setTerminalForm((cur) => ({
        ...cur,
        aggregatorId: '',
        reference: '',
        code: '',
        label: '',
        serialNumber: '',
      }));
      setOutletsMsg(`Terminal ${reference} created.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, 'Terminal creation');
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const startEditTerminal = (terminal: TerminalRecord) => {
    if (outletBusy || outletsLoading || outletUnconfirmed) return;
    if (editingTerminalId === terminal.id && !editingOutletId) return;
    if (
      (editingOutletId || editingTerminalId) &&
      !window.confirm('Discard the current outlet or terminal editor before opening another?')
    )
      return;
    setEditingOutletId(null);
    setEditingTerminalId(terminal.id);
    setTerminalBoundaryMsg('');
    setOutletsError('');
    setOutletsMsg('');
    setEditingTerminalForm({
      label: terminal.label ?? '',
      serialNumber: terminal.serialNumber ?? '',
      code: terminal.code ?? '',
      expectedVersion: terminal.version,
    });
  };

  const saveTerminalMetadata = async (event: React.FormEvent, terminal: TerminalRecord) => {
    event.preventDefault();
    if (
      !selected ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed ||
      editingTerminalId !== terminal.id ||
      !Number.isSafeInteger(editingTerminalForm.expectedVersion) ||
      (editingTerminalForm.expectedVersion ?? 0) < 1
    )
      return;
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    setTerminalBoundaryMsg('');
    try {
      const outcome = await updateAgentTerminalMetadata(terminal.id, {
        label: editingTerminalForm.label,
        serialNumber: editingTerminalForm.serialNumber,
        expectedVersion: editingTerminalForm.expectedVersion,
      });
      if (outcome.status === 'BLOCKED') {
        setTerminalBoundaryMsg(outcome.message);
        return;
      }
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      const receipt = outcome.data;
      if (
        !validTerminal(receipt, selected.id) ||
        receipt.id !== terminal.id ||
        receipt.outletId !== terminal.outletId ||
        receipt.reference !== terminal.reference ||
        receipt.status !== terminal.status ||
        receipt.version !== (editingTerminalForm.expectedVersion ?? 0) + 1 ||
        receipt.label !== nullableTrim(editingTerminalForm.label) ||
        receipt.serialNumber !== nullableTrim(editingTerminalForm.serialNumber)
      )
        throw new Error('Terminal metadata receipt did not match the request.');
      setEditingTerminalId(null);
      setOutletsMsg(`Terminal ${terminal.reference} metadata updated.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, 'Terminal metadata update');
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const doTerminalLifecycle = async (
    terminalId: string,
    action: 'suspend' | 'reactivate' | 'terminate',
  ) => {
    if (
      !selected ||
      !canManageOutletsTerminals ||
      outletBusy ||
      outletWriteInFlight.current ||
      outletUnconfirmed ||
      outletsLoading ||
      !outletsLoaded ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    const current = terminals.find((row) => row.id === terminalId);
    if (
      editingOutletId ||
      editingTerminalId ||
      !current ||
      (action === 'suspend' && current.status !== 'ACTIVE') ||
      (action === 'reactivate' &&
        (current.status !== 'SUSPENDED' ||
          selected.status !== 'ACTIVE' ||
          !outlets.some(
            (outlet) => outlet.id === current.outletId && outlet.status === 'ACTIVE',
          ))) ||
      (action === 'terminate' && current.status === 'TERMINATED')
    )
      return;
    if (
      action === 'terminate' &&
      !window.confirm(`Terminate terminal ${current.reference}? This action cannot be undone.`)
    )
      return;
    outletWriteInFlight.current = true;
    closeEstateInspection();
    outletReadGeneration.current += 1;
    setOutletBusy(true);
    setOutletsError('');
    setOutletsMsg('');
    try {
      const receipt = await ApiClient.post<TerminalRecord>(
        `/internal/terminals/${encodeURIComponent(terminalId)}/${action}`,
        { expectedVersion: current.version },
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      const expected =
        action === 'suspend' ? 'SUSPENDED' : action === 'terminate' ? 'TERMINATED' : 'ACTIVE';
      if (
        !validTerminal(receipt, selected.id) ||
        receipt.id !== terminalId ||
        receipt.reference !== current.reference ||
        receipt.code !== current.code ||
        receipt.status !== expected ||
        receipt.version !== current.version + 1 ||
        receipt.outletId !== current.outletId
      )
        throw new Error('Terminal lifecycle receipt did not match the request.');
      setOutletsMsg(`Terminal ${action} succeeded.`);
      await loadOutletsAndTerminals(selected.id);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        outletFailure(e, `Terminal ${action}`);
    } finally {
      outletWriteInFlight.current = false;
      if (mountedRef.current) setOutletBusy(false);
    }
  };

  const loadAgentLimits = async (agentId: string, page = 1) => {
    if (!canViewLimitCatalog) return;
    const request = ++limitReadGeneration.current;
    const valid = () =>
      mountedRef.current &&
      selectedAgentId.current === agentId &&
      request === limitReadGeneration.current;
    setLimitsLoading(true);
    setLimitsLoaded(false);
    setLimitReviewReady(false);
    setLimitsError('');
    try {
      const res: any = await ApiClient.get(
        `/internal/limit-assignments/agent/${encodeURIComponent(agentId)}?page=${page}&limit=20`,
      );
      if (!valid()) return;
      if (
        !res ||
        !Array.isArray(res.data) ||
        !res.data.every((row: unknown) => validAgentLimit(row, agentId)) ||
        new Set(res.data.map((row: AgentLimitAssignmentRecord) => row.id)).size !==
          res.data.length ||
        res.page !== page ||
        res.limit !== 20 ||
        !Number.isSafeInteger(res.total) ||
        res.total < 0 ||
        !Number.isSafeInteger(res.totalPages) ||
        res.totalPages !== Math.ceil(res.total / 20) ||
        typeof res.hasNextPage !== 'boolean' ||
        res.hasNextPage !== page < res.totalPages ||
        res.data.length > 20 ||
        res.data.length > res.total
      )
        throw new Error('Invalid or cross-Agent limit assignment page.');
      setAgentLimits(res.data);
      setLimitPage(page);
      setLimitHasNext(res.hasNextPage);
      setLimitTotal(res.total);
      setLimitsLoaded(true);
      if (limitUnconfirmed) setLimitReviewReady(true);
    } catch (e: any) {
      if (valid()) {
        setLimitsLoaded(false);
        setLimitsError(e?.message || 'Failed to load agent limit assignments');
      }
    } finally {
      if (valid()) setLimitsLoading(false);
    }
  };

  const limitFailure = (error: any, operation: string) => {
    if (operationUncertain(error)) {
      setLimitUnconfirmed(true);
      setLimitReviewReady(false);
      setLimitsError(
        `${operation} outcome is unconfirmed or conflicted. Review Agent assignments and audit history independently before another action.${error?.message ? ` ${error.message}` : ''}`,
      );
    } else setLimitsError(error?.message || `${operation} was rejected.`);
  };

  const assignAgentLimit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selected ||
      !canAssignLimit ||
      limitsBusy ||
      limitWriteInFlight.current ||
      limitUnconfirmed ||
      limitsLoading ||
      (canViewLimitCatalog && !limitsLoaded) ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed
    )
      return;
    const code = newLimitProfileCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(code)) {
      setLimitsError('Limit profile code must contain 3–80 letters, numbers or underscores.');
      return;
    }
    limitWriteInFlight.current = true;
    limitReadGeneration.current += 1;
    setLimitsBusy(true);
    setLimitsError('');
    setLimitsMsg('');
    try {
      const receipt = await ApiClient.post<AgentLimitAssignmentRecord>(
        '/internal/limit-assignments',
        { subjectType: 'AGENT', subjectId: selected.id, limitProfileCode: code },
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      if (
        !validAgentLimit(receipt, selected.id) ||
        receipt.limitProfileCode !== code ||
        receipt.isActive !== true
      )
        throw new Error('Assignment receipt did not match the request.');
      setNewLimitProfileCode('');
      setLimitsMsg(
        canViewLimitCatalog
          ? `Assigned limit profile ${code} to ${selected.reference}.`
          : `Assigned limit profile ${code} to ${selected.reference}. Viewing existing assignments requires limit.view.`,
      );
      if (canViewLimitCatalog) await loadAgentLimits(selected.id, 1);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        limitFailure(e, 'Limit assignment');
    } finally {
      limitWriteInFlight.current = false;
      if (mountedRef.current) setLimitsBusy(false);
    }
  };

  const toggleAgentLimit = async (item: AgentLimitAssignmentRecord) => {
    if (
      !selected ||
      !canAssignLimit ||
      limitsBusy ||
      limitWriteInFlight.current ||
      limitUnconfirmed ||
      limitsLoading ||
      !limitsLoaded ||
      newLimitProfileCode.trim() ||
      lifecycleBusy ||
      lifecycleReviewBusy ||
      lifecycleUnconfirmed ||
      !validAgentLimit(item, selected.id) ||
      !agentLimits.some((row) => row.id === item.id && row.version === item.version)
    )
      return;
    limitWriteInFlight.current = true;
    limitReadGeneration.current += 1;
    setLimitsBusy(true);
    setLimitsError('');
    setLimitsMsg('');
    try {
      const receipt = await ApiClient.patch<AgentLimitAssignmentRecord>(
        `/internal/limit-assignments/${encodeURIComponent(item.id)}`,
        { subjectType: 'AGENT', isActive: !item.isActive, version: item.version },
      );
      if (!mountedRef.current || selectedAgentId.current !== selected.id) return;
      if (
        !validAgentLimit(receipt, selected.id) ||
        receipt.id !== item.id ||
        receipt.limitProfileCode !== item.limitProfileCode ||
        receipt.isActive !== !item.isActive ||
        receipt.version !== item.version! + 1
      )
        throw new Error('Limit update receipt did not match the request.');
      setLimitsMsg(
        `Limit profile ${item.limitProfileCode} ${item.isActive ? 'deactivated' : 'activated'}.`,
      );
      await loadAgentLimits(selected.id, limitPage);
    } catch (e: any) {
      if (mountedRef.current && selectedAgentId.current === selected.id)
        limitFailure(e, 'Limit update');
    } finally {
      limitWriteInFlight.current = false;
      if (mountedRef.current) setLimitsBusy(false);
    }
  };

  const inspectApplication = async (applicationId: string) => {
    if (!canReviewApplications || inspectAppLoading) return;
    setInspectAppLoading(true);
    setApplicationsError('');
    try {
      const detail = await ApiClient.get<AgentApplicationRecord>(
        `/internal/agents/applications/${encodeURIComponent(applicationId)}`,
      );
      if (!mountedRef.current) return;
      if (
        !detail ||
        detail.id !== applicationId ||
        typeof detail.reference !== 'string' ||
        typeof detail.status !== 'string'
      )
        throw new Error('Application details could not be verified.');
      inspectedIdRef.current = detail.id;
      setInspectedApplication(detail);
    } catch (e: any) {
      if (mountedRef.current) {
        inspectedIdRef.current = null;
        setInspectedApplication(null);
        setApplicationsError(e?.message || 'Failed to load application details');
      }
    } finally {
      if (mountedRef.current) setInspectAppLoading(false);
    }
  };

  const handleApplicationAction = async (
    app: AgentApplicationRecord,
    action: 'review' | 'approve' | 'reject' | 'activate',
  ) => {
    if (
      !canChangeApplications ||
      (action === 'activate' &&
        (!canActivate ||
          app.status !== 'APPROVED' ||
          (!!app.agentId && app.linkedAgentStatus !== 'PENDING'))) ||
      applicationBusyId ||
      onboardingOpen ||
      applicationActionRef.current ||
      applicationsLoading ||
      applicationsNeedRefresh
    )
      return;
    if (action === 'reject' && !(rejectReasons[app.id] || '').trim()) {
      setApplicationsError('A rejection reason is required before rejecting an application.');
      return;
    }
    /*
     * The backend refuses this regardless — the check is not a bypass guard. It exists so the
     * operator gets the reason instead of a bare 403 if the row was rendered before this session
     * refreshed its capability annotation.
     */
    if (app.selfSubmitted === true && (action === 'approve' || action === 'reject')) {
      setApplicationsError(
        'Separation of duties: you submitted this application, so you cannot approve or reject it. ' +
          'A different operator holding review permission must decide it.',
      );
      return;
    }
    applicationActionRef.current = true;
    setApplicationBusyId(app.id);
    setApplicationsError('');
    setApplicationsMsg('');
    try {
      if (action === 'activate') {
        const activated: any = await ApiClient.post(
          `/internal/admin/agents/applications/${encodeURIComponent(app.id)}/activate`,
        );
        if (!mountedRef.current) return;
        if (
          !activated ||
          activated.status !== 'ACTIVE' ||
          typeof activated.id !== 'string' ||
          !activated.id ||
          typeof activated.reference !== 'string' ||
          !activated.reference.trim() ||
          (app.agentId
            ? activated.id !== app.agentId
            : activated.reference !== app.applicantReference)
        )
          throw new Error('Activation receipt did not match the application.');
        setActivationResult({
          applicationId: app.id,
          agentId: activated.id,
          reference: activated.reference,
        });
        setApplicationsMsg(
          `Application ${app.reference} activated as Agent ${activated.reference}.`,
        );
        await Promise.all([loadApplications(), refreshDirectory.current()]);
      } else if (action === 'reject') {
        const rejected = await ApiClient.post<AgentApplicationRecord>(
          `/internal/agents/applications/${encodeURIComponent(app.id)}/reject`,
          {
            reason: (rejectReasons[app.id] || '').trim(),
          },
        );
        if (!mountedRef.current) return;
        if (!rejected || rejected.id !== app.id || rejected.status !== 'REJECTED')
          throw new Error('Rejection receipt did not match the application.');
        setRejectReasons((cur) => ({ ...cur, [app.id]: '' }));
        setApplicationsMsg(`Application ${app.reference} rejected.`);
        await loadApplications();
      } else {
        const receipt = await ApiClient.post<AgentApplicationRecord>(
          `/internal/agents/applications/${encodeURIComponent(app.id)}/${action}`,
        );
        if (!mountedRef.current) return;
        if (
          !receipt ||
          receipt.id !== app.id ||
          receipt.status !== (action === 'review' ? 'UNDER_REVIEW' : 'APPROVED')
        )
          throw new Error('Decision receipt did not match the application.');
        setApplicationsMsg(
          action === 'review'
            ? `Application ${app.reference} marked under review.`
            : `Application ${app.reference} approved.`,
        );
        await loadApplications();
      }
    } catch (e: any) {
      if (mountedRef.current) {
        applicationsUncertaintyVersion.current++;
        setApplicationsNeedRefresh(true);
        setApplicationsReviewPending(true);
        setApplicationsReviewReady(false);
        setApplicationsError(
          `Application ${action} outcome not confirmed. Refresh and inspect before retrying. ${e?.message || ''}`,
        );
      }
    } finally {
      applicationActionRef.current = false;
      if (mountedRef.current) setApplicationBusyId(null);
      // Re-read the reviewed record so the detail shows the persisted status, not the pre-click one.
      if (mountedRef.current && inspectedIdRef.current === app.id) void inspectApplication(app.id);
    }
  };

  const closeDetail = () => {
    if (detailBusy || !mayLeaveAgent()) return;
    detailLookupGeneration.current += 1;
    setDetailLookup(null);
    selectedAgentId.current = null;
    resetReceivingLookup();
    positionRequest.current += 1;
    agentHistoryRequest.current += 1;
    setAgentHistoryLoading(false);
    catalogRequest.current += 1;
    setLimitCatalogLoading(false);
    closeEstateInspection();
    outletReadGeneration.current += 1;
    limitReadGeneration.current += 1;
    setLimitUnconfirmed(false);
    setLimitReviewReady(false);
    setNewLimitProfileCode('');
    setLifecycleUnconfirmed(false);
    setLifecycleReviewStatus(null);
    setOutletUnconfirmed(false);
    setOutletReviewReady(false);
    setOutletForm(EMPTY_OUTLET_FORM);
    setTerminalForm(EMPTY_TERMINAL_FORM);
    setSelected(null);
  };

  if (!canView) {
    /*
     * Approved frame B5. A role that holds neither `agent.view` nor a funding function has reached
     * this view some other way — normally a shared link. The frame's whole point is to say the job
     * belongs to someone else rather than render a form that could never be submitted, so that is
     * what this branch renders instead of a bare "not entitled" line.
     */
    if (!canManageFunding) {
      return (
        <div className="mn-operational" style={wrap} data-testid="agent-funding-denied-workspace">
          <AgentFundingDenied
            roleLabel={principal?.roles[0]?.replace(/_/g, ' ') ?? 'your role'}
            heldCapabilities={capabilitiesFromScopes(principal?.scopes ?? [])}
          />
        </div>
      );
    }
    return (
      <div className="mn-operational" style={wrap} data-testid="agent-funding-only-workspace">
        {canManageFunding ? (
          <header className="agent-network-header">
            <div>
              <p className="agent-network-eyebrow">FINANCE OPERATIONS</p>
              <h2>Agent funding and defunding</h2>
              <p>
                This workspace is limited to funding actions granted to your role. Agent directory,
                profile and receiving-number details are not loaded without <code>agent.view</code>.
              </p>
            </div>
          </header>
        ) : (
          <div style={denied} data-testid="agent-directory-not-entitled">
            <strong>Not entitled:</strong> Agent directory and Agent receiving-number lookup require{' '}
            <code>agent.view</code>. Your roles: {principal?.roles.join(', ')}
          </div>
        )}
        {canManageFunding && (
          <AgentFundingPanel onFundingGuardChange={reportFundingGuard} onOpenJournal={onOpenJournal} />
        )}
      </div>
    );
  }

  const hasNextPage = page * DIRECTORY_PAGE_SIZE < total;
  const activeClassOptions = classCatalog.filter((c) => c.isActive !== false);
  const activeOutlets = outlets.filter((outlet) => outlet.status === 'ACTIVE');

  const detailLookupNotice = detailLookup && (
    <div
      style={detailLookup.error ? errBox : loadingBox}
      role={detailLookup.error ? 'alert' : 'status'}
    >
      {detailLookup.error || 'Loading Agent details…'}{' '}
      {detailLookup.error && (
        <button
          type="button"
          style={smallBtn}
          disabled={agentBusy}
          onClick={() => findAgentDetail(detailLookup.id)}
        >
          Retry opening Agent
        </button>
      )}
    </div>
  );

  return (
    <div className="mn-operational" style={wrap}>
      {/*
        Approved frame G01 — crumb, title and its lede: "Find an Agent by business name or
        reference, then open their operational record." The previous heading was a <h2>, so this
        screen had NO level-one heading at all: screen-reader heading navigation started at level
        two, and the page's own name was not exposed as the document's title. The h2 was styled as
        the page title, so this was invisible to everyone driving the UI with a mouse. Replaced
        with the design system's PageHeader, which emits a proper <h1> and the focus target.
      */}
      <PageHeader
        breadcrumb={['Agents', 'Agent network']}
        title="Agent network"
        description="Find an Agent by business name or reference, then open their operational record."
      />
      {/*
        The section jump-links survive the heading change; the duplicated title and lede do not.
        They are in-page anchors to #agent-directory / #agent-applications, not navigation chrome,
        so removing them would strand the anchors.
      */}
      {canReviewApplications && (
        <p className="agent-network-jump">
          <a href="#agent-applications">Onboarding applications</a>
        </p>
      )}

      {selected && (
        <section
          aria-label="Agent workspace"
          className="agent-network-workspace"
          data-testid="agent-record-workspace"
        >
          <div className="agent-network-drawer__header" style={drawerHead}>
            <div>
              {selected.businessName?.trim() ? (
                <div data-testid="agent-drawer-business-name">
                  <strong>{selected.businessName}</strong>
                </div>
              ) : null}
              <strong ref={workspaceHeadingRef} tabIndex={-1}>
                {selected.reference}
              </strong>{' '}
              —{' '}
              <span style={badge(selected.status)}>{selected.status}</span>
            </div>
            <div style={actionRow}>
              {canManageSupport && onNavigateToSupportTickets && (
                <button
                  type="button"
                  style={smallBtn}
                  data-testid="open-agent-support-tickets"
                  onClick={() => onNavigateToSupportTickets(selected.id)}
                >
                  Support tickets
                </button>
              )}
              {canManageFunding && (
                <button
                  type="button"
                  style={smallBtn}
                  onClick={() => {
                    if (fundingTargetAgentId !== selected.id && mayChangeFundingTarget()) {
                      setFundingTargetAgentId(selected.id);
                      setFundingTargetIdentity({
                        reference: selected.reference,
                        businessName: selected.businessName?.trim() ? selected.businessName : null,
                      });
                    }
                  }}
                >
                  Target in funding
                </button>
              )}
              <button
                type="button"
                style={smallBtn}
                disabled={agentBusy || detailGuard || !!(detailLookup && !detailLookup.error)}
                onClick={() => findAgentDetail(selected.id)}
              >
                Refresh agent record
              </button>
              <button type="button" disabled={detailBusy} onClick={closeDetail} style={smallBtn}>
                Back to directory
              </button>
            </div>
          </div>
          <div className="agent-network-drawer__body" style={drawerBody}>
            <div
              role="tablist"
              aria-label="Agent record sections"
              className="agent-record-tabs"
              data-testid="agent-record-tabs"
              onKeyDown={(event) => {
                const order = ['overview', 'services', 'outlets', 'activity', 'funding', 'access'] as const;
                const current = order.indexOf(recordTab as (typeof order)[number]);
                let next = -1;
                if (event.key === 'ArrowRight') next = (current + 1) % order.length;
                else if (event.key === 'ArrowLeft') next = (current - 1 + order.length) % order.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = order.length - 1;
                if (next < 0) return;
                event.preventDefault();
                const key = order[next];
                setRecordTab(key);
                requestAnimationFrame(() => document.getElementById(`agent-record-tab-${key}`)?.focus());
              }}
            >
              <button
                type="button"
                role="tab"
                id="agent-record-tab-overview"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'overview'}
                tabIndex={recordTab === 'overview' ? 0 : -1}
                data-testid="agent-record-tab-overview"
                className={recordTab === 'overview' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('overview')}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                id="agent-record-tab-services"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'services'}
                tabIndex={recordTab === 'services' ? 0 : -1}
                data-testid="agent-record-tab-services"
                className={recordTab === 'services' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('services')}
              >
                Services & limits
              </button>
              <button
                type="button"
                role="tab"
                id="agent-record-tab-outlets"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'outlets'}
                tabIndex={recordTab === 'outlets' ? 0 : -1}
                data-testid="agent-record-tab-outlets"
                className={recordTab === 'outlets' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('outlets')}
              >
                Outlets
              </button>
              <button
                type="button"
                role="tab"
                id="agent-record-tab-activity"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'activity'}
                tabIndex={recordTab === 'activity' ? 0 : -1}
                data-testid="agent-record-tab-activity"
                className={recordTab === 'activity' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('activity')}
              >
                Activity
              </button>
              <button
                type="button"
                role="tab"
                id="agent-record-tab-funding"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'funding'}
                tabIndex={recordTab === 'funding' ? 0 : -1}
                data-testid="agent-record-tab-funding"
                className={recordTab === 'funding' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('funding')}
              >
                Funding
              </button>
              <button
                type="button"
                role="tab"
                id="agent-record-tab-access"
                aria-controls="agent-record-panel"
                aria-selected={recordTab === 'access'}
                tabIndex={recordTab === 'access' ? 0 : -1}
                data-testid="agent-record-tab-access"
                className={recordTab === 'access' ? 'agent-record-tab agent-record-tab--active' : 'agent-record-tab'}
                onClick={() => setRecordTab('access')}
              >
                Access & support
              </button>
            </div>
            <div role="tabpanel" id="agent-record-panel" aria-labelledby={`agent-record-tab-${recordTab}`} className="agent-record-panel">
            <div className={recordTab === 'overview' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="overview">
            {detailLookupNotice}
            {/*
              RECORD SUMMARY — the three facts the operator leads with in the approved Agent
              workspace frame: what the Agent is worth right now, whether it may operate, and
              which class governs what it can do. Every value comes from a read already loaded on
              this record; a value that has not loaded is named as not loaded, never shown as
              zero, so "balance not read" can never be mistaken for "wallet empty".
            */}
            <div className="agent-record-summary" aria-label="Agent record summary">
              <div className="agent-record-summary__card">
                <span className="agent-record-summary__label">Wallet balance</span>
                {position ? (
                  <strong className="agent-record-summary__value">
                    {formatMinor(position.balanceMinor, position.currency)}
                  </strong>
                ) : (
                  <strong className="agent-record-summary__value agent-record-summary__value--muted">
                    {detailError ? 'Not available' : 'Loading…'}
                  </strong>
                )}
                <span className="agent-record-summary__hint">
                  {position
                    ? `Ledger-derived · ${position.currency || 'currency unavailable'}`
                    : 'Not read from the ledger yet'}
                </span>
              </div>
              <div className="agent-record-summary__card">
                <span className="agent-record-summary__label">Lifecycle</span>
                <strong className="agent-record-summary__value">{selected.status}</strong>
                <span className="agent-record-summary__hint">
                  {selected.status === 'ACTIVE'
                    ? 'May operate within its assigned services'
                    : selected.status === 'SUSPENDED'
                      ? 'Operational services blocked; receiving number retained'
                      : 'Lifecycle state limits permitted actions'}
                </span>
              </div>
              <div className="agent-record-summary__card">
                <span className="agent-record-summary__label">Class</span>
                <strong className="agent-record-summary__value">
                  {(() => {
                    const matched = classCatalog.find((c) => c.id === selected.agentClassId);
                    if (matched) return matched.name;
                    if (selected.agentClassId) return 'Class name unavailable';
                    return 'None assigned';
                  })()}
                </strong>
                <span className="agent-record-summary__hint">
                  {selected.agentClassId
                    ? 'Configured services apply'
                    : 'No class is in force for this Agent'}
                </span>
              </div>
            </div>
            {classCatalogError ? (
              <div style={errBox} role="status" data-testid="agent-class-catalog-error">
                Agent class catalogue could not be read: {classCatalogError} Class names and target
                choices may be incomplete.
              </div>
            ) : null}
            <div>
              <strong>Class:</strong>{' '}
              {(() => {
                const matched = classCatalog.find((c) => c.id === selected.agentClassId);
                return matched
                  ? matched.name
                  : selected.agentClassId
                    ? 'Class name unavailable'
                    : 'None assigned';
              })()}{' '}
              <button
                type="button"
                style={smallBtn}
                disabled={classCatalogLoading}
                onClick={() => void loadClassCatalog()}
              >
                {classCatalogLoading
                  ? 'Loading classes…'
                  : classCatalog.length > 0
                    ? 'Refresh class catalog'
                    : 'Resolve class name'}
              </button>
            </div>
            <details className="agent-record-diagnostics" style={muted} data-testid="agent-record-diagnostics">
              <summary>Diagnostics</summary>
              <div>
                Agent ID: <code data-testid="agent-record-id">{selected.id}</code>
              </div>
              <div>
                Class ID:{' '}
                {selected.agentClassId ? (
                  <code data-testid="agent-record-class-id">{selected.agentClassId}</code>
                ) : (
                  'None assigned'
                )}
              </div>
              <div>
                Class code:{' '}
                {(() => {
                  const matched = classCatalog.find((c) => c.id === selected.agentClassId);
                  return matched ? (
                    <code data-testid="agent-record-class-code">{matched.code}</code>
                  ) : (
                    'Not resolved'
                  );
                })()}
              </div>
            </details>
            {classReadinessError ? (
              <div style={errBox} role="alert" data-testid="agent-class-readiness-error">
                Class readiness could not be read: {classReadinessError} Nothing is assumed to be
                permitted.
              </div>
            ) : null}
            <AgentClassAssignmentPanel
              agentId={selected.id}
              currentClassId={selected.agentClassId}
              availableClasses={classCatalog}
              canManageClasses={canManageClasses}
              onReclassify={canManageClasses ? reclassifyAgent : undefined}
              readiness={classReadiness}
              impactPreview={classImpact}
              impactPreviewError={classImpactError}
              impactPreviewLoading={classImpactLoading}
              agentVersion={selected.version}
              onPreviewTargetClass={
                canView
                  ? (targetClassId: string) => {
                      if (targetClassId && targetClassId !== selected.agentClassId)
                        void loadClassImpact(selected.id, targetClassId);
                      else {
                        classImpactGeneration.current += 1;
                        setClassImpact(null);
                        setClassImpactError('');
                        setClassImpactLoading(false);
                      }
                    }
                  : undefined
              }
            />

            <div style={card} data-testid="agent-class-history">
              <div style={sectionHead}>
                <strong>Class change history</strong>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={classHistoryLoading}
                  onClick={() => void loadClassHistory(selected.id)}
                >
                  {classHistoryLoading
                    ? 'Loading…'
                    : classHistory === null
                      ? 'Load class history'
                      : 'Refresh class history'}
                </button>
              </div>
              {classHistoryError ? (
                <div style={errBox} role="alert">
                  {classHistoryError}
                </div>
              ) : classHistory === null ? (
                <p style={smallMuted}>
                  Not read yet. History is projected from the Agent audit trail, so it can only show
                  reclassifications that were actually recorded.
                </p>
              ) : classHistory.length === 0 ? (
                <p style={smallMuted}>
                  No governed reclassification has been recorded for this Agent. Its class is still
                  the one assigned when its application was approved.
                </p>
              ) : (
                <ul style={compactList} data-testid="agent-class-history-rows">
                  {classHistory.map((entry, index) => (
                    <li key={`${entry.occurredAt}-${index}`} style={compactListItem}>
                      <span>
                        <code>
                          {entry.previousClass?.code ?? entry.previousClassId ?? '—'} →{' '}
                          {entry.newClass?.code ?? entry.newClassId ?? '—'}
                        </code>{' '}
                        · {new Date(entry.occurredAt).toLocaleString()}
                      </span>
                      <span>
                        {entry.reason ?? 'No reason recorded'} · {entry.actor}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {detailError && (
              <div style={errBox} role="alert">
                {detailError}
              </div>
            )}
            </div>
            <div className={recordTab === 'funding' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="funding">
            {position ? (
              <div style={card}>
                <strong>
                  Financial Position ({position.currency || 'currency unavailable'} ledger-derived)
                </strong>
                <div>
                  Wallet: {position.walletExists ? <code>{position.walletId}</code> : 'none'}
                  {position.status ? ` (${position.status})` : ''} — Balance:{' '}
                  <strong>{formatMinor(position.balanceMinor, position.currency)}</strong>
                  {position.availableBalanceMinor !== undefined && (
                    <>
                      {' '}
                      · Available: {formatMinor(position.availableBalanceMinor, position.currency)}
                    </>
                  )}
                </div>
              </div>
            ) : !detailError ? (
              <div style={loadingBox}>Loading position…</div>
            ) : null}

            </div>
            <div className={recordTab === 'access' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="access">
            <div style={card}>
              <div style={sectionHead}>
                <strong>Agent Receiving Number</strong>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={!canViewReceivingNumber || receivingLoading || receivingNotEntitled}
                  onClick={() => void loadReceivingNumber(selected.id)}
                >
                  {!canViewReceivingNumber || receivingNotEntitled
                    ? 'Not entitled'
                    : receivingLoading
                      ? 'Loading…'
                      : 'Load receiving number'}
                </button>
              </div>
              {(!canViewReceivingNumber || receivingNotEntitled) && (
                <div
                  style={{
                    marginTop: 6,
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: '#FFFBEB',
                    border: '1px solid #FCD34D',
                    color: '#92400E',
                    fontSize: 12,
                  }}
                  role="status"
                  data-testid="receiving-number-not-entitled"
                >
                  <strong>Not entitled:</strong> Viewing an Agent receiving number requires an
                  authorized workforce principal (<code>OPERATOR</code>, <code>SERVICE</code>, or{' '}
                  <code>PRIVILEGED</code>) with <code>agent.view</code>. Forbidden requests are not
                  retried.
                </div>
              )}
              {receivingError && (
                <div style={errBox} role="alert">
                  {receivingError}
                </div>
              )}
              {canViewReceivingNumber && !receivingNotEntitled && receivingInfo && (
                <div style={{ marginTop: 6 }}>
                  Number: <strong>{receivingInfo.receivingNumber ?? 'Not allocated'}</strong> ·
                  Status: <span style={badge(receivingInfo.status)}>{receivingInfo.status}</span>
                </div>
              )}
            </div>

            </div>
            <div className={recordTab === 'overview' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="overview">
            {canLifecycle ? (
              <div style={card}>
                <strong>Lifecycle Governance</strong>
                <p style={{ ...smallMuted, marginTop: 4, marginBottom: 8 }}>
                  <strong>Consequences:</strong> Suspending an Agent blocks operational services
                  while retaining the receiving number; termination is irreversible and revokes the
                  receiving number; residual wallet float is never moved automatically. Verify or
                  revoke active Agent sessions via Credential &amp; session security when needed.
                </p>
                <div
                  style={{
                    marginTop: 8,
                    display: 'flex',
                    gap: 8,
                    flexWrap: 'wrap',
                    alignItems: 'center',
                  }}
                >
                  {(canSuspend || canTerminate) && (
                    <input
                      aria-label="Lifecycle reason"
                      placeholder="Audit reason (for suspend / terminate)"
                      value={lifecycleReason}
                      onChange={(e) => setLifecycleReason(e.target.value)}
                      style={inlineInput}
                      disabled={lifecycleBusy}
                    />
                  )}
                  <div style={actionRow} aria-label="Granted agent lifecycle actions">
                    {canSuspend && (
                      <button
                        type="button"
                        disabled={
                          lifecycleBusy ||
                          lifecycleReviewBusy ||
                          lifecycleUnconfirmed ||
                          credentialGuard ||
                          credentialBusy ||
                          outletDraft ||
                          outletBusy ||
                          outletUnconfirmed ||
                          Boolean(newLimitProfileCode.trim()) ||
                          limitsBusy ||
                          limitUnconfirmed ||
                          !canPerformAgentLifecycle('suspend', selected.status)
                        }
                        onClick={() => void doLifecycle('suspend', selected.id)}
                        style={warnBtn}
                      >
                        Suspend
                      </button>
                    )}
                    {canTerminate && (
                      <button
                        type="button"
                        disabled={
                          lifecycleBusy ||
                          lifecycleReviewBusy ||
                          lifecycleUnconfirmed ||
                          credentialGuard ||
                          credentialBusy ||
                          outletDraft ||
                          outletBusy ||
                          outletUnconfirmed ||
                          Boolean(newLimitProfileCode.trim()) ||
                          limitsBusy ||
                          limitUnconfirmed ||
                          !canPerformAgentLifecycle('terminate', selected.status)
                        }
                        onClick={() => void doLifecycle('terminate', selected.id)}
                        style={dangerBtn}
                      >
                        Terminate
                      </button>
                    )}
                    {canReactivate && (
                      <button
                        type="button"
                        disabled={
                          lifecycleBusy ||
                          lifecycleReviewBusy ||
                          lifecycleUnconfirmed ||
                          credentialGuard ||
                          credentialBusy ||
                          outletDraft ||
                          outletBusy ||
                          outletUnconfirmed ||
                          Boolean(newLimitProfileCode.trim()) ||
                          limitsBusy ||
                          limitUnconfirmed ||
                          !canPerformAgentLifecycle('reactivate', selected.status)
                        }
                        onClick={() => void doLifecycle('reactivate', selected.id)}
                        style={successBtn}
                      >
                        Reactivate
                      </button>
                    )}
                    {canActivate && (
                      <button
                        type="button"
                        disabled={
                          lifecycleBusy ||
                          lifecycleReviewBusy ||
                          lifecycleUnconfirmed ||
                          credentialGuard ||
                          credentialBusy ||
                          outletDraft ||
                          outletBusy ||
                          outletUnconfirmed ||
                          Boolean(newLimitProfileCode.trim()) ||
                          limitsBusy ||
                          limitUnconfirmed ||
                          !canPerformAgentLifecycle('activate', selected.status)
                        }
                        onClick={() => void doLifecycle('activate', selected.id)}
                        style={successBtn}
                      >
                        Activate
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div style={denied}>
                {principal?.readOnlyPrincipal ? (
                  'Lifecycle actions are unavailable in a read-only session.'
                ) : (
                  <>
                    Lifecycle actions require{' '}
                    <code>agent.suspend / terminate / reactivate / activate</code>.
                  </>
                )}
              </div>
            )}
            {lifecycleUnconfirmed && (
              <div style={errBox} role="status">
                <strong>Agent lifecycle review required.</strong> A prior action may have occurred.
                Refresh this Agent and inspect the authoritative audit history independently; a
                fresh read cannot exclude a late commit. This local lock is lost on confirmed exit
                or session change.
                <div style={actionRow}>
                  <button
                    type="button"
                    style={smallBtn}
                    disabled={lifecycleBusy || lifecycleReviewBusy}
                    onClick={() => void reviewLifecycle()}
                  >
                    {lifecycleReviewBusy ? 'Loading Agent…' : 'Refresh Agent for review'}
                  </button>
                  {lifecycleReviewStatus && (
                    <>
                      <span>Reviewed Agent status: {lifecycleReviewStatus}</span>
                      <button
                        type="button"
                        style={smallBtn}
                        onClick={() => {
                          setLifecycleUnconfirmed(false);
                          setLifecycleReviewStatus(null);
                          setActionErr('');
                        }}
                      >
                        I reviewed the status and audit history
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            {actionMsg && (
              <div style={successBox} role="status">
                {actionMsg}
              </div>
            )}
            {actionErr && (
              <div style={errBox} role="alert">
                {actionErr}
              </div>
            )}

            </div>
            <div className={recordTab === 'access' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="access">
            {canManageCredentials &&
              !lifecycleBusy &&
              !lifecycleReviewBusy &&
              !lifecycleUnconfirmed && (
                <AgentCredentialPanel
                  agentId={selected.id}
                  agentStatus={selected.status}
                  canManage={canManageCredentials}
                  onGuardChange={reportCredentialGuard}
                />
              )}

            </div>
            <div className={recordTab === 'outlets' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="outlets">
            <section style={card} className="agent-sites" aria-label="Agent outlets and terminals">
              <div className="agent-sites__heading">
                <div>
                  <p className="agent-network-eyebrow">NETWORK INFRASTRUCTURE</p>
                  <h3>Outlets &amp; terminals</h3>
                  <p>
                    Review locations and their devices for this Agent. Changes to a parent do not
                    automatically change its existing children. Reactivation requires an active
                    Agent and, for a terminal, an active assigned outlet.
                  </p>
                </div>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={outletsLoading || outletBusy}
                  onClick={() => {
                    if (!outletUnconfirmed && (editingOutletId || editingTerminalId)) {
                      if (
                        !window.confirm(
                          'Refreshing closes the current metadata editor and discards its changes. Continue?',
                        )
                      )
                        return;
                      setEditingOutletId(null);
                      setEditingTerminalId(null);
                    }
                    void loadOutletsAndTerminals(selected.id);
                  }}
                >
                  {outletsLoading
                    ? 'Loading…'
                    : outletsLoaded
                      ? 'Refresh outlets & terminals'
                      : 'Load outlets & terminals'}
                </button>
              </div>
              {outletUnconfirmed && (
                <div style={boundaryBox} role="status">
                  <strong>Outlet and terminal review required.</strong> The previous operation may
                  have completed; there is no client idempotency guarantee. Refresh both lists and
                  independently inspect the affected record and audit history. A refresh does not
                  exclude a late commit, and an absent record is not proof of failure. The local
                  lock is lost on confirmed exit or session change.
                  {outletReviewReady && (
                    <button
                      type="button"
                      style={smallBtn}
                      onClick={() => {
                        if (
                          (editingOutletId || editingTerminalId) &&
                          !window.confirm(
                            'Acknowledge review and discard the prior metadata editor? Copy any needed changes first; start a fresh editor from the refreshed record.',
                          )
                        )
                          return;
                        setEditingOutletId(null);
                        setEditingTerminalId(null);
                        setOutletUnconfirmed(false);
                        setOutletReviewReady(false);
                        setOutletsError('');
                      }}
                    >
                      I reviewed the records and audit history
                    </button>
                  )}
                </div>
              )}
              {outletsError && (
                <div style={errBox} role="alert">
                  {outletsError}
                </div>
              )}
              {outletsMsg && (
                <div style={successBox} role="status">
                  {outletsMsg}
                </div>
              )}
              {outletBoundaryMsg && (
                <div style={boundaryBox} role="note" data-testid="outlet-edit-arena1-boundary">
                  <strong>Cross-Arena Integration Boundary:</strong> {outletBoundaryMsg}
                </div>
              )}
              {terminalBoundaryMsg && (
                <div style={boundaryBox} role="note" data-testid="terminal-edit-arena1-boundary">
                  <strong>Cross-Arena Integration Boundary:</strong> {terminalBoundaryMsg}
                </div>
              )}
              {!outletsLoaded && !outletsLoading && !outletsError && (
                <p className="agent-sites__notice">
                  Load the current records to review locations, devices and available actions.
                </p>
              )}
              {outletsLoading && (
                <p role="status" className="agent-sites__notice">
                  Loading outlet and terminal records…
                </p>
              )}
              {outletsLoaded && (
                <div className="agent-sites__content">
                  {estateInspection && (
                    <section style={card} aria-label={estateInspection.label}>
                      <div style={actionRow}>
                        <h4>{estateInspection.label}</h4>
                        <button type="button" style={smallBtn} onClick={closeEstateInspection}>
                          Close record details
                        </button>
                      </div>
                      {estateInspection.error ? (
                        <p role="alert">{estateInspection.error}</p>
                      ) : !estateInspection.data ? (
                        <p role="status">Loading record details…</p>
                      ) : estateInspection.data.kind === 'outlet' ? (
                        <>
                          <p>
                            {estateInspection.data.outlet.reference} —{' '}
                            {estateInspection.data.outlet.name} ·{' '}
                            {estateInspection.data.outlet.status}
                          </p>
                          <p>
                            Record ID: <code>{estateInspection.data.outlet.id}</code> · Version{' '}
                            {estateInspection.data.outlet.version}
                          </p>
                          <strong>Assigned terminals</strong>
                          {estateInspection.data.terminals.length === 0 ? (
                            <p>No terminals assigned to this outlet.</p>
                          ) : (
                            <ul>
                              {estateInspection.data.terminals.map((terminal) => (
                                <li key={terminal.id}>
                                  {terminal.reference} · {terminal.status}
                                </li>
                              ))}
                            </ul>
                          )}
                        </>
                      ) : (
                        <>
                          <p>
                            {estateInspection.data.terminal.reference} ·{' '}
                            {estateInspection.data.terminal.status}
                          </p>
                          <p>
                            Record ID: <code>{estateInspection.data.terminal.id}</code> · Version{' '}
                            {estateInspection.data.terminal.version}
                          </p>
                          <p>
                            Assigned outlet ID:{' '}
                            <code>{estateInspection.data.terminal.outletId}</code>
                          </p>
                        </>
                      )}
                      <p style={smallMuted}>
                        Status is administrative; it does not indicate device connectivity or
                        payment readiness.
                      </p>
                    </section>
                  )}
                  <section className="agent-sites__group" aria-label="Outlet records">
                    <div className="agent-sites__group-heading">
                      <div>
                        <p className="agent-network-eyebrow">LOCATIONS</p>
                        <h4>Outlets</h4>
                      </div>
                      <span>
                        {outlets.length} {outlets.length === 1 ? 'record' : 'records'}
                      </span>
                    </div>
                    {outlets.length === 0 ? (
                      <div style={smallMuted}>No outlets registered for this Agent.</div>
                    ) : (
                      <ul style={compactList}>
                        {outlets.map((outlet) => (
                          <li
                            key={outlet.id}
                            style={{
                              ...compactListItem,
                              flexDirection: 'column',
                              alignItems: 'stretch',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span>
                                <strong>{outlet.reference}</strong>
                                {outlet.code ? (
                                  <>
                                    {' '}
                                    (<code>{outlet.code}</code>)
                                  </>
                                ) : null}{' '}
                                — {outlet.name}
                                {outlet.displayName ? ` · "${outlet.displayName}"` : ''}
                                {outlet.addressLine ? ` · ${outlet.addressLine}` : ''}
                                {outlet.city || outlet.state || outlet.country
                                  ? ` (${[outlet.city, outlet.state, outlet.country].filter(Boolean).join(', ')})`
                                  : ''}{' '}
                                <span style={badge(outlet.status)}>{outlet.status}</span>
                              </span>
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={outletBusy || outletsLoading}
                                onClick={() => void inspectEstateRecord('outlet', outlet)}
                                aria-label={`Inspect outlet ${outlet.reference}`}
                              >
                                Inspect record
                              </button>
                              {canManageOutletsTerminals && (
                                <span style={actionRow}>
                                  {outlet.status !== 'TERMINATED' && (
                                    <button
                                      type="button"
                                      style={smallBtn}
                                      disabled={
                                        outletBusy ||
                                        outletsLoading ||
                                        outletUnconfirmed ||
                                        lifecycleBusy ||
                                        lifecycleReviewBusy ||
                                        lifecycleUnconfirmed
                                      }
                                      onClick={() => startEditOutlet(outlet)}
                                    >
                                      Edit outlet
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    style={warnBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      outlet.status !== 'ACTIVE'
                                    }
                                    onClick={() => void doOutletLifecycle(outlet.id, 'suspend')}
                                  >
                                    Suspend outlet
                                  </button>
                                  <button
                                    type="button"
                                    style={successBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      outlet.status !== 'SUSPENDED' ||
                                      selected.status !== 'ACTIVE'
                                    }
                                    onClick={() => void doOutletLifecycle(outlet.id, 'reactivate')}
                                  >
                                    Reactivate outlet
                                  </button>
                                  <button
                                    type="button"
                                    style={dangerBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      outlet.status === 'TERMINATED'
                                    }
                                    onClick={() => void doOutletLifecycle(outlet.id, 'terminate')}
                                  >
                                    Terminate outlet
                                  </button>
                                </span>
                              )}
                            </div>

                            {editingOutletId === outlet.id && canManageOutletsTerminals && (
                              <form
                                onSubmit={(e) => void saveOutletMetadata(e, outlet)}
                                className="agent-sites__editor"
                                aria-label={`Edit outlet ${outlet.reference}`}
                              >
                                <label className="agent-sites__field">
                                  <span>Name</span>
                                  <input
                                    aria-label={`Edit outlet name for ${outlet.reference}`}
                                    placeholder="Outlet name"
                                    value={editingOutletForm.name}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({ ...c, name: e.target.value }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>Display name</span>
                                  <input
                                    aria-label={`Edit outlet display name for ${outlet.reference}`}
                                    placeholder="Display name"
                                    value={editingOutletForm.displayName}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({
                                        ...c,
                                        displayName: e.target.value,
                                      }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>Address</span>
                                  <input
                                    aria-label={`Edit outlet address for ${outlet.reference}`}
                                    placeholder="Street address"
                                    value={editingOutletForm.addressLine}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({
                                        ...c,
                                        addressLine: e.target.value,
                                      }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>City</span>
                                  <input
                                    aria-label={`Edit outlet city for ${outlet.reference}`}
                                    placeholder="City"
                                    value={editingOutletForm.city}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({ ...c, city: e.target.value }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>State</span>
                                  <input
                                    aria-label={`Edit outlet state for ${outlet.reference}`}
                                    placeholder="State"
                                    value={editingOutletForm.state}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({ ...c, state: e.target.value }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>Country</span>
                                  <input
                                    aria-label={`Edit outlet country for ${outlet.reference}`}
                                    placeholder="Country"
                                    value={editingOutletForm.country}
                                    onChange={(e) =>
                                      setEditingOutletForm((c) => ({
                                        ...c,
                                        country: e.target.value,
                                      }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <button
                                  type="submit"
                                  style={successBtn}
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                >
                                  Save outlet changes
                                </button>
                                <button
                                  type="button"
                                  style={smallBtn}
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                  onClick={() => {
                                    if (window.confirm('Discard outlet metadata changes?'))
                                      setEditingOutletId(null);
                                  }}
                                >
                                  Cancel
                                </button>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="agent-sites__group" aria-label="Terminal records">
                    <div className="agent-sites__group-heading">
                      <div>
                        <p className="agent-network-eyebrow">DEVICES</p>
                        <h4>Terminals</h4>
                      </div>
                      <span>
                        {terminals.length} {terminals.length === 1 ? 'record' : 'records'}
                      </span>
                    </div>
                    {terminals.length === 0 ? (
                      <div style={smallMuted}>No terminals registered for this Agent.</div>
                    ) : (
                      <ul style={compactList}>
                        {terminals.map((terminal) => (
                          <li
                            key={terminal.id}
                            style={{
                              ...compactListItem,
                              flexDirection: 'column',
                              alignItems: 'stretch',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span>
                                <strong>{terminal.reference}</strong>
                                {terminal.code ? (
                                  <>
                                    {' '}
                                    (<code>{terminal.code}</code>)
                                  </>
                                ) : null}
                                {terminal.label ? ` — ${terminal.label}` : ''}
                                {terminal.serialNumber ? ` · SN ${terminal.serialNumber}` : ''} ·
                                Outlet{' '}
                                {outlets.find((outlet) => outlet.id === terminal.outletId)
                                  ?.reference ?? terminal.outletId}{' '}
                                <span style={badge(terminal.status)}>{terminal.status}</span>
                              </span>
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={outletBusy || outletsLoading}
                                onClick={() => void inspectEstateRecord('terminal', terminal)}
                                aria-label={`Inspect terminal ${terminal.reference}`}
                              >
                                Inspect record
                              </button>
                              {canManageOutletsTerminals && (
                                <span style={actionRow}>
                                  {terminal.status !== 'TERMINATED' && (
                                    <button
                                      type="button"
                                      style={smallBtn}
                                      disabled={
                                        outletBusy ||
                                        outletsLoading ||
                                        outletUnconfirmed ||
                                        lifecycleBusy ||
                                        lifecycleReviewBusy ||
                                        lifecycleUnconfirmed
                                      }
                                      onClick={() => startEditTerminal(terminal)}
                                    >
                                      Edit terminal
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    style={warnBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      terminal.status !== 'ACTIVE'
                                    }
                                    onClick={() => void doTerminalLifecycle(terminal.id, 'suspend')}
                                  >
                                    Suspend terminal
                                  </button>
                                  <button
                                    type="button"
                                    style={successBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      terminal.status !== 'SUSPENDED' ||
                                      selected.status !== 'ACTIVE' ||
                                      !activeOutlets.some(
                                        (outlet) => outlet.id === terminal.outletId,
                                      )
                                    }
                                    onClick={() =>
                                      void doTerminalLifecycle(terminal.id, 'reactivate')
                                    }
                                  >
                                    Reactivate terminal
                                  </button>
                                  <button
                                    type="button"
                                    style={dangerBtn}
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed ||
                                      Boolean(editingOutletId || editingTerminalId) ||
                                      terminal.status === 'TERMINATED'
                                    }
                                    onClick={() =>
                                      void doTerminalLifecycle(terminal.id, 'terminate')
                                    }
                                  >
                                    Terminate terminal
                                  </button>
                                </span>
                              )}
                            </div>

                            {editingTerminalId === terminal.id && canManageOutletsTerminals && (
                              <form
                                onSubmit={(e) => void saveTerminalMetadata(e, terminal)}
                                className="agent-sites__editor"
                                aria-label={`Edit terminal ${terminal.reference}`}
                              >
                                <label className="agent-sites__field">
                                  <span>Label</span>
                                  <input
                                    aria-label={`Edit terminal label for ${terminal.reference}`}
                                    placeholder="Label"
                                    value={editingTerminalForm.label}
                                    onChange={(e) =>
                                      setEditingTerminalForm((c) => ({
                                        ...c,
                                        label: e.target.value,
                                      }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <label className="agent-sites__field">
                                  <span>Serial number</span>
                                  <input
                                    aria-label={`Edit terminal serial number for ${terminal.reference}`}
                                    placeholder="Serial number"
                                    value={editingTerminalForm.serialNumber}
                                    onChange={(e) =>
                                      setEditingTerminalForm((c) => ({
                                        ...c,
                                        serialNumber: e.target.value,
                                      }))
                                    }
                                    disabled={
                                      outletBusy ||
                                      outletsLoading ||
                                      outletUnconfirmed ||
                                      lifecycleBusy ||
                                      lifecycleReviewBusy ||
                                      lifecycleUnconfirmed
                                    }
                                  />
                                </label>
                                <button
                                  type="submit"
                                  style={successBtn}
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                >
                                  Save terminal changes
                                </button>
                                <button
                                  type="button"
                                  style={smallBtn}
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                  onClick={() => {
                                    if (window.confirm('Discard terminal metadata changes?'))
                                      setEditingTerminalId(null);
                                  }}
                                >
                                  Cancel
                                </button>
                              </form>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {!canManageOutletsTerminals && (
                    <p className="agent-sites__notice">
                      Records are read-only in this session. Outlet and terminal changes require the
                      appropriate management access.
                    </p>
                  )}
                  {canManageOutletsTerminals &&
                    (selected.status !== 'ACTIVE' ? (
                      <div style={smallMuted}>
                        Outlet and terminal creation requires an ACTIVE Agent.
                      </div>
                    ) : (
                      <div className="agent-sites__creation">
                        <form
                          onSubmit={createOutlet}
                          className="agent-sites__form"
                          aria-label="Create outlet form"
                        >
                          <div className="agent-sites__form-heading">
                            <p className="agent-network-eyebrow">NEW LOCATION</p>
                            <h4>Create an outlet</h4>
                            <p>
                              Reference and name are required. Country defaults to NG when left
                              blank.
                            </p>
                          </div>
                          <div className="agent-sites__fields">
                            <EstateAggregatorField
                              kind="Outlet"
                              value={outletForm.aggregatorId}
                              disabled={
                                outletBusy ||
                                outletsLoading ||
                                outletUnconfirmed ||
                                lifecycleBusy ||
                                lifecycleReviewBusy ||
                                lifecycleUnconfirmed
                              }
                              onChange={(aggregatorId) =>
                                setOutletForm((current) => ({ ...current, aggregatorId }))
                              }
                            />
                            <label className="agent-sites__field">
                              <span>Reference (required)</span>
                              <input
                                aria-label="Outlet reference"
                                placeholder="Outlet ref (e.g. OUT-ABJ-01)"
                                value={outletForm.reference}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, reference: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>Name (required)</span>
                              <input
                                aria-label="Outlet name"
                                placeholder="Outlet name"
                                value={outletForm.name}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, name: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>Display name (optional)</span>
                              <input
                                aria-label="Outlet display name"
                                placeholder="Display name (optional)"
                                value={outletForm.displayName}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, displayName: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={160}
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>Code (optional)</span>
                              <input
                                aria-label="Outlet code"
                                placeholder="Outlet code (optional)"
                                value={outletForm.code}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, code: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={80}
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>Address line (optional)</span>
                              <input
                                aria-label="Outlet address line"
                                placeholder="Address line (optional)"
                                value={outletForm.addressLine}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, addressLine: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={500}
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>City (optional)</span>
                              <input
                                aria-label="Outlet city"
                                placeholder="City (optional)"
                                value={outletForm.city}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, city: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={100}
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>State (optional)</span>
                              <input
                                aria-label="Outlet state"
                                placeholder="State (optional)"
                                value={outletForm.state}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, state: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={100}
                              />
                            </label>
                            <label className="agent-sites__field">
                              <span>Country (optional)</span>
                              <input
                                aria-label="Outlet country"
                                placeholder="Country (optional, e.g. NG)"
                                value={outletForm.country}
                                onChange={(e) =>
                                  setOutletForm((c) => ({ ...c, country: e.target.value }))
                                }
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                maxLength={100}
                              />
                            </label>
                          </div>
                          <div className="agent-sites__actions">
                            <button
                              type="submit"
                              style={smallBtn}
                              disabled={
                                outletBusy ||
                                outletsLoading ||
                                outletUnconfirmed ||
                                lifecycleBusy ||
                                lifecycleReviewBusy ||
                                lifecycleUnconfirmed ||
                                Boolean(editingOutletId || editingTerminalId)
                              }
                            >
                              Create outlet
                            </button>
                            <button
                              type="button"
                              style={smallBtn}
                              disabled={
                                outletBusy ||
                                outletsLoading ||
                                outletUnconfirmed ||
                                lifecycleBusy ||
                                lifecycleReviewBusy ||
                                lifecycleUnconfirmed ||
                                !Object.values(outletForm).some((value) => value.trim())
                              }
                              onClick={() => {
                                if (window.confirm('Discard the unsaved outlet entry?'))
                                  setOutletForm(EMPTY_OUTLET_FORM);
                              }}
                            >
                              Clear outlet entry
                            </button>
                          </div>
                        </form>

                        {activeOutlets.length === 0 && (
                          <p className="agent-sites__notice">
                            Create an active outlet before adding a terminal.
                          </p>
                        )}
                        {activeOutlets.length > 0 && (
                          <form
                            onSubmit={createTerminal}
                            className="agent-sites__form"
                            aria-label="Create terminal form"
                          >
                            <div className="agent-sites__form-heading">
                              <p className="agent-network-eyebrow">NEW DEVICE</p>
                              <h4>Create a terminal</h4>
                              <p>
                                Reference and an active parent outlet are required. A later outlet
                                status change does not cascade.
                              </p>
                            </div>
                            <div className="agent-sites__fields">
                              <EstateAggregatorField
                                kind="Terminal"
                                value={terminalForm.aggregatorId}
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed
                                }
                                onChange={(aggregatorId) =>
                                  setTerminalForm((current) => ({ ...current, aggregatorId }))
                                }
                              />
                              <label className="agent-sites__field">
                                <span>Reference (required)</span>
                                <input
                                  aria-label="Terminal reference"
                                  placeholder="Terminal ref (e.g. TRM-001)"
                                  value={terminalForm.reference}
                                  onChange={(e) =>
                                    setTerminalForm((c) => ({ ...c, reference: e.target.value }))
                                  }
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                />
                              </label>
                              <label className="agent-sites__field">
                                <span>Code (optional)</span>
                                <input
                                  aria-label="Terminal code"
                                  placeholder="Terminal code (optional)"
                                  value={terminalForm.code}
                                  onChange={(e) =>
                                    setTerminalForm((c) => ({ ...c, code: e.target.value }))
                                  }
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                  maxLength={80}
                                />
                              </label>
                              <label className="agent-sites__field">
                                <span>Parent outlet (required)</span>
                                <select
                                  aria-label="Terminal outlet"
                                  value={terminalForm.outletId}
                                  onChange={(e) =>
                                    setTerminalForm((c) => ({ ...c, outletId: e.target.value }))
                                  }
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                >
                                  <option value="">Select an active outlet</option>
                                  {activeOutlets.map((o) => (
                                    <option key={o.id} value={o.id}>
                                      {o.reference} ({o.status})
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="agent-sites__field">
                                <span>Label (optional)</span>
                                <input
                                  aria-label="Terminal label"
                                  placeholder="Label (optional)"
                                  value={terminalForm.label}
                                  onChange={(e) =>
                                    setTerminalForm((c) => ({ ...c, label: e.target.value }))
                                  }
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                  maxLength={160}
                                />
                              </label>
                              <label className="agent-sites__field">
                                <span>Serial number (optional)</span>
                                <input
                                  aria-label="Terminal serial number"
                                  placeholder="Serial number (optional)"
                                  value={terminalForm.serialNumber}
                                  onChange={(e) =>
                                    setTerminalForm((c) => ({ ...c, serialNumber: e.target.value }))
                                  }
                                  disabled={
                                    outletBusy ||
                                    outletsLoading ||
                                    outletUnconfirmed ||
                                    lifecycleBusy ||
                                    lifecycleReviewBusy ||
                                    lifecycleUnconfirmed
                                  }
                                  maxLength={100}
                                />
                              </label>
                            </div>
                            <div className="agent-sites__actions">
                              <button
                                type="submit"
                                style={smallBtn}
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed ||
                                  Boolean(editingOutletId || editingTerminalId)
                                }
                              >
                                Create terminal
                              </button>
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={
                                  outletBusy ||
                                  outletsLoading ||
                                  outletUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed ||
                                  !Object.entries(terminalForm).some(
                                    ([key, value]) => key !== 'outletId' && value.trim(),
                                  )
                                }
                                onClick={() => {
                                  if (window.confirm('Discard the unsaved terminal entry?'))
                                    setTerminalForm((cur) => ({
                                      ...EMPTY_TERMINAL_FORM,
                                      outletId: cur.outletId,
                                    }));
                                }}
                              >
                                Clear terminal entry
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </section>

            </div>
            <div className={recordTab === 'services' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="services">
            <section style={card} className="agent-services" aria-label="Agent configured services">
              <div className="agent-services__grid">
                <div>
                  <p className="agent-network-eyebrow">SERVICES</p>
                  <h3>Configured services</h3>
                  <p className="agent-services__note">
                    Services come from the class in force for this Agent. Class capability is
                    configuration, not current usage.
                  </p>
                  {(() => {
                    const matched = classCatalog.find((c) => c.id === selected.agentClassId);
                    if (!selected.agentClassId) {
                      return (
                        <p className="agent-services__state" data-testid="agent-services-none">
                          No class is in force, so no services are configured. Services fail closed.
                        </p>
                      );
                    }
                    if (!matched) {
                      return (
                        <p className="agent-services__state" data-testid="agent-services-unavailable">
                          Configured services are unavailable: the assigned class could not be read.
                        </p>
                      );
                    }
                    const enabled = new Set(
                      Array.isArray(matched.applicableServices)
                        ? (matched.applicableServices as unknown[]).map((v) => String(v))
                        : [],
                    );
                    return (
                      <table className="agent-services__table" data-testid="agent-services-table">
                        <thead>
                          <tr>
                            <th scope="col">Service</th>
                            <th scope="col">Class capability</th>
                          </tr>
                        </thead>
                        <tbody>
                          {CANONICAL_AGENT_SERVICES.map((service) => (
                            <tr key={service.code}>
                              <td>{service.label}</td>
                              <td>
                                <span
                                  className={
                                    enabled.has(service.code)
                                      ? 'agent-services__pill agent-services__pill--on'
                                      : 'agent-services__pill'
                                  }
                                >
                                  {enabled.has(service.code) ? 'Enabled' : 'Not configured'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>
                <aside className="agent-services__aside">
                  <h4>Class assignment is separate</h4>
                  <p>
                    Post-activation reclassification remains unavailable where V1 policy blocks it.
                    Limit usage and reservations are read in the limit assignments section, not here.
                  </p>
                </aside>
              </div>
            </section>

            {(canViewLimitCatalog || canAssignLimit) && (
              <section
                style={card}
                className="agent-sites agent-limits"
                aria-label="Agent limit assignments"
              >
                <div className="agent-sites__heading">
                  <div>
                    <p className="agent-network-eyebrow">RISK CONTROLS</p>
                    <h3>Agent limit assignments</h3>
                    <p>
                      Review profile assignments for this Agent or submit a new profile code.
                      Assignment status is not a usage or reservation balance.
                    </p>
                  </div>
                  {canViewLimitCatalog && (
                    <button
                      type="button"
                      style={smallBtn}
                      disabled={limitsLoading || limitsBusy}
                      onClick={() =>
                        void loadAgentLimits(selected.id, limitUnconfirmed ? 1 : limitPage)
                      }
                    >
                      {limitsLoading
                        ? 'Loading…'
                        : limitsLoaded
                          ? 'Refresh agent limits'
                          : 'Load agent limits'}
                    </button>
                  )}
                </div>
                {!canViewLimitCatalog && canAssignLimit && (
                  <div style={boundaryBox} role="note" data-testid="agent-limits-view-required">
                    Your principal holds <code>agent.assign_limit</code> without{' '}
                    <code>limit.view</code>. Reading existing per-Agent limit assignments requires{' '}
                    <code>limit.view</code>; you can still assign a limit profile below.
                  </div>
                )}
                {limitUnconfirmed && (
                  <div style={boundaryBox} role="status">
                    <strong>Limit assignment review required.</strong> The action may have
                    completed; no idempotency guarantee is available. Independently inspect
                    assignments and available audit records before another action.{' '}
                    {canViewLimitCatalog
                      ? 'Refresh the list; pages not displayed may contain other assignments.'
                      : 'This session cannot load assignments; use an independently authorized source.'}{' '}
                    A read cannot exclude a late commit or prove absence. This local lock is lost on
                    confirmed exit or session change.
                    {(!canViewLimitCatalog || limitReviewReady) && (
                      <button
                        type="button"
                        style={smallBtn}
                        onClick={() => {
                          setLimitUnconfirmed(false);
                          setLimitReviewReady(false);
                          setLimitsError('');
                        }}
                      >
                        I reviewed assignments and audit history
                      </button>
                    )}
                  </div>
                )}
                {limitsError && (
                  <div style={errBox} role="alert">
                    {limitsError}
                  </div>
                )}
                {limitsMsg && (
                  <div style={successBox} role="status">
                    {limitsMsg}
                  </div>
                )}
                {canViewLimitCatalog && !limitsLoaded && !limitsLoading && !limitsError && (
                  <p className="agent-sites__notice">Load assignments to review current records.</p>
                )}
                {limitsLoading && (
                  <p className="agent-sites__notice" role="status">
                    Loading assignments…
                  </p>
                )}
                {canViewLimitCatalog && limitsLoaded && (
                  <section
                    className="agent-sites__group agent-limits__records"
                    aria-label="Agent assignment records"
                  >
                    <div className="agent-sites__group-heading">
                      <div>
                        <p className="agent-network-eyebrow">ASSIGNMENTS</p>
                        <h4>Current page</h4>
                      </div>
                    </div>
                    <p style={smallMuted}>
                      Page {limitPage} · {limitTotal} total assignments. A page alone does not
                      establish that an assignment is absent.
                    </p>
                    {agentLimits.length === 0 ? (
                      <div style={smallMuted}>No limit assignments on this page.</div>
                    ) : (
                      <ul style={compactList}>
                        {agentLimits.map((item) => (
                          <li key={item.id} style={compactListItem}>
                            <span>
                              <code>{item.limitProfileCode}</code> ·{' '}
                              <span style={badge(item.isActive ? 'ACTIVE' : 'INACTIVE')}>
                                {item.isActive ? 'ACTIVE' : 'INACTIVE'}
                              </span>{' '}
                              · v{item.version}
                            </span>
                            {canAssignLimit && (
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={
                                  limitsBusy ||
                                  limitsLoading ||
                                  limitUnconfirmed ||
                                  lifecycleBusy ||
                                  lifecycleReviewBusy ||
                                  lifecycleUnconfirmed ||
                                  Boolean(newLimitProfileCode.trim())
                                }
                                onClick={() => void toggleAgentLimit(item)}
                              >
                                {item.isActive ? 'Deactivate limit' : 'Activate limit'}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div style={actionRow}>
                      <button
                        type="button"
                        style={smallBtn}
                        disabled={limitsBusy || limitsLoading || limitPage <= 1}
                        onClick={() => void loadAgentLimits(selected.id, limitPage - 1)}
                      >
                        Previous limit page
                      </button>
                      <button
                        type="button"
                        style={smallBtn}
                        disabled={limitsBusy || limitsLoading || !limitHasNext}
                        onClick={() => void loadAgentLimits(selected.id, limitPage + 1)}
                      >
                        Next limit page
                      </button>
                    </div>
                  </section>
                )}

                {canAssignLimit && (canViewLimitCatalog ? limitsLoaded : true) && (
                  <form
                    onSubmit={assignAgentLimit}
                    className="agent-sites__form agent-limits__form"
                    aria-label="Assign agent limit form"
                  >
                    <div className="agent-sites__form-heading">
                      <p className="agent-network-eyebrow">NEW ASSIGNMENT</p>
                      <h4>Assign a profile</h4>
                      <p>
                        Enter a profile code or choose one from the loaded catalogue. A submission
                        creates an assignment for the selected Agent.
                      </p>
                    </div>
                    <div className="agent-sites__fields">
                      {canViewLimitCatalog && limitCatalogLoaded && limitCatalog.length > 0 && (
                        <label className="agent-sites__field">
                          <span>Choose a loaded profile (optional)</span>
                          <select
                            aria-label="Select catalog limit profile"
                            value={
                              limitCatalog.some((profile) => profile.code === newLimitProfileCode)
                                ? newLimitProfileCode
                                : ''
                            }
                            onChange={(e) => setNewLimitProfileCode(e.target.value)}
                            disabled={
                              limitsBusy ||
                              limitsLoading ||
                              limitUnconfirmed ||
                              lifecycleBusy ||
                              lifecycleReviewBusy ||
                              lifecycleUnconfirmed
                            }
                          >
                            <option value="">Choose catalog profile…</option>
                            {limitCatalog.map((profile) => (
                              <option key={profile.code} value={profile.code}>
                                {profile.code}
                                {profile.name ? ` — ${profile.name}` : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label className="agent-sites__field">
                        <span>Profile code (required)</span>
                        <input
                          aria-label="Agent limit profile code"
                          placeholder="Profile code (e.g. AGENT_STANDARD)"
                          value={newLimitProfileCode}
                          onChange={(e) => setNewLimitProfileCode(e.target.value)}
                          disabled={
                            limitsBusy ||
                            limitsLoading ||
                            limitUnconfirmed ||
                            lifecycleBusy ||
                            lifecycleReviewBusy ||
                            lifecycleUnconfirmed
                          }
                        />
                      </label>
                    </div>
                    <div className="agent-sites__actions">
                      {canViewLimitCatalog && (
                        <button
                          type="button"
                          style={smallBtn}
                          disabled={limitCatalogLoading}
                          onClick={() =>
                            void loadLimitCatalog(limitCatalogLoaded ? limitCatalogPage : 1)
                          }
                        >
                          {limitCatalogLoading
                            ? 'Loading catalog…'
                            : limitCatalogLoaded
                              ? 'Refresh limit catalog'
                              : 'Load limit catalog'}
                        </button>
                      )}
                      <button
                        type="submit"
                        style={smallBtn}
                        disabled={
                          limitsBusy ||
                          limitsLoading ||
                          limitUnconfirmed ||
                          lifecycleBusy ||
                          lifecycleReviewBusy ||
                          lifecycleUnconfirmed
                        }
                      >
                        Assign limit profile
                      </button>
                      <button
                        type="button"
                        style={smallBtn}
                        disabled={
                          limitsBusy ||
                          limitsLoading ||
                          limitUnconfirmed ||
                          !newLimitProfileCode.trim()
                        }
                        onClick={() => {
                          if (window.confirm('Discard the unsaved limit profile entry?'))
                            setNewLimitProfileCode('');
                        }}
                      >
                        Clear limit entry
                      </button>
                    </div>
                    {limitCatalogError && (
                      <p role="alert" className="agent-limits__catalog-error">
                        {limitCatalogError}
                      </p>
                    )}
                    {limitCatalogLoaded && (
                      <div
                        className="agent-limits__catalog-page"
                        aria-label="Limit catalogue pagination"
                      >
                        <p>
                          Catalogue page {limitCatalogPage} · {limitCatalogTotal} total profiles.
                          Selection is limited to this page; entered codes remain in the field.
                        </p>
                        <div className="agent-sites__actions">
                          <button
                            type="button"
                            style={smallBtn}
                            disabled={limitCatalogLoading || limitCatalogPage <= 1}
                            onClick={() => void loadLimitCatalog(limitCatalogPage - 1)}
                          >
                            Previous catalogue page
                          </button>
                          <button
                            type="button"
                            style={smallBtn}
                            disabled={limitCatalogLoading || !limitCatalogHasNext}
                            onClick={() => void loadLimitCatalog(limitCatalogPage + 1)}
                          >
                            Next catalogue page
                          </button>
                        </div>
                      </div>
                    )}
                  </form>
                )}
              </section>
            )}

            </div>
            <div className={recordTab === 'activity' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="activity">
            {canViewTransactions && (
              <section style={card} aria-label="Agent transaction and Cash-to-Cash visibility">
                <div style={sectionHead}>
                  <strong>Agent Transaction &amp; Cash-to-Cash Visibility</strong>
                  <button
                    type="button"
                    style={smallBtn}
                    disabled={agentHistoryLoading}
                    onClick={() => void loadAgentTransactions(selected.id, position)}
                  >
                    {agentHistoryLoading
                      ? 'Loading…'
                      : agentHistoryLoaded
                        ? 'Refresh Agent transactions'
                        : 'Load Agent transactions'}
                  </button>
                </div>
                {agentHistoryError && (
                  <div style={errBox} role="alert">
                    {agentHistoryError}
                  </div>
                )}
                {agentHistoryLoaded && (
                  <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div>
                      <strong>Wallet transfers · first page (up to 10)</strong>
                      {walletHistoryState === 'unavailable' ? (
                        <div style={smallMuted}>
                          Wallet position is unavailable; wallet transfers could not be queried.
                        </div>
                      ) : walletHistoryState === 'no-wallet' ? (
                        <div style={smallMuted}>
                          No NGN wallet was returned by the financial position read.
                        </div>
                      ) : walletHistoryState === 'failed' ? (
                        <div style={smallMuted}>Wallet transfers are unavailable.</div>
                      ) : walletTransfers.length === 0 ? (
                        <div style={smallMuted}>
                          No wallet transfers were returned on this page.
                        </div>
                      ) : (
                        <ul style={compactList}>
                          {walletTransfers.map((tx) => (
                            <li key={tx.id} style={compactListItem}>
                              <span>
                                <code>{tx.reference || tx.id.slice(0, 8)}</code> ·{' '}
                                {tx.direction || 'TRANSFER'} ·{' '}
                                <strong>{formatMinor(tx.amountMinor, tx.currency)}</strong>
                              </span>
                              <span style={badge(tx.status)}>{tx.status}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <strong>Cash-to-Cash transfers · first page (up to 10)</strong>
                      {c2cHistoryState === 'failed' ? (
                        <div style={smallMuted}>Cash-to-Cash transfers are unavailable.</div>
                      ) : agentC2CRows.length === 0 ? (
                        <div style={smallMuted}>
                          No Cash-to-Cash transfers were returned on this page.
                        </div>
                      ) : (
                        <ul style={compactList}>
                          {agentC2CRows.map((row) => (
                            <li key={row.id} style={compactListItem}>
                              <span>
                                <code>{row.reference || row.id.slice(0, 8)}</code> ·{' '}
                                {row.beneficiaryPhoneMasked} ·{' '}
                                <strong>{formatMinor(row.principalMinor, row.currency)}</strong>
                                {row.redemptionMethod ? ` (${row.redemptionMethod})` : ''}
                              </span>
                              <span style={badge(row.status)}>{row.status}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {(canViewUnifiedHistory || unifiedHistoryRestricted) && (
              <section style={card} aria-label="Unified Agent history section">
                <AgentUnifiedHistoryPanel
                  agentId={selected.id}
                  canViewAgent={canView && isOperatorOrPrivilegedWorkforce}
                  canViewTransactions={hasFn('transaction.view')}
                />
              </section>
            )}

            </div>
            <div className={recordTab === 'access' ? 'agent-record-tab-panel' : 'agent-record-tab-panel agent-record-tab-panel--inactive'} data-record-tab-panel="access">
            {canManageSupport && (
              <AgentTransactionPinSupportPanel
                agentId={selected.id}
                canManageSupport={canManageSupport}
              />
            )}
            </div>
            </div>
          </div>
        </section>
      )}
      {/* While a record is open the record is a full-page workspace; the directory is not rendered
          but its filter, sort and page state stay in this component, so returning keeps them. */}
      {!selected && (
      <>
      <div id="agent-directory" tabIndex={-1} className="agent-network-directory-heading">
        <h2 className="agent-directory-card-title">Agents</h2>
      </div>
      <form
        aria-label="Search agent directory"
        className="agent-network-filters agent-directory-search"
        style={filters}
        onSubmit={(event) => {
          event.preventDefault();
          setDirectoryFilters({
            search: directoryDraft.search.trim(),
            agentClassId: directoryDraft.agentClassId.trim(),
            aggregatorId: directoryDraft.aggregatorId.trim(),
            sort: directoryDraft.sort,
          });
          setPage(1);
        }}
      >
        <label>
          Search Agents{' '}
          <input
            maxLength={160}
            placeholder="Business name, reference or exact Agent ID"
            value={directoryDraft.search}
            onChange={(event) =>
              setDirectoryDraft({ ...directoryDraft, search: event.target.value })
            }
          />
        </label>
        <div className="agent-directory-field">
          <label htmlFor="agent-directory-status">Status</label>
          <select
            id="agent-directory-status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All Agent statuses</option>
            <option value="PENDING">Pending</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="TERMINATED">Terminated</option>
          </select>
        </div>
        <div className="agent-directory-field">
          <label htmlFor="agent-directory-scope">Current scope</label>
          <select
            id="agent-directory-scope"
            data-testid="agent-current-scope"
            value="current"
            disabled
            aria-describedby="agent-current-scope-note"
          >
            <option value="current">Current scope</option>
          </select>
          <span id="agent-current-scope-note" className="agent-directory-scope-note">
            Showing Agents in your authorised scope. Scope cannot be changed here; the server
            applies your institution scope to this list.
          </span>
        </div>
        <div className="agent-directory-search__actions">
          <button type="submit" style={btn}>
            Search agents
          </button>
          <button
            type="button"
            style={smallBtn}
            onClick={() => {
              setDirectoryDraft(EMPTY_DIRECTORY_FILTERS);
              setDirectoryFilters(EMPTY_DIRECTORY_FILTERS);
              setStatusFilter('');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        </div>
        {/* Advanced lookups stay available but do not compete with the primary row. */}
        <details className="agent-directory-more">
          <summary>More filters</summary>
          <div className="agent-directory-more__fields">
            <label>
              Sort agents{' '}
              <select
                value={directoryDraft.sort}
                onChange={(event) =>
                  setDirectoryDraft({ ...directoryDraft, sort: event.target.value })
                }
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
            <label>
              Agent class ID{' '}
              <input
                maxLength={36}
                value={directoryDraft.agentClassId}
                onChange={(event) =>
                  setDirectoryDraft({ ...directoryDraft, agentClassId: event.target.value })
                }
              />
            </label>
            <label>
              Aggregator ID (active assignments){' '}
              <input
                maxLength={36}
                value={directoryDraft.aggregatorId}
                placeholder="Aggregator UUID"
                onChange={(event) =>
                  setDirectoryDraft({ ...directoryDraft, aggregatorId: event.target.value })
                }
              />
            </label>
          </div>
        </details>
      </form>

      {/*
        Three outcomes that must not be mistakable for one another: a failed read, a read that
        succeeded and returned nothing, and a read still in flight. The directory previously drew
        an empty table for a failure and said only "Loading agents…" while a page of rows stayed
        on screen.
      */}
      {error && agents.length === 0 ? (
        <ErrorState
          title="Agent records could not be loaded"
          description={error}
          onRetry={() => void fetchAgents()}
        />
      ) : error ? (
        <div style={errBox} role="alert" data-testid="agent-directory-stale">
          {error} The agent rows below are the last confirmed read and may be out of date.
        </div>
      ) : null}
      {loading && agents.length === 0 ? (
        <LoadingState label="Loading agents…" rows={6} />
      ) : loading ? (
        <div style={loadingBox} role="status" aria-live="polite">
          Refreshing agent records — the rows below are the last confirmed read.
        </div>
      ) : null}
      {!loading && !error && agents.length === 0 ? (
        <EmptyState
          title="No agents match the current filters"
          description="The agent read completed successfully and returned no records for this scope."
          appliedFilters={[
            statusFilter ? `Status: ${statusFilter}` : null,
            directoryFilters.search ? `Search: “${directoryFilters.search}”` : null,
            directoryFilters.agentClassId ? 'Agent class filter applied' : null,
            directoryFilters.aggregatorId ? 'Aggregator filter applied' : null,
          ].filter((label): label is string => Boolean(label))}
        />
      ) : null}
      {error && agents.length === 0 ? null : agents.length === 0 ? null : (
        <ScrollRegion label="Agent records" hint="Scroll horizontally to see all columns.">
          <table className="mn-data-table agent-network-directory-table" style={table}>
            <thead>
              <tr>
                <th>Agent / business</th>
                <th>Class</th>
                <th>Status</th>
                <th>
                  <span className="mn-visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.id}>
                  <td style={cell}>
                    <div data-testid={`agent-business-name-${a.id}`}>
                      {a.businessName?.trim() ? (
                        a.businessName
                      ) : (
                        /* Not recorded is stated, never guessed or borrowed from a similar row. */
                        <span style={muted}>Not recorded</span>
                      )}
                    </div>
                    <div style={muted}>
                      <code>{a.reference}</code>
                    </div>
                  </td>
                  <td style={cell}>
                    {(() => {
                      if (!a.agentClassId) return '—';
                      const matched = classCatalog.find((c) => c.id === a.agentClassId);
                      if (matched)
                        return (
                          <span>
                            <span data-testid={`agent-class-name-${a.id}`}>{matched.name}</span>
                            {/* Technical class code: operator-facing diagnostics only, never the class column. */}
                            <details style={muted}>
                              <summary>Diagnostics</summary>
                              <span>Class code: </span>
                              <code data-testid={`agent-class-code-${a.id}`}>{matched.code}</code>
                            </details>
                          </span>
                        );
                      // Unresolved on purpose: showing a name we cannot verify would be a guess.
                      // The technical ID stays in diagnostics, never in the class column.
                      return (
                        <span>
                          <span style={muted}>Class details unavailable</span>
                          <details style={muted}>
                            <summary>Diagnostics</summary>
                            <code data-testid={`agent-class-id-${a.id}`}>{a.agentClassId}</code>
                          </details>
                        </span>
                      );
                    })()}
                  </td>
                  <td style={cell}>
                    <span style={badge(a.status)}>{a.status}</span>
                  </td>
                  <td style={cell}>
                    <button
                      type="button"
                      disabled={agentBusy || (selectedAgentId.current === a.id && detailGuard)}
                      onClick={() => void openDetail(a)}
                      style={smallBtn}
                    >
                      Open Agent
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {!loading && !error && (
        <div style={pager}>
          Total: {total} — Page {page}{' '}
          <button
            type="button"
            disabled={loading || page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            style={smallBtn}
          >
            Prev
          </button>{' '}
          <button
            type="button"
            disabled={loading || !hasNextPage}
            onClick={() => setPage((p) => p + 1)}
            style={smallBtn}
          >
            Next
          </button>
        </div>
      )}

      <div className="agent-directory-footer" style={filters}>
        <button type="button" onClick={() => void fetchAgents()} style={btn} disabled={loading}>
          Refresh
        </button>
        {canReviewApplications && (
          <button
            type="button"
            style={successBtn}
            disabled={!canChangeApplications || onboardingOpen || Boolean(applicationBusyId)}
            onClick={() => {
              startNewApplication();
              // Same gate as the applications section; the form opens there, so bring it into view.
              document.getElementById('agent-applications')?.scrollIntoView?.({ block: 'start' });
            }}
          >
            New onboarding application
          </button>
        )}
      </div>

      </>
      )}
      {canReviewApplications && (
        <section
          id="agent-applications"
          className="agent-network-section"
          aria-label="Agent applications governance"
        >
          <div style={sectionHead}>
            <div>
              <p className="agent-network-eyebrow">ONBOARDING &amp; REVIEW</p>
              <h3 style={h3}>Agent Onboarding Applications</h3>
              <p style={smallMuted}>
                Create and edit workforce-assisted <code>DRAFT</code> applications, submit drafts,
                review submitted applications, record approval/rejection decisions, and activate
                approved Ordinary Agents.
              </p>
            </div>
            <div style={actionRow}>
              {applicationsLoaded && (
                <select
                  aria-label="Filter applications by status"
                  value={applicationStatusFilter}
                  onChange={(e) => setApplicationStatusFilter(e.target.value)}
                  style={inlineInput}
                >
                  <option value="">All application states</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="SUBMITTED">SUBMITTED</option>
                  <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              )}
              <button
                type="button"
                style={successBtn}
                disabled={
                  !canChangeApplications ||
                  onboardingBusy ||
                  onboardingOpen ||
                  Boolean(applicationBusyId) ||
                  applicationsLoading ||
                  applicationsNeedRefresh
                }
                onClick={startNewApplication}
              >
                New Agent Application
              </button>
              <button
                type="button"
                style={btn}
                disabled={applicationsLoading}
                onClick={() => void loadApplications()}
              >
                {applicationsLoading
                  ? 'Loading…'
                  : applicationsLoaded
                    ? 'Refresh applications'
                    : 'Load applications'}
              </button>
            </div>
          </div>

          {onboardingOpen && (
            <form
              onSubmit={submitApplicationFromEditor}
              style={{ ...card, marginTop: 12 }}
              aria-label="Agent application onboarding form"
            >
              <ol
                className="agent-onboarding-steps"
                aria-label="Onboarding steps"
                data-testid="agent-onboarding-steps"
              >
                {[
                  'Prepare application',
                  'Independent review',
                  'Activate',
                  'Saved Agent',
                ].map((label, index) => (
                  <li
                    key={label}
                    className={
                      index === 0
                        ? 'agent-onboarding-steps__item agent-onboarding-steps__item--current'
                        : 'agent-onboarding-steps__item'
                    }
                    aria-current={index === 0 ? 'step' : undefined}
                  >
                    <span className="agent-onboarding-steps__num">{index + 1}</span>
                    {label}
                  </li>
                ))}
              </ol>
              <p className="agent-onboarding-steps__note" data-testid="agent-onboarding-saved-first">
                <strong>Saved draft first.</strong> Record the application, then submit its
                actual version for review.
              </p>
              <div className="agent-onboarding-body">
              <div className="agent-onboarding-main">
              <div style={sectionHead}>
                <strong>
                  {editingDraftId
                    ? `Edit Draft Application — ${editingDraftRef || editingDraftId}${editingDraftVersion != null ? ` (v${editingDraftVersion})` : ''}`
                    : 'New Agent Onboarding Application (DRAFT → SUBMITTED)'}
                </strong>
                <button
                  type="button"
                  style={smallBtn}
                  ref={cancelApplicationRef}
                  disabled={onboardingBusy}
                  onClick={() => {
                    if (
                      JSON.stringify(applicationForm) !==
                        JSON.stringify(applicationBaseline.current) ||
                      onboardingUnconfirmed
                    ) {
                      setConfirmDiscardApplication(true);
                    } else {
                      setOnboardingOpen(false);
                    }
                  }}
                >
                  Cancel
                </button>
              </div>
              {confirmDiscardApplication && (
                <div role="group" aria-label="Discard application changes" style={errBox}>
                  <p>
                    Discard the local changes? Saved drafts remain in the queue. If the last outcome
                    was unconfirmed, refresh and inspect the queue before retrying.
                  </p>
                  <button
                    ref={keepEditingRef}
                    type="button"
                    style={btn}
                    onClick={() => {
                      setConfirmDiscardApplication(false);
                      cancelApplicationRef.current?.focus();
                    }}
                  >
                    Keep editing
                  </button>{' '}
                  <button
                    type="button"
                    style={btn}
                    onClick={() => {
                      setConfirmDiscardApplication(false);
                      setOnboardingOpen(false);
                      setEditingDraftId(null);
                      setEditingDraftRef(null);
                      setEditingDraftVersion(undefined);
                      setOnboardingError('');
                    }}
                  >
                    Discard changes
                  </button>
                </div>
              )}
              <fieldset
                disabled={onboardingBusy || confirmDiscardApplication}
                className="agent-network-form-fields"
              >
                <p style={{ ...smallMuted, marginTop: 4, marginBottom: 10 }}>
                  Save an editable <code>DRAFT</code> at any time or submit directly into the{' '}
                  <code>SUBMITTED</code> review queue. Applicant reference becomes the canonical
                  Agent reference upon approval.
                </p>

                {onboardingError && (
                  <div style={errBox} role="alert">
                    {onboardingError}
                  </div>
                )}

                <div style={formGrid}>
                  <label style={formFieldLabel}>
                    Applicant reference (canonical Agent ref)
                    <input
                      aria-label="Applicant reference"
                      placeholder="e.g. AGT-ABJ-001"
                      value={applicationForm.applicantReference}
                      readOnly={Boolean(editingDraftId)}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({
                          ...cur,
                          applicantReference: e.target.value,
                        }))
                      }
                      style={{
                        ...inlineInput,
                        background: editingDraftId ? 'var(--mn-surface-sunken, #eef3f0)' : '#fff',
                      }}
                      disabled={onboardingBusy}
                      maxLength={160}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Agent Class
                    {activeClassOptions.length > 0 ? (
                      <>
                        <select
                          aria-label="Application Agent class"
                          value={applicationForm.agentClassId}
                          onChange={(e) =>
                            setApplicationForm((cur) => ({ ...cur, agentClassId: e.target.value }))
                          }
                          style={inlineInput}
                          disabled={onboardingBusy}
                        >
                          <option value="">Select active Agent Class…</option>
                          {activeClassOptions.map((cls) => (
                            <option key={cls.id} value={cls.id}>
                              {cls.name} ({cls.code})
                              {/*
                                A "default" suffix appears ONLY for a class a policy/configuration
                                record appoints. The oldest active class gets no label: it is not
                                more approved than its siblings, and implying otherwise is how an
                                operator accepts services, fees, commissions and limits they never
                                reviewed.
                              */}
                              {cls.id === selectedDefaultClassId ? ' — approved default' : ''}
                            </option>
                          ))}
                        </select>
                        <span style={smallMuted} data-testid="onboarding-class-provenance">
                          {/*
                            Only claim a "default" when one actually exists AND this is that class.
                            With no policy/configuration record there is no default at all, so an
                            empty selector must not read as "pre-filled".
                          */}
                          {applicationForm.agentClassId === ''
                            ? 'No class selected'
                            : selectedDefaultClassId !== '' &&
                                applicationForm.agentClassId === selectedDefaultClassId
                              ? 'Pre-filled with the approved default class'
                              : 'Explicitly selected by you'}
                          {applicationForm.agentClassId
                            ? ` — ${selectedOnboardingClass ? `${selectedOnboardingClass.name} (${selectedOnboardingClass.code})` : applicationForm.agentClassId}. That class decides which services this Agent will be permitted to perform, and which fees, commissions and limits apply.`
                            : ' — choose the class this Agent will operate under. No default is applied.'}
                        </span>
                        {applicationForm.agentClassId === '' ? (
                          <span
                            style={smallMuted}
                            role="status"
                            data-testid="onboarding-class-required"
                          >
                            {classOnboardingDefault?.approvedDefaultBasis ??
                              'No approved Agent class default exists: no policy or configuration record appoints one. Select a class explicitly.'}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <input
                        aria-label="Application Agent class reference"
                        placeholder={
                          classCatalogLoading
                            ? 'Loading Agent classes…'
                            : 'Active Agent Class code or reference'
                        }
                        value={applicationForm.agentClassReference || applicationForm.agentClassId}
                        onChange={(e) =>
                          setApplicationForm((cur) => ({
                            ...cur,
                            agentClassReference: e.target.value,
                          }))
                        }
                        style={inlineInput}
                        disabled={onboardingBusy}
                      />
                    )}
                  </label>

                  <label style={formFieldLabel}>
                    Business / trading name
                    <input
                      aria-label="Business name"
                      placeholder="Registered or trading business name"
                      value={applicationForm.businessName}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, businessName: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                      maxLength={320}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Contact email
                    <input
                      aria-label="Contact email"
                      type="email"
                      placeholder="applicant@example.com"
                      value={applicationForm.contactEmail}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, contactEmail: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                      maxLength={320}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Principal contact name
                    <input
                      aria-label="Principal contact name"
                      placeholder="Full name of applicant / proprietor"
                      value={applicationForm.contactPersonName}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, contactPersonName: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Contact phone
                    <input
                      aria-label="Contact phone"
                      placeholder="e.g. +2348012345678"
                      value={applicationForm.contactPhone}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, contactPhone: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Operating address
                    <input
                      aria-label="Operating address"
                      placeholder="Primary shop / desk street address"
                      value={applicationForm.businessAddress}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, businessAddress: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Operating city
                    <input
                      aria-label="Operating city"
                      placeholder="City (optional)"
                      value={applicationForm.city}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, city: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Operating state
                    <input
                      aria-label="Operating state"
                      placeholder="State (optional)"
                      value={applicationForm.state}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, state: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    CAC / registration reference (optional)
                    <input
                      aria-label="Registration reference"
                      placeholder="e.g. RC-123456"
                      value={applicationForm.registrationNumber}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({
                          ...cur,
                          registrationNumber: e.target.value,
                        }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Primary KYC / evidence reference
                    <input
                      aria-label="Primary evidence reference"
                      placeholder="Verified ID / dossier reference"
                      value={applicationForm.kycDocumentReference}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({
                          ...cur,
                          kycDocumentReference: e.target.value,
                        }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>

                  <label style={formFieldLabel}>
                    Verification notes (optional)
                    <input
                      aria-label="Verification notes"
                      placeholder="Field verification or compliance notes"
                      value={applicationForm.notes}
                      onChange={(e) =>
                        setApplicationForm((cur) => ({ ...cur, notes: e.target.value }))
                      }
                      style={inlineInput}
                      disabled={onboardingBusy}
                    />
                  </label>
                </div>

                {requiredInfoKeys.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <strong style={{ fontSize: 12 }}>
                      Class-Required Applicant Information ({selectedOnboardingClass?.code})
                    </strong>
                    <div style={{ ...formGrid, marginTop: 6 }}>
                      {requiredInfoKeys.map((infoKey) => (
                        <label key={infoKey} style={formFieldLabel}>
                          {infoKey}
                          <input
                            aria-label={`Required info: ${infoKey}`}
                            placeholder={`Enter ${infoKey}`}
                            value={applicationForm.classInformation[infoKey] || ''}
                            onChange={(e) =>
                              setApplicationForm((cur) => ({
                                ...cur,
                                classInformation: {
                                  ...cur.classInformation,
                                  [infoKey]: e.target.value,
                                },
                              }))
                            }
                            style={inlineInput}
                            disabled={onboardingBusy}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {requiredDocKeys.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <strong style={{ fontSize: 12 }}>
                      Class-Required Evidence References ({selectedOnboardingClass?.code})
                    </strong>
                    <div style={{ ...formGrid, marginTop: 6 }}>
                      {requiredDocKeys.map((docKey) => (
                        <label key={docKey} style={formFieldLabel}>
                          {docKey}
                          <input
                            aria-label={`Required evidence: ${docKey}`}
                            placeholder={`Document reference for ${docKey}`}
                            value={applicationForm.documentEvidence[docKey] || ''}
                            onChange={(e) =>
                              setApplicationForm((cur) => ({
                                ...cur,
                                documentEvidence: {
                                  ...cur.documentEvidence,
                                  [docKey]: e.target.value,
                                },
                              }))
                            }
                            style={inlineInput}
                            disabled={onboardingBusy}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ ...actionRow, marginTop: 12 }}>
                  <button
                    type="button"
                    style={btn}
                    disabled={onboardingBusy || onboardingUnconfirmed}
                    onClick={() => void saveApplicationDraft()}
                  >
                    {onboardingBusy ? 'Saving…' : 'Save draft'}
                  </button>
                  <button
                    type="submit"
                    style={successBtn}
                    disabled={onboardingBusy || onboardingUnconfirmed}
                  >
                    {onboardingBusy ? 'Submitting…' : 'Submit application for review'}
                  </button>
                </div>
              </fieldset>
              </div>
              <aside className="agent-onboarding-context" aria-label="Application context" data-testid="agent-onboarding-context">
                <h3>Application context</h3>
                <dl>
                  <div><dt>Applicant</dt><dd>{applicationForm.contactPersonName || 'Not entered'}</dd></div>
                  <div><dt>Application</dt><dd>{editingDraftRef || 'Not saved yet'}</dd></div>
                  <div><dt>State</dt><dd>{editingDraftId ? 'Draft' : 'Not saved'}</dd></div>
                  <div><dt>Operational wallet</dt><dd>Not activated</dd></div>
                </dl>
              </aside>
              </div>
            </form>
          )}

          {applicationsError && (
            <div style={errBox} role="alert">
              {applicationsError}
            </div>
          )}
          {applicationsLoading && (
            <p role="status">
              Refreshing the application queue; actions are unavailable until the read completes.
            </p>
          )}
          {applicationsReviewPending && (
            <div style={boundaryBox} role="status">
              <strong>Application review required.</strong> The last outcome is unconfirmed or
              conflicted. Refresh the queue and independently inspect the application and available
              audit history before another action. A missing record or fresh read cannot exclude a
              late commit, and this local lock is lost on confirmed exit or session change.
              {applicationsReviewReady && (
                <button
                  type="button"
                  style={smallBtn}
                  onClick={() => {
                    if (
                      onboardingOpen &&
                      !window.confirm(
                        'Acknowledge review and discard the local application editor? Copy any needed entries before continuing.',
                      )
                    )
                      return;
                    setOnboardingOpen(false);
                    setOnboardingUnconfirmed(false);
                    setConfirmDiscardApplication(false);
                    setEditingDraftId(null);
                    setEditingDraftRef(null);
                    setEditingDraftVersion(undefined);
                    setApplicationForm(EMPTY_APPLICATION_FORM);
                    setOnboardingError('');
                    setApplicationsReviewPending(false);
                    setApplicationsReviewReady(false);
                    setApplicationsNeedRefresh(false);
                    setApplicationsError('');
                  }}
                >
                  I reviewed the application and audit history
                </button>
              )}
            </div>
          )}
          {applicationsMsg && (
            <div style={successBox} role="status">
              {applicationsMsg}
            </div>
          )}
          {applicationsLoaded &&
            (() => {
              const visibleApps = applications.filter((a) =>
                applicationStatusFilter ? a.status === applicationStatusFilter : true,
              );
              return visibleApps.length === 0 ? (
                <div style={empty}>No Agent onboarding applications found.</div>
              ) : (
                <ScrollRegion label="Agent records" hint="Scroll horizontally to see all columns.">
                  <table className="mn-data-table" style={table}>
                    <thead>
                      <tr>
                        <th>Reference</th>
                        <th>Business / Applicant</th>
                        <th>Class</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleApps.map((app) => {
                        const busy =
                          Boolean(applicationBusyId) ||
                          onboardingBusy ||
                          onboardingOpen ||
                          applicationsLoading ||
                          applicationsNeedRefresh ||
                          !canChangeApplications;
                        const isDraft = app.status === 'DRAFT';
                        const canReviewOrDecide =
                          app.status === 'SUBMITTED' || app.status === 'UNDER_REVIEW';
                        /*
                         * Separation of duties, stated where the operator looks for the Approve
                         * button. The backend decides (and enforces); this only explains the
                         * decision in place of a button that would fail.
                         */
                        const selfSubmitted = app.selfSubmitted === true;
                        const canDecideThisRow = canReviewOrDecide && !selfSubmitted;
                        // Application approval and Agent activation are separate. Use the review
                        // projection, not the (possibly filtered or off-page) Agent directory.
                        const canActivateFromApp =
                          canActivate &&
                          app.status === 'APPROVED' &&
                          (!app.agentId || app.linkedAgentStatus === 'PENDING');
                        const matchedClass = classCatalog.find((c) => c.id === app.agentClassId);
                        return (
                          /*
                           * Identified per row: several applications share the page, and
                           * "Activate agent" is per row. Without this, an automated operator (or a
                           * support runbook) matches `.first()` and activates somebody else's
                           * application.
                           */
                          <tr key={app.id} data-testid={`application-row-${app.id}`}>
                            <td style={cell}>
                              <strong>{app.reference}</strong>
                              {app.agentId && (
                                <div style={smallMuted}>
                                  Agent: <code>{app.agentId}</code>
                                  {app.linkedAgentStatus && (
                                    <div>Linked Agent: {app.linkedAgentStatus}</div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td style={cell}>
                              {app.businessName || app.applicantReference}
                              {app.contactEmail && <div style={smallMuted}>{app.contactEmail}</div>}
                              {app.rejectionReason && (
                                <div style={smallMuted}>Rejected: {app.rejectionReason}</div>
                              )}
                            </td>
                            <td style={cell}>
                              {matchedClass ? (
                                `${matchedClass.name} (${matchedClass.code})`
                              ) : (
                                <code>{app.agentClassId}</code>
                              )}
                            </td>
                            <td style={cell}>
                              <span style={badge(app.status)}>{app.status}</span>
                            </td>
                            <td style={cell}>
                              <div style={actionRow}>
                                <button
                                  type="button"
                                  style={smallBtn}
                                  disabled={inspectAppLoading}
                                  onClick={() => void inspectApplication(app.id)}
                                >
                                  Inspect details
                                </button>
                                {isDraft && (
                                  <>
                                    <button
                                      type="button"
                                      style={smallBtn}
                                      disabled={
                                        busy ||
                                        onboardingBusy ||
                                        onboardingOpen ||
                                        Boolean(applicationBusyId)
                                      }
                                      onClick={() => void openDraftEditor(app)}
                                    >
                                      Edit draft
                                    </button>
                                    <button
                                      type="button"
                                      style={successBtn}
                                      disabled={
                                        busy ||
                                        onboardingBusy ||
                                        onboardingOpen ||
                                        Boolean(applicationBusyId)
                                      }
                                      onClick={() => void submitDraftFromQueue(app)}
                                    >
                                      Submit draft
                                    </button>
                                  </>
                                )}
                                {app.status === 'SUBMITTED' && (
                                  <button
                                    type="button"
                                    style={smallBtn}
                                    disabled={busy}
                                    onClick={() => void handleApplicationAction(app, 'review')}
                                  >
                                    Mark under review
                                  </button>
                                )}
                                {selfSubmitted && (
                                  <p style={smallMuted} data-testid="application-sod-blocked">
                                    You submitted this application, so you cannot approve it.
                                    Separation of duties requires a different operator holding
                                    review permission to decide it.
                                  </p>
                                )}
                                {canDecideThisRow && (
                                  <>
                                    <button
                                      type="button"
                                      style={successBtn}
                                      disabled={busy}
                                      onClick={() => void handleApplicationAction(app, 'approve')}
                                    >
                                      Approve
                                    </button>
                                    <input
                                      aria-label={`Rejection reason for ${app.reference}`}
                                      placeholder="Rejection reason"
                                      value={rejectReasons[app.id] || ''}
                                      onChange={(e) =>
                                        setRejectReasons((cur) => ({
                                          ...cur,
                                          [app.id]: e.target.value,
                                        }))
                                      }
                                      style={inlineInput}
                                      disabled={busy}
                                    />
                                    <button
                                      type="button"
                                      style={dangerBtn}
                                      disabled={busy || !(rejectReasons[app.id] || '').trim()}
                                      onClick={() => void handleApplicationAction(app, 'reject')}
                                    >
                                      Reject
                                    </button>
                                  </>
                                )}
                                {canActivateFromApp && (
                                  <>
                                    <AgentOnboardingPreActivationPanel
                                      agentClassId={app.agentClassId}
                                      agentClass={
                                        matchedClass
                                          ? {
                                              id: matchedClass.id,
                                              code: matchedClass.code,
                                              name: matchedClass.name,
                                              isActive: matchedClass.isActive,
                                              applicableServices: matchedClass.applicableServices,
                                            }
                                          : null
                                      }
                                    />
                                    <button
                                      type="button"
                                      style={successBtn}
                                      disabled={busy}
                                      onClick={() => void handleApplicationAction(app, 'activate')}
                                    >
                                      Activate agent
                                    </button>
                                  </>
                                )}
                                {app.agentId && (
                                  <button
                                    type="button"
                                    style={smallBtn}
                                    disabled={agentBusy}
                                    onClick={() => app.agentId && findAgentDetail(app.agentId)}
                                  >
                                    Open agent
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </ScrollRegion>
              );
            })()}

          {inspectedApplication &&
            (() => {
              const app = inspectedApplication;
              const panelBusy =
                Boolean(applicationBusyId) ||
                onboardingBusy ||
                onboardingOpen ||
                applicationsLoading ||
                applicationsNeedRefresh ||
                !canChangeApplications;
              const selfSubmittedHere = app.selfSubmitted === true;
              const canReview = app.status === 'SUBMITTED';
              const canDecide = app.status === 'SUBMITTED' || app.status === 'UNDER_REVIEW';
              const reasonText = (rejectReasons[app.id] || '').trim();
              const payloadEntries = app.payload ? Object.entries(app.payload) : [];
              const detailClass = classCatalog.find((c) => c.id === app.agentClassId);
              const authorityText: Record<string, string> = {
                DRAFT: 'Not yet submitted. Submit the saved draft for review.',
                SUBMITTED: 'Awaiting independent review by an operator other than the submitter.',
                UNDER_REVIEW:
                  'Under review. Decide as an operator other than the submitter.',
                APPROVED:
                  'Approved. Activation is a separate step and creates the Agent.',
                REJECTED: 'Rejected. The rejection reason is recorded on the application.',
              };
              /*
               * Approval creates a PENDING Agent linked to the application; activation moves it to
               * ACTIVE. The detail projection does not carry the linked status, so take it from the
               * queue projection (the same rule the queue row uses).
               */
              const linkedStatus =
                app.linkedAgentStatus ??
                applications.find((a) => a.id === app.id)?.linkedAgentStatus ??
                null;
              const activatable =
                app.status === 'APPROVED' && (!app.agentId || linkedStatus === 'PENDING');
              const linkedToAgent = !!app.agentId && !activatable;
              const activatedHere = activationResult?.applicationId === app.id ? activationResult : null;
              return (
                <section
                  style={{ ...card, marginTop: 12 }}
                  data-testid="inspected-agent-application"
                  aria-label={`Review Agent application ${app.reference}`}
                >
                  <div style={sectionHead}>
                    <strong>Review Agent application</strong>
                    <button
                      type="button"
                      style={smallBtn}
                      onClick={() => {
                        inspectedIdRef.current = null;
                        setInspectedApplication(null);
                      }}
                    >
                      Close detail
                    </button>
                  </div>
                  <div className="agent-review-body" data-testid="application-review-detail">
                    <div className="agent-review-main">
                      <h4 className="agent-review-title">Application · {app.reference}</h4>
                      <dl className="agent-review-facts">
                        <div>
                          <dt>Business</dt>
                          <dd>{app.businessName || '—'}</dd>
                        </div>
                        <div>
                          <dt>Applicant</dt>
                          <dd>{app.applicantReference}</dd>
                        </div>
                        <div>
                          <dt>Requested class</dt>
                          <dd>
                            {detailClass
                              ? `${detailClass.name} (${detailClass.code})`
                              : <code>{app.agentClassId}</code>}
                          </dd>
                        </div>
                        <div>
                          <dt>Contact email</dt>
                          <dd>{app.contactEmail || '—'}</dd>
                        </div>
                        <div>
                          <dt>Status</dt>
                          <dd>
                            <span style={badge(app.status)}>{app.status}</span>
                          </dd>
                        </div>
                      </dl>

                      {canDecide && (
                        <div className="agent-review-decision">
                          <label htmlFor="agent-review-reason">
                            <strong>Rejection reason</strong>
                          </label>
                          <input
                            id="agent-review-reason"
                            aria-label={`Rejection reason for ${app.reference}`}
                            placeholder="Required to reject. Not recorded on approve."
                            value={rejectReasons[app.id] || ''}
                            onChange={(e) =>
                              setRejectReasons((cur) => ({ ...cur, [app.id]: e.target.value }))
                            }
                            style={inlineInput}
                            disabled={panelBusy}
                          />
                          {selfSubmittedHere && (
                            <p style={smallMuted} data-testid="application-sod-blocked">
                              You submitted this application, so you cannot approve or reject it.
                              Separation of duties requires a different operator holding review
                              permission to decide it.
                            </p>
                          )}
                          <div style={actionRow}>
                            {canReview && (
                              <button
                                type="button"
                                style={smallBtn}
                                disabled={panelBusy}
                                onClick={() => void handleApplicationAction(app, 'review')}
                              >
                                Mark under review
                              </button>
                            )}
                            <button
                              type="button"
                              style={successBtn}
                              disabled={panelBusy || selfSubmittedHere}
                              aria-disabled={selfSubmittedHere}
                              onClick={() => void handleApplicationAction(app, 'approve')}
                            >
                              Approve application
                            </button>
                            <button
                              type="button"
                              style={dangerBtn}
                              disabled={panelBusy || selfSubmittedHere || !reasonText}
                              aria-disabled={selfSubmittedHere}
                              onClick={() => void handleApplicationAction(app, 'reject')}
                            >
                              Reject application
                            </button>
                          </div>
                        </div>
                      )}

                      {activatable && (
                        <div className="agent-review-callout" role="note">
                          <strong>Approval is not activation</strong>
                          <p>
                            The applicant does not become an operational Agent merely because the
                            review was approved. Activation is a separate, permitted step below.
                          </p>
                        </div>
                      )}

                      <section
                        className="agent-activation-body"
                        aria-label="Activation review"
                        data-testid="application-activation-review"
                      >
                        <div className="agent-activation-main">
                          <h5>Approved application · activate</h5>
                          {!activatable && !linkedToAgent && (
                            <p style={smallMuted} data-testid="activation-not-available">
                              Activation is not available until the application is APPROVED. It is
                              currently {app.status}.
                            </p>
                          )}
                          {activatable && (
                            <>
                              <dl className="agent-review-facts">
                                <div>
                                  <dt>Application</dt>
                                  <dd>{app.reference}</dd>
                                </div>
                                <div>
                                  <dt>Business</dt>
                                  <dd>{app.businessName || '—'}</dd>
                                </div>
                                <div>
                                  <dt>Approved class</dt>
                                  <dd>{detailClass ? detailClass.name : app.agentClassId}</dd>
                                </div>
                                <div>
                                  <dt>Linked Agent</dt>
                                  <dd>
                                    {app.agentId ? (
                                      <>
                                        <code>{app.agentId}</code> · PENDING
                                      </>
                                    ) : (
                                      'Created on activation'
                                    )}
                                  </dd>
                                </div>
                                <div>
                                  <dt>State</dt>
                                  <dd>
                                    <span style={badge('APPROVED')}>Approved</span>
                                  </dd>
                                </div>
                              </dl>
                              <div className="agent-review-callout" role="note">
                                <strong>Activation creates the operational result</strong>
                                <p>
                                  Use the real activation response. An expired or changed application
                                  cannot be silently substituted.
                                </p>
                              </div>
                              <AgentOnboardingPreActivationPanel
                                agentClassId={app.agentClassId}
                                agentClass={
                                  detailClass
                                    ? {
                                        id: detailClass.id,
                                        code: detailClass.code,
                                        name: detailClass.name,
                                        isActive: detailClass.isActive,
                                        applicableServices: detailClass.applicableServices,
                                      }
                                    : null
                                }
                              />
                              {canActivate ? (
                                <button
                                  type="button"
                                  style={successBtn}
                                  disabled={panelBusy}
                                  onClick={() =>
                                    void handleApplicationAction(
                                      { ...app, linkedAgentStatus: linkedStatus },
                                      'activate',
                                    )
                                  }
                                >
                                  Activate approved Agent
                                </button>
                              ) : (
                                <p style={smallMuted}>
                                  Your role does not hold permission to activate Agents.
                                </p>
                              )}
                            </>
                          )}
                          {linkedToAgent && (
                            <p style={smallMuted}>
                              Linked Agent: <code>{app.agentId}</code>
                              {linkedStatus ? ` · ${linkedStatus}` : ''}
                            </p>
                          )}
                        </div>
                        <aside className="agent-activation-aside" aria-label="After activation">
                          <h5>After activation</h5>
                          <dl className="agent-review-facts agent-review-facts--stack">
                            <div>
                              <dt>Agent reference</dt>
                              <dd data-testid="activation-agent-reference">
                                {activatedHere
                                  ? activatedHere.reference
                                  : app.agentId
                                    ? 'Linked (see Agent record)'
                                    : 'Returned by the server'}
                              </dd>
                            </div>
                            <div>
                              <dt>Wallet / receiving number</dt>
                              <dd>Only if supplied by the service</dd>
                            </div>
                            <div>
                              <dt>Credentials</dt>
                              <dd>Separate governed issuance</dd>
                            </div>
                          </dl>
                          {activatedHere && (
                            <div
                              className="agent-review-callout agent-review-callout--ok"
                              role="status"
                              data-testid="activation-result"
                            >
                              <strong>Activated</strong>
                              <p>
                                Agent <code>{activatedHere.reference}</code> was created from this
                                application and is ACTIVE.
                              </p>
                            </div>
                          )}
                          {!!app.agentId && (
                            <button
                              type="button"
                              style={smallBtn}
                              disabled={agentBusy}
                              onClick={() => app.agentId && findAgentDetail(app.agentId)}
                            >
                              Open Agent record
                            </button>
                          )}
                        </aside>
                      </section>
                    </div>

                    <aside className="agent-review-evidence" aria-label="Review evidence">
                      <h5>Review evidence</h5>
                      <dl className="agent-review-facts agent-review-facts--stack">
                        <div>
                          <dt>Submitted items</dt>
                          <dd>{payloadEntries.length}</dd>
                        </div>
                        <div>
                          <dt>Version</dt>
                          <dd>{app.version != null ? `v${app.version}` : '—'}</dd>
                        </div>
                        <div>
                          <dt>Current authority</dt>
                          <dd>{authorityText[app.status] || app.status}</dd>
                        </div>
                      </dl>
                      {payloadEntries.length > 0 && (
                        <>
                          <h6>Submitted questionnaire / evidence metadata</h6>
                          <ul style={compactList} data-testid="application-evidence-list">
                            {payloadEntries.map(([k, v]) => (
                              <li key={k} style={compactListItem}>
                                <span>
                                  <code>{k}</code>
                                </span>
                                <span>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </aside>
                  </div>
                </section>
              );
            })()}
        </section>
      )}

      {canManageFunding && (
        <div>
          {fundingTargetAgentId && (
            <div style={noteBox}>
              Funding panel targeted to Agent{' '}
              {fundingTargetName ? (
                <>
                  <strong>{fundingTargetName}</strong> (
                  <code>{fundingTargetReference || fundingTargetAgentId}</code>).{' '}
                </>
              ) : (
                <>
                  <code>{fundingTargetReference || fundingTargetAgentId}</code>.{' '}
                </>
              )}
              <button
                type="button"
                style={smallBtn}
                onClick={() => {
                  if (mayChangeFundingTarget()) {
                    setFundingTargetAgentId('');
                    setFundingTargetIdentity({ reference: null, businessName: null });
                  }
                }}
              >
                Clear target
              </button>
            </div>
          )}
          <AgentFundingPanel
            agentId={fundingTargetAgentId || undefined}
            onFundingGuardChange={reportFundingGuard}
            onOpenJournal={onOpenJournal}
          />
        </div>
      )}

      {!selected && detailLookupNotice}
    </div>
  );
};

const wrap: React.CSSProperties = { padding: 'clamp(16px, 3vw, 32px)', maxWidth: 1100 };
const h2: React.CSSProperties = { margin: '0 0 8px', color: 'var(--mn-nav-surface-deep, #082f23)' };
const h3: React.CSSProperties = {
  margin: '0 0 4px',
  color: 'var(--mn-nav-surface-deep, #082f23)',
  fontSize: 16,
};
const sub: React.CSSProperties = {
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 13,
  marginBottom: 16,
};
const smallMuted: React.CSSProperties = {
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 12,
};
const filters: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  marginTop: 16,
  marginBottom: 16,
  alignItems: 'end',
};
const btn: React.CSSProperties = {
  minHeight: 40,
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  background: '#fff',
  color: 'var(--mn-action-primary, #0b624a)',
  font: 'inherit',
  fontWeight: 700,
  cursor: 'pointer',
};
const smallBtn: React.CSSProperties = {
  minHeight: 40,
  padding: '8px 12px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  background: '#fff',
  color: 'var(--mn-action-primary, #0b624a)',
  cursor: 'pointer',
  fontSize: 13,
  fontWeight: 700,
};
const warnBtn: React.CSSProperties = { ...smallBtn, background: '#FFF7ED', borderColor: '#FDBA74' };
const dangerBtn: React.CSSProperties = {
  ...smallBtn,
  background: '#FEF2F2',
  borderColor: '#FCA5A5',
};
const successBtn: React.CSSProperties = {
  ...smallBtn,
  background: 'var(--mn-action-primary, #0b624a)',
  borderColor: 'var(--mn-action-primary, #0b624a)',
  color: '#fff',
};
const inlineInput: React.CSSProperties = {
  minHeight: 40,
  maxWidth: '100%',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  color: 'var(--mn-text-primary, #132b25)',
  fontSize: 14,
  background: '#fff',
};
const formGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  gap: 8,
};
const formFieldLabel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 12,
  color: 'var(--mn-text-primary, #132b25)',
  fontWeight: 600,
};
const table: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  background: '#fff',
  borderRadius: 8,
  overflow: 'hidden',
};
const cell: React.CSSProperties = {
  padding: '8px 10px',
  borderBottom: '1px solid var(--mn-surface-sunken, #eef3f0)',
  fontSize: 13,
  textAlign: 'left',
};
const badge = (s: string): React.CSSProperties => ({
  padding: '2px 8px',
  borderRadius: 12,
  fontSize: 11,
  fontWeight: 700,
  background:
    s === 'ACTIVE' || s === 'APPROVED'
      ? '#ECFDF5'
      : s === 'SUSPENDED' || s === 'UNDER_REVIEW'
        ? '#FFF7ED'
        : s === 'TERMINATED' || s === 'REJECTED'
          ? '#FEF2F2'
          : 'var(--mn-surface-sunken, #eef3f0)',
  color:
    s === 'ACTIVE' || s === 'APPROVED'
      ? '#065F46'
      : s === 'SUSPENDED' || s === 'UNDER_REVIEW'
        ? '#92400E'
        : s === 'TERMINATED' || s === 'REJECTED'
          ? '#991B1B'
          : 'var(--mn-text-primary, #132b25)',
});
const errBox: React.CSSProperties = {
  background: '#FEF2F2',
  border: '1px solid #FCA5A5',
  color: '#991B1B',
  padding: 10,
  borderRadius: 6,
  marginTop: 8,
  marginBottom: 8,
  fontSize: 13,
};
const successBox: React.CSSProperties = {
  background: '#ECFDF5',
  border: '1px solid #6EE7B7',
  color: '#065F46',
  padding: 10,
  borderRadius: 6,
  marginTop: 8,
  marginBottom: 8,
  fontSize: 13,
};
const boundaryBox: React.CSSProperties = {
  background: '#FFFBEB',
  border: '1px solid #FCD34D',
  color: '#78350F',
  padding: 10,
  borderRadius: 6,
  marginTop: 8,
  marginBottom: 8,
  fontSize: 12,
};
const noteBox: React.CSSProperties = {
  background: '#EFF6FF',
  border: '1px solid #BFDBFE',
  color: '#1E3A8A',
  padding: 10,
  borderRadius: 6,
  marginTop: 12,
  fontSize: 12,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
};
const loadingBox: React.CSSProperties = {
  padding: 20,
  textAlign: 'center',
  color: 'var(--mn-text-secondary, #52655f)',
};
const empty: React.CSSProperties = {
  padding: 20,
  textAlign: 'center',
  color: 'var(--mn-text-secondary, #52655f)',
  background: '#fff',
  borderRadius: 8,
  border: '1px dashed var(--mn-border-subtle, #dde7e2)',
};
const muted: React.CSSProperties = {
  color: 'var(--mn-text-secondary, #52655f)',
  fontStyle: 'italic',
};
const pager: React.CSSProperties = {
  marginTop: 12,
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  fontSize: 13,
  color: 'var(--mn-text-secondary, #52655f)',
};
const denied: React.CSSProperties = {
  background: '#FFF7ED',
  border: '1px solid #FDBA74',
  color: '#92400E',
  padding: 12,
  borderRadius: 8,
  fontSize: 13,
};
const sectionCard: React.CSSProperties = {
  marginTop: 16,
  padding: 16,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  borderRadius: 8,
  background: '#fff',
};
const sectionHead: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 12,
  flexWrap: 'wrap',
};
const drawerHead: React.CSSProperties = {
  padding: 12,
  background: 'var(--mn-surface-canvas, #f5f8f6)',
  borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 8,
};
const drawerBody: React.CSSProperties = {
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  fontSize: 13,
};
const card: React.CSSProperties = {
  padding: 12,
  background: 'var(--mn-surface-canvas, #f5f8f6)',
  borderRadius: 6,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
};
const actionRow: React.CSSProperties = {
  display: 'flex',
  gap: 8,
  flexWrap: 'wrap' as const,
  alignItems: 'center',
};
const compactList: React.CSSProperties = {
  listStyle: 'none',
  padding: 0,
  margin: '6px 0 0',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};
const compactListItem: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  padding: '6px 8px',
  background: '#fff',
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  borderRadius: 6,
};
