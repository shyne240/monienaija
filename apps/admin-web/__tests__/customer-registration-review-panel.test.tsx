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
    expect(screen.getByText(/All of these must be done before the account can open\. The customer makes their own wallet in the app\./i)).toBeTruthy();
    // Operators were shown a raw API route; the guidance must name the action, not the endpoint.
    expect(screen.queryByText('PATCH /api/v1/customers/:id')).toBeNull();
    expect(document.body.textContent).not.toMatch(/PATCH \/api/);
    expect(screen.getByTestId('b02-activation-boundary').textContent).toMatch(
      /To open the account, use Activate on their Overview tab\./i,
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
    expect(screen.getByText(/Not the usual class for their level/i)).toBeTruthy();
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

    const requirements = screen.getByRole('region', { name: "What is needed" });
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
      screen.getByText(
        /thing\(s\) could not be checked\. Do not open the account until they are clear\./i,
      ),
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

    const blockers = screen.getByRole('region', { name: "What is blocking them" });
    expect(within(blockers).getByText("Frozen")).toBeTruthy();
    expect(within(blockers).getByText('ID already used by someone else')).toBeTruthy();
    expect(within(blockers).getByText('2')).toBeTruthy();
  });

  it('shows loading and error states without implying a decision', () => {
    const view = render(<CustomerRegistrationReviewPanel review={null} loading />);
    expect(screen.getByText("Loading…")).toBeTruthy();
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
      'Open',
    );
    expect(screen.queryByText('Ready to activate')).toBeNull();
    expect(screen.getByTestId('b02-activation-state').textContent).toMatch(
      /Staff activationComplete/i,
    );
    expect(screen.getByTestId('b02-lifecycle-status').textContent).toBe('Active');
  });

  it('reports the three transaction-access outcomes in plain words, with each transaction re-checked', () => {
    const allowed = render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'ELIGIBLE' }}
      />,
    );
    const allowedAnswer = screen.getByTestId('b02-financial-activity');
    expect(allowedAnswer.textContent).toMatch(/Can they send money\?/);
    expect(allowedAnswer.textContent).toMatch(/Can send money/);
    // Each attempt is checked again: the answer is today's, not a standing permission.
    expect(allowedAnswer.textContent).toMatch(
      /Each payment is still checked when they make it\./i,
    );
    expect(allowedAnswer.textContent).not.toMatch(/Transaction gate at admission|Would admit/);
    allowed.unmount();

    render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'NOT_ELIGIBLE' }}
      />,
    );
    const blockedAnswer = screen.getByTestId('b02-financial-activity');
    expect(blockedAnswer.textContent).toMatch(/Cannot send money/);
    expect(blockedAnswer.textContent).toMatch(
      /This customer cannot send money right now\. It is checked again each time they try\./i,
    );
    expect(blockedAnswer.getAttribute('data-outcome')).toBe('BLOCKED');
  });

  it('separates "could not check" from a block', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'UNAVAILABLE' }}
      />,
    );
    const answer = screen.getByTestId('b02-financial-activity');
    expect(answer.textContent).toMatch(/We could not check this customer just now\./i);
    // Neither a pass nor a refusal, and it must say so.
    expect(answer.textContent).toMatch(/neither a pass nor a block/i);
    expect(answer.textContent).not.toMatch(/Transactions blocked|Passes the current/);
    expect(answer.getAttribute('data-outcome')).toBe('UNDETERMINED');
  });

  it('gives an operator a step they can take, and says so plainly when there is none', () => {
    const restricted = {
      ...activated,
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      financialEligibilityMessage:
        'Customer commercial configuration requires review before financial access',
      restrictions: { active: ['CONFIGURATION_REVIEW'] },
    };
    // ISSUE #85: a supported control now exists on the same page, so an authorized operator is
    // sent to it rather than told the product offers nothing. It still must not claim the
    // configuration has been fixed — that is the recovery card's answer, not this one's.
    const authorized = render(
      <CustomerRegistrationReviewPanel
        review={restricted}
        canGovernActivation
        canRecoverConfiguration
      />,
    );
    const next = screen.getByTestId('b02-financial-activity-next').textContent ?? '';
    expect(next).toMatch(/What to do: open Fix fees and limits below\./i);
    expect(next).toMatch(
      /Fix fees and limits, below, checks again and removes the block once every service has a fee and all five limits\. Until then they cannot send money\./i,
    );
    // Never a named owner: no team can be handed this case, and the governance card beside this
    // one used to name "risk/compliance" for the same restriction.
    expect(next).not.toMatch(/No supported action lifts/i);
    expect(next).not.toMatch(/risk\/compliance|commercial configuration owner/i);
    // The customer is ACTIVE, so the restriction cannot be an activation problem. Saying
    // activation was still blocked beside "Staff activation: Complete" was the contradiction.
    expect(next).toMatch(
      /This customer is blocked because of fees or limits\. Their account is already open, so that is not the problem\./i,
    );
    expect(next).not.toMatch(/stays blocked|still blocked|activation cannot/i);
    authorized.unmount();

    // An operator who may govern activation but not commercial configuration is told the action
    // exists and whose permission it needs — never that the action does not exist.
    render(<CustomerRegistrationReviewPanel review={restricted} canGovernActivation />);
    const withoutRecovery = screen.getByTestId('b02-financial-activity-next').textContent ?? '';
    expect(withoutRecovery).toMatch(
      /Your role cannot press Check again\. Ask someone whose role can change customer classes\./i,
    );
    expect(withoutRecovery).toMatch(/Fix fees and limits/i);
    expect(withoutRecovery).not.toMatch(/No supported action lifts/i);
  });

  it('keeps the raw status codes available for support without leading with them', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{
          ...activated,
          financialEligibility: 'NOT_ELIGIBLE',
          financialEligibilityReason: 'GATE_DENIED',
          financialEligibilityMessage: 'Customer is not eligible for financial access',
        }}
      />,
    );
    const details = screen.getByTestId('b02-financial-activity-details');
    expect(details.textContent).toMatch(/For the technical team/i);
    expect(details.textContent).toMatch(/GATE_DENIED/);
    expect(details.textContent).toMatch(/NOT_ELIGIBLE/);
    // The plain outcome leads; the codes are behind a disclosure.
    const answer = screen.getByTestId('b02-financial-activity');
    expect(answer.textContent).toMatch(/Cannot send money/);
  });

  it('uses the same plain status in the summary tiles, with the raw code only in the details', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{
          ...activated,
          financialEligibility: 'NOT_ELIGIBLE',
          financialEligibilityReason: 'GATE_DENIED',
        }}
      />,
    );
    const tile = screen.getByTestId('b02-summary-transaction-access');
    // The tile repeats the plain outcome instead of leading with NOT_ELIGIBLE...
    expect(tile.textContent).toMatch(/Cannot send money/);
    expect(tile.textContent).not.toMatch(/NOT_ELIGIBLE|GATE_DENIED/);
    // ...while the raw codes stay available to support in the disclosure.
    const details = screen.getByTestId('b02-financial-activity-details');
    expect(details.textContent).toMatch(/NOT_ELIGIBLE/);
    expect(details.textContent).toMatch(/GATE_DENIED/);
  });

  it('does not claim a passing check means the customer can transact today', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'ELIGIBLE' }}
      />,
    );
    const answer = screen.getByTestId('b02-financial-activity');
    expect(answer.textContent).toMatch(/Can send money/);
    // The pass is a statement about the check, not a promise about a transaction.
    expect(answer.textContent).toMatch(/not a claim that they can transact today/i);
    expect(answer.textContent).toMatch(
      /Each payment is still checked when they make it\./i,
    );
    // A pass carries no remedy, because there is nothing to fix.
    expect(screen.queryByTestId('b02-financial-activity-next')).toBeNull();
  });

  it('never says activation is still blocked for a customer whose activation is complete', () => {
    // The active fixture exactly: ACTIVE, CONFIGURATION_REVIEW set, gate refusing.
    const blockedActive = {
      ...activated,
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      financialEligibilityMessage:
        'Customer commercial configuration requires review before financial access',
      restrictions: { active: ['CONFIGURATION_REVIEW'] },
    };
    render(<CustomerRegistrationReviewPanel review={blockedActive} canGovernActivation />);
    const card = screen.getByTestId('b02-activation-state').closest('article') as HTMLElement;
    expect(card.textContent).not.toMatch(/stays blocked|still blocked|activation cannot/i);
    // The two questions are answered separately and both say the truth for this fixture.
    expect(screen.getByTestId('b02-activation-state').textContent).toMatch(/Yes/);
    expect(screen.getByTestId('b02-financial-activity').textContent).toMatch(
      /Cannot send money/,
    );
    expect(screen.getByTestId('b02-financial-activity-next').textContent).toMatch(
      /This customer is blocked because of fees or limits\. Their account is already open, so that is not the problem\./i,
    );
  });

  it("tells a draft customer's operator that activation cannot complete while the block holds", () => {
    const blockedDraft = {
      ...baseReview,
      customerStatus: 'DRAFT',
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      restrictions: { active: ['CONFIGURATION_REVIEW'] },
    };
    render(<CustomerRegistrationReviewPanel review={blockedDraft} canGovernActivation />);
    const next = screen.getByTestId('b02-financial-activity-next').textContent ?? '';
    expect(next).toMatch(
      /This customer is blocked because of fees or limits, and their account cannot be opened until that is fixed\./i,
    );
    expect(next).not.toMatch(/already complete/i);
  });

  it('never tells the operator to find an activation permission for a customer who is already ACTIVE', () => {
    // `activated` is ACTIVE, so `customer.activate` governs a transition that already happened.
    // Sending an operator to a colleague who holds it is a dead end; this panel used to do exactly
    // that, and also claimed staff activation was "refused" by a configuration hold.
    const configurationHold = {
      ...activated,
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityMessage:
        'Customer commercial configuration requires review before financial access',
      restrictions: { active: ['CONFIGURATION_REVIEW'] },
    };

    // Neither permission held: the remedy still names the control that exists and the permission
    // that control actually checks.
    render(<CustomerRegistrationReviewPanel review={configurationHold} />);
    const unsigned = screen.getByTestId('b02-financial-activity-next').textContent ?? '';
    expect(unsigned).toMatch(
      /Fix fees and limits, below, checks again and removes the block once every service has a fee and all five limits\. Until then they cannot send money\./i,
    );
    expect(unsigned).toMatch(
      /Your role cannot press Check again\. Ask someone whose role can change customer classes\./i,
    );
    expect(unsigned).not.toMatch(/customer\.activate/i);

    // Requirement-level guidance must not resurrect the activation claim either.
    expect(screen.queryByText(/staff activation is refused/i)).toBeNull();
  });

  it('names the gate reason and the next action for a refusing gate, scoped to the permission', () => {
    const refusing = {
      ...activated,
      financialEligibility: 'NOT_ELIGIBLE',
      financialEligibilityReason: 'GATE_DENIED',
      financialEligibilityMessage:
        'Customer is not eligible for financial access: approved KYC assessment is required',
    };
    const authorized = render(
      <CustomerRegistrationReviewPanel review={refusing} canGovernActivation />,
    );
    // The reason is the gate's own operator-facing message, not just the word "NOT_ELIGIBLE".
    expect(screen.getByTestId('b02-financial-activity-reason').textContent).toMatch(
      /approved KYC assessment is required/i,
    );
    expect(screen.getByTestId('b02-financial-activity-next').textContent).toMatch(
      /Next action: complete the unmet KYC requirement/i,
    );
    // The answer stays scoped to admission, so it cannot be read as a recorded decision.
    expect(screen.getByTestId('b02-financial-activity').textContent).toMatch(
      /This customer cannot send money right now\. It is checked again each time they try\./i,
    );
    authorized.unmount();

    // The customer is already ACTIVE, so `customer.activate` is not what this operator is missing.
    // The gate named a KYC requirement, which is a fact anyone with `customer.view` can act on, so
    // the guidance is that requirement — not "go and find someone who can activate".
    render(<CustomerRegistrationReviewPanel review={refusing} />);
    const withoutActivation = screen.getByTestId('b02-financial-activity-next').textContent ?? '';
    expect(withoutActivation).toMatch(/complete the unmet KYC requirement/i);
    expect(withoutActivation).not.toMatch(/customer\.activate permission/i);
  });

  it('separates the customer-owned claim and wallet step from activation blockers', () => {
    render(<CustomerRegistrationReviewPanel review={activated} />);

    const answers = screen.getByTestId('b02-customer-outstanding');
    expect(answers.textContent).toMatch(/Wallet setup/);
    expect(answers.textContent).toMatch(/in the app/i);
    // The wallet step is outstanding, yet nothing is listed as a reason activation cannot happen.
    expect(deriveStaffActivationReadiness(activated).outstanding).toHaveLength(0);
    expect(screen.getByTestId('b02-activation-state').textContent).not.toMatch(
      /Some things are still missing \(see below\), so the account cannot be opened yet\./i,
    );
  });

  it('tells an operator the exact tab and action to activate, not a route name', () => {
    const ready = {
      ...baseReview,
      customerStatus: 'DRAFT',
      activatable: true,
      requirements: baseReview.requirements.filter(
        (requirement) => requirement.state === 'MET' || requirement.code === 'wallet',
      ),
    };
    render(<CustomerRegistrationReviewPanel review={ready} />);
    const next = screen.getByTestId('b02-activation-state').textContent ?? '';
    expect(next).toMatch(/Overview tab/);
    expect(next).toMatch(/What to do: open the Overview tab above and choose Activate\./i);
    // A route name is not something a member of staff can click.
    expect(next).not.toMatch(/governed lifecycle route/i);
  });

  it('names financial eligibility separately from activation completeness', () => {
    render(
      <CustomerRegistrationReviewPanel
        review={{ ...activated, financialEligibility: 'NOT_ELIGIBLE' }}
      />,
    );
    const eligibility = screen.getByTestId('b02-financial-activity');
    // A plain block outcome, never a recorded decision refusing.
    expect(eligibility.textContent).toMatch(/Cannot send money/);
    expect(eligibility.textContent).toMatch(
      /This customer cannot send money right now\. It is checked again each time they try\./i,
    );
    // The block is the live check; it must not be described as an operator's decision.
    expect(eligibility.textContent).toMatch(
      /This customer cannot send money right now\. It is checked again each time they try\./i,
    );
    // Activation is still complete: the two questions have different answers.
    expect(screen.getByTestId('b02-activation-state').textContent).toMatch(/Yes/);
  });

  it("keeps staff activation out of the customer's own to-do list", () => {
    // The draft is the case that used to leak: `account_active` is OUTSTANDING, and it appeared
    // under a heading claiming to be "the same list the customer sees", telling the customer to
    // do the one thing only staff can do.
    render(<CustomerRegistrationReviewPanel review={baseReview} />);

    const customerList = screen.getByTestId('b02-customer-requirements');
    expect(customerList.textContent).toMatch(/Wallet provisioned/i);
    expect(customerList.textContent).not.toMatch(/Account activated by MonieNaija/);

    // Neither the lifecycle step nor the wallet is staff work, and both used to be counted inside
    // the staff denominator while only one of them was listed. Neither is in the staff list now.
    const staffList = screen.getByTestId('b02-staff-requirements');
    expect(staffList.textContent).not.toMatch(/Account activated by MonieNaija/);
    expect(staffList.textContent).not.toMatch(/Wallet made/i);

    // The header must count exactly the list under it, not a wider set.
    const header = screen.getByTestId('b02-staff-requirements-count').textContent ?? '';
    const claimed = header.match(/(\d+) of (\d+)/);
    expect(claimed).toBeTruthy();
    const listed = staffList.querySelectorAll('li').length;
    expect(Number(claimed?.[2])).toBe(listed);

    // And the customer's answer strip repeats that separation.
    expect(screen.getByTestId('b02-customer-outstanding').textContent).not.toMatch(
      /Account activated by MonieNaija/,
    );
  });

  it('does not list the customer step as a staff blocker when activation is complete', () => {
    render(<CustomerRegistrationReviewPanel review={activated} />);
    expect(screen.getByTestId('b02-staff-requirements').textContent).not.toMatch(
      /Wallet provisioned/i,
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
    expect(state.textContent).toMatch(/What to do: fix/i);
    // Only the pre-activation requirement counts; activation and the wallet are not "fix it" items.
    expect(deriveStaffActivationReadiness(blocked).outstanding.map((item) => item.code)).toEqual([
      'phone_verified',
    ]);
    expect(screen.queryByText('Ready to activate')).toBeNull();
  });
});
