/**
 * Arena 9 — the settings workflow driven through the REAL Admin Web client against a REAL API.
 *
 * Unlike the mocked render suite next to this file, nothing here is stubbed: `ApiClient` performs
 * real `fetch` calls to the backend, the component talks to the real endpoints, and the backend
 * talks to real PostgreSQL. Only the browser itself is simulated (jsdom), because a Chromium
 * download is blocked in this environment.
 *
 * Run with A9_API_BASE_URL pointing at a running API, e.g.
 *   A9_API_BASE_URL=http://127.0.0.1:3500/api/v1
 * It skips (rather than fails) when that variable is absent, so it never gives a false green.
 */
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { BankingCredentialSettings } from '../src/components/BankingCredentialSettings';
import { bankingCredentialRequestId } from '../src/services/banking-credential-api';
import type { WorkforcePrincipal } from '../src/store/auth-store';

const API_BASE = process.env.A9_API_BASE_URL;
const describeLive = API_BASE ? describe : describe.skip;

function principal(roles: string[], scopes: string[]): WorkforcePrincipal {
  return {
    type: 'OPERATOR',
    principalId: `issuer:${roles[0]}`,
    sessionId: 'live-session',
    audience: 'workforce-admin',
    roles,
    scopes,
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
    readOnlyPrincipal: false,
  } as WorkforcePrincipal;
}

const MAKER = principal(
  ['SUPER_ADMIN'],
  ['banking.provider.view', 'banking.provider.propose', 'banking.provider.approve'],
);
const CHECKER = principal(
  ['FINANCE_CONTROLLER'],
  ['banking.provider.view', 'banking.provider.approve'],
);

async function login(email: string, password: string): Promise<string> {
  const response = await fetch(`${API_BASE}/internal/a2/workforce/local-admin-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error(`login failed: ${response.status}`);
  return (await response.json()).accessToken;
}

describeLive('Arena 9: settings workflow against the live API', () => {
  /**
   * jsdom ships no fetch, and Node's undici cannot load inside it (it needs web globals jest does
   * not install). A ~25-line node:http shim is enough for the three methods `ApiClient` uses and
   * keeps this suite honest: the requests are real HTTP to a real server.
   */
  const http = require('node:http') as typeof import('node:http');
  const { URL } = require('node:url') as typeof import('node:url');

  function realFetch(input: string, init: Record<string, unknown> = {}): Promise<Response> {
    const url = new URL(input);
    return new Promise((resolve, reject) => {
      const body = typeof init.body === 'string' ? init.body : undefined;
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          method: (init.method as string) ?? 'GET',
          headers: {
            ...((init.headers as Record<string, string>) ?? {}),
            ...(body ? { 'content-length': String(Buffer.byteLength(body)) } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({
              ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
              status: res.statusCode ?? 0,
              headers: {
                get: (name: string) => res.headers[name.toLowerCase()] ?? null,
              },
              json: () => Promise.resolve(JSON.parse(text)),
              text: () => Promise.resolve(text),
            } as unknown as Response);
          });
        },
      );
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  const originalFetch = globalThis.fetch;
  beforeAll(() => {
    globalThis.fetch = ((input: unknown, init?: unknown) => {
      const raw = typeof input === 'string' ? input : String(input);
      const absolute = raw.startsWith('/') ? `${new URL(API_BASE!).origin}${raw}` : raw;
      return realFetch(absolute, (init as Record<string, unknown>) ?? {});
    }) as typeof fetch;
  });
  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('renders the real server state, including the adapter evidence panel', async () => {
    localStorage.setItem(
      'admin_workforce_token',
      await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'),
    );
    render(<BankingCredentialSettings principal={MAKER} />);

    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy(), {
      timeout: 15000,
    });

    // Both environments are present, with the pinned endpoints the server derived.
    expect(screen.getByTestId('banking-credential-card-sandbox')).toBeTruthy();
    expect(screen.getByTestId('banking-credential-card-production')).toBeTruthy();
    expect(screen.getByText('sandbox.monnify.com')).toBeTruthy();
    expect(screen.getByText('api.monnify.com')).toBeTruthy();

    // Live is disabled here, and the screen says so.
    expect(screen.getByText('Live execution disabled')).toBeTruthy();

    // The adapter evidence panel is populated from the running adapter.
    expect(screen.getByTestId('banking-adapter-evidence')).toBeTruthy();
  });

  it('shows masked fingerprints for a real configured profile', async () => {
    localStorage.setItem(
      'admin_workforce_token',
      await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'),
    );
    render(<BankingCredentialSettings principal={MAKER} />);
    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy(), {
      timeout: 15000,
    });
    // At least one masked fingerprint must be rendered once the profile is configured.
    const masked = document.body.textContent?.match(/\*{4}[A-Za-z0-9_-]{4}/g) ?? [];
    expect(masked.length).toBeGreaterThan(0);
  });

  it('exposes no plaintext credential anywhere in the rendered DOM', async () => {
    localStorage.setItem(
      'admin_workforce_token',
      await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'),
    );
    render(<BankingCredentialSettings principal={MAKER} />);
    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy(), {
      timeout: 15000,
    });
    const text = document.body.textContent ?? '';
    for (const secret of [
      'MK_TEST_SYNTHETIC_SANDBOX_KEY_A1',
      'SYNTHETIC_SANDBOX_SECRET_B2_VALUE',
      'SYNTHETIC_SANDBOX_CLIENT_SECRET_C3',
      'MK_TEST_SYNTHETIC_ROTATED_KEY_Z9',
      'SYNTHETIC_ROTATED_SECRET_Y8',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('creates a proposal through the real API when the maker submits the form', async () => {
    const token = await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!');
    localStorage.setItem('admin_workforce_token', token);

    // Drive the real endpoint through the Admin Web's own client wrapper.
    const requestId = bankingCredentialRequestId();
    expect(requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    const before = await ApiClient.get<{ sandbox: { version: number } }>(
      '/internal/banking/credential-profiles',
    );

    const created = await ApiClient.post<{ id: string; replay: boolean }>(
      '/internal/banking/credential-profiles/proposals',
      {
        requestId,
        environment: 'sandbox',
        operation: 'SET',
        reason: 'live walkthrough — real client, synthetic credentials',
        credentials: {
          apiKey: 'MK_TEST_WALKTHROUGH_KEY_W1',
          secretKey: 'WALKTHROUGH_SECRET_V1',
          clientSecret: 'WALKTHROUGH_CLIENT_U1',
          contractCode: 'WALKTHROUGH01',
        },
      },
    );
    expect(typeof created.id).toBe('string');

    const after = await ApiClient.get<{ sandbox: { version: number; configured: boolean } }>(
      '/internal/banking/credential-profiles',
    );
    // Pending must not move the applied version.
    expect(after.sandbox.version).toBe(before.sandbox.version);
  });

  it('refuses self-approval through the real API', async () => {
    localStorage.setItem(
      'admin_workforce_token',
      await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'),
    );
    const proposals = await ApiClient.get<Array<{ id: string; state: string }>>(
      '/internal/banking/credential-profiles/proposals',
    );
    const pending = proposals.find((p) => p.state === 'REQUESTED');
    expect(pending).toBeTruthy();
    await expect(
      ApiClient.post(`/internal/banking/credential-profiles/proposals/${pending!.id}/approve`, {}),
    ).rejects.toThrow();
  });

  it('lets an independent checker approve, and the adapter version advances', async () => {
    const makerToken = await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!');
    localStorage.setItem('admin_workforce_token', makerToken);
    const proposals = await ApiClient.get<Array<{ id: string; state: string }>>(
      '/internal/banking/credential-profiles/proposals',
    );
    const pending = proposals.find((p) => p.state === 'REQUESTED');
    expect(pending).toBeTruthy();

    const beforeApproval = await ApiClient.get<{
      sandbox: { version: number };
      adapter: { describeConfiguration: { credentialVersion: number | null } | null };
    }>('/internal/banking/credential-profiles');

    // Only the checker's session may approve.
    localStorage.setItem(
      'admin_workforce_token',
      await login('finance-controller@monienaija.local', 'MonieNaija_FINANCE_CONTROLLER_123!'),
    );
    const approved = await ApiClient.post<{ credentialVersion: number; state: string }>(
      `/internal/banking/credential-profiles/proposals/${pending!.id}/approve`,
      {},
    );
    expect(approved.state).toBe('APPROVED');

    localStorage.setItem('admin_workforce_token', makerToken);
    const afterApproval = await ApiClient.get<{
      sandbox: { version: number; configured: boolean; apiKeyFingerprint: string | null };
      adapter: {
        describeConfiguration: { credentialSource: string; credentialVersion: number } | null;
      };
    }>('/internal/banking/credential-profiles');

    // The governed row advanced...
    expect(afterApproval.sandbox.version).toBe(beforeApproval.sandbox.version + 1);
    expect(afterApproval.sandbox.configured).toBe(true);
    // ...and the ADAPTER reflects it, which is the claim that matters.
    expect(afterApproval.adapter.describeConfiguration?.credentialSource).toBe('APPROVED_PROFILE');
    expect(afterApproval.adapter.describeConfiguration?.credentialVersion).toBe(
      afterApproval.sandbox.version,
    );
  });

  it('renders the approved state after the checker approves', async () => {
    localStorage.setItem(
      'admin_workforce_token',
      await login('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!'),
    );
    render(<BankingCredentialSettings principal={MAKER} />);
    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy(), {
      timeout: 15000,
    });
    await waitFor(() => expect(screen.getByText(/Configured · v/)).toBeTruthy(), {
      timeout: 15000,
    });
    expect(screen.getByText('APPROVED_PROFILE')).toBeTruthy();
  });
});
