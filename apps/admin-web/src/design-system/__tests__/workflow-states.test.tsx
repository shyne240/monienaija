import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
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
} from '../workflow-states';

describe('Arena 24 shared workflow states X01–X08', () => {
  it('X01 keeps the selected context and announces a busy region', () => {
    render(
      <LoadingState
        label="Loading institution records"
        retainedContext={<span>DEMO-INSTITUTION</span>}
        rows={2}
      />,
    );

    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('DEMO-INSTITUTION')).toBeTruthy();
    expect(document.querySelectorAll('.mn-state__skeleton-row')).toHaveLength(2);
  });

  it('X02 is a successful empty result and preserves active filter context', () => {
    render(
      <EmptyState
        title="No matching records"
        description="The scoped read succeeded and returned no records."
        appliedFilters={['Status: OPEN']}
      />,
    );

    expect(screen.getByText('The scoped read succeeded and returned no records.')).toBeTruthy();
    expect(screen.getByText('Status: OPEN')).toBeTruthy();
  });

  it('X03 shows a denial and never includes restricted record content', () => {
    render(
      <DeniedState requiredFunction="institution.manage" scopeContext="No active assignment" />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/Nothing has been changed/i);
    expect(screen.getByText('institution.manage')).toBeTruthy();
    expect(screen.queryByText('Restricted institution payload')).toBeNull();
  });

  it('X04 names invalid fields and confirms the draft is retained', () => {
    render(
      <ValidationState
        issues={[
          { field: 'Evidence reference', message: 'Enter a reference.', fieldId: 'evidence-ref' },
        ]}
      />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/Everything you entered has been kept/i);
    expect(screen.getByRole('link', { name: 'Evidence reference' }).getAttribute('href')).toBe(
      '#evidence-ref',
    );
  });

  it('X05 says unavailable configuration is unknown, not zero', () => {
    render(
      <UnavailableState
        title="KYC approval is unavailable"
        description="No approved policy is published."
        dependency="published tier-policy version"
      />,
    );

    expect(screen.getByRole('status').textContent).toMatch(/This is not zero\. We do not know it until it is set up\./i);
    expect(screen.getByText('published tier-policy version')).toBeTruthy();
  });

  it('X06 exposes reconciliation, not a second-write retry', () => {
    const reconcile = jest.fn();
    render(
      <UncertainWriteState
        requestReference="req-a34-example"
        attemptedAction="Institution lifecycle change"
        onReconcile={reconcile}
      />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/Do not submit it again/i);
    fireEvent.click(screen.getByRole('button', { name: 'Check whether it was applied' }));
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /submit|retry/i })).toBeNull();
  });

  it('X07 shows both versions and offers reload without discarding the draft', () => {
    const reload = jest.fn();
    render(
      <StaleConflictState
        yourVersion="2"
        currentVersion="3"
        changedFields={['status']}
        onReload={reload}
      />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/Someone changed this while you were working\. What you typed is kept\. Load the latest one and put your changes in again\./i);
    expect(screen.getByText('Version 2')).toBeTruthy();
    expect(screen.getByText('Version 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Load the latest one" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('X08 marks edits as unsaved beside the record context', () => {
    render(<UnsavedState description="The case disposition is not saved." />);

    expect(screen.getByRole('status').textContent).toBe('The case disposition is not saved.');
  });

  it('the saved-result receipt distinguishes a recorded result from later execution', () => {
    render(
      <ResultReceipt
        title="Lifecycle request recorded"
        description="Await independent review; this does not grant operational authority."
        facts={[{ label: 'Approval ID', value: 'approval-a34-example' }]}
      />,
    );

    expect(screen.getByRole('status').textContent).toMatch(/does not grant operational authority/i);
    expect(screen.getByText('approval-a34-example')).toBeTruthy();
  });

  it('keeps a failed read distinct from a successful empty result', () => {
    const retry = jest.fn();
    render(
      <ErrorState
        title="FRAUD queue unavailable"
        description="The API could not be reached."
        onRetry={retry}
      />,
    );

    expect(screen.getByRole('alert').textContent).toMatch(/API could not be reached/i);
    expect(screen.queryByText('No matching records')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
