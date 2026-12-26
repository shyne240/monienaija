import { RecordNumber } from '../../components/RecordNumber';
import './operational-surfaces.css';
import { shortReference } from '../../utils/short-reference';
import { CodeSelect } from '../../components/CodeSelect';
import { plainWords } from '../../utils/plain-words';
import './limit-assignment.css';
import React, { useEffect, useId, useRef, useState } from 'react';
import {
  StructuredRecordTable,
  type DataRecord,
  type StructuredColumn,
} from '../../components/StructuredData';
import { PageHeader, ScrollRegion } from '../../design-system/primitives';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { parseDiagnostics, type DiagnosticsResult } from './limit-diagnostics-contract';
import { lagosDateTime } from '../../utils/display-time';
import { formatFinancialAmount } from '../../utils/financial-display';
import { RecordPicker } from '../../components/RecordPicker';

interface UsageFilters {
  limitProfileCode: string;
  principalType: string;
  principalId: string;
  product: string;
  dimension: string;
  currency: string;
  windowKey: string;
  windowType: string;
  windowFrom: string;
  windowTo: string;
}

interface ReservationFilters extends Omit<UsageFilters, 'windowType' | 'windowFrom' | 'windowTo'> {
  status: string;
  idempotencyKey: string;
  correlationId: string;
  reservedFrom: string;
  reservedTo: string;
  stale: string;
}

interface AgentClassSummaryOption {
  id: string;
  code: string;
  name: string;
  isActive?: boolean;
}

/** Who a set of limits was given to, in words. */
function limitHolder(row: {
  subjectType?: string;
  subjectId?: string | null;
  subjectName?: string | null;
  segmentCode?: string | null;
}): string {
  if (row.subjectType === 'GLOBAL') return 'Every customer';
  if (row.segmentCode) return `${plainWords(row.segmentCode)} customers`;
  if (row.subjectName)
    return `${row.subjectName} (${(plainWords(row.subjectType) ?? '').toLowerCase()})`;
  return `${plainWords(row.subjectType)} ${shortReference(row.subjectId) || 'not recorded'}`;
}
const PAGE_SIZE = 20;
const USAGE_COLUMNS: StructuredColumn[] = [
  { key: 'principalType', label: 'Who' },
  { key: 'principalId', label: 'Their number' },
  { key: 'limitProfileCode', label: 'Set of limits' },
  { key: 'product', label: 'Service' },
  { key: 'dimension', label: 'Kind of limit' },
  { key: 'usedAmountMinor', label: 'Used' },
  { key: 'reservedAmountMinor', label: 'On hold' },
  { key: 'usedCount', label: 'Times used' },
  { key: 'reservedCount', label: 'Times on hold' },
];
const RESERVATION_COLUMNS: StructuredColumn[] = [
  { key: 'status', label: 'Status' },
  { key: 'principalType', label: 'Who' },
  { key: 'principalId', label: 'Their number' },
  { key: 'limitProfileCode', label: 'Set of limits' },
  { key: 'product', label: 'Service' },
  { key: 'amountMinor', label: 'Amount' },
  { key: 'reservedAt', label: 'On hold since' },
  { key: 'age', label: 'How long' },
  { key: 'stale', label: 'Old' },
];
/** The same figures in the words and money people read; nothing is worked out again. */
const readableLimitRow = (row: DataRecord): DataRecord => {
  const money = (value: unknown) =>
    typeof value === 'string' && /^\d+$/.test(value)
      ? formatFinancialAmount(value, String(row.currency ?? 'NGN'))
      : 'Not recorded';
  const seconds = Number(row.ageSeconds);
  return {
    ...row,
    principalType: plainWords(String(row.principalType ?? '')),
    principalId: shortReference(String(row.principalId ?? '')),
    limitProfileCode: plainWords(String(row.limitProfileCode ?? '')),
    product: plainWords(String(row.product ?? '')),
    dimension: plainWords(String(row.dimension ?? '')),
    status: plainWords(String(row.status ?? '')),
    usedAmountMinor: money(row.usedAmountMinor),
    reservedAmountMinor: money(row.reservedAmountMinor),
    amountMinor: money(row.amountMinor),
    reservedAt: typeof row.reservedAt === 'string' ? lagosDateTime(row.reservedAt) : 'Not recorded',
    age: Number.isFinite(seconds)
      ? seconds < 3600
        ? `${Math.max(0, Math.round(seconds / 60))} minutes`
        : `${Math.round(seconds / 360) / 10} ${seconds < 5400 && Math.round(seconds / 360) === 10 ? 'hour' : 'hours'}`
      : 'Not recorded',
    stale: row.stale ? 'Yes' : 'No',
  };
};
const WHO_OPTIONS = [
  ['CUSTOMER', 'A customer'],
  ['AGENT', 'An agent'],
  ['AGENT_CLASS', 'An agent class'],
  ['SEGMENT', 'A customer class'],
  ['GLOBAL', 'Everyone together'],
];
const LIMIT_WHO_KIND: Record<string, 'customer' | 'agent' | 'agentClass' | undefined> = {
  CUSTOMER: 'customer',
  AGENT: 'agent',
  AGENT_CLASS: 'agentClass',
};
const INITIAL_USAGE_FILTERS: UsageFilters = {
  limitProfileCode: '',
  principalType: '',
  principalId: '',
  product: '',
  dimension: '',
  currency: '',
  windowKey: '',
  windowType: '',
  windowFrom: '',
  windowTo: '',
};
const INITIAL_RESERVATION_FILTERS: ReservationFilters = {
  limitProfileCode: '',
  principalType: '',
  principalId: '',
  product: '',
  dimension: '',
  currency: '',
  windowKey: '',
  status: '',
  idempotencyKey: '',
  correlationId: '',
  reservedFrom: '',
  reservedTo: '',
  stale: '',
};

function buildQuery(filters: object, page: number): string {
  const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
  Object.entries(filters).forEach(([key, value]) => {
    if (typeof value !== 'string') return;
    const cleaned = value.trim();
    if (cleaned) query.set(key, cleaned);
  });
  return query.toString();
}

const validAssignment = (row: any): boolean =>
  row &&
  typeof row.id === 'string' &&
  Boolean(row.id.trim()) &&
  typeof row.subjectType === 'string' &&
  Boolean(row.subjectType.trim()) &&
  typeof row.limitProfileCode === 'string' &&
  Boolean(row.limitProfileCode.trim()) &&
  typeof row.isActive === 'boolean';
const validReceipt = (
  row: any,
  subjectType: string,
  subjectId: string | null,
  code: string,
  segmentCode: string | null = null,
): boolean =>
  validAssignment(row) &&
  row.subjectType === subjectType &&
  (subjectId === null ? row.subjectId == null : row.subjectId === subjectId) &&
  (segmentCode === null ? true : row.segmentCode === segmentCode) &&
  row.limitProfileCode === code &&
  Number.isSafeInteger(row.version) &&
  row.version > 0;
function hasValidSubjectTarget(assignment: any): boolean {
  if (!assignment || typeof assignment.subjectType !== 'string') return false;
  if (assignment.subjectType === 'GLOBAL') return true;
  if (assignment.subjectType === 'SEGMENT') {
    return typeof assignment.segmentCode === 'string' && Boolean(assignment.segmentCode.trim());
  }
  return typeof assignment.subjectId === 'string' && Boolean(assignment.subjectId.trim());
}
type AssignmentFilters = {
  subjectType: string;
  subjectId: string;
  limitProfileCode: string;
  isActive: string;
};
function matchingAssignment(row: any, filters: AssignmentFilters): boolean {
  if (
    !validAssignment(row) ||
    (row.subjectId != null && typeof row.subjectId !== 'string') ||
    (row.segmentCode != null && typeof row.segmentCode !== 'string') ||
    (row.effectiveFrom != null &&
      (typeof row.effectiveFrom !== 'string' || !Number.isFinite(Date.parse(row.effectiveFrom))))
  )
    return false;
  return (
    (!filters.subjectType.trim() || row.subjectType === filters.subjectType.trim().toUpperCase()) &&
    (!filters.subjectId.trim() ||
      (typeof row.subjectId === 'string' &&
        row.subjectId.toLowerCase() === filters.subjectId.trim().toLowerCase())) &&
    (!filters.limitProfileCode.trim() ||
      row.limitProfileCode === filters.limitProfileCode.trim().toUpperCase()) &&
    (!filters.isActive.trim() || row.isActive === (filters.isActive.trim() === 'true'))
  );
}
function validAssignmentPage(response: any, rows: any[], page: number): boolean {
  return (
    response.page === page &&
    response.limit === PAGE_SIZE &&
    Number.isSafeInteger(response.total) &&
    response.total >= 0 &&
    response.totalPages === Math.ceil(response.total / PAGE_SIZE) &&
    typeof response.hasNextPage === 'boolean' &&
    response.hasNextPage === page < response.totalPages &&
    rows.length <= PAGE_SIZE &&
    rows.length <= response.total
  );
}

interface LimitScreenProps {
  initialCustomerId?: string;
  /** Seeds the assignment profile filter when opened from a limit profile row. */
  initialProfileCode?: string;
  onBackToCustomer?: () => void;
  onLimitGuardChange?: (guarded: boolean, busy: boolean) => void;
}
export const LimitAssignmentScreen: React.FC<LimitScreenProps> = (props) => {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    props.initialCustomerId,
    props.initialProfileCode,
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
  return <LimitAssignmentWorkspace key={key} {...props} />;
};
const LimitAssignmentWorkspace: React.FC<LimitScreenProps> = ({
  initialCustomerId,
  initialProfileCode,
  onBackToCustomer,
  onLimitGuardChange,
}) => {
  const { principal } = useAuthStore();
  const instanceId = useId().replace(/:/g, '');
  const generations = useRef({
    assignments: 0,
    usage: 0,
    reservations: 0,
    classes: 0,
    assign: 0,
    classAssign: 0,
    policyAssign: 0,
    toggle: 0,
  });
  useEffect(
    () => () => {
      for (const key of Object.keys(generations.current) as Array<keyof typeof generations.current>)
        generations.current[key]++;
    },
    [],
  );
  const hasFn = (code: string) => principal?.scopes.includes(code) ?? false;
  const canReadAssignments = hasFn('limit.view');
  const canAssignAgent = hasFn('agent.assign_limit');
  const canModifyLimits = hasFn('limit.modify');
  const canViewAgentClasses = hasFn('agent.view');
  const canAccessScreen = canReadAssignments || canAssignAgent || canModifyLimits;
  const canViewDiagnostics = canReadAssignments;
  const canWrite = !principal?.readOnlyPrincipal;
  const canMutateAnyRow = canWrite && (canAssignAgent || canModifyLimits);

  const [assignments, setAssignments] = useState<any[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const selectedAssignment = assignments.find((row) => row.id === selectedAssignmentId) ?? null;
  const [assignmentsSearched, setAssignmentsSearched] = useState(false);
  const [assignmentPage, setAssignmentPage] = useState<{
    page: number;
    total: number;
    totalPages: number;
  } | null>(null);
  const [appliedAssignmentFilters, setAppliedAssignmentFilters] = useState({
    subjectType: '',
    subjectId: '',
    limitProfileCode: '',
    isActive: '',
  });
  const [assignBusy, setAssignBusy] = useState(false);
  const [classAssignBusy, setClassAssignBusy] = useState(false);
  const [policyAssignBusy, setPolicyAssignBusy] = useState(false);
  const [loading, setLoading] = useState(canReadAssignments);
  const [error, setError] = useState('');
  const [assignmentFilters, setAssignmentFilters] = useState({
    subjectType: '',
    subjectId: '',
    limitProfileCode: initialProfileCode ?? '',
    isActive: '',
  });
  const [agentId, setAgentId] = useState('');
  const [profileCode, setProfileCode] = useState('');
  const [agentClassId, setAgentClassId] = useState('');
  const [classProfileCode, setClassProfileCode] = useState('');
  const [policySubjectType, setPolicySubjectType] = useState<'CUSTOMER' | 'SEGMENT' | 'GLOBAL'>(
    'SEGMENT',
  );
  const [policyCustomerId, setPolicyCustomerId] = useState('');
  const [policySegmentCode, setPolicySegmentCode] = useState('');
  const [policyProfileCode, setPolicyProfileCode] = useState('');
  const [policyPrecedence, setPolicyPrecedence] = useState('');
  const [policyEffectiveFrom, setPolicyEffectiveFrom] = useState('');
  const [policyEffectiveTo, setPolicyEffectiveTo] = useState('');
  const [policyResult, setPolicyResult] = useState('');
  const [policyResultErr, setPolicyResultErr] = useState('');
  const [classOptions, setClassOptions] = useState<AgentClassSummaryOption[]>([]);
  const [classOptionsLoading, setClassOptionsLoading] = useState(false);
  const [classResult, setClassResult] = useState('');
  const [classResultErr, setClassResultErr] = useState('');
  const [toggleBusyId, setToggleBusyId] = useState<string | null>(null);
  const [toggleMessage, setToggleMessage] = useState('');
  const [toggleError, setToggleError] = useState('');
  const [result, setResult] = useState('');
  const [resultErr, setResultErr] = useState('');
  const [usageFilters, setUsageFilters] = useState<UsageFilters>(() =>
    initialCustomerId
      ? { ...INITIAL_USAGE_FILTERS, principalType: 'CUSTOMER', principalId: initialCustomerId }
      : INITIAL_USAGE_FILTERS,
  );
  const [reservationFilters, setReservationFilters] = useState<ReservationFilters>(() =>
    initialCustomerId
      ? {
          ...INITIAL_RESERVATION_FILTERS,
          principalType: 'CUSTOMER',
          principalId: initialCustomerId,
        }
      : INITIAL_RESERVATION_FILTERS,
  );
  const [usageResult, setUsageResult] = useState<DiagnosticsResult | null>(null);
  const [reservationResult, setReservationResult] = useState<DiagnosticsResult | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [reservationLoading, setReservationLoading] = useState(false);
  const [usageError, setUsageError] = useState('');
  const [reservationError, setReservationError] = useState('');
  const [uncertainAssignment, setUncertainAssignment] = useState<{
    subjectType: string;
    subjectId: string;
    code: string;
  } | null>(null);
  const [reviewReady, setReviewReady] = useState(false);
  const mutationInFlight = useRef(false);
  const mutationBusy = assignBusy || classAssignBusy || policyAssignBusy || Boolean(toggleBusyId);
  const draftGuard = Boolean(
    agentId.trim() ||
    profileCode.trim() ||
    agentClassId.trim() ||
    classProfileCode.trim() ||
    policyCustomerId.trim() ||
    policySegmentCode.trim() ||
    policyProfileCode.trim(),
  );
  const guarded = mutationBusy || Boolean(uncertainAssignment) || draftGuard;
  useEffect(() => {
    onLimitGuardChange?.(guarded, mutationBusy);
  }, [onLimitGuardChange, guarded, mutationBusy]);
  useEffect(() => () => onLimitGuardChange?.(false, false), [onLimitGuardChange]);
  useEffect(() => {
    if (!guarded) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [guarded]);
  const lockOutcome = (target: { subjectType: string; subjectId: string; code: string }) => {
    generations.current.assignments++;
    setSelectedAssignmentId(null);
    setLoading(false);
    setAssignments([]);
    setAssignmentsSearched(false);
    setAssignmentPage(null);
    setUncertainAssignment(target);
    setReviewReady(false);
  };

  const fetchAssignments = async (
    overrideFilters?: typeof assignmentFilters,
    requestedPage = 1,
  ) => {
    if (!canReadAssignments) {
      setLoading(false);
      return;
    }
    const generation = ++generations.current.assignments;
    setSelectedAssignmentId(null);
    setAssignments([]);
    setAssignmentsSearched(false);
    setAssignmentPage(null);
    const activeFilters = overrideFilters ?? assignmentFilters;
    setAppliedAssignmentFilters(activeFilters);
    setLoading(true);
    setError('');
    try {
      let endpoint: string;
      if (initialCustomerId) {
        endpoint = `/internal/limit-assignments/customer/${encodeURIComponent(initialCustomerId)}${requestedPage > 1 ? `?page=${requestedPage}` : ''}`;
      } else {
        const query = new URLSearchParams();
        if (requestedPage > 1) query.set('page', String(requestedPage));
        Object.entries(activeFilters).forEach(([key, value]) => {
          if (value.trim()) query.set(key, value.trim());
        });
        const qs = query.toString();
        endpoint = qs ? `/internal/limit-assignments?${qs}` : '/internal/limit-assignments';
      }
      const response: any = await ApiClient.get(endpoint);
      if (generation !== generations.current.assignments) return;
      const rows = Array.isArray(response) ? response : (response?.data ?? response?.items);
      const applied = initialCustomerId
        ? {
            subjectType: 'CUSTOMER',
            subjectId: initialCustomerId,
            limitProfileCode: '',
            isActive: '',
          }
        : activeFilters;
      if (
        !Array.isArray(rows) ||
        !rows.every((row: any) => matchingAssignment(row, applied)) ||
        new Set(rows.map((row: any) => row.id)).size !== rows.length
      )
        throw new Error('The limits could not be read.');
      const hasPageInfo =
        response &&
        !Array.isArray(response) &&
        ['page', 'limit', 'total', 'totalPages', 'hasNextPage'].some(
          (key) => response[key] !== undefined,
        );
      if (
        (hasPageInfo && !validAssignmentPage(response, rows, requestedPage)) ||
        (!hasPageInfo && requestedPage !== 1)
      )
        throw new Error('The limits could not be read.');
      setAssignments(rows);
      setAssignmentsSearched(true);
      if (!uncertainAssignment) setToggleError('');
      setAssignmentPage(
        hasPageInfo
          ? { page: response.page, total: response.total, totalPages: response.totalPages }
          : null,
      );
    } catch (err: any) {
      if (generation === generations.current.assignments)
        setError(err?.message || 'Failed to load limit assignments');
    } finally {
      if (generation === generations.current.assignments) setLoading(false);
    }
  };

  const reviewAssignment = async () => {
    if (!canReadAssignments || !uncertainAssignment || mutationInFlight.current || loading) return;
    const target = uncertainAssignment;
    setSelectedAssignmentId(null);
    const generation = ++generations.current.assignments;
    setReviewReady(false);
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({
        subjectType: target.subjectType,
        subjectId: target.subjectId,
        limitProfileCode: target.code,
      });
      const response: any = await ApiClient.get(`/internal/limit-assignments?${query.toString()}`);
      if (generation !== generations.current.assignments) return;
      const rows = response?.data;
      if (
        !Array.isArray(rows) ||
        !rows.every((row: any) =>
          validReceipt(row, target.subjectType, target.subjectId, target.code),
        ) ||
        new Set(rows.map((row: any) => row.id)).size !== rows.length ||
        !validAssignmentPage(response, rows, 1)
      )
        throw new Error('Assignment review response could not be verified.');
      setAssignments(rows);
      setAssignmentsSearched(true);
      const filters = {
        subjectType: target.subjectType,
        subjectId: target.subjectId,
        limitProfileCode: target.code,
        isActive: '',
      };
      setAssignmentFilters(filters);
      setAppliedAssignmentFilters(filters);
      setAssignmentPage({
        page: response.page,
        total: response.total,
        totalPages: response.totalPages,
      });
      setReviewReady(true);
    } catch (err: any) {
      if (generation === generations.current.assignments)
        setError(err?.message || 'Assignment review failed.');
    } finally {
      if (generation === generations.current.assignments) setLoading(false);
    }
  };

  useEffect(() => {
    if (canReadAssignments) void fetchAssignments();
    else setLoading(false);
  }, [canReadAssignments, initialCustomerId]);

  const loadUsages = async (page = 1) => {
    if (!canViewDiagnostics) return;
    const generation = ++generations.current.usage;
    setUsageLoading(true);
    setUsageError('');
    setUsageResult(null);
    try {
      const query = buildQuery(usageFilters, page);
      const response = await ApiClient.get<DiagnosticsResult>(`/internal/limit-usages?${query}`);
      if (generation !== generations.current.usage) return;
      const parsed = parseDiagnostics(response, 'usage', page, usageFilters);
      if (!parsed) throw new Error('The limits could not be read.');
      setUsageResult(parsed);
    } catch (err: any) {
      if (generation === generations.current.usage)
        setUsageError(err?.message || 'The figures could not be loaded');
    } finally {
      if (generation === generations.current.usage) setUsageLoading(false);
    }
  };

  const loadReservations = async (page = 1) => {
    if (!canViewDiagnostics) return;
    const generation = ++generations.current.reservations;
    setReservationLoading(true);
    setReservationError('');
    setReservationResult(null);
    try {
      const query = buildQuery(reservationFilters, page);
      const response = await ApiClient.get<DiagnosticsResult>(
        `/internal/limit-reservations?${query}`,
      );
      if (generation !== generations.current.reservations) return;
      const parsed = parseDiagnostics(response, 'reservation', page, reservationFilters);
      if (!parsed) throw new Error('The limits could not be read.');
      setReservationResult(parsed);
    } catch (err: any) {
      if (generation === generations.current.reservations)
        setReservationError(err?.message || 'The money on hold could not be loaded');
    } finally {
      if (generation === generations.current.reservations) setReservationLoading(false);
    }
  };

  const loadAgentClassesCatalog = async () => {
    if (!canViewAgentClasses || classOptionsLoading) return;
    const generation = ++generations.current.classes;
    setClassOptions([]);
    setClassOptionsLoading(true);
    setClassResultErr('');
    try {
      const res: any = await ApiClient.get('/internal/agents/classes');
      if (generation !== generations.current.classes) return;
      const rows = Array.isArray(res) ? res : res?.data;
      if (
        !Array.isArray(rows) ||
        rows.some(
          (row: any) =>
            !row ||
            typeof row.id !== 'string' ||
            typeof row.name !== 'string' ||
            typeof row.code !== 'string',
        )
      )
        throw new Error('The agent classes could not be read.');
      setClassOptions(rows);
    } catch (err: any) {
      if (generation === generations.current.classes)
        setClassResultErr(err?.message || 'Failed to load Agent classes');
    } finally {
      if (generation === generations.current.classes) setClassOptionsLoading(false);
    }
  };

  const handleAssign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canWrite ||
      !canAssignAgent ||
      mutationBusy ||
      mutationInFlight.current ||
      uncertainAssignment
    )
      return;
    setResult('');
    setResultErr('');
    if (!agentId.trim() || !profileCode.trim()) {
      setResultErr('Choose an agent and a set of limits');
      return;
    }
    const normalizedCode = profileCode.trim().toUpperCase();
    const subjectId = agentId.trim();
    const assignmentReadGeneration = generations.current.assignments;
    const generation = ++generations.current.assign;
    mutationInFlight.current = true;
    setAssignBusy(true);
    try {
      const receipt = await ApiClient.post('/internal/limit-assignments', {
        limitProfileCode: normalizedCode,
        subjectType: 'AGENT',
        subjectId,
      });
      if (generation !== generations.current.assign) return;
      if (
        !validReceipt(receipt, 'AGENT', subjectId, normalizedCode) ||
        (receipt as any).isActive !== true ||
        (receipt as any).version !== 1
      )
        throw new Error('We could not confirm it. Refresh and check.');
      setResult(
        canReadAssignments
          ? `Assigned profile ${plainWords(normalizedCode)} to agent ${agentId.trim()}`
          : `${plainWords(normalizedCode)} now applies to agent ${agentId.trim()}.`,
      );
      setAgentId('');
      setProfileCode('');
      if (canReadAssignments && assignmentReadGeneration === generations.current.assignments) {
        void fetchAssignments();
      }
    } catch (err: any) {
      if (generation === generations.current.assign) {
        lockOutcome({ subjectType: 'AGENT', subjectId, code: normalizedCode });
        setResultErr(
          `We could not confirm it. Refresh and check before you try again. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      mutationInFlight.current = false;
      if (generation === generations.current.assign) setAssignBusy(false);
    }
  };

  const handleAssignAgentClass = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canWrite ||
      !canModifyLimits ||
      mutationBusy ||
      mutationInFlight.current ||
      uncertainAssignment
    )
      return;
    setClassResult('');
    setClassResultErr('');
    if (!agentClassId.trim() || !classProfileCode.trim()) {
      setClassResultErr('Choose a class and a set of limits.');
      return;
    }
    const normalizedCode = classProfileCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(normalizedCode)) {
      setClassResultErr('Choose a set of limits first.');
      return;
    }
    const subjectId = agentClassId.trim();
    const assignmentReadGeneration = generations.current.assignments;
    const generation = ++generations.current.classAssign;
    mutationInFlight.current = true;
    setClassAssignBusy(true);
    try {
      const receipt = await ApiClient.post('/internal/limit-assignments', {
        limitProfileCode: normalizedCode,
        subjectType: 'AGENT_CLASS',
        subjectId,
      });
      if (generation !== generations.current.classAssign) return;
      if (
        !validReceipt(receipt, 'AGENT_CLASS', subjectId, normalizedCode) ||
        (receipt as any).isActive !== true ||
        (receipt as any).version !== 1
      )
        throw new Error('We could not confirm it. Refresh and check.');
      setClassResult(
        canReadAssignments
          ? `Assigned profile ${plainWords(normalizedCode)} to Agent Class ${agentClassId.trim()}`
          : `${plainWords(normalizedCode)} now applies to agent class ${agentClassId.trim()}.`,
      );
      setAgentClassId('');
      setClassProfileCode('');
      if (canReadAssignments && assignmentReadGeneration === generations.current.assignments) {
        void fetchAssignments();
      }
    } catch (err: any) {
      if (generation === generations.current.classAssign) {
        lockOutcome({ subjectType: 'AGENT_CLASS', subjectId, code: normalizedCode });
        setClassResultErr(
          `We could not confirm it. Refresh and check before you try again. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      mutationInFlight.current = false;
      if (generation === generations.current.classAssign) setClassAssignBusy(false);
    }
  };

  const handleAssignPolicySubject = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canWrite ||
      !canModifyLimits ||
      mutationBusy ||
      mutationInFlight.current ||
      uncertainAssignment
    )
      return;
    setPolicyResult('');
    setPolicyResultErr('');
    const normalizedCode = policyProfileCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(normalizedCode)) {
      setPolicyResultErr('Choose a set of limits first.');
      return;
    }
    const subjectId = policySubjectType === 'CUSTOMER' ? policyCustomerId.trim() : null;
    const segmentCode =
      policySubjectType === 'SEGMENT' ? policySegmentCode.trim().toUpperCase() : null;
    if (policySubjectType === 'CUSTOMER' && !subjectId) {
      setPolicyResultErr('Choose a customer first.');
      return;
    }
    if (
      policySubjectType === 'SEGMENT' &&
      (!segmentCode || !/^[A-Z0-9_]{3,80}$/.test(segmentCode))
    ) {
      setPolicyResultErr('Choose a customer class first.');
      return;
    }
    const parsedPrecedence = policyPrecedence.trim()
      ? Number.parseInt(policyPrecedence.trim(), 10)
      : undefined;
    if (parsedPrecedence !== undefined && !Number.isSafeInteger(parsedPrecedence)) {
      setPolicyResultErr('Priority must be a whole number.');
      return;
    }
    const assignmentReadGeneration = generations.current.assignments;
    const generation = ++generations.current.policyAssign;
    mutationInFlight.current = true;
    setPolicyAssignBusy(true);
    try {
      const payload: Record<string, unknown> = {
        limitProfileCode: normalizedCode,
        subjectType: policySubjectType,
      };
      if (subjectId) payload.subjectId = subjectId;
      if (segmentCode) payload.segmentCode = segmentCode;
      if (parsedPrecedence !== undefined) payload.precedence = parsedPrecedence;
      if (policyEffectiveFrom.trim())
        payload.effectiveFrom = `${policyEffectiveFrom.trim()}T00:00:00+01:00`;
      if (policyEffectiveTo.trim())
        payload.effectiveTo = `${policyEffectiveTo.trim()}T23:59:59+01:00`;

      const receipt = await ApiClient.post('/internal/limit-assignments', payload);
      if (generation !== generations.current.policyAssign) return;
      if (
        !validReceipt(receipt, policySubjectType, subjectId, normalizedCode, segmentCode) ||
        (receipt as any).isActive !== true ||
        (receipt as any).version !== 1
      )
        throw new Error('We could not confirm it. Refresh and check.');
      const targetDesc =
        policySubjectType === 'CUSTOMER'
          ? `customer ${shortReference(subjectId)}`
          : policySubjectType === 'SEGMENT'
            ? `${plainWords(segmentCode)} customers`
            : 'every customer';
      setPolicyResult(`${plainWords(normalizedCode)} now applies to ${targetDesc}.`);
      setPolicyCustomerId('');
      setPolicySegmentCode('');
      setPolicyProfileCode('');
      setPolicyPrecedence('');
      setPolicyEffectiveFrom('');
      setPolicyEffectiveTo('');
      if (canReadAssignments && assignmentReadGeneration === generations.current.assignments) {
        void fetchAssignments();
      }
    } catch (err: any) {
      if (generation === generations.current.policyAssign) {
        lockOutcome({
          subjectType: policySubjectType,
          subjectId: subjectId ?? segmentCode ?? 'GLOBAL',
          code: normalizedCode,
        });
        setPolicyResultErr(
          `We could not confirm it. Refresh and check before you try again. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      mutationInFlight.current = false;
      if (generation === generations.current.policyAssign) setPolicyAssignBusy(false);
    }
  };

  const handleToggleSubjectAssignment = async (assignment: any) => {
    if (!canWrite || mutationBusy || mutationInFlight.current || uncertainAssignment) return;
    const isAgent = assignment.subjectType === 'AGENT' && canAssignAgent;
    const isModifiableSubject =
      ['AGENT_CLASS', 'CUSTOMER', 'SEGMENT', 'GLOBAL'].includes(assignment.subjectType) &&
      canModifyLimits;
    if (
      !assignmentsSearched ||
      loading ||
      !hasValidSubjectTarget(assignment) ||
      !assignments.some((row) => row.id === assignment.id && row.version === assignment.version) ||
      (!isAgent && !isModifiableSubject) ||
      !Number.isSafeInteger(assignment.version) ||
      assignment.version < 1 ||
      typeof assignment.isActive !== 'boolean'
    )
      return;

    setToggleMessage('');
    setToggleError('');
    const assignmentReadGeneration = generations.current.assignments;
    const generation = ++generations.current.toggle;
    mutationInFlight.current = true;
    setToggleBusyId(assignment.id);
    try {
      const receipt: any = await ApiClient.patch(
        `/internal/limit-assignments/${encodeURIComponent(assignment.id)}`,
        {
          subjectType: assignment.subjectType,
          isActive: !assignment.isActive,
          version: assignment.version,
        },
      );
      if (generation !== generations.current.toggle) return;
      if (
        !validReceipt(
          receipt,
          assignment.subjectType,
          assignment.subjectId ?? null,
          assignment.limitProfileCode,
          assignment.segmentCode ?? null,
        ) ||
        receipt.id !== assignment.id ||
        receipt.isActive !== !assignment.isActive ||
        receipt.version !== assignment.version + 1
      )
        throw new Error('We could not confirm the change. Refresh and check.');
      const msg = `${plainWords(assignment.limitProfileCode)} ${assignment.isActive ? 'no longer applies to' : 'now applies to'}: ${limitHolder(assignment)}.`;
      setToggleMessage(msg);
      if (canReadAssignments && assignmentReadGeneration === generations.current.assignments) {
        void fetchAssignments();
      }
    } catch (err: any) {
      if (generation !== generations.current.toggle) return;
      const errText = `Assignment update not confirmed; refresh before retrying. ${err?.message || 'Service unavailable.'}`;
      lockOutcome({
        subjectType: assignment.subjectType,
        subjectId: assignment.subjectId || assignment.segmentCode || 'GLOBAL',
        code: assignment.limitProfileCode,
      });
      setToggleError(errText);
    } finally {
      mutationInFlight.current = false;
      if (generation === generations.current.toggle) setToggleBusyId(null);
    }
  };

  if (!canAccessScreen) {
    return (
      <div className="mn-operational" style={wrap} role="alert">
        <div style={denied}>
          Limit assignment access requires <code>see limits</code>, <code>“Change limits”</code>, or{' '}
          <code>give limits</code>.
        </div>
      </div>
    );
  }

  return (
    <div className="mn-operational mn-limit-assignment limit-redesign" style={wrap}>
      <PageHeader
        breadcrumb={['Pricing', 'Who has which limit']}
        title="Who has which limit"
        description="Give limits to an agent, a class or a customer, and see who has what."
      />
      {!canWrite && <p role="note">You can only look here.</p>}
      {uncertainAssignment && (
        <div className="limit-redesign__feedback limit-redesign__feedback--error" role="status">
          <strong>Assignment review required.</strong> The action may have completed for{' '}
          {plainWords(uncertainAssignment.subjectType)}{' '}
          <code>{<RecordNumber value={uncertainAssignment.subjectId} />}</code>, profile{' '}
          <code>{plainWords(uncertainAssignment.code)}</code>. Check the limits before you try
          again.
          {canReadAssignments ? (
            <button
              type="button"
              style={btn}
              disabled={loading || mutationBusy}
              onClick={() => void reviewAssignment()}
            >
              Load matching assignments for review
            </button>
          ) : (
            <span> Your role cannot see limits already given. Ask someone who can.</span>
          )}
          {(!canReadAssignments || reviewReady) && (
            <button
              type="button"
              style={btn}
              onClick={() => {
                setUncertainAssignment(null);
                setReviewReady(false);
                setResultErr('');
                setClassResultErr('');
                setToggleError('');
              }}
            >
              I have checked
            </button>
          )}
        </div>
      )}

      {(canReadAssignments || (!initialCustomerId && (canAssignAgent || canModifyLimits))) && (
        <nav className="limit-redesign__nav" aria-label="Limit workspace sections">
          {canReadAssignments && <a href={`#${instanceId}-assignments`}>Limits given out</a>}
          {!initialCustomerId && (canAssignAgent || canModifyLimits) && (
            <a href={`#${instanceId}-manage`}>Give someone a limit</a>
          )}
        </nav>
      )}
      {initialCustomerId && (
        <div style={note}>
          Showing limits for the customer you opened.
          {onBackToCustomer && (
            <>
              {' '}
              <button type="button" onClick={onBackToCustomer} style={smallLink}>
                Back to the customer
              </button>
            </>
          )}
        </div>
      )}

      {!canReadAssignments ? (
        <div style={diagnosticNotice} role="note" data-testid="limit-view-required-notice">
          Your role cannot see the limits already given.
          {!initialCustomerId && ' You can still give limits below.'}
        </div>
      ) : (
        <section
          className="limit-redesign__panel"
          id={`${instanceId}-assignments`}
          tabIndex={-1}
          aria-labelledby={`${instanceId}-assignments-title`}
        >
          <div className="limit-redesign__heading">
            <div>
              <h2 id={`${instanceId}-assignments-title`}>Limits given out</h2>
              <p>Who has a limit, and since when.</p>
            </div>
          </div>
          {toggleMessage && (
            <div
              className="limit-redesign__feedback limit-redesign__feedback--success"
              role="status"
            >
              {toggleMessage}
            </div>
          )}
          {toggleError && (
            <div className="limit-redesign__feedback limit-redesign__feedback--error" role="alert">
              {toggleError}
            </div>
          )}
          {!initialCustomerId && (
            <form
              aria-label="Assignment filters"
              onChangeCapture={() => {
                generations.current.assignments++;
                setSelectedAssignmentId(null);
                setLoading(false);
                setAssignments([]);
                setAssignmentsSearched(false);
                setError('');
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void fetchAssignments();
              }}
              style={filterGrid}
            >
              <label style={fieldLabel}>
                Applies to
                <select
                  aria-label="Given to"
                  value={assignmentFilters.subjectType}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({ ...cur, subjectType: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">Everyone</option>
                  <option value="AGENT">One agent</option>
                  <option value="AGENT_CLASS">An agent class</option>
                  <option value="CUSTOMER">One customer</option>
                  <option value="SEGMENT">A customer class</option>
                  <option value="GLOBAL">All customers</option>
                </select>
              </label>
              {assignmentFilters.subjectType === 'AGENT' ||
              assignmentFilters.subjectType === 'AGENT_CLASS' ||
              assignmentFilters.subjectType === 'CUSTOMER' ? (
                <RecordPicker
                  key={assignmentFilters.subjectType}
                  kind={
                    assignmentFilters.subjectType === 'AGENT'
                      ? 'agent'
                      : assignmentFilters.subjectType === 'CUSTOMER'
                        ? 'customer'
                        : 'agentClass'
                  }
                  value={assignmentFilters.subjectId}
                  onChange={(id) => setAssignmentFilters((cur) => ({ ...cur, subjectId: id }))}
                />
              ) : null}
              <RecordPicker
                kind="limitProfile"
                value={assignmentFilters.limitProfileCode}
                onChange={(code) =>
                  setAssignmentFilters((cur) => ({ ...cur, limitProfileCode: code }))
                }
              />
              <label style={fieldLabel}>
                Status
                <select
                  aria-label="Assignment active state"
                  value={assignmentFilters.isActive}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({ ...cur, isActive: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">All</option>
                  <option value="true">Active only</option>
                  <option value="false">Inactive only</option>
                </select>
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" style={btn} disabled={loading}>
                  Search
                </button>
                <button
                  type="button"
                  style={btn}
                  disabled={loading}
                  onClick={() => {
                    const cleared = {
                      subjectType: '',
                      subjectId: '',
                      limitProfileCode: '',
                      isActive: '',
                    };
                    setAssignmentFilters(cleared);
                    void fetchAssignments(cleared);
                  }}
                >
                  Reset
                </button>
              </div>
            </form>
          )}
          {error && (
            <div style={errBox} role="alert">
              {error}
            </div>
          )}
          {loading ? (
            <div style={loadingBox}>Loading assignments…</div>
          ) : error ? null : !assignmentsSearched ? (
            <div style={empty}>Apply filters to load assignments.</div>
          ) : assignments.length === 0 ? (
            <div style={empty}>Nobody has been given a limit yet.</div>
          ) : (
            <ScrollRegion label="Limit assignments" hint="Scroll sideways to see everything.">
              <table className="mn-data-table limit-redesign__table" style={table}>
                <thead>
                  <tr>
                    <th>Who</th>
                    <th>Set of limits</th>
                    <th>Active</th>
                    <th>Since</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {assignments.map((assignment: any) => {
                    const canToggleRow =
                      (assignment.subjectType === 'AGENT' && canAssignAgent) ||
                      (['AGENT_CLASS', 'CUSTOMER', 'SEGMENT', 'GLOBAL'].includes(
                        assignment.subjectType,
                      ) &&
                        canModifyLimits);
                    return (
                      <tr key={assignment.id}>
                        <td>{limitHolder(assignment)}</td>
                        <td>
                          {assignment.limitProfileCode
                            ? plainWords(assignment.limitProfileCode)
                            : 'None'}
                        </td>
                        <td>
                          <span style={badge(assignment.isActive ? 'ACTIVE' : 'INACTIVE')}>
                            {assignment.isActive ? 'In use' : 'Not in use'}
                          </span>
                        </td>
                        <td>
                          {assignment.effectiveFrom ? lagosDateTime(assignment.effectiveFrom) : '-'}
                        </td>
                        <td>
                          <div className="limit-redesign__row-actions">
                            <button
                              type="button"
                              className="limit-redesign__detail-button"
                              aria-label={`View details of ${plainWords(assignment.limitProfileCode)}`}
                              onClick={() => setSelectedAssignmentId(assignment.id)}
                            >
                              View details
                            </button>
                            {canMutateAnyRow && canToggleRow ? (
                              <button
                                type="button"
                                style={smallLink}
                                aria-label={`${assignment.isActive ? 'Switch off' : 'Switch on'} ${plainWords(assignment.limitProfileCode)} for ${limitHolder(assignment)}`}
                                disabled={
                                  !canWrite ||
                                  mutationBusy ||
                                  Boolean(uncertainAssignment) ||
                                  loading ||
                                  !hasValidSubjectTarget(assignment) ||
                                  !Number.isSafeInteger(assignment.version) ||
                                  assignment.version < 1
                                }
                                title={
                                  !Number.isSafeInteger(assignment.version) ||
                                  assignment.version < 1
                                    ? 'Refresh before you change it.'
                                    : undefined
                                }
                                onClick={() => void handleToggleSubjectAssignment(assignment)}
                              >
                                {assignment.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollRegion>
          )}
          {assignmentsSearched && assignmentPage && (
            <div className="mn-limit-assignment__pager" aria-label="Assignment pagination">
              <span>
                {assignmentPage.total} given out · Page {assignmentPage.page}
                {assignmentPage.totalPages > 0
                  ? ` of ${assignmentPage.totalPages}`
                  : ' (no results)'}
              </span>
              <button
                type="button"
                style={btn}
                disabled={loading || assignmentPage.page <= 1}
                onClick={() =>
                  void fetchAssignments(appliedAssignmentFilters, assignmentPage.page - 1)
                }
              >
                Previous
              </button>
              <button
                type="button"
                style={btn}
                disabled={loading || assignmentPage.page >= assignmentPage.totalPages}
                onClick={() =>
                  void fetchAssignments(appliedAssignmentFilters, assignmentPage.page + 1)
                }
              >
                Next
              </button>
            </div>
          )}
          {assignmentsSearched && !assignmentPage && (
            <p style={note}>Assignment pagination is not confirmed by this response.</p>
          )}
          {initialCustomerId && !assignmentsSearched && !loading && (
            <button type="button" style={btn} onClick={() => void fetchAssignments()}>
              Reload assignments
            </button>
          )}
        </section>
      )}

      {!initialCustomerId && (canAssignAgent || canModifyLimits) && (
        <section
          className="limit-redesign__manage"
          id={`${instanceId}-manage`}
          tabIndex={-1}
          aria-labelledby={`${instanceId}-manage-title`}
        >
          <div className="limit-redesign__heading">
            <div>
              <h2 id={`${instanceId}-manage-title`}>Give someone a limit</h2>
              <p>Choose who, then choose the limits.</p>
            </div>
          </div>
          <div className="limit-redesign__manage-grid">
            {canAssignAgent && (
              <section
                className="limit-redesign__action-card"
                aria-label="Give limits to one agent"
              >
                <h3>One agent</h3>
                <form onSubmit={handleAssign} className="limit-redesign__action-form">
                  <RecordPicker
                    kind="agent"
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                    value={agentId}
                    onChange={(id) => setAgentId(id)}
                  />
                  <RecordPicker
                    kind="limitProfile"
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                    value={profileCode}
                    onChange={(code) => setProfileCode(code)}
                  />
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {assignBusy ? 'Saving…' : 'Assign'}
                  </button>
                </form>
                {result && (
                  <div style={{ ...successBox, marginTop: 8 }} role="status">
                    {result}
                  </div>
                )}
                {resultErr && (
                  <div style={{ ...errBox, marginTop: 8, marginBottom: 0 }} role="alert">
                    {resultErr}
                  </div>
                )}
              </section>
            )}
            {canModifyLimits && (
              <section
                className="limit-redesign__action-card"
                aria-label="Give limits to an agent class"
              >
                <div className="limit-redesign__action-heading">
                  <div>
                    <h3>An agent class</h3>
                  </div>
                </div>
                <form onSubmit={handleAssignAgentClass} className="limit-redesign__action-form">
                  <RecordPicker
                    kind="agentClass"
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                    value={agentClassId}
                    onChange={(id) => setAgentClassId(id)}
                  />
                  <RecordPicker
                    kind="limitProfile"
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                    value={classProfileCode}
                    onChange={(code) => setClassProfileCode(code)}
                  />
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {classAssignBusy ? 'Saving…' : 'Give these limits'}
                  </button>
                </form>
                {classResult && (
                  <div style={{ ...successBox, marginTop: 8 }} role="status">
                    {classResult}
                  </div>
                )}
                {classResultErr && (
                  <div style={{ ...errBox, marginTop: 8, marginBottom: 0 }} role="alert">
                    {classResultErr}
                  </div>
                )}
              </section>
            )}
            {canModifyLimits && (
              <section
                className="limit-redesign__action-card"
                aria-label="Give limits to a customer, a customer class or everyone"
              >
                <h3>Customers</h3>
                <form onSubmit={handleAssignPolicySubject} className="limit-redesign__action-form">
                  <label>
                    Who
                    <select
                      aria-label="Give to"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policySubjectType}
                      onChange={(event) =>
                        setPolicySubjectType(
                          event.target.value as 'CUSTOMER' | 'SEGMENT' | 'GLOBAL',
                        )
                      }
                    >
                      <option value="SEGMENT">A customer class</option>
                      <option value="CUSTOMER">One customer</option>
                      <option value="GLOBAL">All customers</option>
                    </select>
                  </label>
                  {policySubjectType === 'CUSTOMER' && (
                    <RecordPicker
                      kind="customer"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyCustomerId}
                      onChange={(id) => setPolicyCustomerId(id)}
                    />
                  )}
                  {policySubjectType === 'SEGMENT' && (
                    <CodeSelect
                      kind="customerClass"
                      label="Customer class"
                      emptyLabel="Choose a class"
                      value={policySegmentCode}
                      onChange={setPolicySegmentCode}
                    />
                  )}
                  <RecordPicker
                    kind="limitProfile"
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                    value={policyProfileCode}
                    onChange={(code) => setPolicyProfileCode(code)}
                  />
                  <label>
                    Priority (optional)
                    <input
                      aria-label="Priority"
                      type="number"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyPrecedence}
                      onChange={(event) => setPolicyPrecedence(event.target.value)}
                      placeholder="Default 0"
                    />
                  </label>
                  <label>
                    Starts (optional)
                    <input
                      aria-label="Starts"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyEffectiveFrom}
                      onChange={(event) => setPolicyEffectiveFrom(event.target.value)}
                      type="date"
                    />
                  </label>
                  <label>
                    Ends (optional)
                    <input
                      aria-label="Ends"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyEffectiveTo}
                      onChange={(event) => setPolicyEffectiveTo(event.target.value)}
                      type="date"
                    />
                  </label>
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {policyAssignBusy ? 'Saving…' : 'Give these limits'}
                  </button>
                </form>
                {policyResult && (
                  <div style={{ ...successBox, marginTop: 8 }} role="status">
                    {policyResult}
                  </div>
                )}
                {policyResultErr && (
                  <div style={{ ...errBox, marginTop: 8, marginBottom: 0 }} role="alert">
                    {policyResultErr}
                  </div>
                )}
              </section>
            )}
          </div>
        </section>
      )}

      {canViewDiagnostics ? (
        <>
          <details className="mn-more">
            <summary>Limits used so far, and money on hold</summary>
            <section
              className="limit-redesign__panel limit-redesign__diagnostic"
              id={`${instanceId}-usage`}
              tabIndex={-1}
              aria-label="Limits used"
            >
              <h2>Limits used so far</h2>
              <p style={sectionHelp}>How much of a limit has been used.</p>
              <form
                onChangeCapture={() => {
                  generations.current.usage++;
                  setUsageLoading(false);
                  setUsageResult(null);
                  setUsageError('');
                }}
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadUsages(1);
                }}
                style={filterGrid}
              >
                <RecordPicker
                  kind="limitProfile"
                  value={usageFilters.limitProfileCode}
                  onChange={(code) =>
                    setUsageFilters((current) => ({ ...current, limitProfileCode: code }))
                  }
                />
                {whoFilter(
                  usageFilters.principalType,
                  (value) =>
                    setUsageFilters((current) => ({
                      ...current,
                      principalType: value,
                      principalId: '',
                    })),
                  Boolean(initialCustomerId),
                )}
                {!initialCustomerId && LIMIT_WHO_KIND[usageFilters.principalType] ? (
                  <RecordPicker
                    key={usageFilters.principalType}
                    kind={LIMIT_WHO_KIND[usageFilters.principalType]!}
                    value={usageFilters.principalId}
                    onChange={(id) =>
                      setUsageFilters((current) => ({ ...current, principalId: id }))
                    }
                  />
                ) : null}
                {textFilter('Product', usageFilters.product, (value) =>
                  setUsageFilters((current) => ({ ...current, product: value })),
                )}
                {dateFilter('Used from', usageFilters.windowFrom, (value) =>
                  setUsageFilters((current) => ({ ...current, windowFrom: value })),
                )}
                {dateFilter('Used up to', usageFilters.windowTo, (value) =>
                  setUsageFilters((current) => ({ ...current, windowTo: value })),
                )}
                <button type="submit" style={btn} disabled={usageLoading}>
                  {usageLoading ? 'Loading…' : 'Search limits used'}
                </button>
              </form>
              {usageError && (
                <div style={errBox} role="alert">
                  {usageError}
                </div>
              )}
              {usageLoading ? (
                <div style={loadingBox} role="status">
                  Loading…
                </div>
              ) : !usageResult && !usageError ? (
                <div className="limit-redesign__initial">Choose who, then press Search.</div>
              ) : (
                usageResult && (
                  <>
                    <div style={resultSummary}>
                      Total {usageResult.total} · Page {usageResult.page}
                      {usageResult.totalPages > 0
                        ? ` of ${usageResult.totalPages}`
                        : ' (no results)'}
                    </div>
                    <StructuredRecordTable
                      rows={usageResult.data.map(readableLimitRow)}
                      showDetails={false}
                      columns={USAGE_COLUMNS}
                      emptyMessage="Nothing matches your search."
                    />
                    <div style={pager}>
                      <button
                        type="button"
                        style={smallLink}
                        aria-label="Previous page of limits used"
                        disabled={usageResult.page <= 1 || usageLoading}
                        onClick={() => void loadUsages(usageResult.page - 1)}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        style={smallLink}
                        aria-label="Next page of limits used"
                        disabled={usageResult.page >= usageResult.totalPages || usageLoading}
                        onClick={() => void loadUsages(usageResult.page + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </>
                )
              )}
            </section>

            <section
              className="limit-redesign__panel limit-redesign__diagnostic"
              id={`${instanceId}-reservations`}
              tabIndex={-1}
              aria-label="Money on hold"
            >
              <h2>Money on hold</h2>
              <p style={sectionHelp}>Payments that have started but not finished.</p>
              <form
                onChangeCapture={() => {
                  generations.current.reservations++;
                  setReservationLoading(false);
                  setReservationResult(null);
                  setReservationError('');
                }}
                onSubmit={(event) => {
                  event.preventDefault();
                  void loadReservations(1);
                }}
                style={filterGrid}
              >
                <label style={fieldLabel}>
                  Status
                  <select
                    value={reservationFilters.status}
                    onChange={(event) =>
                      setReservationFilters((current) => ({
                        ...current,
                        status: event.target.value,
                      }))
                    }
                    style={input}
                  >
                    <option value="">All statuses</option>
                    <option value="RESERVED">On hold</option>
                    <option value="COMMITTED">Used</option>
                    <option value="RELEASED">Released</option>
                  </select>
                </label>
                <label style={fieldLabel}>
                  Only old ones
                  <select
                    value={reservationFilters.stale}
                    onChange={(event) =>
                      setReservationFilters((current) => ({
                        ...current,
                        stale: event.target.value,
                      }))
                    }
                    style={input}
                  >
                    <option value="">All</option>
                    <option value="true">Only old ones</option>
                  </select>
                </label>
                <RecordPicker
                  kind="limitProfile"
                  value={reservationFilters.limitProfileCode}
                  onChange={(code) =>
                    setReservationFilters((current) => ({ ...current, limitProfileCode: code }))
                  }
                />
                {whoFilter(
                  reservationFilters.principalType,
                  (value) =>
                    setReservationFilters((current) => ({
                      ...current,
                      principalType: value,
                      principalId: '',
                    })),
                  Boolean(initialCustomerId),
                )}
                {!initialCustomerId && LIMIT_WHO_KIND[reservationFilters.principalType] ? (
                  <RecordPicker
                    key={reservationFilters.principalType}
                    kind={LIMIT_WHO_KIND[reservationFilters.principalType]!}
                    value={reservationFilters.principalId}
                    onChange={(id) =>
                      setReservationFilters((current) => ({ ...current, principalId: id }))
                    }
                  />
                ) : null}
                {textFilter('Product', reservationFilters.product, (value) =>
                  setReservationFilters((current) => ({ ...current, product: value })),
                )}
                {textFilter('Request key', reservationFilters.idempotencyKey, (value) =>
                  setReservationFilters((current) => ({ ...current, idempotencyKey: value })),
                )}
                {textFilter('Reference', reservationFilters.correlationId, (value) =>
                  setReservationFilters((current) => ({ ...current, correlationId: value })),
                )}
                {dateFilter('On hold from', reservationFilters.reservedFrom, (value) =>
                  setReservationFilters((current) => ({ ...current, reservedFrom: value })),
                )}
                {dateFilter('On hold up to', reservationFilters.reservedTo, (value) =>
                  setReservationFilters((current) => ({ ...current, reservedTo: value })),
                )}
                <button type="submit" style={btn} disabled={reservationLoading}>
                  {reservationLoading ? 'Loading…' : 'Search money on hold'}
                </button>
              </form>
              {reservationError && (
                <div style={errBox} role="alert">
                  {reservationError}
                </div>
              )}
              {reservationLoading ? (
                <div style={loadingBox} role="status">
                  Loading…
                </div>
              ) : !reservationResult && !reservationError ? (
                <div className="limit-redesign__initial">Choose who, then press Search.</div>
              ) : (
                reservationResult && (
                  <>
                    <div style={resultSummary}>
                      Total {reservationResult.total} · Page {reservationResult.page}
                      {reservationResult.totalPages > 0
                        ? ` of ${reservationResult.totalPages}`
                        : ' (no results)'}
                      {reservationResult.staleThresholdMinutes !== undefined && (
                        <> · Counted as old after {reservationResult.staleThresholdMinutes} min</>
                      )}
                    </div>
                    <StructuredRecordTable
                      rows={reservationResult.data.map(readableLimitRow)}
                      showDetails={false}
                      columns={RESERVATION_COLUMNS}
                      emptyMessage="Nothing matches your search."
                    />
                    <div style={pager}>
                      <button
                        type="button"
                        style={smallLink}
                        aria-label="Previous page of money on hold"
                        disabled={reservationResult.page <= 1 || reservationLoading}
                        onClick={() => void loadReservations(reservationResult.page - 1)}
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        style={smallLink}
                        aria-label="Next page of money on hold"
                        disabled={
                          reservationResult.page >= reservationResult.totalPages ||
                          reservationLoading
                        }
                        onClick={() => void loadReservations(reservationResult.page + 1)}
                      >
                        Next
                      </button>
                    </div>
                  </>
                )
              )}
            </section>
          </details>
        </>
      ) : null}
      {selectedAssignment && canReadAssignments && (
        <WorkspaceDrawer
          label="Limit assignment details"
          className="limit-redesign__drawer"
          onDismiss={() => setSelectedAssignmentId(null)}
        >
          <header>
            <div>
              <h2>{plainWords(selectedAssignment.limitProfileCode)}</h2>
            </div>
            <button
              type="button"
              className="limit-redesign__detail-button"
              onClick={() => setSelectedAssignmentId(null)}
            >
              Close
            </button>
          </header>
          <div className="limit-redesign__drawer-body">
            <p>Who this limit was given to, and when.</p>
            <dl>
              <dt>Number</dt>
              <dd>{shortReference(selectedAssignment.id)}</dd>
              <dt>Given to</dt>
              <dd>{limitHolder(selectedAssignment)}</dd>
              <dt>State</dt>
              <dd>{selectedAssignment.isActive ? 'In use' : 'Not in use'}</dd>
              <dt>Starts</dt>
              <dd>
                {typeof selectedAssignment.effectiveFrom === 'string' &&
                Number.isFinite(Date.parse(selectedAssignment.effectiveFrom))
                  ? lagosDateTime(selectedAssignment.effectiveFrom)
                  : 'Not recorded'}
              </dd>
            </dl>
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
};

function whoFilter(value: string, onChange: (next: string) => void, disabled = false) {
  return (
    <label style={fieldLabel}>
      Who
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={input}
        disabled={disabled}
      >
        <option value="">Anyone</option>
        {WHO_OPTIONS.map(([code, words]) => (
          <option key={code} value={code}>
            {words}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The person picks a Lagos day and time; the server is sent the exact moment. */
function dateFilter(label: string, value: string, onChange: (next: string) => void) {
  const local = value
    ? new Date(Date.parse(value) + 60 * 60 * 1000).toISOString().slice(0, 16)
    : '';
  return (
    <label key={label} style={fieldLabel}>
      {label}
      <input
        type="datetime-local"
        value={local}
        onChange={(event) =>
          onChange(
            event.target.value ? new Date(`${event.target.value}:00+01:00`).toISOString() : '',
          )
        }
        style={input}
      />
    </label>
  );
}

function textFilter(
  label: string,
  value: string,
  onChange: (next: string) => void,
  disabled = false,
) {
  return (
    <label key={label} style={fieldLabel}>
      {label}
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
        style={input}
        disabled={disabled}
      />
    </label>
  );
}

const wrap: React.CSSProperties = { padding: 'clamp(16px, 3vw, 32px)', maxWidth: 1440 };
const errBox: React.CSSProperties = {
  background: '#FEF2F2',
  border: '1px solid #FCA5A5',
  color: '#991B1B',
  padding: 10,
  borderRadius: 6,
  marginBottom: 12,
  fontSize: 13,
};
const successBox: React.CSSProperties = {
  background: '#ECFDF5',
  border: '1px solid #6EE7B7',
  color: '#065F46',
  padding: 10,
  borderRadius: 6,
  fontSize: 13,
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
const denied: React.CSSProperties = {
  background: '#FFF7ED',
  border: '1px solid #FDBA74',
  color: '#92400E',
  padding: 12,
  borderRadius: 8,
  fontSize: 13,
};
const table: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  background: '#fff',
  borderRadius: 8,
  overflow: 'hidden',
};
const mono: React.CSSProperties = { fontFamily: 'monospace', fontSize: 12 };
const badge = (status: string): React.CSSProperties => ({
  padding: '2px 8px',
  borderRadius: 12,
  fontSize: 11,
  fontWeight: 700,
  background: status === 'ACTIVE' ? '#ECFDF5' : 'var(--mn-surface-sunken, #eef3f0)',
  color: 'var(--mn-text-primary, #132b25)',
});
const filterGrid: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
  gap: 8,
  alignItems: 'end',
  marginBottom: 12,
};
const input: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  minWidth: 0,
  background: '#fff',
};
const btn: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 6,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  background: '#fff',
  cursor: 'pointer',
};
const smallLink: React.CSSProperties = {
  padding: '4px 7px',
  borderRadius: 5,
  border: '1px solid #CBD5E1',
  background: '#FFFFFF',
  color: 'var(--mn-text-primary, #132b25)',
  cursor: 'pointer',
  fontSize: 11,
};
const note: React.CSSProperties = {
  marginTop: 12,
  fontSize: 12,
  color: 'var(--mn-text-secondary, #52655f)',
  background: 'var(--mn-surface-canvas, #f5f8f6)',
  padding: 10,
  borderRadius: 6,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
};
const diagnosticNotice: React.CSSProperties = {
  marginTop: 16,
  fontSize: 12,
  color: '#92400E',
  background: '#FFFBEB',
  padding: 10,
  borderRadius: 6,
  border: '1px solid #FDE68A',
  lineHeight: 1.5,
};
const sectionHelp: React.CSSProperties = {
  margin: '0 0 12px',
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 12,
};
const fieldLabel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 12,
};
const resultSummary: React.CSSProperties = {
  marginBottom: 8,
  fontSize: 12,
  color: 'var(--mn-text-secondary, #52655f)',
};
const pager: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 6,
  marginTop: 10,
};
