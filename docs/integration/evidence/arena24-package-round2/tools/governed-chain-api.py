"""Governed chain helper for the disposable 3100 stack. Calls only supported routes; no DB writes."""
import json, urllib.request, urllib.error

BASE = 'http://127.0.0.1:3100/api/v1'

def login(email, password):
    req = urllib.request.Request(BASE + '/internal/a2/workforce/local-admin-sessions',
        data=json.dumps({'email': email, 'password': password}).encode(),
        headers={'content-type': 'application/json'}, method='POST')
    d = json.load(urllib.request.urlopen(req))
    return d.get('token') or d.get('accessToken') or (d.get('data') or {}).get('token')

def call(token, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
        headers={'authorization': 'Bearer ' + token, 'content-type': 'application/json'})
    try:
        r = urllib.request.urlopen(req)
        raw = r.read().decode()
        return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw[:300]
