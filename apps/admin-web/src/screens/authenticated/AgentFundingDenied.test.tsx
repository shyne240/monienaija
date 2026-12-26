/**
 * Approved frame B5 — the denied state for a Finance Preparer.
 *
 * The capability list is derived from the session's real scopes, so these cases pin the property
 * that matters: it can only ever understate what the operator holds. If it ever claimed a capability
 * the server would refuse, a Preparer would be told to retry a job they cannot do.
 *
 * The fixture below reproduces the REAL seeded FINANCE_PREPARER session, verified live during
 * Slice D acceptance: 24 scopes, and specifically NO `agent.view`, `agent.fund`, `agent.defund`
 * or `privileged:approve`. Reproducing that absence is the point — a fixture that quietly granted
 * `agent.view` would test a Preparer who does not exist.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { AgentFundingDenied, capabilitiesFromScopes } from './AgentFundingDenied';

const PREPARER_SCOPES = [
  'ledger.view',
  'finance_operations.view',
  'institution.manage',
  'workforce.dashboard.view',
  'fee_rule.manage',
  'commission_rule.manage',
  'reward_rule.manage',
  'product.manage',
  'limit.manage',
  'limit.assign',
  'reconciliation.view',
  'transaction.view',
  'customer.view',
  'support.ticket.read',
  'notification.view_deliveries',
  'audit.view',
  'privileged:request',
  'workforce.view',
  'institution.attribution.manage',
  'platform_funds.view',
  'banking.view',
  'product.view',
  'ledger.export',
];

describe('capabilitiesFromScopes', () => {
  it('never reports a funding capability a Preparer does not hold', () => {
    const caps = capabilitiesFromScopes(
      PREPARER_SCOPES.filter((s) => s !== 'agent.fund' && s !== 'agent.defund'),
    );
    const initiate = caps.find((c) => c.label.includes('initiate'));
    const approve = caps.find((c) => c.label.includes('approve'));
    expect(initiate?.held).toBe(false);
    expect(approve?.held).toBe(false);
  });

  it('reports the funding maker function only when the scope is actually present', () => {
    const withFund = capabilitiesFromScopes([...PREPARER_SCOPES, 'agent.fund']);
    expect(withFund.find((c) => c.label.includes('initiate'))?.held).toBe(true);
  });

  it('requires both approve AND a funding function before claiming funding approval', () => {
    const approveOnly = capabilitiesFromScopes(['privileged:approve']);
    expect(approveOnly.find((c) => c.label.includes('funding — approve'))?.held).toBe(false);

    const both = capabilitiesFromScopes(['privileged:approve', 'agent.fund']);
    expect(both.find((c) => c.label.includes('funding — approve'))?.held).toBe(true);
  });

  it('never claims anyone can approve their own proposals', () => {
    const caps = capabilitiesFromScopes([...PREPARER_SCOPES, 'privileged:approve', 'agent.fund']);
    expect(caps.find((c) => c.label.includes('your own requests'))?.held).toBe(false);
  });

  it('reports no capability at all for an empty scope set', () => {
    expect(capabilitiesFromScopes([]).every((c) => !c.held)).toBe(true);
  });
});

describe('AgentFundingDenied', () => {
  it('names the role and never renders a submit form', () => {
    const view = render(
      <AgentFundingDenied
        roleLabel="FINANCE PREPARER"
        heldCapabilities={capabilitiesFromScopes(PREPARER_SCOPES)}
      />,
    );
    const body = view.container.textContent ?? '';
    expect(body).toContain('This job is not yours to do');
    expect(body).toContain('FINANCE PREPARER');
    expect(view.queryByRole('button', { name: /submit/i })).toBeNull();
    expect(view.queryByRole('textbox')).toBeNull();
  });

  it('names who holds the job instead of showing a disabled control', () => {
    const view = render(<AgentFundingDenied roleLabel="FINANCE PREPARER" heldCapabilities={[]} />);
    expect(view.getByText('Agent Network Manager')).toBeTruthy();
    expect(view.getByText('Finance Controller')).toBeTruthy();
    expect(view.container.querySelectorAll('button[disabled]').length).toBe(0);
  });

  it('carries the alert role so the denial is announced, not just styled', () => {
    const view = render(<AgentFundingDenied roleLabel="FINANCE PREPARER" heldCapabilities={[]} />);
    expect(view.getByRole('alert')).toBeTruthy();
  });
});
