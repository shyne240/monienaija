import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { ApiClient, ApiError } from '../src/services/api-client';
import {
  sanitizeProviderStatusForDisplay,
  validateProviderConfigProposalDraft,
  type ProposeProviderConfigPayload,
  type ProviderConfigProposal,
  type ProviderConfigurationOverview,
} from '../src/services/notification-domain';
import { NotificationManagementApi } from '../src/services/notification-management-api';
import { NotificationManagementScreen } from '../src/screens/authenticated/NotificationManagementScreen';
import { useAuthStore, WorkforcePrincipal } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => {
  class MockApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiClient: {
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      put: jest.fn(),
      delete: jest.fn(),
    },
    ApiError: MockApiError,
  };
});

function seedPrincipal(options: {
  principalId: string;
  roles: string[];
  scopes: string[];
  assuranceLevel?: 'MFA' | 'PASSWORD';
  type?: WorkforcePrincipal['type'];
}) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'test-workforce-token',
    sessionId: 'test-workforce-session',
    error: null,
    principal: {
      type: options.type ?? 'OPERATOR',
      principalId: options.principalId,
      sessionId: 'test-workforce-session',
      audience: 'workforce-admin',
      roles: options.roles,
      scopes: options.scopes,
      customerAccess: 'NONE',
      assuranceLevel: options.assuranceLevel ?? 'MFA',
    },
  });
}

function makeOverviewFixture(
  overrides: Partial<ProviderConfigurationOverview> = {},
): ProviderConfigurationOverview {
  return {
    encryption: {
      available: true,
      mode: 'KEYRING_JSON',
      activeKeyVersion: 'v1',
      keyVersions: ['v1'],
    },
    worker: {
      enabled: true,
      pollIntervalMs: 5000,
      batchSize: 10,
      smsRetryMaxAttempts: 3,
      smsRetryBaseDelaySeconds: 60,
    },
    contracts: {
      robase: {
        verifiedEndpoint: 'POST /v1/sms/send',
        senderIdBehaviour:
          'Robase binds sender identity to the authenticated workspace/account; stored as governed metadata.',
        verificationBehaviour:
          'Cryptographic + contract validation; test-send sets DELIVERY_TESTED.',
      },
      brevo: {
        verifiedEndpoint: 'POST /v3/smtp/email',
        verifyEndpoints: ['GET /v3/account', 'GET /v3/senders'],
        domainAuthRequirements: [
          'SPF: publish include:spf.brevo.com on sender domain TXT record.',
          'DKIM: publish Brevo DKIM TXT/CNAME selectors and verify in Brevo dashboard.',
          'DMARC: publish _dmarc.<domain> TXT policy (v=DMARC1; p=quarantine or reject).',
        ],
      },
    },
    sms: {
      channel: 'SMS',
      source: 'ENVIRONMENT',
      provider: 'console',
      enabled: true,
      lifecycleState: 'CONSOLE_ONLY',
      gates: {
        configured: false,
        verified: false,
        enabled: false,
        deliveryTested: false,
        productionReady: false,
      },
      baseUrl: null,
      requestTimeoutMs: 10000,
      senderId: null,
      senderIdNote:
        'Robase binds sender identity to the authenticated workspace/account; stored as governed metadata.',
      fromEmail: null,
      fromName: null,
      replyToEmail: null,
      credentialSource: 'NONE',
      hasStoredCredential: false,
      keyFingerprint: null,
      encryptionKeyVersion: null,
      encryptionKeyAvailable: true,
      misconfigurationCode: null,
      domainAuthentication: null,
      verification: {
        verifiedAt: null,
        verifiedBy: null,
        verificationMethod: null,
        lastVerificationError: null,
      },
      lastTest: {
        status: null,
        destinationMasked: null,
        providerRef: null,
        errorCode: null,
        testedAt: null,
        deliveryTestedAt: null,
        deliveryTestedBy: null,
      },
      version: 0,
      updatedBy: null,
      approvedBy: null,
      updatedAt: null,
    },
    email: {
      channel: 'EMAIL',
      source: 'DATABASE',
      provider: 'brevo',
      enabled: true,
      lifecycleState: 'PRODUCTION_READY',
      gates: {
        configured: true,
        verified: true,
        enabled: true,
        deliveryTested: true,
        productionReady: true,
      },
      baseUrl: 'https://api.brevo.com',
      requestTimeoutMs: 10000,
      senderId: null,
      senderIdNote: null,
      fromEmail: 'notifications@monienaija.ng',
      fromName: 'MonieNaija',
      replyToEmail: 'support@monienaija.ng',
      credentialSource: 'ENCRYPTED_DB',
      hasStoredCredential: true,
      keyFingerprint: '****XyZ9',
      encryptionKeyVersion: 'v1',
      encryptionKeyAvailable: true,
      misconfigurationCode: null,
      domainAuthentication: {
        spfConfigured: true,
        dkimConfigured: true,
        dmarcConfigured: true,
        allConfigured: true,
      },
      verification: {
        verifiedAt: '2026-10-28T09:50:00.000Z',
        verifiedBy: 'issuer:ops-1',
        verificationMethod: 'BREVO_ACCOUNT_AND_SENDER_API',
        lastVerificationError: null,
      },
      lastTest: {
        status: 'SENT',
        destinationMasked: 'op***@monienaija.ng',
        providerRef: '<brevo-1@smtp-relay.mailin.fr>',
        errorCode: null,
        testedAt: '2026-10-28T09:55:00.000Z',
        deliveryTestedAt: '2026-10-28T09:55:00.000Z',
        deliveryTestedBy: 'issuer:ops-1',
      },
      version: 2,
      updatedBy: 'issuer:fc-checker-1',
      approvedBy: 'issuer:fc-checker-1',
      updatedAt: '2026-10-28T09:55:00.000Z',
    },
    ...overrides,
  };
}

function wireStandardBackendMocks(
  overview: ProviderConfigurationOverview,
  proposals: ProviderConfigProposal[],
) {
  (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
    if (endpoint === '/internal/notifications/provider-config') {
      return Promise.resolve(overview);
    }
    if (endpoint.startsWith('/internal/notifications/provider-config/proposals')) {
      return Promise.resolve({ data: proposals });
    }
    if (endpoint === '/internal/notifications/provider-status') {
      return Promise.resolve({
        projectionScope: 'FULL',
        channels: ['SMS', 'PUSH', 'EMAIL'],
        sms: {
          provider: overview.sms.provider,
          deliveryTested: overview.sms.gates.deliveryTested,
          configured: overview.sms.gates.configured,
          enabled: overview.sms.enabled,
          lifecycleState: overview.sms.lifecycleState,
          gates: overview.sms.gates,
          keyFingerprint: overview.sms.keyFingerprint,
          senderId: overview.sms.senderId,
        },
        email: {
          provider: overview.email.provider,
          deliveryTested: overview.email.gates.deliveryTested,
          configured: overview.email.gates.configured,
          enabled: overview.email.enabled,
          lifecycleState: overview.email.lifecycleState,
          gates: overview.email.gates,
          keyFingerprint: overview.email.keyFingerprint,
          from: overview.email.fromEmail,
          fromName: overview.email.fromName,
          domainAuthentication: overview.email.domainAuthentication,
        },
        worker: {
          ...overview.worker,
          retryMaxAttempts: overview.worker.smsRetryMaxAttempts,
          retryBaseDelaySeconds: overview.worker.smsRetryBaseDelaySeconds,
        },
        rateLimit: { maxPerHour: 5 },
      });
    }
    if (endpoint.startsWith('/internal/notifications/events')) {
      return Promise.resolve([]);
    }
    if (endpoint.startsWith('/internal/notifications/templates')) {
      return Promise.resolve([]);
    }
    if (endpoint.startsWith('/internal/notifications/change-requests')) {
      return Promise.resolve([]);
    }
    if (endpoint.startsWith('/internal/notifications/deliveries')) {
      return Promise.resolve({ data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } });
    }
    if (endpoint.startsWith('/internal/diagnostics')) {
      return Promise.reject(new ApiError('Not Found', 404));
    }
    if (endpoint.startsWith('/internal/audit')) {
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  });
}

describe('Governed SMS (Robase) & Email (Brevo) Provider Configuration Workspace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => jest.restoreAllMocks());

  it('does not present stale configuration or a failed proposals read as current data', async () => {
    seedPrincipal({
      principalId: 'issuer:synthetic',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'notification.view_deliveries',
        'notification.provider.view',
        'notification.provider.configure',
      ],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    const original = (ApiClient.get as jest.Mock).getMockImplementation()!;
    const view = render(<NotificationManagementScreen />);
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    fireEvent.click(view.getByTestId('notif-tab-providerConfig'));
    await view.findByTestId('provider-config-workspace');
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) =>
      endpoint === '/internal/notifications/provider-config'
        ? Promise.reject(new ApiError('Synthetic outage', 503))
        : original(endpoint),
    );
    fireEvent.click(view.getByTestId('refresh-provider-config-btn'));
    expect((await view.findByTestId('provider-config-error')).textContent).toContain(
      'Previously loaded configuration is not current',
    );
    expect(view.queryByTestId('provider-config-workspace')).toBeNull();
    expect(view.queryByTestId('submit-sms-proposal-btn')).toBeNull();
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) =>
      endpoint.startsWith('/internal/notifications/provider-config/proposals')
        ? Promise.resolve({ unexpected: true })
        : original(endpoint),
    );
    fireEvent.click(view.getByRole('button', { name: "Try again" }));
    expect((await view.findByText(/The requests could not be loaded:/i)).textContent).toContain(
      'Invalid provider proposals response',
    );
    expect(view.queryByText('No provider configuration proposals submitted yet.')).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('reports blocked provider proposals without claiming the queue is empty', async () => {
    seedPrincipal({
      principalId: 'issuer:synthetic',
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.view_deliveries', 'notification.provider.view'],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    const original = (ApiClient.get as jest.Mock).getMockImplementation()!;
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) =>
      endpoint.startsWith('/internal/notifications/provider-config/proposals')
        ? Promise.reject(new ApiError('Unavailable', 404))
        : original(endpoint),
    );
    const view = render(<NotificationManagementScreen />);
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    fireEvent.click(view.getByTestId('notif-tab-providerConfig'));
    await view.findByText(/The requests could not be loaded:/i);
    expect(view.queryByText('No provider configuration proposals submitted yet.')).toBeNull();
  });

  it('1. preserves all 8 existing Notification Management tabs alongside Tab 9 (Provider Configuration) and renders truthful readiness states & SPF/DKIM/DMARC guidance', async () => {
    seedPrincipal({
      principalId: 'issuer:super-admin-1',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'notification.view_deliveries',
        'notification.provider.view',
        'notification.provider.configure',
        'notification.test_send',
      ],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);

    const view = render(<NotificationManagementScreen />);

    // Approved N01 top-level hierarchy (8 sections); Provider configuration and the test-send
    // are reached through the Providers and Send message sub-navigation.
    for (const tabKey of [
      'overview',
      'events',
      'smsTemplates',
      'emailTemplates',
      'approvals',
      'providers',
      'deliveries',
      'sendMessage',
    ]) {
      expect(view.getByTestId(`notif-tab-${tabKey}`)).toBeTruthy();
    }
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    expect(view.getByTestId('notif-tab-providerConfig')).toBeTruthy();
    fireEvent.click(view.getByTestId('notif-tab-sendMessage'));
    expect(view.getByTestId('notif-tab-testSend')).toBeTruthy();
    expect(view.getByTestId('notif-tab-audiences')).toBeTruthy();
    fireEvent.click(view.getByTestId('notif-tab-overview'));

    // Open Tab 6 -> click quick jump to Tab 9
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    const jumpBtn = await view.findByTestId('jump-to-provider-config-btn');
    fireEvent.click(jumpBtn);

    const workspace = await view.findByTestId('provider-config-workspace');
    expect(workspace).toBeTruthy();
    expect(
      view.getByTestId('provider-encryption-banner').textContent?.includes('KEYRING_JSON'),
    ).toBe(true);

    // Truthful badges: SMS is CONSOLE_ONLY, Email is PRODUCTION_READY with ****XyZ9 fingerprint
    expect(view.getByTestId('sms-lifecycle-badge').textContent?.includes('CONSOLE_ONLY')).toBe(
      true,
    );
    expect(
      view.getByTestId('email-lifecycle-badge').textContent?.includes('PRODUCTION_READY'),
    ).toBe(true);
    expect(view.getByTestId('email-provider-config-panel').textContent?.includes('****XyZ9')).toBe(
      true,
    );
    expect(
      view.getByTestId('email-domain-auth-guidance').textContent?.includes('include:spf.brevo.com'),
    ).toBe(true);
  });

  it('2. validates Brevo xsmtpsib- vs xkeysib- keys, submits write-only credentials, immediately wipes password input, and never writes secrets to browser storage', async () => {
    seedPrincipal({
      principalId: 'issuer:super-admin-1',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'notification.view_deliveries',
        'notification.provider.view',
        'notification.provider.configure',
      ],
    });

    const proposals: ProviderConfigProposal[] = [];
    wireStandardBackendMocks(makeOverviewFixture(), proposals);

    const sampleBrevoKey = 'xkeysib-' + 'a1b2c3d4e5f60718'.repeat(4) + '-Live9';
    let postedBody: Record<string, unknown> | null = null;
    (ApiClient.post as jest.Mock).mockImplementation(
      (endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === '/internal/notifications/provider-config/proposals') {
          postedBody = body;
          const created: ProviderConfigProposal = {
            id: 'prop-email-1',
            channel: 'EMAIL',
            expectedVersion: 2,
            proposedProvider: 'brevo',
            proposedEnabled: true,
            proposedBaseUrl: 'https://api.brevo.com',
            proposedRequestTimeoutMs: 10000,
            proposedSenderId: null,
            proposedFromEmail: 'notifications@monienaija.ng',
            proposedFromName: 'MonieNaija',
            proposedReplyToEmail: 'support@monienaija.ng',
            credentialAction: 'SET_ENCRYPTED',
            proposedEncryptionKeyVersion: 'v1',
            proposedKeyFingerprint: '****ive9',
            proposedDomainAuthentication: {
              spfConfigured: true,
              dkimConfigured: true,
              dmarcConfigured: true,
            },
            reason: String(body.reason),
            status: 'REQUESTED',
            proposerPrincipalId: 'issuer:super-admin-1',
            approvalId: 'appr-1',
            actionFingerprint: 'fp-1',
            decidedBy: null,
            decidedAt: null,
            decisionReason: null,
            activatedBy: null,
            activatedAt: null,
            resultingVersion: null,
            createdAt: '2026-10-28T10:05:00.000Z',
            updatedAt: '2026-10-28T10:05:00.000Z',
          };
          proposals.unshift(created);
          return Promise.resolve(created);
        }
        return Promise.resolve({});
      },
    );

    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');

    // Switch Email credential action to SET_ENCRYPTED and enter an invalid xsmtpsib- SMTP key
    fireEvent.change(view.getByTestId('email-credential-action-select'), {
      target: { value: 'SET_ENCRYPTED' },
    });
    const keyInput = (await view.findByTestId('email-api-key-input')) as HTMLInputElement;
    expect(keyInput.type).toBe('password');

    fireEvent.change(keyInput, {
      target: { value: 'xsmtpsib-1234567890abcdef1234567890abcdef' },
    });
    fireEvent.change(view.getByTestId('email-reason-input'), {
      target: { value: 'Rotate Brevo transactional email API key' },
    });
    fireEvent.click(view.getByTestId('submit-email-proposal-btn'));

    const errBanner = await view.findByTestId('email-form-errors');
    expect(errBanner.textContent?.includes('xkeysib-')).toBe(true);
    expect(postedBody).toBeNull();

    // Now enter a valid Brevo REST API key (xkeysib-...) and submit
    fireEvent.change(keyInput, { target: { value: sampleBrevoKey } });
    await act(async () => {
      fireEvent.click(view.getByTestId('submit-email-proposal-btn'));
    });

    await waitFor(() => {
      expect(postedBody).not.toBeNull();
    });
    expect(postedBody!['apiKey']).toBe(sampleBrevoKey);

    // Password field wiped immediately on submit & secret NEVER written to browser storage or DOM
    expect(
      (view.queryByTestId('email-api-key-input') as HTMLInputElement | null)?.value ?? '',
    ).toBe('');
    expect(JSON.stringify(window.localStorage)).not.toContain(sampleBrevoKey);
    expect(JSON.stringify(window.sessionStorage)).not.toContain(sampleBrevoKey);
    expect(view.container.textContent?.includes(sampleBrevoKey)).toBe(false);

    // Maker sees Self-Approval Prohibited badge on their own REQUESTED proposal
    const selfBlock = await view.findByTestId('self-approval-blocked-prop-email-1');
    expect(selfBlock.textContent?.includes('Self-Approval Prohibited')).toBe(true);
  });

  it('3. enforces independent checker approval & activation for FINANCE_CONTROLLER', async () => {
    const requestedProposal: ProviderConfigProposal = {
      id: 'prop-sms-1',
      channel: 'SMS',
      expectedVersion: 0,
      proposedProvider: 'robase',
      proposedEnabled: true,
      proposedBaseUrl: 'https://api.robase.dev',
      proposedRequestTimeoutMs: 10000,
      proposedSenderId: 'MonieNaija',
      proposedFromEmail: null,
      proposedFromName: null,
      proposedReplyToEmail: null,
      credentialAction: 'SET_ENCRYPTED',
      proposedEncryptionKeyVersion: 'v1',
      proposedKeyFingerprint: '****7081',
      proposedDomainAuthentication: {
        spfConfigured: false,
        dkimConfigured: false,
        dmarcConfigured: false,
      },
      reason: 'Configure Robase SMS live workspace credential',
      status: 'REQUESTED',
      proposerPrincipalId: 'issuer:super-admin-1',
      approvalId: 'appr-sms-1',
      actionFingerprint: 'fp-sms-1',
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      activatedBy: null,
      activatedAt: null,
      resultingVersion: null,
      createdAt: '2026-10-28T10:10:00.000Z',
      updatedAt: '2026-10-28T10:10:00.000Z',
    };

    const proposals = [requestedProposal];
    const overview = makeOverviewFixture();
    wireStandardBackendMocks(overview, proposals);

    (ApiClient.post as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint === '/internal/notifications/provider-config/proposals/prop-sms-1/approve') {
        proposals[0] = {
          ...proposals[0]!,
          status: 'APPROVED',
          decidedBy: 'issuer:fc-checker-2',
          decidedAt: '2026-10-28T10:12:00.000Z',
        };
        return Promise.resolve(proposals[0]);
      }
      if (endpoint === '/internal/notifications/provider-config/proposals/prop-sms-1/activate') {
        proposals[0] = {
          ...proposals[0]!,
          status: 'ACTIVATED',
          activatedBy: 'issuer:fc-checker-2',
          activatedAt: '2026-10-28T10:13:00.000Z',
          resultingVersion: 1,
        };
        overview.sms = {
          ...overview.sms,
          source: 'DATABASE',
          provider: 'robase',
          enabled: true,
          lifecycleState: 'ENABLED',
          gates: {
            configured: true,
            verified: false,
            enabled: true,
            deliveryTested: false,
            productionReady: false,
          },
          baseUrl: 'https://api.robase.dev',
          senderId: 'MonieNaija',
          credentialSource: 'ENCRYPTED_DB',
          hasStoredCredential: true,
          keyFingerprint: '****7081',
          encryptionKeyVersion: 'v1',
          version: 1,
        };
        return Promise.resolve({ proposal: proposals[0], configuration: overview.sms });
      }
      return Promise.resolve({});
    });

    // Independent FINANCE_CONTROLLER (checker) approves and activates
    seedPrincipal({
      principalId: 'issuer:fc-checker-2',
      roles: ['FINANCE_CONTROLLER'],
      scopes: [
        'notification.view_deliveries',
        'notification.provider.view',
        'notification.provider.configure',
      ],
    });

    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    const approveBtn = await view.findByTestId('approve-provider-proposal-prop-sms-1');
    await act(async () => {
      fireEvent.click(approveBtn);
    });

    const activateBtn = await view.findByTestId('activate-provider-proposal-prop-sms-1');
    await act(async () => {
      fireEvent.click(activateBtn);
    });

    await waitFor(() => {
      expect(view.getByTestId('sms-lifecycle-badge').textContent?.includes("on")).toBe(true);
    });
  });

  it('4. sanitizeProviderStatusForDisplay strips raw robe_, xkeysib-, xsmtpsib-, re_, and MNNPS1: envelopes aggressively', () => {
    const dirty = {
      sms: {
        provider: 'robase',
        apiKey: 'robe_secret_should_vanish',
        strayNote: 'robe_1234567890abcdef1234567890abcdef',
        keyFingerprint: 'robe_1234567890abcdef9988',
      },
      email: {
        provider: 'brevo',
        encrypted_api_key: 'MNNPS1:v1:aaaa:bbbb:cccc',
        diagnostic: 'xkeysib-abcdef0123456789abcdef0123456789',
        smtpLeak: 'xsmtpsib-abcdef0123456789abcdef0123456789',
      },
    };

    const scrubbed = sanitizeProviderStatusForDisplay(dirty);
    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('robe_');
    expect(serialized).not.toContain('xkeysib-');
    expect(serialized).not.toContain('xsmtpsib-');
    expect(serialized).not.toContain('MNNPS1:');
    expect(scrubbed.sms.keyFingerprint).toBe('****9988');
  });

  it('5. maps strict coarse MINIMAL provider-status projection for delivery-only roles cleanly with zero provider/lifecycle/worker/fingerprint metadata', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({
      channels: ['SMS', 'PUSH', 'EMAIL'],
      projectionScope: 'MINIMAL',
      sms: { available: true },
      push: { available: false },
      email: { available: true },
    });

    const outcome = await NotificationManagementApi.getProviderStatus();
    expect(outcome.status).toBe('LIVE');
    if (outcome.status === 'LIVE') {
      expect(outcome.data.projectionScope).toBe('MINIMAL');
      expect(outcome.data.environment).toBeNull();
      expect(outcome.data.sms.provider).toBe('redacted');
      expect(outcome.data.sms.operationalStatus).toBe('READY');
      expect(outcome.data.sms.apiKeyConfigured).toBeNull();
      expect(outcome.data.sms.apiKeyLast4Fingerprint).toBeNull();
      expect(outcome.data.sms.senderId).toBeNull();
      expect(outcome.data.sms.lifecycleState).toBeUndefined();
      expect(outcome.data.sms.lastTest).toBeUndefined();
      expect(outcome.data.email.provider).toBeNull();
      expect(outcome.data.email.operationalStatus).toBe('READY');
      expect(outcome.data.email.credentialsConfigured).toBeNull();
      expect(outcome.data.email.credentialFingerprint).toBeNull();
      expect(outcome.data.email.fromAddress).toBeNull();
      expect(outcome.data.email.fromName).toBeNull();
      expect(outcome.data.email.lifecycleState).toBeUndefined();
      expect(outcome.data.email.lastTest).toBeUndefined();
      expect(outcome.data.worker.enabled).toBeNull();
      expect(outcome.data.worker.redacted).toBe(true);
      expect(outcome.data.worker.smsRetryMaxAttempts).toBeNull();
      expect(outcome.data.worker.smsRetryBaseDelaySeconds).toBeNull();
    }
  });

  it('6. hides Tab 9 (Provider Configuration) and quick-jump button for delivery-only principals lacking notification.provider.view, and rejects unpinned baseUrls client-side', async () => {
    seedPrincipal({
      principalId: 'issuer:delivery-only-1',
      roles: ['CUSTOM_DELIVERY_VIEWER'],
      scopes: ['notification.view_deliveries'],
    });

    const calledEndpoints: string[] = [];
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      calledEndpoints.push(endpoint);
      if (endpoint === '/internal/notifications/provider-status') {
        return Promise.resolve({
          channels: ['SMS', 'PUSH', 'EMAIL'],
          projectionScope: 'MINIMAL',
          sms: { available: false },
          push: { available: false },
          email: { available: false },
        });
      }
      if (endpoint.startsWith('/internal/notifications/deliveries')) {
        return Promise.resolve({ items: [], total: 0, page: 1, limit: 25, totalPages: 0 });
      }
      return Promise.resolve({});
    });

    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await waitFor(() => expect(view.getByTestId('notif-tab-overview')).toBeTruthy());

    // Tab 9 and the Provider Configuration workspace must NOT render or call /provider-config
    expect(view.queryByTestId('notif-tab-providerConfig')).toBeNull();
    expect(view.queryByTestId('notif-panel-providerConfig')).toBeNull();
    expect(view.queryByTestId('provider-config-workspace')).toBeNull();

    fireEvent.click(view.getByTestId('notif-tab-providers'));
    await waitFor(() => expect(view.getByTestId('notif-panel-providers')).toBeTruthy());
    expect(view.queryByTestId('jump-to-provider-config-btn')).toBeNull();
    expect(
      calledEndpoints.some((ep) => ep.startsWith('/internal/notifications/provider-config')),
    ).toBe(false);
  });

  it('7. F-05: Admin Web Brevo form always submits explicit boolean DNS flags (including false) and domain validator rejects omitted Brevo DNS booleans without broadening Robase/Resend', async () => {
    seedPrincipal({
      principalId: 'issuer:super-admin-brevo-dns',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'notification.view_deliveries',
        'notification.provider.view',
        'notification.provider.configure',
      ],
    });

    const unconfiguredEmailOverview = makeOverviewFixture({
      email: {
        ...makeOverviewFixture().email,
        source: 'ENVIRONMENT',
        provider: 'none',
        enabled: false,
        lifecycleState: 'NOT_CONFIGURED',
        hasStoredCredential: false,
        domainAuthentication: null,
        fromEmail: null,
      },
    });
    const proposals: ProviderConfigProposal[] = [];
    wireStandardBackendMocks(unconfiguredEmailOverview, proposals);

    let postedBody: Record<string, unknown> | null = null;
    (ApiClient.post as jest.Mock).mockImplementation(
      (endpoint: string, body: Record<string, unknown>) => {
        if (endpoint === '/internal/notifications/provider-config/proposals') {
          postedBody = body;
          const created: ProviderConfigProposal = {
            id: 'prop-brevo-dns-false',
            channel: 'EMAIL',
            expectedVersion: 0,
            proposedProvider: 'brevo',
            proposedEnabled: false,
            proposedBaseUrl: 'https://api.brevo.com',
            proposedRequestTimeoutMs: 10000,
            proposedSenderId: null,
            proposedFromEmail: 'alerts@monienaija.ng',
            proposedFromName: 'MonieNaija',
            proposedReplyToEmail: null,
            credentialAction: 'SET_ENCRYPTED',
            proposedEncryptionKeyVersion: 'v1',
            proposedKeyFingerprint: '****Dns0',
            proposedDomainAuthentication: {
              spfConfigured: false,
              dkimConfigured: false,
              dmarcConfigured: false,
            },
            reason: String(body.reason),
            status: 'REQUESTED',
            proposerPrincipalId: 'issuer:super-admin-brevo-dns',
            approvalId: 'appr-dns-0',
            actionFingerprint: 'fp-dns-0',
            decidedBy: null,
            decidedAt: null,
            decisionReason: null,
            activatedBy: null,
            activatedAt: null,
            resultingVersion: null,
            createdAt: '2026-10-28T10:15:00.000Z',
            updatedAt: '2026-10-28T10:15:00.000Z',
          };
          proposals.unshift(created);
          return Promise.resolve(created);
        }
        return Promise.resolve({});
      },
    );

    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');

    fireEvent.change(view.getByTestId('email-provider-select'), { target: { value: 'brevo' } });
    fireEvent.change(await view.findByTestId('email-from-address-input'), {
      target: { value: 'alerts@monienaija.ng' },
    });
    fireEvent.change(view.getByTestId('email-api-key-input'), {
      target: { value: 'xkeysib-' + '0123456789abcdef'.repeat(4) + '-Dns0' },
    });
    fireEvent.change(view.getByTestId('email-reason-input'), {
      target: { value: 'Initial Brevo staging before DNS TXT records are published' },
    });
    await act(async () => {
      fireEvent.click(view.getByTestId('submit-email-proposal-btn'));
    });

    await waitFor(() => expect(postedBody).not.toBeNull());
    expect(postedBody!.spfConfigured).toBe(false);
    expect(postedBody!.dkimConfigured).toBe(false);
    expect(postedBody!.dmarcConfigured).toBe(false);
    expect(typeof postedBody!.spfConfigured).toBe('boolean');
    expect(typeof postedBody!.dkimConfigured).toBe('boolean');
    expect(typeof postedBody!.dmarcConfigured).toBe('boolean');

    // Domain validator enforces all 3 booleans on Brevo and leaves Robase/Resend unaffected
    const validBrevoDraft: ProposeProviderConfigPayload = {
      channel: 'EMAIL',
      expectedVersion: 0,
      provider: 'brevo',
      enabled: false,
      baseUrl: 'https://api.brevo.com',
      fromEmail: 'alerts@monienaija.ng',
      credentialAction: 'SET_ENCRYPTED',
      apiKey: 'xkeysib-' + '0123456789abcdef'.repeat(4) + '-Dns0',
      spfConfigured: false,
      dkimConfigured: false,
      dmarcConfigured: false,
      reason: 'Explicit false Brevo DNS attestation',
    };
    expect(validateProviderConfigProposalDraft(validBrevoDraft, false)).toEqual([]);

    for (const omitted of ['spfConfigured', 'dkimConfigured', 'dmarcConfigured'] as const) {
      const copy = { ...validBrevoDraft } as Record<string, unknown>;
      delete copy[omitted];
      const errs = validateProviderConfigProposalDraft(
        copy as unknown as ProposeProviderConfigPayload,
        false,
      );
      expect(errs.some((e) => e.includes(omitted))).toBe(true);
    }

    const validResendWithoutDns: ProposeProviderConfigPayload = {
      channel: 'EMAIL',
      expectedVersion: 0,
      provider: 'resend',
      enabled: false,
      baseUrl: 'https://api.resend.com',
      fromEmail: 'alerts@monienaija.ng',
      credentialAction: 'SET_ENCRYPTED',
      apiKey: 're_' + 'a1b2c3d4e5f6'.repeat(3),
      reason: 'Resend staging without Brevo-specific DNS fields',
    };
    expect(validateProviderConfigProposalDraft(validResendWithoutDns, false)).toEqual([]);
  });

  it('retains a stale provider draft but blocks submission until an explicit reset', async () => {
    seedPrincipal({
      principalId: 'issuer:maker',
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const overview = makeOverviewFixture();
    wireStandardBackendMocks(overview, []);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');
    fireEvent.change(view.getByTestId('sms-reason-input'), {
      target: { value: 'Synthetic draft' },
    });
    overview.sms = { ...overview.sms, version: overview.sms.version + 1 };
    fireEvent.click(view.getByTestId('refresh-provider-config-btn'));
    expect(
      await view.findByText(/Someone changed the SMS settings while you were typing\. Your text is kept, but start again from the latest settings\./i),
    ).toBeTruthy();
    expect((view.getByTestId('sms-reason-input') as HTMLInputElement).value).toBe(
      'Synthetic draft',
    );
    expect((view.getByTestId('submit-sms-proposal-btn') as HTMLButtonElement).disabled).toBe(true);
    const confirmation = jest.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(
      view.getByRole('button', { name: "Start again from the latest settings" }),
    );
    confirmation.mockRestore();
    expect((view.getByTestId('sms-reason-input') as HTMLInputElement).value).toBe('');
    expect((view.getByTestId('submit-sms-proposal-btn') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not confirm a checker response for another proposal', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const proposal = {
      id: 'prop-1',
      channel: 'SMS',
      status: 'REQUESTED',
      expectedVersion: 0,
      proposedProvider: 'console',
      proposedEnabled: false,
      credentialAction: 'CLEAR',
      proposerPrincipalId: 'issuer:maker',
      reason: 'Synthetic reason',
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [proposal]);
    (ApiClient.post as jest.Mock).mockResolvedValue({
      ...proposal,
      id: 'other',
      status: 'APPROVED',
    });
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    fireEvent.click(await view.findByTestId('approve-provider-proposal-prop-1'));
    expect((await view.findByTestId('provider-queue-banner')).textContent).toContain(
      'Outcome not confirmed',
    );
    expect(view.getByTestId('provider-queue-banner').textContent).not.toContain('approved.');
  });

  it('rejects malformed provider proposal rows rather than treating them as a valid queue', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    wireStandardBackendMocks(makeOverviewFixture(), [{} as ProviderConfigProposal]);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    expect(await view.findByText(/The requests could not be loaded:/i)).toBeTruthy();
    expect(view.queryByText('No provider configuration proposals submitted yet.')).toBeNull();
  });

  it('wipes an emailed credential and does not echo an error containing it on uncertainty', async () => {
    seedPrincipal({
      principalId: 'issuer:maker',
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    const secret = 'xkeysib-' + 'a1b2c3d4e5f60718'.repeat(4) + '-Fake9';
    (ApiClient.post as jest.Mock).mockRejectedValue(new Error(`Synthetic failure with ${secret}`));
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');
    fireEvent.change(view.getByTestId('email-credential-action-select'), {
      target: { value: 'SET_ENCRYPTED' },
    });
    fireEvent.change(view.getByTestId('email-api-key-input'), { target: { value: secret } });
    fireEvent.change(view.getByTestId('email-reason-input'), {
      target: { value: 'Synthetic rotation' },
    });
    fireEvent.click(view.getByTestId('submit-email-proposal-btn'));
    expect((await view.findByTestId('email-proposal-feedback')).textContent).toContain(
      'Proposal outcome not confirmed',
    );
    expect(view.container.textContent).not.toContain(secret);
    expect((view.getByTestId('email-api-key-input') as HTMLInputElement).value).toBe('');
    expect(view.getByTestId('provider-review-lock').textContent).toMatch(
      /cannot exclude a late commit/,
    );
    expect((view.getByTestId('submit-email-proposal-btn') as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(view.getByTestId('notif-tab-overview'));
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    fireEvent.click(view.getByTestId('notif-tab-providerConfig'));
    expect(view.getByTestId('provider-review-lock')).toBeTruthy();
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(view.getByRole('button', { name: 'Acknowledge independent provider review' }));
    expect(view.getByTestId('provider-review-lock')).toBeTruthy();
    confirm.mockReturnValue(true);
    fireEvent.click(view.getByRole('button', { name: 'Acknowledge independent provider review' }));
    confirm.mockRestore();
    await view.findByTestId('provider-config-workspace');
    expect(view.queryByTestId('provider-review-lock')).toBeNull();
  });

  it('clears typed credentials when the provider or credential action changes', async () => {
    seedPrincipal({
      principalId: 'issuer:maker',
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');
    const provider = view.getByTestId('email-provider-select');
    const action = view.getByTestId('email-credential-action-select');
    fireEvent.change(action, { target: { value: 'SET_ENCRYPTED' } });
    fireEvent.change(view.getByTestId('email-api-key-input'), {
      target: { value: 'synthetic-key-one' },
    });
    fireEvent.change(action, { target: { value: 'KEEP_EXISTING' } });
    fireEvent.change(action, { target: { value: 'SET_ENCRYPTED' } });
    expect((view.getByTestId('email-api-key-input') as HTMLInputElement).value).toBe('');
    fireEvent.change(view.getByTestId('email-api-key-input'), {
      target: { value: 'synthetic-key-two' },
    });
    fireEvent.change(provider, { target: { value: 'resend' } });
    expect((view.getByTestId('email-api-key-input') as HTMLInputElement).value).toBe('');
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('labels checker notes and actions with their proposal identity', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const proposal = {
      id: 'prop-label',
      channel: 'SMS',
      status: 'REQUESTED',
      expectedVersion: 0,
      proposedProvider: 'console',
      proposedEnabled: false,
      credentialAction: 'CLEAR',
      proposerPrincipalId: 'issuer:maker',
      reason: 'Synthetic reason',
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [proposal]);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-proposal-row-prop-label');
    expect(view.getByLabelText('Checker note for prop-label (optional)')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Approve provider proposal prop-label' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Reject provider proposal prop-label' })).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('shows a read-only provider proposal review that states application only from a resulting version', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const base = {
      channel: 'SMS',
      expectedVersion: 1,
      proposedProvider: 'console',
      proposedEnabled: false,
      credentialAction: 'CLEAR',
      proposerPrincipalId: 'issuer:maker',
      reason: 'Synthetic review reason',
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      approvalId: 'approval-review',
      actionFingerprint: 'fp-review',
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      activatedBy: null,
      activatedAt: null,
      resultingVersion: null,
      proposedKeyFingerprint: null,
      proposedSenderId: null,
      proposedFromEmail: null,
    } as const;
    const requested = { ...base, id: 'prop-review-requested', status: 'REQUESTED' } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [requested]);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    const card = await view.findByTestId('provider-proposal-review-card');
    expect(card.textContent).toContain('Awaiting decision');
    expect(view.getByTestId('provider-review-applied').textContent).toContain('No');
    expect(view.getByTestId('provider-review-applied').textContent).not.toContain('Yes, version');
    expect(view.getByTestId('provider-review-message-sent').textContent).toContain("No. This does not send any message.");
    expect(view.getByTestId('provider-review-reopen').getAttribute('href')).toBe('#provider-proposals');
    expect(ApiClient.post).not.toHaveBeenCalled();
    view.unmount();

    const approved = {
      ...base,
      id: 'prop-review-approved',
      status: 'APPROVED',
      decidedBy: 'issuer:checker',
      decidedAt: '2026-12-10T10:00:00.000Z',
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [approved]);
    const approvedView = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await approvedView.findByTestId('provider-proposal-review-card');
    expect(approvedView.getByTestId('provider-review-status').textContent).toBe('Approved, not activated');
    expect(approvedView.getByTestId('provider-review-applied').textContent).toContain('No');
    approvedView.unmount();

    const activated = {
      ...base,
      id: 'prop-review-activated',
      status: 'ACTIVATED',
      decidedBy: 'issuer:checker',
      decidedAt: '2026-12-10T10:00:00.000Z',
      activatedBy: 'issuer:checker',
      activatedAt: '2026-12-10T11:00:00.000Z',
      resultingVersion: 2,
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [activated]);
    const activatedView = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await activatedView.findByTestId('provider-proposal-review-card');
    expect(activatedView.getByTestId('provider-review-applied').textContent).toContain('Yes, version 2');
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('an unconfirmed quick probe locks the main probe after switching sections', async () => {
    seedPrincipal({
      principalId: 'issuer:operator',
      roles: ['SUPER_ADMIN'],
      scopes: [
        'notification.provider.view',
        'notification.test_send',
        'notification.view_deliveries',
      ],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    (ApiClient.post as jest.Mock).mockRejectedValue(new Error('Synthetic timeout'));
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    await view.findByTestId('provider-config-workspace');
    fireEvent.change(view.getByTestId('sms-quick-test-destination'), {
      target: { value: '08030000100' },
    });
    fireEvent.click(view.getByTestId('sms-quick-test-confirm'));
    fireEvent.click(view.getByTestId('sms-quick-test-send-btn'));
    expect(await view.findByTestId('notification-probe-review-lock')).toBeTruthy();
    expect((view.getByTestId('sms-quick-test-send-btn') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByTestId('notif-tab-sendMessage'));
    fireEvent.click(view.getByTestId('notif-tab-testSend'));
    expect((view.getByTestId('submit-test-send-btn') as HTMLButtonElement).disabled).toBe(true);
    expect(view.getByTestId('notification-probe-review-lock')).toBeTruthy();
  });

  it('retains provider drafts and protects them across notification tabs', async () => {
    seedPrincipal({
      principalId: 'issuer:maker',
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    wireStandardBackendMocks(makeOverviewFixture(), []);
    const guard = jest.fn();
    const view = render(
      <NotificationManagementScreen
        initialTab="providerConfig"
        onNotificationGuardChange={guard}
      />,
    );
    await view.findByTestId('provider-config-workspace');
    fireEvent.change(view.getByTestId('sms-reason-input'), {
      target: { value: 'Unsubmitted synthetic reason' },
    });
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(true, false));
    fireEvent.click(view.getByTestId('notif-tab-overview'));
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    fireEvent.click(view.getByTestId('notif-tab-providerConfig'));
    expect((view.getByTestId('sms-reason-input') as HTMLInputElement).value).toBe(
      'Unsubmitted synthetic reason',
    );
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(view.getByRole('button', { name: 'Discard provider drafts' }));
    confirm.mockRestore();
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(false, false));
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('serializes pending provider decisions across proposals and sections', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const proposal = {
      id: 'prop-pending',
      channel: 'SMS',
      status: 'REQUESTED',
      expectedVersion: 0,
      proposedProvider: 'console',
      proposedEnabled: false,
      credentialAction: 'CLEAR',
      proposerPrincipalId: 'issuer:maker',
      reason: 'Synthetic reason',
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [proposal]);
    let resolve!: (value: any) => void;
    const pending = new Promise<any>((r) => (resolve = r));
    (ApiClient.post as jest.Mock).mockReturnValue(pending);
    const guard = jest.fn();
    const view = render(
      <NotificationManagementScreen
        initialTab="providerConfig"
        onNotificationGuardChange={guard}
      />,
    );
    fireEvent.click(await view.findByTestId('approve-provider-proposal-prop-pending'));
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(true, true));
    fireEvent.click(view.getByTestId('notif-tab-overview'));
    fireEvent.click(view.getByTestId('notif-tab-providers'));
    fireEvent.click(view.getByTestId('notif-tab-providerConfig'));
    expect(
      (view.getByTestId('approve-provider-proposal-prop-pending') as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => {
      resolve({ ...proposal, id: 'other', status: 'APPROVED' });
      await pending;
    });
    expect(view.getByTestId('provider-review-lock')).toBeTruthy();
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
  });

  it('requires explicit confirmation before a provider checker mutation', async () => {
    seedPrincipal({
      principalId: 'issuer:checker',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['notification.provider.view', 'notification.provider.configure'],
    });
    const proposal = {
      id: 'prop-confirm',
      channel: 'SMS',
      status: 'REQUESTED',
      expectedVersion: 0,
      proposedProvider: 'console',
      proposedEnabled: false,
      credentialAction: 'CLEAR',
      proposerPrincipalId: 'issuer:maker',
      reason: 'Synthetic reason',
    } as ProviderConfigProposal;
    wireStandardBackendMocks(makeOverviewFixture(), [proposal]);
    const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
    const approve = await view.findByTestId('approve-provider-proposal-prop-confirm');
    (window.confirm as jest.Mock).mockReturnValue(false);
    fireEvent.click(approve);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('prop-confirm'));
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

test('provider queue channel filtering preserves decision comments and locks during review', async () => {
  seedPrincipal({
    principalId: 'checker',
    roles: ['FINANCE_CONTROLLER'],
    scopes: [
      'notification.provider.view',
      'notification.provider.configure',
      'notification.provider.approve',
      'notification.view_deliveries',
      'privileged:approve',
    ],
  });
  const sms = {
    id: 'sms-prop',
    channel: 'SMS',
    status: 'REQUESTED',
    expectedVersion: 0,
    proposedProvider: 'console',
    proposedEnabled: false,
    credentialAction: 'CLEAR',
    proposerPrincipalId: 'maker',
    reason: 'SMS synthetic',
  } as ProviderConfigProposal;
  const email = {
    ...sms,
    id: 'email-prop',
    channel: 'EMAIL',
    reason: 'Email synthetic',
  } as ProviderConfigProposal;
  wireStandardBackendMocks(makeOverviewFixture(), [sms, email]);
  const view = render(<NotificationManagementScreen initialTab="providerConfig" />);
  await view.findByTestId('provider-proposal-row-sms-prop');
  fireEvent.click(view.getByRole('button', { name: 'SMS', pressed: false }));
  expect(view.queryByTestId('provider-proposal-row-email-prop')).toBeNull();
  expect(view.getByText(/Showing 1 of 2 returned proposals/)).toBeTruthy();
  fireEvent.change(view.getByTestId('decision-comment-sms-prop'), {
    target: { value: 'Local checker note' },
  });
  expect(view.getByTestId('provider-proposal-row-email-prop')).toBeTruthy();
  expect(
    (view.getByRole('button', { name: 'SMS', pressed: false }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(view.getByTestId('decision-comment-sms-prop')).toHaveProperty(
    'value',
    'Local checker note',
  );
  expect(ApiClient.post).not.toHaveBeenCalled();
});
