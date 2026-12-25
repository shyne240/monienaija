import React from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

import { IdleGuard } from '../src/components/IdleGuard';
import { ApiError } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { limitRefusal } from '../src/utils/limit-refusal';

const realLogout = useAuthStore.getState().logout;

describe('IdleGuard', () => {
  const logout = jest.fn(async () => useAuthStore.setState({ isAuthenticated: false }));
  beforeEach(() => {
    jest.useFakeTimers();
    logout.mockClear();
    useAuthStore.setState({
      isAuthenticated: true,
      logout,
      session: { idleTimeoutMinutes: 2 } as never,
    });
  });
  afterEach(() => {
    jest.useRealTimers();
    useAuthStore.setState({ isAuthenticated: false, session: null, logout: realLogout });
  });
  const open = () =>
    render(
      <IdleGuard>
        <Text>Home</Text>
      </IdleGuard>,
    );

  test('signs out once after the time set in Admin Web', async () => {
    const view = open();
    await act(async () => void jest.advanceTimersByTime(115_000));
    expect(logout).not.toHaveBeenCalled();
    await act(async () => void jest.advanceTimersByTime(20_000));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().sessionEnded).toBe(true);
    view.unmount();
  });

  test('a touch starts the time again', async () => {
    const view = open();
    await act(async () => void jest.advanceTimersByTime(100_000));
    let node = view.getByText('Home').parent;
    while (node && !node.props.onStartShouldSetResponderCapture) node = node.parent;
    expect(node!.props.onStartShouldSetResponderCapture()).toBe(false);
    await act(async () => void jest.advanceTimersByTime(100_000));
    expect(logout).not.toHaveBeenCalled();
    view.unmount();
  });

  test('nothing happens when nobody is signed in', async () => {
    useAuthStore.setState({ isAuthenticated: false });
    const view = open();
    await act(async () => void jest.advanceTimersByTime(600_000));
    expect(logout).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('limitRefusal', () => {
  test('says plainly that nothing was sent', () => {
    const error = new ApiError('x', 422, 'UNPROCESSABLE', undefined, 'LIMIT_FIRST_DAY_EXCEEDED');
    expect(limitRefusal(error)).toMatch(/first 24 hours\. Nothing was sent/);
  });
  test('leaves other failures to the status check', () => {
    expect(limitRefusal(new ApiError('x', 422, 'INSUFFICIENT_FUNDS'))).toBeNull();
    expect(limitRefusal(new ApiError('x', 500, 'LIMIT_DAILY_AMOUNT_EXCEEDED'))).toBeNull();
    expect(limitRefusal(new Error('network'))).toBeNull();
  });
});
