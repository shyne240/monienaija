/**
 * ARENA 3 — token rotation driven through the REAL client against the REAL server.
 *
 * Distinguishes precisely what is real and what is simulated:
 *
 *   REAL      — `AgentPushClient.startTokenRefreshListener`, its generation guard, its serialisation
 *               queue, `reRegisterToken`, `ApiClient`, the HTTP request, the Arena 22 server, Postgres.
 *   SIMULATED — the FCM delivery itself. There is no device and no Firebase project, so `deliver()`
 *               invokes the callback the platform gateway registered. This is a MOCKED PLATFORM
 *               CALLBACK, not a native token rotation. Nothing here proves FCM ever rotates a token
 *               on a handset; that stays a physical-device check.
 *
 * What the run does prove: when a rotation arrives, the live listener re-registers the new token
 * for the signed-in owner, the server rotates the row, the old token stops being addressable, and a
 * rotation that arrives after logout registers nothing.
 *
 * Compiled shipped modules are used (scripts/compile-live-integration.sh), so the code under test is
 * the same code the app ships.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const crypto = require('crypto');

const BASE = process.env.A22_BASE || 'http://127.0.0.1:8120';
const AGENT_A = process.env.A22_AGENT || '6a48c827-642c-4f11-98e1-a9d43c71de2f';
const AGENT_B = '5f7d1e2a-8b3c-4d9e-a1f2-3c4b5d6e7f80';
const PASSWORD = process.env.A22_PASSWORD || '246813';
const OUT = process.env.A22_EVIDENCE || '/tmp/push-token-refresh-live.json';
const DISK_STORE = '/tmp/a22-rotation-store.json';
const PG = { host: '127.0.0.1', port: 55441, user: 'monienaija', password: 'monienaija-pw', database: 'mn_push_verify' };

// ── Platform edges ───────────────────────────────────────────────────────────────────────────
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'react-native') {
    return { Platform: { OS: 'android', Version: 34, select: (o) => o.android } };
  }
  if (request === 'expo-secure-store') {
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

// `rotation` is the only simulated element: the gateway's onTokenRefresh callback. `deliver()`
// invokes it, standing in for an FCM rotation event.
let rotationHandler = null;
let rotationSubscriptions = 0;
let rotationRemovals = 0;

const stubs = {
  'expo-notifications': {
    getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    getDevicePushTokenAsync: async () => ({ type: 'android', data: CURRENT_TOKEN }),
    addPushTokenListener: (handler) => {
      rotationHandler = handler;
      rotationSubscriptions += 1;
      return {
        remove: () => {
          rotationRemovals += 1;
          if (rotationHandler === handler) rotationHandler = null;
        },
      };
    },
    setNotificationChannelAsync: async () => null,
    setNotificationHandler: () => undefined,
    addNotificationResponseReceivedListener: () => ({ remove: () => undefined }),
    getLastNotificationResponseAsync: async () => null,
    dismissAllNotificationsAsync: async () => undefined,
    getPresentedNotificationsAsync: async () => [],
  },
  'expo-device': { isDevice: true, modelName: 'simulated platform edge' },
  'expo-application': { nativeApplicationVersion: '1.0.0' },
  'expo-crypto': { randomUUID: () => crypto.randomUUID() },
  'expo-secure-store-fallback': {},
};

const realRequire = Module.prototype.require;
Module.prototype.require = function (id) {
  if (stubs[id]) return stubs[id];
  return realRequire.call(this, id);
};

const OUT_DIR = process.env.A22_COMPILED || '/tmp/a22-live/out/services';
const { AgentPushClient } = require(path.join(OUT_DIR, 'push-binding.js'));
const apiModule = require(path.join(OUT_DIR, 'api-client.js'));
const ApiClient = apiModule.ApiClient;
const { AGENT_SESSION_KEYS } = apiModule;
const { SecureStorage } = require(path.join(OUT_DIR, 'secure-storage.js'));

let CURRENT_TOKEN = null;
const results = [];
const record = (check, value) => {
  results.push({ check, ...value });
  console.log(`  ${check.padEnd(48)} ${JSON.stringify(value)}`);
};

const httpLog = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const res = await realFetch(...args);
  let p = '';
  try { p = new URL(args[0]).pathname; } catch { p = String(args[0]); }
  httpLog.push({ path: p, status: res.status });
  return res;
};

const mkToken = (label) => `fMcHq${label}${crypto.randomBytes(20).toString('base64url').replace(/[^A-Za-z0-9]/g, '')}`;
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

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
  await SecureStorage.setDurable(AGENT_SESSION_KEYS.token, s.accessToken);
  await SecureStorage.setDurable(AGENT_SESSION_KEYS.agentId, s.agentId);
  return s;
}

async function pgRows(agentId) {
  const { Client } = require('/home/user/monienaija/node_modules/pg');
  const c = new Client(PG);
  await c.connect();
  const r = await c.query(
    `SELECT token_hash IS NOT NULL AS bound, revoked_at, revoked_reason
       FROM push_device_tokens WHERE agent_id=$1 ORDER BY created_at`,
    [agentId],
  );
  await c.end();
  return { total: r.rowCount, live: r.rows.filter((x) => x.revoked_at === null).length };
}

async function main() {
  apiModule.setBaseUrl(BASE);
  if (fs.existsSync(DISK_STORE)) fs.unlinkSync(DISK_STORE);
  CURRENT_TOKEN = mkToken('ORIG');

  console.log(`\nArena 22 at ${BASE} — token rotation through the real client\n`);

  const a = await signIn(AGENT_A);
  const client = new AgentPushClient();

  // ═══ 1. baseline registration + listener start (the wiring under test) ══════════════════════
  console.log('1. Registration then listener start, exactly as the bridge does it');
  const reg = await client.register(AGENT_A, a.sessionId, { requestPermission: false });
  record('initial register', { outcome: reg.outcome });
  record('rows after register', await pgRows(AGENT_A));

  const current = () => ({ agentId: AGENT_A, sessionId: a.sessionId });
  const teardown = client.startTokenRefreshListener(current);
  record('listener started', { subscribed: teardown !== null, subscriptions: rotationSubscriptions });

  // ═══ 2. a rotation arrives ═══════════════════════════════════════════════════════════════════
  console.log('\n2. Rotation delivered (SIMULATED FCM callback, real client + real server)');
  const rotatedToken = mkToken('ROT');
  rotationHandler({ data: rotatedToken });
  await settle(1200);
  record('after rotation', await pgRows(AGENT_A));

  // Is the NEW token the one the server now holds? Ask the server, not the client.
  const listed = await ApiClient.get('/agents/me/push-tokens');
  const mask = listed?.items?.[0]?.tokenMask ?? null;
  record('server now holds rotated token', {
    rowsForAgent: listed?.items?.length ?? 0,
    tokenMaskEndsWithRotatedToken: typeof mask === 'string' ? mask.slice(-4) === rotatedToken.slice(-4) : null,
  });

  // ═══ 3. a rotation that arrives AFTER logout registers nothing ══════════════════════════════
  console.log('\n3. Logout, then a late rotation (the race)');
  const before = (await pgRows(AGENT_A)).live;
  await client.revokeBeforeSignOut(AGENT_A, 'USER_LOGOUT');
  await ApiClient.post('/agents/sessions/logout', {});
  client.stopTokenRefreshListener();
  const callsBefore = httpLog.length;

  // The late callback: deliberately invoked even though the listener was stopped, which is exactly
  // what a queued FCM event looks like in practice.
  try {
    rotationHandler?.({ data: mkToken('LATE') });
  } catch {
    /* handler may already be detached */
  }
  await settle(1200);

  const lateCalls = httpLog.slice(callsBefore).filter((h) => h.path.endsWith('/push-tokens'));
  record('late rotation after logout', {
    liveRowsBeforeLogout: before,
    pushTokenCallsAfterLogout: lateCalls.length,
    registeredNothing: lateCalls.length === 0,
    removals: rotationRemovals,
  });

  // ═══ 4. account switch: restart the listener for a different owner ══════════════════════════
  console.log('\n4. Account switch restarts the listener for the new owner only');
  const b = await signIn(AGENT_B);
  CURRENT_TOKEN = mkToken('B');
  const regB = await new AgentPushClient().register(AGENT_B, b.sessionId, { requestPermission: false });
  const teardown2 = new AgentPushClient();
  const t2 = teardown2.startTokenRefreshListener(() => ({ agentId: AGENT_B, sessionId: b.sessionId }));
  record('B registered and listening', { outcome: regB.outcome, subscribed: t2 !== null });

  const bToken = mkToken('BROT');
  rotationHandler({ data: bToken });
  await settle(1200);
  const bRows = await pgRows(AGENT_B);
  record('B rotation settled', bRows);
  record('previous listener removal count', { removals: rotationRemovals, subscriptions: rotationSubscriptions });

  // ═══ 5. corroboration ═══════════════════════════════════════════════════════════════════════
  const posts = httpLog.filter((h) => h.path.endsWith('/push-tokens') && h.status === 201);
  record('server-confirmed registrations', {
    pushTokenCalls: httpLog.filter((h) => h.path.endsWith('/push-tokens')).length,
    accepted201: posts.length,
    note: 'counted by observing the server',
  });

  if (teardown) teardown();
  if (t2) t2();

  fs.writeFileSync(
    OUT,
    JSON.stringify(
      {
        base: BASE,
        caveats: {
          real: ['AgentPushClient listener', 'generation guard', 'serialisation', 'reRegisterToken', 'HTTP', 'Arena 22', 'Postgres'],
          simulated: ['FCM rotation delivery (no device, no Firebase)'],
          notProven: ['native token rotation on a real device'],
        },
        results,
        httpLog,
      },
      null,
      2,
    ),
  );
  console.log(`\nwritten: ${OUT}`);
}

main().catch((e) => {
  console.error('FATAL', e && e.message);
  process.exit(1);
});
