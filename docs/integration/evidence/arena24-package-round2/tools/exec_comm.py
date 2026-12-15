import os
import api, json
AP = 'db4eba30-7259-40bb-b59d-7e209f5078fa'
ctrl = api.login('finance-controller@monienaija.local',os.environ['MN_FINANCE_CONTROLLER_PASSWORD'])
body = {
  'reason': 'P17 synthetic commission rule for disposable verification',
  'productCode': 'WALLET_TRANSFER', 'currency': 'NGN', 'recipientType': 'PLATFORM',
  'calculationModel': 'PERCENTAGE', 'calculationBasis': 'FEE', 'percentageBps': 25,
  'effectiveFrom': '2026-12-16T00:00:00.000Z', 'priority': 10, 'isActive': True,
}
s, r = api.call(ctrl, 'POST', f'/internal/commission-rules/changes/{AP}/execute-create', body)
print('execute-create', s, json.dumps(r)[:600])
s2, r2 = api.call(ctrl, 'POST', f'/internal/commission-rules/changes/{AP}/execute-create', body)
print('replay', s2, json.dumps(r2)[:200])
