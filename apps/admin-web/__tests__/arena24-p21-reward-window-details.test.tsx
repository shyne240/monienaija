import React from 'react';
import { render, screen } from '@testing-library/react';
import { RewardWindowTerms } from '../src/components/RewardTerms';

describe('P21 reward details: window, priority and active flag', () => {
  it('shows priority, active flag and both effective instants with Lagos and UTC labels', () => {
    const { container } = render(
      <RewardWindowTerms
        terms={{ priority: 10, isActive: true, effectiveFrom: '2026-12-16T00:00:00.000Z', effectiveTo: null }}
      />,
    );
    const text = container.textContent ?? '';
    expect(text).toContain('Priority');
    expect(text).toContain('10');
    expect(text).toContain('Active');
    expect(text).toContain('Yes');
    expect(text).toContain('Effective from');
    expect(text).toContain('2026-12-16 01:00 WAT');
    expect(text).toContain('2026-12-16 00:00 UTC');
    expect(text).toContain('Open-ended');
    expect(screen.getByLabelText('Reward window')).toBeTruthy();
  });

  it('never invents an effective start when it was not supplied', () => {
    const { container } = render(<RewardWindowTerms terms={{ priority: 1, isActive: false }} />);
    expect(container.textContent).toContain('Not supplied');
    expect(container.textContent).toContain('No');
  });
});
