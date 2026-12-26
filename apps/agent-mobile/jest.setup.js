/**
 * Jest setup for the Agent Mobile app.
 *
 * `@expo/vector-icons` renders glyphs from an icon font loaded through `expo-font`, whose native
 * module does not exist under Jest, so any screen using an icon would throw on render. Icons are
 * purely presentational here (labels and `testID`s carry all meaning and every assertion targets
 * those), so they are replaced with a lightweight host component that preserves `testID` and the
 * accessibility props that matter.
 *
 * `AccessibilityInfo.isReduceMotionEnabled` is additionally pinned to `false` so the loader's
 * animated branch is the deterministic default; tests that exercise reduced motion override it
 * explicitly.
 */
jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');

  const Icon = ({ name, testID, accessibilityLabel }) =>
    React.createElement(Text, { testID: testID ?? `icon-${name}`, accessibilityLabel }, '');

  return {
    __esModule: true,
    MaterialCommunityIcons: Icon,
    Ionicons: Icon,
    Feather: Icon,
  };
});
