// True Admin Web menu visibility: Layout.tsx calls canAccessAdminView(view, scopes, roles)
// with NO navigation context (line 369), so contextual routes (transfers-by-customer,
// institutionWorkspace) are excluded here exactly as they are in the real sidebar.
const fs = require('fs');
const { canAccessAdminView } = require('/tmp/navjs/mod.cjs');
const raw = JSON.parse(fs.readFileSync('/tmp/grants.json', 'utf8'));
const seed = {};
for (const k in raw) seed[k] = raw[k].map((s) => s.split(':')[0]);
seed.FINANCE_CONTROLLER = [...new Set([...seed.FINANCE_CONTROLLER, 'privileged:approve', 'privileged:execute'])];
seed.SUPPORT = ['support:ticket:read','support:ticket:reply','support:ticket:status','customer.manage_support_case'];

// The 35 menu entries declared in Layout.tsx `sections` (7 sections), in order.
const MENU = [
  ['Overview', 'dashboard', 'Dashboard'],
  ['Overview', 'dashboardSettings', 'Dashboard Settings'],
  ['Customers & agents', 'customers', 'Customers'],
  ['Customers & agents', 'customerClasses', 'Customer classes'],
  ['Customers & agents', 'agents', 'Agents & network'],
  ['Customers & agents', 'agentClasses', 'Agent classes'],
  ['Customers & agents', 'support', 'Support Inbox'],
  ['Institutions', 'institutions', 'Institution directory'],
  ['Transactions', 'transfers', 'Transaction History'],
  ['Finance', 'ledgerExplorer', 'Ledger & reversals'],
  ['Finance', 'reconciliation', 'Reconciliation'],
  ['Finance', 'platformFunds', 'Platform funds vs. bank'],
  ['Finance', 'bankingOperations', 'Banking operations'],
  ['Finance', 'bankingCredentials', 'Monnify credentials'],
  ['Products & pricing', 'feeRules', 'Fee rules'],
  ['Products & pricing', 'commissionRules', 'Commission rules'],
  ['Products & pricing', 'rewardRules', 'Reward rules'],
  ['Products & pricing', 'productCatalogue', 'Products'],
  ['Products & pricing', 'limitCatalogue', 'Limit catalogue'],
  ['Products & pricing', 'limitAssignments', 'Limit assignments'],
  ['Risk & compliance', 'kycQueue', 'KYC reviews'],
  ['Risk & compliance', 'kycProviders', 'KYC providers'],
  ['Risk & compliance', 'kycTierPolicies', 'KYC tier policies'],
  ['Risk & compliance', 'complianceCases', 'Compliance cases'],
  ['Risk & compliance', 'fraudCases', 'Fraud cases'],
  ['Administration', 'workforceAccess', 'Workforce access'],
  ['Administration', 'roleGovernance', 'Role governance'],
  ['Administration', 'approvalsInbox', 'Approvals'],
  ['Administration', 'superAdminRecovery', 'Admin recovery'],
  ['Administration', 'notifications', 'Notifications'],
  ['Administration', 'systemHealth', 'System health'],
  ['Administration', 'auditEvents', 'Audit events'],
  ['Administration', 'notificationOperations', 'Notification operations'],
  ['Administration', 'workforceDirectory', 'Workforce directory'],
  ['Administration', 'auditInspection', 'Audit inspection'],
];
const roles = Object.keys(seed);
const visible = {};
for (const r of roles) {
  visible[r] = MENU.filter(([, k]) => { try { return canAccessAdminView(k, seed[r], [r]); } catch { return false; } }).map(([, k]) => k);
}
fs.writeFileSync('/tmp/menu-matrix.json', JSON.stringify({ menu: MENU, visible }, null, 1));
console.log('MENU ENTRIES:', MENU.length, '| ROLES:', roles.length);
console.log('\nROLE'.padEnd(22), 'VISIBLE');
for (const r of roles) console.log(r.padEnd(22), String(visible[r].length).padStart(2));
console.log('\nMENU ITEM'.padEnd(26), 'VISIBLE TO');
for (const [, k, label] of MENU) {
  const who = roles.filter((r) => visible[r].includes(k));
  console.log(label.padEnd(26), who.length ? `${who.length}  ${who.join(',')}` : '0   — NOBODY —');
}
