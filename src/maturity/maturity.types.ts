export interface RetentionPolicy {
  name: 'metrics' | 'audit' | 'idempotency' | 'outbox';
  /** The retention actually applied: never shorter than `floorSeconds` where a floor applies. */
  retentionSeconds: number;
  cutoff: string;
  /**
   * ARENA 12 — the regulatory minimum that applies to this dataset, in seconds, or `null` for a
   * purely operational dataset (`metrics`, `idempotency`). Reported so an operator can see that
   * the configured value was overridden rather than silently corrected.
   */
  floorSeconds: number | null;
  /** True when `retentionSeconds` came from the floor, not from configuration. */
  floorApplied: boolean;
}

export interface RetentionCount {
  name: RetentionPolicy['name'];
  /** Rows past the cutoff that this run is allowed to delete. */
  candidates: number;
  /**
   * ARENA 12 — rows past the cutoff that are retained because an unresolved complaint or dispute
   * refers to them. Reported separately so "nothing was deleted" is never mistaken for "there was
   * nothing to delete": it distinguishes an empty backlog from a held one.
   */
  held: number;
}

export interface RetentionReport {
  dryRun: boolean;
  policies: RetentionPolicy[];
  counts: RetentionCount[];
  /** The evidence floor applied to `audit`/`outbox`, in seconds (7 years). */
  floorSeconds: number;
  executedAt: string;
}

export interface GovernanceMetadataView {
  id: string;
  applicationVersion: string;
  migrationHead: string;
  configurationFingerprint: string;
  buildTimestamp: string | null;
  startupTimestamp: string;
  environment: string;
  apiVersion: string;
  createdAt: string;
}

export interface OperationalHealthDashboard {
  systemStatus: 'PASS' | 'WARNING' | 'FAIL';
  database: { status: string };
  migrations: { status: string; compatible: boolean; latestName: string | null };
  ledger: { status: 'PASS' | 'WARNING' | 'ERROR' };
  reconciliation: { status: 'PASS' | 'WARNING' | 'ERROR' };
  outbox: { status: 'PASS' | 'WARNING' | 'ERROR'; pending: number };
  audit: { status: 'PASS' | 'WARNING' | 'ERROR'; eventCount: number };
  metrics: Record<string, string>;
  applicationVersion: string;
  apiVersion: string;
  governance: GovernanceMetadataView | null;
  generatedAt: string;
}

export interface AcceptanceReport {
  status: 'PASS' | 'WARNING' | 'FAIL';
  checks: Array<{ name: string; status: 'PASS' | 'WARNING' | 'FAIL'; message: string }>;
  applicationVersion: string;
  apiVersion: string;
  generatedAt: string;
}
