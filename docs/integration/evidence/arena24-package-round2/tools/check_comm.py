import os
import api, json
AP = 'db4eba30-7259-40bb-b59d-7e209f5078fa'
prep = api.login('finance-preparer@monienaija.local',os.environ['MN_FINANCE_PREPARER_PASSWORD'])
ctrl = api.login('finance-controller@monienaija.local',os.environ['MN_FINANCE_CONTROLLER_PASSWORD'])
s, r = api.call(prep, 'POST', f'/internal/a2/workforce/approvals/{AP}/approve', {})
print('self-approve', s, json.dumps(r)[:240])
s, r = api.call(ctrl, 'POST', f'/internal/a2/workforce/approvals/{AP}/approve', {})
print('checker-approve', s, json.dumps(r)[:400])
