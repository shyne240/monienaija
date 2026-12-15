import React from 'react';
import { render } from '@testing-library/react-native';

import { PushNotificationBridge } from '../src/components/PushNotificationBridge';
import { usePushNotifications } from '../src/hooks/use-push-notifications';

jest.mock('../src/hooks/use-push-notifications', () => ({
  usePushNotifications: jest.fn(),
}));

// Expo inlines dot-notation public env reads during transformation. Run this test in two
// separate Jest processes with the value set/unset before starting Jest, and do not inline this
// bracket-notation expectation; changing the env after importing the component is too late.
const disabled = process.env['EXPO_PUBLIC_PUSH_DISABLED'] === '1';

it('mounts the push lifecycle only when the preview opt-out is absent', () => {
  render(<PushNotificationBridge />);
  if (disabled) expect(usePushNotifications).not.toHaveBeenCalled();
  else expect(usePushNotifications).toHaveBeenCalledTimes(1);
});
