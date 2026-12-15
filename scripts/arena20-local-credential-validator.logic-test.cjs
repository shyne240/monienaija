#!/usr/bin/env node
/**
 * ARENA 20 — JAVASCRIPT MIRROR test for scripts/arena20-local-credential-validator.ps1
 *
 * THIS IS A MIRROR, NOT NATIVE POWERSHELL.
 * The .ps1 is AUTHORITATIVE; native offline behaviour is covered by
 * scripts/arena20-local-credential-validator.native-test.ps1 (run on Windows).
 * This harness mirrors the same rules for environments without PowerShell,
 * using FAKE values only and NO network requests by default:
 *   - explicit whitelisted LABELLED-file parsing (no shape/order guessing, no swap)
 *   - missing / duplicate / unknown assignments reported without values
 *   - one attempt per provider; fixed official sandbox endpoints (checked textually)
 *   - success = documented positive semantics only:
 *       Monnify 200 + requestSuccessful + accessToken; Dojah 200 + boolean "valid"
 *     generic non-401 (404/403/422/...) is NEVER success
 *   - redaction failure prints ONLY the fixed message "REDACTION_TEST=FAIL"
 *
 * Run:  node scripts/arena20-local-credential-validator.logic-test.cjs          (offline)
 *       node scripts/arena20-local-credential-validator.logic-test.cjs --live   (opt-in transport probe)
 */
'use strict';

// ---------------------------------------------------------------------------
// FAKE labelled fixture — mirrors the owner's file structure, zero real values.
// Line plan: 1 For Monify | 3 Api Key | 5 secret Key | 7 base URL | 9 wallet |
// 11 Contract Code | 14 For DOjah | 16 public header | 18 app id | 21 private
// header | 23 secret | 25 api token | 27 key: | 29 token name:
// ---------------------------------------------------------------------------
const FAKE_API_KEY = 'MK_TEST_MIRRORFAKE01';                    // 20, underscore, caps+digits
const FAKE_SECRET = 'MIRRORSecretABCDEFGH1234567890XY';         // 32 alnum
const FAKE_WALLET = '1234567890';                               // 10 digits
const FAKE_CONTRACT = '9876543210';                             // 10 digits
const FAKE_APP_ID = ('Aa1_MirrorAppId_Xyz123456789012345678').slice(0, 33);   // 33, 2 underscores
const FAKE_DJOAH_SECRET = ('Bb2_MirrorSecret_9876543210Abcdefghijk').slice(0, 33);

const FAKE_FILE = [
  'For Monify',                                   // 1  section
  '',                                             // 2
  `Api Key: ${FAKE_API_KEY}`,                     // 3  -> BANKING_MONNIFY_API_KEY
  '',                                             // 4
  `secret Key: ${FAKE_SECRET}`,                   // 5  -> BANKING_MONNIFY_SECRET_KEY
  '',                                             // 6
  'base URL: https://sandbox.monnify.com',        // 7  -> unknown assignment
  '',                                             // 8
  `wallet account number: ${FAKE_WALLET}`,        // 9  -> BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER
  '',                                             // 10
  `Contract Code: ${FAKE_CONTRACT}`,              // 11 -> BANKING_MONNIFY_CONTRACT_CODE
  '',                                             // 12
  '',                                             // 13
  'For DOjah',                                    // 14 section
  '',                                             // 15
  'Sandbox public keys',                          // 16 header (structural)
  '',                                             // 17
  FAKE_APP_ID,                                    // 18 bare value -> DOJAH_APP_ID
  '',                                             // 19
  '',                                             // 20
  'Sandbox private keys',                         // 21 header (structural)
  '',                                             // 22
  FAKE_DJOAH_SECRET,                              // 23 bare value -> DOJAH_SECRET_KEY
  '',                                             // 24
  'api token',                                    // 25 header (structural)
  '',                                             // 26
  'key: MirrorPubKey12345',                       // 27 -> unknown assignment
  '',                                             // 28
  'token name: MirrorTok01',                      // 29 -> unknown assignment
];

// ---------------------------------------------------------------------------
// Mirrored rules (kept 1:1 with the .ps1)
// ---------------------------------------------------------------------------
const MAX_PER_PROVIDER = 1;
const STOP_STATUSES = [419, 423, 425, 429];
const STOP_BODY_PATTERN = /(rate.?limit|too many requests|lock.?out|account locked)/i;
const WHITELIST = [
  'BANKING_MONNIFY_API_KEY',
  'BANKING_MONNIFY_SECRET_KEY',
  'BANKING_MONNIFY_CLIENT_SECRET',
  'BANKING_MONNIFY_CONTRACT_CODE',
  'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
  'DOJAH_APP_ID',
  'DOJAH_SECRET_KEY',
];

function fieldForLabel(section, label) {
  const l = label.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (section === 'Monnify') {
    if (l === 'apikey') return 'BANKING_MONNIFY_API_KEY';
    if (l === 'clientsecret' || l === 'webhooksecret' || l === 'webhookkey') return 'BANKING_MONNIFY_CLIENT_SECRET';
    if (l === 'secretkey' || l === 'secret') return 'BANKING_MONNIFY_SECRET_KEY';
    if (l === 'contractcode') return 'BANKING_MONNIFY_CONTRACT_CODE';
    if (['walletaccountnumber', 'disbursementaccount', 'disbursementsourceaccountnumber', 'sourceaccountnumber'].includes(l)) return 'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER';
    return null;
  }
  if (section === 'Dojah') {
    if (l === 'appid' || l === 'applicationid') return 'DOJAH_APP_ID';
    if (l === 'secretkey' || l === 'secret') return 'DOJAH_SECRET_KEY';
    return null;
  }
  return null;
}

function parseLabelledFile(text) {
  const rawLines = text.split(/\r?\n/);
  const assigned = {};      // field -> { line, value }
  const duplicateLines = {}; // field -> [lines]
  const unknown = [];
  const structural = [];
  const secrets = [];
  let section = '';
  let header = '';

  const addAssigned = (field, lineNo, val) => {
    secrets.push(val);
    if (assigned[field]) {
      if (!duplicateLines[field]) duplicateLines[field] = [assigned[field].line];
      duplicateLines[field].push(lineNo);
    } else {
      assigned[field] = { line: lineNo, value: val };
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const v = (rawLines[i] || '').trim();
    if (v === '') continue;
    const low = v.toLowerCase();

    if (/^for\b/.test(low) && /mon/.test(low)) { section = 'Monnify'; header = ''; structural.push(lineNo); continue; }
    if (/^for\b/.test(low) && /dojah/.test(low)) { section = 'Dojah'; header = ''; structural.push(lineNo); continue; }

    const m = v.match(/^([^:=]{1,60})[:=]\s*(.*)$/);
    if (m) {
      const label = m[1].trim();
      const val = m[2].trim();
      if (val === '') { unknown.push(lineNo); continue; }
      const field = fieldForLabel(section, label);
      if (field) addAssigned(field, lineNo, val);
      else unknown.push(lineNo);
      continue;
    }

    if (/\s/.test(v)) { header = low; structural.push(lineNo); continue; }

    let field = null;
    if (section === 'Dojah' && /public/.test(header)) field = 'DOJAH_APP_ID';
    else if (section === 'Dojah' && /private/.test(header)) field = 'DOJAH_SECRET_KEY';
    if (!field) { unknown.push(lineNo); continue; }
    addAssigned(field, lineNo, v);
  }

  const missing = WHITELIST.filter((f) => !assigned[f]);
  const duplicates = Object.keys(duplicateLines).sort();
  return { rawLines, assigned, missing, duplicates, duplicateLines, unknown, structural, secrets };
}

function isStopSignal(r) {
  if (r.stage !== 'http') return false;
  if (STOP_STATUSES.includes(r.status)) return true;
  if (r.body && STOP_BODY_PATTERN.test(r.body)) return true;
  return false;
}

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

// Dojah: HTTP 200 ALONE IS NOT ENOUGH — documented shape (boolean "valid") required.
function classifyDojah(r) {
  if (isStopSignal(r)) return { result: 'STOP', status: r.status };
  if (r.stage === 'transport') return { result: 'NETWORK_BLOCKED', status: 0 };
  if (r.redirect) return { result: 'INCONCLUSIVE', status: 0, reason: 'unexpected-redirect' };
  if (r.status === 200) {
    let parsed = null;
    try { parsed = JSON.parse(r.body); } catch { parsed = null; }
    if (parsed && typeof parsed === 'object' && typeof parsed.valid === 'boolean') {
      return { result: 'PASS', status: 200, reason: 'documented-shape-valid-flag' };
    }
    return { result: 'INCONCLUSIVE', status: 200, reason: 'unexpected-200-shape' };
  }
  if (r.status === 401) return { result: 'REJECTED', status: 401 };
  if (r.status === 404) return { result: 'INCONCLUSIVE', status: 404, reason: 'generic-404-never-proof' };
  return { result: 'INCONCLUSIVE', status: r.status, reason: 'non-401-without-documented-success' };
}

// Plan simulator: same emission strings and control flow as the .ps1.
// opts.parseOnly  -> never calls httpStub (offline guarantee)
// opts.injectLeak -> test-only redaction failure path
function runPlan(parsed, httpStub, opts = {}) {
  const lines = [];
  const secrets = [...parsed.secrets];
  let stopped = false;
  let monAttempts = 0;
  let dojAttempts = 0;
  let stubCalls = 0;

  lines.push('ARENA20-VALIDATOR-OUTPUT v1');
  lines.push(`FILE_LINES_TOTAL=${parsed.rawLines.length}`);

  const parsedList = WHITELIST.filter((f) => parsed.assigned[f]).map((f) => `${f}@${parsed.assigned[f].line}`);
  lines.push(`PARSED_FIELDS=${parsedList.length ? parsedList.join(',') : 'NONE'}`);
  lines.push(`MISSING_FIELDS=${parsed.missing.length ? parsed.missing.join(',') : 'NONE'}`);
  lines.push(`DUPLICATE_FIELDS=${parsed.duplicates.length
    ? parsed.duplicates.map((f) => `${f}@${parsed.duplicateLines[f].join('/')}`).join(',')
    : 'NONE'}`);
  lines.push(`UNKNOWN_LINES=${parsed.unknown.length ? [...parsed.unknown].sort((a, b) => a - b).join(',') : 'NONE'}`);
  lines.push(`UNUSED_LINES=${[...parsed.structural].sort((a, b) => a - b).join(',')}`);

  const duplicateFor = (fields) => fields.find((f) => parsed.duplicateLines[f]) || null;
  const missingFor = (fields) => {
    const m = fields.filter((f) => !parsed.assigned[f]);
    return m.length ? m.join(',') : null;
  };

  if (!stopped) {
    const need = ['BANKING_MONNIFY_API_KEY', 'BANKING_MONNIFY_SECRET_KEY'];
    const dup = duplicateFor(need);
    const miss = missingFor(need);
    if (dup) lines.push(`MAP Monnify RESULT=INCONCLUSIVE reason=duplicate-field:${dup} ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else if (miss) lines.push(`MAP Monnify RESULT=INCONCLUSIVE reason=missing-field:${miss} ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else if (opts.parseOnly) lines.push(`MAP Monnify RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else {
      monAttempts = 1;
      stubCalls++;
      // mirror .ps1: the derived base64 joins the redaction set unconditionally
      secrets.push(Buffer.from(`${parsed.assigned.BANKING_MONNIFY_API_KEY.value}:${parsed.assigned.BANKING_MONNIFY_SECRET_KEY.value}`).toString('base64'));
      const res = classifyMonnify(httpStub('monnify'));
      const mapLine = `MAP Monnify LINE=${parsed.assigned.BANKING_MONNIFY_API_KEY.line}->BANKING_MONNIFY_API_KEY LINE=${parsed.assigned.BANKING_MONNIFY_SECRET_KEY.line}->BANKING_MONNIFY_SECRET_KEY`;
      if (res.result === 'STOP') {
        stopped = true;
        lines.push(`${mapLine} RESULT=INCONCLUSIVE HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER} STOP=rate-limit-or-lockout-signal`);
      } else if (res.result === 'PASS') {
        lines.push(`${mapLine} RESULT=PASS HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}`);
      } else {
        lines.push(`ATTEMPT Monnify RESULT=${res.result} HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}`);
        if (res.result === 'REJECTED') {
          lines.push(`${mapLine} RESULT=REJECTED ATTEMPT=1/${MAX_PER_PROVIDER} note=auth-failure-not-proof-of-swap-no-swap-performed`);
        }
      }
    }
  }

  if (!stopped) {
    const need = ['DOJAH_APP_ID', 'DOJAH_SECRET_KEY'];
    const dup = duplicateFor(need);
    const miss = missingFor(need);
    if (dup) lines.push(`MAP Dojah RESULT=INCONCLUSIVE reason=duplicate-field:${dup} ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else if (miss) lines.push(`MAP Dojah RESULT=INCONCLUSIVE reason=missing-field:${miss} ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else if (opts.parseOnly) lines.push(`MAP Dojah RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/${MAX_PER_PROVIDER}`);
    else {
      dojAttempts = 1;
      stubCalls++;
      const res = classifyDojah(httpStub('dojah'));
      const mapLine = `MAP Dojah LINE=${parsed.assigned.DOJAH_APP_ID.line}->DOJAH_APP_ID LINE=${parsed.assigned.DOJAH_SECRET_KEY.line}->DOJAH_SECRET_KEY`;
      const reason = res.reason ? ` reason=${res.reason}` : '';
      if (res.result === 'STOP') {
        stopped = true;
        lines.push(`${mapLine} RESULT=INCONCLUSIVE HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER} STOP=rate-limit-or-lockout-signal`);
      } else if (res.result === 'PASS') {
        lines.push(`${mapLine} RESULT=PASS HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}${reason}`);
      } else {
        lines.push(`ATTEMPT Dojah RESULT=${res.result} HTTP=${res.status} ATTEMPT=1/${MAX_PER_PROVIDER}${reason}`);
        if (res.result === 'REJECTED') {
          lines.push(`${mapLine} RESULT=REJECTED ATTEMPT=1/${MAX_PER_PROVIDER} note=auth-failure-not-proof-of-swap-no-swap-performed`);
        }
      }
    }
  }

  if (stopped) lines.push(`RUN_STOPPED reason=rate-limit-or-lockout-signal`);
  lines.push(`REQUESTS Monnify=${monAttempts}/${MAX_PER_PROVIDER} Dojah=${dojAttempts}/${MAX_PER_PROVIDER}`);

  // Redaction self-test (same semantics as the .ps1)
  const outputText = lines.join('\n');
  let checkText = outputText;
  if (opts.injectLeak && secrets.length > 0) checkText = outputText + secrets[0];
  const leak = secrets.some((s) => s.length >= 4 && checkText.includes(s));
  if (leak) {
    return { lines: ['REDACTION_TEST=FAIL'], leak: true, exitCode: 3, stubCalls, stopped, monAttempts, dojAttempts };
  }
  lines.push('REDACTION_TEST=PASS');
  lines.push('DONE no-values-printed');
  return { lines, leak: false, exitCode: 0, stubCalls, stopped, monAttempts, dojAttempts };
}

// ---------------------------------------------------------------------------
// Tests (offline — no network requests; fake values only)
// ---------------------------------------------------------------------------
let failures = 0;
function check(name, ok) {
  console.log(`${name}: ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) failures++;
}

const parsed = parseLabelledFile(FAKE_FILE.join('\n'));
const allFakeValues = [FAKE_API_KEY, FAKE_SECRET, FAKE_WALLET, FAKE_CONTRACT, FAKE_APP_ID, FAKE_DJOAH_SECRET];

// --- labelled-file parsing (no shape/order guessing) ---
check('P01 parse: explicit field@line assignment (API@3, SECRET@5, WALLET@9, CONTRACT@11, APP@18, DSECRET@23)',
  parsed.assigned.BANKING_MONNIFY_API_KEY?.line === 3
  && parsed.assigned.BANKING_MONNIFY_SECRET_KEY?.line === 5
  && parsed.assigned.BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER?.line === 9
  && parsed.assigned.BANKING_MONNIFY_CONTRACT_CODE?.line === 11
  && parsed.assigned.DOJAH_APP_ID?.line === 18
  && parsed.assigned.DOJAH_SECRET_KEY?.line === 23);
check('P02 parse: missing whitelist field reported (CLIENT_SECRET only), without values',
  JSON.stringify(parsed.missing) === JSON.stringify(['BANKING_MONNIFY_CLIENT_SECRET']));
check('P03 parse: unknown assignments reported by line only (7, 27, 29)',
  JSON.stringify([...parsed.unknown].sort((a, b) => a - b)) === JSON.stringify([7, 27, 29]));
check('P04 parse: structural lines are section/headers (1,14,16,21,25)',
  JSON.stringify([...parsed.structural].sort((a, b) => a - b)) === JSON.stringify([1, 14, 16, 21, 25]));
check('P05 parse: no duplicates in the clean fixture',
  parsed.duplicates.length === 0);

// duplicate fixture: second Api Key line inside Monnify section
{
  const dupFile = [...FAKE_FILE];
  dupFile.splice(3, 0, 'Api Key: MK_TEST_MIRRORFAKE02');   // becomes line 4
  const dp = parseLabelledFile(dupFile.join('\n'));
  check('P06 parse: duplicate assignment detected (BANKING_MONNIFY_API_KEY@3/4)',
    dp.duplicates.length === 1 && dp.duplicates[0] === 'BANKING_MONNIFY_API_KEY'
    && JSON.stringify(dp.duplicateLines.BANKING_MONNIFY_API_KEY) === JSON.stringify([3, 4]));
}

// missing-Djah fixture
{
  const noDojah = FAKE_FILE.slice(0, 11); // Monnify section only
  const mp = parseLabelledFile(noDojah.join('\n'));
  check('P07 parse: missing Dojah fields reported by name',
    mp.missing.includes('DOJAH_APP_ID') && mp.missing.includes('DOJAH_SECRET_KEY'));
}

// --- classification: documented positive semantics only ---
check('C01 Monnify: transport -> NETWORK_BLOCKED',
  classifyMonnify({ stage: 'transport', status: 0, body: '' }).result === 'NETWORK_BLOCKED');
check('C02 Monnify: 200 + requestSuccessful + token -> PASS',
  classifyMonnify({ stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: 'tok' } }) }).result === 'PASS');
check('C03 Monnify: 200 + requestSuccessful=false -> REJECTED',
  classifyMonnify({ stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: false }) }).result === 'REJECTED');
check('C04 Monnify: 401 -> REJECTED',
  classifyMonnify({ stage: 'http', status: 401, body: '' }).result === 'REJECTED');
check('C05 Monnify: 429 -> STOP',
  classifyMonnify({ stage: 'http', status: 429, body: '' }).result === 'STOP');
check('C06 Dojah: 200 + documented shape (boolean valid) -> PASS',
  classifyDojah({ stage: 'http', status: 200, body: JSON.stringify({ valid: false }) }).result === 'PASS');
check('C07 Dojah: 200 WITHOUT valid flag -> INCONCLUSIVE (200 alone insufficient)',
  classifyDojah({ stage: 'http', status: 200, body: JSON.stringify({ message: 'ok' }) }).result === 'INCONCLUSIVE'
  && classifyDojah({ stage: 'http', status: 200, body: JSON.stringify({ message: 'ok' }) }).reason === 'unexpected-200-shape');
check('C08 Dojah: 200 with non-boolean valid -> INCONCLUSIVE',
  classifyDojah({ stage: 'http', status: 200, body: JSON.stringify({ valid: 'yes' }) }).result === 'INCONCLUSIVE');
check('C09 Dojah: 200 with unparseable body -> INCONCLUSIVE',
  classifyDojah({ stage: 'http', status: 200, body: 'not-json' }).result === 'INCONCLUSIVE');
check('C10 Dojah: 401 -> REJECTED',
  classifyDojah({ stage: 'http', status: 401, body: '' }).result === 'REJECTED');
check('C11 Dojah: generic 404 -> INCONCLUSIVE (never proof)',
  classifyDojah({ stage: 'http', status: 404, body: '' }).result === 'INCONCLUSIVE');
check('C12 rule sweep: NO generic non-401 is ever PASS',
  [400, 402, 403, 404, 410, 422, 500, 502, 503].every((s) => classifyDojah({ stage: 'http', status: s, body: '' }).result !== 'PASS'
    && classifyMonnify({ stage: 'http', status: s, body: '' }).result !== 'PASS'));
check('C13 Dojah: 422 -> INCONCLUSIVE with non-401 reason',
  classifyDojah({ stage: 'http', status: 422, body: '' }).result === 'INCONCLUSIVE');

// --- plan: offline guarantees, one attempt, skip reasons ---
{
  let stubCalls = 0;
  const plan = runPlan(parsed, () => { stubCalls++; return { stage: 'http', status: 200, body: JSON.stringify({ valid: true }) }; }, { parseOnly: true });
  const text = plan.lines.join('\n');
  check('T01 plan (parse-only): ZERO stub/network calls, both providers reason=parse-only',
    stubCalls === 0 && plan.stubCalls === 0
    && text.includes('MAP Monnify RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/1')
    && text.includes('MAP Dojah RESULT=INCONCLUSIVE reason=parse-only ATTEMPT=0/1')
    && text.includes('REQUESTS Monnify=0/1 Dojah=0/1'));
  check('T02 plan (parse-only): report carries names/lines only and passes redaction',
    text.includes('PARSED_FIELDS=BANKING_MONNIFY_API_KEY@3,BANKING_MONNIFY_SECRET_KEY@5,BANKING_MONNIFY_CONTRACT_CODE@11,BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER@9,DOJAH_APP_ID@18,DOJAH_SECRET_KEY@23')
    && text.includes('MISSING_FIELDS=BANKING_MONNIFY_CLIENT_SECRET')
    && text.includes('UNKNOWN_LINES=7,27,29')
    && text.includes('DUPLICATE_FIELDS=NONE')
    && text.includes('REDACTION_TEST=PASS')
    && !plan.leak
    && !allFakeValues.some((v) => text.includes(v)));
}
{
  let stubCalls = 0;
  const plan = runPlan(parsed, (prov) => {
    stubCalls++;
    return prov === 'monnify'
      ? { stage: 'http', status: 200, body: JSON.stringify({ requestSuccessful: true, responseBody: { accessToken: 'x' } }) }
      : { stage: 'http', status: 200, body: JSON.stringify({ valid: true }) };
  });
  const text = plan.lines.join('\n');
  check('T03 plan: exactly one attempt per provider, PASS lines with documented reasons',
    stubCalls === 2 && plan.monAttempts === 1 && plan.dojAttempts === 1
    && /MAP Monnify LINE=3->BANKING_MONNIFY_API_KEY LINE=5->BANKING_MONNIFY_SECRET_KEY RESULT=PASS HTTP=200 ATTEMPT=1\/1/.test(text)
    && /MAP Dojah LINE=18->DOJAH_APP_ID LINE=23->DOJAH_SECRET_KEY RESULT=PASS HTTP=200 ATTEMPT=1\/1 reason=documented-shape-valid-flag/.test(text)
    && text.includes('REQUESTS Monnify=1/1 Dojah=1/1')
    && !allFakeValues.some((v) => text.includes(v)));
}
{
  const dp = parseLabelledFile([...FAKE_FILE.slice(0, 11)].join('\n')); // missing Dojah
  let stubCalls = 0;
  const plan = runPlan(dp, () => { stubCalls++; return { stage: 'http', status: 200, body: '{}' }; }, { parseOnly: false });
  const text = plan.lines.join('\n');
  check('T04 plan: missing Dojah pair -> skip with missing-field reason, no call for Dojah',
    stubCalls === 1 // only Monnify attempted (would be), Dojah skipped
    && text.includes('MAP Dojah RESULT=INCONCLUSIVE reason=missing-field:DOJAH_APP_ID,DOJAH_SECRET_KEY ATTEMPT=0/1'));
}
{
  const dupFile = [...FAKE_FILE];
  dupFile.splice(3, 0, 'Api Key: MK_TEST_MIRRORFAKE02');
  const dp = parseLabelledFile(dupFile.join('\n'));
  let stubCalls = 0;
  const plan = runPlan(dp, () => { stubCalls++; return { stage: 'http', status: 200, body: '{}' }; }, {});
  const text = plan.lines.join('\n');
  check('T05 plan: duplicate field -> Monnify skipped (duplicate-field), Dojah still attempted',
    text.includes('MAP Monnify RESULT=INCONCLUSIVE reason=duplicate-field:BANKING_MONNIFY_API_KEY ATTEMPT=0/1')
    && stubCalls === 1 && !text.includes('swapped'));
}
{
  let stubCalls = 0;
  const plan = runPlan(parsed, () => { stubCalls++; return { stage: 'http', status: 429, body: '' }; });
  const text = plan.lines.join('\n');
  check('T06 plan: 429 stop signal halts the run (Dojah not attempted)',
    plan.stopped && stubCalls === 1 && text.includes('RUN_STOPPED reason=rate-limit-or-lockout-signal')
    && text.includes('REQUESTS Monnify=1/1 Dojah=0/1'));
}
{
  const plan = runPlan(parsed, () => { throw new Error('must not be called'); }, { injectLeak: true, parseOnly: true });
  check('R01 redaction failure: output is ONLY the fixed generic message, exit 3',
    plan.exitCode === 3 && plan.lines.length === 1 && plan.lines[0] === 'REDACTION_TEST=FAIL'
    && !plan.lines.join('\n').includes('PARSED_FIELDS'));
  check('R02 redaction failure: no fake value present in that fixed output',
    !allFakeValues.some((v) => plan.lines.join('\n').includes(v)));
}
{
  const plan = runPlan(parsed, () => { throw new Error('must not be called'); }, { parseOnly: true });
  check('R03 clean run prints REDACTION_TEST=PASS and DONE (never a value)',
    plan.lines.includes('REDACTION_TEST=PASS') && plan.lines.includes('DONE no-values-printed'));
}

// --- textual property checks against the ACTUAL committed .ps1 source ---
{
  const fs = require('fs');
  const path = require('path');
  const ps1 = fs.readFileSync(path.join(__dirname, 'arena20-local-credential-validator.ps1'), 'utf8');
  check('S01 script: fixed official sandbox endpoints only (URL literals confined to the two hosts)',
    (ps1.match(/https?:\/\/[^'"\s)]+/g) || []).every((u) => u.startsWith('https://sandbox.monnify.com/') || u.startsWith('https://sandbox.dojah.io/')));
  check('S02 script: verified TLS (no certificate-validation bypass) + MaximumRedirection = 0',
    !/SkipCertificateCheck|ServerCertificateValidationCallback|DangerousAllowAny/.test(ps1)
    && ps1.includes('MaximumRedirection = 0'));
  check('S03 script: one attempt per provider, no swap, fixed redaction failure message',
    ps1.includes('$MAX_PER_PROVIDER = 1') && !ps1.includes('swapped')
    && ps1.includes("Write-Output 'REDACTION_TEST=FAIL'"));
  check('S04 script: whitelist parsing present; Dojah 200 requires boolean valid shape',
    ps1.includes('$WHITELIST') && ps1.includes("'valid'") && ps1.includes('[bool]'));
}

// --- opt-in live transport probe (OFF unless --live; not run by default) ---
(async () => {
  if (!process.argv.includes('--live')) {
    console.log('LIVE: skipped (opt-in only — no provider probes by default)');
    console.log(`SUMMARY failures=${failures}`);
    process.exit(failures === 0 ? 0 : 1);
  }
  const liveAttempt = async (url, opts) => {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000), redirect: 'manual' });
      return { stage: 'http', status: res.status, body: '' };
    } catch {
      return { stage: 'transport', status: 0, body: '' };
    }
  };
  const basic = Buffer.from(`${FAKE_API_KEY}:${FAKE_SECRET}`, 'utf8').toString('base64');
  const m = await liveAttempt('https://sandbox.monnify.com/api/v1/auth/login', {
    method: 'POST', headers: { Authorization: `Basic ${basic}`, Accept: 'application/json' },
  });
  const d = await liveAttempt('https://sandbox.dojah.io/api/v1/messaging/otp/validate?code=1234&reference_id=00000000-0000-0000-0000-000000000000', {
    method: 'GET', headers: { AppId: FAKE_APP_ID, Authorization: FAKE_DJOAH_SECRET, Accept: 'application/json' },
  });
  console.log(`LIVE Monnify: ${classifyMonnify(m).result}`);
  console.log(`LIVE Dojah: ${classifyDojah(d).result}`);
  console.log(`SUMMARY failures=${failures}`);
  process.exit(failures === 0 ? 0 : 1);
})();
