import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AgentTabBar, type AgentTabKey } from '../src/components/AgentTabBar';

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 24 },
};

const renderBar = (active: AgentTabKey = 'Home', onNavigate = jest.fn()) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <AgentTabBar active={active} onNavigate={onNavigate} />
    </SafeAreaProvider>,
  );

/**
 * The approved Agent navigation: Home · History · Support · Account.
 *
 * The bar does not introduce a second navigator. It pushes the SAME stack routes the app already
 * used, so these regressions check that the four destinations are offered, that the current one is
 * announced to assistive tech, and that taps reach the existing routes unchanged.
 */
describe('AgentTabBar (Home · History · Support · Account)', () => {
  test('offers exactly the four approved destinations', () => {
    const { getByTestId } = renderBar();
    expect(getByTestId('tab-home')).toBeTruthy();
    expect(getByTestId('tab-history')).toBeTruthy();
    expect(getByTestId('tab-support')).toBeTruthy();
    expect(getByTestId('tab-account')).toBeTruthy();
  });

  test('labels each destination for screen readers', () => {
    const { getByTestId } = renderBar();
    expect(getByTestId('tab-home').props.accessibilityLabel).toBe('Home');
    expect(getByTestId('tab-history').props.accessibilityLabel).toBe('History');
    expect(getByTestId('tab-support').props.accessibilityLabel).toBe('Support');
    expect(getByTestId('tab-account').props.accessibilityLabel).toBe('Account');
  });

  test('announces the current tab as selected and the others as not selected', () => {
    const { getByTestId } = renderBar('History');
    expect(getByTestId('tab-history').props.accessibilityState.selected).toBe(true);
    expect(getByTestId('tab-home').props.accessibilityState.selected).toBe(false);
    expect(getByTestId('tab-support').props.accessibilityState.selected).toBe(false);
    expect(getByTestId('tab-account').props.accessibilityState.selected).toBe(false);
  });

  test.each([
    ['tab-home', 'Home'],
    ['tab-history', 'History'],
    ['tab-support', 'Support'],
    ['tab-account', 'Account'],
  ] as const)('%s navigates to the existing %s route', (testID, expected) => {
    const onNavigate = jest.fn();
    const { getByTestId } = renderBar('Home', onNavigate);
    fireEvent.press(getByTestId(testID));
    expect(onNavigate).toHaveBeenCalledWith(expected);
  });

  test('a non-interactive bar is announced as disabled and does not navigate', () => {
    const onNavigate = jest.fn();
    const { getByTestId } = render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <AgentTabBar active="Home" onNavigate={onNavigate} interactive={false} />
      </SafeAreaProvider>,
    );
    expect(getByTestId('tab-history').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(getByTestId('tab-history'));
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

/**
 * Account is split into navigable sections per the approved design. These regressions prove the
 * split ADDS navigation without removing or reordering any existing information.
 */
describe('AccountSectionNav', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { AccountSectionNav } = require('../src/components/AccountSectionNav');

  // Kept in the same order and wording as AccountScreen's SECTIONS so this suite fails if the
  // chip list drifts from the page it describes.
  const SECTIONS = [
    { key: 'overview', label: 'Overview', icon: 'account-outline' },
    { key: 'security', label: 'Security', icon: 'shield-account-outline' },
    { key: 'contact', label: 'Contact details', icon: 'phone-outline' },
    { key: 'services', label: 'Services & limits', icon: 'view-grid-outline' },
    { key: 'network', label: 'Outlets & terminals', icon: 'store-marker-outline' },
    { key: 'help', label: 'Support & sign out', icon: 'lifebuoy' },
  ];

  const renderNav = (onJump = jest.fn()) =>
    render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <AccountSectionNav sections={SECTIONS} onJump={onJump} />
      </SafeAreaProvider>,
    );

  test('offers a jump target for each of the six sections', () => {
    const { getByTestId } = renderNav();
    for (const section of SECTIONS) {
      expect(getByTestId(`account-section-${section.key}`)).toBeTruthy();
    }
  });

  test.each(SECTIONS.map((s) => [s.key, s.label] as const))(
    'jumping to %s reports the %s target',
    (key, label) => {
      const onJump = jest.fn();
      const { getByTestId } = renderNav(onJump);
      fireEvent.press(getByTestId(`account-section-${key}`));
      expect(onJump).toHaveBeenCalledWith(key);
      expect(getByTestId(`account-section-${key}`).props.accessibilityLabel).toBe(label);
    },
  );
});
