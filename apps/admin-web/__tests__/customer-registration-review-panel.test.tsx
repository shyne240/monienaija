import React from 'react';
import { render, screen, within } from '@testing-library/react';

import {
  CustomerRegistrationReviewPanel,
  deriveStaffActivationReadiness,
  type RegistrationReview,
} from '../src/screens/authenticated/CustomerRegistrationReviewPanel';

const baseReview: RegistrationReview = {
  customerId: 'cust-review-1',
  reference: 'mn-••••4321',
  customerType: 'INDIVIDUAL',
  customerStatus: 'DRAFT',
  isSynthetic: false,
  defaults: {
    customerClass: {
      configured: true,
      classCode: 'STANDARD',
      className: 'Standard',
      source: 'DEFAULT',
      effectiveFrom: '2026-11-01T00:00:00.000Z',
    },
    kyc: {
      level: 'LEVEL_1',
      status: 'APPROVED',
      assessment: {
        level: 'LEVEL_1',
        status: 'APPROVED',
        expiresAt: '2026-12-01T00:00:00.000Z',
        reason: null,
      },
    },
  },
  onboardingWorkflow: { status: 'COMPLETED', eligibility: 'ELIGIBLE', completed: true },
  financialEligibility: 'ELIGIBLE',
  restrictions: { active: [] },
  identityConflicts: 0,
  trustedEvidence: { state: 'VERIFIED', verifiedKinds: ['BVN'] },
  wallet: null,
  requirements: [
    { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
    {
      code: 'identity_evidence',
      label: 'Identity verified by an approved provider',
      state: 'MET',
      detail: 'Verified: BVN',
    },
    { code: 'account_active', label: 'Account activated by MonieNaija', state: 'OUTSTANDING' },
    { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
  ],
  outstanding: ['account_active', 'wallet'],
  activatable: true,
  activationRoute: 'PATCH /api/v1/customers/:id',
  evaluatedAt: '2026-11-23T06:00:00.000Z',
};

describe('CustomerRegistrationReviewPanel', () => {
  it('never offers an activation control and gives plain-language guidance instead of an endpoint', () => {
    render(<CustomerRegistrationReviewPanel review={baseReview} />);

    // Read-only by construction: no button anywhere in the panel.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Activation is handled on the customer/)).toBeTruthy();
    // Operators were shown a raw API route; the guidance must name the action, not the endpoint.
    expect(screen.queryByText('PATCH /api/v1/customers/:id')).toBeNull();
    expect(document.body.textContent).not.toMatch(/PATCH \/api/);
    expect(screen.getByTestId('b02-activation-boundary').textContent).toMatch(
      /Activate action on their Overview tab/i,
    );
  });

  it('describes the tier-default flag as a tier-default statement, not a restriction on the class', () => {
    // The server flag answers exactly one question: is this class the APPROVED tier default for
    // the customer's verified tier? Nothing in eligibility, activation, permissions or admission
    // reads it, so the panel must not imply the customer is barred from their class.
    const nonDefault: RegistrationReview = {
      ...baseReview,
      effectiveConfiguration: {
        customerId: 'cust-review-1',
        verifiedTier: 'LEVEL_1',
        evaluatedAt: '2026-11-23T06:00:00.000Z',
        products: [],
        assignedClass: {
          classCode: 'BUSINESS',
          className: 'Business',
          source: 'SWITCH',
          classId: 'class-business',
          eligibleForVerifiedTier: false,
        },
      },
    } as unknown as RegistrationReview;
    const { unmount } = render(<CustomerRegistrationReviewPanel review={nonDefault} />);
    expect(screen.getByText(/Not the approved tier default for this tier/)).toBeTruthy();
    expect(screen.queryByText(/Not eligible for verified tier/)).toBeNull();
    // Wording that would read as an eligibility bar or a required staff action.
    expect(document.body.textContent).not.toMatch(/ineligible|is not eligible|must be reassigned/i);
    unmount();

    const matching: RegistrationReview = {
      ...baseReview,
      effectiveConfiguration: {
        customerId: 'cust-review-1',
        verifiedTier: 'LEVEL_1',
        evaluatedAt: '2026-11-23T06:00:00.000Z',
        products: [],
        assignedClass: {
          classCode: 'STANDARD',
          className: 'Standard',
          source: 'TIER_DEFAULT',
          classId: 'class-standard',
          eligibleForVerifiedTier: true,
        },
      },
    } as unknown as RegistrationReview;
    const second = render(<CustomerRegistrationReviewPanel review={matching} />);
    expect(screen.getByText(/The approved tier default for this tier/)).toBeTruthy();
    second.unmount();

    // Unknown (null) stays silent rather than guessing.
    render(<CustomerRegistrationReviewPanel review={baseReview} />);
    expect(document.body.textContent).not.toMatch(/tier default for this tier/);
  });

  it('renders the requirement list with its four states distinguished', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{
          ...baseReview,
          activatable: false,
          requirements: [
            { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
            {
              code: 'kyc_assessment',
              label: 'KYC assessment approved',
              state: 'OUTSTANDING',
              detail: 'Current assessment is NONE/NOT_STARTED',
            },
            {
              code: 'identity_evidence',
              label: 'Identity verified by an approved provider',
              state: 'UNAVAILABLE',
              detail: 'Trusted identity evidence could not be read',
            },
            {
              code: 'account_restriction',
              label: 'No active financial restriction',
              state: 'BLOCKED',
              detail: 'FROZEN',
            },
          ],
        }}
      />,
    );

    const requirements = screen.getByRole('region', { name: 'Requirements' });
    expect(within(requirements).getByText('Met')).toBeTruthy();
    expect(within(requirements).getByText('Outstanding')).toBeTruthy();
    // An unreadable dependency is explicitly NOT shown as verified or as rejected.
    expect(within(requirements).getByText('Cannot be determined')).toBeTruthy();
    expect(within(requirements).getByText('Blocked')).toBeTruthy();
    expect(
      within(requirements).getByText('Trusted identity evidence could not be read'),
    ).toBeTruthy();

    // B02: the badge names the STAFF ACTIVATION decision, not "ready to activate" for a customer
    // whose lifecycle is not ACTIVE. An unreadable requirement makes it unconfirmable, never "ready".
    expect(document.querySelector('.cm-regreview__heading .cm-status')?.textContent).toBe(
      'Cannot be confirmed',
    );
    expect(screen.queryByText('Ready to activate')).toBeNull();
    expect(
      screen.getByText(/requirement\(s\) cannot be confirmed from authoritative records/i),
    ).toBeTruthy();
  });

  it('lists active restrictions and identity conflicts as blockers', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{
          ...baseReview,
          activatable: false,
          restrictions: { active: ['FROZEN'] },
          identityConflicts: 2,
        }}
      />,
    );

    const blockers = screen.getByRole('region', { name: 'Blockers' });
    expect(within(blockers).getByText('FROZEN')).toBeTruthy();
    expect(within(blockers).getByText('Identity ownership conflicts')).toBeTruthy();
    expect(within(blockers).getByText('2')).toBeTruthy();
  });

  it('shows loading and error states without implying a decision', () => {
    const view = render(<CustomerRegistrationReviewPanel review={null} loading />);
    expect(screen.getByText('Loading registration review…')).toBeTruthy();
    expect(screen.queryByText('Not ready')).toBeNull();
    expect(screen.queryByText('Ready to activate')).toBeNull();

    view.rerender(<CustomerRegistrationReviewPanel review={null} error="Review unavailable." />);
    expect(screen.getByText('Review unavailable.')).toBeTruthy();

    view.rerender(<CustomerRegistrationReviewPanel review={null} />);
    expect(screen.getByText('Registration review is unavailable.')).toBeTruthy();
  });

  it('masks the reference and never prints identity evidence details or a customer id', () => {
    const view = render(<CustomerRegistrationReviewPanel review={baseReview} />);
    const text = view.container.textContent ?? '';
    expect(text).toContain('mn-••••4321');
    expect(text).not.toContain(baseReview.customerId);
    expect(text).not.toMatch(/identityMac|macKeyVersion/i);
  });
});

/**
 * B02 — the audit defect this suite exists to keep fixed.
 *
 * After a successful staff activation the panel still showed "Ready to activate" (and, beside it,
 * the readiness card said "Not ready") because the review's `activatable` flag only ever covers the
 * PRE-activation requirements while the wallet/claim steps stay outstanding by design. Activation
 * looked unfinished on an ACTIVE customer, and the only actionable reason for a refusal was hidden.
 */
describe('CustomerRegistrationReviewPanel — staff activation state (B02)', () => {
  const activated: RegistrationReview = {
    ...baseReview,
    customerStatus: 'ACTIVE',
    requirements: [
      { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
      {
        code: 'identity_evidence',
        label: 'Identity verified by an approved provider',
        state: 'MET',
      },
      { code: 'kyc_assessment', label: 'KYC assessment approved', state: 'MET' },
      { code: 'account_active', label: 'Account activated by MonieNaija', state: 'MET' },
      { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
    ],
    outstanding: ['wallet'],
    activatable: true,
  };

  it('treats the lifecycle status, not activatable, as the activation decision', () => {
    expect(deriveStaffActivationReadiness(activated).state).toBe('ACTIVE');
    expect(deriveStaffActivationReadiness({ ...baseReview, customerStatus: 'DRAFT' }).state).toBe(
      'READY_TO_ACTIVATE',
    );
  });

  it('reports staff activation as complete and never says "Ready to activate" once ACTIVE', () => {
    render(<CustomerRegistrationReviewPanel review={activated} />);

    expect(document.querySelector('.cm-regreview__heading .cm-status')?.textContent).toBe(
      'Activated',
    );
    expect(screen.queryByText('Ready to activate')).toBeNull();
    expect(screen.getByTestId('b02-activation-state').textContent).toMatch(
      /Staff activationComplete/i,
    );
    expect(screen.getByTestId('b02-lifecycle-status').textContent).toBe('ACTIVE');
  });

  it('names the gate reason and the next action for a refusing gate, scoped to the permission', () => {
    const refusing = {
      ...activated,
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      financialEligibilityMessage: 'Customer is not eligible for financial access: approved KYC assessment is required',
    };
    const authorized = render(
      <CustomerRegistrationReviewPanel review={refusing} canGovernActivation />,
    );
    // The reason is the gate's own operator-facing message, not just the word "NOT_ELIGIBLE".
    expect(screen.getByTestId('b02-financial-activity-reason').textContent).toMatch(
      /approved KYC assessment is required/i,
    );
    expect(screen.getByTestId('b02-financial-activity-next').textContent).toMatch(
      /Next action: fix the unmet requirement/i,
    );
    // The answer stays scoped to admission, so it cannot be read as a recorded decision.
    expect(screen.getByTestId('b02-financial-activity').textContent).toMatch(
      /not a recorded eligibility decision/i,
    );
    authorized.unmount();

    render(<CustomerRegistrationReviewPanel review={refusing} />);
    expect(screen.getByTestId('b02-financial-activity-next').textContent).toMatch(
      /Next action: none for you/i,
    );
  });

  it('separates the customer-owned claim and wallet step from activation blockers', () => {
    render(<CustomerRegistrationReviewPanel review={activated} />);

    const answers = screen.getByTestId('b02-customer-outstanding');
    expect(answers.textContent).toMatch(/Wallet setup/);
    expect(answers.textContent).toMatch(/own app/i);
    // The wallet step is outstanding, yet nothing is listed as a reason activation cannot happen.
    expect(deriveStaffActivationReadiness(activated).outstanding).toHaveLength(0);
    expect(screen.getByTestId('b02-activation-state').textContent).not.toMatch(
      /outstanding requirement/i,
    );
  });

  it('names financial eligibility separately from activation completeness', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'NOT_ELIGIBLE' }}
      />,
    );
    const eligibility = screen.getByTestId('b02-financial-activity');
    // "Would refuse" is the admission gate answering, never a recorded decision refusing.
    expect(eligibility.textContent).toMatch(/Would refuse/);
    expect(eligibility.textContent).toMatch(/may not transact/i);
    // Activation is still complete: the two questions have different answers.
    expect(screen.getByTestId('b02-activation-state').textContent).toMatch(/Complete/);
  });

  it("keeps staff activation out of the customer's own to-do list", () => {
    // The draft is the case that used to leak: `account_active` is OUTSTANDING, and it appeared
    // under a heading claiming to be "the same list the customer sees", telling the customer to
    // do the one thing only staff can do.
    render(<CustomerRegistrationReviewPanel review={baseReview} />);

    const customerList = screen.getByTestId('b02-customer-requirements');
    expect(customerList.textContent).toMatch(/Wallet provisioned/);
    expect(customerList.textContent).not.toMatch(/Account activated by MonieNaija/);

    const staffList = screen.getByTestId('b02-staff-requirements');
    expect(staffList.textContent).toMatch(/Account activated by MonieNaija/);
    expect(staffList.textContent).not.toMatch(/Wallet provisioned/);

    // And the customer's answer strip repeats that separation.
    expect(screen.getByTestId('b02-customer-outstanding').textContent).not.toMatch(
      /Account activated by MonieNaija/,
    );
  });

  it('does not list the customer step as a staff blocker when activation is complete', () => {
    render(<CustomerRegistrationReviewPanel review={activated} />);
    expect(screen.getByTestId('b02-staff-requirements').textContent).not.toMatch(
      /Wallet provisioned/,
    );
    expect(deriveStaffActivationReadiness(activated).afterActivation.map((i) => i.code)).toEqual([
      'wallet',
    ]);
  });

  it('keeps a genuinely blocked draft blocked and names what must be resolved', () => {
    const blocked: RegistrationReview = {
      ...baseReview,
      activatable: false,
      requirements: [
        { code: 'phone_verified', label: 'Phone verified', state: 'OUTSTANDING' },
        { code: 'account_active', label: 'Account activated by MonieNaija', state: 'OUTSTANDING' },
        { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
      ],
      outstanding: ['phone_verified', 'account_active', 'wallet'],
    };
    render(<CustomerRegistrationReviewPanel review={blocked} />);
    const state = screen.getByTestId('b02-activation-state');
    expect(state.textContent).toMatch(/Not possible yet/);
    expect(state.textContent).toMatch(/Next action: resolve/i);
    // Only the pre-activation requirement counts; activation and the wallet are not "fix it" items.
    expect(deriveStaffActivationReadiness(blocked).outstanding.map((item) => item.code)).toEqual([
      'phone_verified',
    ]);
    expect(screen.queryByText('Ready to activate')).toBeNull();
  });
});
