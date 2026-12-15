import os
import api, json, sys
prep = api.login('finance-preparer@monienaija.local',os.environ['MN_FINANCE_PREPARER_PASSWORD'])
ctrl = api.login('finance-controller@monienaija.local',os.environ['MN_FINANCE_CONTROLLER_PASSWORD'])
body = {
  'reason': 'P18 synthetic reward rule for disposable verification',
  'productCode': 'WALLET_TRANSFER', 'currency': 'NGN', 'beneficiaryType': 'CUSTOMER',
  'rewardType': 'CASHBACK', 'calculationModel': 'PERCENTAGE', 'calculationBasis': 'FEE',
  'percentageBps': 10, 'effectiveFrom': '2026-12-16T00:00:00.000Z', 'priority': 10, 'isActive': True,
}
s, r = api.call(prep, 'POST', '/internal/reward-rules', body)
print('maker', s, json.dumps(r)[:400])
if s == 201:
    ap = r['approvalId']
    s, r = api.call(prep, 'POST', f'/internal/a2/workforce/approvals/{ap}/approve', {})
    print('self-approve', s, json.dumps(r)[:160])
    s, r = api.call(ctrl, 'POST', f'/internal/a2/workforce/approvals/{ap}/approve', {})
    print('checker', s, json.dumps(r)[:120])
    s, r = api.call(ctrl, 'POST', f'/internal/reward-rules/changes/{ap}/execute-create', body)
    print('execute', s, json.dumps(r)[:500])
    s2, r2 = api.call(ctrl, 'POST', f'/internal/reward-rules/changes/{ap}/execute-create', body)
    print('replay', s2, json.dumps(r2)[:160])
    json.dump({'approvalId': ap}, open('/tmp/p17/reward-ap.json','w'))
