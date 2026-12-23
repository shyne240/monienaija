import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { CustomerTier3ReadinessPanel } from '../src/screens/authenticated/CustomerTier3ReadinessPanel';
import { FeeTerms, feeActionLabel, feeRef, feeState } from '../src/components/FeeTerms';
import {
  CommercialRuleFacts,
  CommercialStageStrip,
} from '../src/screens/authenticated/CommercialConfigChrome';
import { CommissionTargetField } from '../src/screens/authenticated/CommissionTargetField';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));

describe('batch11 verified surfaces', () => {
  test('C02: blank or mistyped readiness signals are unavailable, never verified', () => {
    render(
      <CustomerTier3ReadinessPanel
        customerType={' ' as never}
        customerStatus={'' as never}
        phoneVerified={'yes' as never}
        kycLevel={'' as never}
        kycStatus={null as never}
        financialEligibility={' ' as never}
      />,
    );
    expect(screen.queryByText('Verified primary phone')).toBeNull();
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0);
    expect(screen.getByText('Not recorded / unavailable')).toBeTruthy();
  });

  test('P02: malformed fee terms, window and min/max are named unverified', () => {
    render(
      <FeeTerms
        terms={{
          productCode: { code: 'X' },
          currency: 'NG',
          priority: -1,
          minimumFeeMinor: '500',
          maximumFeeMinor: '100',
          effectiveFrom: '2026-12-31T00:00:00.000Z',
          effectiveTo: '2026-12-01T00:00:00.000Z',
          names: 'Wallet Transfer',
        }}
      />,
    );
    expect(screen.getByText('Target could not be verified')).toBeTruthy();
    expect(screen.getByText('Invalid currency')).toBeTruthy();
    expect(screen.getByText('Invalid priority')).toBeTruthy();
    expect(screen.getByText(/Effective window is invalid/)).toBeTruthy();
    expect(screen.getByText(/Minimum fee exceeds maximum fee/)).toBeTruthy();
    expect(feeState('SOMETHING_NEW')).toBe('State could not be verified');
    expect(feeActionLabel('OTHER')).toBe('Fee rule action could not be verified');
    expect(feeRef('rule', ' ')).toBe('#fee/unavailable');
  });

  test('P03/P04: unverified stage and duplicate or blank rule facts are named', () => {
    render(
      <>
        <CommercialStageStrip current={'done' as never} savedResultLabel={' ' as never} />
        <CommercialRuleFacts
          heading={'' as never}
          facts={[
            { label: 'Flat fee', value: '₦25.00' },
            { label: 'Flat fee', value: ' ' },
          ]}
        />
      </>,
    );
    expect(screen.getByText('Workflow stage could not be verified.')).toBeTruthy();
    expect(screen.getByText('Some rule facts could not be verified.')).toBeTruthy();
    expect(screen.getByText('₦25.00')).toBeTruthy();
  });

  test('P17: more than one recorded commission target is unverified', () => {
    render(
      <CommissionTargetField
        values={{
          agentId: 'a11ca11c-0000-4000-8000-000000000001',
          aggregatorId: 'a11ca11c-0000-4000-8000-000000000002',
        }}
        names={{ agent: 'Agent A' }}
        disabled={false}
        immutable
        onChange={jest.fn()}
      />,
    );
    expect(screen.getByText('Target could not be verified')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/More than one target/);
  });

  test('P17: an invalid known target ID gets reachable validation feedback', () => {
    const onChange = jest.fn();
    render(
      <CommissionTargetField
        values={{ agentClassId: 'not-an-id' }}
        names={{}}
        disabled={false}
        immutable={false}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/valid agent class ID/);
    fireEvent.change(screen.getByLabelText(/Known agent class ID/), {
      target: { value: ' a11ca11c-0000-4000-8000-000000000003 ' },
    });
    expect(onChange).toHaveBeenCalledWith('agentClassId', 'a11ca11c-0000-4000-8000-000000000003');
  });
});
