import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { Layout } from '../src/screens/authenticated/Layout';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { CommercialRulesScreen } from '../src/screens/authenticated/CommercialRulesScreen';
import { LedgerOperationsScreen } from '../src/screens/authenticated/LedgerOperationsScreen';
import { ReconciliationObservabilityScreen } from '../src/screens/authenticated/ReconciliationObservabilityScreen';
import { canAccessAdminView } from '../src/screens/authenticated/navigation-access';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
  ApiError: class MockApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

// Seed catalogue function grants plus the legacy scope sample from .env.example. Runtime
// principals receive the union; the menu itself is always driven by principal.scopes.
const ROLE_PRINCIPALS = {
  SUPER_ADMIN: {
    type: 'PRIVILEGED',
    roles: ['SUPER_ADMIN'],
    scopes: ['banking.provider.view', 
      'agent.activate',
      'agent.assign_limit',
      'agent.manage_credentials',
      'agent.manage_outlets_terminals',
      'agent.reactivate',
      'agent.review_application',
      'agent.suspend',
      'agent.terminate',
      'agent.view',
      'aggregator.manage',
      'aggregator.view',
      'audit.search',
      'audit.view',
      'commission_rule.view',
      'compliance.manage_case',
      'compliance.manage_risk_profile',
      'customer.activate',
      'customer.close',
      'customer.create',
      'customer.create_wallet',
      'customer.manage_classes',
      'customer.manage_support_case',
      'customer.suspend',
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_identity_documents',
      'customer.view_transactions',
      'customer.view_wallets',
      'diagnostics.view',
      'fee_rule.view',
      'institution.attribution.view',
      'institution.manage',
      'institution.view',
      'institution.workforce.assign',
      'kyc.approve',
      'kyc.reject',
      'kyc.review',
      'kyc.view',
      'ledger.view',
      'limit.view',
      'metrics.view',
      'notification.provider.configure',
      'notification.provider.view',
      'notification.test_send',
      'notification.view_deliveries',
      'outbox.view',
      'product.view',
      'reconciliation.view',
      'reporting.transaction_summary.view',
      'reward_rule.view',
      'transaction.view',
      'workforce.dashboard.assign',
      'workforce.dashboard.view',
      'workforce.role.assign',
      'workforce.role.assign_operational',
      'workforce.role.create',
      'workforce.role.modify',
      'workforce.role.revoke',
      'workforce.role.revoke_operational',
      'workforce.role.view',
      'workforce.user.create',
      'workforce.user.suspend',
      'workforce.user.view',
      'privileged:execute',
    ],
  },
  FINANCE_PREPARER: {
    type: 'OPERATOR',
    roles: ['FINANCE_PREPARER'],
    scopes: ['banking.provider.view', 
      'commission_rule.create',
      'commission_rule.modify',
      'commission_rule.view',
      'fee_rule.create',
      'fee_rule.modify',
      'fee_rule.view',
      'finance.control_policy.activate',
      'institution.attribution.prepare',
      'institution.view',
      'ledger.post',
      'ledger.reverse',
      'ledger.view',
      'limit.modify',
      'limit.view',
      'product.governance',
      'product.modify',
      'product.view',
      'reporting.transaction_summary.view',
      'reward_rule.create',
      'reward_rule.modify',
      'reward_rule.view',
      'finance:prepare',
    ],
  },
  FINANCE_CONTROLLER: {
    type: 'OPERATOR',
    roles: ['FINANCE_CONTROLLER'],
    scopes: ['banking.provider.view', 
      'agent.defund',
      'agent.fund',
      'commission_rule.create',
      'commission_rule.modify',
      'commission_rule.view',
      'fee_rule.create',
      'fee_rule.modify',
      'fee_rule.view',
      'finance.control_policy.activate',
      'institution.affiliation.approve',
      'institution.attribution.approve',
      'institution.attribution.view',
      'institution.enrolment.approve',
      'institution.lifecycle.approve',
      'institution.view',
      'ledger.view',
      'limit.modify',
      'limit.view',
      'notification.provider.configure',
      'notification.provider.view',
      'product.governance',
      'product.modify',
      'product.view',
      'reporting.transaction_summary.view',
      'reward_rule.create',
      'reward_rule.modify',
      'reward_rule.view',
      'workforce.role.assign',
      'workforce.role.create',
      'workforce.role.modify',
      'workforce.role.revoke',
      'workforce.role.view',
      'privileged:approve',
      'privileged:execute',
    ],
  },
  FINANCE_AUDITOR: {
    type: 'OPERATOR',
    roles: ['FINANCE_AUDITOR'],
    scopes: [
      'agent.view',
      'aggregator.view',
      'audit.search',
      'audit.view',
      'commission_rule.view',
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_transactions',
      'diagnostics.view',
      'fee_rule.view',
      'institution.attribution.view',
      'institution.view',
      'kyc.view',
      'ledger.view',
      'limit.view',
      'metrics.view',
      'notification.provider.view',
      'notification.view_deliveries',
      'outbox.view',
      'product.view',
      'reconciliation.view',
      'reporting.transaction_summary.view',
      'reward_rule.view',
      'transaction.view',
      'workforce.role.view',
      'finance:audit',
    ],
  },
  ADMINISTRATOR: {
    type: 'OPERATOR',
    roles: ['ADMINISTRATOR'],
    scopes: [
      'agent.view',
      'aggregator.view',
      'customer.view',
      'workforce.dashboard.assign',
      'workforce.dashboard.view',
      'workforce.role.assign_operational',
      'workforce.role.revoke_operational',
      'workforce.role.view',
      'workforce.super_admin.recover',
      'workforce.user.create',
      'workforce.user.suspend',
      'workforce.user.view',
    ],
  },
  OPERATIONS: {
    type: 'OPERATOR',
    roles: ['OPERATIONS'],
    scopes: [
      'aggregator.manage',
      'aggregator.view',
      'customer.activate',
      'customer.close',
      'customer.create',
      'customer.create_wallet',
      'customer.manage_support_case',
      'customer.suspend',
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_transactions',
      'customer.view_wallets',
      'diagnostics.view',
      'institution.lifecycle.prepare',
      'institution.manage',
      'institution.view',
      'metrics.view',
      'notification.provider.view',
      'notification.test_send',
      'notification.view_deliveries',
      'outbox.view',
      'reporting.transaction_summary.view',
      'transaction.view',
      'workforce.user.create',
      'workforce.user.suspend',
      'workforce.user.view',
    ],
  },
  AGENT_NETWORK_MANAGER: {
    type: 'OPERATOR',
    roles: ['AGENT_NETWORK_MANAGER'],
    scopes: [
      'agent.activate',
      'agent.assign_limit',
      'agent.defund',
      'agent.fund',
      'agent.manage_credentials',
      'agent.manage_outlets_terminals',
      'agent.reactivate',
      'agent.review_application',
      'agent.suspend',
      'agent.terminate',
      'agent.view',
      'institution.affiliation.prepare',
      'institution.enrolment.prepare',
      'institution.view',
      'limit.view',
    ],
  },
  COMPLIANCE: {
    type: 'OPERATOR',
    roles: ['COMPLIANCE'],
    scopes: [
      'compliance.manage_case',
      'compliance.manage_risk_profile',
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_identity_documents',
      'institution.attribution.view',
      'institution.view',
      'kyc.approve',
      'kyc.reject',
      'kyc.review',
      'kyc.view',
    ],
  },
  RISK_FRAUD: {
    type: 'OPERATOR',
    roles: ['RISK_FRAUD'],
    scopes: ['risk_fraud.manage_fraud_case'],
  },
  CUSTOMER_SERVICE: {
    type: 'OPERATOR',
    roles: ['CUSTOMER_SERVICE'],
    scopes: [
      'customer.manage_classes',
      'customer.manage_support_case',
      'customer.view',
      'customer.view_address',
      'customer.view_contact_methods',
      'customer.view_transactions',
      'customer.view_wallets',
    ],
  },
  TREASURY: {
    type: 'OPERATOR',
    roles: ['TREASURY'],
    scopes: ['reconciliation.view'],
  },
} as const;

type RoleKey = keyof typeof ROLE_PRINCIPALS;
const ALL_ROLES = Object.keys(ROLE_PRINCIPALS) as RoleKey[];

const ALL_NAV_KEYS = [
  'dashboard',
  'dashboardSettings',
  'customers',
  'customerClasses',
  'agents',
  'agentClasses',
  'support',
  'institutions',
  'transfers',
  'cashIn',
  'cashOut',
  'cashToCashOps',
  'ledgerExplorer',
  'reconciliation',
  'platformFunds',
  'bankingOperations',
  'bankingCredentials',
  'feeRules',
  'commissionRules',
  'rewardRules',
  'productCatalogue',
  'limitCatalogue',
  'limitAssignments',
  'kycQueue',
  'complianceCases',
  'fraudCases',
  'workforceAccess',
  'roleGovernance',
  'approvalsInbox',
  'superAdminRecovery',
  'notifications',
  'systemHealth',
  'auditEvents',
] as const;
type NavKey = (typeof ALL_NAV_KEYS)[number];

// Visible sidebar routes, derived from each role's seeded function-code set and the existing
// legacy approval/execution scopes. Customer-service transaction history is contextual, not a
// global sidebar route.
const EXPECTED: Record<RoleKey, readonly NavKey[]> = {
  SUPER_ADMIN: [
    'dashboard',
    'bankingCredentials',
    'dashboardSettings',
    'customers',
    'customerClasses',
    'agents',
    'agentClasses',
    'support',
    'institutions',
    'transfers',
    'ledgerExplorer',
    'reconciliation',
    'bankingOperations',
    'platformFunds',
    'feeRules',
    'commissionRules',
    'rewardRules',
    'productCatalogue',
    'limitCatalogue',
    'limitAssignments',
    'kycQueue',
    'complianceCases',
    'workforceAccess',
    'roleGovernance',
    'notifications',
    'systemHealth',
    'auditEvents',
  ],
  FINANCE_PREPARER: [
    'dashboard',
    'bankingCredentials',
    'institutions',
    'ledgerExplorer',
    'platformFunds',
    'feeRules',
    'commissionRules',
    'rewardRules',
    'productCatalogue',
    'limitCatalogue',
    'limitAssignments',
  ],
  // INTEGRATION (Arena 3 Phase 5): FINANCE_CONTROLLER + privileged:approve is the notification
  // change-request CHECKER — the Arena 1 registry requireRead admits FC (MFA-verified per
  // request), so the console must be reachable to inspect frozen proposals before deciding.
  FINANCE_CONTROLLER: [
    'dashboard',
    'bankingCredentials',
    'agents',
    'institutions',
    'ledgerExplorer',
    'platformFunds',
    'feeRules',
    'commissionRules',
    'rewardRules',
    'productCatalogue',
    'limitCatalogue',
    'limitAssignments',
    'approvalsInbox',
    'notifications',
    // The checker holds workforce.role.create but no assignment authority: Role governance now
    // opens as a definitions-only review workspace so it can decide what it was asked to check.
    'roleGovernance',
  ],
  FINANCE_AUDITOR: [
    'dashboard',
    'customers',
    'customerClasses',
    'agents',
    'agentClasses',
    'institutions',
    'transfers',
    'ledgerExplorer',
    'reconciliation',
    'bankingOperations',
    'platformFunds',
    'feeRules',
    'commissionRules',
    'rewardRules',
    'productCatalogue',
    'limitCatalogue',
    'limitAssignments',
    'kycQueue',
    'notifications',
    'systemHealth',
    'auditEvents',
  ],
  ADMINISTRATOR: [
    'dashboard',
    'dashboardSettings',
    'customers',
    'customerClasses',
    'agents',
    'agentClasses',
    'workforceAccess',
    'roleGovernance',
    'superAdminRecovery',
  ],
  OPERATIONS: [
    'dashboard',
    'customers',
    'customerClasses',
    'support',
    'institutions',
    'transfers',
    'workforceAccess',
    'notifications',
    'systemHealth',
  ],
  AGENT_NETWORK_MANAGER: [
    'dashboard',
    'agents',
    'agentClasses',
    'institutions',
    'limitCatalogue',
    'limitAssignments',
  ],
  COMPLIANCE: [
    'dashboard',
    'customers',
    'customerClasses',
    'institutions',
    'kycQueue',
    'complianceCases',
  ],
  RISK_FRAUD: ['dashboard', 'fraudCases'],
  CUSTOMER_SERVICE: ['dashboard', 'customers', 'customerClasses', 'support'],
  // bankingOperations is visible because TREASURY holds reconciliation.view (per the seed
  // catalogue). It does NOT hold banking.provider.view, so Monnify credentials stays hidden.
  TREASURY: ['dashboard', 'bankingOperations', 'reconciliation'],
};

/**
 * Section → items, as applied from AUDIT.md §4 (navigation regrouping).
 *
 * Two deliberate departures from §4's sketch, both recorded in the crosswalk:
 *  - Support keeps its own section instead of being a sub-item of Customers, so a working queue is
 *    not buried under a directory heading.
 *  - Monnify credentials moved from Finance to Administration, because a credential setting is not
 *    a daily finance surface.
 * `decide` exists because C1 promoted the checker queue out of Administration into a primary
 * destination — that is the §4 rule 3 change, not an extra section.
 */
const SECTION_KEYS: Record<string, readonly NavKey[]> = {
  decide: ['approvalsInbox'],
  home: ['dashboard', 'dashboardSettings'],
  servicing: ['customers', 'customerClasses'],
  support: ['support'],
  agents: ['agents', 'agentClasses'],
  // ARENA 4 — institutional administration console.
  institutions: ['institutions'],
  money: ['transfers', 'cashIn', 'cashOut', 'cashToCashOps'],
  // bankingOperations / bankingCredentials render in Layout but are not in this catalogue's key
  // set, so they are not listed here. Adding them without also deriving every role's expectation
  // produced false assertions (the catalogue's fixtures did not carry banking.provider.view, which
  // three seeded roles do hold). Left as a documented coverage gap rather than a wrong truth.
  finance: ['ledgerExplorer', 'reconciliation', 'platformFunds', 'bankingOperations'],
  commercial: [
    'feeRules',
    'commissionRules',
    'rewardRules',
    'productCatalogue',
    'limitCatalogue',
    'limitAssignments',
  ],
  compliance: ['kycQueue', 'complianceCases', 'fraudCases'],
  staff: ['workforceAccess', 'roleGovernance', 'superAdminRecovery'],
  platform: [
    'bankingCredentials',
    'notifications',
    'systemHealth',
    'auditEvents',
  ],
};

const SCREEN_MARKERS: Record<NavKey, RegExp> = {
  dashboard: /Welcome back/i,
  dashboardSettings: /Dashboard settings/i,
  customers: /Customer directory/i,
  customerClasses: /Customer classes/,
  agents: /Agents/i,
  agentClasses: /Agent classes/,
  support: /Support inbox/i,
  transfers: /Transactions/i,
  cashIn: /Transaction trace & fee simulation/i,
  cashOut: /Transaction trace & fee simulation/i,
  cashToCashOps: /Cash-to-Cash Operations/i,
  ledgerExplorer: /Accounting records/,
  reconciliation: /Money checks/,
  platformFunds: /Bank balance check/i,
  bankingOperations: /Bank transfers/i,
  bankingCredentials: /Monnify connection/i,
  feeRules: /Fees/,
  commissionRules: /Commissions/i,
  rewardRules: /Rewards/i,
  productCatalogue: /Products/,
  limitCatalogue: /Limits/i,
  limitAssignments: /Who has which limit/i,
  kycQueue: /KYC reviews/,
  complianceCases: /Compliance cases/,
  fraudCases: /Fraud cases/,
  workforceAccess: /Support staff/,
  roleGovernance: /Staff roles|Who has an everyday role/,
  approvalsInbox: /Approvals/,
  superAdminRecovery: /Super-Admin Recovery/i,
  notifications: /Messages/,
  systemHealth: /System Health/i,
  auditEvents: /Audit & Security Events/i,
  institutions: /Institutions/,
};

function setPrincipal(roleKey: RoleKey) {
  const definition = ROLE_PRINCIPALS[roleKey];
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'test-token',
    sessionId: 'test-session',
    principal: {
      type: definition.type,
      principalId: `issuer:${roleKey}`,
      sessionId: 'test-session',
      audience: 'workforce-admin',
      roles: [...definition.roles],
      scopes: [...definition.scopes],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

describe('V1-MENU-VISIBILITY-11-ROLES — implemented routes for all catalogue roles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (global as any).localStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
    };
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === '/internal/a2/workforce/dashboard/my-dashboard') {
        return Promise.resolve({
          templateKey: 'DEFAULT_FALLBACK',
          displayName: 'Default Dashboard',
          description: '',
          isFallback: true,
          widgets: [],
        });
      }
      if (path.startsWith('/internal/agents?')) return Promise.resolve({ data: [], total: 0 });
      if (path.startsWith('/internal/admin/cash-to-cash/transfers?'))
        return Promise.resolve({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 });
      if (path.startsWith('/internal/agents/') && path.endsWith('/financial-position')) {
        return Promise.resolve({
          agentId: 'agent-id',
          currency: 'NGN',
          balanceMinor: '0',
          walletExists: false,
          walletId: null,
        });
      }
      if (path === '/internal/finance-operations/platform-funds/scope')
        return Promise.resolve({ mode: 'PLATFORM', institutionIds: [], platformFunctionGranted: true });
      if (path === '/internal/finance-operations/platform-funds/settlement-accounts')
        return Promise.resolve({ items: [] });
      if (path.startsWith('/internal/finance-operations/platform-funds/comparisons'))
        return Promise.resolve({
          items: [],
          total: 0,
          limit: 25,
          offset: 0,
          scope: { mode: 'PLATFORM', institutionIds: [], platformFunctionGranted: true },
        });
      if (path.startsWith('/internal/finance-operations/settlement-reconciliation/overview'))
        return Promise.resolve({
          capabilities: {
            canView: true,
            canImportAndPropose: false,
            canReview: false,
            mfaVerified: true,
            hasPlatformAuthority: true,
            assignedInstitutionIds: [],
          },
          selectableInstitutions: [],
          formatDescriptors: [],
          summary: {
            importsCount: 0,
            unverifiedFormatImportsCount: 0,
            matchedTransactionsCount: 0,
            exceptionTransactionsCount: 0,
            pendingTransactionReviewsCount: 0,
            reconciledSettlementsCount: 0,
            openSettlementBreaksCount: 0,
            pendingSettlementReviewsCount: 0,
            openReturnDisputeCasesCount: 0,
            reconciledReturnDisputeCasesCount: 0,
            pendingReturnDisputeReviewsCount: 0,
          },
        });
      if (path.startsWith('/internal/finance-operations/settlement-reconciliation/'))
        return Promise.resolve({ items: [] });
      return Promise.resolve([]);
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({});
    (ApiClient.put as jest.Mock).mockResolvedValue({});
    (ApiClient.patch as jest.Mock).mockResolvedValue({});
    (ApiClient.delete as jest.Mock).mockResolvedValue({});
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      token: null,
      sessionId: null,
      principal: null,
      error: null,
    });
  });

  test.each(ALL_ROLES)(
    'desktop and mobile navigation for %s matches its granted routes',
    async (roleKey) => {
      setPrincipal(roleKey);
      let view: ReturnType<typeof render> | undefined;
      await act(async () => {
        view = render(<Layout />);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const { queryByTestId } = view!;
      const expected = new Set<NavKey>(EXPECTED[roleKey]);

      for (const key of ALL_NAV_KEYS) {
        // Whoever may search the log gets that one page; the plain list is for those who may not.
        if (key === 'auditEvents' && expected.has(key)) {
          expect(queryByTestId('nav-auditInspection') ?? queryByTestId('nav-auditEvents')).not.toBeNull();
          continue;
        }
        expect(queryByTestId(`nav-${key}`) !== null).toBe(expected.has(key));
      }
      for (const [section, keys] of Object.entries(SECTION_KEYS)) {
        expect(queryByTestId(`section-${section}`) !== null).toBe(
          keys.some((key) => expected.has(key)),
        );
      }

      const hamburger = queryByTestId('mobile-menu-toggle');
      expect(hamburger).not.toBeNull();
      fireEvent.click(hamburger!);
      expect(queryByTestId('mobile-nav')).not.toBeNull();
      for (const key of ALL_NAV_KEYS) {
        if (key === 'auditEvents') continue;
        expect(queryByTestId(`mobile-nav-${key}`) !== null).toBe(expected.has(key));
      }
    },
  );

  test.each(ALL_ROLES)(
    'each visible route for %s renders its implemented screen',
    async (roleKey) => {
      setPrincipal(roleKey);
      let view: ReturnType<typeof render> | undefined;
      await act(async () => {
        view = render(<Layout />);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const { container, getByTestId } = view!;
      for (const key of EXPECTED[roleKey]) {
        if (key === 'auditEvents') continue;
        await act(async () => {
          fireEvent.click(getByTestId(`nav-${key}`));
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        const roleScopes = ROLE_PRINCIPALS[roleKey].scopes as readonly string[];
        const fundingOnlyAgentView =
          key === 'agents' &&
          !roleScopes.includes('agent.view') &&
          (roleKey === 'FINANCE_CONTROLLER' || roleKey === 'AGENT_NETWORK_MANAGER') &&
          (roleScopes.includes('agent.fund') || roleScopes.includes('agent.defund'));
        const marker =
          key === 'agents' && !roleScopes.includes('agent.view')
            ? fundingOnlyAgentView
              ? /Add or take back agent money/
              : /Agent directory and Agent receiving-number lookup require/
            : SCREEN_MARKERS[key];
        if (!marker.test(container.textContent ?? ''))
          throw new Error(`Missing screen marker for ${key} (${roleKey})`);
        expect(container.textContent).toMatch(marker);
      }
    },
  );

  test('FINANCE_CONTROLLER gets a funding-only agent workspace without directory calls', async () => {
    setPrincipal('FINANCE_CONTROLLER');
    const view = render(<AgentNetworkScreen />);

    expect(
      await view.findAllByRole('heading', { name: 'Add or take back agent money' }),
    ).toHaveLength(2);
    expect(view.getByTestId('agent-funding-only-workspace')).toBeTruthy();
    expect(view.queryByTestId('agent-directory-not-entitled')).toBeNull();

    const requestedPaths = (ApiClient.get as jest.Mock).mock.calls.map(([path]) => String(path));
    expect(requestedPaths.some((path) => path.startsWith('/internal/agents?'))).toBe(false);
    expect(requestedPaths.some((path) => /\/internal\/agents\/[^/]+$/.test(path))).toBe(false);
    expect(requestedPaths.some((path) => path.includes('receiving-number'))).toBe(false);
  });

  test('customer-scoped history is contextual; it is not a substitute for global transaction.view', () => {
    expect(
      canAccessAdminView('transfers', ['transaction.view'], ['CUSTOMER_SERVICE'], {
        customerId: 'customer-1',
      }),
    ).toBe(false);
    expect(
      canAccessAdminView('transactions', ['customer.view_transactions'], ['CUSTOMER_SERVICE'], {
        customerId: 'customer-1',
      }),
    ).toBe(true);
    expect(
      canAccessAdminView('transactions', ['customer.view_transactions'], ['CUSTOMER_SERVICE']),
    ).toBe(false);
  });

  test('approval navigation requires both the configured checker role and approval scope', () => {
    expect(canAccessAdminView('approvalsInbox', ['privileged:approve'], ['FINANCE_AUDITOR'])).toBe(
      false,
    );
    expect(canAccessAdminView('approvalsInbox', [], ['FINANCE_CONTROLLER'])).toBe(false);
    expect(
      canAccessAdminView('approvalsInbox', ['privileged:approve'], ['FINANCE_CONTROLLER']),
    ).toBe(true);
  });

  test('funding workflow navigation follows the configured function, not the role label', () => {
    expect(canAccessAdminView('agents', ['agent.fund'], ['FINANCE_CONTROLLER'])).toBe(true);
    expect(canAccessAdminView('agents', ['agent.defund'], ['AGENT_NETWORK_MANAGER'])).toBe(true);

    /*
     * Functions are assignable and revocable through governed catalogue configuration, so a role
     * label must not be able to veto a grant the owner made. The previous expectation here was
     * `false` for OPERATIONS holding `agent.fund` — that turned a configurable grant into a
     * permanent role exclusion, which the corrected directive explicitly forbids. Today the seed
     * gives `agent.fund` only to AGENT_NETWORK_MANAGER, but the menu must follow the function if
     * that changes. The server still enforces its own principal/role rules on every call.
     */
    expect(canAccessAdminView('agents', ['agent.fund'], ['OPERATIONS'])).toBe(true);
    expect(canAccessAdminView('agents', ['agent.defund'], ['ADMINISTRATOR'])).toBe(true);

    // A role label alone still opens nothing: no function, no destination.
    expect(canAccessAdminView('agents', [], ['FINANCE_CONTROLLER'])).toBe(false);
    expect(canAccessAdminView('agents', [], ['AGENT_NETWORK_MANAGER'])).toBe(false);
  });

  test('notification management navigation is unlocked only by notification.* or checker authorization scopes across all 11 catalogue roles', () => {
    expect(canAccessAdminView('notifications', [], ['OPERATIONS'])).toBe(false);
    expect(
      canAccessAdminView('notifications', ['metrics.view', 'outbox.view'], ['OPERATIONS']),
    ).toBe(false);
    expect(
      canAccessAdminView('notifications', ['notification.view_deliveries'], ['FINANCE_AUDITOR']),
    ).toBe(true);
    expect(
      canAccessAdminView('notifications', ['notification.manage_templates'], ['OPERATIONS']),
    ).toBe(true);
    expect(
      canAccessAdminView(
        'notifications',
        ['notification.approve_templates'],
        ['FINANCE_CONTROLLER'],
      ),
    ).toBe(true);
    expect(
      canAccessAdminView('notifications', ['notification.manage_configuration'], ['OPERATIONS']),
    ).toBe(true);
    expect(canAccessAdminView('notifications', ['notification.test_send'], ['OPERATIONS'])).toBe(
      true,
    );

    const activeRoles: RoleKey[] = [
      'SUPER_ADMIN',
      'FINANCE_CONTROLLER',
      'FINANCE_AUDITOR',
      'OPERATIONS',
    ];
    const deniedRoles: RoleKey[] = [
      'FINANCE_PREPARER',
      'ADMINISTRATOR',
      'AGENT_NETWORK_MANAGER',
      'COMPLIANCE',
      'RISK_FRAUD',
      'CUSTOMER_SERVICE',
      'TREASURY',
    ];
    for (const roleKey of activeRoles) {
      expect(
        canAccessAdminView(
          'notifications',
          ROLE_PRINCIPALS[roleKey].scopes,
          ROLE_PRINCIPALS[roleKey].roles,
        ),
      ).toBe(true);
    }
    for (const roleKey of deniedRoles) {
      expect(
        canAccessAdminView(
          'notifications',
          ROLE_PRINCIPALS[roleKey].scopes,
          ROLE_PRINCIPALS[roleKey].roles,
        ),
      ).toBe(false);
    }
  });

  test('agent list and lifecycle affordances use exact function scopes, not role-name fallbacks', async () => {
    const agent = {
      id: 'agent-id',
      reference: 'AG-001',
      status: 'ACTIVE',
      agentClassId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path.startsWith('/internal/agents?')) return Promise.resolve({ data: [agent], total: 1 });
      if (path.endsWith('/financial-position'))
        return Promise.resolve({
          agentId: agent.id,
          currency: 'NGN',
          balanceMinor: '0',
          walletExists: false,
          walletId: null,
        });
      return Promise.resolve([]);
    });

    setPrincipal('FINANCE_AUDITOR');
    const readOnly = render(<AgentNetworkScreen />);
    const readOnlyViewButton = await readOnly.findByRole('button', { name: 'Open agent' });
    await act(async () => {
      fireEvent.click(readOnlyViewButton);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(readOnly.queryByText('Suspend')).toBeNull();
    expect(readOnly.queryByText('Terminate')).toBeNull();
    expect(readOnly.queryByText('Reactivate')).toBeNull();
    expect(readOnly.queryByText('Activate')).toBeNull();
    readOnly.unmount();

    setPrincipal('AGENT_NETWORK_MANAGER');
    const manager = render(<AgentNetworkScreen />);
    const managerViewButton = await manager.findByRole('button', { name: 'Open agent' });
    await act(async () => {
      fireEvent.click(managerViewButton);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(manager.getByText("Block")).toBeTruthy();
    expect(manager.getByText('Terminate')).toBeTruthy();
    expect(manager.getByText('Reactivate')).toBeTruthy();
    expect(manager.getByText('Activate')).toBeTruthy();
  });

  test('commercial tabs are individually scope-gated instead of inherited from role labels', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 't',
      sessionId: 's',
      principal: {
        type: 'PRIVILEGED',
        principalId: 'issuer:SUPER_ADMIN',
        sessionId: 's',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: ['fee_rule.view'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
    (ApiClient.get as jest.Mock).mockImplementation(() => new Promise(() => {}));
    const screen = render(<CommercialRulesScreen initialTab="fees" />);
    expect(screen.getByRole('tab', { name: 'Fees' })).toBeTruthy();
    expect(screen.queryByText('Commissions')).toBeNull();
    expect(screen.queryByText('Products')).toBeNull();
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith('/internal/fee-rules?page=1&limit=20'),
    );
    expect(ApiClient.get).not.toHaveBeenCalledWith('/internal/commission-rules?page=1&limit=20');
  });

  test('ledger read screen does not use SUPER_ADMIN role alone as a substitute for ledger.view', () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 't',
      sessionId: 's',
      principal: {
        type: 'PRIVILEGED',
        principalId: 'issuer:SUPER_ADMIN',
        sessionId: 's',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: [],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
    const screen = render(<LedgerOperationsScreen />);
    expect(screen.getByRole('alert').textContent).toMatch(/Your role cannot see accounting records\./i);
    expect(ApiClient.get).not.toHaveBeenCalled();
  });

  test('reconciliation screen requires reconciliation.view even when rendered directly', () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 't',
      sessionId: 's',
      principal: {
        type: 'PRIVILEGED',
        principalId: 'issuer:SUPER_ADMIN',
        sessionId: 's',
        audience: 'workforce-admin',
        roles: ['SUPER_ADMIN'],
        scopes: [],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
    const screen = render(<ReconciliationObservabilityScreen />);
    expect(screen.getByRole('alert').textContent).toMatch(/This screen requires see money checks\./i);
  });
});
