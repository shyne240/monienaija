import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentClassAssignmentPanel } from '../src/components/AgentClassAssignmentPanel';
import { AgentTransactionPinSupportPanel } from '../src/components/AgentTransactionPinSupportPanel';

test('production-style class panel identifies the current class and keeps reclassification policy blocked', () => {
  render(
    <AgentClassAssignmentPanel
      agentId="agent"
      currentClassId="class-1"
      availableClasses={[{ id: 'class-1', code: 'STANDARD', name: 'Standard', isActive: true }]}
      canManageClasses
    />,
  );
  expect(screen.getByText("Class now")).toBeTruthy();
  // Panel shows the class name only; the technical code lives in Diagnostics (identifier rule).
  expect(screen.getByText('Standard')).toBeTruthy();
  // Without an injected reclassification workflow the panel stays a presentational boundary — it
  // explains that the governed switch is not wired into THIS session rather than claiming the
  // backend endpoint does not exist (it does: POST /internal/agents/:id/class).
  expect(screen.getByTestId('agent-reclassify-dependency').textContent).toContain(
    'not enabled in this console session',
  );
  expect(
    (screen.getByRole('button', { name: 'Reclassify Agent (Policy blocked)' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.queryByLabelText('Target Agent class')).toBeNull();
});

test('production-style PIN panel shows its security boundary and both controls disabled', () => {
  render(<AgentTransactionPinSupportPanel agentId="agent" canManageSupport />);
  expect(screen.getByTestId('agent-pin-support-dependency').textContent).toContain(
    'dual-control governance policy',
  );
  expect(
    (screen.getByRole('button', { name: "Check the PIN (not available yet)" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole('button', {
        name: 'Clear PIN Lockout (Policy blocked)',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

test('injected status-only workflow makes lack of unlock action explicit', async () => {
  const load = jest.fn().mockResolvedValue({ agentId: 'agent', status: 'LOCKED' });
  render(<AgentTransactionPinSupportPanel agentId="agent" canManageSupport loadPinStatus={load} />);
  expect(screen.getByText(/Check the PIN first\./i)).toBeTruthy();
  expect(screen.getByText(/You cannot unlock the PIN from here\./i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: "Check the PIN" }));
  expect(await screen.findByText("Locked")).toBeTruthy();
  expect(screen.queryByRole('button', { name: "Unlock the PIN" })).toBeNull();
});

test('panels preserve their permission restrictions', () => {
  const reclassify = jest.fn();
  const view = render(
    <AgentClassAssignmentPanel
      agentId="agent"
      currentClassId={null}
      availableClasses={[]}
      canManageClasses={false}
      onReclassify={reclassify}
    />,
  );
  expect(screen.getByText(/Your role does not include changing agent classes\./i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reclassify Agent' })).toBeNull();
  view.unmount();
  render(<AgentTransactionPinSupportPanel agentId="agent" canManageSupport={false} />);
  expect(
    screen.queryByRole('region', { name: 'Agent Transaction PIN support controls' }),
  ).toBeNull();
  expect(reclassify).not.toHaveBeenCalled();
});

test('G15 unlock success with a failed refresh is not reported as a failed unlock', async () => {
  const load = jest
    .fn()
    .mockResolvedValueOnce({ agentId: 'agent', status: 'LOCKED' })
    .mockRejectedValueOnce(new Error('refresh boom'))
    .mockResolvedValueOnce({ agentId: 'agent', status: 'ACTIVE' });
  const unlock = jest.fn().mockResolvedValue(undefined);
  render(
    <AgentTransactionPinSupportPanel
      agentId="agent"
      canManageSupport
      loadPinStatus={load}
      onUnlockPin={unlock}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: "Check the PIN" }));
  expect(await screen.findByText("Locked")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Why you are unlocking it"), {
    target: { value: 'Verified identity on SUP-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: "Unlock the PIN" }));
  expect(await screen.findByText(/The PIN is unlocked for agent agent\./i)).toBeTruthy();
  expect(await screen.findByText(/The PIN was unlocked, but this page could not be refreshed\. Check it again\./i)).toBeTruthy();
  expect(screen.queryByText(/Unable to unlock/i)).toBeNull();
  expect(unlock).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: "Check the PIN again" }));
  expect(await screen.findByText("Active")).toBeTruthy();
});

test('G15 an unverified PIN status is an error, not a rendered status', async () => {
  const load = jest.fn().mockResolvedValue({ agentId: 'agent', status: 'SOMETHING_ELSE' });
  render(<AgentTransactionPinSupportPanel agentId="agent" canManageSupport loadPinStatus={load} />);
  fireEvent.click(screen.getByRole('button', { name: "Check the PIN" }));
  expect(await screen.findByText(/This PIN is for a different agent\. Refresh\./i)).toBeTruthy();
  expect(screen.queryByText('SOMETHING_ELSE')).toBeNull();
});
