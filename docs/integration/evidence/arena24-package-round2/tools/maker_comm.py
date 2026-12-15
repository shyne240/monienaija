import os
import api, json
prep = api.login('finance-preparer@monienaija.local',os.environ['MN_FINANCE_PREPARER_PASSWORD'])
A = '4461abe3-ae8c-401d-a70f-549e91a4fa5c'
body = {
  'reason': 'P17 synthetic commission rule for disposable verification',
  'productCode': 'WALLET_TRANSFER', 'currency': 'NGN', 'recipientType': 'PLATFORM',
  'calculationModel': 'PERCENTAGE', 'calculationBasis': 'FEE', 'percentageBps': 25,
  'effectiveFrom': '2026-12-16T00:00:00.000Z', 'priority': 10, 'isActive': True,
}
s, r = api.call(prep, 'POST', '/internal/commission-rules', body)
print(s, json.dumps(r)[:700])
