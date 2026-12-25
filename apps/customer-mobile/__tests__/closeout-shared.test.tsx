import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { Button } from '../src/components/Button';
import { Input } from '../src/components/Input';
import { CustomerKycVerificationPanel } from '../src/components/CustomerKycVerificationPanel';
import type {
  CustomerKycWorkflowClient,
  CustomerKycWorkflowStatus,
} from '../src/services/customer-kyc-verification';

jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(async () => Uint8Array.from({ length: 16 }, (_, i) => i + 1)),
}));

const workflow = (
  overrides: Partial<CustomerKycWorkflowStatus> = {},
): CustomerKycWorkflowStatus => ({
  customer: { status: 'ACTIVE', kycLevel: 'LEVEL_1', kycStatus: 'PENDING' },
  policy: { configured: false, version: null },
  requirements: null,
  candidateAssessment: {
    status: 'UNAVAILABLE',
    level: null,
    reason: 'TRUSTED_EVIDENCE_UNAVAILABLE',
  },
  consentNotice: { version: 'notice-v1', text: 'Approved notice text.' },
  verificationEnabled: true,
  consents: [],
  history: [],
  ...overrides,
});

const client = (): CustomerKycWorkflowClient =>
  ({
    status: jest.fn(),
    availability: jest.fn(),
    grantConsent: jest.fn(),
    withdrawConsent: jest.fn(),
    verify: jest.fn(),
  }) as unknown as CustomerKycWorkflowClient;

describe('closeout shared accessibility', () => {
  it('Button keeps an accessible name and busy state while loading', () => {
    const { getByLabelText } = render(<Button label="Continue" loading onPress={jest.fn()} />);
    const button = getByLabelText('Continue');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true, busy: true }),
    );
  });

  it('Button caller role/state still wins (checkbox)', () => {
    const { getByLabelText } = render(
      <Button
        label="Consent accepted"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: true }}
        onPress={jest.fn()}
      />,
    );
    const button = getByLabelText('Consent accepted');
    expect(button.props.accessibilityRole).toBe('checkbox');
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
  });

  it('Input associates visible label and error with the field', () => {
    const { getByLabelText } = render(<Input label="Phone number" error="Enter a valid number" />);
    const field = getByLabelText('Phone number');
    expect(field.props.accessibilityHint).toBe('Enter a valid number');
  });

  it('KYC kind selector is a radio with selected state; invalid completedAt is honest', () => {
    const api = client();
    const { getByLabelText, getByText, queryByText } = render(
      <CustomerKycVerificationPanel
        api={api}
        workflow={workflow({
          history: [
            {
              kind: 'BVN',
              status: 'MATCH',
              completedAt: 'not-a-date',
              expiresAt: null,
            } as never,
          ],
        })}
        onRefresh={jest.fn()}
      />,
    );
    const bvn = getByLabelText('Selected: BVN');
    expect(bvn.props.accessibilityRole).toBe('radio');
    expect(bvn.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(getByText(/Completion date unavailable/)).toBeTruthy();
    expect(queryByText(/Invalid Date/)).toBeNull();
    fireEvent.press(getByText('Use NIN'));
    expect(getByLabelText('Selected: NIN').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    expect(api.verify).not.toHaveBeenCalled();
  });
});
