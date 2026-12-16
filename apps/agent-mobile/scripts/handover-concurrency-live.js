/**
 * ARENA 3 — handover concurrency against the real server.
 *
 * The contract claims: "Concurrent reuse is serialised by the FOR UPDATE above, so exactly one of
 * two racing handovers can win." That claim was untested. This script tests it, and is deliberately
 * built to be able to FAIL: it does not merely check that both requests returned something, it
 * checks the invariant that must hold no matter which one won.
 *
 * The invariant, after N simultaneous handovers presenting the SAME valid secret:
 *
 *   1. EXACTLY ONE request returns 201. The rest must be 409 — the secret is single-use because the
 *      revoking UPDATE nulls `installation_binding_hash` in the same statement that sets
 *      `revoked_at`.
 *   2. EXACTLY ONE live row exists for the installation afterwards. Never two.
 *   3. At most one live row with a VERIFIER exists. A loser must not leave one behind.
 *   4. The winner's row belongs to one of the racing Agents, and that Agent is the only one that is
 *      eligible for the installation.
 *
 * Rounds are repeated because a race that passes once may be a coincidence of scheduling. Each
 * round binds a FRESH installation id so rounds cannot contaminate each other.
 */
const BASE = process.env.A22_BASE || 'http://127.0.0.1:8120';
const { Client } = require('/home/user/monienaija/node_modules/pg');
const crypto = require('crypto');

const A = '6a48c827-642c-4f11-98e1-a9d43c71de2f';
const B = '5f7d1e2a-8b3c-4d9e-a1f2-3c4b5d6e7f80';
const C = '7e8f9a0b-1c2d-4e3f-8a4b-5c6d7e8f9a0b';
const D = '9a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const P = '246813';
const ROUNDS = Number(process.env.A22_ROUNDS || 12);
const AGENTS = [A, B, C, D];
const OUT = process.env.A22_EVIDENCE || '/tmp/handover-concurrency.json';
const PG = { host: '127.0.0.1', port: 55441, user: 'monienaija', password: 'monienaija-pw', database: 'mn_push_verify' };

const b64u = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const tok = () => 'fMcHq' + crypto.randomBytes(24).toString('base64url').replace(/[^A-Za-z0-9]/g, '');

async function call(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  let body = null;
  try { body = await r.json(); } catch { /* empty body is fine */ }
  return { status: r.status, body };
}

async function seed(agentId, label) {
  const pg = new Client(PG);
  await pg.connect();
  await pg.query(`INSERT INTO agents (id,reference,status) VALUES ($1,$2,'ACTIVE') ON CONFLICT (id) DO NOTHING`, [agentId, label]);
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(P, salt, 64);
  const id = crypto.createHash('md5').update(agentId).digest('hex').replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
  // A deterministic id would collide with the partial unique index on an ACTIVE credential per
  // agent (uq_agent_authentication_credentials_active_agent) on a second run. Skip if one exists.
  const existing = await pg.query(
    `SELECT 1 FROM agent_authentication_credentials WHERE agent_id=$1 AND status='ACTIVE'`,
    [agentId],
  );
  if (existing.rowCount === 0) {
    await pg.query(
      `INSERT INTO agent_authentication_credentials
         (id,agent_id,password_hash,hash_algorithm,password_version,password_changed_at,status,
          failed_authentication_count,account_locked,version)
       VALUES ($1,$2,$3,'SCRYPT',1,NOW(),'ACTIVE',0,false,1)`,
      [id, agentId, `scrypt$16384$8$1$${b64u(salt)}$${b64u(hash)}`],
    );
  }
  await pg.end();
}

async function login(agentId) {
  const r = await call('/api/v1/agents/login', { method: 'POST', body: JSON.stringify({ agentId, password: P }) });
  if (r.status !== 200 && r.status !== 201) throw new Error(`login ${agentId.slice(0, 8)} -> ${r.status}`);
  return { h: { Authorization: `Bearer ${r.body.accessToken}` }, sid: r.body.sessionId };
}

const LIVE = `SELECT id, agent_id, installation_binding_hash IS NOT NULL AS has_verifier
                FROM push_device_tokens
               WHERE installation_id = $1 AND revoked_at IS NULL`;

async function run() {
  const results = [];
  const rounds = [];

  for (const a of AGENTS) await seed(a, `AGT-RACE-${a.slice(0, 4)}`);
  const logins = {};
  for (const a of AGENTS) logins[a] = await login(a);

  const pg = new Client(PG);
  await pg.connect();

  let invariantFailures = 0;

  for (let round = 1; round <= ROUNDS; round += 1) {
    const inst = crypto.randomUUID();
    const t = tok();

    // ── Baseline: one Agent establishes the binding legitimately. ──────────────────────────
    // The racing Agents must be DIFFERENT principals than the current owner, otherwise the
    // "same owner" idempotent path handles them and no handover is exercised at all. That
    // distinction is the difference between testing handover and testing a no-op.
    const owner = AGENTS[0];
    const initial = await call('/api/v1/agents/me/push-tokens', {
      method: 'POST',
      headers: logins[owner].h,
      body: JSON.stringify({ installationId: inst, token: t }),
    });
    const secret = initial.body && initial.body.bindingSecretIssued;
    if (initial.status !== 201 || !secret) {
      throw new Error(`round ${round}: baseline registration failed ${initial.status}`);
    }

    // ── The race: three different principals present the SAME secret simultaneously. ────────
    const racers = AGENTS.slice(1);
    const settled = await Promise.all(
      racers.map((agent) =>
        call('/api/v1/agents/me/push-tokens', {
          method: 'POST',
          headers: logins[agent].h,
          body: JSON.stringify({ installationId: inst, token: t, bindingSecret: secret }),
        }).then((r) => ({
          agent: agent.slice(0, 8),
          status: r.status,
          code: r.body && r.body.code,
          // A winner that reports revokedPreviousOwner actually executed the handover branch.
          handover: Boolean(r.body && r.body.revokedPreviousOwner),
        })),
      ),
    );

    const winners = settled.filter((s) => s.status === 201);
    const refused = settled.filter((s) => s.status === 409);
    const other = settled.filter((s) => s.status !== 201 && s.status !== 409);

    const live = await pg.query(LIVE, [inst]);

    // Invariant checks. Each is a way the contract could be violated.
    const checks = {
      exactlyOneWinner: winners.length === 1,
      restRefused409: refused.length === settled.length - 1 && other.length === 0,
      exactlyOneLiveRow: live.rowCount === 1,
      loserLeftNoLiveRow: live.rowCount <= 1,
      winnerOwnsTheLiveRow: live.rowCount === 1 && winners.length === 1 &&
        live.rows[0].agent_id.slice(0, 8) === winners[0].agent,
      liveRowHasSingleVerifier: live.rowCount === 1 && live.rows[0].has_verifier === true,
      // The winner must have evicted a previous owner. Without this the round could pass
      // without the handover branch ever running.
      winnerTookOverFromPreviousOwner: winners.length === 1 && winners[0].handover === true,
    };
    const passed = Object.values(checks).every(Boolean);
    if (!passed) invariantFailures += 1;

    rounds.push({
      round,
      statuses: settled.map((s) => s.status),
      codes: settled.map((s) => s.code),
      handoverConfirmed: settled.filter((s) => s.handover).length,
      winners: winners.length,
      refused: refused.length,
      liveRows: live.rowCount,
      liveOwners: live.rows.map((r) => r.agent_id.slice(0, 8)),
      checks,
      passed,
    });
    console.log(
      `  round ${String(round).padStart(2)}  statuses=${JSON.stringify(settled.map((s) => s.status))} ` +
        `winners=${winners.length} live=${live.rowCount} ${passed ? 'OK' : 'INVARIANT VIOLATED'}`,
    );
  }

  // ── A second scenario: the secret is already dead, so all racers must be refused. ─────────
  const deadInst = crypto.randomUUID();
  const deadTok = tok();
  const dl = await call('/api/v1/agents/me/push-tokens', {
    method: 'POST', headers: logins[A].h,
    body: JSON.stringify({ installationId: deadInst, token: deadTok }),
  });
  const deadSecret = dl.body.bindingSecretIssued;
  // Consume it once, legitimately, so the following race all present a dead secret.
  await call('/api/v1/agents/me/push-tokens', {
    method: 'POST', headers: logins[B].h,
    body: JSON.stringify({ installationId: deadInst, token: deadTok, bindingSecret: deadSecret }),
  });
  const deadRace = await Promise.all(
    [C, D].map((agent) =>
      call('/api/v1/agents/me/push-tokens', {
        method: 'POST', headers: logins[agent].h,
        body: JSON.stringify({ installationId: deadInst, token: deadTok, bindingSecret: deadSecret }),
      }).then((r) => r.status),
    ),
  );
  const deadLive = await pg.query(LIVE, [deadInst]);
  const deadChecks = {
    allRefused: deadRace.every((s) => s === 409),
    destinationUnchanged: deadLive.rowCount === 1 && deadLive.rows[0].agent_id === B,
  };
  console.log(`  dead-secret race  statuses=${JSON.stringify(deadRace)} live=${deadLive.rowCount} ` +
    `${Object.values(deadChecks).every(Boolean) ? 'OK' : 'INVARIANT VIOLATED'}`);

  // ── Summary ───────────────────────────────────────────────────────────────────────────────
  const summary = {
    rounds: ROUNDS,
    roundsPassed: rounds.filter((r) => r.passed).length,
    invariantFailures,
    statusDistribution: rounds.reduce((acc, r) => {
      const key = r.statuses.join(',');
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
    deadSecretRace: { statuses: deadRace, ...deadChecks },
    verdict:
      invariantFailures === 0 && Object.values(deadChecks).every(Boolean)
        ? 'PASS — exactly one winner in every round, never two live rows'
        : 'FAIL — see rounds',
  };
  console.log(`\n  ${summary.verdict}`);
  console.log(`  status distribution: ${JSON.stringify(summary.statusDistribution)}`);

  await pg.end();
  require('fs').writeFileSync(OUT, JSON.stringify({ base: BASE, summary, rounds }, null, 2));
  console.log(`\nwritten: ${OUT}`);
  if (invariantFailures > 0) process.exitCode = 1;
}

run().catch((e) => {
  console.error('FATAL', e && e.message);
  process.exit(1);
});
