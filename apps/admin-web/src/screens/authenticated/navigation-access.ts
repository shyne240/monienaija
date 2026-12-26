export type AdminView =
  | 'dashboard'
  | 'dashboardSettings'
  | 'customers'
  | 'customerSearch'
  | 'customerClasses'
  | 'agents'
  | 'agentClasses'
  | 'support'
  | 'transfers'
  | 'cashIn'
  | 'cashOut'
  | 'cashToCashOps'
  | 'ledgerExplorer'
  | 'reconciliation'
  | 'platformFunds'
  | 'bankingOperations'
  | 'bankingCredentials'
  | 'classOfService'
  | 'feeRules'
  | 'commissionRules'
  | 'rewardRules'
  | 'productCatalogue'
  | 'limitCatalogue'
  | 'limitAssignments'
  | 'kycQueue'
  | 'kycProviders'
  | 'kycTierPolicies'
  | 'complianceCases'
  | 'fraudCases'
  | 'workforceAccess'
  | 'roleGovernance'
  | 'securitySettings'
  | 'approvalsInbox'
  | 'superAdminRecovery'
  | 'notifications'
  | 'myLogin'
  | 'customerMessages'
  | 'systemHealth'
  | 'auditEvents'
  // ARENA 4 — administrative governance and operations (read-only).
  | 'notificationOperations'
  | 'workforceDirectory'
  | 'auditInspection'
  // ARENA 4 — institutional administration console. The workspace is contextual: it is only
  // reachable with an institution id supplied by the directory.
  | 'institutions'
  | 'institutionWorkspace'
  // Legacy view aliases retained for existing in-app callers/bookmarks.
  | 'ledger'
  | 'transactions'
  | 'commercial'
  | 'compliance'
  | 'riskfraud'
  | 'roles'
  | 'approvals'
  | 'workforce'
  | 'system';

export interface AdminNavigationContext {
  customerId?: string;
  agentId?: string;
  openAgentApplications?: boolean;
  institutionId?: string;
  /**
   * V1-ADMIN-DASHBOARD-DRILLDOWN (ARENA 6): pre-filters the audit workspace so a card can hand a
   * staff member the record they were just looking at instead of an unfiltered list. These are
   * search criteria only — the audit read surface is already restricted server-side, and no
   * navigation context can widen it.
   */
  auditEntityId?: string;
  auditEntityType?: string;
  correlationId?: string;
  /** Delivery-queue prefilter (e.g. `FAILED`) set by the dashboard exception card. */
  notificationStatus?: string;
  /**
   * The card's own window, carried so the queue lists exactly what the aggregate counted rather than a
   * list whose upper edge is inclusive and therefore has one more row than the number above it.
   */
  notificationFrom?: string;
  notificationTo?: string;
  notificationToExclusive?: boolean;
}

const LEGACY_VIEW_ALIASES: Partial<Record<AdminView, AdminView>> = {
  cashIn: 'transfers',
  cashOut: 'transfers',
  cashToCashOps: 'transfers',
  ledger: 'ledgerExplorer',
  transactions: 'transfers',
  commercial: 'feeRules',
  compliance: 'kycQueue',
  riskfraud: 'fraudCases',
  roles: 'roleGovernance',
  approvals: 'approvalsInbox',
  workforce: 'workforceAccess',
  system: 'systemHealth',
};

export function canonicalAdminView(view: AdminView): AdminView {
  return LEGACY_VIEW_ALIASES[view] ?? view;
}

/**
 * Frontend navigation guard, deliberately based on the same function codes the backend routes
 * require. This controls which SPA view can be selected; it is not authorization for API calls.
 * Backend guards remain authoritative. Customer transaction history is a contextual-only route:
 * it is available to a caller with customer.view_transactions when a customer ID is supplied,
 * while the global transaction-detail screen separately requires transaction.view.
 */
export function canAccessAdminView(
  requestedView: AdminView,
  scopes: readonly string[],
  roles: readonly string[],
  context?: AdminNavigationContext,
): boolean {
  const view = canonicalAdminView(requestedView);
  const granted = new Set(scopes);
  const has = (functionCode: string) => granted.has(functionCode);
  const hasAny = (...functionCodes: string[]) => functionCodes.some(has);

  switch (view) {
    case 'dashboard':
      return true;
    case 'dashboardSettings':
      return has('workforce.dashboard.view');
    case 'customers':
      return has('customer.view');
    case 'customerSearch':
      return has('customer.view');
    case 'customerClasses':
      return has('customer.view');
    case 'agents':
      /*
       * Function-driven, deliberately without a role gate. A role label is not an entitlement: the
       * catalogue assigns `agent.fund`/`agent.defund` to whoever the owner configures, and this
       * check previously required the holder to also be one of two hard-coded roles. That turned a
       * configurable grant into a permanent exclusion — the exact failure this file exists to avoid.
       * The server still enforces its own principal/role rules on every call, and the funding-only
       * workspace already renders honestly for a holder without `agent.view`.
       */
      return has('agent.view') || hasAny('agent.fund', 'agent.defund');
    case 'agentClasses':
      return has('agent.view');
    case 'cashToCashOps':
      return has('transaction.view');
    case 'support':
      return has('customer.manage_support_case');
    case 'transfers':
      return context?.customerId ? has('customer.view_transactions') : has('transaction.view');
    case 'cashIn':
    case 'cashOut':
      return has('transaction.view');
    case 'ledgerExplorer':
      return has('ledger.view');
    case 'reconciliation':
      return has('reconciliation.view');
    case 'platformFunds':
      // Platform Funds vs. Bank Balance: the finance audience (maker/checker/auditor) holds
      // ledger.view. The comparison itself is scope-checked server-side on every request.
      return has('ledger.view');
    case 'bankingOperations':
      // Banking governance and reconciliation triage reuse the reconciliation capability: the
      // banking workspace cannot move money, so it must not demand a money-moving function.
      return has('reconciliation.view');
    case 'securitySettings':
      return has('workforce.role.modify');
    case 'classOfService':
      return has('fee_rule.view') && has('limit.view') && has('product.view');
    case 'feeRules':
      return has('fee_rule.view');
    case 'commissionRules':
      return has('commission_rule.view');
    case 'rewardRules':
      return has('reward_rule.view');
    case 'productCatalogue':
      return has('product.view');
    case 'limitCatalogue':
      return has('limit.view');
    case 'limitAssignments':
      return hasAny('limit.view', 'limit.modify', 'agent.assign_limit');
    case 'kycQueue':
      return has('kyc.view');
    case 'kycProviders':
      return has('kyc.provider.view');
    case 'bankingCredentials':
      // The settings screen can *view* profiles with banking.provider.view; entering or approving a
      // credential additionally requires propose/approve, which the server enforces per route.
      return has('banking.provider.view');
    case 'kycTierPolicies':
      return has('kyc.policy.view');
    case 'complianceCases':
      return has('compliance.manage_case');
    case 'fraudCases':
      return has('risk_fraud.manage_fraud_case');
    case 'workforceAccess':
      // This screen exposes only the workforce-overview widget and SUPPORT provisioning.
      return hasAny('workforce.dashboard.view', 'workforce.user.create');
    case 'roleGovernance': {
      /*
       * Two different gates, and conflating them was a mistake worth naming.
       *
       * `workforce.role.assign`/`.revoke` are additionally constrained SERVER-SIDE by the legacy
       * maker/checker rule, whose `initiatingRoles` for FINANCE_ROLE_ASSIGN is ["SUPER_ADMIN"]. So
       * holding the function as an ADMINISTRATOR really would be refused, and requiring the role
       * here mirrors a genuine server constraint rather than inventing an exclusion.
       *
       * The operational pair has no `initiatingRoles` entry at all — that route checks the function
       * plus principal type (OPERATOR/PRIVILEGED). Gating it on ADMINISTRATOR was a frontend
       * invention, so it is now function-driven.
       */
      const canManageFinance =
        roles.includes('SUPER_ADMIN') && hasAny('workforce.role.assign', 'workforce.role.revoke');
      const canManageOperational = hasAny(
        'workforce.role.assign_operational',
        'workforce.role.revoke_operational',
      );
      // A checker holds no assignment authority but must reach the definitions awaiting its
      // decision: the workspace renders the definition review without the assignment form.
      const canReviewDefinitions = has('workforce.role.view') && has('workforce.role.create');
      return canManageFinance || canManageOperational || canReviewDefinitions;
    }
    case 'approvalsInbox':
      // The implemented approval actions are assigned to FINANCE_CONTROLLER by the existing
      // maker-checker rules, and the approval service also checks privileged:approve.
      return roles.includes('FINANCE_CONTROLLER') && has('privileged:approve');
    case 'superAdminRecovery':
      return has('workforce.super_admin.recover');
    case 'myLogin':
      return true;
    case 'customerMessages':
      return hasAny('notification.message_customers', 'notification.approve_messages');
    case 'notifications':
      // INTEGRATION (Phase 5): server read contract (Arena 1 registry requireRead) accepts
      // notification.view_deliveries OR a FINANCE_CONTROLLER checker (MFA verified per
      // request) — checkers must be able to open the console to inspect frozen proposals
      // before approving/executing them.
      if (roles.includes('FINANCE_CONTROLLER') && has('privileged:approve')) return true;
      return hasAny(
        'notification.view_deliveries',
        'notification.view_events',
        'notification.view_templates',
        'notification.manage_templates',
        'notification.approve_templates',
        'notification.manage_configuration',
        'notification.approve_configuration',
        'notification.view_provider_status',
        'notification.provider.view',
        'notification.provider.configure',
        'notification.test_send',
      );
    case 'systemHealth':
      return hasAny(
        'metrics.view',
        'diagnostics.view',
        'outbox.view',
        'notification.view_deliveries',
      );
    case 'auditEvents':
      return has('audit.search');
    case 'notificationOperations':
      // Read-only delivery operations reuse the function the delivery listing already requires.
      return has('notification.view_deliveries');
    case 'workforceDirectory':
      // Read-only visibility over the same grant records `workforce.role.view` already exposes.
      return has('workforce.role.view');
    case 'auditInspection':
      // Deeper operational inspection requires both catalogue audit capabilities.
      return has('audit.view') && has('audit.search');
    case 'institutions':
      // The backend scopes the listing to institutions the principal is assigned to; this guard
      // only decides whether the screen may be opened at all.
      return has('institution.view');
    case 'institutionWorkspace':
      // Contextual route: an institution id must be supplied by an authorized navigation.
      return Boolean(context?.institutionId) && has('institution.view');
    default:
      return false;
  }
}
