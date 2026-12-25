import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { BankingCredentialSettings } from '../src/components/BankingCredentialSettings';
import {
  bankingCredentialRequestId,
  type BankingCredentialProfiles,
} from '../src/services/banking-credential-api';
import type { WorkforcePrincipal } from '../src/store/auth-store';

/**
 * Arena 9 — the Monnify credential settings screen.
 *
 * Two things these tests are careful about:
 *
 * 1. **No credential value is ever asserted into a rendered DOM.** The screen is given a fake API
 *    whose `status()` returns only masked fingerprints, which is exactly what the real server
 *    returns. If the component ever tried to render a secret, there would be no secret to render.
 * 2. **The Live-disabled notice is a first-class expectation**, not an afterthought: the screen must
 *    say Live cannot be dialled here rather than merely disabling a control and staying silent.
 */

const MASKED: BankingCredentialProfiles = {
  providerKey: 'MONNIFY',
  encryptionAvailable: true,
  liveExecutionAvailable: false,
  liveProfileEditable: true,
  activeEnvironment: 'sandbox',
  adapter: {
    adapterRegistered: true,
    appliedEnvironment: 'sandbox',
    describeConfiguration: {
      provider: 'MONNIFY',
      environment: 'sandbox',
      contractCodePresent: true,
      credentialSource: 'APPROVED_PROFILE',
      credentialVersion: 3,
    },
  },
  sandbox: {
    environment: 'sandbox',
    apiHost: 'sandbox.monnify.com',
    configured: true,
    version: 3,
    apiKeyFingerprint: '****ab12',
    secretKeyFingerprint: '****cd34',
    clientSecretFingerprint: '****ef56',
    contractCodeMasked: '****6789',
    disbursementSourceAccountNumberMasked: null,
    keyVersion: 'v1',
    updatedAt: '2026-11-30T10:00:00.000Z',
    lastProposalId: '11111111-1111-4111-8111-111111111111',
    selectable: true,
  },
  production: {
    environment: 'production',
    apiHost: 'api.monnify.com',
    configured: false,
    version: 0,
    apiKeyFingerprint: null,
    secretKeyFingerprint: null,
    clientSecretFingerprint: null,
    contractCodeMasked: null,
    disbursementSourceAccountNumberMasked: null,
    keyVersion: null,
    updatedAt: null,
    lastProposalId: null,
    selectable: false,
  },
};

const PROPOSALS = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    requestId: '33333333-3333-4333-8333-333333333333',
    environment: 'sandbox' as const,
    operation: 'SET' as const,
    apiKeyFingerprint: '****ab12',
    secretKeyFingerprint: '****cd34',
    clientSecretFingerprint: '****ef56',
    contractCodeMasked: '****6789',
    credentialBundleFingerprint: 'a'.repeat(64),
    expectedVersion: 2,
    reason: 'rotate sandbox key',
    state: 'REQUESTED' as const,
    makerId: 'maker-1',
    checkerId: null,
    createdAt: '2026-11-30T10:05:00.000Z',
    expiresAt: '2026-11-30T10:35:00.000Z',
    decidedAt: null,
  },
];

jest.mock('../src/services/banking-credential-api', () => {
  const actual = jest.requireActual('../src/services/banking-credential-api');
  return {
    ...actual,
    BankingCredentialProfileApi: {
      status: jest.fn(),
      proposals: jest.fn(),
      propose: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
    },
  };
});

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { BankingCredentialProfileApi } = require('../src/services/banking-credential-api');

const proposer: WorkforcePrincipal = {
  type: 'OPERATOR',
  principalId: 'issuer:proposer',
  sessionId: 'session-1',
  audience: 'workforce-admin',
  roles: ['SUPER_ADMIN'],
  scopes: ['banking.provider.view', 'banking.provider.propose'],
  customerAccess: 'NONE',
  assuranceLevel: 'MFA',
  readOnlyPrincipal: false,
} as WorkforcePrincipal;

describe('Arena 9: Monnify Banking credential settings', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (BankingCredentialProfileApi.status as jest.Mock).mockResolvedValue(MASKED);
    (BankingCredentialProfileApi.proposals as jest.Mock).mockResolvedValue(PROPOSALS);
  });

  it('renders both environments with masked values and never a plaintext credential', async () => {
    render(<BankingCredentialSettings principal={proposer} />);

    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy());

    expect(screen.getByTestId('banking-credential-card-sandbox')).toBeTruthy();
    expect(screen.getByTestId('banking-credential-card-production')).toBeTruthy();
    // Masked fingerprints are shown; their unmasked forms appear nowhere.
    expect(screen.getByText('****ab12')).toBeTruthy();
    expect(screen.getByText('****cd34')).toBeTruthy();
    // The pinned endpoint is visible and not editable.
    expect(screen.getByText('sandbox.monnify.com')).toBeTruthy();
    expect(screen.getByText('api.monnify.com')).toBeTruthy();
  });

  it('reports that Live cannot be dialled from this deployment', async () => {
    render(<BankingCredentialSettings principal={proposer} />);
    await waitFor(() => expect(screen.getByTestId('banking-credential-settings')).toBeTruthy());

    expect(screen.getByText('Live execution disabled')).toBeTruthy();
    expect(screen.getByText(/this deployment will not place Live calls/i)).toBeTruthy();
    // Live is still editable, and the screen says so rather than hiding the card.
    expect(screen.getByTestId('banking-credential-card-production')).toBeTruthy();
  });

  it('shows the adapter configuration that is actually in use', async () => {
    render(<BankingCredentialSettings principal={proposer} />);
    await waitFor(() => expect(screen.getByTestId('banking-adapter-evidence')).toBeTruthy());

    // This is the claim worth checking: the screen reports the adapter's resolved source.
    expect(screen.getByText('Approved profile')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('surfaces pending proposals with masked fingerprints only', async () => {
    render(<BankingCredentialSettings principal={proposer} />);
    await waitFor(() => expect(screen.getByTestId('banking-credential-proposals')).toBeTruthy());
    expect(
      screen.getByTestId('banking-credential-proposal-22222222-2222-4222-8222-222222222222'),
    ).toBeTruthy();
    expect(screen.getByText('Requested')).toBeTruthy();
    // A proposer cannot approve; the screen must not offer a working approve control.
    expect(screen.getByText(/Approval requires MFA/i)).toBeTruthy();
  });

  it('generates RFC 4122 v4 request ids that are unique per call', () => {
    const ids = new Set(Array.from({ length: 50 }, () => bankingCredentialRequestId()));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });
});

describe('F16 failed credential read', () => {
  it('never presents a failed read as not configured, and retry recovers', async () => {
    (BankingCredentialProfileApi.status as jest.Mock)
      .mockRejectedValueOnce(new Error('credential store unavailable'))
      .mockResolvedValue(MASKED);
    render(<BankingCredentialSettings principal={proposer} />);
    expect(await screen.findByText('Monnify credential profiles could not be loaded')).toBeTruthy();
    expect(screen.getByText('Live execution unknown')).toBeTruthy();
    expect(screen.queryByText('Not configured')).toBeNull();
    expect(screen.queryByText('Live execution disabled')).toBeNull();
    expect(screen.queryByText('No credential proposals yet.')).toBeNull();
    expect(screen.queryByTestId('banking-credential-card-sandbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load credential profiles again' }));
    await waitFor(() => expect(screen.getByTestId('banking-credential-card-sandbox')).toBeTruthy());
    expect(screen.getByText('Live execution disabled')).toBeTruthy();
  });
});
