import React, { useCallback, useEffect, useRef, useState } from 'react';

import '../../design-system/tokens.css';
import { useAuthStore } from '../../store/auth-store';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import { DashboardScreen } from './DashboardScreen';
import { GlobalSearch } from './GlobalSearch';
import { CustomerRecordSearchScreen } from './CustomerRecordSearchScreen';
import { DashboardSettingsScreen } from './DashboardSettingsScreen';
import { RoleAssignmentScreen } from './RoleAssignmentScreen';
import { ApprovalsScreen } from './ApprovalsScreen';
import { CustomerDirectoryScreen } from './CustomerDirectoryScreen';
import { CustomerClassesScreen } from './CustomerClassesScreen';
import { LedgerOperationsScreen } from './LedgerOperationsScreen';
import { TransactionObservabilityScreen } from './TransactionObservabilityScreen';
import { FinanceMoneyWorkspace } from './FinanceMoneyWorkspace';
import { ReconciliationObservabilityScreen } from './ReconciliationObservabilityScreen';
import { PlatformFundsScreen } from './PlatformFundsScreen';
import { BankingOperationsScreen } from './BankingOperationsScreen';
import { AgentNetworkScreen } from './AgentNetworkScreen';
import { AgentClassesScreen } from './AgentClassesScreen';
import { TransactionHistoryScreen } from './TransactionHistoryScreen';
import { SupportTicketsScreen } from './SupportTicketsScreen';
import { ComplianceScreen } from './ComplianceScreen';
import { KycProviderManagementScreen } from './KycProviderManagementScreen';
import { BankingCredentialSettings } from '../../components/BankingCredentialSettings';
import { KycTierPolicyManagementScreen } from './KycTierPolicyManagementScreen';
import { RiskFraudScreen } from './RiskFraudScreen';
import { WorkforceAdminScreen } from './WorkforceAdminScreen';
import { SystemHealthScreen } from './SystemHealthScreen';
import { NotificationManagementScreen } from './NotificationManagementScreen';
import { CommercialRulesScreen } from './CommercialRulesScreen';
import { SuperAdminRecoveryScreen } from './SuperAdminRecoveryScreen';
import { AuditTrailScreen } from './AuditTrailScreen';
import { NotificationOperationsScreen } from './NotificationOperationsScreen';
import { WorkforceDirectoryScreen } from './WorkforceDirectoryScreen';
import { AuditInspectionScreen } from './AuditInspectionScreen';
import { LimitAssignmentScreen } from './LimitAssignmentScreen';
import { SecuritySettingsScreen } from './SecuritySettingsScreen';
import { useIdleSignOut } from '../../hooks/use-idle-sign-out';
import { ClassOfServiceScreen } from './ClassOfServiceScreen';
import { AgentLimitAssignmentFlow } from './AgentLimitAssignmentFlow';
import { InstitutionDirectoryScreen } from './InstitutionDirectoryScreen';
import { InstitutionWorkspaceScreen } from './InstitutionWorkspaceScreen';
import { canonicalAdminView, canAccessAdminView, type AdminView } from './navigation-access';
import { NavIcon } from './NavIcons';
import './admin-shell.css';
import './one-shell.css';
import './approved-frame.css';
import './approved-pages.css';
import './workspace-system.css';

// Seven-section Admin Web navigation. Money movement includes the dedicated read-only
// Cash-to-Cash operations view; Agent classes are managed through their separate function scope.
// Menu visibility and route selection use function scopes, not role labels.
//
// M1 presentation note: this file owns shell markup, scoped styles and focus/drawer
// behaviour only. Section definitions, text labels, guards, aliases, customer context,
// the route switch, logout and every destination handler are unchanged.

type View = AdminView;

interface NavContext {
  transactionKey?: string;
  customerId?: string;
  /** Limit catalogue deep link: open limit assignments filtered to this profile code. */
  limitProfileCode?: string;
  agentId?: string;
  openAgentApplications?: boolean;
  /** Finance operations deep links: open a ledger journal record by id. */
  journalId?: string;
  /** Finance operations deep links: run a ledger record search by reference. */
  ledgerReference?: string;
  /** Finance operations deep links: open a transaction and resolve its journal. */
  transactionId?: string;
  transactionType?: string;
  /** Reconciliation deep links: open the evidence or settlement-reports tab. */
  reconciliationTab?: 'runs' | 'trial-balance' | 'finance' | 'evidence' | 'settlement-reports';
  institutionId?: string;
  /** C08 — opens the institution workspace directly on the Customer enrolments tab. */
  institutionTab?: 'enrolments';
  /**
   * ARENA 18 follow-up — the internal approval id of an approved customer-institution enrolment
   * change, carried from the approvals inbox into the institution workspace.
   *
   * It is a hand-off, not an authority: the destination re-reads the approval from the server and
   * the server decides whether the change may be executed. The operator never types it.
   */
  enrolmentApprovalId?: string;
  // Audit workspace pre-filters (ARENA 6 drill-downs). Search criteria only; see
  // `AdminNavigationContext` — the audit read surface stays server-restricted.
  auditEntityId?: string;
  auditEntityType?: string;
  correlationId?: string;
  notificationStatus?: string;
  notificationFrom?: string;
  notificationTo?: string;
  notificationToExclusive?: boolean;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

export const Layout: React.FC = () => {
  const { principal, logout } = useAuthStore();
  useIdleSignOut();
  const [currentView, setCurrentView] = useState<View>(
    window.location.hash.startsWith('#transaction-history/') ? 'transfers' : 'dashboard',
  );
  const transactionNavigation = useRef<(key: string) => void>(() => {});
  useEffect(() => {
    const open = () => {
      if (window.location.hash.startsWith('#transaction-history/'))
        transactionNavigation.current(window.location.hash);
    };
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  /**
   * Principal selected in the Workforce Directory for a governed access change. It is a UI
   * hand-off only: the value identifies WHICH identity the operator inspected, and every grant or
   * revocation still goes through the existing server-enforced role routes.
   */
  const [roleTargetPrincipalId, setRoleTargetPrincipalId] = useState('');
  const [navContext, setNavContext] = useState<NavContext>({});
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState('home');
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!accountOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountOpen(false);
        accountButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);
  const [navigationQuery, setNavigationQuery] = useState('');
  const [customerGuard, setCustomerGuard] = useState(false);
  const [customerBusy, setCustomerBusy] = useState(false);
  const [agentGuard, setAgentGuard] = useState(false);
  const [agentBusy, setAgentBusy] = useState(false);
  const [approvalGuard, setApprovalGuard] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [limitGuard, setLimitGuard] = useState(false);
  const [limitBusy, setLimitBusy] = useState(false);
  const [classGuard, setClassGuard] = useState(false);
  const [classBusy, setClassBusy] = useState(false);
  const [dashboardGuard, setDashboardGuard] = useState(false);
  const [dashboardBusy, setDashboardBusy] = useState(false);
  const [supportGuard, setSupportGuard] = useState(false);
  const [supportBusy, setSupportBusy] = useState(false);
  const [roleGuard, setRoleGuard] = useState(false);
  const [roleBusy, setRoleBusy] = useState(false);
  const [workforceGuard, setWorkforceGuard] = useState(false);
  const [workforceBusy, setWorkforceBusy] = useState(false);
  const [complianceGuard, setComplianceGuard] = useState(false);
  const [complianceBusy, setComplianceBusy] = useState(false);
  const [kycProviderGuard, setKycProviderGuard] = useState(false);
  const [kycProviderBusy, setKycProviderBusy] = useState(false);
  // An unsaved credential draft must block navigation away from the settings screen, exactly as an
  // unsaved KYC provider change does — losing a half-typed secret silently is worse than a prompt.
  const [bankingCredentialGuard, setBankingCredentialGuard] = useState(false);
  const [bankingCredentialBusy, setBankingCredentialBusy] = useState(false);
  const [kycTierPolicyGuard, setKycTierPolicyGuard] = useState(false);
  const [kycTierPolicyBusy, setKycTierPolicyBusy] = useState(false);
  const [recoveryGuard, setRecoveryGuard] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [notificationGuard, setNotificationGuard] = useState(false);
  const [notificationBusy, setNotificationBusy] = useState(false);
  const reportNotificationGuard = useCallback((guarded: boolean, busy: boolean) => {
    setNotificationGuard(guarded);
    setNotificationBusy(busy);
  }, []);
  const [ledgerGuard, setLedgerGuard] = useState(false);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const reportLedgerGuard = useCallback((guarded: boolean, busy: boolean) => {
    setLedgerGuard(guarded);
    setLedgerBusy(busy);
  }, []);
  const reportRecoveryGuard = useCallback((guarded: boolean, busy: boolean) => {
    setRecoveryGuard(guarded);
    setRecoveryBusy(busy);
  }, []);
  const reportComplianceGuard = useCallback((guarded: boolean, busy: boolean) => {
    setComplianceGuard(guarded);
    setComplianceBusy(busy);
  }, []);
  const reportKycProviderGuard = useCallback((guarded: boolean, busy: boolean) => {
    setKycProviderGuard(guarded);
    setKycProviderBusy(busy);
  }, []);

  const reportBankingCredentialGuard = useCallback((guarded: boolean, busy: boolean) => {
    setBankingCredentialGuard(guarded);
    setBankingCredentialBusy(busy);
  }, []);
  const reportKycTierPolicyGuard = useCallback((guarded: boolean, busy: boolean) => {
    setKycTierPolicyGuard(guarded);
    setKycTierPolicyBusy(busy);
  }, []);
  const reportWorkforceGuard = useCallback((guarded: boolean, busy: boolean) => {
    setWorkforceGuard(guarded);
    setWorkforceBusy(busy);
  }, []);
  const reportRoleGuard = useCallback((guarded: boolean, busy: boolean) => {
    setRoleGuard(guarded);
    setRoleBusy(busy);
  }, []);
  const reportSupportGuard = useCallback((guarded: boolean, busy: boolean) => {
    setSupportGuard(guarded);
    setSupportBusy(busy);
  }, []);
  const reportDashboardGuard = useCallback((guarded: boolean, busy: boolean) => {
    setDashboardGuard(guarded);
    setDashboardBusy(busy);
  }, []);
  const reportClassGuard = useCallback((guarded: boolean, busy: boolean) => {
    setClassGuard(guarded);
    setClassBusy(busy);
  }, []);
  const reportLimitGuard = useCallback((guarded: boolean, busy: boolean) => {
    setLimitGuard(guarded);
    setLimitBusy(busy);
  }, []);
  const reportApprovalGuard = useCallback((guarded: boolean, busy: boolean) => {
    setApprovalGuard(guarded);
    setApprovalBusy(busy);
  }, []);
  const reportAgentGuard = useCallback((guarded: boolean, busy: boolean) => {
    setAgentGuard(guarded);
    setAgentBusy(busy);
  }, []);
  const [pendingLeave, setPendingLeave] = useState<
    { view: View; context?: NavContext } | { logout: true } | null
  >(null);
  const leaveDialogRef = useRef<HTMLElement>(null);
  const reportCustomerGuard = useCallback((guarded: boolean, busy: boolean) => {
    setCustomerGuard(guarded);
    setCustomerBusy(busy);
  }, []);
  useDialogFocus(leaveDialogRef, Boolean(pendingLeave), () => setPendingLeave(null));
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    home: true,
    servicing: false,
    money: false,
    finance: false,
    commercial: false,
    compliance: false,
    institutions: false,
    platform: false,
  });

  const contentRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const drawerToggleRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef(false);
  const focusContentRef = useRef(false);

  const openDrawer = useCallback(() => {
    restoreFocusRef.current = false;
    setMobileOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    restoreFocusRef.current = true;
    setMobileOpen(false);
  }, []);

  const toggleDrawer = useCallback(() => {
    if (mobileOpen) closeDrawer();
    else openDrawer();
  }, [mobileOpen, closeDrawer, openDrawer]);

  // Modal drawer contract: focus moves inside, stays inside, Escape/backdrop/close
  // dismiss it, background scrolling is prevented, and focus returns to the toggle.
  useEffect(() => {
    if (!mobileOpen) return;

    const drawer = drawerRef.current;
    const focusables = getFocusable(drawer);
    (focusables[0] ?? drawer)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeDrawer();
        return;
      }
      if (event.key !== 'Tab') return;

      const items = getFocusable(drawer);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = drawer ? drawer.contains(active) : false;

      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      if (restoreFocusRef.current) {
        restoreFocusRef.current = false;
        drawerToggleRef.current?.focus();
      }
    };
  }, [mobileOpen, closeDrawer]);

  // Leaving the compact breakpoint while the drawer is open must not strand focus
  // in a hidden overlay. Guarded because not every test environment implements it.
  useEffect(() => {
    if (!mobileOpen) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const query = window.matchMedia('(min-width: 1024px)');
    const onChange = () => {
      if (query.matches) closeDrawer();
    };

    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }
    if (typeof query.addListener === 'function') {
      query.addListener(onChange);
      return () => {
        query.removeListener(onChange);
      };
    }
    return;
  }, [mobileOpen, closeDrawer]);

  // After a successful navigation, move focus to the destination heading (or the
  // workspace container) so keyboard and screen-reader users land on the new page.
  useEffect(() => {
    if (!focusContentRef.current) return;
    focusContentRef.current = false;

    const container = contentRef.current;
    if (!container) return;
    const heading = container.querySelector<HTMLElement>('h1, h2, [data-mn-focus-target]');
    const target = heading ?? container;
    if (target !== container && !target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
    }
    target.focus();
  }, [currentView, navContext]);

  if (!principal) return null;

  const isVisible = (view: View) => canAccessAdminView(view, principal.scopes, principal.roles);

  // Seven sections; only implemented menu routes are exposed.
  const allSections = [
    {
      // Approved frame C1 makes the checker queue a primary destination, not an administrative
      // afterthought. A Controller signs in to decide, and used to have to open Administration to
      // find the queue they were signed in for. It stays hidden for every role without the grant.
      id: 'decide',
      title: 'Decide',
      items: [
        {
          key: 'approvalsInbox' as View,
          label: 'Approvals inbox',
          visible: isVisible('approvalsInbox'),
        },
      ],
    },
    {
      id: 'home',
      title: 'Overview',
      items: [
        { key: 'dashboard' as View, label: 'Dashboard', visible: true },
        {
          key: 'dashboardSettings' as View,
          label: 'Dashboard settings',
          visible: isVisible('dashboardSettings'),
        },
      ],
    },
    {
      // AUDIT.md §4 groups by the job being done, not by entity: a Customer Service operator works
      // a customer queue, and an Agent Network Manager works an Agent estate. They were one menu.
      id: 'servicing',
      title: 'Customers',
      items: [
        { key: 'customers' as View, label: 'Customers', visible: isVisible('customers') },
        {
          key: 'customerClasses' as View,
          label: 'Customer classes',
          visible: isVisible('customerClasses'),
        },
      ],
    },
    {
      // Support stays its own section rather than becoming a sub-item: §4's "Customers" row lists
      // it, but folding a working queue into a directory heading hides it from the one role that
      // uses Support all day. Recorded as a deliberate deviation in the crosswalk.
      id: 'support',
      title: 'Support',
      items: [{ key: 'support' as View, label: 'Support inbox', visible: isVisible('support') }],
    },
    {
      id: 'agents',
      title: 'Agents',
      items: [
        { key: 'agents' as View, label: 'Agents', visible: isVisible('agents') },
        { key: 'agentClasses' as View, label: 'Agent classes', visible: isVisible('agentClasses') },
      ],
    },
    {
      id: 'institutions',
      title: 'Institutions',
      items: [
        {
          key: 'institutions' as View,
          label: 'Institutions',
          visible: isVisible('institutions'),
        },
      ],
    },
    {
      id: 'money',
      title: 'Transactions',
      items: [{ key: 'transfers' as View, label: 'Transactions', visible: isVisible('transfers') }],
    },
    {
      id: 'finance',
      title: 'Finance',
      items: [
        {
          key: 'ledgerExplorer' as View,
          label: 'Accounting records',
          visible: isVisible('ledgerExplorer'),
        },
        {
          key: 'reconciliation' as View,
          label: 'Money checks',
          visible: isVisible('reconciliation'),
        },
        {
          key: 'platformFunds' as View,
          label: 'Bank balance check',
          visible: isVisible('platformFunds'),
        },
        {
          key: 'bankingOperations' as View,
          label: 'Bank transfers',
          visible: isVisible('bankingOperations'),
        },
      ],
    },
    {
      id: 'commercial',
      title: 'Pricing',
      items: [
        {
          key: 'classOfService' as View,
          label: 'Class of service',
          visible: isVisible('classOfService'),
        },
        { key: 'feeRules' as View, label: 'Fees', visible: isVisible('feeRules') },
        {
          key: 'commissionRules' as View,
          label: 'Commissions',
          visible: isVisible('commissionRules'),
        },
        { key: 'rewardRules' as View, label: 'Rewards', visible: isVisible('rewardRules') },
        {
          key: 'productCatalogue' as View,
          label: 'Products',
          visible: isVisible('productCatalogue'),
        },
        {
          key: 'limitCatalogue' as View,
          label: 'Limits',
          visible: isVisible('limitCatalogue'),
        },
        {
          key: 'limitAssignments' as View,
          label: 'Who has which limit',
          visible: isVisible('limitAssignments'),
        },
      ],
    },
    {
      id: 'compliance',
      title: 'KYC and risk',
      items: [
        { key: 'kycQueue' as View, label: 'KYC reviews', visible: isVisible('kycQueue') },
        {
          key: 'kycProviders' as View,
          label: 'ID check providers',
          visible: isVisible('kycProviders'),
        },
        {
          key: 'kycTierPolicies' as View,
          label: 'KYC level rules',
          visible: isVisible('kycTierPolicies'),
        },
        {
          key: 'complianceCases' as View,
          label: 'Compliance cases',
          visible: isVisible('complianceCases'),
        },
        { key: 'fraudCases' as View, label: 'Fraud cases', visible: isVisible('fraudCases') },
      ],
    },
    {
      // The approved screens keep people and their access apart from system settings.
      id: 'staff',
      title: 'Staff',
      items: [
        {
          key: 'workforceDirectory' as View,
          label: 'All staff',
          visible: isVisible('workforceDirectory'),
        },
        {
          key: 'roleGovernance' as View,
          label: 'Staff roles',
          visible: isVisible('roleGovernance'),
        },
        {
          key: 'securitySettings' as View,
          label: 'Security settings',
          visible: isVisible('securitySettings'),
        },
        {
          key: 'workforceAccess' as View,
          label: 'Support staff',
          visible: isVisible('workforceAccess'),
        },
        {
          key: 'superAdminRecovery' as View,
          label: 'Owner recovery',
          visible: isVisible('superAdminRecovery'),
        },
      ],
    },
    {
      id: 'platform',
      title: 'Settings',
      items: [
        {
          key: 'bankingCredentials' as View,
          label: 'Monnify connection',
          visible: isVisible('bankingCredentials'),
        },
        {
          key: 'notifications' as View,
          label: 'Messages',
          visible: isVisible('notifications'),
        },
        { key: 'systemHealth' as View, label: 'System health', visible: isVisible('systemHealth') },
        {
          key: 'auditEvents' as View,
          label: 'Activity log',
          visible: isVisible('auditEvents') && !isVisible('auditInspection'),
        },
        {
          key: 'notificationOperations' as View,
          label: 'Message delivery',
          visible: isVisible('notificationOperations'),
        },
        {
          key: 'auditInspection' as View,
          label: 'Activity log',
          visible: isVisible('auditInspection'),
        },
      ],
    },
  ];

  // Approved rail order. A section added later still appears, after the known ones.
  const RAIL_ORDER = [
    'home',
    'decide',
    'servicing',
    'agents',
    'institutions',
    'money',
    'finance',
    'commercial',
    'compliance',
    'support',
    'staff',
    'platform',
  ];
  const railRank = (id: string) =>
    (RAIL_ORDER.indexOf(id) + RAIL_ORDER.length + 1) % (RAIL_ORDER.length + 1);
  const sections = [...allSections].sort((a, b) => railRank(a.id) - railRank(b.id));

  const toggleSection = (key: string) => {
    setActiveSection(key);
    setExpandedSections((prev) => ({ [key]: !prev[key] }));
  };

  const performNav = (view: View, context?: NavContext) => {
    if (!canAccessAdminView(view, principal.scopes, principal.roles, context)) return;
    if (view !== 'roleGovernance') setRoleTargetPrincipalId('');
    setCustomerGuard(false);
    setCustomerBusy(false);
    setAgentGuard(false);
    setAgentBusy(false);
    setApprovalGuard(false);
    setApprovalBusy(false);
    setLimitGuard(false);
    setLimitBusy(false);
    setClassGuard(false);
    setClassBusy(false);
    setDashboardGuard(false);
    setDashboardBusy(false);
    setSupportGuard(false);
    setSupportBusy(false);
    setRoleGuard(false);
    setRoleBusy(false);
    setWorkforceGuard(false);
    setWorkforceBusy(false);
    setComplianceGuard(false);
    setComplianceBusy(false);
    setKycProviderGuard(false);
    setKycProviderBusy(false);
    setBankingCredentialGuard(false);
    setBankingCredentialBusy(false);
    setKycTierPolicyGuard(false);
    setKycTierPolicyBusy(false);
    setRecoveryGuard(false);
    setRecoveryBusy(false);
    setLedgerGuard(false);
    setLedgerBusy(false);
    setNotificationGuard(false);
    setNotificationBusy(false);
    setNavigationQuery('');
    if (!context?.transactionKey && window.location.hash.startsWith('#transaction-history/'))
      window.location.hash = '';
    // A directory hand-off prefill belongs to one visit only: leaving Role governance (or moving
    // to any other view) drops it, while the hand-off's own navigation INTO roleGovernance keeps it.
    if (canonicalAdminView(view) !== 'roleGovernance') setRoleTargetPrincipalId('');
    setCurrentView(view);
    // Customer context belongs only to the destination explicitly selected from Customer 360°.
    // Clear it on every ordinary navigation so stale IDs cannot leak into unrelated screens.
    setNavContext(context ? { ...context } : {});

    const canonicalView = canonicalAdminView(view);
    const owningSection = sections.find((section) =>
      section.items.some((item) => item.key === canonicalView),
    );
    if (owningSection) {
      setActiveSection(owningSection.id);
      setExpandedSections({ [owningSection.id]: true });
    }
    // A successful navigation closes the drawer and moves focus to the page, not
    // back to the toggle; a denied navigation keeps the guard behaviour unchanged.
    focusContentRef.current = true;
    restoreFocusRef.current = false;
    setMobileOpen(false);
  };

  const handleNav = (view: View, context?: NavContext) => {
    if (!canAccessAdminView(view, principal.scopes, principal.roles, context)) return;
    if (
      (customerGuard && canonicalAdminView(currentView) === 'customers') ||
      (agentGuard && canonicalAdminView(currentView) === 'agents') ||
      (approvalGuard && canonicalAdminView(currentView) === 'approvalsInbox') ||
      (limitGuard && canonicalAdminView(currentView) === 'limitAssignments') ||
      (classGuard && canonicalAdminView(currentView) === 'agentClasses') ||
      (dashboardGuard && canonicalAdminView(currentView) === 'dashboardSettings') ||
      (supportGuard && canonicalAdminView(currentView) === 'support') ||
      (roleGuard && canonicalAdminView(currentView) === 'roleGovernance') ||
      (workforceGuard && canonicalAdminView(currentView) === 'workforceAccess') ||
      (complianceGuard && canonicalAdminView(currentView) === 'kycQueue') ||
      (kycProviderGuard && canonicalAdminView(currentView) === 'kycProviders') ||
      (bankingCredentialGuard && canonicalAdminView(currentView) === 'bankingCredentials') ||
      (kycTierPolicyGuard && canonicalAdminView(currentView) === 'kycTierPolicies') ||
      (recoveryGuard && canonicalAdminView(currentView) === 'superAdminRecovery') ||
      (ledgerGuard && canonicalAdminView(currentView) === 'ledgerExplorer') ||
      (notificationGuard && canonicalAdminView(currentView) === 'notifications')
    ) {
      restoreFocusRef.current = false;
      setMobileOpen(false);
      setPendingLeave({ view, context });
      return;
    }
    performNav(view, context);
  };
  transactionNavigation.current = (transactionKey) => handleNav('transfers', { transactionKey });
  const requestLogout = () => {
    if (
      (customerGuard && canonicalAdminView(currentView) === 'customers') ||
      (agentGuard && canonicalAdminView(currentView) === 'agents') ||
      (approvalGuard && canonicalAdminView(currentView) === 'approvalsInbox') ||
      (limitGuard && canonicalAdminView(currentView) === 'limitAssignments') ||
      (classGuard && canonicalAdminView(currentView) === 'agentClasses') ||
      (dashboardGuard && canonicalAdminView(currentView) === 'dashboardSettings') ||
      (supportGuard && canonicalAdminView(currentView) === 'support') ||
      (roleGuard && canonicalAdminView(currentView) === 'roleGovernance') ||
      (workforceGuard && canonicalAdminView(currentView) === 'workforceAccess') ||
      (complianceGuard && canonicalAdminView(currentView) === 'kycQueue') ||
      (kycProviderGuard && canonicalAdminView(currentView) === 'kycProviders') ||
      (bankingCredentialGuard && canonicalAdminView(currentView) === 'bankingCredentials') ||
      (kycTierPolicyGuard && canonicalAdminView(currentView) === 'kycTierPolicies') ||
      (recoveryGuard && canonicalAdminView(currentView) === 'superAdminRecovery') ||
      (ledgerGuard && canonicalAdminView(currentView) === 'ledgerExplorer') ||
      (notificationGuard && canonicalAdminView(currentView) === 'notifications')
    ) {
      restoreFocusRef.current = false;
      setMobileOpen(false);
      setPendingLeave({ logout: true });
      return;
    }
    logout();
  };

  const navigateWithCustomer = (view: View, customerId: string) => {
    handleNav(view, { customerId });
  };

  // Legacy view aliases remain supported, but every alias passes the same route guard.
  const renderContent = () => {
    if (!canAccessAdminView(currentView, principal.scopes, principal.roles, navContext)) {
      return (
        <div role="alert" className="mn-route-denied">
          This screen is not available to the current workforce principal.
        </div>
      );
    }

    const effectiveView = canonicalAdminView(currentView);
    switch (effectiveView) {
      case 'dashboard':
        return (
          <DashboardScreen
            onNavigate={(view, context) => handleNav(view as View, context)}
            onNavigateToCustomers={() => handleNav('customers')}
            onNavigateToAgents={(opts) =>
              handleNav(
                'agents',
                opts?.openApplications ? { openAgentApplications: true } : undefined,
              )
            }
          />
        );
      case 'dashboardSettings':
        return <DashboardSettingsScreen onDashboardGuardChange={reportDashboardGuard} />;
      case 'customers':
        return (
          <CustomerDirectoryScreen
            onNavigate={(view, customerId) => navigateWithCustomer(view as View, customerId)}
            onOpenInstitutionWorkspace={
              isVisible('institutions')
                ? (institutionId: string) =>
                    handleNav('institutionWorkspace', {
                      institutionId,
                      institutionTab: 'enrolments',
                    })
                : undefined
            }
            selectedCustomerId={navContext.customerId}
            onCustomerGuardChange={reportCustomerGuard}
          />
        );
      case 'customerSearch':
        return (
          <CustomerRecordSearchScreen
            onOpenCustomer={
              isVisible('customers')
                ? (customerId: string) => handleNav('customers', { customerId })
                : undefined
            }
          />
        );
      case 'customerClasses':
        return (
          <CustomerClassesScreen
            onOpenCustomerDirectory={
              isVisible('customers') ? () => handleNav('customers') : undefined
            }
          />
        );
      case 'agents':
        return (
          <AgentNetworkScreen
            onAgentGuardChange={reportAgentGuard}
            initialAgentId={navContext.agentId}
            initialOpenApplications={navContext.openAgentApplications}
            onNavigateToSupportTickets={
              isVisible('support')
                ? (agentId: string) => handleNav('support', { agentId })
                : undefined
            }
            onOpenJournal={
              isVisible('ledgerExplorer')
                ? (journalId: string) => handleNav('ledgerExplorer', { journalId })
                : undefined
            }
          />
        );
      case 'agentClasses':
        return <AgentClassesScreen onClassGuardChange={reportClassGuard} />;
      case 'support':
        return (
          <SupportTicketsScreen
            onSupportGuardChange={reportSupportGuard}
            initialCustomerId={navContext.customerId}
            initialAgentId={navContext.agentId}
            onBackToAgent={
              navContext.agentId && isVisible('agents')
                ? () => handleNav('agents', { agentId: navContext.agentId })
                : undefined
            }
            onBackToCustomer={
              navContext.customerId && isVisible('customers')
                ? () => handleNav('customers', { customerId: navContext.customerId })
                : undefined
            }
            onNavigateToCustomer={
              isVisible('customers')
                ? (customerId: string) => handleNav('customers', { customerId })
                : undefined
            }
            onNavigateToAgent={
              isVisible('agents')
                ? (agentId: string) => handleNav('agents', { agentId })
                : undefined
            }
          />
        );
      case 'transfers':
        if (!navContext.customerId)
          return (
            /*
              F01–F06 / F17 / F19. The unified Transaction History destination now hosts the
              approved money-movement surfaces as contextual workspace tabs (History list /
              Transaction trace / Cash-to-Cash). The rail still carries ONE destination — the
              legacy cashIn / cashOut / cashToCashOps rail entries stay removed and their
              regression tests stay green — while the trace and Cash-to-Cash screens become
              genuinely reachable instead of dead code.
            */
            <FinanceMoneyWorkspace
              onNavigate={(view) => handleNav(view as View)}
              initialTransactionId={navContext.transactionId}
              initialTransactionType={navContext.transactionType}
              onOpenJournal={(journalId) => handleNav('ledgerExplorer', { journalId })}
              onOpenSupport={(context) =>
                handleNav(
                  'support',
                  context.customerId ? { customerId: context.customerId } : undefined,
                )
              }
              onOpenCustomerActivity={
                isVisible('customers')
                  ? (customerId) => handleNav('customers', { customerId })
                  : undefined
              }
              onBackToReconciliation={
                isVisible('reconciliation') ? () => handleNav('reconciliation') : undefined
              }
            />
          );
        return (
          <TransactionObservabilityScreen
            initialType="TRANSFER"
            initialCustomerId={navContext.customerId}
            initialTransactionId={navContext.transactionId}
            onOpenJournal={(journalId) => handleNav('ledgerExplorer', { journalId })}
            onBackToCustomer={
              navContext.customerId
                ? () => handleNav('customers', { customerId: navContext.customerId })
                : undefined
            }
          />
        );

      case 'ledgerExplorer':
        return (
          <LedgerOperationsScreen
            onLedgerGuardChange={reportLedgerGuard}
            initialJournalId={navContext.journalId}
            initialReference={navContext.ledgerReference}
          />
        );
      case 'reconciliation':
        return (
          <ReconciliationObservabilityScreen
            initialTab={navContext.reconciliationTab}
            initialInstitutionId={navContext.institutionId}
            onOpenJournal={(journalId) => handleNav('ledgerExplorer', { journalId })}
          />
        );
      case 'platformFunds':
        return (
          <PlatformFundsScreen
            onOpenJournal={(journalId) => handleNav('ledgerExplorer', { journalId })}
          />
        );
      case 'bankingOperations':
        return (
          <BankingOperationsScreen
            initialInstitutionId={navContext.institutionId}
            onOpenReconciliation={(institutionId) =>
              handleNav('reconciliation', {
                institutionId,
                reconciliationTab: 'evidence',
              })
            }
          />
        );
      case 'bankingCredentials':
        return (
          <div className="layout-screen">
            <BankingCredentialSettings
              principal={principal ?? null}
              onGuardChange={reportBankingCredentialGuard}
            />
          </div>
        );
      case 'securitySettings':
        return <SecuritySettingsScreen />;
      case 'classOfService':
        return <ClassOfServiceScreen />;
      case 'feeRules':
        return <CommercialRulesScreen initialTab="fees" />;
      case 'commissionRules':
        return <CommercialRulesScreen initialTab="commissions" />;
      case 'rewardRules':
        return <CommercialRulesScreen initialTab="rewards" />;
      case 'productCatalogue':
        return <CommercialRulesScreen initialTab="products" />;
      case 'limitCatalogue':
        return (
          <CommercialRulesScreen
            initialTab="limits"
            onOpenProfileAssignments={(code) =>
              handleNav('limitAssignments', { limitProfileCode: code })
            }
          />
        );
      case 'limitAssignments':
        return (
          <>
            <LimitAssignmentScreen
              onLimitGuardChange={reportLimitGuard}
              initialCustomerId={navContext.customerId}
              initialProfileCode={navContext.limitProfileCode}
              onBackToCustomer={
                navContext.customerId
                  ? () => handleNav('customers', { customerId: navContext.customerId })
                  : undefined
              }
            />
            {navContext.agentId && !navContext.customerId && (
              <div
                style={{
                  padding: '0 clamp(16px, 3vw, 32px) clamp(16px, 3vw, 32px)',
                  maxWidth: 1440,
                }}
              >
                <AgentLimitAssignmentFlow initialAgentId={navContext.agentId} />
              </div>
            )}
          </>
        );
      case 'kycQueue':
        return (
          <ComplianceScreen
            onComplianceGuardChange={reportComplianceGuard}
            initialCustomerId={navContext.customerId}
            mode="kyc"
            liveWorkspace
            onBackToCustomer={
              navContext.customerId && isVisible('customers')
                ? () => handleNav('customers', { customerId: navContext.customerId })
                : undefined
            }
            onNavigateToCustomer={
              isVisible('customers')
                ? (customerId: string) => handleNav('customers', { customerId })
                : undefined
            }
            onNavigateToKycProviders={
              isVisible('kycProviders') ? () => handleNav('kycProviders') : undefined
            }
            onNavigateToKycTierPolicies={
              isVisible('kycTierPolicies') ? () => handleNav('kycTierPolicies') : undefined
            }
            onNavigateToComplianceCases={
              isVisible('complianceCases')
                ? (customerId?: string) =>
                    handleNav('complianceCases', customerId ? { customerId } : undefined)
                : undefined
            }
            onNavigateToSupport={
              isVisible('support')
                ? (customerId?: string) =>
                    handleNav('support', customerId ? { customerId } : undefined)
                : undefined
            }
          />
        );
      case 'kycProviders':
        return (
          <KycProviderManagementScreen
            onGuardChange={reportKycProviderGuard}
            onNavigateToKycReviews={isVisible('kycQueue') ? () => handleNav('kycQueue') : undefined}
            onNavigateToTierPolicies={
              isVisible('kycTierPolicies') ? () => handleNav('kycTierPolicies') : undefined
            }
          />
        );
      case 'kycTierPolicies':
        return (
          <KycTierPolicyManagementScreen
            onGuardChange={reportKycTierPolicyGuard}
            onNavigateToKycReviews={isVisible('kycQueue') ? () => handleNav('kycQueue') : undefined}
            onNavigateToProviders={
              isVisible('kycProviders') ? () => handleNav('kycProviders') : undefined
            }
          />
        );
      case 'complianceCases':
        return (
          <ComplianceScreen
            initialCustomerId={navContext.customerId}
            initialCategory="ALL"
            mode="cases"
            liveWorkspace
            onBackToCustomer={
              navContext.customerId && isVisible('customers')
                ? () => handleNav('customers', { customerId: navContext.customerId })
                : undefined
            }
            onNavigateToCustomer={
              isVisible('customers')
                ? (customerId: string) => handleNav('customers', { customerId })
                : undefined
            }
            onNavigateToSupport={
              isVisible('support')
                ? (customerId?: string) =>
                    handleNav('support', customerId ? { customerId } : undefined)
                : undefined
            }
          />
        );
      case 'fraudCases':
        return (
          <RiskFraudScreen
            initialCustomerId={navContext.customerId}
            liveWorkspace
            onBackToCustomer={
              navContext.customerId && isVisible('customers')
                ? () => handleNav('customers', { customerId: navContext.customerId })
                : undefined
            }
            onNavigateToCustomer={
              isVisible('customers')
                ? (customerId: string) => handleNav('customers', { customerId })
                : undefined
            }
            onNavigateToSupport={
              isVisible('support')
                ? (customerId?: string) =>
                    handleNav('support', customerId ? { customerId } : undefined)
                : undefined
            }
          />
        );
      case 'workforceAccess':
        return (
          <WorkforceAdminScreen
            onWorkforceGuardChange={reportWorkforceGuard}
            onOpenDirectory={() => handleNav('workforceDirectory')}
          />
        );
      case 'roleGovernance':
        return (
          <RoleAssignmentScreen
            onRoleGuardChange={reportRoleGuard}
            initialTargetPrincipalId={roleTargetPrincipalId || undefined}
            onOpenDirectory={
              isVisible('workforceDirectory') ? () => handleNav('workforceDirectory') : undefined
            }
            onClearHandoff={() => setRoleTargetPrincipalId('')}
          />
        );
      case 'approvalsInbox':
        return (
          <ApprovalsScreen
            onApprovalGuardChange={reportApprovalGuard}
            onOpenJournal={
              isVisible('ledgerExplorer')
                ? (journalId: string) => handleNav('ledgerExplorer', { journalId })
                : undefined
            }
            onOpenApprovedEnrolment={
              // The workspace route is contextual (it needs an institution id), so the directory
              // is what proves this session may open it. The navigation itself is re-checked by
              // `handleNav` with the institution the hand-off carries.
              isVisible('institutions')
                ? (handoff) =>
                    handleNav('institutionWorkspace', {
                      institutionId: handoff.institutionId,
                      enrolmentApprovalId: handoff.approvalId,
                    })
                : undefined
            }
          />
        );
      case 'superAdminRecovery':
        return <SuperAdminRecoveryScreen onRecoveryGuardChange={reportRecoveryGuard} />;
      case 'notifications':
        return <NotificationManagementScreen onNotificationGuardChange={reportNotificationGuard} />;
      case 'systemHealth':
        return (
          <SystemHealthScreen
            onOpenNotifications={
              isVisible('notifications') ? () => handleNav('notifications') : undefined
            }
            onOpenNotificationOperations={
              isVisible('notificationOperations')
                ? () => handleNav('notificationOperations')
                : undefined
            }
          />
        );
      case 'auditEvents':
        return (
          <AuditTrailScreen
            initialCustomerId={navContext.customerId}
            initialEntityId={navContext.auditEntityId}
            initialEntityType={navContext.auditEntityType}
            initialCorrelationId={navContext.correlationId}
          />
        );
      case 'notificationOperations':
        return (
          <NotificationOperationsScreen
            initialStatus={navContext.notificationStatus}
            initialWindow={
              navContext.notificationFrom || navContext.notificationTo
                ? {
                    from: navContext.notificationFrom ?? '',
                    to: navContext.notificationTo ?? '',
                    exclusive: navContext.notificationToExclusive === true,
                  }
                : undefined
            }
            onOpenAuditSearch={
              isVisible('auditEvents')
                ? (correlationId: string) => handleNav('auditEvents', { correlationId })
                : undefined
            }
          />
        );
      case 'workforceDirectory':
        return (
          <WorkforceDirectoryScreen
            onGovernAccess={(principalId) => {
              if (!canAccessAdminView('roleGovernance', principal.scopes, principal.roles)) return;
              setRoleTargetPrincipalId(principalId);
              performNav('roleGovernance');
            }}
          />
        );
      case 'auditInspection':
        return <AuditInspectionScreen />;
      case 'institutions':
        return (
          <InstitutionDirectoryScreen
            onOpenInstitution={(institutionId) =>
              handleNav('institutionWorkspace', { institutionId })
            }
          />
        );
      case 'institutionWorkspace':
        return (
          <InstitutionWorkspaceScreen
            institutionId={navContext.institutionId}
            enrolmentApprovalId={navContext.enrolmentApprovalId}
            initialTab={navContext.institutionTab}
            onBackToDirectory={() => handleNav('institutions')}
          />
        );
      default:
        return null;
    }
  };

  // "SUPER_ADMIN" is a system code; staff read "Super Admin".
  const roleName = (principal.roles[0] ?? 'OPERATOR')
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
  const principalHandle = principal.principalId.split(':').pop() || principal.principalId;
  const principalInitial = roleName
    .split(' ')
    .map((word) => word.charAt(0))
    .join('')
    .slice(0, 2);

  const renderNavGroups = (variant: 'rail' | 'drawer') => {
    const prefix = variant === 'rail' ? '' : 'mobile-';
    return sections.map((section) => {
      const visibleItems = section.items.filter((item) => item.visible);
      if (visibleItems.length === 0) return null;
      const expanded = !!expandedSections[section.id];
      const panelId = `mn-nav-${variant}-group-${section.id}`;

      return (
        <div
          key={section.id}
          className={`mn-nav__group${activeSection === section.id ? ' mn-nav__group--current' : ''}`}
        >
          <button
            type="button"
            className="mn-nav__group-toggle"
            aria-expanded={expanded}
            aria-controls={panelId}
            id={variant === 'rail' ? `mn-nav-rail-header-${section.id}` : undefined}
            data-testid={
              variant === 'drawer'
                ? `mobile-section-${section.id}`
                : `section-heading-${section.id}`
            }
            onClick={() => toggleSection(section.id)}
          >
            <span className="mn-nav__group-title">{section.title}</span>
            <span className="mn-nav__chevron" aria-hidden="true" />
          </button>
          <div className="mn-nav__items" id={panelId} hidden={!expanded}>
            {visibleItems.map((item) => {
              const isActive = canonicalAdminView(currentView) === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="mn-nav__item"
                  data-testid={`${prefix}nav-${item.key}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNav(item.key)}
                >
                  {/* Label kept as a single text node so existing accessible names and
                      exact-text regression assertions remain unchanged. */}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      );
    });
  };

  return (
    <div className={`mn-shell${sidebarCollapsed ? ' mn-shell--collapsed' : ''}`}>
      <a className="mn-skip-link" href="#mn-main-workspace">
        Skip to main content
      </a>

      <aside className="mn-shell__sidebar" data-testid="desktop-nav">
        <div className="one-rail" aria-label="Navigation sections">
          <img src="/favicon.png" alt="MonieNaija" className="one-rail__logo" />
          {sections
            .filter((section) => section.items.some((item) => item.visible))
            .map((section) => (
              <button
                key={section.id}
                type="button"
                title={section.title}
                aria-label={`Open ${section.title} navigation`}
                data-testid={`section-${section.id}`}
                aria-controls={`mn-nav-rail-group-${section.id}`}
                aria-expanded={!!expandedSections[section.id] && !sidebarCollapsed}
                aria-pressed={activeSection === section.id && !sidebarCollapsed}
                className={
                  activeSection === section.id && !sidebarCollapsed
                    ? 'one-rail__button one-rail__button--active'
                    : 'one-rail__button'
                }
                onClick={() => {
                  setSidebarCollapsed(false);
                  setActiveSection(section.id);
                  setExpandedSections({ [section.id]: true });
                  requestAnimationFrame(() => {
                    const header = document.getElementById(`mn-nav-rail-header-${section.id}`);
                    const nav = header?.closest('.mn-nav');
                    if (header && nav)
                      nav.scrollTop = header.offsetTop - (nav as HTMLElement).offsetTop;
                  });
                }}
              >
                <NavIcon name={section.id} />
              </button>
            ))}
          <button
            type="button"
            className="one-rail__button one-rail__button--end"
            title="Sign out"
            aria-label="Sign out"
            onClick={requestLogout}
          >
            <NavIcon name="signOut" />
          </button>
        </div>
        <div className="one-nav-panel" id="one-desktop-navigation" hidden={sidebarCollapsed}>
          <div className="one-nav-heading">
            <div className="mn-shell__brand">
              <img
                src="/one/monienaija-wordmark.png"
                alt="MonieNaija"
                className="one-nav-wordmark"
              />
            </div>
            <button
              type="button"
              className="one-nav-collapse"
              aria-label="Collapse sidebar"
              aria-expanded={!sidebarCollapsed}
              aria-controls="one-desktop-navigation"
              onClick={() => setSidebarCollapsed(true)}
            >
              ‹
            </button>
          </div>
          <nav className="mn-nav" aria-label="Main navigation">
            {renderNavGroups('rail')}
          </nav>
          <div className="one-nav-note">
            <strong>Signed in as</strong>
            <span>{roleName}. The menu shows only what your role can use.</span>
          </div>
        </div>
        {sidebarCollapsed && (
          <button
            type="button"
            className="one-nav-expand"
            aria-label="Expand sidebar"
            aria-expanded="false"
            aria-controls="one-desktop-navigation"
            onClick={() => setSidebarCollapsed(false)}
          >
            ›
          </button>
        )}
      </aside>

      {/* Compact top app bar: shown below the persistent-rail breakpoint. */}
      <header className="mn-shell__topbar" data-testid="mobile-header">
        <button
          type="button"
          className="mn-topbar__toggle"
          ref={drawerToggleRef}
          aria-label="Navigation menu"
          aria-expanded={mobileOpen}
          aria-controls="mn-navigation-drawer"
          data-testid="mobile-menu-toggle"
          onClick={toggleDrawer}
        >
          <span aria-hidden="true">{mobileOpen ? '✕' : '☰'}</span>
        </button>
        <span className="mn-topbar__brand">MonieNaija</span>
        <span className="mn-topbar__role">{roleName}</span>
      </header>

      <div className="one-command-bar">
        <GlobalSearch
          query={navigationQuery}
          onQuery={setNavigationQuery}
          canSearchCustomers={isVisible('customers')}
          sessionKey={JSON.stringify([
            principal.principalId,
            principal.sessionId,
            principal.scopes,
          ])}
          workspaces={sections.flatMap((section) => section.items).filter((item) => item.visible)}
          onWorkspace={(key) => handleNav(key as View)}
          onCustomer={(customerId) => handleNav('customers', { customerId })}
        />
        <div className="one-account" ref={accountRef}>
          <button
            type="button"
            className="one-account__trigger"
            ref={accountButtonRef}
            aria-label="Account menu"
            aria-expanded={accountOpen}
            aria-controls="one-account-menu"
            onClick={() => setAccountOpen((open) => !open)}
          >
            <span className="one-command-avatar">{principalInitial}</span>
            <span className="one-account__role">{roleName}</span>
            <span aria-hidden="true">⌄</span>
          </button>
          {accountOpen && (
            <div className="one-account__menu" id="one-account-menu">
              <div className="one-account__details">
                <strong>{roleName}</strong>
                <span title={principal.principalId}>{principalHandle}</span>
              </div>
              <details>
                <summary>Session details</summary>
                <p>
                  {principal.audience} · {principal.assuranceLevel}
                </p>
                <details>
                  <summary>Allowed scopes ({principal.scopes.length})</summary>
                  <ul>
                    {principal.scopes.map((scope) => (
                      <li key={scope}>{scope}</li>
                    ))}
                  </ul>
                </details>
              </details>
              <button
                type="button"
                onClick={() => {
                  setAccountOpen(false);
                  requestLogout();
                }}
              >
                Log out
              </button>
            </div>
          )}
        </div>
      </div>
      <div
        className="mn-shell__content"
        id="mn-main-workspace"
        data-testid="main-content"
        data-view={canonicalAdminView(currentView)}
        ref={contentRef}
        tabIndex={-1}
      >
        {renderContent()}
      </div>

      {pendingLeave && (
        <div className="cm-modal-backdrop" role="presentation">
          <section
            ref={leaveDialogRef}
            tabIndex={-1}
            className="cm-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mn-customer-leave-title"
          >
            <h2 id="mn-customer-leave-title">
              {canonicalAdminView(currentView) === 'agents'
                ? 'Leave Agent review?'
                : canonicalAdminView(currentView) === 'approvalsInbox'
                  ? 'Leave approval review?'
                  : canonicalAdminView(currentView) === 'limitAssignments'
                    ? 'Leave limit assignment review?'
                    : canonicalAdminView(currentView) === 'agentClasses'
                      ? 'Leave Agent class review?'
                      : canonicalAdminView(currentView) === 'dashboardSettings'
                        ? 'Leave dashboard settings?'
                        : canonicalAdminView(currentView) === 'support'
                          ? 'Leave support ticket review?'
                          : canonicalAdminView(currentView) === 'roleGovernance'
                            ? 'Leave role change review?'
                            : canonicalAdminView(currentView) === 'workforceAccess'
                              ? 'Leave workforce access review?'
                              : canonicalAdminView(currentView) === 'kycQueue'
                                ? 'Leave KYC decision review?'
                                : canonicalAdminView(currentView) === 'kycProviders'
                                  ? 'Leave KYC provider governance?'
                                  : canonicalAdminView(currentView) === 'kycTierPolicies'
                                    ? 'Leave KYC tier-policy governance?'
                                    : canonicalAdminView(currentView) === 'superAdminRecovery'
                                      ? 'Leave recovery review?'
                                      : canonicalAdminView(currentView) === 'ledgerExplorer'
                                        ? 'Leave ledger reversal review?'
                                        : canonicalAdminView(currentView) === 'notifications'
                                          ? 'Leave notification review?'
                                          : 'Leave customer information?'}
            </h2>
            <p>
              {canonicalAdminView(currentView) === 'agents'
                ? 'Leaving discards unsaved Agent and funding entries, any visible one-time credential and local review locks. A funding key may remain in browser storage, but an earlier action may already have occurred; inspect Agent, funding, approval, ledger and audit records before acting again.'
                : canonicalAdminView(currentView) === 'approvalsInbox'
                  ? 'Leaving discards approval and funding entries and local review locks. A decision or posting may already have occurred; inspect authoritative funding, approval, ledger and audit records before acting again.'
                  : canonicalAdminView(currentView) === 'limitAssignments'
                    ? 'Leaving discards assignment entries and local review locks. An action may already have occurred; inspect assignments and audit history before acting again.'
                    : canonicalAdminView(currentView) === 'agentClasses'
                      ? 'Leaving discards class and limit drafts and local review locks. An action may already have occurred; inspect class, assignment and audit records before acting again.'
                      : canonicalAdminView(currentView) === 'dashboardSettings'
                        ? 'Leaving discards dashboard assignment drafts and local review locks. An action may already have occurred; inspect assignment and audit history before acting again.'
                        : canonicalAdminView(currentView) === 'support'
                          ? 'Leaving discards ticket drafts, message retry keys and local review locks. An action may already have occurred; inspect ticket, message and audit history before acting again.'
                          : canonicalAdminView(currentView) === 'roleGovernance'
                            ? 'Leaving discards the role change draft and local review lock. An action may already have occurred; inspect authorized workforce, approval and audit records before acting again.'
                            : canonicalAdminView(currentView) === 'workforceAccess'
                              ? 'Leaving discards workforce drafts, local review locks and any visible one-time credential, which may not be retrievable. An action may already have occurred; inspect workforce and audit records before acting again.'
                              : canonicalAdminView(currentView) === 'kycQueue'
                                ? 'Leaving discards the KYC decision draft and local review lock. An action may already have occurred; inspect the customer assessment and audit history before acting again.'
                                : canonicalAdminView(currentView) === 'kycProviders'
                                  ? 'Leaving discards provider-routing edits and any local retry request id. A proposal may already have been recorded; reload proposals and published history before submitting a replacement.'
                                  : canonicalAdminView(currentView) === 'kycTierPolicies'
                                    ? 'Leaving discards the tier-policy draft and any local retry request id. A proposal may already have been recorded; reload proposals and published versions before submitting a replacement.'
                                    : canonicalAdminView(currentView) === 'superAdminRecovery'
                                      ? 'Leaving discards the recovery statement, receipt and local review lock. Recovery may already have occurred; inspect authorized recovery, assignment, session and audit records before acting again.'
                                      : canonicalAdminView(currentView) === 'ledgerExplorer'
                                        ? 'Leaving discards reversal details and local journal safeguards. A request or reversal may already exist; inspect journal, approval and audit records before acting again.'
                                        : canonicalAdminView(currentView) === 'notifications'
                                          ? 'Leaving discards notification trigger, template, checker and test-send drafts and local safeguards. A proposal, decision, execution or test-send may already exist; independently review relevant approval, configuration, template, provider and audit records before acting again.'
                                          : 'Leaving discards the customer draft, one-time proof or upload retry key, and any local uncertain-outcome lock. An earlier action may already have occurred; inspect current records and audit history before acting again.'}
            </p>
            {(customerBusy ||
              agentBusy ||
              approvalBusy ||
              limitBusy ||
              classBusy ||
              dashboardBusy ||
              supportBusy ||
              roleBusy ||
              workforceBusy ||
              complianceBusy ||
              kycProviderBusy ||
              bankingCredentialBusy ||
              kycTierPolicyBusy ||
              recoveryBusy ||
              ledgerBusy ||
              notificationBusy) && (
              <p>A request is in progress. Leaving cannot cancel or confirm the server outcome.</p>
            )}
            <div className="cm-actions-row">
              <button
                type="button"
                className="cm-button cm-button-secondary"
                onClick={() => setPendingLeave(null)}
              >
                Keep working
              </button>
              <button
                type="button"
                className="cm-button cm-button-danger"
                onClick={() => {
                  const destination = pendingLeave;
                  setPendingLeave(null);
                  if ('logout' in destination) logout();
                  else performNav(destination.view, destination.context);
                }}
              >
                Discard and leave
              </button>
            </div>
          </section>
        </div>
      )}
      {mobileOpen && (
        <div className="mn-drawer-layer">
          <div
            className="mn-drawer__backdrop"
            data-testid="mobile-nav-backdrop"
            onClick={closeDrawer}
            aria-hidden="true"
          />
          <div
            className="mn-drawer"
            id="mn-navigation-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            data-testid="mobile-nav"
            ref={drawerRef}
          >
            <div className="mn-drawer__header">
              <span className="mn-drawer__brand">MonieNaija</span>
              <button
                type="button"
                className="mn-drawer__close"
                aria-label="Close navigation menu"
                data-testid="mobile-menu-close"
                onClick={closeDrawer}
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>

            <nav className="mn-nav mn-nav--drawer" aria-label="Mobile navigation">
              {renderNavGroups('drawer')}
            </nav>
          </div>
        </div>
      )}
    </div>
  );
};
