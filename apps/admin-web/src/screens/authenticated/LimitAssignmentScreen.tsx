import './operational-surfaces.css';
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

const PAGE_SIZE = 20;
const USAGE_COLUMNS: StructuredColumn[] = [
  { key: 'principalType', label: 'Principal' },
  { key: 'principalId', label: 'Principal ID' },
  { key: 'limitProfileCode', label: 'Profile' },
  { key: 'product', label: 'Product' },
  { key: 'dimension', label: 'Dimension' },
  { key: 'currency', label: 'Currency' },
  { key: 'usedAmountMinor', label: 'Used (minor units)' },
  { key: 'reservedAmountMinor', label: 'Reserved (minor units)' },
  { key: 'usedCount', label: 'Used count' },
  { key: 'reservedCount', label: 'Reserved count' },
];
const RESERVATION_COLUMNS: StructuredColumn[] = [
  { key: 'status', label: 'Status' },
  { key: 'principalType', label: 'Principal' },
  { key: 'principalId', label: 'Principal ID' },
  { key: 'limitProfileCode', label: 'Profile' },
  { key: 'product', label: 'Product' },
  { key: 'amountMinor', label: 'Amount (minor units)' },
  { key: 'currency', label: 'Currency' },
  { key: 'reservedAt', label: 'Reserved at' },
  { key: 'ageSeconds', label: 'Age (seconds)' },
  { key: 'stale', label: 'Stale flag' },
];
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
        throw new Error('Limit assignments returned an invalid or mismatched response.');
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
        throw new Error('Limit assignments returned an invalid or mismatched page.');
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
      if (!parsed) throw new Error('Diagnostics returned an invalid or mismatched page.');
      setUsageResult(parsed);
    } catch (err: any) {
      if (generation === generations.current.usage)
        setUsageError(err?.message || 'Failed to load usage diagnostics');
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
      if (!parsed) throw new Error('Diagnostics returned an invalid or mismatched page.');
      setReservationResult(parsed);
    } catch (err: any) {
      if (generation === generations.current.reservations)
        setReservationError(err?.message || 'Failed to load reservation diagnostics');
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
        throw new Error('Agent classes returned an invalid response.');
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
      setResultErr('Agent ID and profile code required');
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
        throw new Error('Assignment receipt was incomplete or mismatched.');
      setResult(
        canReadAssignments
          ? `Assigned profile ${normalizedCode} to agent ${agentId.trim()}`
          : `Assigned profile ${normalizedCode} to agent ${agentId.trim()}. Listing assignments requires limit.view.`,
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
          `Assignment outcome not confirmed; check assignments before retrying. ${err?.message || 'Service unavailable.'}`,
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
      setClassResultErr('Agent Class UUID and limit profile code are required');
      return;
    }
    const normalizedCode = classProfileCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(normalizedCode)) {
      setClassResultErr('Profile code must be 3–80 uppercase letters, digits, or underscores.');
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
        throw new Error('Assignment receipt was incomplete or mismatched.');
      setClassResult(
        canReadAssignments
          ? `Assigned profile ${normalizedCode} to Agent Class ${agentClassId.trim()}`
          : `Assigned profile ${normalizedCode} to Agent Class ${agentClassId.trim()}. Listing assignments requires limit.view.`,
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
          `Assignment outcome not confirmed; check assignments before retrying. ${err?.message || 'Service unavailable.'}`,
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
      setPolicyResultErr('Profile code must be 3–80 uppercase letters, digits, or underscores.');
      return;
    }
    const subjectId = policySubjectType === 'CUSTOMER' ? policyCustomerId.trim() : null;
    const segmentCode =
      policySubjectType === 'SEGMENT' ? policySegmentCode.trim().toUpperCase() : null;
    if (policySubjectType === 'CUSTOMER' && !subjectId) {
      setPolicyResultErr('Customer UUID is required for CUSTOMER assignments.');
      return;
    }
    if (
      policySubjectType === 'SEGMENT' &&
      (!segmentCode || !/^[A-Z0-9_]{3,80}$/.test(segmentCode))
    ) {
      setPolicyResultErr('Segment / customer class code must match ^[A-Z0-9_]{3,80}$.');
      return;
    }
    const parsedPrecedence = policyPrecedence.trim()
      ? Number.parseInt(policyPrecedence.trim(), 10)
      : undefined;
    if (parsedPrecedence !== undefined && !Number.isSafeInteger(parsedPrecedence)) {
      setPolicyResultErr('Precedence must be an integer.');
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
      if (policyEffectiveFrom.trim()) payload.effectiveFrom = policyEffectiveFrom.trim();
      if (policyEffectiveTo.trim()) payload.effectiveTo = policyEffectiveTo.trim();

      const receipt = await ApiClient.post('/internal/limit-assignments', payload);
      if (generation !== generations.current.policyAssign) return;
      if (
        !validReceipt(receipt, policySubjectType, subjectId, normalizedCode, segmentCode) ||
        (receipt as any).isActive !== true ||
        (receipt as any).version !== 1
      )
        throw new Error('Assignment receipt was incomplete or mismatched.');
      const targetDesc =
        policySubjectType === 'CUSTOMER'
          ? `Customer ${subjectId}`
          : policySubjectType === 'SEGMENT'
            ? `Segment ${segmentCode}`
            : 'Global';
      setPolicyResult(`Assigned profile ${normalizedCode} to ${targetDesc}`);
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
          `Assignment outcome not confirmed; check assignments before retrying. ${err?.message || 'Service unavailable.'}`,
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
        throw new Error('Update receipt was incomplete or mismatched.');
      const label =
        assignment.subjectType === 'AGENT_CLASS'
          ? 'Agent Class'
          : assignment.subjectType === 'CUSTOMER'
            ? 'Customer'
            : assignment.subjectType === 'SEGMENT'
              ? 'Segment'
              : assignment.subjectType === 'GLOBAL'
                ? 'Global'
                : 'Agent';
      const msg = `${label} limit assignment ${assignment.limitProfileCode} ${assignment.isActive ? 'deactivated' : 'activated'}.`;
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
          Limit assignment access requires <code>limit.view</code>, <code>limit.modify</code>, or{' '}
          <code>agent.assign_limit</code>.
        </div>
      </div>
    );
  }

  return (
    <div className="mn-operational mn-limit-assignment limit-redesign" style={wrap}>
      <PageHeader
        breadcrumb={['Products & pricing', 'Limit Assignments']}
        eyebrow="Commercial administration"
        title="Limit Assignments"
        description="Review assignments and read-only usage or reservation diagnostics."
      />
      {!canWrite && (
        <p role="note">This session is read-only; assignment actions are unavailable.</p>
      )}
      {uncertainAssignment && (
        <div className="limit-redesign__feedback limit-redesign__feedback--error" role="status">
          <strong>Assignment review required.</strong> The action may have completed for{' '}
          {uncertainAssignment.subjectType} <code>{uncertainAssignment.subjectId}</code>, profile{' '}
          <code>{uncertainAssignment.code}</code>. Independently inspect assignments and available
          audit history. A filtered page or a fresh read cannot prove absence or exclude a late
          commit. The local lock is lost on confirmed exit or session change.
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
            <span>
              {' '}
              This session cannot read assignments; use an independently authorized source.
            </span>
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
              I reviewed assignments and audit history
            </button>
          )}
        </div>
      )}
      <div className="limit-redesign__boundary" role="note">
        <strong>Scope and permissions</strong>
        <span>
          Assignments require their respective functions. Usage and reservations are read-only
          diagnostics; profile definitions are managed in Limit Catalogue.
        </span>
      </div>
      {(canReadAssignments || (!initialCustomerId && (canAssignAgent || canModifyLimits))) && (
        <nav className="limit-redesign__nav" aria-label="Limit workspace sections">
          {canReadAssignments && <a href={`#${instanceId}-assignments`}>Assignments</a>}
          {!initialCustomerId && (canAssignAgent || canModifyLimits) && (
            <a href={`#${instanceId}-manage`}>Manage assignments</a>
          )}
          {canViewDiagnostics && (
            <>
              <a href={`#${instanceId}-usage`}>Usage diagnostics</a>
              <a href={`#${instanceId}-reservations`}>Reservation diagnostics</a>
            </>
          )}
        </nav>
      )}
      {initialCustomerId && (
        <div style={note}>
          Showing assignments for customer <code>{initialCustomerId}</code>.
          {onBackToCustomer && (
            <>
              {' '}
              <button type="button" onClick={onBackToCustomer} style={smallLink}>
                Back to Customer 360°
              </button>
            </>
          )}
        </div>
      )}

      {!canReadAssignments ? (
        <div style={diagnosticNotice} role="note" data-testid="limit-view-required-notice">
          Listing existing limit assignments and usage/reservation diagnostics requires{' '}
          <code>limit.view</code> (enforced server-side on{' '}
          <code>GET /internal/limit-assignments</code>). Your session does not hold{' '}
          <code>limit.view</code>, so read queries are not issued.
          {!initialCustomerId && ' Authorized assignment actions remain available below.'}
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
              <p className="limit-redesign__eyebrow">ASSIGNMENT REGISTER</p>
              <h2 id={`${instanceId}-assignments-title`}>Existing assignments</h2>
              <p>
                Review profile, subject, effective date and version. Available actions depend on
                your grants.
              </p>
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
                Assignment subject type
                <select
                  aria-label="Assignment subject type"
                  value={assignmentFilters.subjectType}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({ ...cur, subjectType: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">All subjects</option>
                  <option value="AGENT">AGENT</option>
                  <option value="AGENT_CLASS">AGENT_CLASS</option>
                  <option value="CUSTOMER">CUSTOMER</option>
                  <option value="SEGMENT">SEGMENT</option>
                  <option value="GLOBAL">GLOBAL</option>
                </select>
              </label>
              <label style={fieldLabel}>
                Assignment subject UUID
                <input
                  aria-label="Assignment subject UUID"
                  value={assignmentFilters.subjectId}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({ ...cur, subjectId: event.target.value }))
                  }
                  placeholder="Agent, class, or customer UUID"
                  style={input}
                />
              </label>
              <label style={fieldLabel}>
                Assignment profile code
                <input
                  aria-label="Assignment profile code"
                  value={assignmentFilters.limitProfileCode}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({
                      ...cur,
                      limitProfileCode: event.target.value,
                    }))
                  }
                  placeholder="e.g. AGENT_STANDARD"
                  style={input}
                />
              </label>
              <label style={fieldLabel}>
                Assignment active state
                <select
                  aria-label="Assignment active state"
                  value={assignmentFilters.isActive}
                  onChange={(event) =>
                    setAssignmentFilters((cur) => ({ ...cur, isActive: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">All states</option>
                  <option value="true">Active only</option>
                  <option value="false">Inactive only</option>
                </select>
              </label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" style={btn} disabled={loading}>
                  Filter assignments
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
            <div style={empty}>No matching limit assignments.</div>
          ) : (
            <ScrollRegion label="Limit assignments" hint="Scroll horizontally to see all columns.">
              <table className="mn-data-table limit-redesign__table" style={table}>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Profile</th>
                    <th>Active</th>
                    <th>Version</th>
                    <th>Effective</th>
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
                        <td style={mono}>
                          {assignment.subjectType}:{' '}
                          {assignment.subjectId || assignment.segmentCode || '-'}
                        </td>
                        <td>{assignment.limitProfileCode || '-'}</td>
                        <td>
                          <span style={badge(assignment.isActive ? 'ACTIVE' : 'INACTIVE')}>
                            {assignment.isActive ? 'ACTIVE' : 'INACTIVE'}
                          </span>
                        </td>
                        <td>
                          {Number.isSafeInteger(assignment.version) && assignment.version > 0
                            ? assignment.version
                            : 'Unavailable'}
                        </td>
                        <td>
                          {assignment.effectiveFrom
                            ? new Date(assignment.effectiveFrom).toLocaleString()
                            : '-'}
                        </td>
                        <td>
                          <div className="limit-redesign__row-actions">
                            <button
                              type="button"
                              className="limit-redesign__detail-button"
                              aria-label={`View ${assignment.limitProfileCode} assignment details`}
                              onClick={() => setSelectedAssignmentId(assignment.id)}
                            >
                              View details
                            </button>
                            {canMutateAnyRow && canToggleRow ? (
                              <button
                                type="button"
                                style={smallLink}
                                aria-label={`${assignment.isActive ? 'Deactivate' : 'Activate'} ${assignment.limitProfileCode} for ${assignment.subjectType} ${assignment.subjectId || assignment.segmentCode || 'GLOBAL'}`}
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
                                    ? 'Refresh to obtain a verified version before updating.'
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
                {assignmentPage.total} assignment{assignmentPage.total === 1 ? '' : 's'} · Page{' '}
                {assignmentPage.page}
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
                Previous assignments
              </button>
              <button
                type="button"
                style={btn}
                disabled={loading || assignmentPage.page >= assignmentPage.totalPages}
                onClick={() =>
                  void fetchAssignments(appliedAssignmentFilters, assignmentPage.page + 1)
                }
              >
                Next assignments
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
              <p className="limit-redesign__eyebrow">PERMISSION-GATED ACTIONS</p>
              <h2 id={`${instanceId}-manage-title`}>Manage assignments</h2>
              <p>Assign profiles only to the subjects permitted by your function grants.</p>
            </div>
          </div>
          <div className="limit-redesign__manage-grid">
            {canAssignAgent && (
              <section
                className="limit-redesign__action-card"
                aria-label="Assign Limit Profile to Agent"
              >
                <h3>Assign Limit Profile to Agent</h3>
                <p>
                  Requires <code>agent.assign_limit</code>.
                </p>
                <form onSubmit={handleAssign} className="limit-redesign__action-form">
                  <label>
                    Agent UUID
                    <input
                      aria-label="Agent UUID"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={agentId}
                      onChange={(event) => setAgentId(event.target.value)}
                      placeholder="Agent UUID"
                    />
                  </label>
                  <label>
                    Agent limit profile code
                    <input
                      aria-label="Agent limit profile code"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={profileCode}
                      onChange={(event) => setProfileCode(event.target.value)}
                      placeholder="Profile code (e.g. AGENT_STANDARD)"
                    />
                  </label>
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {assignBusy ? 'Assigning…' : 'Assign'}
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
                aria-label="Assign Limit Profile to Agent Class"
              >
                <div className="limit-redesign__action-heading">
                  <div>
                    <h3>
                      Assign Limit Profile to Agent Class (<code>AGENT_CLASS</code>)
                    </h3>
                    <p>
                      Requires <code>limit.modify</code>.
                    </p>
                  </div>
                  {canViewAgentClasses && (
                    <button
                      type="button"
                      style={smallLink}
                      disabled={classOptionsLoading}
                      onClick={() => void loadAgentClassesCatalog()}
                    >
                      {classOptionsLoading ? 'Loading classes…' : 'Load Agent classes'}
                    </button>
                  )}
                </div>
                <form onSubmit={handleAssignAgentClass} className="limit-redesign__action-form">
                  {classOptions.length > 0 && (
                    <label>
                      Select Agent class
                      <select
                        aria-label="Select Agent class"
                        disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                        value={agentClassId}
                        onChange={(event) => setAgentClassId(event.target.value)}
                      >
                        <option value="">Select Agent class…</option>
                        {classOptions.map((cls) => (
                          <option key={cls.id} value={cls.id}>
                            {cls.name} ({cls.code})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Agent class UUID
                    <input
                      aria-label="Agent class UUID"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={agentClassId}
                      onChange={(event) => setAgentClassId(event.target.value)}
                      placeholder="Agent Class UUID"
                    />
                  </label>
                  <label>
                    Agent class limit profile code
                    <input
                      aria-label="Agent class limit profile code"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={classProfileCode}
                      onChange={(event) => setClassProfileCode(event.target.value)}
                      placeholder="Profile code (e.g. AGENT_CLASS_STANDARD)"
                    />
                  </label>
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {classAssignBusy ? 'Assigning…' : 'Assign to class'}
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
                aria-label="Assign Limit Profile to Customer, Segment, or Global"
              >
                <h3>
                  Assign Limit Profile to Customer, Segment, or Global (<code>CUSTOMER</code> /{' '}
                  <code>SEGMENT</code> / <code>GLOBAL</code>)
                </h3>
                <p>
                  Requires <code>limit.modify</code>. Supports customer-class segments, individual
                  customer overrides, and global fallback with precedence and effective windows.
                </p>
                <form onSubmit={handleAssignPolicySubject} className="limit-redesign__action-form">
                  <label>
                    Policy subject type
                    <select
                      aria-label="Policy subject type"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policySubjectType}
                      onChange={(event) =>
                        setPolicySubjectType(
                          event.target.value as 'CUSTOMER' | 'SEGMENT' | 'GLOBAL',
                        )
                      }
                    >
                      <option value="SEGMENT">SEGMENT (Customer class)</option>
                      <option value="CUSTOMER">CUSTOMER</option>
                      <option value="GLOBAL">GLOBAL</option>
                    </select>
                  </label>
                  {policySubjectType === 'CUSTOMER' && (
                    <label>
                      Customer UUID
                      <input
                        aria-label="Customer UUID"
                        disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                        value={policyCustomerId}
                        onChange={(event) => setPolicyCustomerId(event.target.value)}
                        placeholder="Customer UUID"
                      />
                    </label>
                  )}
                  {policySubjectType === 'SEGMENT' && (
                    <label>
                      Segment code
                      <input
                        aria-label="Segment code"
                        disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                        value={policySegmentCode}
                        onChange={(event) => setPolicySegmentCode(event.target.value)}
                        placeholder="e.g. STANDARD, PREMIUM, BUSINESS"
                      />
                    </label>
                  )}
                  <label>
                    Policy limit profile code
                    <input
                      aria-label="Policy limit profile code"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyProfileCode}
                      onChange={(event) => setPolicyProfileCode(event.target.value)}
                      placeholder="Profile code (e.g. CUSTOMER_PREMIUM)"
                    />
                  </label>
                  <label>
                    Assignment precedence (optional)
                    <input
                      aria-label="Assignment precedence"
                      type="number"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyPrecedence}
                      onChange={(event) => setPolicyPrecedence(event.target.value)}
                      placeholder="Default 0"
                    />
                  </label>
                  <label>
                    Assignment effective from (ISO-8601, optional)
                    <input
                      aria-label="Assignment effective from"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyEffectiveFrom}
                      onChange={(event) => setPolicyEffectiveFrom(event.target.value)}
                      placeholder="2026-01-01T00:00:00Z"
                    />
                  </label>
                  <label>
                    Assignment effective to (ISO-8601, optional)
                    <input
                      aria-label="Assignment effective to"
                      disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                      value={policyEffectiveTo}
                      onChange={(event) => setPolicyEffectiveTo(event.target.value)}
                      placeholder="Open-ended when blank"
                    />
                  </label>
                  <button
                    type="submit"
                    style={btn}
                    disabled={!canWrite || mutationBusy || Boolean(uncertainAssignment)}
                  >
                    {policyAssignBusy ? 'Assigning…' : 'Assign policy profile'}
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
          <div style={diagnosticNotice}>
            {initialCustomerId && (
              <>
                Diagnostics are scoped to customer <code>{initialCustomerId}</code> in this
                workspace.{' '}
              </>
            )}
            Diagnostics are read-only. The service requires <code>limit.view</code> and an allowed
            workforce principal type. Stale reservations are flagged for investigation only: age is
            not proof of an orphan, and this screen cannot release reservations.
          </div>
          <section
            className="limit-redesign__panel limit-redesign__diagnostic"
            id={`${instanceId}-usage`}
            tabIndex={-1}
            aria-label="Limit usage diagnostics"
          >
            <p className="limit-redesign__eyebrow">READ-ONLY DIAGNOSTICS</p>
            <h2>Usage Diagnostics</h2>
            <p style={sectionHelp}>
              Inspect recorded and reserved usage by principal, profile, product, and window.
            </p>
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
              {textFilter('Profile code', usageFilters.limitProfileCode, (value) =>
                setUsageFilters((current) => ({ ...current, limitProfileCode: value })),
              )}
              {textFilter(
                'Principal type',
                usageFilters.principalType,
                (value) => setUsageFilters((current) => ({ ...current, principalType: value })),
                Boolean(initialCustomerId),
              )}
              {textFilter(
                'Principal ID',
                usageFilters.principalId,
                (value) => setUsageFilters((current) => ({ ...current, principalId: value })),
                Boolean(initialCustomerId),
              )}
              {textFilter('Product', usageFilters.product, (value) =>
                setUsageFilters((current) => ({ ...current, product: value })),
              )}
              {textFilter('Dimension', usageFilters.dimension, (value) =>
                setUsageFilters((current) => ({ ...current, dimension: value })),
              )}
              {textFilter('Currency', usageFilters.currency, (value) =>
                setUsageFilters((current) => ({ ...current, currency: value })),
              )}
              {textFilter('Window key', usageFilters.windowKey, (value) =>
                setUsageFilters((current) => ({ ...current, windowKey: value })),
              )}
              {textFilter('Window type', usageFilters.windowType, (value) =>
                setUsageFilters((current) => ({ ...current, windowType: value })),
              )}
              {textFilter('Window from (ISO-8601)', usageFilters.windowFrom, (value) =>
                setUsageFilters((current) => ({ ...current, windowFrom: value })),
              )}
              {textFilter('Window to (ISO-8601)', usageFilters.windowTo, (value) =>
                setUsageFilters((current) => ({ ...current, windowTo: value })),
              )}
              <button type="submit" style={btn} disabled={usageLoading}>
                {usageLoading ? 'Loading…' : 'Search usage'}
              </button>
            </form>
            {usageError && (
              <div style={errBox} role="alert">
                {usageError}
              </div>
            )}
            {usageLoading ? (
              <div style={loadingBox} role="status">
                Loading usage diagnostics…
              </div>
            ) : !usageResult && !usageError ? (
              <div className="limit-redesign__initial">
                Choose filters and search to load usage diagnostics.
              </div>
            ) : (
              usageResult && (
                <>
                  <div style={resultSummary}>
                    Total {usageResult.total} · Page {usageResult.page}
                    {usageResult.totalPages > 0 ? ` of ${usageResult.totalPages}` : ' (no results)'}
                  </div>
                  <StructuredRecordTable
                    rows={usageResult.data}
                    columns={USAGE_COLUMNS}
                    emptyMessage="No usage rows match these filters."
                  />
                  <div style={pager}>
                    <button
                      type="button"
                      style={smallLink}
                      aria-label="Previous usage page"
                      disabled={usageResult.page <= 1 || usageLoading}
                      onClick={() => void loadUsages(usageResult.page - 1)}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      style={smallLink}
                      aria-label="Next usage page"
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
            aria-label="Limit reservation diagnostics"
          >
            <p className="limit-redesign__eyebrow">READ-ONLY DIAGNOSTICS</p>
            <h2>Reservation Diagnostics</h2>
            <p style={sectionHelp}>
              Read reservation status, age, and correlation references. No recovery mutation is
              offered here.
            </p>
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
                    setReservationFilters((current) => ({ ...current, status: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">All statuses</option>
                  <option value="RESERVED">RESERVED</option>
                  <option value="COMMITTED">COMMITTED</option>
                  <option value="RELEASED">RELEASED</option>
                </select>
              </label>
              <label style={fieldLabel}>
                Stale only
                <select
                  value={reservationFilters.stale}
                  onChange={(event) =>
                    setReservationFilters((current) => ({ ...current, stale: event.target.value }))
                  }
                  style={input}
                >
                  <option value="">All reservations</option>
                  <option value="true">Stale only</option>
                </select>
              </label>
              {textFilter('Profile code', reservationFilters.limitProfileCode, (value) =>
                setReservationFilters((current) => ({ ...current, limitProfileCode: value })),
              )}
              {textFilter(
                'Principal type',
                reservationFilters.principalType,
                (value) =>
                  setReservationFilters((current) => ({ ...current, principalType: value })),
                Boolean(initialCustomerId),
              )}
              {textFilter(
                'Principal ID',
                reservationFilters.principalId,
                (value) => setReservationFilters((current) => ({ ...current, principalId: value })),
                Boolean(initialCustomerId),
              )}
              {textFilter('Product', reservationFilters.product, (value) =>
                setReservationFilters((current) => ({ ...current, product: value })),
              )}
              {textFilter('Dimension', reservationFilters.dimension, (value) =>
                setReservationFilters((current) => ({ ...current, dimension: value })),
              )}
              {textFilter('Currency', reservationFilters.currency, (value) =>
                setReservationFilters((current) => ({ ...current, currency: value })),
              )}
              {textFilter('Window key', reservationFilters.windowKey, (value) =>
                setReservationFilters((current) => ({ ...current, windowKey: value })),
              )}
              {textFilter('Idempotency key', reservationFilters.idempotencyKey, (value) =>
                setReservationFilters((current) => ({ ...current, idempotencyKey: value })),
              )}
              {textFilter('Correlation ID', reservationFilters.correlationId, (value) =>
                setReservationFilters((current) => ({ ...current, correlationId: value })),
              )}
              {textFilter('Reserved from (ISO-8601)', reservationFilters.reservedFrom, (value) =>
                setReservationFilters((current) => ({ ...current, reservedFrom: value })),
              )}
              {textFilter('Reserved to (ISO-8601)', reservationFilters.reservedTo, (value) =>
                setReservationFilters((current) => ({ ...current, reservedTo: value })),
              )}
              <button type="submit" style={btn} disabled={reservationLoading}>
                {reservationLoading ? 'Loading…' : 'Search reservations'}
              </button>
            </form>
            {reservationError && (
              <div style={errBox} role="alert">
                {reservationError}
              </div>
            )}
            {reservationLoading ? (
              <div style={loadingBox} role="status">
                Loading reservation diagnostics…
              </div>
            ) : !reservationResult && !reservationError ? (
              <div className="limit-redesign__initial">
                Choose filters and search to load reservation diagnostics.
              </div>
            ) : (
              reservationResult && (
                <>
                  <div style={resultSummary}>
                    Total {reservationResult.total} · Page {reservationResult.page}
                    {reservationResult.totalPages > 0
                      ? ` of ${reservationResult.totalPages}`
                      : ' (no results)'}
                    {reservationResult.staleThresholdMinutes !== undefined && (
                      <> · Stale threshold {reservationResult.staleThresholdMinutes} min</>
                    )}
                  </div>
                  <StructuredRecordTable
                    rows={reservationResult.data}
                    columns={RESERVATION_COLUMNS}
                    emptyMessage="No reservations match these filters."
                  />
                  <div style={pager}>
                    <button
                      type="button"
                      style={smallLink}
                      aria-label="Previous reservations page"
                      disabled={reservationResult.page <= 1 || reservationLoading}
                      onClick={() => void loadReservations(reservationResult.page - 1)}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      style={smallLink}
                      aria-label="Next reservations page"
                      disabled={
                        reservationResult.page >= reservationResult.totalPages || reservationLoading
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
        </>
      ) : (
        <div style={note}>
          Usage and reservation diagnostics are shown only to principals with{' '}
          <code>limit.view</code>. The assignment and agent-profile actions above use their separate
          functions.
        </div>
      )}
      {selectedAssignment && canReadAssignments && (
        <WorkspaceDrawer
          label="Limit assignment details"
          className="limit-redesign__drawer"
          onDismiss={() => setSelectedAssignmentId(null)}
        >
          <header>
            <div>
              <p className="limit-redesign__eyebrow">ASSIGNMENT RECORD</p>
              <h2>{selectedAssignment.limitProfileCode}</h2>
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
            <p>
              Read-only details for the returned assignment. This is not a usage or reservation
              balance.
            </p>
            <dl>
              <dt>Assignment ID</dt>
              <dd>{selectedAssignment.id}</dd>
              <dt>Subject type</dt>
              <dd>{selectedAssignment.subjectType}</dd>
              <dt>Subject</dt>
              <dd>
                {typeof selectedAssignment.subjectId === 'string'
                  ? selectedAssignment.subjectId
                  : typeof selectedAssignment.segmentCode === 'string'
                    ? selectedAssignment.segmentCode
                    : 'Not recorded'}
              </dd>
              <dt>State</dt>
              <dd>{selectedAssignment.isActive ? 'ACTIVE' : 'INACTIVE'}</dd>
              <dt>Version</dt>
              <dd>
                {Number.isSafeInteger(selectedAssignment.version) && selectedAssignment.version > 0
                  ? selectedAssignment.version
                  : 'Unavailable'}
              </dd>
              <dt>Effective from</dt>
              <dd>
                {typeof selectedAssignment.effectiveFrom === 'string' &&
                Number.isFinite(Date.parse(selectedAssignment.effectiveFrom))
                  ? new Date(selectedAssignment.effectiveFrom).toLocaleString()
                  : 'Not recorded'}
              </dd>
            </dl>
          </div>
        </WorkspaceDrawer>
      )}
      <div style={note}>
        See Commercial → Limit Catalogue for profile definitions. Usage and reservation reads are
        diagnostics only; no limits or financial state are changed by these panels.
      </div>
    </div>
  );
};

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
