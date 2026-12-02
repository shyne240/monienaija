/**
 * Component tests for Tier3AddressReviewPanel covering findings A1, D1, D2, E1, E2, and E3.
 */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Tier3AddressReviewPanel } from '../src/screens/authenticated/Tier3AddressReviewPanel';
import { tier3AddressApi } from '../src/services/tier3-address-api';

jest.mock('../src/services/tier3-address-api', () => ({
  tier3AddressApi: {
    capabilities: jest.fn(),
    verify: jest.fn(),
    evidence: jest.fn(),
    list: jest.fn(),
    request: jest.fn(),
    approve: jest.fn(),
  },
}));

const mockedApi = tier3AddressApi as jest.Mocked<typeof tier3AddressApi>;
const futureIso = new Date(Date.now() + 90 * 86_400_000).toISOString();
const pastIso = new Date(Date.now() - 86_400_000).toISOString();
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
const SUBMITTER_ID = 'https://idp.example.com:local-admin-credential:submitter1111';
const CHECKER_ID = 'https://idp.example.com:local-admin-credential:checker2222';

function baseCapabilities(overrides: Record<string, unknown> = {}) {
  return {
    addressVerificationAvailable: true,
    providerRoute: 'DOJAH',
    lifetimeConfigured: true,
    lifetimeSeconds: 7776000,
    tier3UpgradesEnabled: true,
    upgrade: {
      canRequestUpgrade: true,
      canApproveUpgrade: true,
      governedAction: 'KYC_TIER3_ADDRESS_UPGRADE',
      minimumApprovals: 1,
      selfApprovalProhibited: true,
    },
    ...overrides,
  };
}

function hasAllFunctions() {
  return true;
}

describe('Tier3AddressReviewPanel component behavior', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('D1 + E1 + E2: missing policy renders one blocker with optional audit details, disables both actions, and hides checker comment', async () => {
    mockedApi.capabilities.mockResolvedValue(
      baseCapabilities({ lifetimeConfigured: false, lifetimeSeconds: null }) as any,
    );
    mockedApi.evidence.mockResolvedValue({
      identityRevision: '1',
      latest: null,
      usable: false,
    });
    mockedApi.list.mockResolvedValue([]);

    render(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={SUBMITTER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('tier3-address-evidence-state').getAttribute('data-evidence-status'),
      ).toBe('NO_LIFETIME'),
    );
    const card = screen.getByTestId('tier3-address-evidence-state');
    expect(screen.queryByTestId('tier3-address-lifetime-blocker')).toBeNull();
    expect(card.querySelector('strong')?.textContent).toMatch(/no approved validity period/i);

    const audit = screen.getByTestId('tier3-address-audit-details');
    expect((audit as HTMLDetailsElement).open).toBe(false);
    expect(audit.textContent).toContain('KYC_EVIDENCE_LIFETIME_CONFIGURE');

    expect((screen.getByTestId('tier3-address-verify') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('tier3-address-request') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('tier3-address-comment')).toBeNull();
  });

  it('D2 + E1 + E2: verified check renders one green confirmation with expiry and enables upgrade request without dangling checker comment', async () => {
    mockedApi.capabilities.mockResolvedValue(baseCapabilities() as any);
    mockedApi.evidence
      .mockResolvedValueOnce({ identityRevision: '1', latest: null, usable: false })
      .mockResolvedValueOnce({
        identityRevision: '1',
        latest: {
          outcome: 'VERIFIED',
          completedAt: pastIso,
          expiresAt: futureIso,
          expired: false,
        },
        usable: true,
      });
    mockedApi.list.mockResolvedValue([]);
    mockedApi.verify.mockResolvedValue({
      attemptId: 'att-1',
      outcome: 'VERIFIED',
      expiresAt: futureIso,
      evidenceLifetimePolicyId: 'pol-1',
    });

    render(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={SUBMITTER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('tier3-address-evidence-state').getAttribute('data-evidence-status'),
      ).toBe('NO_EVIDENCE'),
    );
    expect((screen.getByTestId('tier3-address-request') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByTestId('tier3-address-verify'));
    });

    await waitFor(() =>
      expect(
        screen.getByTestId('tier3-address-evidence-state').getAttribute('data-evidence-status'),
      ).toBe('VERIFIED'),
    );
    const card = screen.getByTestId('tier3-address-evidence-state');
    expect(card.textContent).toMatch(/Valid until/i);
    expect(card.textContent).toMatch(/request the Tier 3 upgrade/i);
    // No duplicate green "Provider answer recorded" banner stacked on top of the confirmation card.
    expect(screen.queryByTestId('tier3-address-message')).toBeNull();
    expect((screen.getByTestId('tier3-address-request') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('tier3-address-comment')).toBeNull();
  });

  it('E1 distinction: route unavailable disables new provider check while existing verified evidence still allows Tier 3 upgrade request', async () => {
    mockedApi.capabilities.mockResolvedValue(
      baseCapabilities({ addressVerificationAvailable: false, providerRoute: null }) as any,
    );
    mockedApi.evidence.mockResolvedValue({
      identityRevision: '1',
      latest: {
        outcome: 'VERIFIED',
        completedAt: pastIso,
        expiresAt: futureIso,
        expired: false,
      },
      usable: true,
    });
    mockedApi.list.mockResolvedValue([]);

    render(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={SUBMITTER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByTestId('tier3-address-evidence-state').getAttribute('data-evidence-status'),
      ).toBe('VERIFIED'),
    );
    const card = screen.getByTestId('tier3-address-evidence-state');
    expect(card.textContent).toMatch(/verified evidence already on file remains current/i);
    expect((screen.getByTestId('tier3-address-verify') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('tier3-address-request') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('tier3-address-new-check-note').textContent).toMatch(
      /New provider checks are unavailable/i,
    );
  });

  it('E3 + A1 + E1: requester sees self-approval explanation with no approve control; independent checker sees blank comment beside Approve independently and settles to "Tier 3 already approved"', async () => {
    const pendingRow = {
      id: 'req-1',
      status: 'REQUESTED',
      target_level: 'LEVEL_3',
      note: 'Verified residential address on file',
      submitted_by: SUBMITTER_ID,
      decided_by: null,
      decision_reason: null,
      created_at: pastIso,
      decided_at: null,
      approval_id: 'appr-1',
      assessment_id: null,
      approval_status: 'REQUESTED',
      approval_approved_by: null,
    };

    mockedApi.capabilities.mockResolvedValue(baseCapabilities() as any);
    mockedApi.evidence.mockResolvedValue({
      identityRevision: '1',
      latest: {
        outcome: 'VERIFIED',
        completedAt: pastIso,
        expiresAt: futureIso,
        expired: false,
      },
      usable: true,
    });
    mockedApi.list.mockResolvedValue([pendingRow]);

    // Submitter view
    const { rerender } = render(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={SUBMITTER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    const selfNote = await screen.findByTestId('tier3-self-approval-note-req-1');
    expect(selfNote.textContent).toMatch(
      /Submitted by you.*different Compliance reviewer must approve/i,
    );
    expect(screen.queryByTestId('tier3-approve-req-1')).toBeNull();
    expect(screen.queryByTestId('tier3-address-comment')).toBeNull();
    expect(screen.getByTestId('tier3-address-requests').textContent).toContain(
      'You (signed-in reviewer)',
    );
    expect(screen.getByTestId('tier3-request-status-req-1').textContent).toBe(
      'Pending independent approval',
    );

    // Independent checker view
    const settledRow = {
      ...pendingRow,
      status: 'APPROVED',
      approval_status: 'APPROVED',
      decided_by: CHECKER_ID,
      decision_reason: 'APPROVED',
      decided_at: new Date().toISOString(),
    };
    mockedApi.list.mockResolvedValueOnce([settledRow]);
    mockedApi.approve.mockResolvedValue({
      approved: true,
      tier: 'LEVEL_3',
      assessmentId: 'assess-1',
    });

    rerender(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={CHECKER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    const commentInput = (await screen.findByTestId('tier3-address-comment')) as HTMLInputElement;
    expect(commentInput.value).toBe('');
    const approveBtn = screen.getByTestId('tier3-approve-req-1');
    fireEvent.change(commentInput, { target: { value: 'Checked independently' } });
    await act(async () => {
      fireEvent.click(approveBtn);
    });

    expect(mockedApi.approve).toHaveBeenCalledWith('req-1', 'Checked independently');
    expect(screen.getByTestId('tier3-address-message').textContent).toBe(
      'Tier 3 upgrade approved. The customer is now Tier 3.',
    );
    expect(screen.getByTestId('tier3-address-already-approved').textContent).toContain(
      'Tier 3 already approved',
    );
    expect(screen.queryByTestId('tier3-address-request')).toBeNull();
    expect(screen.queryByTestId('tier3-address-comment')).toBeNull();
    expect(screen.getByTestId('tier3-address-requests').textContent).toContain(
      'Independently approved for Tier 3',
    );
  });

  it('A1: renders server self-approval refusal in plain language with code tucked inside audit details', async () => {
    const pendingRow = {
      id: 'req-2',
      status: 'REQUESTED',
      target_level: 'LEVEL_3',
      note: 'Verified residential address on file',
      submitted_by: SUBMITTER_ID,
      decided_by: null,
      decision_reason: null,
      created_at: pastIso,
      decided_at: null,
      approval_id: 'appr-2',
      assessment_id: null,
      approval_status: 'REQUESTED',
      approval_approved_by: null,
    };

    mockedApi.capabilities.mockResolvedValue(baseCapabilities() as any);
    mockedApi.evidence.mockResolvedValue({
      identityRevision: '1',
      latest: {
        outcome: 'VERIFIED',
        completedAt: pastIso,
        expiresAt: futureIso,
        expired: false,
      },
      usable: true,
    });
    mockedApi.list.mockResolvedValue([pendingRow]);
    mockedApi.approve.mockResolvedValue({
      approved: false,
      tier: null,
      assessmentId: null,
      reason: 'SELF_APPROVAL_FORBIDDEN',
    });

    render(
      <Tier3AddressReviewPanel
        customerId={CUSTOMER_ID}
        canUseWorkspace={true}
        hasFunction={hasAllFunctions}
        currentPrincipalId={CHECKER_ID}
        customerKycLevel="LEVEL_2"
        customerKycStatus="APPROVED"
      />,
    );

    const approveBtn = await screen.findByTestId('tier3-approve-req-2');
    await act(async () => {
      fireEvent.click(approveBtn);
    });

    const alert = screen.getByTestId('tier3-address-error');
    expect(alert.querySelector('div')?.textContent).toMatch(
      /different Compliance reviewer must approve/i,
    );
    expect(alert.querySelector('div')?.textContent).not.toContain('SELF_APPROVAL_FORBIDDEN');
    expect(screen.getByTestId('tier3-address-error-audit').textContent).toContain(
      'SELF_APPROVAL_FORBIDDEN',
    );
  });
});
