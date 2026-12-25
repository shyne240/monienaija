import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentClassAssignmentPanel } from '../src/components/AgentClassAssignmentPanel';

const classes = [
  { id: 'class-1', code: 'STANDARD', name: 'Standard', isActive: true },
  { id: 'class-2', code: 'PREMIUM', name: 'Premium', isActive: true },
];

const preview = (overrides: Record<string, unknown> = {}) =>
  ({
    agentId: 'agent-1',
    currentClass: null,
    targetClass: { id: 'class-2', code: 'PREMIUM', name: 'Premium', isActive: true },
    gains: [],
    losses: [
      { service: 'CASH_OUT', currentReason: 'ALLOWED', targetReason: 'SERVICE_NOT_PERMITTED' },
    ],
    unchanged: [],
    warnings: [],
    blockingReasons: [],
    canSwitch: true,
    writesPerformed: [],
    financialMutations: [],
    readonly: true,
    evaluatedAt: '2026-12-23T00:00:00.000Z',
    ...overrides,
  }) as never;

test('G26 a preview for another Agent or class is not shown and cannot be submitted from', () => {
  const onReclassify = jest.fn().mockResolvedValue(undefined);
  render(
    <AgentClassAssignmentPanel
      agentId="agent-1"
      currentClassId="class-1"
      availableClasses={classes}
      canManageClasses
      onReclassify={onReclassify}
      impactPreview={preview({ agentId: 'agent-2' })}
    />,
  );
  fireEvent.change(screen.getByLabelText("New class"), { target: { value: 'class-2' } });
  fireEvent.change(screen.getByLabelText("Reason for the change"), {
    target: { value: 'Move to premium' },
  });
  expect(screen.queryByTestId('agent-class-impact-preview')).toBeNull();
  expect(screen.getByText(/This is for a different agent or class, so it is not shown\./i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reclassify Agent' }));
  expect(onReclassify).not.toHaveBeenCalled();
});

test('G26 a failed impact preview blocks submission instead of bypassing acknowledgement', () => {
  const onReclassify = jest.fn().mockResolvedValue(undefined);
  render(
    <AgentClassAssignmentPanel
      agentId="agent-1"
      currentClassId="class-1"
      availableClasses={classes}
      canManageClasses
      onReclassify={onReclassify}
      impactPreviewError="Impact preview unavailable."
    />,
  );
  fireEvent.change(screen.getByLabelText("New class"), { target: { value: 'class-2' } });
  fireEvent.change(screen.getByLabelText("Reason for the change"), {
    target: { value: 'Move to premium' },
  });
  fireEvent.click(screen.getByRole('button', { name: "Change class" }));
  expect(screen.getByText(/could not be verified/)).toBeTruthy();
  expect(onReclassify).not.toHaveBeenCalled();
});

test('G26 readiness for another Agent is unverified, never permitted services', () => {
  render(
    <AgentClassAssignmentPanel
      agentId="agent-1"
      currentClassId="class-1"
      availableClasses={classes}
      canManageClasses={false}
      onReclassify={jest.fn()}
      readiness={
        {
          agentId: 'agent-2',
          currentClassId: 'class-1',
          currentClass: null,
          allowedServices: ['CASH_IN'],
          deniedServices: [],
          canOperate: true,
          evaluatedAt: '2026-12-23T00:00:00.000Z',
        } as never
      }
    />,
  );
  expect(screen.getByText(/We could not check what this agent can do\./i)).toBeTruthy();
  expect(screen.queryByText(/All 1 Agent services are permitted/)).toBeNull();
  expect(screen.getByText(/Your role does not include changing agent classes\./i)).toBeTruthy();
});

test('G27 a returned write is not saved until the reopened record confirms the class', async () => {
  const onReclassify = jest.fn().mockResolvedValue(undefined);
  const props = {
    agentId: 'agent-1',
    availableClasses: classes,
    canManageClasses: true,
    onReclassify,
    impactPreview: preview({ losses: [] }),
  };
  const { rerender } = render(<AgentClassAssignmentPanel {...props} currentClassId="class-1" />);
  fireEvent.change(screen.getByLabelText("New class"), { target: { value: 'class-2' } });
  fireEvent.change(screen.getByLabelText("Reason for the change"), {
    target: { value: 'Move to premium' },
  });
  fireEvent.click(screen.getByRole('button', { name: "Change class" }));
  expect(await screen.findByText('Agent class change submitted')).toBeTruthy();
  expect(screen.queryByText('Agent class updated.')).toBeNull();
  expect(screen.getByText(/We could not confirm the new class yet\. Open the agent again to check\./i)).toBeTruthy();

  rerender(<AgentClassAssignmentPanel {...props} currentClassId="class-2" />);
  expect(await screen.findByText('Agent class updated.')).toBeTruthy();
  expect(screen.getByText(/Saved\./i)).toBeTruthy();
  expect(screen.getByText('Premium (PREMIUM)')).toBeTruthy();
});

test('G27 malformed missing-configuration readiness is unverified, never rendered as fact', () => {
  render(
    <AgentClassAssignmentPanel
      agentId="agent-1"
      currentClassId="class-1"
      availableClasses={classes}
      canManageClasses={false}
      onReclassify={jest.fn()}
      readiness={
        {
          agentId: 'agent-1',
          currentClassId: 'class-1',
          currentClass: null,
          allowedServices: ['CASH_IN'],
          deniedServices: [],
          canOperate: true,
          evaluatedAt: '2026-12-23T00:00:00.000Z',
          missingConfiguration: [{ code: 'LIMIT', surface: 42, detail: 'Missing' }],
        } as never
      }
    />,
  );
  expect(screen.getByText(/We could not check what this agent can do\./i)).toBeTruthy();
  expect(screen.queryByTestId('agent-class-missing-configuration')).toBeNull();
});
