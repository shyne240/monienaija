import './operational-surfaces.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { WorkspaceFilterTabs } from '../../design-system/WorkspaceDrawer';
import './agent-classes-workspace.css';

import { ApiClient } from '../../services/api-client';
import {
  CANONICAL_AGENT_SERVICES,
  extractClassRequirementKeys,
  normalizeApplicableServicesInput,
  type CanonicalAgentServiceCode,
} from '../../services/ordinary-agent-admin-api';
import { useAuthStore } from '../../store/auth-store';
import { plainWords } from '../../utils/plain-words';
import { RecordPicker } from '../../components/RecordPicker';

interface AgentClassRecord {
  id: string;
  reference: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  requirements: unknown | null;
  requiredInformation: unknown | null;
  requiredDocumentCategories: unknown | null;
  applicableServices: unknown | null;
  applicableLimits: unknown | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

interface ClassLimitAssignmentRecord {
  id: string;
  limitProfileCode: string;
  subjectType: string;
  subjectId: string | null;
  precedence?: number;
  isActive: boolean;
  version?: number;
  effectiveFrom?: string | null;
}

interface AgentClassForm {
  reference: string;
  code: string;
  name: string;
  description: string;
  isActive: boolean;
  applicableServices: CanonicalAgentServiceCode[];
  legacyAliasesMapped: Array<{ from: string; to: CanonicalAgentServiceCode }>;
  unknownServiceTokens: string[];
  nonArrayServicesConfigured: boolean;
  discardNonCanonicalServices: boolean;
  requirements: string;
  requiredInformation: string;
  requiredDocumentCategories: string;
  applicableLimits: string;
}

const EMPTY_FORM: AgentClassForm = {
  reference: '',
  code: '',
  name: '',
  description: '',
  isActive: false,
  applicableServices: [],
  legacyAliasesMapped: [],
  unknownServiceTokens: [],
  nonArrayServicesConfigured: false,
  discardNonCanonicalServices: false,
  requirements: '',
  requiredInformation: '',
  requiredDocumentCategories: '',
  applicableLimits: '',
};

function formatJson(value: unknown | null): string {
  return value === null || value === undefined ? '' : JSON.stringify(value, null, 2);
}

/** Service names and one-line meanings as staff say them. */
const SERVICE_WORDS: Record<string, [string, string]> = {
  WALLET_TRANSFER: ['Wallet transfers', 'Send money from the agent’s wallet to another wallet.'],
  CASH_IN: ['Cash deposits', 'Take cash and put it in a customer’s wallet.'],
  CASH_OUT: ['Cash withdrawals', 'Pay cash to a customer from their wallet.'],
  CASH_TO_CASH: ['Cash to cash', 'Take cash from one person for another person to collect.'],
  AGENT_FUNDING: ['Receive funding', 'MonieNaija can add money to the agent’s wallet.'],
  AGENT_DEFUNDING: ['Return funding', 'MonieNaija can take money back from the agent’s wallet.'],
  EXTERNAL_BANK_TRANSFER: [
    'Bank transfers',
    'Send money from the agent’s wallet to a bank account.',
  ],
};
const DOCUMENTS = [
  'ID_CARD',
  'PASSPORT_PHOTO',
  'UTILITY_BILL',
  'CAC_CERTIFICATE',
  'TAX_CERTIFICATE',
];
const INFORMATION = ['YEARS_IN_BUSINESS', 'NEAREST_LANDMARK', 'NEXT_OF_KIN', 'BANK_ACCOUNT_NUMBER'];

function serviceNames(value: unknown | null): string {
  const names = normalizeApplicableServicesInput(value).canonical.map(
    (code) => SERVICE_WORDS[code]?.[0] ?? plainWords(code),
  );
  return names.join(', ') || 'None chosen yet';
}

/** A list of things to ask for: tick the usual ones or add your own. Saved as plain codes. */
const RequirementList: React.FC<{
  title: string;
  suggestions: string[];
  raw: string;
  onChange: (value: string) => void;
}> = ({ title, suggestions, raw, onChange }) => {
  const [extra, setExtra] = useState('');
  let current: string[] = [];
  try {
    current = extractClassRequirementKeys(raw.trim() ? JSON.parse(raw) : null);
  } catch {
    current = [];
  }
  const write = (keys: string[]) => onChange(keys.length ? JSON.stringify(keys) : '');
  const all = [...suggestions, ...current.filter((key) => !suggestions.includes(key))];
  const add = () => {
    const key = extra
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (key && !current.includes(key)) write([...current, key]);
    setExtra('');
  };
  return (
    <div className="mn-requirements" role="group" aria-label={title}>
      <strong>{title}</strong>
      {all.map((key) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={current.includes(key)}
            onChange={(event) =>
              write(
                event.target.checked
                  ? [...current, key]
                  : current.filter((existing) => existing !== key),
              )
            }
          />
          {plainWords(key)}
        </label>
      ))}
      <div className="mn-requirements__add">
        <input
          aria-label={`Add to ${title.toLowerCase()}`}
          placeholder="Something else"
          maxLength={60}
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button type="button" disabled={!extra.trim()} onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
};

function toForm(agentClass: AgentClassRecord): AgentClassForm {
  const normalizedServices = normalizeApplicableServicesInput(agentClass.applicableServices);
  return {
    reference: agentClass.reference ?? '',
    code: agentClass.code ?? '',
    name: agentClass.name ?? '',
    description: agentClass.description ?? '',
    isActive: Boolean(agentClass.isActive),
    applicableServices: normalizedServices.canonical,
    legacyAliasesMapped: normalizedServices.legacyAliasesMapped,
    unknownServiceTokens: normalizedServices.unknownTokens,
    nonArrayServicesConfigured: normalizedServices.nonArrayConfigured,
    discardNonCanonicalServices: false,
    requirements: formatJson(agentClass.requirements),
    requiredInformation: formatJson(agentClass.requiredInformation),
    requiredDocumentCategories: formatJson(agentClass.requiredDocumentCategories),
    applicableLimits: formatJson(agentClass.applicableLimits),
  };
}

function parseJsonField(raw: string, label: string): unknown | null {
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} is not written correctly.`);
  }
}

export const AgentClassesScreen: React.FC<{
  onClassGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({ onClassGuardChange }) => {
  const { principal, sessionId } = useAuthStore();
  const hasFunction = (functionCode: string) =>
    Boolean(
      principal &&
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type) &&
      principal.scopes.includes(functionCode),
    );
  const canView = hasFunction('agent.view');
  const canManage = hasFunction('agent.manage_classes') && !principal?.readOnlyPrincipal;
  const canViewLimits = hasFunction('limit.view');
  const canModifyLimits = hasFunction('limit.modify') && !principal?.readOnlyPrincipal;

  const key = JSON.stringify([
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
  return (
    <AgentClassesWorkspace
      key={key}
      canView={canView}
      canManage={canManage}
      canViewLimits={canViewLimits}
      canModifyLimits={canModifyLimits}
      onClassGuardChange={onClassGuardChange}
    />
  );
};

const AgentClassesWorkspace: React.FC<{
  canView: boolean;
  canManage: boolean;
  canViewLimits: boolean;
  canModifyLimits: boolean;
  onClassGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({ canView, canManage, canViewLimits, canModifyLimits, onClassGuardChange }) => {
  const listGeneration = useRef(0);
  const limitGeneration = useRef(0);
  const mutationGeneration = useRef(0);
  const mutationLock = useRef(false);
  const formBaseline = useRef<AgentClassForm>(EMPTY_FORM);
  const [pendingNavigation, setPendingNavigation] = useState<
    AgentClassRecord | 'create' | 'close' | null
  >(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const navigationTrigger = useRef<HTMLElement | null>(null);
  const restoreNavigationFocus = useRef(false);
  const [classUnconfirmed, setClassUnconfirmed] = useState(false);
  const [classNeedsRefresh, setClassNeedsRefresh] = useState(false);
  const [limitUnconfirmedClassId, setLimitUnconfirmedClassId] = useState<string | null>(null);
  useEffect(() => {
    if (pendingNavigation) keepEditingRef.current?.focus();
    else if (restoreNavigationFocus.current) {
      restoreNavigationFocus.current = false;
      navigationTrigger.current?.focus();
    }
  }, [pendingNavigation]);
  useEffect(
    () => () => {
      listGeneration.current += 1;
      limitGeneration.current += 1;
      mutationGeneration.current += 1;
    },
    [],
  );
  const [items, setItems] = useState<AgentClassRecord[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<AgentClassRecord | null>(null);
  const [form, setForm] = useState<AgentClassForm>(EMPTY_FORM);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [message, setMessage] = useState('');

  // Agent class limit assignments state (limit.view read / limit.modify write)
  const [classLimitsLoaded, setClassLimitsLoaded] = useState(false);
  const [classLimitsLoading, setClassLimitsLoading] = useState(false);
  const [classLimitsBusy, setClassLimitsBusy] = useState(false);
  const [classLimitsError, setClassLimitsError] = useState('');
  const [classLimitsMsg, setClassLimitsMsg] = useState('');
  const [classLimits, setClassLimits] = useState<ClassLimitAssignmentRecord[]>([]);
  const [classLimitsPage, setClassLimitsPage] = useState<{
    page: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  } | null>(null);
  const [classLimitProfileCode, setClassLimitProfileCode] = useState('');
  const classBusy = saving || classLimitsBusy;
  const classGuard =
    classBusy ||
    classUnconfirmed ||
    Boolean(limitUnconfirmedClassId) ||
    Boolean(classLimitProfileCode.trim()) ||
    ((creating || Boolean(selected)) &&
      JSON.stringify(form) !== JSON.stringify(formBaseline.current));
  useEffect(() => {
    onClassGuardChange?.(classGuard, classBusy);
  }, [onClassGuardChange, classGuard, classBusy]);
  useEffect(() => () => onClassGuardChange?.(false, false), [onClassGuardChange]);
  useEffect(() => {
    if (!classGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [classGuard]);

  const resetClassLimitsState = () => {
    limitGeneration.current += 1;
    mutationGeneration.current += 1;
    setClassLimitsLoading(false);
    setClassLimitsLoaded(false);
    setClassLimits([]);
    setClassLimitsPage(null);
    setClassLimitsError('');
    setClassLimitsMsg('');
    setClassLimitProfileCode('');
  };

  const loadClasses = useCallback(async () => {
    if (!canView) return;
    const request = ++listGeneration.current;
    setLoading(true);
    setListError('');
    try {
      const response: unknown = await ApiClient.get('/internal/agents/classes');
      const rows = Array.isArray(response)
        ? response
        : (response as { data?: unknown } | null)?.data;
      if (
        !Array.isArray(rows) ||
        rows.some(
          (row) =>
            !row ||
            typeof row.id !== 'string' ||
            typeof row.reference !== 'string' ||
            typeof row.code !== 'string' ||
            typeof row.name !== 'string' ||
            typeof row.isActive !== 'boolean' ||
            !Number.isSafeInteger(row.version) ||
            row.version < 1,
        )
      )
        throw new Error('Agent classes could not be read.');
      if (request === listGeneration.current) {
        setItems(rows as AgentClassRecord[]);
        setClassNeedsRefresh(false);
      }
    } catch (loadError) {
      if (request === listGeneration.current) {
        setItems([]);
        setListError(
          loadError instanceof Error ? loadError.message : 'The agent classes could not be loaded.',
        );
      }
    } finally {
      if (request === listGeneration.current) setLoading(false);
    }
  }, [canView]);

  useEffect(() => {
    if (canView) void loadClasses();
  }, [canView, loadClasses]);

  const applyChooseClass = (agentClass: AgentClassRecord) => {
    setSelected(agentClass);
    setCreating(false);
    const next = toForm(agentClass);
    formBaseline.current = next;
    setForm(next);
    setError('');
    setMessage('');
    resetClassLimitsState();
  };

  const applyStartCreate = () => {
    formBaseline.current = EMPTY_FORM;
    setSelected(null);
    setCreating(true);
    setForm(EMPTY_FORM);
    setError('');
    setMessage('');
    resetClassLimitsState();
  };

  const navigateEditor = (target: AgentClassRecord | 'create' | 'close') => {
    if (
      mutationLock.current ||
      saving ||
      classLimitsBusy ||
      pendingNavigation ||
      ((classNeedsRefresh || classUnconfirmed) && target !== 'close')
    )
      return;
    if (
      (creating || selected) &&
      (JSON.stringify(form) !== JSON.stringify(formBaseline.current) ||
        Boolean(classLimitProfileCode.trim()) ||
        classUnconfirmed)
    ) {
      navigationTrigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingNavigation(target);
      return;
    }
    applyNavigation(target);
  };

  const applyNavigation = (target: AgentClassRecord | 'create' | 'close') => {
    setPendingNavigation(null);
    if (target === 'close') {
      setCreating(false);
      setSelected(null);
      setForm(EMPTY_FORM);
      resetClassLimitsState();
      return;
    }
    if (classNeedsRefresh || classUnconfirmed) return;
    if (target === 'create') applyStartCreate();
    else {
      const current = items.find(
        (item) => item.id === target.id && item.version === target.version,
      );
      if (!current) {
        setError('The list has changed. Choose the class again.');
        return;
      }
      applyChooseClass(current);
    }
  };

  const changeField = <K extends keyof AgentClassForm>(key: K, value: AgentClassForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const toggleCanonicalService = (code: CanonicalAgentServiceCode, checked: boolean) => {
    setForm((current) => {
      const nextSet = new Set(current.applicableServices);
      if (checked) nextSet.add(code);
      else nextSet.delete(code);
      const ordered = CANONICAL_AGENT_SERVICES.map((service) => service.code).filter(
        (serviceCode) => nextSet.has(serviceCode),
      );
      return { ...current, applicableServices: ordered };
    });
  };

  const loadClassLimitAssignments = async (agentClassId: string, page = 1) => {
    if (!canViewLimits) return;
    const request = ++limitGeneration.current;
    setClassLimitsLoading(true);
    setClassLimitsLoaded(false);
    setClassLimits([]);
    setClassLimitsPage(null);
    setClassLimitsError('');
    try {
      const res: any = await ApiClient.get(
        `/internal/limit-assignments/agent-class/${encodeURIComponent(agentClassId)}?page=${page}&limit=20`,
      );
      if (
        !res ||
        res.page !== page ||
        !Number.isSafeInteger(res.limit) ||
        res.limit < 1 ||
        !Number.isSafeInteger(res.total) ||
        res.total < 0 ||
        !Number.isSafeInteger(res.totalPages) ||
        res.totalPages !== Math.ceil(res.total / res.limit) ||
        res.hasNextPage !== page < res.totalPages ||
        !Array.isArray(res.data) ||
        res.data.length > res.limit ||
        res.data.some(
          (row: any) =>
            !row ||
            typeof row.id !== 'string' ||
            !row.id.trim() ||
            typeof row.limitProfileCode !== 'string' ||
            !row.limitProfileCode.trim() ||
            row.subjectType !== 'AGENT_CLASS' ||
            row.subjectId !== agentClassId ||
            typeof row.isActive !== 'boolean',
        )
      ) {
        throw new Error('The limits for this class could not be read.');
      }
      if (request !== limitGeneration.current) return;
      setClassLimits(res.data);
      setClassLimitsPage({
        page,
        total: res.total,
        totalPages: res.totalPages,
        hasNextPage: res.hasNextPage,
      });
      setClassLimitsLoaded(true);
    } catch (err: any) {
      if (request === limitGeneration.current)
        setClassLimitsError(err?.message || 'The limits for this class could not be loaded.');
    } finally {
      if (request === limitGeneration.current) setClassLimitsLoading(false);
    }
  };

  // Opening a class shows the limits it already has.
  const loadLimitsRef = useRef(loadClassLimitAssignments);
  loadLimitsRef.current = loadClassLimitAssignments;
  const openClassId = selected?.id;
  useEffect(() => {
    if (openClassId) void loadLimitsRef.current(openClassId);
  }, [openClassId]);

  const matchesLimitReceipt = (
    row: any,
    classId: string,
    code: string,
    active: boolean,
    id?: string,
    version?: number,
  ) =>
    row &&
    typeof row.id === 'string' &&
    !!row.id.trim() &&
    (!id || row.id === id) &&
    row.subjectType === 'AGENT_CLASS' &&
    row.subjectId === classId &&
    row.limitProfileCode === code &&
    row.isActive === active &&
    Number.isSafeInteger(row.version) &&
    row.version > (version ?? 0);

  const assignClassLimitProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selected ||
      !canModifyLimits ||
      classLimitsBusy ||
      saving ||
      classLimitsLoading ||
      Boolean(limitUnconfirmedClassId) ||
      classUnconfirmed ||
      mutationLock.current ||
      pendingNavigation
    )
      return;
    const code = classLimitProfileCode.trim().toUpperCase();
    if (!/^[A-Z0-9_]{3,80}$/.test(code)) {
      setClassLimitsError('Choose a set of limits from the list.');
      return;
    }
    const request = ++mutationGeneration.current;
    mutationLock.current = true;
    setClassLimitsBusy(true);
    setClassLimitsError('');
    setClassLimitsMsg('');
    try {
      const receipt = await ApiClient.post('/internal/limit-assignments', {
        subjectType: 'AGENT_CLASS',
        subjectId: selected.id,
        limitProfileCode: code,
      });
      if (request !== mutationGeneration.current) return;
      if (!matchesLimitReceipt(receipt, selected.id, code, true))
        throw new Error('We could not confirm it. Refresh and check.');
      setClassLimitProfileCode('');
      setClassLimitsMsg(
        canViewLimits
          ? `${plainWords(code)} now applies to ${selected.name}.`
          : `${plainWords(code)} now applies to ${selected.name}. Your role cannot see limits already given.`,
      );
      if (canViewLimits) {
        await loadClassLimitAssignments(selected.id);
      }
    } catch (err: any) {
      if (request === mutationGeneration.current) {
        setClassLimitsLoaded(false);
        setClassLimits([]);
        setClassLimitsPage(null);
        setLimitUnconfirmedClassId(selected.id);
        setClassLimitsError(
          'We could not confirm it. Check the class limits before you try again.',
        );
      }
    } finally {
      mutationLock.current = false;
      if (request === mutationGeneration.current) setClassLimitsBusy(false);
    }
  };

  const toggleClassLimitAssignment = async (assignment: ClassLimitAssignmentRecord) => {
    if (
      !selected ||
      !canModifyLimits ||
      classLimitsBusy ||
      saving ||
      classLimitsLoading ||
      Boolean(limitUnconfirmedClassId) ||
      classUnconfirmed ||
      mutationLock.current ||
      pendingNavigation ||
      !Number.isSafeInteger(assignment.version) ||
      (assignment.version ?? 0) < 1
    )
      return;
    const request = ++mutationGeneration.current;
    mutationLock.current = true;
    setClassLimitsBusy(true);
    setClassLimitsError('');
    setClassLimitsMsg('');
    try {
      const receipt = await ApiClient.patch(
        `/internal/limit-assignments/${encodeURIComponent(assignment.id)}`,
        {
          subjectType: 'AGENT_CLASS',
          isActive: !assignment.isActive,
          version: assignment.version,
        },
      );
      if (request !== mutationGeneration.current) return;
      if (
        !matchesLimitReceipt(
          receipt,
          selected.id,
          assignment.limitProfileCode,
          !assignment.isActive,
          assignment.id,
          assignment.version,
        )
      )
        throw new Error('We could not confirm it. Refresh and check.');
      setClassLimitsMsg(
        `${plainWords(assignment.limitProfileCode)}: ${assignment.isActive ? 'switched off' : 'switched on'}.`,
      );
      if (canViewLimits) {
        await loadClassLimitAssignments(selected.id, classLimitsPage?.page ?? 1);
      }
    } catch (err: any) {
      if (request === mutationGeneration.current) {
        setClassLimitsLoaded(false);
        setClassLimits([]);
        setClassLimitsPage(null);
        setLimitUnconfirmedClassId(selected.id);
        setClassLimitsError('We could not confirm it. Refresh and check before you try again.');
      }
    } finally {
      mutationLock.current = false;
      if (request === mutationGeneration.current) setClassLimitsBusy(false);
    }
  };

  const selectedStale = Boolean(
    selected &&
    !creating &&
    (!items.find((item) => item.id === selected.id) ||
      items.find((item) => item.id === selected.id)?.version !== selected.version),
  );

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canManage ||
      saving ||
      classLimitsBusy ||
      classLimitsLoading ||
      loading ||
      !!listError ||
      selectedStale ||
      classUnconfirmed ||
      Boolean(limitUnconfirmedClassId) ||
      mutationLock.current ||
      pendingNavigation
    )
      return;
    setError('');
    setMessage('');

    const hasUnresolvedNonCanonical =
      (form.unknownServiceTokens.length > 0 || form.nonArrayServicesConfigured) &&
      !form.discardNonCanonicalServices;
    if (hasUnresolvedNonCanonical) {
      setError('Tick the box to remove the old service settings, then save again.');
      return;
    }

    if (!form.name.trim()) {
      setError('Class name is required.');
      return;
    }

    const request = ++mutationGeneration.current;
    let writeStarted = false;
    mutationLock.current = true;
    try {
      const config = {
        requirements: parseJsonField(form.requirements, 'Requirements'),
        requiredInformation: parseJsonField(form.requiredInformation, 'Required information'),
        requiredDocumentCategories: parseJsonField(
          form.requiredDocumentCategories,
          'Papers we ask for',
        ),
        applicableServices: form.applicableServices.length > 0 ? form.applicableServices : null,
        applicableLimits: parseJsonField(form.applicableLimits, 'Limits'),
      };
      setSaving(true);

      if (creating) {
        const body: Record<string, unknown> = {
          name: form.name.trim(),
          isActive: form.isActive,
          ...config,
        };
        if (form.reference.trim()) body.reference = form.reference.trim();
        if (form.code.trim()) body.code = form.code.trim();
        if (form.description.trim()) body.description = form.description.trim();
        writeStarted = true;
        const created = await ApiClient.post<AgentClassRecord>('/internal/agents/classes', body);
        if (request !== mutationGeneration.current) return;
        if (
          !created ||
          typeof created.id !== 'string' ||
          !created.id.trim() ||
          typeof created.reference !== 'string' ||
          !created.reference.trim() ||
          typeof created.code !== 'string' ||
          !created.code.trim() ||
          created.name !== form.name.trim() ||
          created.isActive !== form.isActive ||
          !Number.isSafeInteger(created.version) ||
          created.version < 1 ||
          (form.reference.trim() && created.reference !== form.reference.trim()) ||
          (form.code.trim() && created.code !== form.code.trim())
        )
          throw new Error('We could not confirm the new class. Refresh and check.');
        setMessage(
          form.isActive
            ? `${created.name} is ready. You can register agents in this class.`
            : `${created.name} is saved. Switch it on when it is ready to use.`,
        );
        setSelected(created);
        setCreating(false);
        formBaseline.current = toForm(created);
        setForm(formBaseline.current);
        await loadClasses();
      } else if (selected) {
        writeStarted = true;
        const updated = await ApiClient.patch<AgentClassRecord>(
          `/internal/agents/classes/${encodeURIComponent(selected.id)}`,
          {
            name: form.name.trim(),
            description: form.description.trim() || null,
            isActive: form.isActive,
            ...config,
            expectedVersion: selected.version,
          },
        );
        if (request !== mutationGeneration.current) return;
        if (
          !updated ||
          updated.id !== selected.id ||
          updated.reference !== selected.reference ||
          updated.code !== selected.code ||
          updated.name !== form.name.trim() ||
          updated.isActive !== form.isActive ||
          !Number.isSafeInteger(updated.version) ||
          updated.version <= selected.version
        )
          throw new Error('We could not confirm the change. Refresh and check.');
        setMessage(`${updated.name} is saved.`);
        setSelected(updated);
        formBaseline.current = toForm(updated);
        setForm(formBaseline.current);
        await loadClasses();
      }
    } catch (saveError) {
      if (request === mutationGeneration.current && writeStarted) {
        listGeneration.current++;
        setLoading(false);
        setClassUnconfirmed(true);
        setClassNeedsRefresh(true);
      }
      if (request === mutationGeneration.current)
        setError(
          `${saveError instanceof Error ? saveError.message : 'The class could not be saved.'} ` +
            'Refresh the list and check before you try again.',
        );
    } finally {
      mutationLock.current = false;
      if (request === mutationGeneration.current) setSaving(false);
    }
  };

  if (!canView) {
    return (
      <div className="mn-operational" style={styles.wrap}>
        <DeniedState
          title="Agent classes & services is not available"
          description="Your role cannot see agent classes."
          requiredFunction="agent.view"
        />
      </div>
    );
  }

  const matchingItems = items.filter((item) => {
    const query = search.trim().toLocaleLowerCase();
    return (
      (statusFilter === 'all' || item.isActive === (statusFilter === 'active')) &&
      (!query ||
        [item.reference, item.code, item.name].some((value) =>
          value.toLocaleLowerCase().includes(query),
        ))
    );
  });

  return (
    <div
      className={`mn-operational mn-agent-classes${creating || selected ? ' mn-agent-classes--editing' : ''}`}
      style={styles.wrap}
    >
      <PageHeader
        breadcrumb={['Agents', 'Agent classes']}
        title="Agent classes"
        description="A class decides which services an agent can offer and what they must provide to join."
        actions={
          <div style={styles.headerActions}>
            <button
              type="button"
              onClick={() => void loadClasses()}
              style={styles.secondaryButton}
              disabled={loading || saving || classLimitsBusy || Boolean(pendingNavigation)}
            >
              Refresh
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => navigateEditor('create')}
                style={styles.primaryButton}
                disabled={
                  loading ||
                  saving ||
                  classLimitsBusy ||
                  !!listError ||
                  classNeedsRefresh ||
                  classUnconfirmed ||
                  Boolean(pendingNavigation)
                }
              >
                New agent class
              </button>
            )}
          </div>
        }
      />

      {!canManage && (
        <div
          style={styles.governanceBanner}
          role="note"
          data-testid="agent-classes-readonly-governance"
        >
          You can view agent classes but not change them.
        </div>
      )}
      {classUnconfirmed && (
        <div style={styles.warningBox} role="status">
          We could not confirm that the last change was saved. Refresh the list and check the class
          before you try again.{' '}
          {!classNeedsRefresh && !loading && !listError && (
            <button
              type="button"
              style={styles.smallButton}
              onClick={() => {
                if (
                  (creating || selected) &&
                  !window.confirm(
                    'Close the form you were editing? Anything not saved will be lost.',
                  )
                )
                  return;
                setCreating(false);
                setSelected(null);
                setForm(EMPTY_FORM);
                formBaseline.current = EMPTY_FORM;
                resetClassLimitsState();
                setError('');
                setClassUnconfirmed(false);
              }}
            >
              I have checked it
            </button>
          )}
        </div>
      )}
      {listError && (
        <ErrorState
          title="Agent classes could not be loaded"
          description="Check your connection and try again. Anything you typed is still here."
          onRetry={() => void loadClasses()}
          retryLabel="Try again"
        />
      )}
      {error && (loading || Boolean(listError) || !(creating || selected)) && (
        <div style={styles.error} role="alert">
          {error}
        </div>
      )}
      {message && (loading || Boolean(listError) || !(creating || selected)) && (
        <div style={styles.success} role="status">
          {message}
        </div>
      )}

      <div id="class-catalogue" className="mn-agent-class-filters">
        <WorkspaceFilterTabs
          label="Class state"
          value={statusFilter}
          options={[
            { value: 'all', label: `All (${items.length})` },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
          onChange={setStatusFilter}
        />
        <label>
          Find a class
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Class name"
          />
        </label>
      </div>
      {loading ? (
        <LoadingState label="Loading Agent classes…" />
      ) : listError ? null : items.length === 0 ? (
        <EmptyState
          title="No agent classes yet"
          description="Create the first class. Agents can only be registered once there is an active class."
        />
      ) : matchingItems.length === 0 ? (
        <EmptyState title="No class matches" description="Try another name, or show all classes." />
      ) : (
        <div style={styles.tableWrap} role="region" aria-label="Agent classes" tabIndex={0}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th>Class</th>
                <th>Services</th>
                <th>Status</th>
                <th>
                  <span className="mn-visually-hidden">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matchingItems.map((item) => (
                <tr key={item.id}>
                  <td>
                    <strong>{item.name}</strong>
                    {item.description ? <small>{item.description}</small> : null}
                  </td>
                  <td>{serviceNames(item.applicableServices)}</td>
                  <td>
                    <span className={`th-status th-tone--${item.isActive ? 'active' : 'draft'}`}>
                      {item.isActive ? 'Active' : 'Not active'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => navigateEditor(item)}
                      disabled={
                        saving ||
                        classLimitsBusy ||
                        classNeedsRefresh ||
                        classUnconfirmed ||
                        Boolean(pendingNavigation)
                      }
                      style={styles.smallButton}
                    >
                      {canManage ? 'Edit' : 'View'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !listError && (creating || selected) && (
        <section
          className="mn-agent-class-editor"
          style={styles.editor}
          aria-label={creating ? 'Create Agent class' : 'Agent class details'}
        >
          <div className="mn-agent-class-editor-header" style={styles.editorHeader}>
            <div>
              <h2 style={styles.sectionTitle}>{creating ? 'New agent class' : selected?.name}</h2>
              <p className="mn-agent-class-editor-note">
                {creating
                  ? 'Name the class, choose its services, then save.'
                  : 'Changes apply to every agent in this class.'}
              </p>
            </div>
            <button
              type="button"
              style={styles.secondaryButton}
              disabled={saving || classLimitsBusy || Boolean(pendingNavigation)}
              onClick={() => navigateEditor('close')}
            >
              Back to classes
            </button>
          </div>
          {error && (
            <div style={styles.error} role="alert">
              {error}
            </div>
          )}
          {message && (
            <div style={styles.success} role="status">
              {message}
            </div>
          )}
          {pendingNavigation && (
            <div role="group" aria-label="Discard class changes" style={styles.warningBox}>
              <p>Close without saving your changes?</p>
              <button
                ref={keepEditingRef}
                type="button"
                style={styles.secondaryButton}
                onClick={() => {
                  restoreNavigationFocus.current = true;
                  setPendingNavigation(null);
                }}
              >
                Keep editing
              </button>{' '}
              <button
                type="button"
                style={styles.secondaryButton}
                onClick={() => applyNavigation(pendingNavigation)}
              >
                Leave
              </button>
            </div>
          )}

          {selectedStale && (
            <div style={styles.warningBox} role="alert">
              Someone else changed this class. Close it and open it again before saving.
            </div>
          )}
          {canManage ? (
            <form onSubmit={save} style={styles.form}>
              <fieldset
                disabled={saving || Boolean(pendingNavigation)}
                className="mn-agent-class-fields"
              >
                <section
                  id="class-identity"
                  className="mn-agent-class-editor-section"
                  aria-labelledby="class-identity-title"
                >
                  <h3 id="class-identity-title">Class details</h3>
                  <label style={styles.label}>
                    Name
                    <input
                      aria-label="Class name"
                      required
                      value={form.name}
                      onChange={(event) => changeField('name', event.target.value)}
                      style={styles.input}
                      maxLength={160}
                    />
                  </label>
                  <label style={styles.label}>
                    Description
                    <textarea
                      aria-label="Class description"
                      value={form.description}
                      onChange={(event) => changeField('description', event.target.value)}
                      style={styles.textarea}
                      maxLength={500}
                    />
                  </label>
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(event) => changeField('isActive', event.target.checked)}
                    />
                    Ready to use. Agents can be registered in this class.
                  </label>
                </section>

                <fieldset id="class-services" style={styles.serviceFieldset} aria-label="Services">
                  <legend style={styles.serviceLegend}>What agents in this class can do</legend>
                  <div style={styles.serviceActions}>
                    <button
                      type="button"
                      style={styles.smallButton}
                      onClick={() =>
                        changeField(
                          'applicableServices',
                          CANONICAL_AGENT_SERVICES.map((service) => service.code),
                        )
                      }
                    >
                      Choose all
                    </button>
                    <button
                      type="button"
                      style={styles.smallButton}
                      onClick={() => changeField('applicableServices', [])}
                    >
                      Clear
                    </button>
                  </div>

                  {(form.unknownServiceTokens.length > 0 || form.nonArrayServicesConfigured) && (
                    <div style={styles.warningBox} role="note">
                      <div>This class has old service settings that are no longer used.</div>
                      <label style={{ ...styles.checkboxLabel, marginTop: 6 }}>
                        <input
                          type="checkbox"
                          checked={form.discardNonCanonicalServices}
                          onChange={(event) =>
                            changeField('discardNonCanonicalServices', event.target.checked)
                          }
                        />
                        Remove the old settings when I save
                      </label>
                    </div>
                  )}

                  <div style={styles.serviceGrid}>
                    {CANONICAL_AGENT_SERVICES.map((service) => {
                      const checked = form.applicableServices.includes(service.code);
                      return (
                        <label key={service.code} style={styles.serviceOption}>
                          <input
                            type="checkbox"
                            aria-label={SERVICE_WORDS[service.code]?.[0] ?? service.label}
                            checked={checked}
                            onChange={(event) =>
                              toggleCanonicalService(service.code, event.target.checked)
                            }
                          />
                          <span>
                            <strong>{SERVICE_WORDS[service.code]?.[0] ?? service.label}</strong>
                            <span style={styles.serviceDesc}>
                              {SERVICE_WORDS[service.code]?.[1] ?? service.description}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <section className="mn-agent-class-editor-section" aria-labelledby="class-needs">
                  <h3 id="class-needs">What we ask for when registering an agent</h3>
                  <div style={styles.configGrid}>
                    <RequirementList
                      title="Documents"
                      suggestions={DOCUMENTS}
                      raw={form.requiredDocumentCategories}
                      onChange={(value) => changeField('requiredDocumentCategories', value)}
                    />
                    <RequirementList
                      title="Extra information"
                      suggestions={INFORMATION}
                      raw={form.requiredInformation}
                      onChange={(value) => changeField('requiredInformation', value)}
                    />
                  </div>
                </section>
                <button
                  type="submit"
                  style={styles.primaryButton}
                  disabled={
                    saving ||
                    classLimitsBusy ||
                    classLimitsLoading ||
                    selectedStale ||
                    classUnconfirmed ||
                    Boolean(limitUnconfirmedClassId) ||
                    Boolean(pendingNavigation)
                  }
                >
                  {saving ? 'Saving…' : creating ? 'Create class' : 'Save changes'}
                </button>
              </fieldset>
            </form>
          ) : (
            <div
              id="class-identity"
              className="mn-agent-class-readonly"
              style={styles.readOnlyDetails}
            >
              <dl className="th-facts">
                <div>
                  <dt>Status</dt>
                  <dd>{selected?.isActive ? 'Active' : 'Not active'}</dd>
                </div>
                <div>
                  <dt>Description</dt>
                  <dd>{selected?.description || 'None'}</dd>
                </div>
                <div>
                  <dt>Services</dt>
                  <dd>{serviceNames(selected?.applicableServices ?? null)}</dd>
                </div>
                <div>
                  <dt>Documents we ask for</dt>
                  <dd>
                    {extractClassRequirementKeys(selected?.requiredDocumentCategories)
                      .map(plainWords)
                      .join(', ') || 'None'}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          {!creating && selected && (
            <div
              id="class-limits"
              className="mn-agent-class-limits"
              style={styles.classLimitsSection}
              aria-label="Limits for this class"
            >
              <div style={styles.editorHeader}>
                <div>
                  <h3>Limits for this class</h3>
                  <p style={styles.versionNote}>
                    These apply to every agent in the class, unless an agent has a limit of their
                    own.
                  </p>
                </div>
              </div>

              {limitUnconfirmedClassId && (
                <div role="status" style={styles.warningBox}>
                  We could not confirm the last limit change. Check the limits below before you try
                  again.
                  {selected.id === limitUnconfirmedClassId &&
                    ((canViewLimits && classLimitsLoaded) || !canViewLimits) && (
                      <div>
                        <button
                          type="button"
                          style={styles.smallButton}
                          onClick={() => setLimitUnconfirmedClassId(null)}
                        >
                          I have checked them
                        </button>
                      </div>
                    )}
                </div>
              )}
              {classLimitsError && (
                <div style={styles.error} role="alert">
                  {classLimitsError}
                </div>
              )}
              {classLimitsMsg && (
                <div style={styles.success} role="status">
                  {classLimitsMsg}
                </div>
              )}

              {canViewLimits && classLimitsLoading && (
                <p role="status" style={styles.versionNote}>
                  Loading limits…
                </p>
              )}
              {canViewLimits && !classLimitsLoaded && !classLimitsLoading && !classLimitsBusy && (
                <button
                  type="button"
                  style={styles.smallButton}
                  onClick={() => void loadClassLimitAssignments(selected.id)}
                >
                  Load the limits again
                </button>
              )}
              {canViewLimits && classLimitsLoaded && (
                <div style={{ marginTop: 8 }}>
                  {classLimits.length === 0 ? (
                    <div style={styles.versionNote}>No limits set for this class yet.</div>
                  ) : (
                    <ul style={styles.limitList}>
                      {classLimits.map((assignment) => (
                        <li key={assignment.id} style={styles.limitItem}>
                          <span>
                            {plainWords(assignment.limitProfileCode)}{' '}
                            <span
                              className={`th-status th-tone--${assignment.isActive ? 'active' : 'draft'}`}
                            >
                              {assignment.isActive ? 'Active' : 'Not active'}
                            </span>
                          </span>
                          {canModifyLimits && (
                            <button
                              type="button"
                              style={styles.smallButton}
                              disabled={
                                classLimitsBusy ||
                                classLimitsLoading ||
                                saving ||
                                Boolean(limitUnconfirmedClassId) ||
                                classUnconfirmed ||
                                Boolean(pendingNavigation) ||
                                !Number.isSafeInteger(assignment.version) ||
                                (assignment.version ?? 0) < 1
                              }
                              title={
                                !Number.isSafeInteger(assignment.version) ||
                                (assignment.version ?? 0) < 1
                                  ? 'Refresh before you change this.'
                                  : undefined
                              }
                              onClick={() => void toggleClassLimitAssignment(assignment)}
                            >
                              {assignment.isActive ? 'Switch off' : 'Switch on'}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {classLimitsPage &&
                    (classLimitsPage.totalPages > 1 || classLimitsPage.page > 1) && (
                      <nav aria-label="Pages of limits" style={styles.inlineLimitForm}>
                        <button
                          type="button"
                          style={styles.smallButton}
                          disabled={classLimitsPage.page <= 1 || classLimitsBusy || saving}
                          onClick={() =>
                            void loadClassLimitAssignments(selected.id, classLimitsPage.page - 1)
                          }
                        >
                          Previous
                        </button>
                        <span>
                          Page {classLimitsPage.page} of {Math.max(classLimitsPage.totalPages, 1)} ·{' '}
                          {classLimitsPage.total} limits
                        </span>
                        <button
                          type="button"
                          style={styles.smallButton}
                          disabled={!classLimitsPage.hasNextPage || classLimitsBusy || saving}
                          onClick={() =>
                            void loadClassLimitAssignments(selected.id, classLimitsPage.page + 1)
                          }
                        >
                          Next
                        </button>
                      </nav>
                    )}
                </div>
              )}

              {canModifyLimits && (
                <form
                  onSubmit={assignClassLimitProfile}
                  style={styles.inlineLimitForm}
                  aria-label="Give limits to an agent class"
                >
                  <RecordPicker
                    kind="limitProfile"
                    label="Give limits"
                    value={classLimitProfileCode}
                    onChange={(code) => setClassLimitProfileCode(code)}
                    disabled={classLimitsBusy || classLimitsLoading || saving}
                  />
                  <button
                    type="submit"
                    style={styles.smallButton}
                    disabled={
                      classLimitsBusy ||
                      classLimitsLoading ||
                      saving ||
                      Boolean(limitUnconfirmedClassId) ||
                      classUnconfirmed ||
                      Boolean(pendingNavigation)
                    }
                  >
                    Add limit
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    padding: 'clamp(16px, 3vw, 32px)',
    maxWidth: 1250,
    color: 'var(--mn-text-primary, #132b25)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    flexWrap: 'wrap',
  },
  title: { margin: '0 0 6px', color: 'var(--mn-nav-surface-deep, #082f23)', fontSize: 22 },
  subtitle: { margin: 0, color: 'var(--mn-text-secondary, #52655f)', fontSize: 13 },
  headerActions: { display: 'flex', gap: 8 },
  notice: {
    margin: '18px 0',
    padding: 12,
    border: '1px solid #FCD34D',
    borderRadius: 8,
    background: '#FFFBEB',
    color: '#78350F',
    fontSize: 13,
    lineHeight: 1.5,
  },
  governanceBanner: {
    margin: '0 0 12px',
    padding: 11,
    border: '1px solid #BFDBFE',
    borderRadius: 8,
    background: '#EFF6FF',
    color: '#1E3A8A',
    fontSize: 12,
    lineHeight: 1.5,
  },
  warningBox: {
    margin: '0 0 12px',
    padding: 11,
    border: '1px solid #FDBA74',
    borderRadius: 8,
    background: '#FFF7ED',
    color: '#9A3412',
    fontSize: 12,
    lineHeight: 1.5,
  },
  primaryButton: {
    padding: '9px 14px',
    border: '1px solid var(--mn-action-primary, #0b624a)',
    borderRadius: 6,
    color: '#fff',
    background: 'var(--mn-action-primary, #0b624a)',
    cursor: 'pointer',
    fontWeight: 700,
  },
  secondaryButton: {
    padding: '8px 12px',
    border: '1px solid #CBD5E1',
    borderRadius: 6,
    background: '#fff',
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
  },
  smallButton: {
    padding: '5px 9px',
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    background: '#fff',
    cursor: 'pointer',
    fontSize: 12,
  },
  error: {
    padding: 11,
    marginBottom: 12,
    border: '1px solid #FCA5A5',
    borderRadius: 6,
    background: '#FEF2F2',
    color: '#991B1B',
    fontSize: 13,
  },
  success: {
    padding: 11,
    marginBottom: 12,
    border: '1px solid #6EE7B7',
    borderRadius: 6,
    background: '#ECFDF5',
    color: '#065F46',
    fontSize: 13,
  },
  loading: { padding: 24, textAlign: 'center', color: 'var(--mn-text-secondary, #52655f)' },
  empty: {
    padding: 24,
    color: 'var(--mn-text-secondary, #52655f)',
    textAlign: 'center',
    background: '#fff',
    border: '1px dashed #CBD5E1',
    borderRadius: 8,
  },
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
  },
  table: { width: '100%', borderCollapse: 'collapse', minWidth: 750, fontSize: 13 },
  active: {
    padding: '3px 8px',
    borderRadius: 12,
    background: '#ECFDF5',
    color: '#065F46',
    fontSize: 11,
    fontWeight: 700,
  },
  inactive: {
    padding: '3px 8px',
    borderRadius: 12,
    background: 'var(--mn-surface-sunken, #eef3f0)',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 11,
    fontWeight: 700,
  },
  editor: {
    marginTop: 20,
    padding: 16,
    background: '#fff',
    border: '1px solid #CBD5E1',
    borderRadius: 8,
  },
  editorHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  sectionTitle: { margin: 0, color: 'var(--mn-nav-surface-deep, #082f23)', fontSize: 16 },
  subSectionTitle: {
    margin: '0 0 4px',
    color: 'var(--mn-nav-surface-deep, #082f23)',
    fontSize: 14,
  },
  form: { display: 'flex', flexDirection: 'column', gap: 12 },
  label: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    color: 'var(--mn-text-primary, #132b25)',
    fontSize: 12,
    fontWeight: 600,
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: 9,
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    font: 'inherit',
    fontWeight: 400,
  },
  inlineInput: {
    padding: '7px 9px',
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    font: 'inherit',
    fontSize: 12,
    minWidth: 240,
  },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: 68,
    padding: 9,
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    font: 'inherit',
    fontWeight: 400,
    resize: 'vertical',
  },
  jsonArea: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: 112,
    padding: 9,
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    fontFamily: 'ui-monospace, SFMono-Regular, monospace',
    fontSize: 12,
    fontWeight: 400,
    resize: 'vertical',
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    color: 'var(--mn-text-primary, #132b25)',
    fontSize: 13,
  },
  serviceFieldset: {
    margin: 0,
    padding: 12,
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
    background: 'var(--mn-surface-canvas, #f5f8f6)',
  },
  serviceLegend: {
    padding: '0 6px',
    fontSize: 12,
    fontWeight: 700,
    color: 'var(--mn-nav-surface-deep, #082f23)',
  },
  serviceActions: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 },
  serviceGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))',
    gap: 8,
  },
  serviceOption: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
    padding: 8,
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 6,
    fontSize: 12,
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
  },
  serviceDesc: {
    display: 'block',
    marginTop: 2,
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 11,
  },
  configGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
    gap: 12,
  },
  versionNote: { margin: 0, color: 'var(--mn-text-secondary, #52655f)', fontSize: 12 },
  readOnlyDetails: { display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 },
  pre: {
    padding: 10,
    margin: '6px 0 0',
    maxHeight: 240,
    overflow: 'auto',
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: 5,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  classLimitsSection: {
    marginTop: 18,
    paddingTop: 14,
    borderTop: '1px solid var(--mn-border-subtle, #dde7e2)',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  limitList: {
    listStyle: 'none',
    padding: 0,
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  limitItem: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    padding: '6px 8px',
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 6,
    fontSize: 12,
  },
  inlineLimitForm: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: 6,
  },
};
