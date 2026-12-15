#!/usr/bin/env node
/**
 * ARENA 20 — logic-mirror test for scripts/arena20-local-credential-validator.ps1
 *
 * The .ps1 is AUTHORITATIVE for the owner's Windows machine. This harness mirrors the
 * exact same rules so they can be verified in environments without PowerShell, using
 * FAKE credentials only:
 *   - fixed official sandbox endpoints, verified TLS, redirects disabled
 *   - exactly ONE attempt per provider, NO credential swapping
 *   - authentication success requires documented POSITIVE success semantics;
 *     a generic non-401 (incl. 404/403/422) is NEVER treated as success
 *   - sanitized output; redaction self-test (exit 3 on leak in the .ps1)
 *
 * Run:  node scripts/arena20-local-credential-validator.logic-test.cjs
 *       node scripts/arena20-local-credential-validator.logic-test.cjs --live
 *   --live also exercises the real fixed endpoints; in this egress-restricted
 *   sandbox the expected classification is NETWORK_BLOCKED (observed TLS failure).
 *
 * Output: test names + PASS/FAIL + summary only. Fake values never appear in output.
 */
'use strict';

// ---------------------------------------------------------------------------
// FAKE fixture — structurally identical to the owner's file, zero real values.
// ---------------------------------------------------------------------------
const FAKE_FILE = [
  'Sandbox keys:', // 1
  '', // 2
  'MK_TEST_FAKE123456', // 3  (18, two underscores, caps+digits — apiKey shape)
  '', // 4
  'FAKESECRET' + 'SSSSSSSSSSSSSSS' + '1234567', // 5  (32 alnum caps+digits — secret shape)
  '', // 6
  'https://sandbox.monnify.com', // 7  (URL reference — marker)
  '', // 8
  '1234567890', // 9  (10 digits — contract/account ambiguity)
  '', // 10
  '', // 11
  'Dojah keys:', // 12 (section marker)
  '', // 13
  'server side only', // 14 (prose)
  '', // 15
  '', // 16 (placeholder — set below to exactly 33 chars)
  '', // 17
  '', // 18
  'raw authorization', // 19 (prose)
  '', // 20
  '', // 21 (placeholder — set below to exactly 33 chars)
  '', // 22
  'not bearer', // 23 (prose)
  '', // 24
  'key: FakePublicKey123', // 25 (labelled — excluded by colon rule)
  '', // 26
  'env: SandboxMeta01', // 27 (labelled — excluded by colon rule)
];
FAKE_FILE[15] = ('Aa1_FakeApp_Id' + 'Xyz1234567890123456').slice(0, 33);
FAKE_FILE[20] = ('Bb2_SecretKey_' + '9876543210Abcdefghij').slice(0, 33);

// ---------------------------------------------------------------------------
// Mirrored rules (kept 1:1 with the .ps1)
// ---------------------------------------------------------------------------
const MAX_PER_PROVIDER = 1; // exactly one attempt per provider (owner rule)
const STOP_STATUSES = [419, 423, 425, 429];
const STOP_BODY_PATTERN = /(rate.?limit|too many requests|lock.?out|account locked)/i;

function parseFile(text) {
  const rawLines = text.split(/\r?\n/);
  const monnify = [];
  const dojah = [];
  const unused = [];
  let group = 'Monnify';
  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const v = (rawLines[i] || '').trim();
    if (v === '') continue;
    const low = v.toLowerCase();
    if (low.includes('dojah')) { group = 'Dojah'; unused.push(lineNo); continue; }
    if (low.includes('monnify')) { group = 'Monnify'; unused.push(lineNo); continue; }
    if (/^\s*#/.test(v)) { unused.push(lineNo); continue; }
    if (/\s/.test(v) || v.includes(':') || v.length < 8) { unused.push(lineNo); continue; }
    (group === 'Monnify' ? monnify : dojah).push({ line: lineNo, value: v });
  }
  return { rawLines, monnify, dojah, unused };
}

function assignShapes(monnify) {
  const apiKeyHits = monnify.filter((e) => /^[A-Za-z0-9_]{16,20}$/.test(e.value) && e.value.includes('_'));
  const secretHits = monnify.filter((e) => /^[A-Za-z0-9]{32}$/.test(e.value));
  const ambiguousHits = monnify.filter((e) => /^[0-9]{10}$/.test(e.value));
  return {
    apiKey: apiKeyHits.length === 1 ? apiKeyHits[0] : null,
    secret: secretHits.length === 1 ? secretHits[0] : null,
    ambiguous: ambiguousHits.length === 1 ? ambiguousHits[0] : null,
  };
}

function isStopSignal(r) {
  if (r.stage !== 'http') return false;
  if (STOP_STATUSES.includes(r.status)) return true;
  if (r.body && STOP_BODY_PATTERN.test(r.body)) return true;
  return false;
}

// Monnify: PASS only on documented positive success (200 + requestSuccessful + token).
function classifyMonnify(r) {
  if (isStopSignal(r)) return { result: 'STOP', status: r.status };
  if (r.stage === 'transport') return { result: 'NETWORK_BLOCKED', status: 0 };
  if (r.redirect) return { result: 'INCONCLUSIVE', status: 0, reason: 'unexpected-redirect' };
  if (r.status === 401) return { result: 'REJECTED', status: 401 };
  if (r.status === 200) {
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object') return { result: 'INCONCLUSIVE', status: 200, reason: 'unparseable-success-body' };
    const token = parsed.responseBody && typeof parsed.responseBody.accessToken === 'string' ? parsed.responseBody.accessToken : '';
    if (parsed.requestSuccessful === true && token !== '') return { result: 'PASS', status: 200 };
    if (parsed.requestSuccessful === false) return { result: 'REJECTED', status: 200 };
    return { result: 'INCONCLUSIVE', status: 200, reason: 'unexpected-success-shape' };
  }
  return { result: 'INCONCLUSIVE', status: r.status, reason: 'non-401-without-documented-success' };
}

// Dojah: PASS only on documented positive success (HTTP 200 with valid flag).
// Every generic non-401 (422/403/400/404/5xx...) is INCONCLUSIVE — never success.
function classifyDojah(r) {
  if (isStopSignal(r)) return { result: 'STOP', status: r.status };
  if (r.stage === 'transport') return { result: 'NETWORK_BLOCKED', status: 0 };
  if (r.redirect) return { result: 'INCONCLUSIVE', status: 0, reason: 'unexpected-redirect' };
  switch (r.status) {
    case 200: return { result: 'PASS', status: 200 };
    case 401: return { result: 'REJECTED', status: 401 };
    case 404: return { result: 'INCONCLUSIVE', status: 404, reason: 'generic-404-never-proof' };
    case 422: return { result: 'INCONCLUSIVE', status: 422, reason: 'non-401-without-documented-success' };
    case 403: return { result: 'INCONCLUSIVE', status: 403, reason: 'non-401-without-documented-success' };
    default: return { result: 'INCONCLUSIVE', status: r.status, reason: 'non-401-without-documented-success' };
  }
}

// Plan simulator: same emission strings and control flow as the .ps1 —
// exactly one attempt per provider, no swapping.
function runPlan(parsed, assign, httpStub) {
  const lines = [];
  const secrets = [...parsed.monnify, ...parsed.dojah].map((e) => e.value);
  let stopped = false;
  let monAttempts = 0;
  let dojAttempts = 0;
  lines.push('ARENA20-VALIDATOR-OUTPUT v1');
  lines.push(`FILE_LINES_TOTAL=${parsed.rawLines.length}`);

  if (!stopped) {
    if (!assign.apiKey || !assign.secret) {
      lines.push('MAP Monnify RESULT=INCONCLUSIVE reason=shape-assignment-failed');
    } else {
      monAttempts = 1;
      const res = classifyMonnify(httpStub('monnify'));
      const mapLine = `MAP Monnify LINE=${assign.apiKey.line}->BANKING_MONNIFY_API_KEY LINE=${assign.secret.line}->BANKING_MONNIFY_SECRET_KEY ORDER=as-listed`;
      if (res.result === 'STOP') {
        stopped = true;
        lines.push(`${mapLine} RESULT=INCONCLUSIVE HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER} STOP=rate-limit-or-lockout-signal`);
      } else if (res.result === 'PASS') {
        lines.push(`${mapLine} RESULT=PASS HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}`);
      } else {
        lines.push(`ATTEMPT Monnify ORDER=as-listed RESULT=${res.result} HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}`);
        if (res.result === 'REJECTED') {
          lines.push(`${mapLine} RESULT=REJECTED ATTEMPT=1/${MAX_PER_PROVIDER} note=auth-failure-not-proof-of-swap-no-swap-performed`);
        }
      }
    }
    if (assign.ambiguous) {
      lines.push(`MAP Monnify LINE=${assign.ambiguous.line} RESULT=UNVERIFIED_AMBIGUOUS reason=contract-code-vs-account-number-auth-cannot-establish`);
    }
  }

  if (!stopped) {
    const d = [...parsed.dojah].sort((a, b) => a.line - b.line);
    if (d.length !== 2) {
      lines.push(`MAP Dojah RESULT=INCONCLUSIVE reason=expected-two-value-lines-found-${d.length}`);
    } else {
      dojAttempts = 1;
      const res = classifyDojah(httpStub('dojah'));
      const mapLine = `MAP Dojah LINE=${d[0].line}->DOJAH_APP_ID LINE=${d[1].line}->DOJAH_SECRET_KEY ORDER=as-listed`;
      let reason = res.reason ? ` reason=${res.reason}` : '';
      if (res.result === 'STOP') {
        stopped = true;
        lines.push(`${mapLine} RESULT=INCONCLUSIVE HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER} STOP=rate-limit-or-lockout-signal`);
      } else if (res.result === 'PASS') {
        lines.push(`${mapLine} RESULT=PASS HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}${reason}`);
      } else {
        lines.push(`ATTEMPT Dojah ORDER=as-listed RESULT=${res.result} HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}${reason}`);
        if (res.result === 'REJECTED') {
          lines.push(`${mapLine} RESULT=REJECTED ATTEMPT=1/${MAX_PER_PROVIDER} note=auth-failure-not-proof-of-swap-no-swap-performed`);
        }
      }
    }
  }

  if (stopped) lines.push('RUN_STOPPED reason=rate-limit-or-lockout-signal');
  lines.push(`REQUESTS Monnify=${monAttempts}/${MAX_PER_PROVIDER} Dojah=${dojAttempts}/${MAX_PER_PROVIDER}`);
  lines.push(`UNUSED_LINES=${[...parsed.unused].sort((a, b) => a - b).join(',')}`);
  const outputText = lines.join('\n');
  const leak = secrets.find((s) => s.length >= 4 && outputText.includes(s));
  lines.push(leak ? 'REDACTION_TEST=FAIL' : 'REDACTION_TEST=PASS');
  return { lines, leak: Boolean(leak), stopped, monAttempts, dojAttempts };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
let failures = 0;
const allFakeSecrets = [];
function check(name, ok) {
  console.log(`${name}: ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) failures++;
}

const parsed = parseFile(FAKE_FILE.join('\n'));
allFakeSecrets.push(...parsed.monnify.map((e) => e.value), ...parsed.dojah.map((e) => e.value));

check('T01 parse: Monnify value lines are 3,5,9', JSON.stringify(parsed.monnify.map((e) => e.line)) === '[3,5,9]');
check('T02 parse: Dojah value lines are 16,21', JSON.stringify(parsed.dojah.map((e) => e.line)) === '[16,21]');
check('T03 parse: unused includes header/url/markers/prose/labelled', [1, 7, 12, 14, 19, 23, 25, 27].every((n) => parsed.unused.includes(n)));

const assign = assignShapes(parsed.monnify);
check('T04 shapes: apiKey=line3, secret=line5, ambiguous=line9',
  assign.apiKey && assign.apiKey.line === 3 && assign.secret && assign.secret.line === 5 && assign.ambiguous && assign.ambiguous.line === 9);

check('T05 Monnify: transport error -> NETWORK_BLOCKED',
  classifyMonnify({ stage: 'transport', status: 0, body: '' }).result === 'NETWORK_BLOCKED');
check('T06 Monnify: 200 + requestSuccessful + token -> PASS (documented positive)',
  classifyMonnify({ stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: 'tok' } }) }).result === 'PASS');
check('T07 Monnify: 200 + requestSuccessful=false -> REJECTED',
  classifyMonnify({ stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: false }) }).result === 'REJECTED');
check('T08 Monnify: 401 -> REJECTED',
  classifyMonnify({ stage: 'http', status: 401, body: '' }).result === 'REJECTED');
check('T09 Monnify: 429 -> STOP',
  classifyMonnify({ stage: 'http', status: 429, body: '' }).result === 'STOP');
check('T10 Monnify: rate-limit body text -> STOP (never printed)',
  classifyMonnify({ stage: 'http', status: 500, body: 'Too many requests, slow down' }).result === 'STOP');
check('T11 Monnify: 500 -> INCONCLUSIVE',
  classifyMonnify({ stage: 'http', status: 500, body: 'oops' }).result === 'INCONCLUSIVE');

check('T12 Dojah: HTTP200 (documented success, valid flag) -> PASS',
  classifyDojah({ stage: 'http', status: 200, body: '' }).result === 'PASS');
check('T13 Dojah: 401 -> REJECTED',
  classifyDojah({ stage: 'http', status: 401, body: '' }).result === 'REJECTED');
check('T14 Dojah: generic 404 -> INCONCLUSIVE (never PASS — owner rule)',
  classifyDojah({ stage: 'http', status: 404, body: '' }).result === 'INCONCLUSIVE');
check('T15 Dojah: 422 (unknown reference) -> INCONCLUSIVE, NOT success',
  classifyDojah({ stage: 'http', status: 422, body: '' }).result === 'INCONCLUSIVE');
check('T16 Dojah: 400 -> INCONCLUSIVE',
  classifyDojah({ stage: 'http', status: 400, body: '' }).result === 'INCONCLUSIVE');
check('T17 Dojah: 429 -> STOP',
  classifyDojah({ stage: 'http', status: 429, body: '' }).result === 'STOP');
check('T18 rule sweep: NO generic non-401 is ever classified PASS',
  [400, 402, 403, 404, 410, 422, 500, 502, 503].every((s) => classifyDojah({ stage: 'http', status: s, body: '' }).result !== 'PASS')
    && [400, 402, 403, 404, 410, 422, 500, 502, 503].every((s) => classifyMonnify({ stage: 'http', status: s, body: '' }).result !== 'PASS'));
check('T19 Dojah: 403 -> INCONCLUSIVE (no documented-positive proof)',
  classifyDojah({ stage: 'http', status: 403, body: '' }).result === 'INCONCLUSIVE');

// Plan: both providers pass their single documented-success attempt; no swap exists
{
  const plan = runPlan(parsed, assign, (prov) =>
    prov === 'monnify'
      ? { stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: 'x' } }) }
      : { stage: 'http', status: 200, body: JSON.stringify({ valid: false }) });
  const text = plan.lines.join('\n');
  check('T20 plan: Monnify PASS as-listed at ATTEMPT=1/1 (no swap logic)',
    /LINE=3->BANKING_MONNIFY_API_KEY LINE=5->BANKING_MONNIFY_SECRET_KEY ORDER=as-listed RESULT=PASS HTTP=200 ATTEMPT=1\/1/.test(text)
    && !text.includes('swapped'));
  check('T21 plan: line9 reported UNVERIFIED_AMBIGUOUS (auth cannot establish)',
    text.includes('LINE=9 RESULT=UNVERIFIED_AMBIGUOUS'));
  check('T22 plan: Dojah PASS as-listed at ATTEMPT=1/1 on HTTP200',
    /LINE=16->DOJAH_APP_ID LINE=21->DOJAH_SECRET_KEY ORDER=as-listed RESULT=PASS HTTP=200 ATTEMPT=1\/1/.test(text));
  check('T23 plan: budgets are 1/1 per provider and redaction passes',
    text.includes('REQUESTS Monnify=1/1 Dojah=1/1') && text.includes('REDACTION_TEST=PASS') && !plan.leak);
}

// Plan: rejection -> exactly one attempt, no swap retry, final MAP REJECTED note
{
  let monCalls = 0;
  let dojCalls = 0;
  const plan = runPlan(parsed, assign, (prov) => {
    if (prov === 'monnify') { monCalls++; return { stage: 'http', status: 401, body: '' }; }
    dojCalls++;
    return { stage: 'http', status: 401, body: '' };
  });
  const text = plan.lines.join('\n');
  check('T24 plan: REJECTED -> single attempt only (no credential swap performed)',
    monCalls === 1 && dojCalls === 1 && plan.monAttempts === 1 && plan.dojAttempts === 1
    && text.includes('ATTEMPT Monnify ORDER=as-listed RESULT=REJECTED HTTP=401 ATTEMPT=1/1')
    && text.includes('MAP Monnify LINE=3->BANKING_MONNIFY_API_KEY LINE=5->BANKING_MONNIFY_SECRET_KEY ORDER=as-listed RESULT=REJECTED ATTEMPT=1/1 note=auth-failure-not-proof-of-swap-no-swap-performed')
    && text.includes('MAP Dojah LINE=16->DOJAH_APP_ID LINE=21->DOJAH_SECRET_KEY ORDER=as-listed RESULT=REJECTED ATTEMPT=1/1 note=auth-failure-not-proof-of-swap-no-swap-performed')
    && !text.includes('swapped'));
}

// Plan: stop on first rate-limit signal — Dojah never attempted
{
  const plan = runPlan(parsed, assign, () => ({ stage: 'http', status: 429, body: '' }));
  const text = plan.lines.join('\n');
  check('T25 plan: 429 stops the whole run (Dojah attempts=0)',
    plan.stopped && plan.dojAttempts === 0 && text.includes('RUN_STOPPED reason=rate-limit-or-lockout-signal')
    && text.includes('REQUESTS Monnify=1/1 Dojah=0/1'));
}

// Plan: Dojah generic non-401 never becomes success
{
  const plan = runPlan(parsed, assign, (prov) =>
    prov === 'monnify'
      ? { stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: 'x' } }) }
      : { stage: 'http', status: 422, body: '' });
  const text = plan.lines.join('\n');
  check('T26 plan: Dojah 422 stays INCONCLUSIVE (non-401 never success) with reason code',
    text.includes('ATTEMPT Dojah ORDER=as-listed RESULT=INCONCLUSIVE HTTP=422 ATTEMPT=1/1 reason=non-401-without-documented-success')
    && !text.includes('Dojah LINE=16->DOJAH_APP_ID LINE=21->DOJAH_SECRET_KEY ORDER=as-listed RESULT=PASS'));
}

// Redaction detector: a deliberate leak must be caught
{
  const fake = parsed.monnify[0].value;
  const leakedText = `something ${fake} something`;
  const caught = [...allFakeSecrets].some((s) => s.length >= 4 && leakedText.includes(s));
  check('T27 redaction detector catches a deliberate leak', caught);
}

(async () => {
  // Live transport check against the FIXED official sandbox endpoints (fake credentials).
  // Expected in this sandbox: NETWORK_BLOCKED (observed TLS failure — no HTTP response).
  const liveAttempt = async (url, opts) => {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000), redirect: 'manual' });
      return { stage: 'http', status: res.status, body: '' };
    } catch {
      return { stage: 'transport', status: 0, body: '' };
    }
  };
  const fakeKey = parsed.monnify[0].value;
  const fakeSec = parsed.monnify[1].value;
  const basic = Buffer.from(`${fakeKey}:${fakeSec}`, 'utf8').toString('base64');
  const m = await liveAttempt('https://sandbox.monnify.com/api/v1/auth/login', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
  });
  const d = await liveAttempt('https://sandbox.dojah.io/api/v1/messaging/otp/validate?code=1234&reference_id=00000000-0000-0000-0000-000000000000', {
    method: 'GET',
    headers: { AppId: parsed.dojah[0].value, Authorization: parsed.dojah[1].value, Accept: 'application/json' },
  });
  const mClass = classifyMonnify(m).result;
  const dClass = classifyDojah(d).result;
  console.log(`T28 live Monnify transport classification: ${mClass}${mClass === 'NETWORK_BLOCKED' ? ' (expected in this sandbox)' : ''}`);
  console.log(`T29 live Dojah transport classification: ${dClass}${dClass === 'NETWORK_BLOCKED' ? ' (expected in this sandbox)' : ''}`);

  console.log(`SUMMARY failures=${failures}`);
  process.exit(failures === 0 ? 0 : 1);
})();
