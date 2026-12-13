const fs = require('fs');
const { canAccessAdminView } = require('/tmp/navjs/mod.cjs');
const principals = JSON.parse(fs.readFileSync('/tmp/principals.json', 'utf8'));
const support = {
  type: 'SUPPORT', roles: ['SUPPORT'],
  scopes: ['support:ticket:read','support:ticket:reply','support:ticket:status','customer.manage_support_case'],
  customerAccess: 'NONE', assuranceLevel: 'PASSWORD',
};
const all = { ...principals, SUPPORT: support };
const views = ['dashboard','dashboardSettings','customers','customerClasses','agents','agentClasses','support',
 'institutions','institutionWorkspace','transfers','ledgerExplorer','reconciliation','platformFunds',
 'bankingOperations','bankingCredentials','feeRules','commissionRules','rewardRules','productCatalogue',
 'limitCatalogue','limitAssignments','kycQueue','kycProviders','kycTierPolicies','complianceCases',
 'fraudCases','workforceAccess','roleGovernance','approvalsInbox','superAdminRecovery','notifications',
 'notificationOperations','systemHealth','auditEvents','workforceDirectory','auditInspection'];
const out = {};
for (const r in all) {
  const ctx = { customerId: 'c', institutionId: 'i' };
  out[r] = views.filter((v) => { try { return canAccessAdminView(v, all[r].scopes, all[r].roles, ctx); } catch { return false; } });
}
fs.writeFileSync('/tmp/matrix3.json', JSON.stringify(out, null, 1));
console.log('role'.padEnd(22), 'views');
for (const r in out) console.log(r.padEnd(22), out[r].length);
console.log('\nVIEW'.padEnd(24), 'ROLES');
for (const v of views) {
  const who = Object.keys(out).filter((r) => out[r].includes(v));
  console.log(v.padEnd(24), who.length ? who.join(',') : '— NONE —');
}
