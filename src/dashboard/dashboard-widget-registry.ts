/**
 * V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01
 *
 * The widget registry is a deliberate design decision (documented in
 * docs/V1/V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01-REPORT.md §1/§4): it is a STATIC,
 * source-controlled TypeScript table, not a database table. Reasoning: a widget "type" is
 * backed by real application code (a specific service method, a specific set of required
 * catalogue functions, a specific React component) — it cannot be created purely by inserting a
 * database row the way a template/assignment can. Templates (Layer B, DB-backed) and
 * assignments (Layer C, DB-backed) reference widget keys from this registry; every reference is
 * validated against this registry server-side (`DashboardService`), so a template can never
 * point at a widget that does not exist or whose required functions are unknown.
 *
 * Adding a new operational AREA/role requires zero new widgets if an existing widget fits — only
 * a new (or reused) `DashboardTemplate` row and a new `RoleDashboardAssignment` row (see
 * DASHBOARD_TEMPLATE_SEED / ROLE_DASHBOARD_ASSIGNMENT_SEED). Genuinely new data needs a new
 * widget entry here (source change) plus its backing handler — this is the intended V1 boundary:
 * no drag-and-drop designer, no server-authored business logic.
 */

/** Every widget declares the exact catalogue function(s) a caller must hold (ALL of, not any-of) to see it. */
export interface DashboardWidgetDefinition {
  widgetKey: string;
  displayName: string;
  description: string;
  /** Catalogue function codes from authorization-catalogue.seed.ts — never invented here. */
  requiredFunctions: readonly string[];
  /**
   * How the frontend fetches this widget's data.
   *   - 'proxy': call `GET /internal/a2/workforce/dashboard/widgets/:widgetKey`, which performs
   *     an independent `AuthorizationService.requireFunction` check per `requiredFunctions` and
   *     delegates to `DashboardWidgetDataService`.
   *   - 'direct': the widget's data already lives behind an existing, independently-authorized
   *     endpoint (listed in `endpoint`); the frontend calls it directly. No proxy duplication.
   */
  fetchMode: 'proxy' | 'direct';
  endpoint?: string;
  supportsPeriodFilter?: boolean;
  kind:
    | 'identity'
    | 'entitlements'
    | 'kpi-summary'
    | 'table'
    | 'status-breakdown'
    | 'trend'
    | 'link';
  /**
   * Where the records behind this card actually live, when an authorized workspace exists to open
   * them (V1-ADMIN-DASHBOARD-DRILLDOWN, ARENA 6). Declared server-side on purpose: a card can only
   * advertise a destination this table states, so a template edit can never plant a link to a
   * workflow the widget's own data has no relationship with.
   *
   * `view` is a canonical admin-console view key, not a URL — the console resolves it through its
   * own navigation guard, and the target workspace's data stays behind the target's own
   * server-side authorization. A caller who cannot open the target simply gets no affordance: the
   * card's numbers are unaffected, because a drill-down is a convenience, not a permission.
   */
  drilldown?: DashboardWidgetDrilldown;
}

export interface DashboardWidgetDrilldown {
  /** Canonical admin view key the console should switch to. */
  view: string;
  /** Button label, owned by the registry so the copy matches what the target actually shows. */
  label: string;
  /**
   * Optional preset the target workspace understands (e.g. open a specific queue tab). The console
   * ignores an unrecognized preset rather than navigating somewhere unintended.
   */
  preset?: string;
}

export const DASHBOARD_WIDGET_REGISTRY: readonly DashboardWidgetDefinition[] = [
  {
    widgetKey: 'identity-session',
    displayName: 'Your login',
    description: 'Who you are signed in as.',
    requiredFunctions: [],
    fetchMode: 'direct',
    kind: 'identity',
  },
  {
    widgetKey: 'entitlements-scopes',
    displayName: 'What you can do',
    description: 'Your role and what it allows.',
    requiredFunctions: [],
    fetchMode: 'direct',
    kind: 'entitlements',
  },
  {
    widgetKey: 'transaction-summary',
    displayName: 'Payments',
    description: 'How many payments, how much, and how many went through.',
    requiredFunctions: ['reporting.transaction_summary.view'],
    fetchMode: 'proxy',
    supportsPeriodFilter: true,
    kind: 'kpi-summary',
    drilldown: {
      view: 'transfers',
      label: 'Open transaction detail →',
    },
  },
  {
    widgetKey: 'transaction-trend',
    displayName: 'Payments by day',
    description: 'Completed payments for each day.',
    requiredFunctions: ['reporting.transaction_summary.view'],
    fetchMode: 'proxy',
    supportsPeriodFilter: true,
    kind: 'trend',
  },
  {
    widgetKey: 'recent-transactions',
    displayName: 'Latest payments',
    description: 'The most recent payments.',
    requiredFunctions: ['reporting.transaction_summary.view'],
    fetchMode: 'proxy',
    kind: 'table',
    drilldown: {
      view: 'transfers',
      label: 'Open transaction detail →',
    },
  },
  {
    widgetKey: 'ledger-summary',
    displayName: 'Money in and out',
    description: 'Total money out and in, as written in the books.',
    requiredFunctions: ['ledger.view'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'ledgerExplorer',
      label: 'Open accounting records →',
    },
  },
  {
    widgetKey: 'reconciliation-status',
    displayName: 'Money checks',
    description: 'Whether the books add up.',
    requiredFunctions: ['reconciliation.view'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'reconciliation',
      label: 'Open reconciliation workspace →',
    },
  },
  {
    widgetKey: 'audit-trail',
    displayName: 'Latest activity',
    description: 'What staff and customers did last.',
    requiredFunctions: ['audit.view'],
    fetchMode: 'proxy',
    kind: 'table',
    // The audit card is a preview; the search surface it opens is a different capability
    // (`audit.search`), which is exactly why the console gates the affordance and not the numbers.
    drilldown: {
      view: 'auditEvents',
      label: 'Search audit events →',
    },
  },
  {
    widgetKey: 'system-health',
    displayName: 'System Health',
    description: 'Operational metrics, diagnostics and outbox backlog.',
    requiredFunctions: ['metrics.view', 'diagnostics.view', 'outbox.view'],
    fetchMode: 'direct',
    endpoint: '/internal/metrics',
    kind: 'kpi-summary',
    drilldown: {
      view: 'systemHealth',
      label: 'Open system health →',
    },
  },
  {
    widgetKey: 'workforce-overview',
    displayName: 'Workforce Overview',
    description: 'Active workforce headcount, role distribution and currently active sessions.',
    requiredFunctions: ['workforce.user.view', 'workforce.role.view'],
    fetchMode: 'proxy',
    kind: 'kpi-summary',
    drilldown: {
      view: 'workforceDirectory',
      label: 'Open workforce directory →',
    },
  },
  {
    widgetKey: 'role-governance-queue',
    displayName: 'Role Definition Proposals',
    description: 'Pending role-definition governance proposals awaiting approval.',
    requiredFunctions: ['workforce.role.view'],
    fetchMode: 'direct',
    endpoint: '/internal/a2/workforce/role-definitions/proposals',
    kind: 'table',
    drilldown: {
      view: 'roleGovernance',
      label: 'Open staff roles →',
    },
  },
  {
    widgetKey: 'agent-lifecycle-summary',
    displayName: 'Agent Network Summary',
    description: 'Agent counts by lifecycle status and pending application count.',
    requiredFunctions: ['agent.view'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'agents',
      label: 'Open agent network →',
    },
  },
  {
    widgetKey: 'agent-applications-queue',
    displayName: 'Pending Agent Applications',
    description: 'Agent network applications awaiting review.',
    requiredFunctions: ['agent.review_application'],
    fetchMode: 'direct',
    endpoint: '/internal/agents/applications',
    kind: 'table',
    drilldown: {
      view: 'agents',
      label: 'Open onboarding queue →',
      preset: 'openAgentApplications',
    },
  },
  {
    widgetKey: 'kyc-queue-summary',
    displayName: 'KYC Queue',
    description: 'Customer KYC assessment counts by status.',
    requiredFunctions: ['kyc.view'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'kycQueue',
      label: 'Open KYC queue →',
    },
  },
  {
    widgetKey: 'compliance-case-summary',
    displayName: 'Compliance cases',
    description: 'Open compliance cases, by stage.',
    requiredFunctions: ['compliance.manage_case'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'complianceCases',
      label: 'Open compliance cases →',
    },
  },
  {
    widgetKey: 'fraud-case-summary',
    displayName: 'Fraud cases',
    description: 'How many fraud cases are open, and at what stage.',
    requiredFunctions: ['risk_fraud.manage_fraud_case'],
    fetchMode: 'proxy',
    kind: 'status-breakdown',
    drilldown: {
      view: 'fraudCases',
      label: 'Open fraud cases →',
    },
  },
  {
    widgetKey: 'support-ticket-queue',
    displayName: 'Support cases',
    description: 'Customers waiting for an answer.',
    requiredFunctions: ['customer.manage_support_case'],
    fetchMode: 'direct',
    endpoint: '/internal/support/tickets',
    kind: 'table',
    drilldown: {
      view: 'support',
      label: 'Open support tickets →',
    },
  },
  {
    widgetKey: 'notification-delivery-exceptions',
    displayName: 'Messages that failed',
    description: 'SMS and emails that did not go out.',
    requiredFunctions: ['notification.view_deliveries'],
    fetchMode: 'proxy',
    supportsPeriodFilter: true,
    kind: 'status-breakdown',
    drilldown: {
      view: 'notificationOperations',
      label: 'Open notification operations →',
    },
  },
  {
    widgetKey: 'customer-directory-shortcut',
    displayName: 'Customers',
    description: 'Find a customer.',
    requiredFunctions: ['customer.view'],
    fetchMode: 'direct',
    kind: 'link',
    drilldown: {
      view: 'customers',
      label: 'Open customer directory →',
    },
  },
];

export function findWidgetDefinition(widgetKey: string): DashboardWidgetDefinition | undefined {
  return DASHBOARD_WIDGET_REGISTRY.find((w) => w.widgetKey === widgetKey);
}
