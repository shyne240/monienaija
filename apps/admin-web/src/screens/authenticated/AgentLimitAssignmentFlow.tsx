import React, { useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { AgentLimitUsagePanel } from './AgentLimitUsagePanel';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ValidationState,
} from '../../design-system/workflow-states';

/*
 * P11 → P13 → P14: select an Agent, review the assignment, save, and reopen the recorded state.
 *
 * Write contract (verified in src/limit-catalog/limit-assignment.controller.ts):
 *   POST /internal/limit-assignments  { limitProfileCode, subjectType: 'AGENT', subjectId }
 *   requires `agent.assign_limit` for OPERATOR / SERVICE / PRIVILEGED principals.
 *   This is a single-actor supported write. No maker/checker is added, and none is bypassed.
 *
 * The request DTO has no reason field. The review step therefore has no reason input.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Assignment = {
  id?: string;
  subjectType?: string;
  subjectId?: string | null;
  limitProfileCode?: string;
  isActive?: boolean;
  version?: number;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
};

type ProfileOption = { code: string; name: string };

// G03: a malformed envelope is an unverified read, never an empty catalogue
// or "Not configured".
const asList = (value: any): any[] => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  throw new Error('The response could not be verified.');
};
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const isRecord = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const is403 = (err: any) => err?.status === 403 || err?.response?.status === 403;

function verifyAssignments(value: any, agentId: string): Assignment[] {
  const rows = asList(value);
  const ids = new Set<string>();
  let active = 0;
  for (const row of rows) {
    if (!isRecord(row)) throw new Error('The current assignment could not be verified.');
    if (row.id !== undefined && row.id !== null) {
      if (!isText(row.id) || ids.has(row.id)) {
        throw new Error('The current assignment could not be verified.');
      }
      ids.add(row.id);
    }
    if (row.isActive !== undefined && typeof row.isActive !== 'boolean') {
      throw new Error('The current assignment could not be verified.');
    }
    if (
      row.version !== undefined &&
      row.version !== null &&
      (!Number.isSafeInteger(row.version) || row.version < 0)
    ) {
      throw new Error('The current assignment could not be verified.');
    }
    if (row.isActive === true) {
      active += 1;
      if (
        row.subjectType !== 'AGENT' ||
        row.subjectId !== agentId ||
        !isText(row.limitProfileCode)
      ) {
        throw new Error('The current assignment could not be verified for this Agent.');
      }
    }
  }
  if (active > 1) throw new Error('More than one active assignment was returned for this Agent.');
  return rows as Assignment[];
}

function verifyProfiles(value: any): ProfileOption[] {
  const rows = asList(value);
  const codes = new Set<string>();
  const profiles: ProfileOption[] = [];
  for (const row of rows) {
    if (!isRecord(row)) throw new Error('The profile catalogue could not be verified.');
    if (row.kind !== 'AGENT' || row.enabled !== true) continue;
    if (!isText(row.code) || (row.name !== undefined && row.name !== null && !isText(row.name))) {
      throw new Error('The profile catalogue could not be verified.');
    }
    if (codes.has(row.code)) throw new Error('The profile catalogue contains a duplicate profile.');
    codes.add(row.code);
    profiles.push({ code: row.code, name: row.name ?? row.code });
  }
  return profiles;
}

function verifyAgent(value: any, agentId: string): any {
  if (!isRecord(value)) throw new Error('The Agent record could not be verified.');
  if (value.id !== undefined && value.id !== null && value.id !== agentId) {
    throw new Error('The Agent record did not match the selected Agent.');
  }
  for (const field of ['businessName', 'name', 'reference', 'status']) {
    if (value[field] !== undefined && value[field] !== null && !isText(value[field])) {
      throw new Error('The Agent record could not be verified.');
    }
  }
  return value;
}

const errorText = (err: any) =>
  typeof err?.message === 'string' ? err.message : 'Request failed.';

export const AgentLimitAssignmentFlow: React.FC<{ initialAgentId?: string }> = ({
  initialAgentId,
}) => {
  const principal = useAuthStore((state) => state.principal);
  const scopes = principal?.scopes ?? [];
  const canRead = scopes.includes('limit.view');
  const canAssign = scopes.includes('agent.assign_limit') && principal?.readOnlyPrincipal !== true;

  const [agentInput, setAgentInput] = useState(initialAgentId ?? '');
  const [agentId, setAgentId] = useState<string | null>(initialAgentId ?? null);
  const [agent, setAgent] = useState<any | null>(null);
  const [agentError, setAgentError] = useState('');
  const [agentDenied, setAgentDenied] = useState(false);
  const [agentLoading, setAgentLoading] = useState(false);
  const [validation, setValidation] = useState('');
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [profilesDenied, setProfilesDenied] = useState(false);
  const [currentDenied, setCurrentDenied] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [profilesError, setProfilesError] = useState('');
  const [current, setCurrent] = useState<Assignment[] | null>(null);
  const [currentError, setCurrentError] = useState('');
  const [selectedCode, setSelectedCode] = useState('');
  const [step, setStep] = useState<'select' | 'review'>('select');
  const [showUsage, setShowUsage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Assignment | null>(null);
  const [saveError, setSaveError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const generation = useRef(0);

  const loadRegister = async (id: string, generationId?: number) => {
    if (!canRead) {
      setCurrent(null);
      setCurrentDenied(true);
      setCurrentError('Reading the current assignment requires limit.view.');
      return;
    }
    try {
      const response = await ApiClient.get(
        `/internal/limit-assignments/agent/${encodeURIComponent(id)}`,
      );
      if (generationId !== undefined && generationId !== generation.current) return;
      setCurrent(verifyAssignments(response, id));
      setCurrentDenied(false);
      setCurrentError('');
    } catch (err: any) {
      if (generationId !== undefined && generationId !== generation.current) return;
      setCurrent(null);
      setCurrentDenied(is403(err));
      setCurrentError(errorText(err));
    }
  };

  useEffect(() => {
    if (!agentId) return;
    const id = ++generation.current;
    setAgent(null);
    setAgentError('');
    setAgentDenied(false);
    setAgentLoading(true);
    setValidation('');
    setCurrent(null);
    setCurrentError('');
    setCurrentDenied(false);
    setProfiles([]);
    setProfilesError('');
    setProfilesDenied(false);
    setProfilesLoaded(false);
    setProfilesLoading(true);
    setSelectedCode('');
    setSaved(null);
    setSaveError('');
    setUncertain(false);
    setStep('select');
    setShowUsage(false);
    (async () => {
      try {
        const record = await ApiClient.get(`/internal/agents/${encodeURIComponent(agentId)}`);
        if (id === generation.current) setAgent(verifyAgent(record, agentId));
      } catch (err: any) {
        if (id === generation.current) {
          setAgentDenied(is403(err));
          setAgentError(errorText(err));
        }
      } finally {
        if (id === generation.current) setAgentLoading(false);
      }
      await loadRegister(agentId, id);
      try {
        const response = await ApiClient.get(
          '/internal/limit-profiles?kind=AGENT&status=ACTIVE&enabled=true&limit=100',
        );
        const rows = verifyProfiles(response);
        if (id === generation.current) {
          setProfiles(rows);
          setProfilesError('');
          setProfilesDenied(false);
          setProfilesLoaded(true);
        }
      } catch (err: any) {
        if (id === generation.current) {
          setProfiles([]);
          setProfilesDenied(is403(err));
          setProfilesError(errorText(err));
          setProfilesLoaded(false);
        }
      } finally {
        if (id === generation.current) setProfilesLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, canRead, reloadNonce]);

  const chooseAgent = (event: React.FormEvent) => {
    event.preventDefault();
    const next = agentInput.trim();
    if (!UUID.test(next)) {
      setValidation(
        'Enter the Agent ID as a UUID. Search by display name is not supported by the current contract.',
      );
      return;
    }
    setValidation('');
    if (next === agentId) setReloadNonce((nonce) => nonce + 1);
    setAgentId(next);
  };

  const review = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedCode || !profiles.some((profile) => profile.code === selectedCode)) {
      setValidation('Choose a named limit profile from the verified catalogue.');
      return;
    }
    setValidation('');
    setStep('review');
  };

  const save = async () => {
    if (!agentId || busy || !canAssign || uncertain) return;
    if (!selectedCode || !profiles.some((profile) => profile.code === selectedCode)) {
      setValidation('Choose a named limit profile from the verified catalogue.');
      setStep('select');
      return;
    }
    const subjectId = agentId;
    const code = selectedCode;
    setBusy(true);
    setSaveError('');
    try {
      const receipt: any = await ApiClient.post('/internal/limit-assignments', {
        limitProfileCode: code,
        subjectType: 'AGENT',
        subjectId,
      });
      if (
        !receipt ||
        receipt.subjectType !== 'AGENT' ||
        receipt.subjectId !== subjectId ||
        receipt.limitProfileCode !== code ||
        receipt.isActive !== true ||
        (receipt.version !== undefined &&
          receipt.version !== null &&
          (!Number.isSafeInteger(receipt.version) || receipt.version < 0))
      ) {
        throw new Error('Assignment receipt was incomplete or mismatched.');
      }
      setSaved(receipt as Assignment);
      setStep('select');
      await loadRegister(subjectId);
    } catch (err: any) {
      // The outcome of a failed or ambiguous write is not known. Lock further saves until the
      // register confirms the state, and never retry automatically.
      setUncertain(true);
      setSaveError(`Assignment outcome not confirmed. ${errorText(err)}`);
      await loadRegister(subjectId);
    } finally {
      setBusy(false);
    }
  };

  const activeRow = (current ?? []).find(
    (row) => row.isActive === true && row.subjectType === 'AGENT',
  );
  const agentName = agent?.businessName ?? agent?.name ?? agent?.reference ?? null;
  const profileName = profiles.find((p) => p.code === selectedCode)?.name ?? selectedCode;

  return (
    <section aria-labelledby="agent-limit-flow-title" style={panel} data-testid="agent-limit-flow">
      <p style={kicker}>AGENT LIMIT ASSIGNMENT</p>
      <h2 id="agent-limit-flow-title" style={title}>
        Assign a limit profile to an Agent
      </h2>
      <p style={muted}>
        Select the Agent, choose an authorised active Agent profile, review, then save. Saving is a
        single-actor write that needs <code>agent.assign_limit</code>.
      </p>

      {!canAssign && (
        <div data-testid="agent-limit-denied">
          <DeniedState
            title="This session cannot save Agent limit assignments"
            description="It needs agent.assign_limit and a non-read-only principal. The backend refuses the write for other sessions."
            requiredFunction="agent.assign_limit"
          />
        </div>
      )}

      <form onSubmit={chooseAgent} style={row} aria-label="Select Agent">
        <label style={field}>
          Agent ID (UUID)
          <input
            id="agent-limit-agent-id"
            aria-label="Agent ID"
            aria-invalid={Boolean(validation)}
            aria-describedby={validation ? 'agent-limit-validation' : undefined}
            value={agentInput}
            onChange={(e) => setAgentInput(e.target.value)}
            placeholder="Agent UUID"
            style={input}
          />
        </label>
        <button type="submit" style={btn}>
          Select Agent
        </button>
      </form>
      {validation && (
        <ValidationState
          id="agent-limit-validation"
          issues={[{ field: 'Agent limit assignment', message: validation }]}
        />
      )}
      {agentId && agentLoading && <LoadingState label="Loading the selected Agent" rows={2} />}
      {agentError &&
        (agentDenied ? (
          <DeniedState title="The selected Agent could not be read" description={agentError} />
        ) : (
          <ErrorState
            title="The selected Agent could not be loaded"
            description={agentError}
            onRetry={() => setReloadNonce((nonce) => nonce + 1)}
            retryLabel="Reload Agent"
          />
        ))}

      {agentId && agent && (
        <div style={subject} data-testid="agent-limit-subject">
          <strong>{agentName ?? 'Selected Agent'}</strong>
          <div style={muted}>
            {agentId}
            {agent.status ? ` · ${agent.status}` : ''}
          </div>
        </div>
      )}

      {agentId && (
        <div style={summary}>
          <div>
            <span style={label}>Current assignment</span>
            <span data-testid="agent-current-assignment">
              {currentError
                ? `Unavailable: ${currentError}`
                : current === null
                  ? 'Loading…'
                  : activeRow
                    ? `${activeRow.limitProfileCode} (version ${activeRow.version ?? '—'})`
                    : 'Not configured'}
            </span>
          </div>
          <div>
            <span style={label}>Usage</span>
            <button
              type="button"
              style={{ ...btn, justifySelf: 'start' }}
              aria-expanded={showUsage}
              aria-controls="agent-usage-panel-region"
              onClick={() => setShowUsage((open) => !open)}
            >
              {showUsage ? 'Hide usage & reservations' : 'Inspect usage & reservations'}
            </button>
          </div>
        </div>
      )}

      {agentId &&
        currentError &&
        (currentDenied ? (
          <DeniedState
            title="The current assignment could not be read"
            description={currentError}
            requiredFunction={canRead ? undefined : 'limit.view'}
          />
        ) : (
          <ErrorState
            title="The current assignment could not be loaded"
            description={currentError}
            onRetry={() => setReloadNonce((nonce) => nonce + 1)}
            retryLabel="Reload current assignment"
          />
        ))}

      {agentId && showUsage && (
        <div id="agent-usage-panel-region">
          <AgentLimitUsagePanel agentId={agentId} canRead={canRead} />
        </div>
      )}

      {agentId && step === 'select' && (
        <form onSubmit={review} aria-label="Choose Agent profile" style={row}>
          <label style={field}>
            Named limit profile
            <select
              aria-label="Named limit profile"
              value={selectedCode}
              onChange={(e) => {
                setSelectedCode(e.target.value);
                setValidation('');
              }}
              style={input}
              disabled={!canAssign || profiles.length === 0}
            >
              <option value="">
                {profiles.length ? 'Choose a profile' : 'No authorised Agent profile'}
              </option>
              {profiles.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          </label>
          <button type="submit" style={btn} disabled={!canAssign || uncertain}>
            Review assignment
          </button>
        </form>
      )}
      {agentId && profilesLoading && <LoadingState label="Loading Agent limit profiles" rows={2} />}
      {profilesError &&
        (profilesDenied ? (
          <DeniedState
            title="Profile catalogue unavailable"
            description={`Profile catalogue unavailable: ${profilesError}`}
          />
        ) : (
          <ErrorState
            title="Profile catalogue unavailable"
            description={`Profile catalogue unavailable: ${profilesError}`}
            onRetry={() => setReloadNonce((nonce) => nonce + 1)}
            retryLabel="Reload profile catalogue"
          />
        ))}
      {agentId && profilesLoaded && !profilesError && profiles.length === 0 && (
        <div data-testid="agent-profiles-empty">
          <EmptyState
            title="No authorised Agent profile"
            description="The catalogue has no active, enabled Agent profile. This is a catalogue dependency. No profile is created here."
            appliedFilters={['kind: AGENT', 'status: ACTIVE', 'enabled: true']}
          />
        </div>
      )}

      {agentId && step === 'review' && (
        <div data-testid="agent-limit-review" style={panelInner}>
          <h3 style={subTitle}>Assignment review</h3>
          <dl style={dl}>
            <dt>Subject</dt>
            <dd>{agentName ?? agentId} · Agent</dd>
            <dt>Current profile</dt>
            <dd>{activeRow?.limitProfileCode ?? 'Not configured'}</dd>
            <dt>Requested profile</dt>
            <dd>{profileName}</dd>
          </dl>
          <div style={row}>
            <button type="button" style={btn} onClick={() => setStep('select')} disabled={busy}>
              Back
            </button>
            <button
              type="button"
              style={{ ...btnPrimary, opacity: busy || uncertain ? 0.6 : 1 }}
              onClick={() => void save()}
              disabled={busy || uncertain || !canAssign}
              data-testid="agent-limit-save"
            >
              {busy ? 'Saving…' : 'Save assignment'}
            </button>
          </div>
        </div>
      )}

      {saveError && (
        <p role="alert" style={errorBox} data-testid="agent-limit-save-error">
          {saveError}
        </p>
      )}
      {saved && (
        <div role="status" style={successBox} data-testid="agent-limit-saved">
          Recorded: {saved.limitProfileCode} for this Agent (version {saved.version ?? '—'}). The
          register below was re-read from the server.
        </div>
      )}
    </section>
  );
};

const panel: React.CSSProperties = {
  background: '#fff',
  border: '1px solid #dde7e0',
  borderRadius: 12,
  padding: 20,
  margin: '0 0 16px',
};
const panelInner: React.CSSProperties = {
  ...panel,
  margin: '16px 0 0',
  padding: 16,
  boxShadow: 'none',
};
const kicker: React.CSSProperties = {
  margin: 0,
  fontSize: 11,
  letterSpacing: '.08em',
  fontWeight: 700,
  color: '#4a6b5a',
};
const title: React.CSSProperties = { margin: '4px 0', fontSize: 18, color: '#173d2e' };
const subTitle: React.CSSProperties = { margin: '0 0 8px', fontSize: 15, color: '#173d2e' };
const muted: React.CSSProperties = {
  margin: '6px 0',
  fontSize: 13,
  color: '#52655f',
  lineHeight: 1.5,
};
const row: React.CSSProperties = {
  display: 'flex',
  gap: 12,
  alignItems: 'flex-end',
  flexWrap: 'wrap',
  marginTop: 12,
};
const field: React.CSSProperties = {
  display: 'grid',
  gap: 6,
  fontSize: 12,
  fontWeight: 700,
  color: '#344f43',
  minWidth: 220,
};
const input: React.CSSProperties = {
  minHeight: 36,
  padding: '6px 10px',
  border: '1px solid #7d9288',
  borderRadius: 7,
  fontSize: 13,
};
const btn: React.CSSProperties = {
  minHeight: 36,
  padding: '6px 14px',
  border: '1px solid #0b624a',
  borderRadius: 8,
  background: '#fff',
  color: '#0b624a',
  fontWeight: 700,
  cursor: 'pointer',
};
const btnPrimary: React.CSSProperties = { ...btn, background: '#0b624a', color: '#fff' };
const subject: React.CSSProperties = {
  marginTop: 12,
  padding: 12,
  background: '#eef7f2',
  border: '1px solid #cfe3d8',
  borderRadius: 8,
};
const summary: React.CSSProperties = { display: 'grid', gap: 8, marginTop: 12, fontSize: 13 };
const label: React.CSSProperties = {
  display: 'inline-block',
  minWidth: 160,
  color: '#52655f',
  fontWeight: 600,
};
const dl: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  gap: '6px 16px',
  fontSize: 13,
  margin: 0,
};
const errorBox: React.CSSProperties = {
  margin: '10px 0 0',
  padding: 10,
  borderRadius: 8,
  background: '#fdecec',
  color: '#8a1f1f',
  fontSize: 13,
};
const successBox: React.CSSProperties = {
  margin: '10px 0 0',
  padding: 10,
  borderRadius: 8,
  background: '#e8f5ee',
  color: '#0b4f3a',
  fontSize: 13,
};
