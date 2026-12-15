import os
import api, json
prep = api.login('finance-preparer@monienaija.local',os.environ['MN_FINANCE_PREPARER_PASSWORD'])
ctrl = api.login('finance-controller@monienaija.local',os.environ['MN_FINANCE_CONTROLLER_PASSWORD'])
body = {'reason': 'P19 synthetic description for disposable verification', 'version': 1,
        'description': 'P19 disposable verification: maker-checker description change.'}
s, r = api.call(prep, 'PATCH', '/internal/products/CUSTOMER_FUNDING', body)
print('maker', s, json.dumps(r)[:300])
if s in (200, 201):
    ap = r['approvalId']
    print('self', api.call(prep, 'POST', f'/internal/a2/workforce/approvals/{ap}/approve', {})[0])
    print('checker', api.call(ctrl, 'POST', f'/internal/a2/workforce/approvals/{ap}/approve', {})[0])
    s2, r2 = api.call(ctrl, 'POST', f'/internal/products/changes/{ap}/execute-modify', body)
    print('execute', s2, json.dumps(r2)[:400])
    print('replay', api.call(ctrl, 'POST', f'/internal/products/changes/{ap}/execute-modify', body)[0])
    print('readback', api.call(ctrl, 'GET', '/internal/products/CUSTOMER_FUNDING')[1].get('description'))
    json.dump({'approvalId': ap}, open('/tmp/p17/p19-ap.json', 'w'))
