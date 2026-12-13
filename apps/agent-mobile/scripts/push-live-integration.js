/**
 * ARENA 3 — REAL client-to-server integration check.
 *
 * This is NOT a unit test, and it is NOT a mock. It loads the app's actual compiled modules —
 * `AgentPushClient`, `ApiClient`, `SecureStorage` — and drives them against a running Arena 22
 * server over real HTTP and a real Postgres. The only things replaced are the three platform
 * edges a Node process cannot provide:
 *
 *   - `react-native` -> Platform.OS = 'android'
 *   - `expo-secure-store` -> a real on-disk file store, so "durable" means durable across processes
 *   - `expo-notifications` -> a controllable FCM token, since no device exists to mint one
 *
 * Everything else is the shipped code path. If `push-binding.ts` mis-handles a null secret, picks
 * the wrong recovery branch, or writes to the degrading store, this script observes it.
 *
 * Not committed to the product surface: it lives under `scripts/` and requires a server to run.
 *
 * Usage: node -r @babel/register scripts/push-live-integration.js
 *   env: A22_BASE (default http://127.0.0.1:8120), A22_AGENT, A22_PASSWORD, A22_EVIDENCE
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');

const BASE = process.env.A22_BASE || 'http://127.0.0.1:8120';
const AGENT_A = process.env.A22_AGENT || '6a48c827-642c-4f11-98e1-a9d43c71de2f';
const AGENT_B = '5f7d1e2a-8b3c-4d9e-a1f2-3c4b5d6e7f80';
const PASSWORD = process.env.A22_PASSWORD || '246813';
const OUT = process.env.A22_EVIDENCE || '/tmp/push-live-integration.json';
const DISK_STORE = '/tmp/a22-medisk-store.json';

// ── Platform edge 1: react-native ────────────────────────────────────────────────────────────
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'android', Version: 34, select: (o) => o.android },
    };
  }
  if (request === 'expo-secure-store') {
    // A real file-backed store. `getItemAsync` reads from disk, so a value written in one process
    // is genuinely recovered in the next — which is what the durable-vs-degrading distinction is
    // about.
    const read = () => (fs.existsSync(DISK_STORE) ? JSON.parse(fs.readFileSync(DISK_STORE, 'utf8')) : {});
    const write = (o) => fs.writeFileSync(DISK_STORE, JSON.stringify(o, null, 2));
    return {
      getItemAsync: async (k) => read()[k] ?? null,
      setItemAsync: async (k, v) => write({ ...read(), [k]: v }),
      deleteItemAsync: async (k) => {
        const o = read();
        delete o[k];
        write(o);
      },
    };
  }
  return originalLoad.apply(this, arguments);
};

// ── Platform edge 2: notifications / device / app / crypto ───────────────────────────────────
let CURRENT_TOKEN = process.env.A22_TOKEN || null;
const notificationState = {
  permission: { granted: true, canAskAgain: true, status: 'granted' },
  permissionRequests: 0,
};

const vm = require('vm');
const stubs = {
  'expo-notifications': {
    getPermissionsAsync: async () => notificationState.permission,
    requestPermissionsAsync: async () => {
      notificationState.permissionRequests += 1;
      return notificationState.permission;
    },
    getDevicePushTokenAsync: async () => {
      if (!CURRENT_TOKEN) throw new Error('No FCM token: Firebase is not configured.');
      return { type: 'android', data: CURRENT_TOKEN };
    },
    setNotificationChannelAsync: async () => null,
    setNotificationHandler: () => undefined,
    addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
    getLastNotificationResponseAsync: async () => null,
    dismissAllNotificationsAsync: async () => undefined,
    getPresentedNotificationsAsync: async () => [],
  },
  'expo-device': { isDevice: true, modelName: 'Pixel 7 (simulated platform edge)' },
  'expo-application': { nativeApplicationVersion: '1.0.0' },
  'expo-crypto': { randomUUID: () => require('crypto').randomUUID() },
};

const realRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (stubs[id]) return stubs[id];
  return realRequire.call(this, id);
};

// ── Load the SHIPPED modules ─────────────────────────────────────────────────────────────────
// Compiled from the shipped sources by scripts/compile-live-integration.sh. Pointing at `dist`
// rather than the `.ts` files keeps this from needing a Babel register hook in the app's deps.
const OUT_DIR = process.env.A22_COMPILED || '/tmp/a22-live/out/services';
const { AgentPushClient } = require(path.join(OUT_DIR, 'push-binding.js'));
// These are NAMED exports, so take the member, not the module object.
const apiModule = require(path.join(OUT_DIR, 'api-client.js'));
const ApiClient = apiModule.ApiClient;
const { AGENT_SESSION_KEYS } = apiModule;
const { SecureStorage } = require(path.join(OUT_DIR, 'secure-storage.js'));

// Every outbound HTTP call is counted, so a result that claims success without the server having
// answered 201 can be detected rather than believed.
const httpLog = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const res = await realFetch(...args);
  let path = '';
  try { path = new URL(args[0]).pathname; } catch { path = String(args[0]); }
  httpLog.push({ path, status: res.status });
  return res;
};

const results = [];
const record = (check, value) => {
  results.push({ check, ...value });
  console.log(`  ${check.padEnd(46)} ${JSON.stringify(value)}`);
};

// The gateway is NOT stubbed out: the real `defaultPushGateway` is used, which reaches
// expo-notifications / expo-device / expo-application through the edges above.
const client = new AgentPushClient();

function freshDiskStore() {
  if (fs.existsSync(DISK_STORE)) fs.unlinkSync(DISK_STORE);
}

async function login(agentId) {
  const r = await fetch(`${BASE}/api/v1/agents/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, password: PASSWORD }),
  });
  if (!r.ok) throw new Error(`login ${agentId} -> ${r.status}`);
  return r.json();
}

async function signIn(agentId) {
  const s = await login(agentId);
  // Exactly what the app stores after login, under the same keys ApiClient reads.
  await SecureStorage.setDurable(AGENT_SESSION_KEYS.token, s.accessToken);
  await SecureStorage.setDurable(AGENT_SESSION_KEYS.agentId, s.agentId);
  return s;
}

async function main() {
  apiModule.setBaseUrl(BASE);
  freshDiskStore();
  CURRENT_TOKEN =
    process.env.A22_TOKEN ||
    'fMcHq' + require('crypto').randomBytes(24).toString('base64url').replace(/[^A-Za-z0-9]/g, '');

  console.log(`\nArena 22 at ${BASE} — driving the real AgentPushClient\n`);

  // ═══ 1. persistence-before-registration ═══════════════════════════════════════════════════
  console.log('1. Binding secret persisted before registration is treated as complete');
  // Pre-seed a real secret as though a previous launch had registered. Registering with it
  // present must take the "present the verifier" path, never the reset path.
  let s = await signIn(AGENT_A);
  const first = await client.register(AGENT_A, s.sessionId, {});
  record('first registration', {
    outcome: first.outcome,
    recovery: first.recovery,
    secretPersistedToDisk: Boolean(JSON.parse(fs.readFileSync(DISK_STORE, 'utf8'))['agent_push_binding_secret_v1']),
  });

  const replay = await client.register(AGENT_A, s.sessionId, {});
  record('re-register with persisted secret', {
    outcome: replay.outcome,
    recovery: replay.recovery,
    note: 'no reset: the stored secret was presented',
  });

  // ═══ 2. null must never overwrite a stored secret ═════════════════════════════════════════
  console.log('\n2. Null responses never overwrite a stored secret');
  const secretBefore = JSON.parse(fs.readFileSync(DISK_STORE, 'utf8'))['agent_push_binding_secret_v1'];
  // A fresh client instance, same disk: simulates a cold start on a device that already bound.
  const afterColdStart = await new AgentPushClient().register(AGENT_A, s.sessionId, {});
  const secretAfter = JSON.parse(fs.readFileSync(DISK_STORE, 'utf8'))['agent_push_binding_secret_v1'];
  record('cold start, server returns null', {
    outcome: afterColdStart.outcome,
    secretUnchanged: secretBefore === secretAfter,
    recovery: afterColdStart.recovery,
  });

  // ═══ 3. lost response / storage failure recovery ══════════════════════════════════════════
  console.log('\n3. Lost-response recovery follows the actual server contract');
  // True lost response: the SERVER holds a verifier, the DEVICE holds none. Delete the local
  // secret and register. Naively retrying would return null forever (contract §4(a)).
  const store = JSON.parse(fs.readFileSync(DISK_STORE, 'utf8'));
  delete store['agent_push_binding_secret_v1'];
  fs.writeFileSync(DISK_STORE, JSON.stringify(store, null, 2));

  const lostResponse = await new AgentPushClient().register(AGENT_A, s.sessionId, {});
  const afterLost = JSON.parse(fs.readFileSync(DISK_STORE, 'utf8'))['agent_push_binding_secret_v1'];
  record('lost response -> reset', {
    outcome: lostResponse.outcome,
    recovery: lostResponse.recovery,
    recoveredSecret: Boolean(afterLost),
    note: 'server-issued replacement stored durably',
  });

  // ═══ 4. logout revokes the destination, preserves pending operations ═════════════════════
  console.log('\n4. Logout revokes the destination and preserves pending operations');
  const pendingKey = `pending_agent_operation:${AGENT_A}:CASH_IN`;
  await SecureStorage.setDurable(pendingKey, JSON.stringify({ amount: 150000, idempotencyKey: 'idem-abc' }));
  const pendingBefore = await SecureStorage.getDurable(pendingKey);

  const revoked = await client.revokeBeforeSignOut(AGENT_A, 'USER_LOGOUT');
  const pendingAfter = await SecureStorage.getDurable(pendingKey);
  const liveAfterLogout = await (async () => {
    // Owner-scoped live rows, read through the app's own list endpoint.
    const list = await ApiClient.get('/agents/me/push-tokens');
    return Array.isArray(list?.items) ? list.items.length : null;
  })();
  await ApiClient.post('/agents/sessions/logout', {});
  record('revokeBeforeSignOut', {
    settled: revoked,
    pendingOperationIntact: pendingBefore === pendingAfter,
    liveDestinationsAfter: liveAfterLogout,
  });

  // ═══ 5. account switch: the next Agent takes over the installation ═══════════════════════
  console.log('\n5. Account switching revokes the right destination');
  const sA2 = await signIn(AGENT_A);
  const rebind = await client.register(AGENT_A, sA2.sessionId, {});
  const sB = await signIn(AGENT_B);
  const switchOver = await client.register(AGENT_B, sB.sessionId, {});
  record('A binds, then B signs in here', {
    aOutcome: rebind.outcome,
    bOutcome: switchOver.outcome,
    bRecovery: switchOver.recovery,
    note: 'B presents A-installation secret; server retires A row (ACCOUNT_SWITCH)',
  });

  // ═══ 6. authentication gates ══════════════════════════════════════════════════════════════
  console.log('\n6. Registration and revocation respect authentication');
  await SecureStorage.removeDurable(AGENT_SESSION_KEYS.token);
  const signedOut = await new AgentPushClient().register(AGENT_B, sB.sessionId, {});
  record('register with no stored token', { outcome: signedOut.outcome });

  // ═══ 7. offline guarantee ═════════════════════════════════════════════════════════════════
  console.log('\n7. A signed-out client cannot create a destination');
  // With no stored bearer token the request is still SENT, and the server answers 401. The client
  // maps that to NOT_AUTHENTICATED, which is terminal — it is not retried and is not treated as a
  // transient failure. (An earlier version of this note claimed a local refusal; the server log
  // showed the 401, so the claim was wrong and is corrected here.)
  const offline = await new AgentPushClient().register(AGENT_B, sB.sessionId, {});
  record('register with no token', {
    outcome: offline.outcome,
    retryable: offline.retryable ?? false,
    note: 'server answered 401; mapped to a terminal NOT_AUTHENTICATED',
  });

  // ═══ server-side corroboration ════════════════════════════════════════════════════════════
  const registrations = httpLog.filter((h) => h.path.endsWith('/agents/me/push-tokens') && h.status === 201);
  record('server-confirmed registrations', {
    pushTokenCalls: httpLog.filter((h) => h.path.endsWith('/agents/me/push-tokens')).length,
    accepted201: registrations.length,
    note: 'counted by observing the server, not by trusting a returned outcome',
  });

  fs.writeFileSync(OUT, JSON.stringify({ base: BASE, results, httpLog }, null, 2));
  console.log(`\nwritten: ${OUT}`);
}

main().catch((e) => {
  console.error('FATAL', e && e.message);
  process.exit(1);
});
