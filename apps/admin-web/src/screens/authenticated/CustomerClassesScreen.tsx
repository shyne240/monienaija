import React, { useCallback, useEffect, useState } from 'react';
import './commercial-config.css';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  UnavailableState,
} from '../../design-system/workflow-states';
import './operational-surfaces.css';

interface CustomerClass {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  status: string;
  enabled: boolean;
  configurationStatus: string;
  isDefault: boolean;
  version: number;
}

interface SegmentLimitAssignment {
  id: string;
  limitProfileCode: string;
  subjectType: string;
  segmentCode?: string | null;
  precedence?: number;
  isActive: boolean;
  version?: number;
  effectiveFrom?: string;
  effectiveTo?: string | null;
}

interface ClassFeeRule {
  id: string;
  productCode: string;
  currency: string;
  customerClassCode?: string | null;
  flatFeeMinor?: string | null;
  percentageBps?: number | null;
  priority?: number;
  isActive: boolean;
}

interface TierDefaultMapping {
  tier: 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3';
  classId: string | null;
  classCode: string | null;
  className: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED';
  approvedAt: string | null;
  approvedBy: string | null;
  approvalId: string | null;
  reason: string | null;
  globalDefaultClassCodeAtMigration: string | null;
  classUsable: boolean;
  version: number;
}

interface TierDefaultsView {
  mappings: TierDefaultMapping[];
  globalDefault: { classId: string; classCode: string; className: string } | null;
  allApproved: boolean;
  pendingApprovalCount: number;
}

interface TierDefaultProposalRecord {
  id: string;
  status: string;
  requesterPrincipalId: string;
  approvedBy: string | null;
  reason?: string | null;
  policy?: {
    requestDetails?: {
      tierDefaults?: Record<string, string>;
      reason?: string;
    };
  } | null;
}

interface CustomerClassesScreenProps {
  /** C15 — "Review assignment" opens the customer directory, where per-customer class
   * assignment (C16) lives inside Customer 360. Optional: without it the action is omitted. */
  onOpenCustomerDirectory?: () => void;
}

// C23 verified-state boundary: preparing a customer-class configuration
// reads the catalogue, tier-default mappings and pending proposals, and
// submits proposals for independent approval. Unchecked casts could crash
// the catalogue (name.toLowerCase), present a coerced allApproved flag, or
// execute an approved proposal with the operator's current draft instead
// of the payload that was actually approved.
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonBlankText = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
const isToken = (value: unknown): value is string =>
  isNonBlankText(value) && value === value.trim() && !/\s/.test(value);
const isOptionalText = (value: unknown): boolean => value == null || isNonBlankText(value);
const isVerifiedDate = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/.test(value) &&
  Number.isFinite(Date.parse(value));

export function validCustomerClassList(value: unknown): value is CustomerClass[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  const codes = new Set<string>();
  let defaults = 0;
  for (const item of value) {
    if (!isPlainRecord(item)) return false;
    if (!isToken(item.id) || !isToken(item.code) || !isNonBlankText(item.name)) return false;
    if (ids.has(item.id) || codes.has(item.code.toUpperCase())) return false;
    ids.add(item.id);
    codes.add(item.code.toUpperCase());
    if (
      ('description' in item && !isOptionalText(item.description)) ||
      ('status' in item && !isToken(item.status)) ||
      ('configurationStatus' in item && !isToken(item.configurationStatus)) ||
      ('enabled' in item && typeof item.enabled !== 'boolean') ||
      ('isDefault' in item && typeof item.isDefault !== 'boolean') ||
      ('version' in item &&
        !(
          typeof item.version === 'number' &&
          Number.isSafeInteger(item.version) &&
          item.version >= 1
        ))
    )
      return false;
    if (item.isDefault === true) defaults += 1;
  }
  return defaults <= 1;
}

export function validTierDefaultsView(value: unknown): value is TierDefaultsView {
  if (!isPlainRecord(value) || !Array.isArray(value.mappings)) return false;
  const tiers = new Set<string>();
  let pending = 0;
  for (const mapping of value.mappings) {
    if (!isPlainRecord(mapping)) return false;
    if (!['LEVEL_1', 'LEVEL_2', 'LEVEL_3'].includes(mapping.tier as string)) return false;
    if (tiers.has(mapping.tier as string)) return false;
    tiers.add(mapping.tier as string);
    if (!['PENDING_APPROVAL', 'APPROVED'].includes(mapping.status as string)) return false;
    if (mapping.status === 'PENDING_APPROVAL') pending += 1;
    const identity = [mapping.classId, mapping.classCode, mapping.className];
    if (!(identity.every((field) => field == null) || identity.every(isNonBlankText))) return false;
    if (
      ('approvedAt' in mapping &&
        mapping.approvedAt != null &&
        !isVerifiedDate(mapping.approvedAt)) ||
      ('approvedBy' in mapping && !isOptionalText(mapping.approvedBy)) ||
      ('approvalId' in mapping && mapping.approvalId != null && !isToken(mapping.approvalId)) ||
      ('reason' in mapping && !isOptionalText(mapping.reason)) ||
      ('globalDefaultClassCodeAtMigration' in mapping &&
        !isOptionalText(mapping.globalDefaultClassCodeAtMigration)) ||
      ('classUsable' in mapping && typeof mapping.classUsable !== 'boolean') ||
      ('version' in mapping &&
        !(
          typeof mapping.version === 'number' &&
          Number.isSafeInteger(mapping.version) &&
          mapping.version >= 1
        ))
    )
      return false;
  }
  if ('globalDefault' in value && value.globalDefault != null) {
    const globalDefault = value.globalDefault;
    if (
      !isPlainRecord(globalDefault) ||
      !isToken(globalDefault.classId) ||
      !isToken(globalDefault.classCode) ||
      !isNonBlankText(globalDefault.className)
    )
      return false;
  }
  // The dangerous direction is claiming approval that is not recorded.
  if (
    'allApproved' in value &&
    (typeof value.allApproved !== 'boolean' ||
      (value.allApproved && (value.mappings.length === 0 || pending > 0)))
  )
    return false;
  if (
    'pendingApprovalCount' in value &&
    !(
      typeof value.pendingApprovalCount === 'number' &&
      Number.isSafeInteger(value.pendingApprovalCount) &&
      value.pendingApprovalCount === pending
    )
  )
    return false;
  return true;
}

function validTierDefaultPayload(value: unknown): value is Record<string, string> {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length === 3 && ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'].every((tier) => isToken(value[tier]))
  );
}

export function validTierDefaultProposals(
  value: unknown,
): value is { items: TierDefaultProposalRecord[] } {
  if (!isPlainRecord(value) || !Array.isArray(value.items)) return false;
  const ids = new Set<string>();
  for (const item of value.items) {
    if (!isPlainRecord(item)) return false;
    if (!isToken(item.id) || ids.has(item.id)) return false;
    ids.add(item.id);
    if (
      !isToken(item.status) ||
      !isNonBlankText(item.requesterPrincipalId) ||
      ('approvedBy' in item && !isOptionalText(item.approvedBy)) ||
      ('reason' in item && !isOptionalText(item.reason))
    )
      return false;
    if ('policy' in item && item.policy != null) {
      if (!isPlainRecord(item.policy)) return false;
      const details = item.policy.requestDetails;
      if (details != null) {
        if (!isPlainRecord(details)) return false;
        if ('tierDefaults' in details && !validTierDefaultPayload(details.tierDefaults))
          return false;
        if ('reason' in details && !isOptionalText(details.reason)) return false;
      }
    }
  }
  if (
    'total' in value &&
    !(
      typeof value.total === 'number' &&
      Number.isSafeInteger(value.total) &&
      value.total >= value.items.length
    )
  )
    return false;
  return true;
}

export function validTierProposalReceipt(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  if ('approvalId' in value && value.approvalId != null && !isToken(value.approvalId)) return false;
  if ('status' in value && !isToken(value.status)) return false;
  return true;
}

export function validTierApprovalReceipt(value: unknown): boolean {
  return (
    isPlainRecord(value) &&
    value.approved === true &&
    (!('reason' in value) || isOptionalText(value.reason))
  );
}

export function validCustomerClassReceipt(
  value: unknown,
  expected: { id?: string; code?: string; name?: string; versionAfter?: number },
): boolean {
  // Create/update receipts were ignored before reloading; a carried field
  // that contradicts the submitted class must not clear the form as saved.
  if (!isPlainRecord(value)) return false;
  if ('id' in value && (!isToken(value.id) || (expected.id && value.id !== expected.id)))
    return false;
  if (
    'code' in value &&
    (!isToken(value.code) ||
      (expected.code && (value.code as string).toUpperCase() !== expected.code.toUpperCase()))
  )
    return false;
  if (
    'name' in value &&
    (!isNonBlankText(value.name) || (expected.name && value.name !== expected.name))
  )
    return false;
  if (
    'version' in value &&
    !(
      typeof value.version === 'number' &&
      Number.isSafeInteger(value.version) &&
      value.version >= 1 &&
      (expected.versionAfter === undefined || value.version > expected.versionAfter)
    )
  )
    return false;
  return true;
}

/** Customer class governance catalogue surface wired into shared Admin Web navigation. */
export const CustomerClassesScreen: React.FC<CustomerClassesScreenProps> = ({
  onOpenCustomerDirectory,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canView = Boolean(scopes.includes('customer.view'));
  const canManage = Boolean(
    scopes.includes('customer.manage_classes') && !principal?.readOnlyPrincipal,
  );
  const canViewLimits = Boolean(scopes.includes('limit.view'));
  const canModifyLimits = Boolean(scopes.includes('limit.modify') && !principal?.readOnlyPrincipal);
  const canViewFees = Boolean(scopes.includes('fee_rule.view'));
  const [classes, setClasses] = useState<CustomerClass[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [catalogueError, setCatalogueError] = useState('');
  const [tierDefaultsError, setTierDefaultsError] = useState('');
  const [tierProposalsError, setTierProposalsError] = useState('');
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [classSearch, setClassSearch] = useState('');
  const [classStatusFilter, setClassStatusFilter] = useState('ALL');
  const [tierDefaults, setTierDefaults] = useState<TierDefaultsView | null>(null);
  const [tierDraft, setTierDraft] = useState<Record<string, string>>({
    LEVEL_1: '',
    LEVEL_2: '',
    LEVEL_3: '',
  });
  const [tierReason, setTierReason] = useState('');
  const [tierApprovalId, setTierApprovalId] = useState('');
  const [tierMessage, setTierMessage] = useState('');
  const [tierProposals, setTierProposals] = useState<TierDefaultProposalRecord[]>([]);
  const normalizeTierDefaults = (value: unknown): TierDefaultsView | null => {
    // An unverified tier-default read is unavailable, never a coerced
    // mapping set or approval flag.
    if (!validTierDefaultsView(value)) return null;
    return {
      mappings: value.mappings,
      globalDefault: value.globalDefault ?? null,
      allApproved: value.allApproved ?? false,
      pendingApprovalCount:
        value.pendingApprovalCount ??
        value.mappings.filter((mapping) => mapping.status === 'PENDING_APPROVAL').length,
    };
  };
  const normalizeTierProposals = (value: unknown): TierDefaultProposalRecord[] => {
    if (!validTierDefaultProposals(value))
      throw new Error('Tier default proposals returned an unverified record.');
    return value.items;
  };

  const loadTierProposals = useCallback(async () => {
    if (!canManage) {
      setTierProposals([]);
      setTierProposalsError('');
      return;
    }
    try {
      const result = await ApiClient.get<unknown>(
        '/internal/a2/workforce/approvals?actionType=CUSTOMER_CLASS_TIER_DEFAULTS_CONFIGURE',
      );
      setTierProposals(
        normalizeTierProposals(result).filter(
          (item) => item.status === 'REQUESTED' || item.status === 'APPROVED',
        ),
      );
      setTierProposalsError('');
    } catch (loadError) {
      setTierProposals([]);
      setTierProposalsError(
        loadError instanceof Error
          ? loadError.message
          : 'Tier default proposals could not be loaded.',
      );
      throw loadError;
    }
  }, [canManage]);

  const loadTierDefaults = useCallback(async () => {
    try {
      const result = await ApiClient.get<TierDefaultsView>(
        '/internal/customer-classes/tier-defaults',
      );
      const safe = normalizeTierDefaults(result);
      setTierDefaults(safe);
      setTierDefaultsError('');
      if (safe) {
        setTierDraft((prev) => ({
          LEVEL_1: prev.LEVEL_1 || safe.mappings.find((m) => m.tier === 'LEVEL_1')?.classId || '',
          LEVEL_2: prev.LEVEL_2 || safe.mappings.find((m) => m.tier === 'LEVEL_2')?.classId || '',
          LEVEL_3: prev.LEVEL_3 || safe.mappings.find((m) => m.tier === 'LEVEL_3')?.classId || '',
        }));
      }
    } catch (loadError) {
      setTierDefaults(null);
      setTierDefaultsError(
        loadError instanceof Error ? loadError.message : 'Tier defaults could not be loaded.',
      );
      throw loadError;
    }
  }, []);
  const load = useCallback(async () => {
    try {
      const [result] = await Promise.all([
        ApiClient.get<CustomerClass[]>('/internal/customer-classes'),
        loadTierDefaults().catch(() => undefined),
        loadTierProposals().catch(() => undefined),
      ]);
      if (!validCustomerClassList(result)) throw new Error('Customer classes are unavailable.');
      setClasses(result);
      setLoaded(true);
      setCatalogueError('');
      setError('');
    } catch (loadError) {
      setClasses([]);
      setLoaded(false);
      setCatalogueError(
        loadError instanceof Error ? loadError.message : 'Customer classes are unavailable.',
      );
      throw loadError;
    }
  }, [loadTierDefaults, loadTierProposals]);
  useEffect(() => {
    // A failed catalogue read must never settle as a loaded empty catalogue:
    // load() records catalogueError and only a successful read sets loaded.
    if (canView) void load().catch(() => undefined);
  }, [canView, load]);
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setError('');
    try {
      const created = await ApiClient.post('/internal/customer-classes', {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      if (
        !validCustomerClassReceipt(created, { code: code.trim().toUpperCase(), name: name.trim() })
      )
        throw new Error('Unconfirmed customer class receipt');
      setCode('');
      setName('');
      setDescription('');
      await load();
    } catch {
      setLoaded(false);
      setError('Creation could not be confirmed. Reload before retrying.');
    } finally {
      setBusy(false);
    }
  };
  const update = async (item: CustomerClass, changes: Record<string, unknown>) => {
    if (!canManage || busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await ApiClient.patch(
        `/internal/customer-classes/${encodeURIComponent(item.id)}`,
        {
          ...changes,
          expectedVersion: item.version,
        },
      );
      if (
        !validCustomerClassReceipt(updated, {
          id: item.id,
          code: item.code,
          name: typeof changes.name === 'string' ? changes.name : undefined,
          versionAfter: item.version,
        })
      )
        throw new Error('Unconfirmed customer class receipt');
      await load();
    } catch {
      setLoaded(false);
      setError('Update could not be confirmed. Reload before retrying.');
    } finally {
      setBusy(false);
    }
  };
  const proposeTierDefaults = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setBusy(true);
    setTierMessage('');
    setError('');
    try {
      const res = await ApiClient.post<Record<string, unknown>>(
        '/internal/customer-classes/tier-defaults/proposals',
        { tierDefaults: tierDraft, reason: tierReason.trim() },
      );
      if (!validTierProposalReceipt(res)) throw new Error('Unconfirmed tier proposal receipt');
      const approvalId = typeof res.approvalId === 'string' ? res.approvalId : '';
      setTierApprovalId(approvalId);
      setTierMessage(
        approvalId
          ? `Tier default proposal submitted. Approval ID: ${approvalId}. Execute it after approval.`
          : 'Tier default proposal submitted.',
      );
      await Promise.all([
        loadTierDefaults().catch(() => undefined),
        loadTierProposals().catch(() => undefined),
      ]);
    } catch {
      setError(
        'Tier default proposal could not be submitted. Check class usability and approval permissions.',
      );
    } finally {
      setBusy(false);
    }
  };
  const approveTierProposal = async (proposal: TierDefaultProposalRecord) => {
    if (!canManage || busy) return;
    setBusy(true);
    setTierMessage('');
    setError('');
    try {
      const res = await ApiClient.post<{ approved?: boolean; reason?: string }>(
        `/internal/a2/workforce/approvals/${encodeURIComponent(proposal.id)}/approve`,
        { comment: 'Approved via Tier Default Service Classes' },
      );
      if (!validTierApprovalReceipt(res)) {
        setError(
          `Decision not confirmed: ${
            res && typeof res.reason === 'string' && res.reason.trim() ? res.reason : 'UNKNOWN'
          }`,
        );
      } else {
        setTierApprovalId(proposal.id);
        setTierMessage(`Proposal ${proposal.id} approved. Execute it to apply.`);
      }
      await loadTierProposals().catch(() => undefined);
    } catch {
      setError('Tier default approval could not be confirmed.');
    } finally {
      setBusy(false);
    }
  };
  const executeTierProposalRecord = async (proposal: TierDefaultProposalRecord) => {
    const details = proposal.policy?.requestDetails;
    // Never substitute the current draft for the approved payload: a
    // proposal without its recorded tier defaults cannot be executed here.
    const proposedDefaults = details?.tierDefaults;
    const proposedReason = (details?.reason ?? proposal.reason ?? '').trim();
    if (
      !canManage ||
      busy ||
      proposal.status !== 'APPROVED' ||
      !validTierDefaultPayload(proposedDefaults) ||
      !proposedReason
    ) {
      if (canManage && !busy)
        setError(
          'This approved proposal does not carry its recorded tier defaults, so it was not executed.',
        );
      return;
    }
    setBusy(true);
    setTierMessage('');
    setError('');
    try {
      await ApiClient.post(
        `/internal/customer-classes/tier-defaults/proposals/${encodeURIComponent(proposal.id)}/execute`,
        { tierDefaults: proposedDefaults, reason: proposedReason },
      );
      setTierMessage('Tier default mappings approved and applied.');
      setTierApprovalId('');
      await load();
    } catch {
      setError(
        'Tier default execution could not be confirmed. Ensure the approval is approved and payload matches.',
      );
    } finally {
      setBusy(false);
    }
  };
  const executeTierDefaults = async () => {
    if (!canManage || busy || !isToken(tierApprovalId.trim())) return;
    if (!validTierDefaultPayload(tierDraft) || !tierReason.trim()) {
      setError('Select a class for every tier and give a reason before executing.');
      return;
    }
    setBusy(true);
    setTierMessage('');
    setError('');
    try {
      await ApiClient.post(
        `/internal/customer-classes/tier-defaults/proposals/${encodeURIComponent(tierApprovalId.trim())}/execute`,
        { tierDefaults: tierDraft, reason: tierReason.trim() },
      );
      setTierMessage('Tier default mappings approved and applied.');
      setTierApprovalId('');
      await load();
    } catch {
      setError(
        'Tier default execution could not be confirmed. Ensure the approval is approved and payload matches.',
      );
    } finally {
      setBusy(false);
    }
  };
  if (!canView)
    return (
      <section>
        <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
          <span>Customers</span>
          <span className="mn-cfg__crumb-sep" aria-hidden="true">
            /
          </span>
          <span>Customer classes</span>
        </nav>
        <h1>Customer classes</h1>
        <DeniedState
          title="Customer classes is not available"
          description="Customer class information is restricted. No customer class content is shown or requested in this session."
          requiredFunction="customer.view"
        />
      </section>
    );
  const visibleClasses = classes.filter((item) => {
    const term = classSearch.trim().toLowerCase();
    const matchesTerm =
      !term || item.name.toLowerCase().includes(term) || item.code.toLowerCase().includes(term);
    const matchesStatus = classStatusFilter === 'ALL' || item.status === classStatusFilter;
    return matchesTerm && matchesStatus;
  });
  return (
    <section className="cm-card">
      <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
        <span>Customers</span>
        <span className="mn-cfg__crumb-sep" aria-hidden="true">
          /
        </span>
        <span>Customer classes</span>
      </nav>
      <h1>Customer classes</h1>
      <p>
        Class of service is independent of KYC tier. New custom classes start unconfigured and
        disabled.
      </p>
      {/* C15 — search visible classes, filter by status, and keep the dependency checklist
          alongside the catalogue. Class membership never overrides KYC, scope or account state. */}
      <div className="cm-class-toolbar">
        <label className="cm-class-search">
          <span className="cm-visually-hidden">Search visible customer classes</span>
          <input
            type="search"
            placeholder="Search visible customer classes"
            value={classSearch}
            onChange={(e) => setClassSearch(e.target.value)}
          />
        </label>
        <label className="cm-class-filter">
          <span className="cm-visually-hidden">Filter by status</span>
          <select
            aria-label="Filter by status"
            value={classStatusFilter}
            onChange={(e) => setClassStatusFilter(e.target.value)}
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="DEPRECATED">Deprecated</option>
          </select>
        </label>
        <span className="cm-class-scope" aria-label="Class scope">
          Current scope · all visible classes
        </span>
      </div>
      {loaded && error ? (
        <ErrorState title="Customer class action could not be confirmed" description={error} />
      ) : null}
      <div className="cm-class-layout">
        {!loaded ? (
          catalogueError || error ? (
            <ErrorState
              title="Customer classes could not be loaded"
              description={error || catalogueError}
              onRetry={() => void load().catch(() => undefined)}
            />
          ) : (
            <LoadingState label="Loading customer classes…" />
          )
        ) : (
          <section
            aria-labelledby="cm-class-catalogue-title"
            className="cm-class-catalogue-section"
          >
            <h2 id="cm-class-catalogue-title">Class catalogue</h2>
            <div className="cm-class-catalogue-head" aria-hidden="true">
              <span>Class</span>
              <span>Configuration</span>
              <span />
            </div>
            {visibleClasses.length === 0 ? (
              <EmptyState
                title={
                  classes.length === 0
                    ? 'No customer classes returned by the authorized API.'
                    : 'No customer classes match these filters.'
                }
                description="The catalogue read succeeded and returned no classes for the applied scope and filters."
                appliedFilters={[
                  ...(classStatusFilter !== 'ALL' ? [`Status: ${classStatusFilter}`] : []),
                  ...(classSearch.trim() ? [`Search: ${classSearch.trim()}`] : []),
                ]}
              />
            ) : null}
            <ul className="cm-class-catalogue-list">
              {visibleClasses.map((item) => (
                <li key={item.id}>
                  <div className="cm-class-catalogue-row">
                    <div className="cm-class-catalogue-class">
                      <strong>{item.name}</strong>
                      <span className="cm-secondary-line">
                        {item.name} ({item.code}) · {item.status} ·{' '}
                        {item.enabled ? 'enabled' : 'disabled'}
                        {item.isDefault ? ' · default' : ''} · version {item.version}
                      </span>
                      {item.description ? (
                        <span className="cm-secondary-line">{item.description}</span>
                      ) : null}
                    </div>
                    <div className="cm-class-catalogue-config">
                      <span>
                        Configuration:{' '}
                        <strong>{item.configurationStatus.replace(/_/g, ' ').toLowerCase()}</strong>
                      </span>
                      <span>
                        Services &amp; limits:{' '}
                        <strong>use Inspect limits &amp; policy below</strong>
                      </span>
                    </div>
                    <div className="cm-class-catalogue-action">
                      {onOpenCustomerDirectory && (
                        <button
                          type="button"
                          className="cm-button cm-button-secondary"
                          onClick={onOpenCustomerDirectory}
                        >
                          Review assignment
                        </button>
                      )}
                    </div>
                  </div>
                  <details className="cm-class-manage">
                    <summary>Manage class</summary>
                    {canManage && (
                      <span>
                        {' '}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            update(item, {
                              enabled: !item.enabled,
                              configurationStatus: item.enabled
                                ? item.configurationStatus
                                : 'CONFIGURED',
                            })
                          }
                        >
                          {item.enabled ? 'Disable' : 'Configure and enable'}
                        </button>
                        <button
                          type="button"
                          disabled={busy || item.isDefault}
                          onClick={() => update(item, { isDefault: true })}
                        >
                          Make default
                        </button>
                        {item.status !== 'DEPRECATED' && !item.isDefault && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              update(item, {
                                status: 'DEPRECATED',
                                enabled: false,
                                configurationStatus: 'DISABLED',
                              })
                            }
                          >
                            Deprecate
                          </button>
                        )}
                      </span>
                    )}
                    {(canViewLimits || canModifyLimits || canViewFees) && (
                      <span>
                        {' '}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCode((current) => (current === item.code ? null : item.code))
                          }
                        >
                          {expandedCode === item.code
                            ? `Hide limits & policy for ${item.code}`
                            : `Inspect limits & policy for ${item.code}`}
                        </button>
                      </span>
                    )}
                    {canManage && (
                      <CustomerClassNameEditor
                        item={item}
                        busy={busy}
                        onSave={(name) => update(item, { name })}
                      />
                    )}
                  </details>
                  {expandedCode === item.code && (
                    <CustomerClassPolicyPanel
                      classCode={item.code}
                      canViewLimits={canViewLimits}
                      canModifyLimits={canModifyLimits}
                      canViewFees={canViewFees}
                    />
                  )}
                </li>
              ))}
            </ul>
            <p className="cm-policy-note" role="note">
              <strong>Configuration is not eligibility.</strong> Class membership does not override
              KYC, institution scope, account state or service availability.
            </p>
          </section>
        )}
        <section className="cm-card" aria-label="Dependency checklist">
          <p className="cm-eyebrow">COMMERCIAL DEPENDENCIES</p>
          <h2>Dependency checklist</h2>
          <dl className="cm-detail-grid">
            <div>
              <dt>Products / services</dt>
              <dd>Read from catalogue</dd>
            </div>
            <div>
              <dt>Pricing</dt>
              <dd>Resolve applicable rules</dd>
            </div>
            <div>
              <dt>Limits</dt>
              <dd>Named active profile</dd>
            </div>
            <div>
              <dt>Eligibility</dt>
              <dd>Separate current decision</dd>
            </div>
          </dl>
        </section>
      </div>
      <section
        className="cm-card cm-tier-defaults"
        aria-labelledby="cm-tier-defaults-title"
        style={{ marginBottom: 16 }}
      >
        <h2 id="cm-tier-defaults-title">Tier default service classes</h2>
        <p>
          Configure one effective default service class per KYC tier. Changes use existing approval
          and audit mechanisms.
          {tierDefaults?.globalDefault
            ? ` Current global default at migration: ${tierDefaults.globalDefault.classCode} — ${tierDefaults.globalDefault.className}.`
            : ''}
        </p>
        {tierDefaultsError ? (
          <ErrorState
            title="Tier defaults could not be loaded"
            description={tierDefaultsError}
            onRetry={() => void load().catch(() => undefined)}
          />
        ) : !tierDefaults ? (
          loaded ? (
            <UnavailableState
              title="Tier defaults unavailable."
              description="No tier-default mapping was returned by the successful catalogue read. This does not mean a default class is configured."
            />
          ) : (
            <LoadingState label="Loading tier defaults…" />
          )
        ) : (
          <>
            <table className="cm-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Mapped class</th>
                  <th>Status</th>
                  <th>Approval</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(tierDefaults.mappings) ? tierDefaults.mappings : []).map((m) => (
                  <tr key={m.tier}>
                    <td>{m.tier}</td>
                    <td>
                      {m.classCode ? `${m.classCode} — ${m.className ?? ''}` : '—'}
                      {m.classUsable ? '' : ' (not usable)'}
                    </td>
                    <td>{m.status}</td>
                    <td>
                      {m.approvalId ?? '—'}
                      {m.approvedAt ? ` @ ${m.approvedAt}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!tierDefaults.allApproved && (
              <p role="status">
                Explicit approval is required for the three tier mappings before activation can use
                them.
              </p>
            )}
            {canManage && (
              <form onSubmit={proposeTierDefaults}>
                {(['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map((tier) => (
                  <label key={tier} style={{ display: 'block', marginBottom: 8 }}>
                    {tier} default class
                    <select
                      value={tierDraft[tier] ?? ''}
                      onChange={(e) => setTierDraft((d) => ({ ...d, [tier]: e.target.value }))}
                      disabled={busy}
                    >
                      <option value="">Select class</option>
                      {classes
                        .filter(
                          (c) =>
                            c.enabled &&
                            c.status === 'ACTIVE' &&
                            c.configurationStatus === 'CONFIGURED',
                        )
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
                <label style={{ display: 'block', marginBottom: 8 }}>
                  Reason
                  <input
                    value={tierReason}
                    onChange={(e) => setTierReason(e.target.value)}
                    disabled={busy}
                    minLength={3}
                    maxLength={500}
                    required
                  />
                </label>
                <label style={{ display: 'block', marginBottom: 8 }}>
                  Approval ID (optional, to execute an approved proposal)
                  <input
                    aria-label="Tier default approval ID"
                    value={tierApprovalId}
                    onChange={(e) => setTierApprovalId(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <button type="submit" disabled={busy}>
                  Propose tier defaults
                </button>{' '}
                <button
                  type="button"
                  disabled={busy || !tierApprovalId.trim()}
                  onClick={() => void executeTierDefaults()}
                >
                  Execute approved proposal
                </button>
                {tierApprovalId ? (
                  <p>
                    Approval ID: <code>{tierApprovalId}</code>
                  </p>
                ) : null}
                {tierMessage ? <p role="status">{tierMessage}</p> : null}
              </form>
            )}
            {canManage && tierProposalsError ? (
              <ErrorState
                title="Tier default proposals could not be loaded"
                description={tierProposalsError}
                onRetry={() => void load().catch(() => undefined)}
              />
            ) : null}
            {canManage && !tierProposalsError && tierProposals.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <h3>Pending &amp; approved tier default proposals</h3>
                <table className="cm-table">
                  <thead>
                    <tr>
                      <th>Approval ID</th>
                      <th>Status</th>
                      <th>Requester</th>
                      <th>Reason</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tierProposals.map((proposal) => {
                      const isSelf = Boolean(
                        principal?.principalId &&
                          proposal.requesterPrincipalId === principal.principalId,
                      );
                      return (
                        <tr key={proposal.id}>
                          <td>
                            <code>{proposal.id}</code>
                          </td>
                          <td>{proposal.status}</td>
                          <td>{proposal.requesterPrincipalId}</td>
                          <td>{proposal.reason ?? '—'}</td>
                          <td>
                            {proposal.status === 'REQUESTED' ? (
                              isSelf ? (
                                <span>Independent checker required</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void approveTierProposal(proposal)}
                                >
                                  Approve proposal
                                </button>
                              )
                            ) : proposal.status === 'APPROVED' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void executeTierProposalRecord(proposal)}
                              >
                                Apply approved proposal
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
      {canManage && loaded && (
        <div className="cm-class-config-grid">
          <form onSubmit={create} aria-label="Prepare customer-class configuration">
            <h2>Prepare customer-class configuration</h2>
            <p className="cm-policy-note" role="note" aria-label="Catalogue is not assignment">
              <strong>Catalogue is not assignment.</strong> Creating or editing a class does not
              reassign existing customers or approve their KYC.
            </p>
            <label>
              Code{' '}
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                pattern="[A-Za-z0-9_]{3,80}"
                required
                maxLength={80}
              />
            </label>
            <label>
              Name{' '}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={160}
              />
            </label>
            <label>
              Description{' '}
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={500}
              />
            </label>
            <button type="submit" disabled={busy}>
              Create
            </button>
          </form>
          <aside className="cm-card cm-class-review" aria-label="Review and result">
            <p className="cm-eyebrow">REVIEW AND RESULT</p>
            <h2>Review and result</h2>
            <dl className="cm-detail-grid">
              <div>
                <dt>Before / after</dt>
                <dd>Compare the exact version and services</dd>
              </div>
              <div>
                <dt>Approval</dt>
                <dd>Use actual class governance</dd>
              </div>
              <div>
                <dt>Result</dt>
                <dd>Reopen saved class; assignments separate</dd>
              </div>
            </dl>
            <p className="cm-muted">
              Services, pricing context and limit profile are linked through approved configuration
              records; creating a class record here does not attach or infer them.
            </p>
          </aside>
        </div>
      )}
    </section>
  );
};

const CustomerClassPolicyPanel: React.FC<{
  classCode: string;
  canViewLimits: boolean;
  canModifyLimits: boolean;
  canViewFees: boolean;
}> = ({ classCode, canViewLimits, canModifyLimits, canViewFees }) => {
  const [assignments, setAssignments] = useState<SegmentLimitAssignment[]>([]);
  const [feeRules, setFeeRules] = useState<ClassFeeRule[]>([]);
  const [profileCode, setProfileCode] = useState('');
  const [precedence, setPrecedence] = useState('10');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [err, setErr] = useState('');

  const loadPolicy = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      if (canViewLimits) {
        const res = await ApiClient.get<
          | SegmentLimitAssignment[]
          | { data?: SegmentLimitAssignment[]; items?: SegmentLimitAssignment[] }
        >(`/internal/limit-assignments/segment/${encodeURIComponent(classCode)}`);
        const list = Array.isArray(res) ? res : (res?.data ?? res?.items ?? []);
        setAssignments(list);
      }
      if (canViewFees) {
        const feeRes = await ApiClient.get<
          ClassFeeRule[] | { data?: ClassFeeRule[]; items?: ClassFeeRule[] }
        >('/internal/fee-rules?page=1&limit=50');
        const allFees = Array.isArray(feeRes) ? feeRes : (feeRes?.data ?? feeRes?.items ?? []);
        setFeeRules(allFees.filter((r) => r.customerClassCode === classCode));
      }
    } catch {
      setErr(`Policy details for ${classCode} could not be loaded.`);
    } finally {
      setLoading(false);
    }
  }, [classCode, canViewLimits, canViewFees]);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  const assignLimitProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canModifyLimits || busy || !profileCode.trim()) return;
    setBusy(true);
    setErr('');
    setMessage('');
    try {
      const prec = Number.parseInt(precedence, 10);
      await ApiClient.post('/internal/limit-assignments', {
        subjectType: 'SEGMENT',
        segmentCode: classCode,
        limitProfileCode: profileCode.trim().toUpperCase(),
        ...(Number.isSafeInteger(prec) ? { precedence: prec } : {}),
      });
      setMessage(
        `Assigned limit profile ${profileCode.trim().toUpperCase()} to class ${classCode}.`,
      );
      setProfileCode('');
      await loadPolicy();
    } catch {
      setErr(`Limit profile assignment for ${classCode} could not be confirmed.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      aria-label={`Class policy for ${classCode}`}
      style={{
        marginTop: '8px',
        padding: '10px 12px',
        border: '1px solid var(--mn-border-subtle, #dde7e2)',
        borderRadius: '6px',
      }}
    >
      <p style={{ margin: '0 0 6px', fontSize: '13px' }}>
        <strong>Applicable limits &amp; class-targeted policy ({classCode})</strong> — resolved via{' '}
        <code>CustomerClassResolverService</code> into runtime limit enforcement (
        <code>SEGMENT</code>) and fee rule evaluation (<code>customerClassCode</code>).
      </p>
      {err && <p role="alert">{err}</p>}
      {message && <p role="status">{message}</p>}
      {loading && <LoadingState label="Loading class policy…" />}
      {canViewLimits && !loading && !err && (
        <div>
          <strong>Assigned limit profiles (SEGMENT = {classCode}):</strong>
          {assignments.length === 0 ? (
            <p style={{ margin: '4px 0' }}>No segment limit profiles assigned to {classCode}.</p>
          ) : (
            <ul>
              {assignments.map((a) => (
                <li key={a.id}>
                  <code>{a.limitProfileCode}</code> — {a.isActive ? 'Active' : 'Inactive'} ·
                  precedence {a.precedence ?? 0}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {canModifyLimits && (
        <form onSubmit={assignLimitProfile} style={{ marginTop: '8px' }}>
          <label>
            Limit profile for {classCode}{' '}
            <input
              value={profileCode}
              onChange={(e) => setProfileCode(e.target.value)}
              placeholder="e.g. CUSTOMER_PREMIUM"
              required
              disabled={busy}
            />
          </label>{' '}
          <label>
            Precedence for {classCode}{' '}
            <input
              type="number"
              value={precedence}
              onChange={(e) => setPrecedence(e.target.value)}
              disabled={busy}
            />
          </label>{' '}
          <button type="submit" disabled={busy || !profileCode.trim()}>
            Assign class limit profile
          </button>
        </form>
      )}
      {canViewFees && !loading && !err && (
        <div style={{ marginTop: '8px' }}>
          <strong>Class-targeted fee rules (customerClassCode = {classCode}):</strong>
          {feeRules.length === 0 ? (
            <p style={{ margin: '4px 0' }}>No class-targeted fee rules for {classCode}.</p>
          ) : (
            <ul>
              {feeRules.map((f) => (
                <li key={f.id}>
                  <code>{f.productCode}</code> ({f.currency}) — {f.isActive ? 'Active' : 'Inactive'}{' '}
                  · priority {f.priority ?? 0}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

const CustomerClassNameEditor: React.FC<{
  item: CustomerClass;
  busy: boolean;
  onSave: (name: string) => Promise<void>;
}> = ({ item, busy, onSave }) => {
  const [name, setName] = useState(item.name);
  useEffect(() => setName(item.name), [item.id, item.name]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(name.trim());
      }}
    >
      <label>
        Edit name for {item.code}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={160}
          required
          disabled={busy}
        />
      </label>
      <button type="submit" disabled={busy || !name.trim() || name.trim() === item.name}>
        Save name
      </button>
    </form>
  );
};
