import { LIMIT_WORDS } from '../../components/approval-words';
import { bandWords, type Band } from './pricing-wizard';
import { extractRecords } from '../../components/StructuredData';
import { CodeSelect } from '../../components/CodeSelect';
import { shortReference } from '../../utils/short-reference';
import { RecordNumber } from '../../components/RecordNumber';
import React, { useEffect, useRef, useState } from 'react';
import { CommercialApplyPanel } from './CommercialApplyPanel';
import { LimitWizard } from './LimitWizard';
import { PricingWizard } from './PricingWizard';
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
import { lagosDate, lagosDateTime } from '../../utils/display-time';
import { RecordPicker } from '../../components/RecordPicker';
import { plainWords } from '../../utils/plain-words';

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
  preview: 'Test a payment',
  fees: 'Fees',
  commissions: 'Commissions',
  rewards: 'Rewards',
  products: 'Products',
  limits: 'Limits',
  assignments: 'Who has which limit',
};
const TAB_TITLES: Record<Tab, string> = {
  preview: 'Test a payment',
  fees: 'Fees',
  commissions: 'Commissions',
  rewards: 'Rewards',
  products: 'Products',
  limits: 'Limits',
  assignments: 'Who has which limit',
};
const TAB_LEDE: Record<Tab, string> = {
  preview: 'See which fee, commission or limit a payment would get. Nothing is charged here.',
  fees: 'What customers and agents pay for each service.',
  commissions: 'What agents and partners earn on each service.',
  rewards: 'Cashback and bonuses customers can earn.',
  products: 'The services MonieNaija offers.',
  limits: 'The most a customer or agent can send, receive or hold.',
  assignments: 'Which customers, agents and classes each limit applies to.',
};
const TAB_ORDER: Tab[] = [
  'fees',
  'commissions',
  'rewards',
  'products',
  'limits',
  'assignments',
  'preview',
];
const TAB_DESCRIPTION: Record<CommercialTab, string> = {
  fees: 'A change takes effect after a second person approves it.',
  commissions: 'A change takes effect after a second person approves it.',
  rewards: 'A change takes effect after a second person approves it.',
  products: 'Open a product to see its settings.',
};
const PRECEDENCE: Partial<Record<CommercialTab, string>> = {
  fees: 'If two rules match, the one with the higher priority is used.',
  commissions: 'If two rules match, the one with the higher priority is used.',
  rewards: 'If two rules match, the one with the higher priority is used.',
};
const words = (value: unknown) =>
  typeof value === 'string' && value ? plainWords(value) : value === null ? 'Any' : '—';
const yesNo = (value: unknown) => (value === true ? 'Yes' : value === false ? 'No' : '—');
const WINDOW_COLUMNS: StructuredColumn[] = [
  { key: 'effectiveFrom', label: 'Starts', render: (value) => lagosDate(value as string) },
  {
    key: 'effectiveTo',
    label: 'Ends',
    render: (value) => (value === null ? 'No end date' : lagosDate(value as string)),
  },
  { key: 'windowStatus', label: 'Now' },
];
const PRIORITY_COLUMN = { key: 'priority', label: 'Priority' };
const COLUMNS: Record<CommercialTab, StructuredColumn[]> = {
  fees: [
    { key: 'productCode', label: 'Service', render: words },
    {
      key: 'flatFeeMinor',
      label: 'Fee',
      render: (value, row) =>
        Array.isArray(row.amountBands)
          ? 'By amount'
          : [
              value ? commissionAmount(value, row.currency) : '',
              row.percentageBps ? commissionRate(row.percentageBps) : '',
            ]
              .filter(Boolean)
              .join(' + ') || 'Free',
    },
    { key: 'vatBps', label: 'VAT', render: (value) => commissionRate(value) },
    { key: 'customerClassCode', label: 'Customer class', render: words },
    { key: 'isActive', label: 'Active', render: yesNo },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
  ],
  commissions: [
    { key: 'productName', label: 'Service' },
    { key: 'recipientType', label: 'Who earns it', render: commissionLabel },
    { key: 'commissionTerms', label: 'Amount' },
    { key: 'calculationBasis', label: 'Worked out on', render: commissionLabel },
    { key: 'isActive', label: 'Active', render: yesNo },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
  ],
  rewards: [
    { key: 'productCode', label: 'Service', render: words },
    { key: 'beneficiaryType', label: 'Who gets it', render: words },
    { key: 'rewardType', label: 'Reward', render: words },
    { key: 'calculationModel', label: 'How it works', render: words },
    { key: 'isActive', label: 'Active', render: yesNo },
    PRIORITY_COLUMN,
    ...WINDOW_COLUMNS,
  ],
  products: [
    { key: 'name', label: 'Service' },
    { key: 'domain', label: 'For', render: words },
    { key: 'status', label: 'Status', render: words },
    { key: 'enabled', label: 'Switched on', render: yesNo },
    { key: 'configurationStatus', label: 'Set up', render: words },
  ],
};
const ENDPOINTS: Record<CommercialTab, string> = {
  fees: '/internal/fee-rules',
  commissions: '/internal/commission-rules',
  rewards: '/internal/reward-rules',
  products: '/internal/products',
};
const PROFILE_COLUMNS: StructuredColumn[] = [
  { key: 'name', label: 'Set of limits' },
  { key: 'kind', label: 'For', render: words },
  { key: 'status', label: 'Status', render: words },
  { key: 'configurationStatus', label: 'Set up', render: words },
];
const LIMIT_RULE_COLUMNS: StructuredColumn[] = [
  { key: 'limitProfileCode', label: 'Set of limits', render: words },
  { key: 'product', label: 'Service', render: words },
  {
    key: 'dimension',
    label: 'What is limited',
    render: (value) => LIMIT_WORDS[String(value)] ?? words(value),
  },
  {
    key: 'limitValueMinor',
    label: 'Most allowed',
    render: (value, row) =>
      typeof value === 'string'
        ? commissionAmount(value, row.currency)
        : typeof row.limitValueCount === 'number'
          ? `${row.limitValueCount} times`
          : '—',
  },
  { key: 'direction', label: 'Money in or out', render: words },
  { key: 'isActive', label: 'Active', render: yesNo },
  ...WINDOW_COLUMNS,
];
const ASSIGNMENT_COLUMNS: StructuredColumn[] = [
  { key: 'limitProfileCode', label: 'Set of limits', render: words },
  { key: 'subjectType', label: 'Applies to', render: words },
  { key: 'segmentCode', label: 'Class', render: words },
  { key: 'isActive', label: 'Active', render: yesNo },
  ...WINDOW_COLUMNS,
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
          verifyError: 'This request is not in the history.',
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
        verifyError: 'We could not check the status of your request.',
      });
    }
  };
  const subpageProposalTitle = (domain: AuthoringDomain | undefined, mode: 'create' | 'modify') =>
    domain === 'products'
      ? mode === 'create'
        ? 'New service'
        : 'Change to a service'
      : mode === 'create'
        ? 'New commission'
        : 'Change to a commission';
  const subpageNextStep = (status: string) => {
    if (status === 'REQUESTED')
      return 'Next: a finance controller decides. Nothing has changed yet.';
    if (status === 'APPROVED')
      return 'Next: someone puts the approved change into use. Nothing has changed yet.';
    if (status === 'CONSUMED') return 'This change is in use.';
    if (status === 'REJECTED') return 'This request was refused. Nothing changed.';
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
      if (!parsed) throw new Error(`${title} could not be read.`);
      if (id === requestId.current) {
        setLoadedAt(Date.now());
        setData(parsed);
      }
    } catch (err) {
      if (id === requestId.current) {
        setError(
          err && typeof err === 'object' && 'status' in err && err.status === 403
            ? `Your role cannot see ${title.toLowerCase()}.`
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
  const startsHere = authoringDomain ?? (profileProposal ? ('limits' as const) : null);
  const canStart = startsHere
    ? authoringActions({
        domain: startsHere,
        mode: 'create',
        scopes: principal?.scopes ?? [],
        readOnlyPrincipal: principal?.readOnlyPrincipal === true,
      })[0]?.entitled === true
    : true;
  const closeSimple = () => {
    setAuthoring(null);
    void load();
  };
  // New fees, commissions and limits use the short step-by-step forms.
  if (authoring?.mode === 'create' && (drawerDomain === 'fees' || drawerDomain === 'commissions'))
    return (
      <PricingWizard
        kind={drawerDomain}
        onClose={closeSimple}
        onSent={() => setLastFeeProposal(null)}
      />
    );
  if (authoring?.mode === 'create' && drawerDomain === 'limits')
    return <LimitWizard onClose={closeSimple} onSent={() => undefined} />;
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
        {authoringDomain === 'commissions' ? (
          <>
            <h3>Commission · version{String(selected.version)}</h3>
            <p data-testid="commission-rule-identity">
              Number <code>{String(selected.id)}</code>
            </p>
            <CommissionTerms terms={selected} />
            <CommissionBoundary />
            <aside aria-label="No estimated policy" className="commercial-state">
              <strong>No estimated policy.</strong> These are the saved amounts.
            </aside>
            <a href={commissionRef('rule', String(selected.id))} target="_blank" rel="noreferrer">
              Open saved commission rule
            </a>
          </>
        ) : authoringDomain === 'rewards' ? (
          <>
            <p>
              Saved reward rule · v{String(selected.version)}
              {typeof selected.productName === 'string' && selected.productName ? null : (
                <> · this service is no longer in the list, so it is shown as it was saved</>
              )}
            </p>
            <p data-testid="reward-rule-identity">
              Number <code>{String(selected.id)}</code>
            </p>
            <RewardTerms terms={selected} productName={selected.productName as string | null} />
            <RewardWindowTerms terms={selected} />
            <RewardBoundary />
            <aside aria-label="No estimated policy" className="commercial-state">
              <strong>No estimated policy.</strong> These are the saved amounts.
            </aside>
          </>
        ) : (
          <dl className="mn-saved-facts">
            {columns.map((column) => (
              <div key={column.key}>
                <dt>{column.label}</dt>
                <dd>
                  {column.render
                    ? column.render(selected[column.key], selected)
                    : String(selected[column.key] ?? '—')}
                </dd>
              </div>
            ))}
            {typeof selected.updatedAt === 'string' ? (
              <div>
                <dt>Last changed</dt>
                <dd>{lagosDateTime(selected.updatedAt)}</dd>
              </div>
            ) : null}
          </dl>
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
        ? `Commission · version ${String(selected.version ?? '?')}`
        : `Saved reward rule · v${String(selected.version ?? '?')}`;
    const detailContent =
      authoringDomain === 'commissions' ? (
        <>
          <CommissionTerms terms={selected} />
          <details className="fee-rule-detail__diagnostics">
            <summary>More details</summary>
            <p data-testid="commission-rule-identity">
              Number <code>{String(selected.id)}</code> · Version {String(selected.version ?? '?')}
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
              This service is no longer in the list, so it is shown as it was saved.
            </p>
          )}
          <RewardTerms terms={selected} productName={selected.productName as string | null} />
          <RewardWindowTerms terms={selected} />
          <details className="fee-rule-detail__diagnostics">
            <summary>More details</summary>
            <p data-testid="reward-rule-identity">
              Number <code>{String(selected.id)}</code> · Version {String(selected.version ?? '?')}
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
            onPropose={() =>
              // A fee by amount is changed with the step-by-step form, which can show its ranges.
              setAuthoring(
                Array.isArray(selected.amountBands)
                  ? { mode: 'create', record: null }
                  : { mode: 'modify', record: selected },
              )
            }
          />
        ) : (
          <CommercialRuleDetailPage
            title={authoringDomain === 'commissions' ? 'Commission' : 'Reward'}
            lede="What is saved now."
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
          <h2 id={headingId}>{title}</h2>
          <p>{description}</p>
          {precedence && <p className="commercial-precedence">{precedence}</p>}
          {!canStart && (
            <p className="mn-hint-box" role="note">
              Your role can look here but cannot start a change. To allow it, tick the box for it on
              the role under Staff, then Staff roles.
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
              return (
                <>
                  <Button
                    size="sm"
                    disabled={!action?.entitled}
                    title={action?.unavailableReason ?? undefined}
                    aria-label={
                      authoringDomain === 'fees'
                        ? 'Create fee rule'
                        : `Ask for a new ${contract.resource.toLowerCase()}`
                    }
                    onClick={() => setAuthoring({ mode: 'create', record: null })}
                  >
                    {authoringDomain === 'fees'
                      ? 'New fee'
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
              aria-label="Set an amount"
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
              Set limits
            </Button>
          )}
          {canModifyLimitProfiles && (
            <Button
              size="sm"
              aria-label="Make a set of limits"
              onClick={() => setProfileEditor({ mode: 'create', record: null })}
            >
              New set of limits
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
        <div className="commercial-state" role="status" aria-label="Limits saved">
          <p>
            {profileResult.mode === 'create' ? 'Created' : 'Saved'} {plainWords(profileResult.code)}{' '}
            (version {profileResult.version}). Set up:{' '}
            {plainWords(profileResult.configurationStatus)}. The amounts have not changed.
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
                  throw new Error('We could not open the saved limits to check them.');
                setSelected(fresh as DataRecord);
              } catch (error) {
                setError(
                  error instanceof Error ? error.message : 'The saved limits could not be opened.',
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
          Your last request:{' '}
          <a href={feeRef('proposal', lastFeeProposal)} target="_blank" rel="noreferrer">
            Open the request
          </a>
        </p>
      )}
      {lastSubpageProposal && (
        <div
          className="commercial-state"
          role="status"
          aria-label="Your request"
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
              {plainWords(lastSubpageProposal.verifiedStatus) ??
                plainWords(lastSubpageProposal.status)}
            </StatusBadge>
          </p>
          <p>
            {lastSubpageProposal.verifying
              ? 'Checking the history…'
              : lastSubpageProposal.verifyError
                ? `${lastSubpageProposal.verifyError} ${subpageNextStep(lastSubpageProposal.verifiedStatus ?? lastSubpageProposal.status)}`
                : lastSubpageProposal.verifiedStatus
                  ? `Confirmed in change history${lastSubpageProposal.requestedAt ? ` · requested ${lastSubpageProposal.requestedAt}` : ''}. ${subpageNextStep(lastSubpageProposal.verifiedStatus)}`
                  : `This cannot be confirmed yet. ${subpageNextStep(lastSubpageProposal.status)}`}
          </p>
          <p>
            {authoringDomain === 'commissions' && (
              <>
                <a
                  href={commissionRef('proposal', lastSubpageProposal.approvalId)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open the request
                </a>{' '}
              </>
            )}
            <Button
              size="sm"
              aria-label="Copy the request number"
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
            <summary>More details</summary>
            <dl>
              <div>
                <dt>Approval reference</dt>
                <dd>
                  <code>{<RecordNumber value={lastSubpageProposal.approvalId} />}</code>
                </dd>
              </div>
              <div>
                <dt>Change</dt>
                <dd>
                  <code>{plainWords(lastSubpageProposal.actionType)}</code>
                </dd>
              </div>
              <div>
                <dt>Resource type</dt>
                <dd>{plainWords(lastSubpageProposal.resourceType)}</dd>
              </div>
              <div>
                <dt>Number</dt>
                <dd>
                  <code>
                    {shortReference(lastSubpageProposal.resourceId) || 'Not assigned yet'}
                  </code>
                </dd>
              </div>
            </dl>
          </details>
        </div>
      )}
      <details className="commercial-more">
        <summary>More filters</summary>
        <form
          className="commercial-filters"
          aria-label={`Filter ${title}`}
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters(draftFilters);
          }}
        >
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
                      placeholder="Exact code"
                      title={
                        label === 'Number'
                          ? 'The number on the record'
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
      </details>
      <div className="commercial-registry__toolbar">
        <label className="commercial-search">
          Find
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
            placeholder={isProfiles ? 'Code or name' : 'Service or class'}
          />
        </label>
        {hasWindow && (
          <label className="commercial-filter-field">
            When
            <select
              aria-label={`When ${title} apply`}
              value={windowFilter}
              onChange={(event) => {
                setWindowFilter(event.target.value);
                setSelected(null);
              }}
            >
              <option value="">Any time</option>
              {WINDOW_STATES.map((state) => (
                <option key={state}>{plainWords(state)}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && (
        <div className="commercial-state commercial-state--error" role="alert">
          {error} Press Refresh to try again.
        </div>
      )}
      {loading ? (
        <div className="commercial-state" role="status">
          Loading {title.toLowerCase()}…
        </div>
      ) : (
        data && (
          <>
            <div className="commercial-registry__summary" role="status">
              {data.total === null
                ? `${data.rows.length} found`
                : `${data.total} found · Page ${data.page} of ${Math.max(1, data.totalPages ?? 0)}`}
              {(search || windowFilter) && ` · ${rows.length} matching on this page`}
            </div>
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
                windowFilter || search || filterQuery
                  ? 'Nothing matches. Clear the search to see everything.'
                  : `No ${title.toLowerCase()} have been set up yet.`
              }
            />
            {data.total !== null && (
              <div className="commercial-registry__pager" aria-label={`${title} pagination`}>
                <span />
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
      {endpoint === '/internal/fee-rules' && (
        <details className="commercial-more">
          <summary>Check which fee applies</summary>
          <FeeResolutionPreview />
        </details>
      )}
      {selected && (
        <WorkspaceDrawer
          label={`${title} record details`}
          className="commercial-detail"
          onDismiss={() => setSelected(null)}
        >
          <header className="commercial-detail__header">
            <div>
              <h2>{title}</h2>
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
                Change this
              </Button>
            </footer>
          )}
          {canModifyLimitProfiles && (
            <footer className="commercial-detail__footer">
              <Button
                size="sm"
                onClick={() => setProfileEditor({ mode: 'modify', record: selected })}
              >
                Change this set of limits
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
    else parts.push(`${kobo} kobo.`);
  }
  if (bps != null && String(bps) !== '' && /^\d+$/.test(String(bps))) {
    const b = Number(bps);
    parts.push(`${(b / 100).toFixed(2)}%`);
  }
  if (parts.length === 0) return null;
  return (
    <section aria-label="Exact amounts" className="fee-rule-detail__side-card">
      <h3>Exact amounts</h3>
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
        ? plainWords(record.productCode)
        : 'Not set';
  const money = (v: unknown) =>
    v == null || v === ''
      ? 'Not set up'
      : (minorToNaira(v as string | number, currency) ?? 'Amount is not correct');
  const rate = (v: unknown) =>
    v == null || v === ''
      ? 'Not set up'
      : (basisPointsToPercent(v as string | number) ?? 'Percentage is not correct');
  const windowLabel = windowState(record, loadedAt);
  const version = record.version == null ? '?' : String(record.version);
  const bands = Array.isArray(record.amountBands) ? (record.amountBands as Band[]) : null;
  return (
    <section className="fee-rule-detail" aria-label="Details">
      <p className="fee-rule-detail__crumb">Pricing / Fees</p>
      <div className="commercial-registry__heading">
        <div>
          <h1 className="mn-cfg__title">{productLabel}</h1>
          <p className="fee-rule-detail__lede">What people pay for this service now.</p>
        </div>
        <Button size="sm" onClick={onBack}>
          Back to fees
        </Button>
      </div>
      {lastProposalId && (
        <p>
          Your last request:{' '}
          <a href={feeRef('proposal', lastProposalId)} target="_blank" rel="noreferrer">
            Open the request
          </a>
        </p>
      )}
      <article className="fee-rule-detail__card" aria-label="Fee">
        <h2>Fee</h2>
        <dl className="fee-rule-detail__facts">
          {bands ? (
            <div>
              <dt>Fee by amount</dt>
              <dd>
                {bandWords(bands).map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </dd>
            </div>
          ) : (
            <>
              <div>
                <dt>Fixed fee</dt>
                <dd>{money(flat)}</dd>
              </div>
              <div>
                <dt>Percentage</dt>
                <dd>{rate(bps)}</dd>
              </div>
              {record.minimumFeeMinor != null && (
                <div>
                  <dt>Smallest fee</dt>
                  <dd>{money(record.minimumFeeMinor)}</dd>
                </div>
              )}
              {record.maximumFeeMinor != null && (
                <div>
                  <dt>Biggest fee</dt>
                  <dd>{money(record.maximumFeeMinor)}</dd>
                </div>
              )}
            </>
          )}
          <div>
            <dt>VAT on the fee</dt>
            <dd>{vat == null || vat === '' ? 'None' : rate(vat)}</dd>
          </div>
          <div>
            <dt>Who pays it</dt>
            <dd>
              {typeof record.customerClassCode === 'string' && record.customerClassCode
                ? plainWords(record.customerClassCode)
                : 'Everyone'}
            </dd>
          </div>
          <div>
            <dt>Starts</dt>
            <dd>
              {typeof record.effectiveFrom === 'string'
                ? lagosDateTime(record.effectiveFrom)
                : 'Not set'}
            </dd>
          </div>
          <div>
            <dt>Now</dt>
            <dd>{record.isActive === false ? 'Switched off' : windowLabel}</dd>
          </div>
        </dl>
        <details className="fee-rule-detail__diagnostics">
          <summary>More details</summary>
          <p>
            Number <RecordNumber value={String(record.id)} /> · Version {version}
          </p>
          <StructuredKeyValueList data={record} />
        </details>
        <div className="fee-rule-detail__footer">
          <span>A change needs approval.</span>
          <Button size="sm" disabled={!canPropose} onClick={onPropose}>
            Ask for a change
          </Button>
        </div>
      </article>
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
        Back
      </Button>
    </div>
    <div className="fee-rule-detail__columns">
      <article className="fee-rule-detail__card">
        <h2>{cardTitle}</h2>
        <div className="fee-rule-detail__terms">{body}</div>
        <div className="fee-rule-detail__footer">
          <span>This is what is saved now</span>
          <Button size="sm" disabled={!canPropose} onClick={onPropose}>
            Ask for a change
          </Button>
        </div>
      </article>
    </div>
  </section>
);

const ProfileRuleSummary: React.FC<{ code: string }> = ({ code }) => {
  const [rows, setRows] = useState<DataRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    ApiClient.get(`/internal/limit-profiles/${encodeURIComponent(code)}/rules?page=1&limit=100`)
      .then((result) => {
        if (live) setRows(extractRecords(result).filter((row) => row.isActive !== false));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [code]);
  const services = [...new Set((rows ?? []).map((row) => String(row.product)))];
  return (
    <section aria-label="Amounts in this set" className="commercial-state">
      <h3>Amounts in this set</h3>
      {failed ? (
        <p role="alert">The amounts could not be loaded.</p>
      ) : rows === null ? (
        <p>Loading…</p>
      ) : rows.length === 0 ? (
        <p>No amounts yet. Use Set limits to add them.</p>
      ) : (
        services.map((service) => (
          <dl key={service} className="commercial-preview__kv">
            <div>
              <dt>
                <strong>{plainWords(service)}</strong>
              </dt>
              <dd />
            </div>
            {(rows ?? [])
              .filter((row) => String(row.product) === service)
              .map((row) => (
                <div key={String(row.id)}>
                  <dt>{LIMIT_WORDS[String(row.dimension)] ?? plainWords(String(row.dimension))}</dt>
                  <dd>
                    {typeof row.limitValueMinor === 'string'
                      ? commissionAmount(row.limitValueMinor, row.currency)
                      : typeof row.limitValueCount === 'number'
                        ? `${row.limitValueCount} times`
                        : 'No limit'}
                  </dd>
                </div>
              ))}
          </dl>
        ))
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
  configurationStatus: 'Is it set up',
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
        setErr('We could not confirm it was saved. Open it again and check.');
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
            throw new Error('We could not load the latest limits');
          const freshDraft = profileDraftOf(fresh as DataRecord);
          setBaseline(freshDraft);
          setBaselineVersion(fresh.version as number);
          setErr(
            `Someone changed this after you opened it (now version ${String(
              fresh.version,
            )}). What you typed is kept below. Check it and save again.`,
          );
        } catch {
          setErr(
            'Someone changed this after you opened it. What you typed is kept. Close it and open it again before you save.',
          );
        }
      } else {
        setErr(error instanceof Error ? error.message : 'It could not be saved.');
      }
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'create' ? 'New set of limits' : `Edit ${baseline.code}`;
  const label = mode === 'create' ? 'Make a set of limits' : 'Change this set of limits';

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
          <dd>Saved straight away and written in the activity log</dd>
        </div>
        <div>
          <dt>Approval</dt>
          <dd>This page does not need approval. Changing the amounts does.</dd>
        </div>
        <div>
          <dt>Version</dt>
          <dd>
            If someone else changes it first, your save is refused and you see the latest one.
          </dd>
        </div>
        <div>
          <dt>Verification</dt>
          <dd>It opens again after you save, so you can check it.</dd>
        </div>
      </dl>
    </section>
  );

  const separationCallout = (
    <aside
      aria-label="This does not give the limits to anyone"
      className={presentation === 'page' ? 'mn-cfg__note' : 'commercial-state'}
    >
      <strong>This does not give the limits to anyone</strong>
      <span>
        Saving this does not give it to anyone. To change the amounts, use &ldquo;Set limits&rdquo;
        under Class of service. That needs approval.
      </span>
    </aside>
  );

  const fieldsNode = (
    <>
      <label className="commercial-filter-field">
        Profile code
        <input
          aria-label="Set of limits"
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
          aria-label="Name of the limits"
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
          aria-label="What it is for"
          value={draft.description}
          onChange={(e) => set('description', e.target.value)}
          disabled={busy}
        />
      </label>
      <label className="commercial-filter-field">
        Profile kind
        <select
          aria-label="Who the limits are for"
          value={draft.kind}
          onChange={(e) => set('kind', e.target.value)}
          disabled={busy}
        >
          <option value="CUSTOMER">Customer</option>
          <option value="AGENT">Agent</option>
          <option value="SYSTEM">System</option>
          <option value="UNIVERSAL">Everyone</option>
        </select>
      </label>
      <label className="commercial-filter-field">
        Profile status
        <select
          aria-label="Status of the limits"
          value={draft.status}
          onChange={(e) => set('status', e.target.value)}
          disabled={busy}
        >
          <option value="ACTIVE">Active</option>
          <option value="DISABLED">Off</option>
          <option value="DEPRECATED">No longer used</option>
        </select>
      </label>
      <label className="commercial-filter-field">
        Is it set up
        <select
          aria-label="Is it ready to use?"
          value={draft.configurationStatus}
          onChange={(e) => set('configurationStatus', e.target.value)}
          disabled={busy}
        >
          <option value="NOT_CONFIGURED">Not ready</option>
          <option value="CONFIGURED">Ready</option>
          <option value="DISABLED">Off</option>
        </select>
        <small>Choose Ready only when all the amounts have been approved.</small>
      </label>
      <label className="commercial-filter-field">
        Enabled
        <select
          aria-label="Switched on"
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
        <p>Nothing to save. Version {baselineVersion}.</p>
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
          This changes version {baselineVersion} to version {baselineVersion + 1}.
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
        <p className="fee-rule-detail__crumb">Pricing / Name a set of limits</p>
        <div className="commercial-registry__heading">
          <div>
            <h1 className="mn-cfg__title">Name a set of limits</h1>
            <p className="fee-rule-detail__lede">
              Choose what it is called and who it is for. The amounts are set separately.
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
              <span>Saved straight away and written in the activity log</span>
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
          <p className="commercial-kicker">LIMITS</p>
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
        throw new Error('The fee could not be read.');
      setResult(value as Record<string, unknown>);
    } catch (err: any) {
      setError(err?.message || 'The fee could not be worked out.');
    } finally {
      setBusy(false);
    }
  };
  const matched =
    result?.status === 'RESOLVED' && result.rule && typeof result.rule === 'object'
      ? (result.rule as Record<string, unknown>)
      : null;
  return (
    <form className="commercial-fee-preview" onSubmit={resolve} aria-label="Which fee applies">
      <div className="commercial-fee-preview__fields">
        <CodeSelect kind="service" label="Service" value={productCode} onChange={setProductCode} />
        <CodeSelect
          kind="customerClass"
          label="Customer class"
          value={customerClassCode}
          onChange={setCustomerClassCode}
          emptyLabel="Any customer"
        />
      </div>
      <Button size="sm" type="submit" disabled={busy || !productCode.trim()}>
        {busy ? 'Checking…' : 'Show the fee'}
      </Button>
      {error && (
        <p role="alert" className="commercial-state--error">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="commercial-fee-preview__result">
          {matched ? (
            <dl className="commercial-preview__kv">
              <div>
                <dt>Fixed fee</dt>
                <dd>{commissionAmount(matched.flatFeeMinor ?? '0', 'NGN')}</dd>
              </div>
              <div>
                <dt>Percentage</dt>
                <dd>{basisPointsToPercent((matched.percentageBps as number) ?? 0) ?? '0%'}</dd>
              </div>
              <div>
                <dt>VAT on the fee</dt>
                <dd>{basisPointsToPercent((matched.vatBps as number) ?? 0) ?? '0%'}</dd>
              </div>
            </dl>
          ) : (
            <p>
              {result.status === 'AMBIGUOUS'
                ? 'Two fees clash, so neither is used. Give one of them a higher priority.'
                : 'No fee is set for this service and class.'}
            </p>
          )}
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
          This screen requires at least one matching read function: <code>see fees</code>,{' '}
          <code>see commissions</code>, <code>see rewards</code>, <code>see products</code>, or{' '}
          <code>see limits</code>.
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
        <div className="commercial-tabs" role="tablist" aria-label="Pricing pages">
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
      <div className={'mn-cfg__columns mn-cfg__columns--single'}>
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
                  title="Sets of limits"
                  endpoint="/internal/limit-profiles"
                  columns={PROFILE_COLUMNS}
                  profileProposal
                  onOpenProfileAssignments={onOpenProfileAssignments}
                  onEditorPageChange={setEditorPageOpen}
                  description="Give a set of limits to a class, a customer or an agent."
                />
                {!editorPageOpen && (
                  <RegistrySection
                    title="Limit rules"
                    endpoint="/internal/limit-rules"
                    columns={LIMIT_RULE_COLUMNS}
                    description="The actual amounts in each profile."
                    precedence="Every matching limit is checked, so the lowest one decides."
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
                description="Who has which limits."
                precedence="If more than one applies, the one with the higher priority is used."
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
      </div>
    </div>
  );
};
