const fs = require('fs');
const { canAccessAdminView } = require('/tmp/navjs/mod.cjs');
const raw = JSON.parse(fs.readFileSync('/tmp/grants.json', 'utf8'));      // seed grants
const principals = JSON.parse(fs.readFileSync('/tmp/principals.json', 'utf8')); // test fixture
const seed = {};
for (const k in raw) seed[k] = raw[k].map((s) => s.split(':')[0]);
// Privileged approval capability is runtime-granted to the controller, not a catalogue row.
seed.FINANCE_CONTROLLER = [...new Set([...seed.FINANCE_CONTROLLER, 'privileged:approve', 'privileged:execute'])];
seed.SUPPORT = ['support:ticket:read','support:ticket:reply','support:ticket:status','customer.manage_support_case'];
const views = ['dashboard','dashboardSettings','customers','customerClasses','agents','agentClasses','support',
 'institutions','institutionWorkspace','transfers','ledgerExplorer','reconciliation','platformFunds',
 'bankingOperations','bankingCredentials','feeRules','commissionRules','rewardRules','productCatalogue',
 'limitCatalogue','limitAssignments','kycQueue','kycProviders','kycTierPolicies','complianceCases',
 'fraudCases','workforceAccess','roleGovernance','approvalsInbox','superAdminRecovery','notifications',
 'notificationOperations','systemHealth','auditEvents','workforceDirectory','auditInspection'];
const roles = Object.keys(seed);
const out = {};
for (const r of roles) {
  const ctx = { customerId: 'c', institutionId: 'i' };
  out[r] = views.filter((v) => { try { return canAccessAdminView(v, seed[r], [r], ctx); } catch { return false; } });
}
fs.writeFileSync('/tmp/matrix-seed.json', JSON.stringify(out, null, 1));
console.log('ROLE'.padEnd(22), 'reachable');
for (const r of roles) console.log(r.padEnd(22), out[r].length);
console.log('\nVIEW'.padEnd(24), 'ROLES (from seed grants)');
for (const v of views) {
  const who = roles.filter((r) => out[r].includes(v));
  console.log(v.padEnd(24), who.length ? who.join(',') : '— NONE —');
}
