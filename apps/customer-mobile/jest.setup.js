/* global jest */
// @expo/vector-icons reads a native font registry that jest-expo does not provide
// ("loadedNativeFonts.forEach is not a function"). Icons are presentation-only, so tests
// render them as inert host components.
jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const MockIcon = (props) => React.createElement('Icon', props);
  return {
    Feather: MockIcon,
    MaterialCommunityIcons: MockIcon,
    Ionicons: MockIcon,
    MaterialIcons: MockIcon,
    FontAwesome: MockIcon,
    glyphMap: {},
  };
});
