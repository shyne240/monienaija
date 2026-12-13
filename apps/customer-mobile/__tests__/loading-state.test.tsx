import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { LoadingState } from '../src/components/LoadingState';

describe('LoadingState motion preference', () => {
  let onChange: (enabled: boolean) => void;
  const remove = jest.fn();
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
      _event: string,
      handler: (enabled: boolean) => void,
    ) => {
      onChange = handler;
      return { remove };
    }) as unknown as typeof AccessibilityInfo.addEventListener);
  });
  afterEach(() => jest.restoreAllMocks());

  test('switches between the supplied animation and a still frame', async () => {
    const screen = render(<LoadingState message="Loading account" />);
    const still = require('../assets/monienaija-loading-static.png');
    const animated = require('../assets/monienaija-loading-logo.gif');
    expect(screen.getByTestId('brand-loader').props.source).toEqual(still);
    expect(screen.getByTestId('brand-loader').props.defaultSource).toEqual(still);
    await waitFor(() => expect(screen.getByTestId('brand-loader').props.source).toEqual(animated));
    act(() => onChange(true));
    expect(screen.getByTestId('brand-loader').props.source).toEqual(still);
    expect(screen.getByLabelText('Loading account')).toBeTruthy();
    screen.unmount();
    expect(remove).toHaveBeenCalled();
  });
});
