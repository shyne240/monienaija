import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { NotificationAudienceStatus } from '../src/screens/authenticated/NotificationAudienceStatus';

test('N12 shows audience authority per row; only Customer is routed, others stay closed with no send control', () => {
  render(<NotificationAudienceStatus />);
  const table = screen.getByRole('table');
  const row = (name: string) => within(table).getByText(name).closest('tr') as HTMLElement;
  expect(within(row('Customer')).getByText(/Open the customer’s page and choose Send a message/i)).toBeTruthy();
  for (const name of ['Agent', 'Staff', 'Groups / bulk']) {
    expect(within(row(name)).getByText('Needs the agent app first')).toBeTruthy();
  }
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('No capability grant in the design.')).toBeTruthy();
});
