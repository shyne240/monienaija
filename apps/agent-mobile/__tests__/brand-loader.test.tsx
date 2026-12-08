import React from 'react';
import { AccessibilityInfo } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';

import { BrandLoader } from '../src/components/BrandLoader';
import { FullScreenLoader } from '../src/components/FullScreenLoader';
import { SplashScreen } from '../src/screens/unauthenticated/SplashScreen';

/**
 * The approved design ships an animated GIF and requires a static frame under Reduce Motion.
 * These tests pin that contract, because the failure mode is silent: the app would simply keep
 * animating for users who asked it not to.
 */
describe('BrandLoader', () => {
  const originalIsReduceMotionEnabled = AccessibilityInfo.isReduceMotionEnabled;

  afterEach(() => {
    AccessibilityInfo.isReduceMotionEnabled = originalIsReduceMotionEnabled;
    jest.restoreAllMocks();
  });

  test('uses the animated GIF when motion is allowed', async () => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn().mockResolvedValue(false);

    const { getByTestId } = render(<BrandLoader testID="loader" />);

    // Resolves after the async AccessibilityInfo read, so wait for the settled state.
    await waitFor(() => expect(getByTestId('loader-animated')).toBeTruthy());
  });

  test('falls back to the static frame when Reduce Motion is on', async () => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn().mockResolvedValue(true);

    const { getByTestId, queryByTestId } = render(<BrandLoader testID="loader" />);

    await waitFor(() => expect(getByTestId('loader-static')).toBeTruthy());
    // The animation must be gone, not merely hidden alongside it.
    expect(queryByTestId('loader-animated')).toBeNull();
  });

  test('keeps motion when the platform cannot report the setting', async () => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn().mockRejectedValue(new Error('unavailable'));

    const { getByTestId } = render(<BrandLoader testID="loader" />);

    // Failing to read the preference must not strand the user on a frozen loader.
    await waitFor(() => expect(getByTestId('loader-animated')).toBeTruthy());
  });

  test('startup screen shows the loader once, centred, with the status line', async () => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn().mockResolvedValue(false);

    const { getByTestId, getByText, queryByTestId } = render(<SplashScreen />);

    expect(getByTestId('startup-loader')).toBeTruthy();
    expect(getByText('Opening MonieNaija Agent')).toBeTruthy();

    // Arena 3 correction: the supplied animation already IS the brand mark (monogram + wordmark in
    // one artwork), so a separate wordmark here drew the brand twice. It must not come back.
    expect(queryByTestId('startup-wordmark')).toBeNull();

    // Exactly one loader on screen — the board shows a single centred mark.
    expect(getByTestId('startup-loader-animated')).toBeTruthy();
  });

  test('full-screen loading reuses the same loader and honours Reduce Motion', async () => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn().mockResolvedValue(true);

    const { getByTestId, getByText } = render(<FullScreenLoader message="Loading cash-in" />);

    await waitFor(() => expect(getByTestId('full-screen-loader-brand-static')).toBeTruthy());
    expect(getByText('Loading cash-in')).toBeTruthy();
  });
});
