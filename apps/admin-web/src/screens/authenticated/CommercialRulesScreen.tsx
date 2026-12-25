import React, { useEffect, useRef, useState } from 'react';
import { CommercialApplyPanel } from './CommercialApplyPanel';
import { Button, PageHeader, StatusBadge } from '../../design-system/primitives';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  StructuredColumn,
  StructuredRecordTable,
  StructuredKeyValueList,
  DataRecord,
} from '../../components/StructuredData';
import {
  AMOUNT_DIMENSIONS,
  COUNT_DIMENSIONS,
  FILTERS,
  PROFILE_CODE,
  registryRows,
  RULE_ID,
  targetingScope,
  WINDOW_STATES,
  windowState,
  operationalStatus,
} from './commercial-registry-contract';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import {
  AUTHORING_CONTRACTS,
  authoringActions,
  historyQuery,
  type AuthoringDomain,
} from './commercial-authoring-contract';
import { CommercialAuthoringDrawer } from './CommercialAuthoringDrawer';
import { RewardProposalPanel } from './RewardProposalPanel';
import { CommercialPreviewPanel } from './CommercialPreviewPanel';
import {
  CommissionTerms,
  CommissionBoundary,
  commissionRate,
  commissionAmount,
} from '../../components/CommissionTerms';
import {
  commissionLabel,
  targetText,
  commissionRef,
  type CommissionNames,
} from './commission-operator-form';
import { FeeClocks, feeRef, type FeeNames } from '../../components/FeeTerms';
import { RewardTerms, RewardBoundary, RewardWindowTerms } from '../../components/RewardTerms';
import { feeWallTimeToInstant } from '../../utils/fee-operator-time';
import './operational-surfaces.css';
import './commercial-catalogue.css';
import './commercial-config.css';
import { CommercialStageStrip, minorToNaira, basisPointsToPercent } from './CommercialConfigChrome';
import './commercial-authoring.css';
import './fee-rule-detail.css';
import { lagosDateTime } from '../../utils/display-time';
import { RecordPicker } from '../../components/RecordPicker';

type Tab = 'preview' | 'fees' | 'commissions' | 'rewards' | 'products' | 'limits' | 'assignments';
type CommercialTab = Exclude<Tab, 'limits' | 'assignments' | 'preview'>;
const TAB_FUNCTIONS: Record<Tab, string> = {
  preview: 'limit.view',
  fees: 'fee_rule.view',
  commissions: 'commission_rule.view',
  rewards: 'reward_rule.view',
  products: 'product.view',
  limits: 'limit.view',
  assignments: 'limit.view',
};
const TAB_LABELS: Record<Tab, string> = {
  preview: 'Preview',
  fees: 'Fees',
  commissions: 'Commissions',
  rewards: 'Rewards',
  products: 'Products',
  limits: 'Limits',
  assignments: 'Assignments',
};
/**
 * Titles and ledes transcribed from the approved frames (P01, P02, P03, P08, P09, P10, P11).
 * The frames give each destination its own sentence rather than one generic description, because
 * the sentence tells the operator what the surface is FOR — e.g. Products is "read the catalogue
 * and identify missing dependencies before changing a rule", not just "products".
 */
const TAB_TITLES: Record<Tab, string> = {
  preview: 'Rule preview',
  fees: 'Fee rules',
  commissions: 'Commission rules',
  rewards: 'Reward rules',
  products: 'Products & service configuration',
  limits: 'Limit catalogue',
  assignments: 'Limit assignments',
};
const TAB_LEDE: Record<Tab, string> = {
  preview:
    'Explain what would govern a real operation. Nothing here charges, accrues, credits or consumes a limit.',
  fees: 'Find the applicable rule, inspect its version and review its real scope.',
  commissions:
    'Find the applicable commission rule, inspect its version and review its real scope.',
  rewards: 'Find the applicable reward rule, inspect its version and review its real scope.',
  products: 'Read the catalogue and identify missing dependencies before changing a rule.',
  limits: 'Read the configured profiles and thresholds. A threshold is configuration, not usage.',
  assignments:
    'Inspect which profile is assigned to which subject, and when that became effective.',
};
const TAB_ORDER: Tab[] = [
  'preview',
  'fees',
  'commissions',
  'rewards',
  'products',
  'limits',
  'assignments',
];
const TAB_DESCRIPTION: Record<CommercialTab, string> = {
  fees: 'Review configured fee rules and submit governed changes to their currency, rate and effective dates.',
  commissions: 'Review configured commission rules and who may receive them.',
  rewards: 'Review configured reward rules and their beneficiary and calculation model.',
  products: 'Review product configuration, status and scope across the catalogue.',
};
const PRECEDENCE: Partial<Record<CommercialTab, string>> = {
  fees: 'For matching product and currency, an unset customer class, agent class or institution target is a wildcard. Highest priority wins first, then the most matching target dimensions. A tie on both is ambiguous; no rule is selected.',
  commissions:
    'Within a matching product, currency and recipient type, the highest applicable priority wins. Equal highest priorities are ambiguous. A narrower target does not automatically win.',
  rewards:
    'Within a matching product, currency and beneficiary type, the highest applicable priority wins. Equal highest priorities are ambiguous. A narrower target does not automatically win.',
};
const WINDOW_COLUMNS: StructuredColumn[] = [
  { key: 'effectiveFrom', label: 'From (UTC, inclusive)' },
  {
    key: 'effectiveTo',
    label: 'Until (UTC, exclusive)',
    render: (value) => (value === null ? 'Open-ended' : typeof value === 'string' ? value : '—'),
  },
  { key: 'windowStatus', label: 'Date window (dates only)' },
  { key: 'operationalStatus', label: 'Operational status (flag and dates)' },
];
const PRIORITY_COLUMN = { key: 'priority', label: 'Priority' };
const COLUMNS: Record<CommercialTab, StructuredColumn[]> = {
  fees: [
    { key: 'id', label: 'Rule ID' },
    { key: 'productCode', label: 'Product' },
    { key: 'currency', label: 'Currency' },
    { key: 'customerClassCode', label: 'Customer class' },
    { key: 'agentClassId', label: 'Agent class ID' },
    { key: 'institutionId', label: 'Institution ID' },
    {
      key: 'flatFeeMinor',
      label: 'Flat fee',
      render: (value, row) => commissionAmount(value, row.currency),
    },
    { key: 'percentageBps', label: 'Rate', render: (value) => commissionRate(value) },
    { key: 'vatBps', label: 'VAT (bps)' },
    { key: 'isActive', label: 'Active' },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
    { key: 'version', label: 'Version' },
  ],
  commissions: [
    { key: 'productName', label: 'Product' },
    { key: 'recipientType', label: 'Recipient', render: commissionLabel },
    { key: 'targetingScope', label: 'Targeting scope' },
    { key: 'currency', label: 'Currency' },
    { key: 'calculationModel', label: 'Model', render: commissionLabel },
    { key: 'commissionTerms', label: 'Rate / amount' },
    { key: 'calculationBasis', label: 'Basis', render: commissionLabel },
    { key: 'isActive', label: 'Active' },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
    { key: 'version', label: 'Version' },
  ],
  rewards: [
    { key: 'id', label: 'Rule ID' },
    { key: 'productCode', label: 'Product' },
    { key: 'beneficiaryType', label: 'Beneficiary' },
    { key: 'targetingScope', label: 'Targeting scope' },
    { key: 'rewardType', label: 'Reward type' },
    { key: 'currency', label: 'Currency' },
    { key: 'calculationModel', label: 'Model' },
    { key: 'calculationBasis', label: 'Basis' },
    { key: 'isActive', label: 'Active' },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
    { key: 'version', label: 'Version' },
  ],
  products: [
    { key: 'code', label: 'Code' },
    { key: 'name', label: 'Name' },
    { key: 'domain', label: 'Domain' },
    { key: 'currency', label: 'Currency' },
    { key: 'productScope', label: 'Scope' },
    { key: 'status', label: 'Status' },
    { key: 'enabled', label: 'Enabled' },
    { key: 'configurationStatus', label: 'Configuration' },
    { key: 'version', label: 'Version' },
  ],
};
const ENDPOINTS: Record<CommercialTab, string> = {
  fees: '/internal/fee-rules',
  commissions: '/internal/commission-rules',
  rewards: '/internal/reward-rules',
  products: '/internal/products',
};
const PROFILE_COLUMNS: StructuredColumn[] = [
  { key: 'code', label: 'Profile code' },
  { key: 'name', label: 'Name' },
  { key: 'kind', label: 'Kind' },
  { key: 'status', label: 'Status' },
  { key: 'enabled', label: 'Enabled' },
  { key: 'configurationStatus', label: 'Configuration' },
  { key: 'version', label: 'Version' },
];
const LIMIT_RULE_COLUMNS: StructuredColumn[] = [
  { key: 'id', label: 'Rule ID' },
  { key: 'limitProfileCode', label: 'Profile' },
  { key: 'product', label: 'Product' },
  {
    key: 'direction',
    label: 'Direction',
    render: (value) => (value === null ? 'Any direction' : String(value)),
  },
  {
    key: 'channel',
    label: 'Channel',
    render: (value) => (value === null ? 'Any channel' : String(value)),
  },
  { key: 'currency', label: 'Currency' },
  { key: 'dimension', label: 'Dimension' },
  { key: 'limitValueMinor', label: 'Limit (minor)' },
  { key: 'limitValueCount', label: 'Count limit' },
  { key: 'isActive', label: 'Active' },
  PRIORITY_COLUMN,
  ...WINDOW_COLUMNS,
];
const ASSIGNMENT_COLUMNS: StructuredColumn[] = [
  { key: 'id', label: 'Assignment ID' },
  { key: 'limitProfileCode', label: 'Profile' },
  { key: 'subjectType', label: 'Subject type' },
  { key: 'subjectId', label: 'Subject UUID' },
  { key: 'segmentCode', label: 'Segment code' },
  { key: 'precedence', label: 'Precedence (higher first)' },
  { key: 'isActive', label: 'Active' },
  ...WINDOW_COLUMNS,
  { key: 'version', label: 'Version' },
];

interface Page {
  rows: DataRecord[];
  page: number;
  total: number | null;
  totalPages: number | null;
  hasNextPage: boolean;
}
const PAGE_SIZE = 20;
const optionalText = (value: unknown) =>
  value === undefined || value === null || typeof value === 'string';
const optionalDate = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && Number.isFinite(Date.parse(value)));
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

// The catalogue is read-only, but malformed thresholds or surprise nested fields must not
// masquerade as configuration. Keep only documented safe projection fields in Details.
function limitRows(rows: DataRecord[], endpoint: string): DataRecord[] | null {
  const profiles = endpoint === '/internal/limit-profiles';
  if (!profiles && endpoint !== '/internal/limit-rules') return registryRows(rows, endpoint);
  const seen = new Set<string>();
  const projected: DataRecord[] = [];
  for (const row of rows) {
    const id = profiles ? row.code : row.id;
    if (!text(id) || !(profiles ? PROFILE_CODE : RULE_ID).test(id) || seen.has(id.toUpperCase()))
      return null;
    seen.add(id.toUpperCase());
    if (
      !Number.isSafeInteger(row.version) ||
      (row.version as number) < 1 ||
      !optionalText(row.createdBy) ||
      !optionalText(row.updatedBy) ||
      !optionalDate(row.createdAt) ||
      !optionalDate(row.updatedAt)
    )
      return null;
    let keys: string[];
    if (profiles) {
      if (
        !text(row.name) ||
        !['CUSTOMER', 'AGENT', 'SYSTEM', 'UNIVERSAL'].includes(row.kind as string) ||
        !['ACTIVE', 'DISABLED', 'DEPRECATED'].includes(row.status as string) ||
        typeof row.enabled !== 'boolean' ||
        !['CONFIGURED', 'NOT_CONFIGURED', 'DISABLED'].includes(row.configurationStatus as string) ||
        !optionalText(row.description)
      )
        return null;
      keys = [
        'code',
        'name',
        'description',
        'kind',
        'status',
        'enabled',
        'configurationStatus',
        'version',
        'createdBy',
        'updatedBy',
        'createdAt',
        'updatedAt',
      ];
    } else {
      const amount = AMOUNT_DIMENSIONS.includes(row.dimension as string);
      const count = COUNT_DIMENSIONS.includes(row.dimension as string);
      if (
        !text(row.limitProfileCode) ||
        !PROFILE_CODE.test(row.limitProfileCode) ||
        !text(row.product) ||
        !text(row.currency) ||
        !/^[A-Z]{3}$/.test(row.currency) ||
        (!amount && !count) ||
        (row.direction !== null &&
          !['INCOMING', 'OUTGOING', 'BOTH'].includes(row.direction as string)) ||
        !(row.channel === null || typeof row.channel === 'string') ||
        typeof row.isActive !== 'boolean' ||
        !Number.isSafeInteger(row.priority) ||
        typeof row.effectiveFrom !== 'string' ||
        !Number.isFinite(Date.parse(row.effectiveFrom)) ||
        !optionalDate(row.effectiveTo) ||
        (row.effectiveTo != null &&
          Date.parse(row.effectiveTo as string) <= Date.parse(row.effectiveFrom)) ||
        (amount &&
          (typeof row.limitValueMinor !== 'string' ||
            !/^\d+$/.test(row.limitValueMinor) ||
            row.limitValueCount !== null)) ||
        (count &&
          (!Number.isSafeInteger(row.limitValueCount) ||
            (row.limitValueCount as number) < 0 ||
            row.limitValueMinor !== null))
      )
        return null;
      keys = [
        'id',
        'limitProfileCode',
        'product',
        'direction',
        'channel',
        'currency',
        'dimension',
        'limitValueMinor',
        'limitValueCount',
        'version',
        'effectiveFrom',
        'effectiveTo',
        'isActive',
        'priority',
        'createdBy',
        'updatedBy',
        'createdAt',
        'updatedAt',
      ];
    }
    projected.push(
      Object.fromEntries(
        keys
          .filter((key) => Object.prototype.hasOwnProperty.call(row, key))
          .map((key) => [key, row[key]]),
      ),
    );
  }
  return projected;
}
function parsePage(value: unknown, requestedPage: number, endpoint: string): Page | null {
  // Retain compatibility with legacy unpaginated responses without inventing totals or further pages.
  if (Array.isArray(value)) {
    if (
      requestedPage !== 1 ||
      !value.every((row) => row && typeof row === 'object' && !Array.isArray(row))
    )
      return null;
    const rows = limitRows(value, endpoint);
    return rows ? { rows, page: 1, total: null, totalPages: null, hasNextPage: false } : null;
  }
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string, unknown>;
  const rows = p.data;
  if (
    !Array.isArray(rows) ||
    !rows.every((row) => row && typeof row === 'object' && !Array.isArray(row)) ||
    !Number.isSafeInteger(p.total) ||
    (p.total as number) < 0 ||
    p.page !== requestedPage ||
    p.limit !== PAGE_SIZE ||
    !Number.isSafeInteger(p.totalPages) ||
    p.totalPages !== Math.ceil((p.total as number) / PAGE_SIZE) ||
    typeof p.hasNextPage !== 'boolean' ||
    p.hasNextPage !== requestedPage < (p.totalPages as number) ||
    rows.length > PAGE_SIZE ||
    rows.length > (p.total as number)
  )
    return null;
  const safeRows = limitRows(rows, endpoint);
  return safeRows
    ? {
        rows: safeRows,
        page: requestedPage,
        total: p.total as number,
        totalPages: p.totalPages as number,
        hasNextPage: p.hasNextPage,
      }
    : null;
}

/** Each registry owns its request, paging and error state; a failed rules read does not hide profiles. */
const RegistrySection: React.FC<{
  title: string;
  endpoint: string;
  columns: StructuredColumn[];
  description: string;
  precedence?: string;
  /** Present only for resources with a governed authoring contract worth offering. */
  authoringDomain?: AuthoringDomain;
  /**
   * Arena 15: the receipt a creator keeps after proposing a reward change. Routed up so the
   * tracking panel (a sibling rendered by the workspace) can show it once and list the proposal
   * afterwards, without this registry owning proposal state.
   */
  onRewardRequested?: (receipt: { approvalId: string; status: string }) => void;
  /** Incremented by the proposal panel after a rule is applied, so the registry reloads. */
  refreshToken?: number;
  /** Limit profiles only: open the existing governed limit-rule drawer from the catalogue header. */
  profileProposal?: boolean;
  /** Limit profiles only: navigate to limit assignments filtered to this profile code. */
  onOpenProfileAssignments?: (code: string) => void;
  onRuleDetailChange?: (open: boolean) => void;
  onEditorPageChange?: (open: boolean) => void;
}> = ({
  title,
  endpoint,
  columns,
  description,
  precedence,
  authoringDomain,
  onRewardRequested,
  refreshToken,
  profileProposal,
  onOpenProfileAssignments,
  onRuleDetailChange,
  onEditorPageChange,
}) => {
  const isProfiles = endpoint === '/internal/limit-profiles';
  const drawerDomain: AuthoringDomain | undefined =
    authoringDomain ?? (profileProposal ? 'limits' : undefined);
  const filters = FILTERS[endpoint];
  const hasWindow = columns.includes(WINDOW_COLUMNS[2]);
  const [draftFilters, setDraftFilters] = useState<Record<string, string>>({});
  const [filterQuery, setFilterQuery] = useState('');
  const [windowFilter, setWindowFilter] = useState('');
  const [loadedAt, setLoadedAt] = useState(0);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<DataRecord | null>(null);
  const [authoring, setAuthoring] = useState<{
    mode: 'create' | 'modify';
    record: DataRecord | null;
  } | null>(null);
  const [lastFeeProposal, setLastFeeProposal] = useState<string | null>(null);
  const [lastSubpageProposal, setLastSubpageProposal] = useState<{
    approvalId: string;
    actionType: string;
    resourceType: string;
    resourceId: string | null;
    status: string;
    mode: 'create' | 'modify';
    verifiedStatus?: string;
    reason?: string;
    requestedAt?: string;
    verifying?: boolean;
    verifyError?: string;
  } | null>(null);
  const [subpageCopyState, setSubpageCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [profileResult, setProfileResult] = useState<LimitProfileSaveResult | null>(null);
  const [profileEditor, setProfileEditor] = useState<{
    mode: 'create' | 'modify';
    record: DataRecord | null;
  } | null>(null);
  const pendingPageReloadRef = useRef(false);
  const pendingSubpageProposalRef = useRef<{
    approvalId: string;
    actionType: string;
    resourceType: string;
    resourceId: string | null;
    status: string;
    mode: 'create' | 'modify';
  } | null>(null);
  const subpageVerifySeqRef = useRef(0);
  const refreshSubpageProposal = async (proposal: {
    approvalId: string;
    actionType: string;
    resourceType: string;
    resourceId: string | null;
    status: string;
    mode: 'create' | 'modify';
  }) => {
    if (!proposal.resourceId) {
      setLastSubpageProposal({ ...proposal, verifying: false, verifyError: undefined });
      return;
    }
    const seq = ++subpageVerifySeqRef.current;
    setLastSubpageProposal((prev) => ({
      ...(prev && prev.approvalId === proposal.approvalId ? prev : proposal),
      verifying: true,
      verifyError: undefined,
    }));
    try {
      const history = await ApiClient.get<{
        entries?: Array<{
          approvalId: string;
          status: string;
          reason?: string;
          requestedAt?: string;
        }>;
      }>(historyQuery(proposal.actionType, proposal.resourceId));
      if (seq !== subpageVerifySeqRef.current) return;
      const match = (history.entries ?? []).find(
        (entry) => entry.approvalId === proposal.approvalId,
      );
      if (!match) {
        setLastSubpageProposal({
          ...proposal,
          verifying: false,
          verifyError: 'This proposal was not returned in change history for this resource.',
        });
        return;
      }
      setLastSubpageProposal({
        ...proposal,
        verifiedStatus: match.status,
        reason: match.reason,
        requestedAt: match.requestedAt,
        verifying: false,
        verifyError: undefined,
      });
    } catch {
      if (seq !== subpageVerifySeqRef.current) return;
      setLastSubpageProposal({
        ...proposal,
        verifying: false,
        verifyError: 'Pending proposal status could not be re-verified from change history.',
      });
    }
  };
  const subpageProposalTitle = (domain: AuthoringDomain | undefined, mode: 'create' | 'modify') =>
    domain === 'products'
      ? mode === 'create'
        ? 'New product proposal'
        : 'Product change proposal'
      : mode === 'create'
        ? 'New commission rule proposal'
        : 'Commission rule change proposal';
  const subpageNextStep = (status: string) => {
    if (status === 'REQUESTED')
      return 'Next: an independent Finance Controller reviews and decides this proposal. Live configuration has not changed.';
    if (status === 'APPROVED')
      return 'Next: an authorized executor applies this approved proposal. Live configuration has not changed yet.';
    if (status === 'CONSUMED') return 'This proposal has been applied to live configuration.';
    if (status === 'REJECTED')
      return 'This proposal was rejected. Live configuration was not changed.';
    return 'Next: check the approvals workflow for current status.';
  };
  const copySubpageReference = async (value: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        setSubpageCopyState('copied');
        window.setTimeout(() => setSubpageCopyState('idle'), 2500);
        return;
      }
    } catch {
      // fall through to legacy textarea copy
    }
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(area);
      setSubpageCopyState(copied ? 'copied' : 'failed');
    } catch {
      setSubpageCopyState('failed');
    }
    window.setTimeout(() => setSubpageCopyState('idle'), 2500);
  };
  const principal = useAuthStore((state) => state.principal);
  const canModifyLimitProfiles =
    endpoint === '/internal/limit-profiles' &&
    Boolean(principal?.scopes.includes('limit.modify')) &&
    principal?.readOnlyPrincipal !== true;
  const authoringPageOpen = Boolean(
    authoring && drawerDomain && drawerDomain !== 'fees' && drawerDomain !== 'limits',
  );
  const profileEditorPageOpen = Boolean(
    endpoint === '/internal/limit-profiles' && profileEditor && canModifyLimitProfiles,
  );
  const editorPageOpen = authoringPageOpen || profileEditorPageOpen;
  const ruleDetailOpen =
    (authoringDomain === 'fees' ||
      authoringDomain === 'commissions' ||
      authoringDomain === 'rewards') &&
    selected !== null &&
    !editorPageOpen;
  useEffect(() => {
    onRuleDetailChange?.(ruleDetailOpen);
    return () => onRuleDetailChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruleDetailOpen]);
  useEffect(() => {
    onEditorPageChange?.(editorPageOpen);
    return () => onEditorPageChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorPageOpen]);
  const requestId = useRef(0);
  const load = async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    setData(null);
    setSelected(null);
    try {
      const result = await ApiClient.get(
        `${endpoint}?page=${page}&limit=${PAGE_SIZE}${filterQuery ? `&${filterQuery}` : ''}`,
      );
      const parsed = parsePage(result, page, endpoint);
      if (!parsed) throw new Error(`${title} returned an invalid page.`);
      if (id === requestId.current) {
        setLoadedAt(Date.now());
        setData(parsed);
      }
    } catch (err) {
      if (id === requestId.current) {
        setError(
          err && typeof err === 'object' && 'status' in err && err.status === 403
            ? `Access denied by the API for ${title.toLowerCase()}.`
            : err instanceof Error
              ? err.message
              : `Could not load ${title.toLowerCase()}.`,
        );
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [endpoint, page, filterQuery, refreshToken]);
  const applyFilters = (values: Record<string, string>) => {
    const params = new URLSearchParams();
    for (const { key } of filters) {
      const value = values[key]?.trim();
      if (value) params.set(key, value);
    }
    const next = params.toString();
    if (next === filterQuery && page === 1) return;
    requestId.current += 1;
    setSelected(null);
    setData(null);
    setLoading(true);
    setPage(1);
    setFilterQuery(next);
  };
  const search = query.trim().toLocaleLowerCase();
  const rows =
    data?.rows
      .map((row) => {
        const scope =
          endpoint === ENDPOINTS.commissions
            ? 'commission'
            : endpoint === ENDPOINTS.rewards
              ? 'reward'
              : null;
        return {
          ...row,
          ...(hasWindow && {
            windowStatus: windowState(row, loadedAt),
            operationalStatus: operationalStatus(row, loadedAt),
          }),
          ...(scope && { targetingScope: targetingScope(row, scope) }),
          ...(scope === 'commission' && {
            productName: (row.names as CommissionNames)?.product ?? row.productCode,
            targetingScope: targetText(row),
            commissionTerms:
              [
                row.flatCommissionMinor != null
                  ? commissionAmount(row.flatCommissionMinor, row.currency)
                  : null,
                row.percentageBps != null ? commissionRate(row.percentageBps) : null,
              ]
                .filter(Boolean)
                .join(' + ') || 'See details',
          }),
        } as DataRecord;
      })
      .filter((row) => !windowFilter || row.windowStatus === windowFilter)
      .filter(
        (row) =>
          !search ||
          (isProfiles ? columns.filter((c) => c.key === 'code' || c.key === 'name') : columns).some(
            (column) => {
              const value = row[column.key];
              if (
                typeof value !== 'string' &&
                typeof value !== 'number' &&
                typeof value !== 'boolean'
              )
                return false;
              const variants = [String(value)];
              if (typeof value === 'boolean') variants.push(value ? 'Yes' : 'No');
              if (typeof value === 'number' && Number.isFinite(value))
                variants.push(value.toLocaleString());
              if (typeof value === 'string' && /(?:At|Date|Timestamp)$/i.test(column.key)) {
                const date = new Date(value);
                if (!Number.isNaN(date.getTime())) variants.push(lagosDateTime(date));
              }
              return variants.some((item) => item.toLocaleLowerCase().includes(search));
            },
          ),
      ) ?? [];
  const headingId = `registry-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  // Approved P17–P19 editors are full pages (breadcrumb, title, side column), not drawers.
  if (authoring && drawerDomain && drawerDomain !== 'fees' && drawerDomain !== 'limits') {
    return (
      <CommercialAuthoringDrawer
        presentation="page"
        domain={drawerDomain}
        mode={authoring.mode}
        record={authoring.record}
        onClose={() => {
          setAuthoring(null);
          if (pendingPageReloadRef.current) {
            pendingPageReloadRef.current = false;
            const proposal = pendingSubpageProposalRef.current;
            pendingSubpageProposalRef.current = null;
            void load();
            if (proposal) void refreshSubpageProposal(proposal);
          }
        }}
        onRequested={(receipt) => {
          // Keep the maker's verified receipt open on P17 (commissions) and P19 (products)
          // so the approval reference and status can be inspected before returning to the registry.
          if (authoringDomain === 'commissions' || authoringDomain === 'products') {
            pendingPageReloadRef.current = true;
            if (receipt.approvalId) {
              const summary = {
                approvalId: receipt.approvalId,
                actionType: receipt.actionType,
                resourceType: receipt.resourceType,
                resourceId: receipt.resourceId,
                status: receipt.status,
                mode: authoring.mode,
              };
              pendingSubpageProposalRef.current = summary;
              setSubpageCopyState('idle');
              setLastSubpageProposal(summary);
            }
            return;
          }
          setAuthoring(null);
          if (authoringDomain === 'rewards' && receipt.approvalId) {
            onRewardRequested?.({ approvalId: receipt.approvalId, status: receipt.status });
          }
          void load();
        }}
      />
    );
  }
  // Shared receipt handling for the authoring drawer (drawer and page composition use the same rules).
  const handleAuthoringRequested = (
    receipt: Parameters<
      NonNullable<React.ComponentProps<typeof CommercialAuthoringDrawer>['onRequested']>
    >[0],
  ) => {
    if (authoringDomain === 'commissions') return; // Keep the maker's verified receipt open.
    if (authoringDomain === 'fees') {
      setLastFeeProposal(receipt.approvalId ?? null);
      return;
    }
    setAuthoring(null);
    if (authoringDomain === 'rewards' && receipt.approvalId) {
      onRewardRequested?.({
        approvalId: receipt.approvalId,
        status: receipt.status,
      });
    }
    void load();
  };
  // Shared record body for the drawer and the page composition (same content, same guards).
  const renderDetailBody = (): React.ReactNode =>
    selected ? (
      <>
        {endpoint === '/internal/limit-profiles' &&
          typeof selected.code === 'string' &&
          principal?.scopes.includes('limit.view') && <ProfileRuleSummary code={selected.code} />}
        <p>
          Registry values for this record. Where shown, targeting scope and effective window
          summarize the returned fields.
        </p>
        {authoringDomain === 'commissions' ? (
          <>
            <h3>Configured commission · v{String(selected.version)}</h3>
            <p data-testid="commission-rule-identity">
              Rule ID <code>{String(selected.id)}</code>
            </p>
            <CommissionTerms terms={selected} />
            <CommissionBoundary />
            <aside aria-label="No estimated policy" className="commercial-state">
              <strong>No estimated policy.</strong> Use recorded configuration only. Commission
              values are not inferred from a fee example or a preview.
            </aside>
            <a href={commissionRef('rule', String(selected.id))} target="_blank" rel="noreferrer">
              Open saved commission rule
            </a>
            <details>
              <summary>Stored rule fields</summary>
              <StructuredKeyValueList data={selected} />
            </details>
          </>
        ) : authoringDomain === 'rewards' ? (
          <>
            <p>
              Saved reward rule · v{String(selected.version)}
              {typeof selected.productName === 'string' && selected.productName ? null : (
                <>
                  {' '}
                  · the stored product code is not in the catalogue any more, so it is shown exactly
                  as recorded
                </>
              )}
            </p>
            <p data-testid="reward-rule-identity">
              Rule ID <code>{String(selected.id)}</code>
            </p>
            <RewardTerms terms={selected} productName={selected.productName as string | null} />
            <RewardWindowTerms terms={selected} />
            <RewardBoundary />
            <aside aria-label="No estimated policy" className="commercial-state">
              <strong>No estimated policy.</strong> Use recorded configuration only. Reward values
              are not inferred from a fee example or a preview.
            </aside>
            <details>
              <summary>Stored rule fields</summary>
              <StructuredKeyValueList data={selected} />
            </details>
          </>
        ) : (
          <StructuredKeyValueList data={selected} />
        )}
      </>
    ) : null;
  if (endpoint === '/internal/limit-profiles' && profileEditor && canModifyLimitProfiles) {
    // Approved P16: the limit profile editor is an inline page on the Limit catalogue, not a drawer.
    // Same state, validation and save path as the drawer mount it replaces.
    return (
      <LimitProfileEditorDrawer
        presentation="page"
        mode={profileEditor.mode}
        record={profileEditor.record}
        onClose={() => setProfileEditor(null)}
        onSaved={(result) => {
          setProfileEditor(null);
          setSelected(null);
          setProfileResult(result);
          void load();
        }}
      />
    );
  }
  if (
    (authoringDomain === 'fees' ||
      authoringDomain === 'commissions' ||
      authoringDomain === 'rewards') &&
    selected
  ) {
    const canPropose =
      authoringActions({
        domain: authoringDomain,
        mode: 'modify',
        scopes: principal?.scopes ?? [],
        readOnlyPrincipal: principal?.readOnlyPrincipal === true,
      })[0]?.entitled === true;
    const detailHeading =
      authoringDomain === 'commissions'
        ? `Configured commission · v${String(selected.version ?? '?')}`
        : `Saved reward rule · v${String(selected.version ?? '?')}`;
    const detailContent =
      authoringDomain === 'commissions' ? (
        <>
          <CommissionTerms terms={selected} />
          <details className="fee-rule-detail__diagnostics">
            <summary>Technical identifiers &amp; request context</summary>
            <p data-testid="commission-rule-identity">
              Rule ID <code>{String(selected.id)}</code> · Version {String(selected.version ?? '?')}
            </p>
            <CommissionBoundary />
            <p>
              <a href={commissionRef('rule', String(selected.id))} target="_blank" rel="noreferrer">
                Open saved commission rule
              </a>
            </p>
            <StructuredKeyValueList data={selected} />
          </details>
        </>
      ) : (
        <>
          {typeof selected.productName === 'string' && selected.productName ? null : (
            <p className="fee-rule-detail__hint">
              The stored product code is not in the catalogue any more, so it is shown exactly as
              recorded.
            </p>
          )}
          <RewardTerms terms={selected} productName={selected.productName as string | null} />
          <RewardWindowTerms terms={selected} />
          <details className="fee-rule-detail__diagnostics">
            <summary>Technical identifiers &amp; request context</summary>
            <p data-testid="reward-rule-identity">
              Rule ID <code>{String(selected.id)}</code> · Version {String(selected.version ?? '?')}
            </p>
            <RewardBoundary />
            <StructuredKeyValueList data={selected} />
          </details>
        </>
      );
    return (
      <>
        {authoringDomain === 'fees' ? (
          <FeeRuleDetailPage
            record={selected}
            loadedAt={loadedAt}
            canPropose={canPropose}
            lastProposalId={lastFeeProposal}
            onBack={() => setSelected(null)}
            onPropose={() => setAuthoring({ mode: 'modify', record: selected })}
          />
        ) : (
          <CommercialRuleDetailPage
            title={
              authoringDomain === 'commissions' ? 'Commission rule details' : 'Reward rule details'
            }
            lede="Inspect the selected rule type without presenting fee fields as its definition."
            cardTitle={detailHeading}
            body={detailContent}
            canPropose={canPropose}
            onBack={() => setSelected(null)}
            onPropose={() => setAuthoring({ mode: 'modify', record: selected })}
          />
        )}
        {authoring && drawerDomain && (
          <CommercialAuthoringDrawer
            domain={drawerDomain}
            mode={authoring.mode}
            record={authoring.record}
            onClose={() => setAuthoring(null)}
            onRequested={handleAuthoringRequested}
          />
        )}
      </>
    );
  }
  return (
    <section className="commercial-registry" aria-labelledby={headingId}>
      <div className="commercial-registry__heading">
        <div>
          <p className="commercial-kicker">
            {authoringDomain ? 'GOVERNED REGISTRY' : 'READ-ONLY REGISTRY'}
          </p>
          <h2 id={headingId}>{title}</h2>
          <p>{description}</p>
          {precedence && (
            <p className="commercial-precedence">
              <strong>Precedence:</strong> {precedence}
            </p>
          )}
        </div>
        <div className="commercial-registry__heading-actions">
          {authoringDomain &&
            (() => {
              const contract = AUTHORING_CONTRACTS[authoringDomain];
              const action = authoringActions({
                domain: authoringDomain,
                mode: 'create',
                scopes: principal?.scopes ?? [],
                readOnlyPrincipal: principal?.readOnlyPrincipal === true,
              })[0];
              const governed = contract.capability === 'GOVERNED_AUTHORING';
              return (
                <>
                  <span className="commercial-authoring__capability">
                    {governed ? 'Governed authoring available' : 'Read-only on this baseline'}
                  </span>
                  <Button
                    size="sm"
                    disabled={!action?.entitled}
                    title={action?.unavailableReason ?? undefined}
                    aria-label={
                      authoringDomain === 'fees'
                        ? 'Create fee rule'
                        : `Propose a new ${contract.resource.toLowerCase()}`
                    }
                    onClick={() => setAuthoring({ mode: 'create', record: null })}
                  >
                    {authoringDomain === 'fees'
                      ? 'Create fee rule'
                      : `New ${contract.resource.toLowerCase()}`}
                  </Button>
                </>
              );
            })()}
          {profileProposal && (
            <Button
              size="sm"
              disabled={
                !authoringActions({
                  domain: 'limits',
                  mode: 'create',
                  scopes: principal?.scopes ?? [],
                  readOnlyPrincipal: principal?.readOnlyPrincipal === true,
                })[0]?.entitled
              }
              aria-label="Propose a limit rule for an existing profile"
              title={
                authoringActions({
                  domain: 'limits',
                  mode: 'create',
                  scopes: principal?.scopes ?? [],
                  readOnlyPrincipal: principal?.readOnlyPrincipal === true,
                })[0]?.unavailableReason ?? undefined
              }
              onClick={() => setAuthoring({ mode: 'create', record: null })}
            >
              Propose limit rule
            </Button>
          )}
          {canModifyLimitProfiles && (
            <Button
              size="sm"
              aria-label="Create limit profile"
              onClick={() => setProfileEditor({ mode: 'create', record: null })}
            >
              New limit profile
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => {
              void load();
              if (lastSubpageProposal?.resourceId) void refreshSubpageProposal(lastSubpageProposal);
            }}
            disabled={loading}
            aria-label={`${loading ? 'Loading' : 'Refresh'} ${title}`}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </Button>
        </div>
      </div>
      {profileResult && (
        <div className="commercial-state" role="status" aria-label="Limit profile saved">
          <p>
            {profileResult.mode === 'create' ? 'Created' : 'Saved'} limit profile{' '}
            {profileResult.code} (version {profileResult.version}). Configuration status:{' '}
            {profileResult.configurationStatus}. Threshold rules are unchanged by this save.
          </p>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const fresh: unknown = await ApiClient.get(
                  `/internal/limit-profiles/${encodeURIComponent(profileResult.code)}`,
                );
                if (
                  !validLimitProfileRecord(fresh, profileResult.code) ||
                  (fresh.version as number) < profileResult.version
                )
                  throw new Error('The saved limit profile could not be verified on reopen.');
                setSelected(fresh as DataRecord);
              } catch (error) {
                setError(
                  error instanceof Error
                    ? error.message
                    : 'Could not reopen the saved limit profile.',
                );
              }
            }}
          >
            Open saved profile
          </Button>{' '}
          <Button size="sm" onClick={() => setProfileResult(null)}>
            Dismiss
          </Button>
        </div>
      )}
      {lastFeeProposal && (
        <p>
          Last submitted fee proposal:{' '}
          <a href={feeRef('proposal', lastFeeProposal)} target="_blank" rel="noreferrer">
            Open checker reference
          </a>
        </p>
      )}
      {lastSubpageProposal && (
        <div
          className="commercial-state"
          role="status"
          aria-label="Pending proposal status"
          data-testid="last-subpage-proposal"
        >
          <p>
            <strong>{subpageProposalTitle(authoringDomain, lastSubpageProposal.mode)}</strong> ·{' '}
            <StatusBadge
              tone={
                (lastSubpageProposal.verifiedStatus ?? lastSubpageProposal.status) === 'CONSUMED'
                  ? 'success'
                  : (lastSubpageProposal.verifiedStatus ?? lastSubpageProposal.status) ===
                      'REJECTED'
                    ? 'danger'
                    : 'warning'
              }
              shape="hollow"
            >
              {lastSubpageProposal.verifiedStatus ?? lastSubpageProposal.status}
            </StatusBadge>
          </p>
          <p>
            {lastSubpageProposal.verifying
              ? 'Checking change history for the persisted proposal…'
              : lastSubpageProposal.verifyError
                ? `${lastSubpageProposal.verifyError} ${subpageNextStep(lastSubpageProposal.verifiedStatus ?? lastSubpageProposal.status)}`
                : lastSubpageProposal.verifiedStatus
                  ? `Confirmed in change history${lastSubpageProposal.requestedAt ? ` · requested ${lastSubpageProposal.requestedAt}` : ''}. ${subpageNextStep(lastSubpageProposal.verifiedStatus)}`
                  : `Registry confirmation is unavailable because this proposal has no resource ID yet. ${subpageNextStep(lastSubpageProposal.status)}`}
          </p>
          <p>
            {authoringDomain === 'commissions' && (
              <>
                <a
                  href={commissionRef('proposal', lastSubpageProposal.approvalId)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open checker reference
                </a>{' '}
              </>
            )}
            <Button
              size="sm"
              aria-label="Copy proposal reference"
              onClick={() => void copySubpageReference(lastSubpageProposal.approvalId)}
            >
              {subpageCopyState === 'copied'
                ? 'Copied'
                : subpageCopyState === 'failed'
                  ? 'Copy failed'
                  : 'Copy reference'}
            </Button>{' '}
            <Button
              size="sm"
              onClick={() => {
                subpageVerifySeqRef.current += 1;
                setSubpageCopyState('idle');
                setLastSubpageProposal(null);
              }}
            >
              Dismiss
            </Button>
          </p>
          <details>
            <summary>Diagnostics</summary>
            <dl>
              <div>
                <dt>Approval reference</dt>
                <dd>
                  <code>{lastSubpageProposal.approvalId}</code>
                </dd>
              </div>
              <div>
                <dt>Governed action</dt>
                <dd>
                  <code>{lastSubpageProposal.actionType}</code>
                </dd>
              </div>
              <div>
                <dt>Resource type</dt>
                <dd>{lastSubpageProposal.resourceType}</dd>
              </div>
              <div>
                <dt>Resource ID</dt>
                <dd>
                  <code>{lastSubpageProposal.resourceId ?? 'Not assigned yet'}</code>
                </dd>
              </div>
            </dl>
          </details>
        </div>
      )}
      <form
        className="commercial-filters"
        aria-label={`${title} catalogue filters`}
        onSubmit={(event) => {
          event.preventDefault();
          applyFilters(draftFilters);
        }}
      >
        <p>Catalogue filters apply across all pages. Apply to update the results.</p>
        <div className="commercial-filter-fields">
          {filters.map(({ key, label, options, pattern }) => {
            const props = {
              'aria-label': `${title} ${label.toLowerCase()}`,
              value: draftFilters[key] ?? '',
              onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
                const value = event.target.value;
                setDraftFilters((previous) => ({ ...previous, [key]: value }));
              },
            };
            return (
              <label className="commercial-filter-field" key={key}>
                {label}
                {options ? (
                  <select {...props}>
                    <option value="">All</option>
                    {options.map((option) => (
                      <option key={option} value={option}>
                        {option === 'true' ? 'Yes' : option === 'false' ? 'No' : option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    {...props}
                    pattern={pattern}
                    placeholder="Exact match"
                    title={
                      label === 'Subject UUID'
                        ? 'Enter a UUID'
                        : label === 'Currency'
                          ? 'Enter a three-letter currency code'
                          : 'Enter a 3–80 character code (letters, numbers or underscores)'
                    }
                  />
                )}
              </label>
            );
          })}
          <div className="commercial-filter-actions">
            <Button type="submit" size="sm" aria-label={`Apply ${title} filters`}>
              Apply filters
            </Button>
            <Button
              size="sm"
              aria-label={`Clear ${title} filters`}
              onClick={() => {
                setDraftFilters({});
                applyFilters({});
              }}
            >
              Clear filters
            </Button>
          </div>
        </div>
        {filterQuery && (
          <p className="commercial-applied">
            Applied:{' '}
            {filters
              .map(({ key, label }) => {
                const value = new URLSearchParams(filterQuery).get(key);
                return value === null
                  ? null
                  : `${label}: ${value === 'true' ? 'Yes' : value === 'false' ? 'No' : value}`;
              })
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </form>
      <div className="commercial-registry__toolbar">
        <label className="commercial-search">
          Search this page{' '}
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(null);
            }}
            aria-label={
              isProfiles
                ? 'Search this page (profile code and name)'
                : `Search ${title} on this page`
            }
            placeholder={isProfiles ? 'Code or name' : 'Search visible columns'}
          />
        </label>
        {hasWindow && (
          <label className="commercial-filter-field">
            Effective window on this page
            <select
              aria-label={`${title} effective window on this page`}
              value={windowFilter}
              onChange={(event) => {
                setWindowFilter(event.target.value);
                setSelected(null);
              }}
            >
              <option value="">All windows</option>
              {WINDOW_STATES.map((state) => (
                <option key={state}>{state}</option>
              ))}
            </select>
          </label>
        )}
        <p>
          {isProfiles
            ? `Searches code and name on the rows loaded for page ${page} only. Other pages are not searched.`
            : 'Search applies only to the current page and visible columns.'}
        </p>
      </div>
      {error && (
        <div className="commercial-state commercial-state--error" role="alert">
          {error} Use Refresh to try again.
        </div>
      )}
      {endpoint === '/internal/fee-rules' && <FeeResolutionPreview />}
      {loading ? (
        <div className="commercial-state" role="status">
          Loading {title.toLowerCase()}…
        </div>
      ) : (
        data && (
          <>
            <div className="commercial-registry__summary" role="status">
              {data.total === null
                ? `${data.rows.length} record${data.rows.length === 1 ? '' : 's'} returned · Total and pagination unavailable`
                : `${data.total} total records · Page ${data.page} of ${Math.max(1, data.totalPages ?? 0)}`}
              {(search || windowFilter) && ` · ${rows.length} matching on this page`}
            </div>
            {hasWindow && (
              <p className="commercial-window-note">
                Windows evaluated at load time: <time>{new Date(loadedAt).toISOString()}</time>. An
                in-window row may still be inactive or out of scope.
              </p>
            )}
            <StructuredRecordTable
              rows={rows}
              columns={columns}
              fitWidth={isProfiles}
              rowActions={
                isProfiles && onOpenProfileAssignments
                  ? (row) => [
                      {
                        label: 'Assignments',
                        ariaLabel: `View assignments for ${String(row.code)}`,
                        onAction: () => onOpenProfileAssignments(String(row.code)),
                      },
                    ]
                  : undefined
              }
              onViewDetails={setSelected}
              emptyMessage={
                windowFilter
                  ? 'No records match the page search and effective-window filters.'
                  : search
                    ? isProfiles
                      ? 'No profile on this page matches. Other pages are not searched.'
                      : 'No records match this search on the current page.'
                    : filterQuery
                      ? 'No records match the applied catalogue filters.'
                      : `No ${title.toLowerCase()} were returned by the API.`
              }
            />
            {data.total !== null && (
              <div className="commercial-registry__pager" aria-label={`${title} pagination`}>
                <span>Showing {data.rows.length} on this page</span>
                <div>
                  <Button
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    aria-label={`Previous ${title} page`}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    disabled={!data.hasNextPage}
                    onClick={() => setPage((p) => p + 1)}
                    aria-label={`Next ${title} page`}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )
      )}
      {selected && (
        <WorkspaceDrawer
          label={`${title} record details`}
          className="commercial-detail"
          onDismiss={() => setSelected(null)}
        >
          <header className="commercial-detail__header">
            <div>
              <p className="commercial-kicker">RECORD DETAILS</p>
              <h2>{title} details</h2>
            </div>
            <Button size="sm" onClick={() => setSelected(null)}>
              Close
            </Button>
          </header>
          <div className="commercial-detail__body">{renderDetailBody()}</div>
          {authoringDomain && (
            <footer className="commercial-detail__footer">
              <Button
                size="sm"
                disabled={
                  !authoringActions({
                    domain: authoringDomain,
                    mode: 'modify',
                    scopes: principal?.scopes ?? [],
                    readOnlyPrincipal: principal?.readOnlyPrincipal === true,
                  })[0]?.entitled
                }
                onClick={() => setAuthoring({ mode: 'modify', record: selected })}
              >
                Propose a governed change
              </Button>
            </footer>
          )}
          {canModifyLimitProfiles && (
            <footer className="commercial-detail__footer">
              <Button
                size="sm"
                onClick={() => setProfileEditor({ mode: 'modify', record: selected })}
              >
                Edit limit profile
              </Button>
            </footer>
          )}
        </WorkspaceDrawer>
      )}
      {authoring && drawerDomain && (
        <CommercialAuthoringDrawer
          domain={drawerDomain}
          mode={authoring.mode}
          record={authoring.record}
          onClose={() => setAuthoring(null)}
          onRequested={handleAuthoringRequested}
        />
      )}
      {profileEditor && canModifyLimitProfiles && (
        <LimitProfileEditorDrawer
          mode={profileEditor.mode}
          record={profileEditor.record}
          onClose={() => setProfileEditor(null)}
          onSaved={(result) => {
            setProfileEditor(null);
            setSelected(null);
            setProfileResult(result);
            void load();
          }}
        />
      )}
    </section>
  );
};

/**
 * Threshold-rule count for one profile, read from the authoritative rules registry
 * (GET /internal/limit-profiles/:code/rules, limit.view). The count is shown as the registry's
 * own total. It never changes the profile's configuration status, and a failed read is shown
 * as unavailable rather than as zero.
 */
/**
 * Exact API conversion for a saved fee rule (approved P15 render). Built only from the stored
 * flat_fee_minor (kobo for NGN) and percentage_bps values. Basis points are never shown as percent.
 */
const FeeConversionNote: React.FC<{ terms: Record<string, unknown> }> = ({ terms }) => {
  const flat = terms.flatFeeMinor ?? terms.flat_fee_minor;
  const bps = terms.percentageBps ?? terms.percentage_bps;
  const parts: string[] = [];
  if (flat != null && String(flat) !== '' && /^\d+$/.test(String(flat))) {
    const kobo = Number(flat);
    if (terms.currency === 'NGN')
      parts.push(
        `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })} = ${kobo.toLocaleString('en-NG')} kobo.`,
      );
    else parts.push(`${kobo} minor units.`);
  }
  if (bps != null && String(bps) !== '' && /^\d+$/.test(String(bps))) {
    const b = Number(bps);
    parts.push(
      `${(b / 100).toFixed(2)}% = ${b} basis points. Do not treat basis points as percent.`,
    );
  }
  if (parts.length === 0) return null;
  return (
    <section aria-label="Exact API conversion" className="fee-rule-detail__side-card">
      <h3>Exact API conversion</h3>
      <div className="mn-cfg__note">
        <strong>Boundary conversion only</strong>
        <span>{parts.join(' ')}</span>
      </div>
    </section>
  );
};

/**
 * Rule-detail page for a saved fee rule (approved P15 composition). Reached from the Fees
 * registry row action; the registry stays the entry point. Reads only the stored record.
 * Effective-window status and the active flag are shown separately, never merged.
 */
const FeeRuleDetailPage: React.FC<{
  record: DataRecord;
  loadedAt: number;
  canPropose: boolean;
  lastProposalId: string | null;
  onBack: () => void;
  onPropose: () => void;
}> = ({ record, loadedAt, canPropose, lastProposalId, onBack, onPropose }) => {
  const currency = typeof record.currency === 'string' ? record.currency : 'NGN';
  const flat = record.flatFeeMinor ?? record.flat_fee_minor;
  const bps = record.percentageBps ?? record.percentage_bps;
  const vat = record.vatBps ?? record.vat_bps;
  const names = (record.names ?? {}) as FeeNames;
  const productLabel =
    typeof names.product === 'string' && names.product.trim()
      ? names.product
      : typeof record.productCode === 'string' && record.productCode
        ? 'Name unavailable with your current access'
        : 'Not supplied';
  const money = (v: unknown) =>
    v == null || v === ''
      ? 'Not configured'
      : (minorToNaira(v as string | number, currency) ?? 'Invalid amount');
  const rate = (v: unknown) =>
    v == null || v === ''
      ? 'Not configured'
      : (basisPointsToPercent(v as string | number) ?? 'Invalid rate');
  const windowLabel = windowState(record, loadedAt);
  const version = record.version == null ? '?' : String(record.version);
  return (
    <section className="fee-rule-detail" aria-label="Commercial rule details">
      <p className="fee-rule-detail__crumb">Pricing / Commercial rule details</p>
      <div className="commercial-registry__heading">
        <div>
          <h1 className="mn-cfg__title">Commercial rule details</h1>
          <p className="fee-rule-detail__lede">
            Read configuration in familiar units and keep technical values in diagnostics.
          </p>
        </div>
        <Button size="sm" onClick={onBack}>
          Back to fee rules
        </Button>
      </div>
      {lastProposalId && (
        <p>
          Last submitted fee proposal:{' '}
          <a href={feeRef('proposal', lastProposalId)} target="_blank" rel="noreferrer">
            Open checker reference
          </a>
        </p>
      )}
      <div className="fee-rule-detail__columns">
        <article className="fee-rule-detail__card" aria-label="Fee rule summary">
          <h2>Fee rule · version {version}</h2>
          <dl className="fee-rule-detail__facts">
            <div>
              <dt>Product</dt>
              <dd>{productLabel}</dd>
            </div>
            <div>
              <dt>Currency</dt>
              <dd>{currency}</dd>
            </div>
            <div>
              <dt>Flat component</dt>
              <dd>{money(flat)}</dd>
            </div>
            <div>
              <dt>Rate</dt>
              <dd>{rate(bps)}</dd>
            </div>
            <div>
              <dt>Tax component</dt>
              <dd>{vat == null || vat === '' ? 'Not configured' : rate(vat)}</dd>
            </div>
            <div>
              <dt>Effective from</dt>
              <dd>
                {typeof record.effectiveFrom === 'string' ? (
                  <FeeClocks instant={record.effectiveFrom} />
                ) : (
                  'Not supplied'
                )}
              </dd>
            </div>
            <div>
              <dt>Active flag</dt>
              <dd>
                {typeof record.isActive === 'boolean'
                  ? record.isActive
                    ? 'Active'
                    : 'Not active'
                  : 'Not supplied'}
              </dd>
            </div>
            <div>
              <dt>Effective window</dt>
              <dd>{windowLabel}</dd>
            </div>
          </dl>
          <details className="fee-rule-detail__diagnostics">
            <summary>Technical identifiers &amp; request context</summary>
            <p>
              Rule ID <code>{String(record.id)}</code> · Version {version}
            </p>
            <p>
              <a href={feeRef('rule', String(record.id))} target="_blank" rel="noreferrer">
                Open saved fee rule
              </a>
            </p>
            <StructuredKeyValueList data={record} />
          </details>
          <div className="fee-rule-detail__footer">
            <span>
              Read from the saved record · no request is sent until a proposal is submitted
            </span>
            <Button size="sm" disabled={!canPropose} onClick={onPropose}>
              Propose a governed change
            </Button>
          </div>
        </article>
        <aside className="fee-rule-detail__side" aria-label="Conversion and policy">
          <FeeConversionNote terms={record} />
          <aside aria-label="No policy invented" className="fee-rule-detail__side-card">
            <h3>No policy invented</h3>
            <div className="mn-cfg__warn">
              <strong>Recorded values only</strong>
              <span>
                Amounts and rates are read from the returned record. No default, sample or
                illustrative price is supplied by this screen, and an unconfigured value is not
                zero.
              </span>
            </div>
          </aside>
        </aside>
      </div>
    </section>
  );
};

/**
 * Rule-detail page for a saved commission or reward rule (approved P20/P21 composition).
 * Uses the same two-column layout as P15: recorded fields and diagnostics on the left,
 * "No estimated policy" side card on the right.
 */
const CommercialRuleDetailPage: React.FC<{
  title: string;
  lede: string;
  cardTitle: string;
  body: React.ReactNode;
  canPropose: boolean;
  onBack: () => void;
  onPropose: () => void;
}> = ({ title, lede, cardTitle, body, canPropose, onBack, onPropose }) => (
  <section className="fee-rule-detail" aria-label={title}>
    <p className="fee-rule-detail__crumb">Pricing / {title}</p>
    <div className="commercial-registry__heading">
      <div>
        <h1 className="mn-cfg__title">{title}</h1>
        <p className="fee-rule-detail__lede">{lede}</p>
      </div>
      <Button size="sm" onClick={onBack}>
        Back to rules
      </Button>
    </div>
    <div className="fee-rule-detail__columns">
      <article className="fee-rule-detail__card">
        <h2>{cardTitle}</h2>
        <div className="fee-rule-detail__terms">{body}</div>
        <div className="fee-rule-detail__footer">
          <span>Read from the saved record · no request is sent until a proposal is submitted</span>
          <Button size="sm" disabled={!canPropose} onClick={onPropose}>
            Propose a governed change
          </Button>
        </div>
      </article>
      <aside className="fee-rule-detail__side" aria-label="Policy boundaries">
        <aside aria-label="No estimated policy" className="fee-rule-detail__side-card">
          <h3>No estimated policy</h3>
          <div className="mn-cfg__note">
            <strong>Use recorded configuration only</strong>
            <span>
              Commission and reward values are not inferred from the fee example or a preview.
            </span>
          </div>
        </aside>
      </aside>
    </div>
  </section>
);

const ProfileRuleSummary: React.FC<{ code: string }> = ({ code }) => {
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'ok'; total: number } | { kind: 'error'; message: string }
  >({ kind: 'loading' });
  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    ApiClient.get(`/internal/limit-profiles/${encodeURIComponent(code)}/rules?page=1&limit=1`)
      .then((result) => {
        if (cancelled) return;
        const total = (result as { total?: unknown } | null)?.total;
        if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0)
          setState({ kind: 'ok', total });
        else setState({ kind: 'error', message: 'The rules registry returned no total.' });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState({
          kind: 'error',
          message: error instanceof Error ? error.message : 'Rules could not be read.',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);
  return (
    <section aria-label="Threshold rules on this profile" className="commercial-state">
      {state.kind === 'loading' && <p>Threshold rules: loading…</p>}
      {state.kind === 'ok' && (
        <p>
          Threshold rules on this profile: {state.total} (from the rules registry). Rules are
          changed only through a governed proposal.
        </p>
      )}
      {state.kind === 'error' && (
        <p role="alert">
          Threshold rules unavailable: {state.message} The count is not shown as zero.
        </p>
      )}
    </section>
  );
};

type ProfileDraft = {
  code: string;
  name: string;
  description: string;
  kind: string;
  status: string;
  configurationStatus: string;
  enabled: boolean;
};

const PROFILE_CODE_FORMAT = /^[A-Z0-9_]{3,80}$/;

const profileDraftOf = (record: DataRecord | null): ProfileDraft => ({
  code: typeof record?.code === 'string' ? record.code : '',
  name: typeof record?.name === 'string' ? record.name : '',
  description: typeof record?.description === 'string' ? record.description : '',
  kind: typeof record?.kind === 'string' ? record.kind : 'CUSTOMER',
  status: typeof record?.status === 'string' ? record.status : 'ACTIVE',
  // A new profile has no approved rules yet, so it starts NOT_CONFIGURED (the backend default).
  configurationStatus:
    typeof record?.configurationStatus === 'string' ? record.configurationStatus : 'NOT_CONFIGURED',
  enabled: typeof record?.enabled === 'boolean' ? record.enabled : true,
});

const PROFILE_FIELD_LABELS: Record<keyof ProfileDraft, string> = {
  code: 'Profile code',
  name: 'Profile name',
  description: 'Description',
  kind: 'Profile kind',
  status: 'Profile status',
  configurationStatus: 'Configuration status',
  enabled: 'Enabled',
};

const profileFieldText = (key: keyof ProfileDraft, value: ProfileDraft[keyof ProfileDraft]) => {
  if (key === 'enabled') return value ? 'Enabled' : 'Disabled';
  if (key === 'description') return value ? String(value) : 'None';
  // The backend stores codes upper-cased; show the value that will be saved.
  if (key === 'code') return String(value).trim().toUpperCase();
  return String(value);
};

export type LimitProfileSaveResult = {
  code: string;
  version: number;
  configurationStatus: string;
  mode: 'create' | 'modify';
};

/**
 * P16 verified-state boundary: configuring a limit profile is a direct
 * audited limit.modify write, so the saved banner may only state the code,
 * version and configuration status the server actually returned for this
 * profile — never values fabricated from the draft. The conditional
 * kind/status/configuration layouts are the editor's own enums; a record
 * carrying values outside them is not a verified baseline to edit.
 */
const PROFILE_KINDS = ['CUSTOMER', 'AGENT', 'SYSTEM', 'UNIVERSAL'];
const PROFILE_STATUSES = ['ACTIVE', 'DISABLED', 'DEPRECATED'];
const PROFILE_CONFIGURATION_STATUSES = ['NOT_CONFIGURED', 'CONFIGURED', 'DISABLED'];

const isProfileRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isProfileText = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
const isProfileVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

export function validLimitProfileRecord(
  value: unknown,
  expectedCode?: string,
): value is Record<string, unknown> {
  if (!isProfileRecord(value)) return false;
  return Boolean(
    typeof value.code === 'string' &&
    PROFILE_CODE_FORMAT.test(value.code) &&
    (!expectedCode || value.code === expectedCode) &&
    isProfileText(value.name) &&
    (value.description == null || isProfileText(value.description)) &&
    PROFILE_KINDS.includes(value.kind as string) &&
    PROFILE_STATUSES.includes(value.status as string) &&
    PROFILE_CONFIGURATION_STATUSES.includes(value.configurationStatus as string) &&
    typeof value.enabled === 'boolean' &&
    isProfileVersion(value.version),
  );
}

export function validLimitProfileSaveReceipt(
  value: unknown,
  expected: {
    code: string;
    mode: 'create' | 'modify';
    baselineVersion: number;
    submitted: {
      name: string;
      description: string | null;
      kind: string;
      status: string;
      enabled: boolean;
      configurationStatus: string;
    };
  },
): value is Record<string, unknown> {
  if (!isProfileRecord(value)) return false;
  if (
    value.code !== expected.code ||
    !isProfileVersion(value.version) ||
    (expected.mode === 'modify' && value.version <= expected.baselineVersion) ||
    !PROFILE_CONFIGURATION_STATUSES.includes(value.configurationStatus as string) ||
    value.configurationStatus !== expected.submitted.configurationStatus
  )
    return false;
  // Carried fields must echo the submitted profile; absent fields stay
  // absent rather than being read back from the draft.
  const echoes: Array<[string, unknown]> = [
    ['name', expected.submitted.name],
    ['description', expected.submitted.description],
    ['kind', expected.submitted.kind],
    ['status', expected.submitted.status],
    ['enabled', expected.submitted.enabled],
  ];
  return echoes.every(([field, submitted]) => !(field in value) || value[field] === submitted);
}

const LimitProfileEditorDrawer: React.FC<{
  mode: 'create' | 'modify';
  record: DataRecord | null;
  onClose: () => void;
  onSaved: (result: LimitProfileSaveResult) => void;
  /** 'page' renders the approved inline composition (P16); 'drawer' is the record-level surface. */
  presentation?: 'drawer' | 'page';
}> = ({ mode, record, onClose, onSaved, presentation = 'drawer' }) => {
  // The baseline is what the server last confirmed. The draft is what the operator is typing.
  // Changes are the fields where the draft differs from the baseline.
  const [baseline, setBaseline] = useState<ProfileDraft>(() => profileDraftOf(record));
  const [baselineVersion, setBaselineVersion] = useState<number>(Number(record?.version ?? 1));
  const [draft, setDraft] = useState<ProfileDraft>(() => profileDraftOf(record));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setConfirmDiscard(false);
  };

  const changed = (Object.keys(PROFILE_FIELD_LABELS) as (keyof ProfileDraft)[]).filter(
    (key) => draft[key] !== baseline[key],
  );
  const dirty = changed.length > 0;
  const codeError =
    mode === 'create' && draft.code && !PROFILE_CODE_FORMAT.test(draft.code.trim().toUpperCase())
      ? 'Use 3–80 capital letters, digits or underscores (A–Z, 0–9, _).'
      : '';
  const nameError = draft.name.trim() ? '' : 'Enter a profile name.';

  const requestClose = () => {
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (codeError || nameError) return;
    if (/[\x00-\x1f\x7f]/.test(draft.name) || /[\x00-\x1f\x7f]/.test(draft.description)) {
      setErr('Profile name and description must not contain control characters.');
      return;
    }
    if (mode === 'modify' && !validLimitProfileRecord(record, baseline.code)) {
      setErr(
        'This profile record could not be verified, so it was not saved. Close and reopen the profile before saving.',
      );
      return;
    }
    setBusy(true);
    setErr('');
    setNotice('');
    const targetCode = (mode === 'create' ? draft.code : baseline.code).trim().toUpperCase();
    try {
      const body = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        kind: draft.kind,
        status: draft.status,
        enabled: draft.enabled,
        configurationStatus: draft.configurationStatus,
      };
      const saved: unknown =
        mode === 'create'
          ? await ApiClient.post('/internal/limit-profiles', { code: targetCode, ...body })
          : await ApiClient.patch(`/internal/limit-profiles/${encodeURIComponent(targetCode)}`, {
              ...body,
              version: baselineVersion,
            });
      if (
        !validLimitProfileSaveReceipt(saved, {
          code: targetCode,
          mode,
          baselineVersion,
          submitted: body,
        })
      ) {
        setErr(
          'The save outcome could not be verified from the server response. Reopen the profile and check it before saving again.',
        );
        return;
      }
      onSaved({
        code: saved.code as string,
        version: saved.version as number,
        configurationStatus: saved.configurationStatus as string,
        mode,
      });
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status;
      if (status === 409 && mode === 'modify') {
        // Stale version: keep the draft, reload the server version, and ask for a fresh save.
        try {
          const fresh: unknown = await ApiClient.get(
            `/internal/limit-profiles/${encodeURIComponent(targetCode)}`,
          );
          if (
            !validLimitProfileRecord(fresh, targetCode) ||
            (fresh.version as number) <= baselineVersion
          )
            throw new Error('Unverified limit profile reload');
          const freshDraft = profileDraftOf(fresh as DataRecord);
          setBaseline(freshDraft);
          setBaselineVersion(fresh.version as number);
          setErr(
            `This profile changed after you opened it (now version ${String(
              fresh.version,
            )}). Your edits are kept below. Review the changes and save again.`,
          );
        } catch {
          setErr(
            'This profile changed after you opened it, and the current version could not be loaded. Your edits are kept. Close and reopen the profile before saving.',
          );
        }
      } else {
        setErr(error instanceof Error ? error.message : 'Could not save limit profile.');
      }
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'create' ? 'New limit profile' : `Edit ${baseline.code}`;
  const label = mode === 'create' ? 'Create limit profile' : 'Edit limit profile';

  const alertsAndNotices = (
    <>
      {err && (
        <div className="commercial-state commercial-state--error" role="alert">
          {err}
        </div>
      )}
      {notice && (
        <div className="commercial-state" role="status">
          {notice}
        </div>
      )}
    </>
  );

  const actualPolicyCard = (
    <section
      aria-label="Actual policy"
      className={presentation === 'page' ? 'fee-rule-detail__side-card' : 'commercial-state'}
    >
      <h3>Actual policy</h3>
      <dl className={presentation === 'page' ? 'fee-rule-detail__facts' : undefined}>
        <div>
          <dt>Function</dt>
          <dd>limit.modify authority, direct and audited</dd>
        </div>
        <div>
          <dt>Approval</dt>
          <dd>No checker for profile values. Threshold rules use maker and checker.</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>Save sends the version you opened. A stale version is refused and reloaded.</dd>
        </div>
        <div>
          <dt>Verification</dt>
          <dd>The saved profile is reopened from the server after save.</dd>
        </div>
      </dl>
    </section>
  );

  const separationCallout = (
    <aside
      aria-label="Separate configuration and assignment"
      className={presentation === 'page' ? 'mn-cfg__note' : 'commercial-state'}
    >
      <strong>Separate configuration and assignment</strong>
      <span>
        Saving a profile does not assign it to an Agent or change recorded usage. Threshold rules
        are not changed here; propose them with &ldquo;Propose limit rule&rdquo; so they go through
        maker and checker.
      </span>
    </aside>
  );

  const fieldsNode = (
    <>
      <label className="commercial-filter-field">
        Profile code
        <input
          aria-label="Limit profile code"
          value={draft.code}
          onChange={(e) => set('code', e.target.value)}
          disabled={mode === 'modify' || busy}
          required
          aria-invalid={codeError ? true : undefined}
        />
        {mode === 'modify' ? (
          <small>The code is fixed after creation.</small>
        ) : codeError ? (
          <small role="alert">{codeError}</small>
        ) : null}
      </label>
      <label className="commercial-filter-field">
        Profile name
        <input
          aria-label="Limit profile name"
          value={draft.name}
          onChange={(e) => set('name', e.target.value)}
          disabled={busy}
          required
          aria-invalid={nameError && draft.name !== '' ? true : undefined}
        />
        {nameError && draft.name === '' && <small>{nameError}</small>}
      </label>
      <label className="commercial-filter-field">
        Description
        <input
          aria-label="Limit profile description"
          value={draft.description}
          onChange={(e) => set('description', e.target.value)}
          disabled={busy}
        />
      </label>
      <label className="commercial-filter-field">
        Profile kind
        <select
          aria-label="Limit profile kind"
          value={draft.kind}
          onChange={(e) => set('kind', e.target.value)}
          disabled={busy}
        >
          <option value="CUSTOMER">CUSTOMER</option>
          <option value="AGENT">AGENT</option>
          <option value="SYSTEM">SYSTEM</option>
          <option value="UNIVERSAL">UNIVERSAL</option>
        </select>
      </label>
      <label className="commercial-filter-field">
        Profile status
        <select
          aria-label="Limit profile status"
          value={draft.status}
          onChange={(e) => set('status', e.target.value)}
          disabled={busy}
        >
          <option value="ACTIVE">ACTIVE</option>
          <option value="DISABLED">DISABLED</option>
          <option value="DEPRECATED">DEPRECATED</option>
        </select>
      </label>
      <label className="commercial-filter-field">
        Configuration status
        <select
          aria-label="Limit profile configuration status"
          value={draft.configurationStatus}
          onChange={(e) => set('configurationStatus', e.target.value)}
          disabled={busy}
        >
          <option value="NOT_CONFIGURED">NOT_CONFIGURED</option>
          <option value="CONFIGURED">CONFIGURED</option>
          <option value="DISABLED">DISABLED</option>
        </select>
        <small>
          Set CONFIGURED only when the profile&rsquo;s approved rules are complete. A new profile is
          NOT_CONFIGURED until then.
        </small>
      </label>
      <label className="commercial-filter-field">
        Enabled
        <select
          aria-label="Limit profile enabled"
          value={draft.enabled ? 'true' : 'false'}
          onChange={(e) => set('enabled', e.target.value === 'true')}
          disabled={busy}
        >
          <option value="true">Enabled</option>
          <option value="false">Disabled</option>
        </select>
      </label>
    </>
  );

  const reviewSection = (
    <section aria-label="Changes to save" className="limit-profile-page__review">
      <h3>{mode === 'create' ? 'Profile to create' : 'Changes to save'}</h3>
      {mode === 'create' && !draft.code && !draft.name ? (
        <p>Enter a code and name to review the new profile.</p>
      ) : mode === 'modify' && !dirty ? (
        <p>No unsaved changes. Version {baselineVersion}.</p>
      ) : (
        <ul>
          {(mode === 'create'
            ? (Object.keys(PROFILE_FIELD_LABELS) as (keyof ProfileDraft)[]).filter(
                (key) => draft[key] !== '' && draft[key] !== profileDraftOf(null)[key],
              )
            : changed
          ).map((key) => (
            <li key={key}>
              {mode === 'create' ? (
                <>
                  {PROFILE_FIELD_LABELS[key]}: {profileFieldText(key, draft[key])}
                </>
              ) : (
                <>
                  {PROFILE_FIELD_LABELS[key]}: {profileFieldText(key, baseline[key])} →{' '}
                  {profileFieldText(key, draft[key])}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {mode === 'modify' && dirty && (
        <p>
          Saving changes the profile from version {baselineVersion} to version {baselineVersion + 1}
          .
        </p>
      )}
      {confirmDiscard && (
        <div role="alert" className="commercial-state commercial-state--error">
          <p>You have unsaved changes. Discard them?</p>
          <Button size="sm" onClick={onClose}>
            Discard changes
          </Button>{' '}
          <Button size="sm" onClick={() => setConfirmDiscard(false)}>
            Keep editing
          </Button>
        </div>
      )}
    </section>
  );

  const submitButton = (
    <Button
      type="submit"
      size="sm"
      disabled={busy || Boolean(codeError) || Boolean(nameError) || (mode === 'modify' && !dirty)}
    >
      {busy ? 'Saving…' : mode === 'create' ? 'Create profile' : 'Save profile'}
    </Button>
  );

  if (presentation === 'page') {
    // Approved P16 composition: breadcrumb, H1 title, left editor card with separation callout
    // and review summary, right "Actual policy" card. No unsupported "Save preview" control.
    return (
      <section className="fee-rule-detail limit-profile-page" aria-label={label}>
        <p className="fee-rule-detail__crumb">Pricing / Configure a limit profile</p>
        <div className="commercial-registry__heading">
          <div>
            <h1 className="mn-cfg__title">Configure a limit profile</h1>
            <p className="fee-rule-detail__lede">
              Use configured monetary/count dimensions without inventing thresholds.
            </p>
          </div>
          <Button size="sm" onClick={requestClose}>
            Close
          </Button>
        </div>
        <div className="fee-rule-detail__columns">
          <form onSubmit={submit} className="fee-rule-detail__card limit-profile-page__form">
            <div className="limit-profile-page__head">
              <h2>Profile &amp; rule editor</h2>
              <span className="commercial-authoring__capability">{title}</span>
            </div>
            {alertsAndNotices}
            <div className="limit-profile-page__fields">{fieldsNode}</div>
            {separationCallout}
            {reviewSection}
            <footer className="fee-rule-detail__footer">
              <span>Direct audited profile write (limit.modify) · no save preview endpoint</span>
              {submitButton}
            </footer>
          </form>
          <aside className="fee-rule-detail__side" aria-label="Profile policy">
            {actualPolicyCard}
          </aside>
        </div>
      </section>
    );
  }

  return (
    <WorkspaceDrawer label={label} className="commercial-detail" onDismiss={requestClose}>
      <header className="commercial-detail__header">
        <div>
          <p className="commercial-kicker">LIMIT CATALOGUE</p>
          <h2>{title}</h2>
        </div>
        <Button size="sm" onClick={requestClose}>
          Close
        </Button>
      </header>
      <form onSubmit={submit} className="commercial-detail__body">
        {alertsAndNotices}
        {actualPolicyCard}
        {separationCallout}
        {fieldsNode}
        {reviewSection}
        <footer className="commercial-detail__footer">{submitButton}</footer>
      </form>
    </WorkspaceDrawer>
  );
};

const FeeResolutionPreview: React.FC = () => {
  const [productCode, setProductCode] = useState('WALLET_TRANSFER');
  const [customerClassCode, setCustomerClassCode] = useState('');
  const [agentClassId, setAgentClassId] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [at, setAt] = useState('');
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const resolve = async (event: React.FormEvent) => {
    event.preventDefault();
    const query = new URLSearchParams({ productCode: productCode.trim(), currency: 'NGN' });
    if (customerClassCode.trim()) query.set('customerClassCode', customerClassCode.trim());
    if (agentClassId.trim()) query.set('agentClassId', agentClassId.trim());
    if (institutionId.trim()) query.set('institutionId', institutionId.trim());

    setBusy(true);
    setError('');
    setResult(null);
    try {
      if (at) query.set('at', feeWallTimeToInstant(at, 'Africa/Lagos')!);
      const value = await ApiClient.get(`/internal/fee-rules/resolve?${query.toString()}`);
      if (
        !value ||
        typeof value !== 'object' ||
        !['RESOLVED', 'NOT_CONFIGURED', 'AMBIGUOUS'].includes(String((value as any).status))
      )
        throw new Error('Fee resolver returned an invalid response.');
      setResult(value as Record<string, unknown>);
    } catch (err: any) {
      setError(err?.message || 'Could not resolve fee configuration.');
    } finally {
      setBusy(false);
    }
  };
  const matched =
    result?.status === 'RESOLVED' && result.rule && typeof result.rule === 'object'
      ? (result.rule as Record<string, unknown>)
      : null;
  return (
    <form
      className="commercial-fee-preview"
      onSubmit={resolve}
      aria-label="Effective fee configuration preview"
    >
      <h3>Effective fee preview · NGN</h3>
      <p>
        Read-only evaluation. Priority wins first; tied priority is resolved by target specificity.
        Equal top matches fail closed as AMBIGUOUS.
      </p>
      <div className="commercial-fee-preview__fields">
        <label>
          Product code
          <input value={productCode} onChange={(e) => setProductCode(e.target.value)} required />
        </label>
        <label>
          Customer class code
          <input
            value={customerClassCode}
            onChange={(e) => setCustomerClassCode(e.target.value)}
            placeholder="Optional"
          />
        </label>
        <RecordPicker
          kind="agentClass"
          label="Agent class (optional)"
          value={agentClassId}
          onChange={(id) => setAgentClassId(id)}
        />
        <RecordPicker
          kind="institution"
          label="Institution (optional)"
          value={institutionId}
          onChange={(id) => setInstitutionId(id)}
        />
        <label>
          Evaluate at (Lagos · WAT)
          <input
            step="0.001"
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
        </label>
      </div>
      <Button size="sm" type="submit" disabled={busy || !productCode.trim()}>
        {busy ? 'Resolving…' : 'Preview effective fee'}
      </Button>
      {error && (
        <p role="alert" className="commercial-state--error">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="commercial-fee-preview__result">
          <strong>{String(result.status)}</strong>
          {typeof result.evaluatedAt === 'string' && (
            <p>
              Evaluated at <FeeClocks instant={result.evaluatedAt} />
            </p>
          )}
          {matched &&
            typeof matched.ruleId === 'string' &&
            RULE_ID.test(matched.ruleId) &&
            Number.isSafeInteger(matched.ruleVersion) && (
              <a href={feeRef('rule', matched.ruleId)} target="_blank" rel="noreferrer">
                Open matched rule · v{String(matched.ruleVersion)}
              </a>
            )}
          <details>
            <summary>Resolver details</summary>
            <StructuredKeyValueList data={result as DataRecord} />
          </details>
        </div>
      )}
    </form>
  );
};

export const CommercialRulesScreen: React.FC<{
  initialTab?: Tab;
  onOpenProfileAssignments?: (code: string) => void;
}> = (props) => {
  const principal = useAuthStore((state) => state.principal);
  const key = JSON.stringify([
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.audience,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <CommercialRulesWorkspace key={key} {...props} />;
};
const CommercialRulesWorkspace: React.FC<{
  initialTab?: Tab;
  onOpenProfileAssignments?: (code: string) => void;
}> = ({ initialTab, onOpenProfileAssignments }) => {
  const { principal } = useAuthStore();
  // Bumped after the proposal panel applies an approved change so the reward registry reloads and
  // stops contradicting the "rule saved" notice with a pre-application page.
  const [rewardRegistryToken, setRewardRegistryToken] = useState(0);
  const availableTabs = TAB_ORDER.filter((candidate) =>
    principal?.scopes.includes(TAB_FUNCTIONS[candidate]),
  );
  const [tab, setTab] = useState<Tab>(() =>
    initialTab && availableTabs.includes(initialTab) ? initialTab : (availableTabs[0] ?? 'fees'),
  );
  // Arena 15: kept at workspace level so the tracking panel and the authoring drawer can both use
  // it. A proposal is only a request; the registry below still shows only applied rules.
  const [ruleDetailOpen, setRuleDetailOpen] = useState(false);
  const [editorPageOpen, setEditorPageOpen] = useState(false);
  const subpageOpen = ruleDetailOpen || editorPageOpen;
  const [lastRewardProposal, setLastRewardProposal] = useState<{
    approvalId: string;
    status: string;
  } | null>(null);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  useEffect(() => {
    if (initialTab && availableTabs.includes(initialTab)) setTab(initialTab);
    else if (!availableTabs.includes(tab) && availableTabs[0]) setTab(availableTabs[0]);
  }, [initialTab]);
  if (!availableTabs.length)
    return (
      <div className="commercial-workspace">
        <div className="commercial-state commercial-state--error" role="alert">
          This screen requires at least one matching read function: <code>fee_rule.view</code>,{' '}
          <code>commission_rule.view</code>, <code>reward_rule.view</code>,{' '}
          <code>product.view</code>, or <code>limit.view</code>.
        </div>
      </div>
    );
  return (
    <div className="mn-operational commercial-workspace">
      {/* Saved rule pages (P15/P20/P21) and editor pages (P16–P19) render their own heading; parent chrome is omitted, not hidden. */}
      {!subpageOpen && (
        <div className="mn-cfg">
          <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
            <span>Pricing</span>
            <span className="mn-cfg__crumb-sep" aria-hidden="true">
              /
            </span>
            <span>{TAB_TITLES[tab]}</span>
          </nav>
          <div>
            <h1 className="mn-cfg__title">{TAB_TITLES[tab]}</h1>
            <p className="mn-cfg__lede">{TAB_LEDE[tab]}</p>
          </div>
        </div>
      )}
      {!subpageOpen &&
        (principal?.scopes ?? []).some((scope) =>
          [
            'fee_rule.modify',
            'fee_rule.create',
            'commission_rule.modify',
            'commission_rule.create',
            'reward_rule.modify',
            'reward_rule.create',
            'product.modify',
            'limit.modify',
          ].includes(scope),
        ) && (
          <CommercialApplyPanel
            scopes={principal?.scopes ?? []}
            readOnly={principal?.readOnlyPrincipal === true}
            currentPrincipalId={principal?.principalId}
            onApplied={() => setRewardRegistryToken((token) => token + 1)}
          />
        )}
      {!editorPageOpen && (
        <div className="commercial-tabs" role="tablist" aria-label="Commercial registries">
          {availableTabs.map((candidate) => (
            <button
              key={candidate}
              type="button"
              role="tab"
              id={`commercial-tab-${candidate}`}
              aria-controls="commercial-panel"
              aria-selected={tab === candidate}
              tabIndex={tab === candidate ? 0 : -1}
              ref={(element) => {
                tabRefs.current[candidate] = element;
              }}
              onKeyDown={(event) => {
                const index = availableTabs.indexOf(candidate);
                let next = index;
                if (event.key === 'ArrowRight') next = (index + 1) % availableTabs.length;
                else if (event.key === 'ArrowLeft')
                  next = (index - 1 + availableTabs.length) % availableTabs.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = availableTabs.length - 1;
                else return;
                event.preventDefault();
                setTab(availableTabs[next]);
                tabRefs.current[availableTabs[next]]?.focus();
              }}
              onClick={() => setTab(candidate)}
            >
              {TAB_LABELS[candidate]}
            </button>
          ))}
        </div>
      )}
      <div className={subpageOpen ? 'mn-cfg__columns mn-cfg__columns--single' : 'mn-cfg__columns'}>
        <div className="mn-cfg__main">
          <div
            id="commercial-panel"
            role="tabpanel"
            aria-labelledby={`commercial-tab-${tab}`}
            className="commercial-panel"
          >
            {tab === 'preview' ? (
              <CommercialPreviewPanel key="preview" />
            ) : tab === 'limits' ? (
              <div key="limits" className="commercial-sections">
                <RegistrySection
                  title="Limit profiles"
                  endpoint="/internal/limit-profiles"
                  columns={PROFILE_COLUMNS}
                  profileProposal
                  onOpenProfileAssignments={onOpenProfileAssignments}
                  onEditorPageChange={setEditorPageOpen}
                  description="Profile configuration and availability. Profiles are not assignments. Profile create/edit is a direct limit.modify action (audited); limit rule changes remain governed by maker-checker approval."
                />
                {!editorPageOpen && (
                  <RegistrySection
                    title="Limit rules"
                    endpoint="/internal/limit-rules"
                    columns={LIMIT_RULE_COLUMNS}
                    description="Configured thresholds by profile, product, direction, channel, currency and dimension. Rules are not current usage."
                    precedence="The baseline enforcement orders matching rules by highest priority, then oldest creation first, and evaluates all applicable thresholds. Priority does not make another matching threshold disappear."
                    authoringDomain="limits"
                  />
                )}
              </div>
            ) : tab === 'assignments' ? (
              <RegistrySection
                key="assignments"
                title="Limit assignments"
                endpoint="/internal/limit-assignments"
                columns={ASSIGNMENT_COLUMNS}
                description="Inspect which profile is assigned to a global or targeted subject. Identifiers are shown as stored; this registry does not resolve a subject’s current limits."
                precedence="Of matching active assignments in the effective window, the highest precedence wins, then the latest effective start, then the latest creation time. Subject type alone does not determine precedence."
              />
            ) : (
              <div key={tab} className="commercial-sections">
                {tab === 'rewards' && !subpageOpen && (
                  <RewardProposalPanel
                    receipt={lastRewardProposal}
                    onReceiptDismissed={() => setLastRewardProposal(null)}
                    onApplied={() => setRewardRegistryToken((token) => token + 1)}
                  />
                )}
                <RegistrySection
                  title={TAB_LABELS[tab]}
                  endpoint={ENDPOINTS[tab]}
                  columns={COLUMNS[tab]}
                  description={TAB_DESCRIPTION[tab]}
                  precedence={PRECEDENCE[tab]}
                  onRewardRequested={setLastRewardProposal}
                  onRuleDetailChange={setRuleDetailOpen}
                  onEditorPageChange={setEditorPageOpen}
                  refreshToken={tab === 'rewards' ? rewardRegistryToken : undefined}
                  authoringDomain={
                    tab === 'fees' ||
                    tab === 'commissions' ||
                    tab === 'rewards' ||
                    tab === 'products'
                      ? tab
                      : undefined
                  }
                />
              </div>
            )}
          </div>
        </div>
        {/*
          Approved frames P01/P02 — the right-hand column. It answers the question a registry table
          cannot: if I change something, what actually happens, and how long does it take? The three
          facts are identical in every frame because the governance is identical in every domain.
        */}
        {!subpageOpen && (
          <aside className="mn-cfg__aside" aria-label="Configuration workflow">
            <section className="mn-cfg__aside-card">
              <h3 className="mn-cfg__aside-title">Configuration workflow</h3>
              <dl className="mn-cfg__facts">
                <div className="mn-cfg__fact">
                  <dt>Registry</dt>
                  <dd>Read-only source remains read-only</dd>
                </div>
                <div className="mn-cfg__fact">
                  <dt>Proposals</dt>
                  <dd>Separate governed surface</dd>
                </div>
                <div className="mn-cfg__fact">
                  <dt>Effect</dt>
                  <dd>Only after independent approval and application</dd>
                </div>
              </dl>
            </section>
            <section className="mn-cfg__aside-card">
              <div className="mn-cfg__warn">
                <strong>No policy invented</strong>
                <span>
                  Amounts and rates are read from the returned record. No default, sample or
                  illustrative price is supplied by this screen, and unconfigured is not zero.
                </span>
              </div>
            </section>
          </aside>
        )}
      </div>
      <p className="commercial-footnote">
        Amounts are displayed in the returned currency's minor units; rates remain in basis points.
        Effective dates and active flags are distinct from a live transaction decision.
      </p>
    </div>
  );
};
