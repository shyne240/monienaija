/** @jest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { Amount, Instant, Percent } from '../src/design-system/amount';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ResultReceipt,
  StaleConflictState,
  UncertainWriteState,
  UnavailableState,
  UnsavedState,
  ValidationState,
} from '../src/design-system/workflow-states';
import {
  describeAmount,
  formatBasisPoints,
  formatExactAmount,
  formatInstant,
  nairaInputToMinor,
} from '../src/utils/operator-display';

/**
 * The shared workflow states carry a *semantic* contract, not just a visual one, and these tests
 * pin the parts that are easy to break silently.
 *
 * The failure these guard against is specific: the current application renders a failed read and
 * an empty read with the same markup, and renders an unconfigured amount as `0`. Both defects are
 * invisible in code review because something always renders. So the assertions below are mostly
 * *negative* — that a string does not appear, that a zero is not produced — because "correct"
 * here means "did not fall back to the misleading value".
 */

describe('money is exact and never implies a value that does not exist', () => {
  it('renders the exact naira amount with kobo, without rounding', () => {
    render(<Amount minorUnits="5000000" currency="NGN" />);
    expect(screen.getByText('₦50,000.00').textContent).toBe('₦50,000.00');
  });

  it('does not render ₦0.00 when no amount is configured', () => {
    const { container } = render(<Amount minorUnits={null} currency="NGN" />);
    expect(container.textContent).toBe("Not set up");
    expect(container.textContent).not.toContain('₦0.00');
    // A bare dash is also read as zero by operators, so it must not be the fallback either.
    expect(container.textContent).not.toBe('-');
  });

  it('treats empty string and undefined as unconfigured, not as zero', () => {
    for (const value of ['', undefined, null]) {
      expect(describeAmount(value, 'NGN').state).toBe('unconfigured');
    }
  });

  it('distinguishes an unreadable amount from a missing one', () => {
    const { container } = render(<Amount minorUnits="not-a-number" currency="NGN" />);
    expect(container.textContent).toContain('Unreadable amount');
    expect(describeAmount('not-a-number', 'NGN').state).toBe('invalid');
  });

  it('keeps a negative amount negative rather than rendering its magnitude', () => {
    expect(formatExactAmount('-125000', 'NGN')).toBe('-₦1,250.00');
  });

  it('renders a rate as a percentage with both decimals', () => {
    expect(formatBasisPoints(250)).toBe('2.50%');
    // 2.5% and 2.50% must not collapse to the same string if their precision differs.
    expect(formatBasisPoints(200)).toBe('2.00%');
    expect(formatBasisPoints(null)).toBeNull();
  });

  it('labels the timezone on every instant', () => {
    const lagos = formatInstant('2026-12-13T14:32:07Z', 'Africa/Lagos');
    expect(lagos).toContain('Africa/Lagos');
    const utc = formatInstant('2026-12-13T14:32:07Z', 'UTC');
    expect(utc).toContain("UTC");
    // Lagos is UTC+1, so the same instant must differ between the two renderings.
    expect(lagos).not.toBe(utc);
  });

  it('renders a missing instant as absent rather than as the current time', () => {
    const { container } = render(<Instant iso={null} />);
    expect(container.textContent).toBe('No time recorded');
  });

  it('rejects naira input that would reach a payload as a different number', () => {
    // Each of these parses to a number under parseFloat but is not what the operator typed.
    expect(nairaInputToMinor('1e3')).toHaveProperty('error');
    expect(nairaInputToMinor('1.005')).toHaveProperty('error');
    expect(nairaInputToMinor('12.345')).toHaveProperty('error');
    expect(nairaInputToMinor('')).toHaveProperty('error');
    expect(nairaInputToMinor('-500')).toHaveProperty('error');
    // And the accepted form is exact.
    expect(nairaInputToMinor('50000.5')).toEqual({ minorUnits: '5000050' });
    expect(nairaInputToMinor('1,000.00')).toEqual({ minorUnits: '100000' });
  });
});

describe('the eight workflow states stay distinguishable', () => {
  it('X01 loading announces itself as busy and retains the selected context', () => {
    render(<LoadingState label="Loading the directory" retainedContext={<span>Scope: A</span>} />);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Scope: A')).toBeTruthy();
  });

  it('X02 empty states that the read succeeded and shows the applied filters', () => {
    render(
      <EmptyState
        title="No customers match this search"
        description="The search completed and found no matching records."
        appliedFilters={['Status: Active']}
      />,
    );
    expect(screen.getByText(/search completed/i)).toBeTruthy();
    expect(screen.getByText('Status: Active')).toBeTruthy();
  });

  it('a failed read is a separate component and never renders as empty', () => {
    render(<ErrorState description="The directory did not respond." correlationId="req_1" />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/Nobody is waiting/i)).toBeNull();
    expect(screen.getByText('req_1')).toBeTruthy();
  });

  it('X03 denied names the required function and offers a way back', () => {
    const onBack = jest.fn();
    render(<DeniedState requiredFunction="customer.view" onBack={onBack} />);
    expect(screen.getByText('customer.view')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /\. Nothing was sent\. Go back and choose again\./i }));
    expect(onBack).toHaveBeenCalled();
  });

  it('X04 validation lists each field and confirms the draft survived', () => {
    render(
      <ValidationState
        issues={[{ field: 'Funding amount', message: 'Two decimals at most.', fieldId: 'amt' }]}
      />,
    );
    expect(screen.getByText('Funding amount')).toBeTruthy();
    expect(screen.getByText(/everything you entered has been kept/i)).toBeTruthy();
    // The field name links to the control so focus can be moved to it.
    expect(screen.getByRole('link', { name: 'Funding amount' }).getAttribute('href')).toBe('#amt');
  });

  it('X05 unavailable says explicitly that it is not a zero value', () => {
    const { container } = render(
      <UnavailableState
        title="No fee is configured"
        description="No active rule exists."
        dependency="fee_rule: NOT_CONFIGURED"
      />,
    );
    expect(screen.getByText(/This is not zero\. We do not know it until it is set up\./i)).toBeTruthy();
    expect(container.textContent).not.toContain('₦0');
  });

  it('X06 uncertain write offers reconcile and does not offer a retry', () => {
    const onReconcile = jest.fn();
    render(
      <UncertainWriteState
        requestReference="fund_req_1"
        attemptedAction="Agent funding of ₦50,000.00"
        onReconcile={onReconcile}
      />,
    );
    expect(screen.getByText('fund_req_1')).toBeTruthy();
    // The dangerous affordance is absent by construction: no "submit again" control exists.
    expect(screen.queryByRole('button', { name: /submit again|retry/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /check whether it was applied/i }));
    expect(onReconcile).toHaveBeenCalled();
  });

  it('X07 stale conflict shows both versions so approval can be matched', () => {
    render(<StaleConflictState yourVersion="4" currentVersion="5" />);
    expect(screen.getByText('Version 4')).toBeTruthy();
    expect(screen.getByText('Version 5')).toBeTruthy();
    expect(screen.getByText(/Someone changed this while you were working\. What you typed is kept\. Load the latest one and put your changes in again\./i)).toBeTruthy();
  });

  it('X08 unsaved is a status marker rather than a modal', () => {
    render(<UnsavedState description="Profile edits not yet saved." />);
    expect(screen.getByRole('status').textContent).toContain('Profile edits not yet saved.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('X03 denied can carry screen-specific copy without losing the required function', () => {
    render(
      <DeniedState
        title="Access restricted"
        description="Recovery needs an ADMINISTRATOR MFA session."
        requiredFunction="workforce.super_admin.recover"
        scopeContext="Your roles: SUPPORT"
      />,
    );
    expect(screen.getByText('Access restricted')).toBeTruthy();
    expect(screen.getByText('workforce.super_admin.recover')).toBeTruthy();
    expect(screen.getByText('Your roles: SUPPORT')).toBeTruthy();
  });

  it('X04 validation summary can be the aria-describedby target', () => {
    const { container } = render(
      <ValidationState
        id="login-error"
        issues={[{ field: 'Password', message: 'Password is required.', fieldId: 'pw' }]}
      />,
    );
    expect(container.querySelector('#login-error')?.getAttribute('role')).toBe('alert');
  });

  it('X06 without a returned reference says so instead of inventing one', () => {
    render(
      <UncertainWriteState
        attemptedAction="The recovery request"
        description="A fresh read cannot exclude a late commit."
        actions={<button type="button">I reviewed the audit records</button>}
      />,
    );
    expect(screen.getByText(/There is no request number\. Check the record and the activity log\./i)).toBeTruthy();
    expect(screen.getByText(/cannot exclude a late commit/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /submit again|retry/i })).toBeNull();
    expect(screen.getByRole('button', { name: /i reviewed the audit records/i })).toBeTruthy();
  });

  it('the receipt separates submitted from approved and executed', () => {
    render(
      <ResultReceipt
        title="Funding request submitted"
        description="The request is waiting for an independent checker. No money has moved yet."
        facts={[{ label: 'Request reference', value: 'fund_req_1' }]}
      />,
    );
    expect(screen.getByText(/no money has moved yet/i)).toBeTruthy();
    expect(screen.getByText('fund_req_1')).toBeTruthy();
  });
});

describe('percent and instant primitives degrade honestly', () => {
  it('renders an unconfigured rate as not configured', () => {
    const { container } = render(<Percent basisPoints={null} />);
    expect(container.textContent).toBe("Not set up");
  });

  it('renders an invalid instant string as absent', () => {
    expect(formatInstant('not-a-date')).toBeNull();
  });
});
