#!/usr/bin/env node
/**
 * arena20-s1-outbound-guard.cjs — Arena session 3be49e6b, S1 test-only outbound budget.
 *
 * Loaded ONLY as a Node preload (`node -r .../arena20-s1-outbound-guard.cjs ...`) by
 * arena20-s1-run-wrapper.cjs. It is never imported by application code, so production
 * behavior is unchanged.
 *
 * Policy — every refusal throws SYNCHRONOUSLY, before any DNS query, socket, or byte:
 *   1. Exactly ONE approved provider dispatch is permitted for the whole process:
 *        HTTPS GET sandbox.dojah.io:443  path starts with
 *        `/api/v1/kyc/bvn?bvn=22222222222` followed by `&` or end-of-string
 *      (the sanctioned Dojah sandbox BVN Validate operation with the official synthetic BVN).
 *   2. Loopback traffic (127.0.0.0/8, ::1, localhost) is always allowed — the harness's
 *      internal API calls and fund sidecar are loopback and are not provider dispatches.
 *   3. DNS: one lookup of sandbox.dojah.io (the approved dispatch's own pinning lookup);
 *      loopback names allowed; every other external lookup refused.
 *   4. Direct net/tls connections: loopback allowed; sandbox.dojah.io:443 allowed only while
 *      a one-shot socket grant from the approved https.request is outstanding; all other
 *      external destinations refused.
 *   5. Plain HTTP to any non-loopback host is refused.
 *   6. TLS options are passed through IDENTICALLY — certificate verification is never
 *      weakened (no option is added, removed, or rewritten).
 *
 * Offline proof: scripts/arena20-s1-offline-tests.cjs (mocked transports, zero network).
 */
'use strict';

const APPROVED_HOST = 'sandbox.dojah.io';
const APPROVED_PORT = 443;
const APPROVED_METHOD = 'GET';
const APPROVED_PATH_PREFIX = '/api/v1/kyc/bvn?bvn=22222222222';

function refusal(code, message) {
  const error = new Error(`S1-OUTBOUND-${code}: ${message}`);
  error.code = `S1_OUTBOUND_${code}`;
  return error;
}

function isLoopbackHost(host) {
  if (typeof host !== 'string' || host.length === 0) return false;
  const normalized = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (normalized === 'localhost' || normalized === '::1') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized)) return true;
  return false;
}

function isIpLiteral(host) {
  return typeof host === 'string' && (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':'));
}

/** Normalize http/https request argument shapes to {hostname, port, path, method}. */
function normalizeRequestArgs(args, defaultPort) {
  let options = args[0];
  if (typeof options === 'string' || options instanceof URL) {
    const url = new URL(String(options));
    options = {
      hostname: url.hostname,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: args[1] && typeof args[1] === 'object' ? args[1].method : undefined,
    };
  }
  if (!options || typeof options !== 'object') return null;
  const hostname = String(options.hostname || options.host || '').replace(/^\[|\]$/g, '');
  const port = options.port ? Number(options.port) : defaultPort;
  const path = typeof options.path === 'string' && options.path.length > 0 ? options.path : '/';
  const method = String(options.method || 'GET').toUpperCase();
  return { hostname, port, path, method, options };
}

function classifyDispatch(target) {
  if (!target || !target.hostname) return { allow: false, reason: 'no-host' };
  if (isLoopbackHost(target.hostname)) return { allow: true, loopback: true };
  const approved =
    target.hostname === APPROVED_HOST &&
    target.port === APPROVED_PORT &&
    target.method === APPROVED_METHOD &&
    (target.path === APPROVED_PATH_PREFIX ||
      (target.path.startsWith(APPROVED_PATH_PREFIX) &&
        (target.path[APPROVED_PATH_PREFIX.length] === '&' ||
          target.path[APPROVED_PATH_PREFIX.length] === undefined)));
  if (approved) return { allow: true, approved: true };
  return { allow: false, reason: `${target.method} ${target.hostname}:${target.port}${target.path}` };
}

/**
 * Build (but do not install) a guard over the given module-like objects.
 * `deps` = { http, https, net, tls, dns } — tests inject mocks; the preload injects the
 * real Node modules.
 */
function createS1OutboundGuard(deps) {
  const { http, https, net, tls, dns } = deps;
  const state = {
    approvedDispatches: 0,
    approvedDnsLookups: 0,
    socketGrants: [],
    refused: 0,
    allowed: { loopback: 0, approved: 0, dns: 0, socket: 0 },
  };

  const grantSocket = () => {
    state.socketGrants.push(`${APPROVED_HOST}:${APPROVED_PORT}`);
  };
  const consumeSocketGrant = (host, port) => {
    const key = `${host}:${port}`;
    const index = state.socketGrants.indexOf(key);
    if (index === -1) return false;
    state.socketGrants.splice(index, 1);
    return true;
  };

  const wrapRequest = (original, moduleLabel, defaultPort) =>
    function guardedRequest(...args) {
      const target = normalizeRequestArgs(args, defaultPort);
      const verdict = classifyDispatch(target);
      if (!verdict.allow) {
        state.refused += 1;
        throw refusal('REFUSED', `request blocked before transmission (${verdict.reason})`);
      }
      if (verdict.approved) {
        if (state.approvedDispatches >= 1) {
          state.refused += 1;
          throw refusal(
            'BUDGET',
            'second provider dispatch refused before transmission (budget = 1)',
          );
        }
        state.approvedDispatches += 1;
        state.allowed.approved += 1;
        grantSocket();
      } else {
        state.allowed.loopback += 1;
      }
      // Options are forwarded untouched: TLS verification settings are never modified.
      return original.apply(this, args);
    };

  const wrapDnsLookup = (original) =>
    function guardedLookup(hostname, ...rest) {
      const host = typeof hostname === 'string' ? hostname.replace(/^\[|\]$/g, '') : '';
      if (isLoopbackHost(host) || isIpLiteral(host)) {
        state.allowed.dns += 1;
        return original.call(this, hostname, ...rest);
      }
      if (host === APPROVED_HOST) {
        if (state.approvedDnsLookups >= 1) {
          state.refused += 1;
          throw refusal('BUDGET', 'second DNS lookup of the provider host refused');
        }
        state.approvedDnsLookups += 1;
        state.allowed.dns += 1;
        return original.call(this, hostname, ...rest);
      }
      state.refused += 1;
      throw refusal('REFUSED', `DNS lookup blocked before transmission (${host || 'no-host'})`);
    };

  const wrapConnect = (original, moduleLabel) =>
    function guardedConnect(...args) {
      let host;
      let port;
      const first = args[0];
      if (typeof first === 'object' && first !== null) {
        host = String(first.host || first.hostname || '').replace(/^\[|\]$/g, '');
        port = first.port !== undefined && first.port !== null ? Number(first.port) : undefined;
      } else {
        port = Number(first);
        host = typeof args[1] === 'string' ? String(args[1]).replace(/^\[|\]$/g, '') : '';
      }
      if (isLoopbackHost(host)) {
        state.allowed.loopback += 1;
        return original.apply(this, args);
      }
      if (
        host === APPROVED_HOST &&
        (port === undefined || port === APPROVED_PORT) &&
        consumeSocketGrant(host, APPROVED_PORT)
      ) {
        state.allowed.socket += 1;
        return original.apply(this, args);
      }
      state.refused += 1;
      throw refusal(
        'REFUSED',
        `${moduleLabel} connection blocked before transmission (${host}:${port ?? 'default'})`,
      );
    };

  const originals = {
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
    netConnect: net.connect,
    netCreateConnection: net.createConnection,
    tlsConnect: tls.connect,
    dnsLookup: dns.lookup,
    dnsPromisesLookup: dns.promises && dns.promises.lookup,
  };

  const installed = [];
  const patch = (target, key, replacement) => {
    if (!target || typeof target[key] !== 'function') return;
    const original = target[key];
    const wrapped = replacement(original);
    try {
      target[key] = wrapped;
      installed.push({ target, key, original });
    } catch {
      /* non-writable export: skip (documented in tests) */
    }
  };

  const install = () => {
    patch(http, 'request', (o) => wrapRequest(o, 'http', 80));
    patch(http, 'get', (o) => wrapRequest(o, 'http', 80));
    patch(https, 'request', (o) => wrapRequest(o, 'https', 443));
    patch(https, 'get', (o) => wrapRequest(o, 'https', 443));
    patch(net, 'connect', (o) => wrapConnect(o, 'net.connect'));
    patch(net, 'createConnection', (o) => wrapConnect(o, 'net.createConnection'));
    patch(tls, 'connect', (o) => wrapConnect(o, 'tls.connect'));
    patch(dns, 'lookup', (o) => wrapDnsLookup(o));
    if (dns.promises) patch(dns.promises, 'lookup', (o) => wrapDnsLookup(o));
    return uninstall;
  };

  const uninstall = () => {
    while (installed.length > 0) {
      const { target, key, original } = installed.pop();
      try {
        target[key] = original;
      } catch {
        /* ignore */
      }
    }
  };

  return { install, uninstall, state, originals };
}

module.exports = {
  createS1OutboundGuard,
  isLoopbackHost,
  classifyDispatch,
  APPROVED_HOST,
  APPROVED_PORT,
  APPROVED_METHOD,
  APPROVED_PATH_PREFIX,
};

// Preload behavior: install onto the real Node modules unless tests opt out first.
if (process.env.S1_OUTBOUND_GUARD_NO_INSTALL !== '1') {
  const guard = createS1OutboundGuard({
    http: require('node:http'),
    https: require('node:https'),
    net: require('node:net'),
    tls: require('node:tls'),
    dns: require('node:dns'),
  });
  guard.install();
  module.exports.guard = guard;
}
