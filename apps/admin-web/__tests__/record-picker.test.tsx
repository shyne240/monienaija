import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { RecordPicker } from '../src/components/RecordPicker';
import { ApiClient } from '../src/services/api-client';

const get = jest.spyOn(ApiClient, 'get');
beforeEach(() => get.mockReset());

const Host: React.FC<{ kind: 'limitProfile' | 'staff' }> = ({ kind }) => {
  const [value, setValue] = React.useState('');
  return (
    <>
      <RecordPicker kind={kind} value={value} onChange={(id) => setValue(id)} label="Who" />
      <output>{value}</output>
    </>
  );
};

test('finds a record by name, hands over its id and can be changed', async () => {
  get.mockResolvedValue({
    data: [{ principalId: 'staff-1', displayName: 'ada@monienaija.com', roles: [] }],
  });
  render(<Host kind="staff" />);
  fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'ada' } });
  fireEvent.click(await screen.findByRole('button', { name: /ada@monienaija\.com/ }));
  expect(screen.getByText('staff-1')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Change who' }));
  expect(screen.getByLabelText('Who')).toHaveProperty('value', '');
  expect(screen.queryByText('staff-1')).toBeNull();
});

test('a short list opens at once and is narrowed by what is typed', async () => {
  get.mockResolvedValue({
    data: [
      { code: 'PREMIUM_LIMITS', name: 'Premium limits', isActive: true },
      { code: 'STANDARD_LIMITS', name: 'Standard limits', isActive: true },
    ],
  });
  render(<Host kind="limitProfile" />);
  fireEvent.focus(screen.getByLabelText('Who'));
  expect(await screen.findByRole('button', { name: 'Premium limits' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'stand' } });
  await screen.findByRole('button', { name: 'Standard limits' });
  await new Promise((done) => setTimeout(done, 350));
  expect(screen.queryByRole('button', { name: 'Premium limits' })).toBeNull();
});

test('says so when nothing matches and when the search fails', async () => {
  get.mockResolvedValueOnce({ data: [] });
  render(<Host kind="staff" />);
  fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'nobody' } });
  expect(await screen.findByText(/No staff member found/)).toBeTruthy();
  get.mockRejectedValueOnce(new Error('offline'));
  fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'somebody' } });
  expect(await screen.findByRole('alert')).toBeTruthy();
});
