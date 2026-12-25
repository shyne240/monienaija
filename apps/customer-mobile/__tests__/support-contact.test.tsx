import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';

import { SupportContact } from '../src/components/SupportContact';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));

test.each([
  ['support-phone', 'tel:+2348125100174', '08125100174', 'Phone number copied'],
  [
    'support-email',
    'mailto:support@monienaija.com.ng',
    'support@monienaija.com.ng',
    'Email address copied',
  ],
])('%s opens the right app, or copies when there is none', async (id, url, value, message) => {
  jest.mocked(Clipboard.setStringAsync).mockClear();
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(true);
  const view = render(<SupportContact />);
  await act(async () => fireEvent.press(view.getByTestId(id)));
  expect(open).toHaveBeenLastCalledWith(url);
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();

  open.mockRejectedValueOnce(new Error('no app'));
  await act(async () => fireEvent.press(view.getByTestId(id)));
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(value);
  view.getByText(message);
});
