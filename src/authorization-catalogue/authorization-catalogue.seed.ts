import {
  FunctionSensitivity,
  FunctionV1Status,
  RoleFunctionAccessType,
} from './authorization-catalogue.enums';

/**
 * V1-ADMIN-AUTHORIZATION-FOUNDATION-01 seed data.
 *
 * SOURCE OF TRUTH: every function_code below is taken verbatim from
 * docs/V1/V1-ADMIN-ROLE-AND-PERMISSION-SPEC-01.md §7 (function catalogue).
 * No function identifiers are invented here. Role boundaries and the
 * role→function assignments below are taken from that same document's §6
 * per-role definitions and §9 matrix, as finalized (non-reopenable) by
 * docs/V1/V1-ADMIN-ROLE-AND-PERMISSION-DECISIONS-01.md.
 *
 * EXCEPTION — three functions added by a later task: `customer.view_address`,
 * `customer.view_contact_methods`, `customer.view_identity_documents` were not
 * present in the original SPEC-01 §7 catalogue (a gap documented by
 * V1-ADMIN-AUTHORIZATION-CUSTOMER-READ-01). Their function identifiers,
 * sensitivity classification, and exact role assignments are instead sourced
 * from docs/V1/V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-DECISION-01.md (approved),
 * implemented by V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01.
 *
 * IMPORTANT — what `assignable` does and does not mean here:
 *   - `assignable: false` is used for every FUTURE / OUT_OF_V1_SCOPE
 *     function, and for the explicit non-assignable list named in the
 *     V1-ADMIN-AUTHORIZATION-FOUNDATION-01 task (transaction.search,
 *     transaction-level reversal, agent.manage_permissions,
 *     compliance.restrict_account/
 *     release_restriction, audit.export, reconciliation.investigate/resolve,
 *     dedicated fraud-engine functions, external Treasury/settlement
 *     functions). None of these receive any row in ROLE_FUNCTION_SEED.
 *   - `workforce.role.create`/`workforce.role.modify` were FUTURE/
 *     non-assignable as of V1-ADMIN-AUTHORIZATION-FOUNDATION-01 ("Decision
 *     10: when built, requires dual-control governance"). They became
 *     IMPLEMENTED/assignable under
 *     V1-ADMIN-ROLE-DEFINITION-GOVERNANCE-IMPLEMENTATION-01, which built
 *     exactly that dual-control governance (SUPER_ADMIN initiates,
 *     FINANCE_CONTROLLER independently approves, via
 *     RoleDefinitionGovernanceService) — see role assignments below.
 *   - `assignable: true` on a BACKEND_ONLY function (e.g. ledger.post,
 *     ledger.reverse, transaction.view, reconciliation.view) means the
 *     approved role→function matrix intentionally assigns catalogue
 *     OWNERSHIP of that function now (so the correct future maker/checker
 *     owner is already represented), while the function itself remains
 *     unreachable/unenforced at runtime until a later, dedicated task wires
 *     it up. This catalogue is NOT wired into the live
 *     AuthorizationService/RoutePolicyRegistry in this task, so no runtime
 *     behavior changes as a result of any `assignable: true` value here.
 *   - `ledger.approve_adjustment` is the one BACKEND/ledger-domain exception:
 *     it is classified FUTURE (no governed action exists for it at all
 *     today, unlike ledger.post/reverse which exist as backend code paths),
 *     so per the task's explicit instruction it is seeded as
 *     `assignable: false` and is not assigned to any role, including
 *     FINANCE_CONTROLLER. This intentional asymmetry (FINANCE_PREPARER holds
 *     ledger.post/reverse as INITIATE, but no role yet holds a matching
 *     APPROVE function) is documented in the task report and will be
 *     resolved when a later task creates the actual governed action.
 */

export interface AuthorizationFunctionSeed {
  functionCode: string;
  domain: string;
  name: string;
  description: string;
  sensitivity: FunctionSensitivity;
  v1Status: FunctionV1Status;
  assignable: boolean;
  financeClassRestricted?: boolean;
  makerCheckerRequired?: boolean;
  approvalRequired?: boolean;
  superAdminExcluded?: boolean;
  auditorVisible?: boolean;
  notes?: string;
}

export interface AuthorizationRoleSeed {
  roleKey: string;
  displayName: string;
  description: string;
  financeRoleClass?: boolean;
  administrativeCapability?: boolean;
  readOnly?: boolean;
  makerEligible?: boolean;
  checkerEligible?: boolean;
}

export interface AuthorizationRoleFunctionSeed {
  roleKey: string;
  functionCode: string;
  accessType: RoleFunctionAccessType;
}

const { READ, OPERATIONAL, SENSITIVE, PRIVILEGED, CRITICAL_FINANCIAL } = FunctionSensitivity;
const { IMPLEMENTED, PARTIALLY_IMPLEMENTED, BACKEND_ONLY, FUTURE, OUT_OF_V1_SCOPE } =
  FunctionV1Status;

export const AUTHORIZATION_FUNCTION_SEED: AuthorizationFunctionSeed[] = [
  // ---------------------------------------------------------------- CUSTOMER
  {
    functionCode: 'customer.view',
    domain: 'CUSTOMER',
    name: 'View customer profile',
    description: 'View a customer profile and KYC tier.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.create',
    domain: 'CUSTOMER',
    name: 'Create customer',
    description: 'Create a new customer record.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.suspend',
    domain: 'CUSTOMER',
    name: 'Suspend customer',
    description: 'Transition a customer to SUSPENDED status.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decision 4: distinct function from activate/close though the route may remain unified.',
  },
  {
    functionCode: 'customer.activate',
    domain: 'CUSTOMER',
    name: 'Activate customer',
    description: 'Transition a customer back to ACTIVE status.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decision 4: distinct function from suspend/close though the route may remain unified.',
  },
  {
    functionCode: 'customer.close',
    domain: 'CUSTOMER',
    name: 'Close customer',
    description: 'Transition a customer to CLOSED status.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes:
      'Decision 4: distinct function from suspend/activate though the route may remain unified.',
  },
  {
    functionCode: 'customer.manage_classes',
    domain: 'CUSTOMER',
    name: 'Manage customer classes',
    description:
      'Create and update Customer class-of-service configuration and assign or switch a customer class.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'COMMERCIAL-IMPLEMENTATION-COORDINATION §3.1 — distinct from customer.create/suspend/activate/close. Class-of-service eligibility, not per-customer authorization. Seeded EXECUTE grants to SUPER_ADMIN and CUSTOMER_SERVICE (roles already holding customer.view; AGENT_NETWORK_MANAGER is excluded rather than widening it to customer.view).',
  },
  {
    functionCode: 'customer.terminate',
    domain: 'CUSTOMER',
    name: 'Terminate customer',
    description: 'Future finer-grained terminal customer status, distinct from close.',
    sensitivity: OPERATIONAL,
    v1Status: FUTURE,
    assignable: false,
  },
  {
    functionCode: 'customer.view_transactions',
    domain: 'CUSTOMER',
    name: 'View customer transaction history',
    description: 'View a customer transaction history.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.view_wallets',
    domain: 'CUSTOMER',
    name: 'View customer wallets',
    description: 'View a customer wallet balances.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.create_wallet',
    domain: 'CUSTOMER',
    name: 'Create customer wallet',
    description: 'Create an additional wallet for a customer.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.manage_support_case',
    domain: 'CUSTOMER',
    name: 'Manage customer support case',
    description: 'Create/update/close a customer support ticket.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01: closes the three catalogue gaps
  // V1-ADMIN-AUTHORIZATION-CUSTOMER-READ-01 deliberately left open (no existing function's
  // description covered this PII) — approved by
  // docs/V1/V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-DECISION-01.md. Each is its own distinct
  // function (never a repurposing of customer.view, whose documented scope is "profile and
  // KYC tier" only). customer.view_identity_documents is classified SENSITIVE (not READ) —
  // government document numbers are materially more sensitive than address/contact PII — and
  // is intentionally NOT assigned to FINANCE_AUDITOR (unlike customer.view_address/
  // .view_contact_methods, which are READ-sensitivity and FINANCE_AUDITOR-eligible), per the
  // approved decision's narrower SUPER_ADMIN/COMPLIANCE-only matrix for identity documents.
  {
    functionCode: 'customer.view_address',
    domain: 'CUSTOMER',
    name: 'View customer address',
    description: 'View a customer physical/mailing address.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.view_contact_methods',
    domain: 'CUSTOMER',
    name: 'View customer contact methods',
    description: 'View a customer phone/email contact methods.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'customer.view_identity_documents',
    domain: 'CUSTOMER',
    name: 'View customer identity documents',
    description: 'View a customer identity document records, including document numbers.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Decision V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-DECISION-01: SUPER_ADMIN/COMPLIANCE only — explicitly narrower than customer.view, including FINANCE_AUDITOR exclusion.',
  },
  // Secure PoA document functions are intentionally distinct from documentary approval and
  // physical verification. Clean malware scanning only enables controlled content access.
  {
    functionCode: 'customer.view_proof_of_address_metadata',
    domain: 'CUSTOMER',
    name: 'View Proof of Address metadata',
    description: 'View submitted Proof of Address metadata and revision history for a customer.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    auditorVisible: false,
    notes:
      'Metadata access never approves evidence, completes physical verification, changes Tier 3, or changes wallet status.',
  },
  {
    functionCode: 'customer.upload_proof_of_address',
    domain: 'CUSTOMER',
    name: 'Upload Proof of Address document',
    description:
      'Submit or replace a customer Proof of Address document for malware scanning and controlled review.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    auditorVisible: false,
    notes: 'Upload does not itself verify or approve the document.',
  },
  {
    functionCode: 'customer.download_proof_of_address',
    domain: 'CUSTOMER',
    name: 'Preview or download Proof of Address document',
    description: 'Access the content of a malware-clean Proof of Address document for a customer.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    auditorVisible: false,
    notes: 'Quarantined, withdrawn, superseded, and archived document content is not served.',
  },
  {
    functionCode: 'customer.withdraw_proof_of_address',
    domain: 'CUSTOMER',
    name: 'Withdraw Proof of Address document',
    description: 'Withdraw a submitted Proof of Address document with a recorded reason.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    auditorVisible: false,
    notes:
      'Withdrawal is a document-lifecycle action only; it does not change KYC, Tier 3, or wallet status.',
  },
  {
    functionCode: 'customer.archive_proof_of_address',
    domain: 'CUSTOMER',
    name: 'Archive Proof of Address document',
    description: 'Archive a previously withdrawn Proof of Address document with a recorded reason.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    auditorVisible: false,
    notes:
      'Archive is a retention/lifecycle action only; it does not delete customer or KYC records.',
  },

  // -------------------------------------------------------------------- AGENT
  {
    functionCode: 'agent.view',
    domain: 'AGENT',
    name: 'View agent profile',
    description: 'View an agent profile and status.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.review_application',
    domain: 'AGENT',
    name: 'Review agent application',
    description: 'Review/approve/reject an agent network application.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.manage_classes',
    domain: 'AGENT',
    name: 'Manage agent classes',
    description:
      'Create and update Agent class eligibility configuration. This is distinct from reviewing individual Agent applications.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Owner decision recorded in docs/V1/V1-PHASE1-AGENT-SECURITY-IMPLEMENTATION-01.md §"Applications and function permissions" and implemented by V1-SPRINT2-AUTHZ-01: seeded EXECUTE grants to AGENT_NETWORK_MANAGER and SUPER_ADMIN only. Not inherited from agent.review_application; Agent classes define service eligibility, not per-Agent authorization.',
  },
  {
    functionCode: 'agent.activate',
    domain: 'AGENT',
    name: 'Activate agent',
    description: 'Activate an agent.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.suspend',
    domain: 'AGENT',
    name: 'Suspend agent',
    description: 'Suspend an agent.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.terminate',
    domain: 'AGENT',
    name: 'Terminate agent',
    description: 'Terminate an agent.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.reactivate',
    domain: 'AGENT',
    name: 'Reactivate agent',
    description: 'Reactivate a previously suspended/terminated agent.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.manage_credentials',
    domain: 'AGENT',
    name: 'Manage agent credentials',
    description: 'Issue/rotate/revoke agent authentication credentials.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.manage_outlets_terminals',
    domain: 'AGENT',
    name: 'Manage agent outlets/terminals',
    description: 'Create/update agent outlets and terminals.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'agent.assign_limit',
    domain: 'AGENT',
    name: 'Assign agent limit profile',
    description: 'Assign an existing limit profile to an agent.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Decision 2: ordinary assignment of an existing profile — not maker/checker governed (only limit *catalogue definition* is).',
  },
  {
    functionCode: 'agent.fund',
    domain: 'AGENT',
    name: 'Fund agent float',
    description: 'Initiate a governed credit funding request for an agent float/wallet.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Decision 7: AGENT_NETWORK_MANAGER initiates; an independent FINANCE_CONTROLLER approves or rejects; maker and checker differ; SUPER_ADMIN cannot directly execute or approve. Runtime is implemented through the fingerprint-bound agent-funding request/approval workflow; ledger posting remains inside the SERIALIZABLE execution transaction.',
  },
  {
    functionCode: 'agent.defund',
    domain: 'AGENT',
    name: 'Defund agent float',
    description: 'Initiate a governed debit funding request from an agent float/wallet.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Decision 7: AGENT_NETWORK_MANAGER initiates; an independent FINANCE_CONTROLLER approves or rejects; maker and checker differ; SUPER_ADMIN cannot directly execute or approve. Runtime is implemented through the fingerprint-bound agent-funding request/approval workflow; ledger posting remains inside the SERIALIZABLE execution transaction.',
  },
  {
    functionCode: 'agent.manage_permissions',
    domain: 'AGENT',
    name: 'Manage agent permissions',
    description: 'Future fine-grained agent permission management.',
    sensitivity: SENSITIVE,
    v1Status: FUTURE,
    assignable: false,
  },

  // --------------------------------------------------------------- AGGREGATOR
  {
    functionCode: 'aggregator.view',
    domain: 'AGGREGATOR',
    name: 'View aggregator',
    description: 'View an aggregator profile and status.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'aggregator.manage',
    domain: 'AGGREGATOR',
    name: 'Manage aggregator',
    description: 'Create/update/suspend an aggregator record.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },

  // --------------------------------------------------------------- TRANSACTION
  {
    functionCode: 'transaction.view',
    domain: 'TRANSACTION',
    name: 'View transaction',
    description:
      'View transaction records and bounded institution-scoped Transaction History pages.',
    sensitivity: READ,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'Transaction History list and detail explicitly reuse this existing read capability; workforce session and historical institution scope remain mandatory. No role grants added.',
  },
  {
    functionCode: 'transaction.search',
    domain: 'TRANSACTION',
    name: 'Search transactions',
    description:
      'Reserved for future broader transaction discovery/export; not required by bounded institution-scoped Transaction History.',
    sensitivity: READ,
    v1Status: FUTURE,
    assignable: false,
  },
  {
    functionCode: 'transaction.reversal.request',
    domain: 'TRANSACTION',
    name: 'Request transaction reversal',
    description: 'Future transaction-level reversal initiation.',
    sensitivity: CRITICAL_FINANCIAL,
    v1Status: FUTURE,
    assignable: false,
    financeClassRestricted: true,
    superAdminExcluded: true,
  },
  {
    functionCode: 'transaction.reversal.approve',
    domain: 'TRANSACTION',
    name: 'Approve transaction reversal',
    description: 'Future transaction-level reversal approval.',
    sensitivity: CRITICAL_FINANCIAL,
    v1Status: FUTURE,
    assignable: false,
    financeClassRestricted: true,
    superAdminExcluded: true,
  },

  // -------------------------------------------------------------------- LEDGER
  {
    functionCode: 'ledger.view',
    domain: 'LEDGER',
    name: 'View ledger',
    description: 'View ledger journals/entries.',
    sensitivity: READ,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes: 'Blocked today by the internal:access reachability gap; not remediated in this task.',
  },
  {
    functionCode: 'ledger.post',
    domain: 'LEDGER',
    name: 'Post ledger journal',
    description: 'Initiate (maker) a manual ledger journal posting.',
    sensitivity: CRITICAL_FINANCIAL,
    v1Status: BACKEND_ONLY,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    superAdminExcluded: true,
    notes:
      'Generic POST /ledger/journals is unreachable (internal:access gap) and has no maker/checker gate or actor capture today. Not remediated in this task.',
  },
  {
    functionCode: 'ledger.reverse',
    domain: 'LEDGER',
    name: 'Reverse ledger journal',
    description: 'Initiate (maker) a manual ledger journal reversal.',
    sensitivity: CRITICAL_FINANCIAL,
    v1Status: BACKEND_ONLY,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    superAdminExcluded: true,
    notes: 'Not remediated in this task; see ledger.post notes.',
  },
  {
    functionCode: 'ledger.approve_adjustment',
    domain: 'LEDGER',
    name: 'Approve ledger adjustment',
    description: 'Checker approval of a manual ledger posting/reversal.',
    sensitivity: CRITICAL_FINANCIAL,
    v1Status: FUTURE,
    assignable: false,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    superAdminExcluded: true,
    notes:
      'No governed action exists for this at all today (distinct from ledger.post/reverse, which at least exist as unreachable backend code). Not assignable per explicit task instruction; intentionally not assigned to FINANCE_CONTROLLER yet.',
  },

  // ------------------------------------------------------------------- FINANCE
  {
    functionCode: 'finance.control_policy.activate',
    domain: 'FINANCE',
    name: 'Activate finance control policy',
    description: 'Maker/checker governed finance control policy activation (already live today).',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    superAdminExcluded: false,
  },
  {
    functionCode: 'fee_rule.create',
    domain: 'FINANCE',
    name: 'Create fee rule',
    description: 'Create a new fee rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes: 'Decision 2: now maker/checker governed under Finance roles.',
  },
  {
    functionCode: 'fee_rule.modify',
    domain: 'FINANCE',
    name: 'Modify fee rule',
    description: 'Modify an existing fee rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'fee_rule.view',
    domain: 'FINANCE',
    name: 'View fee rule',
    description: 'View fee rule configuration.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'commission_rule.create',
    domain: 'FINANCE',
    name: 'Create commission rule',
    description: 'Create a new commission rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'commission_rule.modify',
    domain: 'FINANCE',
    name: 'Modify commission rule',
    description: 'Modify an existing commission rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'commission_rule.view',
    domain: 'FINANCE',
    name: 'View commission rule',
    description: 'View commission rule configuration.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'reward_rule.create',
    domain: 'FINANCE',
    name: 'Create reward rule',
    description: 'Create a new reward rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'reward_rule.modify',
    domain: 'FINANCE',
    name: 'Modify reward rule',
    description: 'Modify an existing reward rule.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'reward_rule.view',
    domain: 'FINANCE',
    name: 'View reward rule',
    description: 'View reward rule configuration.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'product.modify',
    domain: 'FINANCE',
    name: 'Modify product',
    description: 'Modify a commercial product configuration.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'product.governance',
    domain: 'FINANCE',
    name: 'Govern product',
    description: 'Product governance actions (activate/deprecate).',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'product.view',
    domain: 'FINANCE',
    name: 'View product',
    description: 'View product configuration.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'limit.modify',
    domain: 'FINANCE',
    name: 'Modify limit catalogue',
    description: 'Create/modify a limit profile or rule definition in the catalogue.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Decision 2: catalogue/definition-level change — distinct from agent.assign_limit, which merely assigns an existing profile.',
  },
  {
    functionCode: 'limit.view',
    domain: 'FINANCE',
    name: 'View limit catalogue',
    description: 'View limit profile/rule catalogue.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },

  // ----------------------------------------------------------------- WORKFORCE
  {
    functionCode: 'workforce.role.view',
    domain: 'WORKFORCE',
    name: 'View workforce role assignments',
    description: 'View workforce role assignment records.',
    sensitivity: READ,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.role.assign',
    domain: 'WORKFORCE',
    name: 'Assign workforce role',
    description: 'Grant a role to a workforce principal (maker side).',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'workforce.role.revoke',
    domain: 'WORKFORCE',
    name: 'Revoke workforce role',
    description: 'Revoke a role from a workforce principal (maker side).',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'workforce.role.create',
    domain: 'WORKFORCE',
    name: 'Create workforce role',
    description: 'Create a new configurable role (dynamic role creation).',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Decision 10: dual-control governance. Implemented by V1-ADMIN-ROLE-DEFINITION-GOVERNANCE-IMPLEMENTATION-01 via RoleDefinitionGovernanceService: SUPER_ADMIN holds this as INITIATE, FINANCE_CONTROLLER holds it as APPROVE. Not assigned to ADMINISTRATOR or any other role.',
  },
  {
    functionCode: 'workforce.role.modify',
    domain: 'WORKFORCE',
    name: 'Modify workforce role',
    description:
      'Modify grants on a seeded role or a configurable role definition/bundle through independent maker/checker governance.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Decision 10: dual-control governance. SUPER_ADMIN initiates grant changes for seeded or configurable roles; FINANCE_CONTROLLER independently approves. Seeded role keys/identity and protected recovery, role-administration, approval, and restricted Finance grants remain guarded; MFA and owner-review controls apply.',
  },
  // V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01 (GOVERNANCE-DECISIONS-01 Decision 2):
  // deliberately DISTINCT function codes from workforce.role.assign/.revoke, not a reuse of them
  // with a different accessType — overloading one function code with two different authorization
  // meanings (SUPER_ADMIN/FINANCE-scope maker/checker vs. ADMINISTRATOR-scope direct EXECUTE)
  // would make the two code paths impossible to independently audit or independently revoke as
  // catalogue grants. No maker/checker metadata here: this is a direct-EXECUTE action gated by
  // the `initiated_scope` DB CHECK constraint (migration 1785753600085), not a human approver.
  {
    functionCode: 'workforce.role.assign_operational',
    domain: 'WORKFORCE',
    name: 'Assign operational workforce role',
    description:
      'Grant one of the six ADMINISTRATOR-delegable operational roles (OPERATIONS, AGENT_NETWORK_MANAGER, COMPLIANCE, RISK_FRAUD, CUSTOMER_SERVICE, TREASURY) to a workforce principal. Never SUPER_ADMIN or any FINANCE_* role — enforced by a database CHECK constraint, not merely by this grant.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.role.revoke_operational',
    domain: 'WORKFORCE',
    name: 'Revoke operational workforce role',
    description:
      'Revoke one of the six ADMINISTRATOR-delegable operational roles from a workforce principal. Never SUPER_ADMIN or any FINANCE_* role — enforced by a database CHECK constraint, not merely by this grant.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  // V1-SECURITY-SUPER-ADMIN-RECOVERY-01 (GOVERNANCE-DECISIONS-01 §3): consumption-only trigger
  // for the protected SUPER_ADMIN recovery/revocation ceremony. Granted to ADMINISTRATOR ONLY —
  // deliberately never to SUPER_ADMIN (the protected role must never be able to both be the
  // target and the trigger of its own recovery) and never to any other role. Holding this
  // function never grants authority to revoke SUPER_ADMIN by itself: `consumeRevocation()` still
  // requires a separately-produced, RS256-signed `A2RecoveryStatementV1` verified against
  // `A2_RECOVERY_JWKS_JSON` (a trusted-key set configured independently of any in-app
  // credential) before anything is mutated — this function code only ever gates WHO may ask the
  // service to attempt consuming an already-valid statement, never WHAT gets revoked.
  {
    functionCode: 'workforce.super_admin.recover',
    domain: 'WORKFORCE',
    name: 'Consume SUPER_ADMIN recovery statement',
    description:
      'Trigger consumption of an externally-signed SUPER_ADMIN recovery/revocation statement. Does not itself authorize revoking SUPER_ADMIN — the externally-signed statement is the sole source of that authority; this function only gates who may submit one for consumption.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.user.view',
    domain: 'WORKFORCE',
    name: 'View workforce user',
    description: 'View a workforce user/identity record.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.user.create',
    domain: 'WORKFORCE',
    name: 'Create workforce user',
    description: 'Provision a new workforce user identity.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.user.suspend',
    domain: 'WORKFORCE',
    name: 'Suspend workforce user',
    description: 'Suspend/disable a workforce user identity.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },

  // KYC provider routing: dedicated functions prevent assessment authority from implying configuration authority.
  {
    functionCode: 'kyc.provider.view',
    domain: 'COMPLIANCE',
    name: 'View KYC provider configuration',
    description: 'View non-secret KYC provider configuration and history.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'kyc.provider.propose',
    domain: 'COMPLIANCE',
    name: 'Propose KYC provider configuration',
    description:
      'Propose KYC provider routing and encrypted Prembly credential changes under independent approval.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'kyc.provider.approve',
    domain: 'COMPLIANCE',
    name: 'Approve KYC provider configuration',
    description:
      'Independently approve KYC provider routing and encrypted Prembly credential changes.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  // Banking provider routing lives in the dedicated BANKING block below, not here. It was briefly
  // defined in both places; the catalogue seeds by function_code, so a second definition was silently
  // absorbed and the table ended up with 3 fewer functions than the array declared - the count
  // assertion in the foundation suite is what caught it. One definition, one domain.

  // Dedicated governance permissions for KYC tier requirements.
  {
    functionCode: 'kyc.policy.view',
    domain: 'COMPLIANCE',
    name: 'View KYC tier policies',
    description: 'View KYC requirements policy and history.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'kyc.policy.propose',
    domain: 'COMPLIANCE',
    name: 'Propose KYC tier policies',
    description: 'Propose KYC requirements for independent approval.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  {
    functionCode: 'kyc.policy.approve',
    domain: 'COMPLIANCE',
    name: 'Approve KYC tier policies',
    description: 'Independently approve KYC requirements.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },
  // ----------------------------------------------------------------- COMPLIANCE
  {
    functionCode: 'kyc.view',
    domain: 'COMPLIANCE',
    name: 'View KYC assessment',
    description: 'View a customer KYC assessment.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'kyc.review',
    domain: 'COMPLIANCE',
    name: 'Review KYC assessment',
    description: 'Record a KYC review decision.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decision 5: distinct function from approve/reject; no second reviewer in V1.',
  },
  {
    functionCode: 'kyc.approve',
    domain: 'COMPLIANCE',
    name: 'Approve KYC assessment',
    description: 'Approve a customer KYC assessment.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decision 5.',
  },
  {
    functionCode: 'kyc.reject',
    domain: 'COMPLIANCE',
    name: 'Reject KYC assessment',
    description: 'Reject a customer KYC assessment.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decision 5.',
  },
  {
    functionCode: 'compliance.manage_case',
    domain: 'COMPLIANCE',
    name: 'Manage compliance case',
    description:
      'Create/update/comment/close a non-FRAUD compliance case (AML/KYC/SANCTIONS categories).',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'compliance.manage_risk_profile',
    domain: 'COMPLIANCE',
    name: 'Manage customer risk profile',
    description: 'Administer a customer risk profile/score.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'compliance.restrict_account',
    domain: 'COMPLIANCE',
    name: 'Restrict account',
    description: 'Future dedicated account restriction action.',
    sensitivity: SENSITIVE,
    v1Status: FUTURE,
    assignable: false,
  },
  {
    functionCode: 'compliance.release_restriction',
    domain: 'COMPLIANCE',
    name: 'Release account restriction',
    description: 'Future dedicated account restriction release action.',
    sensitivity: SENSITIVE,
    v1Status: FUTURE,
    assignable: false,
  },

  // ----------------------------------------------------------------- RISK/FRAUD
  {
    functionCode: 'risk_fraud.manage_fraud_case',
    domain: 'RISK_FRAUD',
    name: 'Manage fraud case',
    description: 'Create/update/comment/close a FRAUD-category compliance case only.',
    sensitivity: OPERATIONAL,
    v1Status: PARTIALLY_IMPLEMENTED,
    assignable: true,
    notes: 'Decisions 8/9: FRAUD-category case authority only; no AML/SANCTIONS authority.',
  },

  // ---------------------------------------------------------------------- AUDIT
  {
    functionCode: 'audit.view',
    domain: 'AUDIT',
    name: 'View audit record',
    description: 'View an individual audit/security-event record.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'audit.search',
    domain: 'AUDIT',
    name: 'Search audit records',
    description: 'Search/filter audit and security-event records.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'audit.export',
    domain: 'AUDIT',
    name: 'Export audit records',
    description: 'Bulk-export audit/security-event records.',
    sensitivity: READ,
    v1Status: FUTURE,
    assignable: false,
  },

  // ---------------------------------------------------------------- BANKING (ARENA 3D)
  // Payment-provider operations. None of these can move money: proposing and approving change provider
  // *configuration* (which provider, which credentials fingerprint, which contract), and running
  // reconciliation only *observes*. A provider change takes effect for a NEW operation only; the
  // services refuse to re-price or re-route an already-authorized commitment. That separation is why
  // these are not `ledger.*` or `finance.*` functions: holding one of these must not imply any
  // authority over a customer's balance.
  {
    functionCode: 'banking.provider.view',
    domain: 'BANKING',
    name: 'View banking provider readiness',
    description:
      'Read provider registration, readiness state and governance history. Never returns credentials.',
    sensitivity: READ,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'ARENA 3D. Read-only. Readiness distinguishes implemented / approved / credentialed / operational / disabled / unsupported; it does not assert an entitlement.',
  },
  {
    functionCode: 'banking.provider.propose',
    domain: 'BANKING',
    name: 'Propose banking provider configuration',
    description: 'Create a provider configuration proposal for independent approval.',
    sensitivity: SENSITIVE,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes: 'ARENA 3D. Initiator side of the two-person control; cannot approve its own proposal.',
  },
  {
    functionCode: 'banking.provider.approve',
    domain: 'BANKING',
    name: 'Approve banking provider configuration',
    description: 'Independently approve or reject a provider configuration proposal.',
    sensitivity: PRIVILEGED,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'ARENA 3D. Approver side. Deliberately separate from banking.provider.propose so one principal cannot complete the pair.',
  },
  {
    functionCode: 'banking.reconciliation.run',
    domain: 'BANKING',
    name: 'Run banking reconciliation',
    description: 'Start a scoped reconciliation run against a registered banking provider.',
    sensitivity: OPERATIONAL,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'ARENA 3D. Produces observations and exceptions only. Reconciliation has no capability to move, correct or settle money.',
  },
  {
    functionCode: 'banking.reconciliation.resolve',
    domain: 'BANKING',
    name: 'Resolve banking reconciliation exception',
    description:
      'Record a resolution decision and supporting note against a reconciliation exception.',
    sensitivity: SENSITIVE,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'ARENA 3D. Records evidence and a decision. Any actual financial correction must use the separate authorized financial lifecycle, never this function.',
  },

  // ----------------------------------------------------------- RECONCILIATION
  {
    functionCode: 'reconciliation.view',
    domain: 'RECONCILIATION',
    name: 'View reconciliation status',
    description: 'View reconciliation run status/exceptions.',
    sensitivity: READ,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes: 'Decision 6: TREASURY role holds exactly this one function and nothing else.',
  },
  {
    functionCode: 'reconciliation.settlement_report.review',
    domain: 'RECONCILIATION',
    name: 'Review settlement report reconciliation',
    description:
      'Independently approve or reject non-posting settlement-report reconciliation proposals.',
    sensitivity: SENSITIVE,
    v1Status: BACKEND_ONLY,
    assignable: true,
    notes:
      'Evidence-only checker authority; requires ledger.view, MFA, institution scope and independence from the proposal maker and uploader.',
  },
  {
    functionCode: 'reconciliation.investigate',
    domain: 'RECONCILIATION',
    name: 'Investigate reconciliation exception',
    description: 'Future reconciliation-exception investigation workflow.',
    sensitivity: OPERATIONAL,
    v1Status: FUTURE,
    assignable: false,
  },
  {
    functionCode: 'reconciliation.resolve',
    domain: 'RECONCILIATION',
    name: 'Resolve reconciliation exception',
    description: 'Future reconciliation-exception resolution workflow.',
    sensitivity: SENSITIVE,
    v1Status: FUTURE,
    assignable: false,
  },

  // ----------------------------------------------------------------- TREASURY
  {
    functionCode: 'treasury.manage_settlement',
    domain: 'TREASURY',
    name: 'Manage settlement',
    description: 'External bank/NIBSS settlement functionality (not built).',
    sensitivity: SENSITIVE,
    v1Status: OUT_OF_V1_SCOPE,
    assignable: false,
  },
  {
    functionCode: 'treasury.resolve_suspense',
    domain: 'TREASURY',
    name: 'Resolve suspense',
    description: 'External suspense-account resolution functionality (not built).',
    sensitivity: SENSITIVE,
    v1Status: OUT_OF_V1_SCOPE,
    assignable: false,
  },

  // --------------------------------------------------------------- OPERATIONS
  {
    functionCode: 'outbox.view',
    domain: 'OPERATIONS',
    name: 'View outbox',
    description: 'View the transactional outbox/event delivery queue.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'metrics.view',
    domain: 'OPERATIONS',
    name: 'View metrics',
    description: 'View operational metrics.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'diagnostics.view',
    domain: 'OPERATIONS',
    name: 'View diagnostics',
    description: 'View operational diagnostics endpoints.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'notification.view_deliveries',
    domain: 'OPERATIONS',
    name: 'View notification deliveries',
    description: 'View notification delivery records.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'notification.customer_send',
    domain: 'OPERATIONS',
    name: 'Send one-to-one customer notification',
    description:
      'Preview and send one SMS to one in-scope customer from Customer 360. Does not grant agent/staff messaging, group sends, bulk sends, or scheduled/recurring sends.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Arena 21 owner decision: grant only to SUPER_ADMIN and OPERATIONS for the first slice. The server also enforces per-customer institution scope, SMS consent, verified destination, and provider readiness.',
  },
  {
    functionCode: 'notification.message_customers',
    domain: 'OPERATIONS',
    name: 'Write messages to customers',
    description:
      'Write a message shown on the app Notifications page to one customer, a group or everyone, save wordings, and ask for new wording of the automatic money messages. A group or everyone needs a second person.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'notification.approve_messages',
    domain: 'OPERATIONS',
    name: 'Approve messages to customers',
    description: 'Approve, refuse or stop a message to customers written by someone else.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  // ARENA3-NOTIFICATION-EMAIL: controlled notification connectivity test (SMS/EMAIL).
  // Fixed safe content, rate limited (5/hour/principal), audited with masked destination.
  {
    functionCode: 'notification.test_send',
    domain: 'OPERATIONS',
    name: 'Send notification test',
    description:
      'Send a controlled, non-financial notification connectivity test (SMS/EMAIL) to an operator-provided destination. Rate limited and audited.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  // Governed SMS (Robase) & Email (Brevo) provider runtime configuration.
  // Non-secret view is READ-sensitivity; proposing/approving/activating provider changes and
  // credential rotations is PRIVILEGED with mandatory maker-checker + step-up MFA.
  {
    functionCode: 'notification.provider.view',
    domain: 'OPERATIONS',
    name: 'View notification provider configuration',
    description:
      'View non-secret SMS and Email provider configuration, masked credential fingerprints, readiness gates, and governed proposals.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'notification.provider.configure',
    domain: 'OPERATIONS',
    name: 'Configure notification providers',
    description:
      'Propose, independently approve, and activate SMS and Email provider settings, credential rotations, and enablement under maker-checker and MFA.',
    sensitivity: PRIVILEGED,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    approvalRequired: true,
  },

  // --------------------------------------------------------------- REPORTING
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01: a deliberately narrow, new aggregate-only
  // reporting function, distinct from `transaction.view` (single-record view) and
  // `transaction.search` (FUTURE/non-assignable free-form cross-record search). This grants
  // access to non-PII, non-filterable, fixed-size platform-wide transaction totals/breakdowns
  // and a short recent-activity feed (identifiers/type/amount/status/timestamp only, no customer
  // PII) for dashboard reporting purposes only. Does not reopen or widen the `transaction.search`
  // decision in any way.
  {
    functionCode: 'reporting.transaction_summary.view',
    domain: 'REPORTING',
    name: 'View transaction summary report',
    description:
      'View aggregate, non-PII transaction totals/breakdowns and a short recent-activity feed for dashboard reporting.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01: new, narrowly-scoped aggregate reporting function. Deliberately distinct from transaction.view/transaction.search.',
  },

  // --------------------------------------------------------------- DASHBOARD
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01: governs the configurable-dashboard
  // template/assignment layer only (Layer B/C in the task's architecture). Holding these
  // functions never grants or changes any other function/role/permission — it only controls
  // who may view or change which dashboard TEMPLATE a role is configured to display.
  {
    functionCode: 'workforce.dashboard.view',
    domain: 'DASHBOARD',
    name: 'View dashboard configuration',
    description: 'View the list of dashboard templates and role-to-template assignments.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
  },
  {
    functionCode: 'workforce.dashboard.assign',
    domain: 'DASHBOARD',
    name: 'Assign dashboard template',
    description:
      'Assign or change which dashboard template a role displays. Never changes any permission/function grant.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Single-actor governance (no maker/checker) — see V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01 report §5 for the documented reasoning: this action is structurally incapable of altering permissions, so dual control was judged unnecessary; fully audited via AuditService.',
  },

  // ------------------------------------------------------------- INSTITUTION
  // ARENA 4 — institutional foundation (Phase 1). These are the first catalogue functions for
  // financial-institution identity and agent affiliation. `institution.attribution.view` is the
  // ONLY marker of explicitly authorized platform-level staff: holding it permits reading any
  // institution's record and the cross-institution attribution-gap report. Every other holder of
  // `institution.view` still needs an ACTIVE `workforce_institution_assignments` row resolved at
  // request time, so no existing operator silently gains access to every institution.
  {
    functionCode: 'institution.view',
    domain: 'INSTITUTION',
    name: 'View financial institutions',
    description: 'View financial institutions within the workforce principal’s institution scope.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Scoped at request time by workforce_institution_assignments; holding this function alone does not grant cross-institution access.',
  },
  {
    functionCode: 'institution.manage',
    domain: 'INSTITUTION',
    name: 'Register and configure financial institutions',
    description:
      'Register a financial institution, record regulatory evidence and manage aggregator relationships. Never confers operational authority.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Administrative only: registration and regulatory evidence never authorize financial services. Operational approval is a separate governed action.',
  },
  {
    functionCode: 'institution.lifecycle.prepare',
    domain: 'INSTITUTION',
    name: 'Prepare institution lifecycle change',
    description:
      'Initiate a governed operational approval, suspension or closure of a financial institution.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    notes: 'Maker side of FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE.',
  },
  {
    functionCode: 'institution.lifecycle.approve',
    domain: 'INSTITUTION',
    name: 'Approve institution lifecycle change',
    description:
      'Independently approve the operational approval, suspension or closure of a financial institution.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes: 'Checker side of FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE; self-approval prohibited.',
  },
  {
    functionCode: 'institution.affiliation.prepare',
    domain: 'INSTITUTION',
    name: 'Prepare agent institution affiliation change',
    description:
      'Initiate a governed assign, transfer, suspend, reactivate or terminate of an agent’s institution affiliation.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    notes: 'Maker side of INSTITUTION_AGENT_AFFILIATION_CHANGE.',
  },
  {
    functionCode: 'institution.affiliation.approve',
    domain: 'INSTITUTION',
    name: 'Approve agent institution affiliation change',
    description:
      'Independently approve an agent institution affiliation change, consuming the approval atomically with execution.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes: 'Checker side of INSTITUTION_AGENT_AFFILIATION_CHANGE; self-approval prohibited.',
  },
  {
    functionCode: 'institution.attribution.view',
    domain: 'INSTITUTION',
    name: 'View cross-institution attribution',
    description:
      'Read any institution and the platform-wide read-only attribution-gap report. Explicit platform-level staff marker.',
    sensitivity: READ,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'The only explicit platform-authority marker in this domain. Never inferred from a role name or token claim.',
  },
  {
    functionCode: 'institution.workforce.assign',
    domain: 'INSTITUTION',
    name: 'Assign workforce institution scope',
    description: 'Grant or revoke a workforce principal’s institution-scoped authority.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    notes:
      'Platform-level administration. The resulting assignment is re-read on every request, so revocation applies to live sessions immediately.',
  },
  // ARENA 4 Phase 2 — institutional financial ownership. `institution.attribution.view` (above)
  // remains the ONLY platform-level read marker; these four are the maker/checker write functions
  // for governed wallet attribution and customer institution enrolment.
  {
    functionCode: 'institution.attribution.prepare',
    domain: 'INSTITUTION',
    name: 'Prepare wallet institution attribution',
    description:
      'Initiate a governed WALLET_INSTITUTION_ATTRIBUTION request binding a wallet and its ledger account to one institution with evidence.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    notes: 'Maker side of WALLET_INSTITUTION_ATTRIBUTION; FINANCE_PREPARER.',
  },
  {
    functionCode: 'institution.attribution.approve',
    domain: 'INSTITUTION',
    name: 'Approve wallet institution attribution',
    description:
      'Independently approve a wallet institution attribution; consumption and attribution are atomic.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes:
      'Checker side of WALLET_INSTITUTION_ATTRIBUTION; FINANCE_CONTROLLER, self-approval prohibited.',
  },
  {
    functionCode: 'institution.enrolment.prepare',
    domain: 'INSTITUTION',
    name: 'Prepare customer institution enrolment',
    description:
      'Initiate a governed customer institution enrolment creation or transition, including any authorized KYC reuse.',
    sensitivity: OPERATIONAL,
    v1Status: IMPLEMENTED,
    assignable: true,
    makerCheckerRequired: true,
    notes: 'Maker side of CUSTOMER_INSTITUTION_ENROLMENT_CHANGE; AGENT_NETWORK_MANAGER.',
  },
  {
    functionCode: 'institution.enrolment.approve',
    domain: 'INSTITUTION',
    name: 'Approve customer institution enrolment',
    description:
      'Independently approve a customer institution enrolment change and its institutional financial eligibility.',
    sensitivity: SENSITIVE,
    v1Status: IMPLEMENTED,
    assignable: true,
    financeClassRestricted: true,
    makerCheckerRequired: true,
    approvalRequired: true,
    notes: 'Checker side of CUSTOMER_INSTITUTION_ENROLMENT_CHANGE; FINANCE_CONTROLLER.',
  },
];

export const AUTHORIZATION_ROLE_SEED: AuthorizationRoleSeed[] = [
  {
    roleKey: 'SUPER_ADMIN',
    displayName: 'Super Admin',
    description:
      'Broad administrative, governance and visibility authority. Replaces FINANCE_ADMIN as the single reserved administrative role. Does not directly execute or approve CRITICAL_FINANCIAL functions, does not hold Finance maker/checker approval authority, and cannot self-escalate.',
    administrativeCapability: true,
  },
  {
    roleKey: 'FINANCE_PREPARER',
    displayName: 'Finance Preparer',
    description:
      'Maker role for Finance-governed functions (ledger postings, commercial-rule changes). Never holds checker/approval authority for the same governed action.',
    financeRoleClass: true,
    makerEligible: true,
  },
  {
    roleKey: 'FINANCE_CONTROLLER',
    displayName: 'Finance Controller',
    description:
      'Checker role for Finance-governed functions. Never holds maker/initiation authority for the same governed action.',
    financeRoleClass: true,
    checkerEligible: true,
  },
  {
    roleKey: 'FINANCE_AUDITOR',
    displayName: 'Finance Auditor',
    description:
      'Read/audit-only Finance role. Holds zero mutation functions by design, enforced generically by the read_only flag.',
    financeRoleClass: true,
    readOnly: true,
  },
  {
    roleKey: 'OPERATIONS',
    displayName: 'Operations',
    description:
      'Operational administration (customer/aggregator/support-workforce administration, observability). No financial mutation authority, no agent-network lifecycle ownership.',
  },
  {
    roleKey: 'AGENT_NETWORK_MANAGER',
    displayName: 'Agent Network Manager',
    description:
      'Owns agent network lifecycle and agent fund/defund initiation (maker side only; FINANCE_CONTROLLER approves per Decision 7).',
    makerEligible: true,
  },
  {
    roleKey: 'COMPLIANCE',
    displayName: 'Compliance',
    description: 'KYC and non-FRAUD compliance case/risk-profile administration.',
  },
  {
    roleKey: 'RISK_FRAUD',
    displayName: 'Risk & Fraud',
    description: 'FRAUD-category compliance case authority only. No AML/SANCTIONS case authority.',
  },
  {
    roleKey: 'CUSTOMER_SERVICE',
    displayName: 'Customer Service',
    description:
      'Customer viewing/history/support-case authority. No customer lifecycle mutation, no financial mutation.',
  },
  {
    roleKey: 'TREASURY',
    displayName: 'Treasury',
    description:
      'Decision 6: holds exactly reconciliation.view and nothing else in V1. No external settlement/suspense functionality exists yet.',
  },
  {
    roleKey: 'ADMINISTRATOR',
    displayName: 'Administrator',
    description:
      'Delegated day-to-day workforce administration, not a second SUPER_ADMIN. May assign/revoke exactly the six operational roles (OPERATIONS, AGENT_NETWORK_MANAGER, COMPLIANCE, RISK_FRAUD, CUSTOMER_SERVICE, TREASURY); never SUPER_ADMIN or any FINANCE_* role, DB-enforced. No workforce.role.create/modify, no ledger/finance/KYC/compliance decision authority.',
  },
];

const nowAssign = (
  roleKey: string,
  functionCode: string,
  accessType: RoleFunctionAccessType,
): AuthorizationRoleFunctionSeed => ({
  roleKey,
  functionCode,
  accessType,
});

const { VIEW, EXECUTE, INITIATE, APPROVE } = RoleFunctionAccessType;

export const AUTHORIZATION_ROLE_FUNCTION_SEED: AuthorizationRoleFunctionSeed[] = [
  // ------------------------------------------------------------- SUPER_ADMIN
  nowAssign('SUPER_ADMIN', 'workforce.role.assign', INITIATE),
  // ARENA 3D provider governance. SUPER_ADMIN holds both sides of the pair, as it does for
  // workforce.role.create/.modify above; the two-person control is enforced by the governance service
  // (a proposal's approver must not be its proposer) rather than by withholding the capability.
  nowAssign('SUPER_ADMIN', 'banking.provider.view', VIEW),
  nowAssign('SUPER_ADMIN', 'banking.provider.propose', INITIATE),
  nowAssign('SUPER_ADMIN', 'banking.provider.approve', APPROVE),
  nowAssign('SUPER_ADMIN', 'banking.reconciliation.run', EXECUTE),
  nowAssign('SUPER_ADMIN', 'banking.reconciliation.resolve', EXECUTE),
  nowAssign('SUPER_ADMIN', 'workforce.role.revoke', INITIATE),
  nowAssign('SUPER_ADMIN', 'workforce.role.view', VIEW),
  // V1-ADMIN-ROLE-DEFINITION-GOVERNANCE-IMPLEMENTATION-01: SUPER_ADMIN may INITIATE a role
  // definition proposal (create a new role, or modify a role previously created through this
  // same workflow) but never approve its own proposal — FINANCE_CONTROLLER is the sole
  // independent approver, mirroring workforce.role.assign/.revoke immediately above.
  nowAssign('SUPER_ADMIN', 'workforce.role.create', INITIATE),
  nowAssign('SUPER_ADMIN', 'workforce.role.modify', INITIATE),
  // Decision 2: SUPER_ADMIN "retains unrestricted use of all role-assignment actions, including
  // this new one" — it is a strict superset of ADMINISTRATOR's capability, not a narrower path.
  nowAssign('SUPER_ADMIN', 'workforce.role.assign_operational', EXECUTE),
  nowAssign('SUPER_ADMIN', 'workforce.role.revoke_operational', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.view', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.create', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.suspend', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.activate', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.close', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.manage_classes', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.view_transactions', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.view_wallets', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.create_wallet', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.manage_support_case', EXECUTE),
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01
  nowAssign('SUPER_ADMIN', 'customer.view_address', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.view_contact_methods', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.view_identity_documents', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.view_proof_of_address_metadata', VIEW),
  nowAssign('SUPER_ADMIN', 'customer.upload_proof_of_address', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.download_proof_of_address', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.withdraw_proof_of_address', EXECUTE),
  nowAssign('SUPER_ADMIN', 'customer.archive_proof_of_address', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.view', VIEW),
  nowAssign('SUPER_ADMIN', 'agent.review_application', EXECUTE),
  // V1-SPRINT2-AUTHZ-01: implements the documented owner decision — see
  // docs/V1/V1-PHASE1-AGENT-SECURITY-IMPLEMENTATION-01.md §"Applications and function
  // permissions": "Class mutations require the new agent.manage_classes function, granted
  // to the existing Agent Network Manager and Super Admin owners by the bootstrap
  // catalogue seeder." Without this grant the class-mutation surface fails closed for
  // every seeded role (no one could administer Agent class eligibility).
  nowAssign('SUPER_ADMIN', 'agent.manage_classes', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.activate', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.suspend', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.terminate', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.reactivate', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.manage_credentials', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.manage_outlets_terminals', EXECUTE),
  nowAssign('SUPER_ADMIN', 'agent.assign_limit', EXECUTE),
  nowAssign('SUPER_ADMIN', 'aggregator.view', VIEW),
  nowAssign('SUPER_ADMIN', 'aggregator.manage', EXECUTE),
  nowAssign('SUPER_ADMIN', 'workforce.user.view', VIEW),
  nowAssign('SUPER_ADMIN', 'workforce.user.create', EXECUTE),
  nowAssign('SUPER_ADMIN', 'workforce.user.suspend', EXECUTE),
  nowAssign('SUPER_ADMIN', 'kyc.policy.view', VIEW),
  nowAssign('SUPER_ADMIN', 'kyc.policy.propose', INITIATE),
  nowAssign('SUPER_ADMIN', 'kyc.provider.view', VIEW),
  nowAssign('SUPER_ADMIN', 'kyc.provider.propose', INITIATE),
  // Banking provider grants are declared once, in the ARENA 3D block above. A second copy here was a
  // genuine contradiction, not just a duplicate: this one said SUPER_ADMIN "deliberately does not
  // approve" while the block above assigns banking.provider.approve. The governance service enforces
  // proposer != approver per proposal, so holding both capabilities is intentional and the block above
  // is the accurate description.
  nowAssign('SUPER_ADMIN', 'kyc.view', VIEW),
  nowAssign('SUPER_ADMIN', 'kyc.review', EXECUTE),
  nowAssign('SUPER_ADMIN', 'kyc.approve', EXECUTE),
  nowAssign('SUPER_ADMIN', 'kyc.reject', EXECUTE),
  nowAssign('SUPER_ADMIN', 'compliance.manage_case', EXECUTE),
  nowAssign('SUPER_ADMIN', 'compliance.manage_risk_profile', EXECUTE),
  nowAssign('SUPER_ADMIN', 'audit.view', VIEW),
  nowAssign('SUPER_ADMIN', 'audit.search', VIEW),
  nowAssign('SUPER_ADMIN', 'outbox.view', VIEW),
  nowAssign('SUPER_ADMIN', 'metrics.view', VIEW),
  nowAssign('SUPER_ADMIN', 'diagnostics.view', VIEW),
  nowAssign('SUPER_ADMIN', 'notification.view_deliveries', VIEW),
  nowAssign('SUPER_ADMIN', 'notification.customer_send', EXECUTE),
  nowAssign('SUPER_ADMIN', 'notification.message_customers', INITIATE),
  nowAssign('SUPER_ADMIN', 'notification.approve_messages', APPROVE),
  nowAssign('SUPER_ADMIN', 'notification.test_send', EXECUTE),
  nowAssign('SUPER_ADMIN', 'notification.provider.view', VIEW),
  nowAssign('SUPER_ADMIN', 'notification.provider.configure', INITIATE),
  nowAssign('SUPER_ADMIN', 'ledger.view', VIEW),
  nowAssign('SUPER_ADMIN', 'reconciliation.view', VIEW),
  nowAssign('SUPER_ADMIN', 'transaction.view', VIEW),
  nowAssign('SUPER_ADMIN', 'fee_rule.view', VIEW),
  nowAssign('SUPER_ADMIN', 'commission_rule.view', VIEW),
  nowAssign('SUPER_ADMIN', 'reward_rule.view', VIEW),
  nowAssign('SUPER_ADMIN', 'product.view', VIEW),
  nowAssign('SUPER_ADMIN', 'limit.view', VIEW),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01
  nowAssign('SUPER_ADMIN', 'reporting.transaction_summary.view', VIEW),
  nowAssign('SUPER_ADMIN', 'workforce.dashboard.view', VIEW),
  nowAssign('SUPER_ADMIN', 'workforce.dashboard.assign', EXECUTE),
  // NOTE: SUPER_ADMIN deliberately does NOT hold ledger.post/reverse/approve_adjustment,
  // fee_rule/commission_rule/reward_rule/product/limit create-or-modify, finance.control_policy.activate,
  // agent.fund/defund, or risk_fraud.manage_fraud_case. This is intentional, per the approved
  // boundary ("no direct critical financial execution, no maker/checker approval, no self-escalation").

  // ----------------------------------------------------------- FINANCE_PREPARER
  nowAssign('FINANCE_PREPARER', 'ledger.post', INITIATE),
  nowAssign('FINANCE_PREPARER', 'ledger.reverse', INITIATE),
  nowAssign('FINANCE_PREPARER', 'ledger.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'fee_rule.create', INITIATE),
  nowAssign('FINANCE_PREPARER', 'fee_rule.modify', INITIATE),
  nowAssign('FINANCE_PREPARER', 'fee_rule.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'commission_rule.create', INITIATE),
  nowAssign('FINANCE_PREPARER', 'commission_rule.modify', INITIATE),
  nowAssign('FINANCE_PREPARER', 'commission_rule.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'reward_rule.create', INITIATE),
  nowAssign('FINANCE_PREPARER', 'reward_rule.modify', INITIATE),
  nowAssign('FINANCE_PREPARER', 'reward_rule.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'product.modify', INITIATE),
  nowAssign('FINANCE_PREPARER', 'product.governance', INITIATE),
  nowAssign('FINANCE_PREPARER', 'product.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'limit.modify', INITIATE),
  nowAssign('FINANCE_PREPARER', 'limit.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'finance.control_policy.activate', INITIATE),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01: needed to see recognized fee/commission figures
  // relevant to the commercial configuration this role prepares.
  nowAssign('FINANCE_PREPARER', 'reporting.transaction_summary.view', VIEW),

  // ---------------------------------------------------------- FINANCE_CONTROLLER
  nowAssign('FINANCE_CONTROLLER', 'ledger.view', VIEW),
  // Default checker retains access through the existing assignable evidence-only function.
  nowAssign('FINANCE_CONTROLLER', 'reconciliation.settlement_report.review', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'fee_rule.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'commission_rule.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'reward_rule.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'product.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'limit.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'fee_rule.create', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'fee_rule.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'commission_rule.create', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'commission_rule.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'reward_rule.create', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'reward_rule.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'product.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'product.governance', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'limit.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'finance.control_policy.activate', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'workforce.role.assign', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'workforce.role.revoke', APPROVE),
  // V1-ADMIN-ROLE-DEFINITION-GOVERNANCE-IMPLEMENTATION-01: sole independent approver of a
  // SUPER_ADMIN-initiated role definition proposal; also needs VIEW to review proposal content
  // before deciding, mirroring the view+approve pairing used throughout this role's other grants.
  nowAssign('FINANCE_CONTROLLER', 'workforce.role.create', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'workforce.role.modify', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'workforce.role.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'agent.fund', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'agent.defund', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'notification.provider.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'notification.provider.configure', APPROVE),
  // FINANCE_CONTROLLER is the sole independent approver of banking provider configuration. It holds
  // view (to review a proposal's content before deciding) and approve, but NOT propose: a controller
  // that could both propose and approve would make the maker/checker boundary decorative.
  nowAssign('FINANCE_CONTROLLER', 'banking.provider.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'banking.provider.approve', APPROVE),
  // FINANCE_PREPARER proposes provider configuration but cannot approve its own proposal.
  nowAssign('FINANCE_PREPARER', 'banking.provider.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'banking.provider.propose', INITIATE),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01
  nowAssign('FINANCE_CONTROLLER', 'reporting.transaction_summary.view', VIEW),
  // NOTE: FINANCE_CONTROLLER deliberately does NOT hold ledger.post/reverse (maker-only
  // functions) nor ledger.approve_adjustment (not assignable yet — see module header notes).

  // ------------------------------------------------------------- FINANCE_AUDITOR
  // All rows below are VIEW access to READ-sensitivity functions only — this role
  // is flagged read_only = true, and a DB trigger rejects any non-READ assignment.
  nowAssign('FINANCE_AUDITOR', 'customer.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'customer.view_transactions', VIEW),
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01: FINANCE_AUDITOR holds
  // customer.view_address/.view_contact_methods (both READ-sensitivity, consistent with this
  // read_only role) but deliberately does NOT hold customer.view_identity_documents — the
  // approved decision narrows identity-document access to SUPER_ADMIN/COMPLIANCE only.
  nowAssign('FINANCE_AUDITOR', 'customer.view_address', VIEW),
  nowAssign('FINANCE_AUDITOR', 'customer.view_contact_methods', VIEW),
  nowAssign('FINANCE_AUDITOR', 'agent.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'aggregator.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'transaction.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'ledger.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'fee_rule.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'commission_rule.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'reward_rule.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'product.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'limit.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'workforce.role.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'kyc.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'audit.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'audit.search', VIEW),
  nowAssign('FINANCE_AUDITOR', 'outbox.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'metrics.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'diagnostics.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'notification.view_deliveries', VIEW),
  nowAssign('FINANCE_AUDITOR', 'notification.provider.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'reconciliation.view', VIEW),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01
  nowAssign('FINANCE_AUDITOR', 'reporting.transaction_summary.view', VIEW),

  // ------------------------------------------------------------------ OPERATIONS
  nowAssign('OPERATIONS', 'customer.view', VIEW),
  nowAssign('OPERATIONS', 'customer.create', EXECUTE),
  nowAssign('OPERATIONS', 'customer.suspend', EXECUTE),
  nowAssign('OPERATIONS', 'customer.activate', EXECUTE),
  nowAssign('OPERATIONS', 'customer.close', EXECUTE),
  nowAssign('OPERATIONS', 'customer.view_transactions', VIEW),
  nowAssign('OPERATIONS', 'customer.view_wallets', VIEW),
  nowAssign('OPERATIONS', 'customer.create_wallet', EXECUTE),
  nowAssign('OPERATIONS', 'customer.manage_support_case', EXECUTE),
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01
  nowAssign('OPERATIONS', 'customer.view_address', VIEW),
  nowAssign('OPERATIONS', 'customer.view_contact_methods', VIEW),
  nowAssign('OPERATIONS', 'customer.view_proof_of_address_metadata', VIEW),
  nowAssign('OPERATIONS', 'customer.upload_proof_of_address', EXECUTE),
  nowAssign('OPERATIONS', 'customer.withdraw_proof_of_address', EXECUTE),
  nowAssign('OPERATIONS', 'aggregator.view', VIEW),
  nowAssign('OPERATIONS', 'aggregator.manage', EXECUTE),
  nowAssign('OPERATIONS', 'workforce.user.view', VIEW),
  nowAssign('OPERATIONS', 'workforce.user.create', EXECUTE),
  nowAssign('OPERATIONS', 'workforce.user.suspend', EXECUTE),
  nowAssign('OPERATIONS', 'outbox.view', VIEW),
  nowAssign('OPERATIONS', 'metrics.view', VIEW),
  nowAssign('OPERATIONS', 'diagnostics.view', VIEW),
  nowAssign('OPERATIONS', 'notification.view_deliveries', VIEW),
  nowAssign('OPERATIONS', 'notification.customer_send', EXECUTE),
  nowAssign('OPERATIONS', 'notification.message_customers', INITIATE),
  nowAssign('OPERATIONS', 'notification.test_send', EXECUTE),
  nowAssign('OPERATIONS', 'notification.provider.view', VIEW),
  nowAssign('OPERATIONS', 'transaction.view', VIEW),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01
  nowAssign('OPERATIONS', 'reporting.transaction_summary.view', VIEW),

  // ------------------------------------------------------- AGENT_NETWORK_MANAGER
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.view', VIEW),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.review_application', EXECUTE),
  // V1-SPRINT2-AUTHZ-01: documented owner decision (see SUPER_ADMIN block above and
  // docs/V1/V1-PHASE1-AGENT-SECURITY-IMPLEMENTATION-01.md). Granted explicitly — NOT
  // inherited from agent.review_application; roles holding only review_application
  // (none other today) remain denied class mutations.
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.manage_classes', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.activate', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.suspend', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.terminate', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.reactivate', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.manage_credentials', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.manage_outlets_terminals', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.assign_limit', EXECUTE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.fund', INITIATE),
  nowAssign('AGENT_NETWORK_MANAGER', 'agent.defund', INITIATE),
  nowAssign('AGENT_NETWORK_MANAGER', 'limit.view', VIEW),

  // ------------------------------------------------------------------- COMPLIANCE
  nowAssign('COMPLIANCE', 'kyc.policy.view', VIEW),
  nowAssign('COMPLIANCE', 'kyc.policy.approve', APPROVE),
  nowAssign('COMPLIANCE', 'kyc.provider.view', VIEW),
  nowAssign('COMPLIANCE', 'kyc.provider.approve', APPROVE),
  nowAssign('COMPLIANCE', 'kyc.view', VIEW),
  nowAssign('COMPLIANCE', 'kyc.review', EXECUTE),
  nowAssign('COMPLIANCE', 'kyc.approve', EXECUTE),
  nowAssign('COMPLIANCE', 'kyc.reject', EXECUTE),
  nowAssign('COMPLIANCE', 'compliance.manage_case', EXECUTE),
  nowAssign('COMPLIANCE', 'compliance.manage_risk_profile', EXECUTE),
  nowAssign('COMPLIANCE', 'customer.view', VIEW),
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01: COMPLIANCE is one of exactly two
  // roles (with SUPER_ADMIN) holding customer.view_identity_documents, per the approved
  // decision's narrower identity-document matrix.
  nowAssign('COMPLIANCE', 'customer.view_address', VIEW),
  nowAssign('COMPLIANCE', 'customer.view_contact_methods', VIEW),
  nowAssign('COMPLIANCE', 'customer.view_identity_documents', VIEW),
  nowAssign('COMPLIANCE', 'customer.view_proof_of_address_metadata', VIEW),
  nowAssign('COMPLIANCE', 'customer.download_proof_of_address', EXECUTE),
  nowAssign('COMPLIANCE', 'customer.archive_proof_of_address', EXECUTE),

  // ------------------------------------------------------------------- RISK_FRAUD
  nowAssign('RISK_FRAUD', 'risk_fraud.manage_fraud_case', EXECUTE),

  // --------------------------------------------------------------- CUSTOMER_SERVICE
  nowAssign('CUSTOMER_SERVICE', 'customer.view', VIEW),
  nowAssign('CUSTOMER_SERVICE', 'customer.view_wallets', VIEW),
  nowAssign('CUSTOMER_SERVICE', 'customer.view_transactions', VIEW),
  nowAssign('CUSTOMER_SERVICE', 'customer.manage_support_case', EXECUTE),
  nowAssign('CUSTOMER_SERVICE', 'customer.manage_classes', EXECUTE),
  // V1-ADMIN-CUSTOMER-PII-AUTHORIZATION-IMPLEMENTATION-01
  nowAssign('CUSTOMER_SERVICE', 'customer.view_address', VIEW),
  nowAssign('CUSTOMER_SERVICE', 'customer.view_contact_methods', VIEW),

  // ----------------------------------------------------------------------- TREASURY
  nowAssign('TREASURY', 'reconciliation.view', VIEW),
  // ARENA 3D deliberately does NOT extend TREASURY.
  //
  // Banking reconciliation was a tempting fit for this role, but Decision 6 states that TREASURY
  // holds exactly `reconciliation.view` and nothing else, and that invariant is asserted by two
  // existing suites. The banking functions belong to roles that already carry financial-execution
  // authority — SUPER_ADMIN and FINANCE_CONTROLLER — which is where they are granted.
  //
  // Widening a role's authority to make new functionality reachable is precisely the "weaken
  // protected authority to make the wiring work" failure this mission forbids; the correct move was
  // to grant the narrowest existing role that already holds the authority, not to broaden this one.

  // ---------------------------------------------------------------- ADMINISTRATOR
  // GOVERNANCE-01 §2.2/§3: every function below already exists in the catalogue (except the two
  // dedicated operational-scope role-assignment functions added alongside this role — see the
  // WORKFORCE section above); no function is invented purely to pass a test. Explicitly excluded,
  // by design: workforce.role.create/.modify, workforce.role.assign/.revoke (SUPER_ADMIN/FINANCE
  // scope — unscoped), every ledger.*/agent.fund/.defund APPROVE/finance.control_policy.activate,
  // kyc.approve/.reject, compliance.manage_case/.manage_risk_profile, risk_fraud.manage_fraud_case.
  nowAssign('ADMINISTRATOR', 'workforce.user.view', VIEW),
  nowAssign('ADMINISTRATOR', 'workforce.user.create', EXECUTE),
  nowAssign('ADMINISTRATOR', 'workforce.user.suspend', EXECUTE),
  nowAssign('ADMINISTRATOR', 'workforce.role.view', VIEW),
  // V1-SECURITY-SUPER-ADMIN-RECOVERY-01: the ONLY role granted this function — see the
  // function-level note above. Not granted to SUPER_ADMIN or any other role.
  nowAssign('ADMINISTRATOR', 'workforce.super_admin.recover', EXECUTE),
  nowAssign('ADMINISTRATOR', 'workforce.role.assign_operational', EXECUTE),
  nowAssign('ADMINISTRATOR', 'workforce.role.revoke_operational', EXECUTE),
  nowAssign('ADMINISTRATOR', 'customer.view', VIEW),
  nowAssign('ADMINISTRATOR', 'notification.approve_messages', APPROVE),
  nowAssign('ADMINISTRATOR', 'agent.view', VIEW),
  nowAssign('ADMINISTRATOR', 'aggregator.view', VIEW),
  // V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-01: ADMINISTRATOR co-holds dashboard configuration
  // authority alongside SUPER_ADMIN, consistent with its existing workforce/operational
  // administration remit. Neither function changes any role/permission grant.
  nowAssign('ADMINISTRATOR', 'workforce.dashboard.view', VIEW),
  nowAssign('ADMINISTRATOR', 'workforce.dashboard.assign', EXECUTE),
  // ------------------------------------------------------------- INSTITUTION
  // ARENA 4 Phase 1. Maker roles initiate, FINANCE_CONTROLLER independently approves, and only
  // explicitly designated platform staff carry the cross-institution read marker.
  nowAssign('SUPER_ADMIN', 'institution.view', VIEW),
  nowAssign('SUPER_ADMIN', 'institution.manage', EXECUTE),
  nowAssign('SUPER_ADMIN', 'institution.attribution.view', VIEW),
  nowAssign('SUPER_ADMIN', 'institution.workforce.assign', EXECUTE),
  nowAssign('OPERATIONS', 'institution.view', VIEW),
  nowAssign('OPERATIONS', 'institution.manage', EXECUTE),
  nowAssign('OPERATIONS', 'institution.lifecycle.prepare', INITIATE),
  nowAssign('AGENT_NETWORK_MANAGER', 'institution.view', VIEW),
  nowAssign('AGENT_NETWORK_MANAGER', 'institution.affiliation.prepare', INITIATE),
  nowAssign('FINANCE_CONTROLLER', 'institution.view', VIEW),
  nowAssign('FINANCE_CONTROLLER', 'institution.lifecycle.approve', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'institution.affiliation.approve', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'institution.attribution.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'institution.view', VIEW),
  nowAssign('FINANCE_AUDITOR', 'institution.attribution.view', VIEW),
  nowAssign('COMPLIANCE', 'institution.view', VIEW),
  nowAssign('COMPLIANCE', 'institution.attribution.view', VIEW),
  // ARENA 4 Phase 2 — institutional financial ownership.
  nowAssign('FINANCE_PREPARER', 'institution.view', VIEW),
  nowAssign('FINANCE_PREPARER', 'institution.attribution.prepare', INITIATE),
  nowAssign('AGENT_NETWORK_MANAGER', 'institution.enrolment.prepare', INITIATE),
  nowAssign('FINANCE_CONTROLLER', 'institution.attribution.approve', APPROVE),
  nowAssign('FINANCE_CONTROLLER', 'institution.enrolment.approve', APPROVE),
  // TREASURY deliberately receives NO institution function: the approved V1 decision pins
  // TREASURY to exactly `reconciliation.view`, and this phase must not widen any existing role.
];
