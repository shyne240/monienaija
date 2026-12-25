import { shortReference } from '../../utils/short-reference';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Field, PageHeader, StatusBadge } from '../../design-system/primitives';
import { EmptyState, LoadingState, UnavailableState } from '../../design-system/workflow-states';
import { useAuthStore, type WorkforcePrincipal } from '../../store/auth-store';
import {
  createKycRequestId,
  KycTierPolicyApi,
  type KycTierPolicyDefinition,
  type KycTierPolicyProposal,
  type KycTierPolicyVersion,
  type KycTierRequirements,
  type TierEvidenceCode,
} from '../../services/kyc-governance-api';
import './kyc-governance.css';
import { lagosDateTime } from '../../utils/display-time';
import { plainWords } from '../../utils/plain-words';

interface Props {
  onGuardChange?: (guarded: boolean, busy: boolean) => void;
  onNavigateToKycReviews?: () => void;
  onNavigateToProviders?: () => void;
}
type TierPolicyTextField = Exclude<keyof TierPolicyEditor, 'regulatoryRequirementsConfirmed'>;
interface TierPolicyEditor {
  regulatoryRequirementsConfirmed: boolean;
  effectiveFrom: string;
  effectiveUntil: string;
  regulatoryLevel1All: string;
  regulatoryLevel1Any: string;
  regulatoryLevel2All: string;
  regulatoryLevel2Any: string;
  regulatoryLevel3All: string;
  regulatoryLevel3Any: string;
  operatorLevel1All: string;
  operatorLevel1Any: string;
  operatorLevel2All: string;
  operatorLevel2Any: string;
  operatorLevel3All: string;
  operatorLevel3Any: string;
}

const EVIDENCE_CODES: readonly TierEvidenceCode[] = [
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
const EMPTY_EDITOR: TierPolicyEditor = {
  regulatoryRequirementsConfirmed: false,
  effectiveFrom: '',
  effectiveUntil: '',
  regulatoryLevel1All: '',
  regulatoryLevel1Any: '',
  regulatoryLevel2All: '',
  regulatoryLevel2Any: '',
  regulatoryLevel3All: '',
  regulatoryLevel3Any: '',
  operatorLevel1All: '',
  operatorLevel1Any: '',
  operatorLevel2All: '',
  operatorLevel2Any: '',
  operatorLevel3All: '',
  operatorLevel3Any: '',
};

function toLocalDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 23);
}
function listText(values: TierEvidenceCode[]): string {
  return values.join(', ');
}
function groupText(groups: TierEvidenceCode[][]): string {
  return groups.map((group) => group.join(' | ')).join('; ');
}
function editorFromDefinition(definition: KycTierPolicyDefinition | undefined): TierPolicyEditor {
  if (!definition) return { ...EMPTY_EDITOR };
  return {
    regulatoryRequirementsConfirmed: definition.regulatoryRequirementsConfirmed,
    effectiveFrom: toLocalDateTime(definition.effectiveFrom),
    effectiveUntil: toLocalDateTime(definition.effectiveUntil),
    regulatoryLevel1All: listText(definition.regulatory.LEVEL_1.all),
    regulatoryLevel1Any: groupText(definition.regulatory.LEVEL_1.any),
    regulatoryLevel2All: listText(definition.regulatory.LEVEL_2.all),
    regulatoryLevel2Any: groupText(definition.regulatory.LEVEL_2.any),
    regulatoryLevel3All: listText(definition.regulatory.LEVEL_3.all),
    regulatoryLevel3Any: groupText(definition.regulatory.LEVEL_3.any),
    operatorLevel1All: listText(definition.operator.LEVEL_1.all),
    operatorLevel1Any: groupText(definition.operator.LEVEL_1.any),
    operatorLevel2All: listText(definition.operator.LEVEL_2.all),
    operatorLevel2Any: groupText(definition.operator.LEVEL_2.any),
    operatorLevel3All: listText(definition.operator.LEVEL_3.all),
    operatorLevel3Any: groupText(definition.operator.LEVEL_3.any),
  };
}
const EVIDENCE_NAMES: Partial<Record<TierEvidenceCode, string>> = {
  BVN: 'BVN',
  NIN: 'NIN',
  PHONE: 'Phone number',
  BIOMETRIC: 'Face check',
  GPS: 'Location of the address',
  PEP_SCREENING: 'Politically exposed person check',
  SANCTIONS_SCREENING: 'Sanctions list check',
  CUSTOMER_RISK_ASSESSMENT: 'Risk assessment',
  ENHANCED_DUE_DILIGENCE: 'Enhanced checks',
  ADDRESS_VERIFICATION: 'Address confirmed',
};
const evidenceName = (code: TierEvidenceCode) => EVIDENCE_NAMES[code] ?? plainWords(code);
const EvidenceTicks: React.FC<{
  legend: string;
  value: string;
  disabled: boolean;
  onChange: (next: string) => void;
}> = ({ legend, value, disabled, onChange }) => {
  const chosen = value
    .split(/[\n,]+/u)
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  return (
    <fieldset className="kyc-policy-ticks">
      <legend>{legend}</legend>
      {EVIDENCE_CODES.map((code) => (
        <label key={code} className="kyc-governance-check">
          <input
            type="checkbox"
            checked={chosen.includes(code)}
            disabled={disabled}
            onChange={(event) =>
              onChange(
                (event.target.checked
                  ? [...chosen, code]
                  : chosen.filter((item) => item !== code)
                ).join(', '),
              )
            }
          />
          {evidenceName(code)}
        </label>
      ))}
    </fieldset>
  );
};
const PolicySummary: React.FC<{ definition: KycTierPolicyDefinition }> = ({ definition }) => (
  <div className="kyc-policy-summary">
    {(['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map((level, index) => (
      <div key={level}>
        <strong>Level {index + 1}</strong>
        <ul>
          <li>{index === 0 ? 'BVN or NIN' : 'BVN and NIN'}</li>
          {(['regulatory', 'operator'] as const).flatMap((layer) => {
            const rule = definition[layer][level];
            return [
              ...rule.all.map((code) => <li key={`${layer}-${code}`}>{evidenceName(code)}</li>),
              ...rule.any.map((group) => (
                <li key={`${layer}-${group.join('-')}`}>{group.map(evidenceName).join(' or ')}</li>
              )),
            ];
          })}
        </ul>
      </div>
    ))}
  </div>
);
function parseAll(value: string): TierEvidenceCode[] {
  const tokens = value
    .split(/[\n,]+/u)
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.some((item) => !EVIDENCE_CODES.includes(item as TierEvidenceCode)))
    throw new Error('Use only the documented evidence codes shown below.');
  if (new Set(tokens).size !== tokens.length) throw new Error('Remove duplicate evidence codes.');
  return tokens as TierEvidenceCode[];
}
function parseAny(value: string): TierEvidenceCode[][] {
  const groups = value
    .split(';')
    .map((group) =>
      group
        .split(/[|,\n]+/u)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    )
    .filter((group) => group.length > 0);
  if (
    groups.some((group) => group.some((item) => !EVIDENCE_CODES.includes(item as TierEvidenceCode)))
  )
    throw new Error('Use only the documented evidence codes shown below.');
  if (groups.some((group) => new Set(group).size !== group.length))
    throw new Error('Remove duplicate evidence codes from an any-of group.');
  return groups as TierEvidenceCode[][];
}
function requirements(all: string, any: string): KycTierRequirements {
  return { all: parseAll(all), any: parseAny(any) };
}
function definitionFromEditor(editor: TierPolicyEditor): KycTierPolicyDefinition {
  if (!editor.regulatoryRequirementsConfirmed)
    throw new Error(
      'Confirm that this policy is sourced from approved regulatory and product-governance decisions before proposing it.',
    );
  if (!editor.effectiveFrom) throw new Error('Choose an effective-from date and time.');
  const effectiveFromDate = new Date(editor.effectiveFrom);
  const effectiveUntilDate = editor.effectiveUntil ? new Date(editor.effectiveUntil) : null;
  if (!Number.isFinite(effectiveFromDate.getTime()))
    throw new Error('The effective-from date is invalid.');
  if (
    editor.effectiveUntil &&
    (!effectiveUntilDate ||
      !Number.isFinite(effectiveUntilDate.getTime()) ||
      effectiveUntilDate <= effectiveFromDate)
  )
    throw new Error('The effective-until date must be later than effective-from.');
  return {
    regulatoryRequirementsConfirmed: true,
    effectiveFrom: effectiveFromDate.toISOString(),
    effectiveUntil: effectiveUntilDate?.toISOString() ?? null,
    regulatory: {
      LEVEL_1: requirements(editor.regulatoryLevel1All, editor.regulatoryLevel1Any),
      LEVEL_2: requirements(editor.regulatoryLevel2All, editor.regulatoryLevel2Any),
      LEVEL_3: requirements(editor.regulatoryLevel3All, editor.regulatoryLevel3Any),
    },
    operator: {
      LEVEL_1: requirements(editor.operatorLevel1All, editor.operatorLevel1Any),
      LEVEL_2: requirements(editor.operatorLevel2All, editor.operatorLevel2Any),
      LEVEL_3: requirements(editor.operatorLevel3All, editor.operatorLevel3Any),
    },
  };
}
function copyEditor(editor: TierPolicyEditor): TierPolicyEditor {
  return { ...editor };
}

export const KycTierPolicyManagementScreen: React.FC<Props> = (props) => {
  const { principal } = useAuthStore();
  const key = JSON.stringify([
    principal?.principalId,
    principal?.sessionId,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.readOnlyPrincipal,
  ]);
  return <KycTierPolicyManagementWorkspace key={key} {...props} principal={principal} />;
};

const KycTierPolicyManagementWorkspace: React.FC<
  Props & { principal: WorkforcePrincipal | null }
> = ({ onGuardChange, onNavigateToKycReviews, onNavigateToProviders, principal }) => {
  const [versions, setVersions] = useState<KycTierPolicyVersion[]>([]);
  const [proposals, setProposals] = useState<KycTierPolicyProposal[]>([]);
  const [editor, setEditor] = useState<TierPolicyEditor>({ ...EMPTY_EDITOR });
  const [baseline, setBaseline] = useState<TierPolicyEditor>({ ...EMPTY_EDITOR });
  const [loading, setLoading] = useState(true);
  // Only a successful versions+proposals read may present an empty policy
  // set, a head version, or an editable proposal against that head.
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retryPending, setRetryPending] = useState(false);
  const editorRef = useRef<TierPolicyEditor>({ ...EMPTY_EDITOR });
  const baselineRef = useRef<TierPolicyEditor>({ ...EMPTY_EDITOR });
  const alive = useRef(true);
  const pendingProposal = useRef<{
    requestId: string;
    expectedVersion: number;
    definition: KycTierPolicyDefinition;
  } | null>(null);
  const canPropose = Boolean(
    principal &&
    principal.assuranceLevel === 'MFA' &&
    !principal.readOnlyPrincipal &&
    principal.roles.includes('SUPER_ADMIN') &&
    principal.scopes.includes('kyc.policy.propose'),
  );
  const canReview = Boolean(
    principal &&
    principal.assuranceLevel === 'MFA' &&
    !principal.readOnlyPrincipal &&
    principal.roles.includes('COMPLIANCE') &&
    principal.scopes.includes('kyc.policy.approve'),
  );
  const dirty = useMemo(
    () => JSON.stringify(editor) !== JSON.stringify(baseline),
    [editor, baseline],
  );
  const headVersion = versions[0]?.version ?? 0;

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);
  useEffect(() => {
    baselineRef.current = baseline;
  }, [baseline]);

  const refresh = useCallback(async (resetEditor = false) => {
    try {
      const [nextVersions, nextProposals] = await Promise.all([
        KycTierPolicyApi.versions(),
        KycTierPolicyApi.proposals(),
      ]);
      if (!alive.current) return;
      setVersions(nextVersions);
      setProposals(nextProposals);
      setLoaded(true);
      setLoadError('');
      const currentEditor = editorRef.current;
      const currentBaseline = baselineRef.current;
      if (resetEditor || JSON.stringify(currentEditor) === JSON.stringify(currentBaseline)) {
        const next = editorFromDefinition(nextVersions[0]?.definition);
        const nextBaseline = copyEditor(next);
        editorRef.current = next;
        baselineRef.current = nextBaseline;
        setEditor(next);
        setBaseline(nextBaseline);
      }
    } catch (e) {
      if (alive.current) {
        setLoaded(false);
        setLoadError(e instanceof Error ? e.message : 'Could not load tier-policy governance.');
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh(true);
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    onGuardChange?.(dirty || busy || retryPending, busy);
  }, [dirty, busy, retryPending, onGuardChange]);

  const change = <K extends keyof TierPolicyEditor>(key: K, value: TierPolicyEditor[K]) => {
    setEditor((current) => ({ ...current, [key]: value }));
  };
  const setRequirementsText = (key: TierPolicyTextField, value: string) => change(key, value);

  const submitProposal = async () => {
    if (!canPropose || busy || !loaded) return;
    setError('');
    setNotice('');
    if (!pendingProposal.current) {
      try {
        pendingProposal.current = {
          requestId: createKycRequestId(),
          expectedVersion: headVersion,
          definition: definitionFromEditor(editor),
        };
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The tier policy is invalid.');
        return;
      }
    }
    setBusy(true);
    try {
      const result = await KycTierPolicyApi.propose(pendingProposal.current);
      pendingProposal.current = null;
      setRetryPending(false);
      const nextBaseline = copyEditor(editor);
      baselineRef.current = nextBaseline;
      setBaseline(nextBaseline);
      setNotice(
        result.replay
          ? `Existing proposal ${shortReference(result.id)} reloaded.`
          : `Tier-policy proposal ${shortReference(result.id)} submitted for independent review.`,
      );
      await refresh(false);
    } catch (e) {
      setRetryPending(true);
      setError(e instanceof Error ? e.message : 'Proposal outcome is not confirmed.');
      setNotice(
        'The same request id is retained in this screen. Retry only to replay this exact proposal, or reload and inspect proposal state.',
      );
    } finally {
      setBusy(false);
    }
  };

  const decide = async (proposal: KycTierPolicyProposal, decision: 'approve' | 'reject') => {
    if (
      !canReview ||
      busy ||
      !loaded ||
      dirty ||
      proposal.state !== 'REQUESTED' ||
      proposal.maker_id === principal?.principalId
    )
      return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result =
        decision === 'approve'
          ? await KycTierPolicyApi.approve(proposal.id)
          : await KycTierPolicyApi.reject(proposal.id);
      setNotice(`Proposal ${shortReference(proposal.id)} ${result.state.toLowerCase()}.`);
      await refresh(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Decision outcome is not confirmed.');
      setNotice(
        'Look at the status now. Your decision may have been saved even if you saw an error.',
      );
      await refresh(false);
    } finally {
      setBusy(false);
    }
  };

  const resetDraft = () => {
    const next = editorFromDefinition(versions[0]?.definition);
    const nextBaseline = copyEditor(next);
    editorRef.current = next;
    baselineRef.current = nextBaseline;
    setEditor(next);
    setBaseline(nextBaseline);
    pendingProposal.current = null;
    setRetryPending(false);
    setError('');
    setNotice('Draft reset to the latest approved policy version.');
  };

  if (loading && !loaded) {
    return (
      <div className="kyc-governance-screen" aria-busy="true">
        <LoadingState label="Loading tier-policy governance…" />
      </div>
    );
  }

  return (
    <main className="kyc-governance-screen">
      <PageHeader
        breadcrumb={['KYC and risk', 'KYC level rules']}
        title="KYC level rules"
        description="What a customer must provide to reach each KYC level. A second person approves every change."
      />
      {(onNavigateToKycReviews || onNavigateToProviders) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {onNavigateToKycReviews && (
            <Button variant="secondary" onClick={onNavigateToKycReviews}>
              KYC reviews
            </Button>
          )}
          {onNavigateToProviders && (
            <Button variant="secondary" onClick={onNavigateToProviders}>
              ID check providers
            </Button>
          )}
        </div>
      )}
      <div className="kyc-governance-notices">
        {loadError && (
          <Alert tone="danger" title="Tier-policy workspace error">
            {loadError}
          </Alert>
        )}
        {error && (
          <Alert tone="danger" title="Tier-policy workspace error">
            {error}
          </Alert>
        )}
        {notice && (
          <Alert tone="info" title="Status">
            {notice}
          </Alert>
        )}
        <Alert tone="warning" title="Use only approved rules">
          Enter only what your compliance team or the CBN has approved. Level 1 always needs a BVN
          or NIN; levels 2 and 3 always need both.
        </Alert>
      </div>

      <section className="kyc-governance-card" aria-labelledby="kyc-tier-policy-version-heading">
        <div className="kyc-governance-card__heading">
          <div>
            <h2 id="kyc-tier-policy-version-heading">Rules in use</h2>
            <p>{loaded ? 'The newest is shown first.' : 'Not loaded yet.'}</p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              setLoading(true);
              void refresh(false);
            }}
          >
            Refresh
          </Button>
        </div>
        {!loaded ? (
          <UnavailableState
            title="Published tier-policy versions could not be loaded"
            description="The current policy head is unknown. This is not version 0 and does not mean that no policy version is published; refresh before proposing or deciding."
          />
        ) : versions.length === 0 ? (
          <EmptyState
            title="No rules yet. Nobody can move up a level until rules are approved."
            description=""
          />
        ) : (
          <div className="kyc-governance-list">
            {versions.map((version) => (
              <article className="kyc-governance-list-item" key={version.version}>
                <div className="kyc-governance-list-item__heading">
                  <strong>Rules no. {version.version}</strong>
                  <StatusBadge tone="success">In use</StatusBadge>
                </div>
                <p>
                  From {lagosDateTime(version.definition.effectiveFrom)}{' '}
                  {version.definition.effectiveUntil
                    ? `to ${lagosDateTime(version.definition.effectiveUntil)}`
                    : 'with no end date'}
                  .
                </p>
                <details>
                  <summary>See the rules</summary>
                  <PolicySummary definition={version.definition} />
                </details>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="kyc-governance-card" aria-labelledby="kyc-tier-policy-editor-heading">
        <div className="kyc-governance-card__heading">
          <div>
            <h2 id="kyc-tier-policy-editor-heading">Change the rules</h2>
            <p>
              {loaded
                ? 'Tick what a customer must provide at each level.'
                : 'The current rules could not be loaded, so they cannot be changed yet.'}
            </p>
          </div>
          <StatusBadge tone={dirty ? 'warning' : 'neutral'}>
            {dirty ? 'Unsaved changes' : 'No unsaved changes'}
          </StatusBadge>
        </div>
        <div className="kyc-policy-form-grid" data-testid="kyc-tier-policy-editor">
          <Field
            label="Starts"
            htmlFor="kyc-policy-effective-from"
            hint="The date the approved rules begin."
          >
            <input
              id="kyc-policy-effective-from"
              className="mn-input"
              type="datetime-local"
              step={0.001}
              value={editor.effectiveFrom}
              disabled={!canPropose || busy || retryPending || !loaded}
              onChange={(event) => change('effectiveFrom', event.target.value)}
            />
          </Field>
          <Field
            label="Ends (optional)"
            htmlFor="kyc-policy-effective-until"
            hint="Leave empty if there is no end date."
          >
            <input
              id="kyc-policy-effective-until"
              className="mn-input"
              type="datetime-local"
              step={0.001}
              value={editor.effectiveUntil}
              disabled={!canPropose || busy || retryPending || !loaded}
              onChange={(event) => change('effectiveUntil', event.target.value)}
            />
          </Field>
          {(['regulatory', 'operator'] as const).map((layer) => (
            <fieldset className="kyc-policy-layer" key={layer}>
              <legend>
                {layer === 'regulatory'
                  ? 'Required by the CBN'
                  : 'Extra checks MonieNaija asks for'}
              </legend>
              <div className="kyc-policy-layer__tiers">
                {([1, 2, 3] as const).map((tier) => {
                  const prefix = `${layer}Level${tier}`;
                  const allKey = `${prefix}All` as TierPolicyTextField;
                  const anyKey = `${prefix}Any` as TierPolicyTextField;
                  const labelPrefix = `${layer === 'regulatory' ? 'CBN' : 'MonieNaija'} · Level ${tier}`;
                  return (
                    <section className="kyc-policy-tier" key={tier}>
                      <h3>Level {tier}</h3>
                      <EvidenceTicks
                        legend={`${labelPrefix}: must provide`}
                        value={editor[allKey]}
                        disabled={!canPropose || busy || retryPending || !loaded}
                        onChange={(next) => setRequirementsText(allKey, next)}
                      />
                      <details className="kyc-policy-either" open={Boolean(editor[anyKey])}>
                        <summary>Either-or choices</summary>
                        <Field
                          label={`${labelPrefix}: one of these is enough`}
                          htmlFor={`kyc-policy-${anyKey}`}
                          hint="Example: UTILITY_BILL | GPS means either one will do."
                        >
                          <textarea
                            id={`kyc-policy-${anyKey}`}
                            className="mn-input"
                            value={editor[anyKey]}
                            disabled={!canPropose || busy || retryPending || !loaded}
                            onChange={(event) => setRequirementsText(anyKey, event.target.value)}
                          />
                        </Field>
                      </details>
                    </section>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <label className="kyc-policy-confirmation kyc-governance-check">
          <input
            type="checkbox"
            checked={editor.regulatoryRequirementsConfirmed}
            disabled={!canPropose || busy || retryPending || !loaded}
            onChange={(event) => change('regulatoryRequirementsConfirmed', event.target.checked)}
          />
          These rules match what compliance approved.
        </label>
        <div className="kyc-governance-actions">
          <Button
            variant="secondary"
            disabled={!dirty || busy || retryPending}
            onClick={resetDraft}
          >
            Undo changes
          </Button>
          {pendingProposal.current && (
            <Button
              variant="secondary"
              disabled={!canPropose || busy || !loaded}
              onClick={() => void submitProposal()}
            >
              Retry same request
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!canPropose || !dirty || busy || retryPending || !loaded}
            onClick={() => void submitProposal()}
          >
            {busy ? 'Submitting…' : 'Send for approval'}
          </Button>
          {!canPropose && (
            <span className="kyc-governance-muted">Only the owner can change this.</span>
          )}
        </div>
      </section>

      <section className="kyc-governance-card" aria-labelledby="kyc-tier-policy-proposals-heading">
        <div className="kyc-governance-card__heading">
          <div>
            <h2 id="kyc-tier-policy-proposals-heading">Changes waiting for approval</h2>
            <p>A compliance officer approves. The person who asked cannot approve it.</p>
          </div>
        </div>
        {!loaded ? (
          <UnavailableState
            title="Tier-policy proposals could not be loaded"
            description="Whether any proposal is awaiting a decision is unknown until the proposals read succeeds; refresh before deciding."
          />
        ) : proposals.length === 0 ? (
          <EmptyState title="No changes waiting." description="" />
        ) : (
          <div className="kyc-governance-list">
            {proposals.map((proposal) => (
              <article className="kyc-governance-list-item" key={proposal.id}>
                <div className="kyc-governance-list-item__heading">
                  <strong>Rules no. {proposal.expected_version + 1}</strong>
                  <StatusBadge
                    tone={
                      proposal.state === 'REQUESTED'
                        ? 'warning'
                        : proposal.state === 'APPROVED'
                          ? 'success'
                          : 'neutral'
                    }
                  >
                    {plainWords(proposal.state)}
                  </StatusBadge>
                </div>
                <p>Decide before {lagosDateTime(proposal.expires_at)}.</p>
                <details>
                  <summary>See the new rules</summary>
                  <PolicySummary definition={proposal.definition} />
                </details>
                {proposal.state === 'REQUESTED' && canReview && (
                  <div className="kyc-governance-actions">
                    {proposal.maker_id === principal?.principalId && (
                      <span className="kyc-governance-muted">
                        You cannot decide your own request.
                      </span>
                    )}
                    <Button
                      variant="primary"
                      disabled={
                        busy ||
                        !loaded ||
                        dirty ||
                        proposal.maker_id === principal?.principalId ||
                        Date.parse(proposal.expires_at) <= Date.now()
                      }
                      onClick={() => void decide(proposal, 'approve')}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="danger"
                      disabled={
                        busy ||
                        !loaded ||
                        dirty ||
                        proposal.maker_id === principal?.principalId ||
                        Date.parse(proposal.expires_at) <= Date.now()
                      }
                      onClick={() => void decide(proposal, 'reject')}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
        {!canReview && (
          <p className="kyc-governance-muted">Only a compliance officer can approve.</p>
        )}
      </section>
    </main>
  );
};
