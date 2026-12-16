import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';

import { Input } from '../src/components/Input';

/**
 * Regression guard for the Support Description/Reply label overlap.
 *
 * The single-line field is a fixed 52px control. Applying that fixed height to a multiline
 * <TextInput> (which supplies its own minHeight) made the input paint over its own label. The
 * fix releases the height for multiline only.
 */
function flatten(style: unknown): Record<string, unknown> {
  return (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
}

describe('Input multiline layout', () => {
  test('single-line input keeps the fixed 52px control height', () => {
    const { UNSAFE_getAllByType } = render(<Input label="Subject" value="" onChangeText={() => {}} />);
    const { View } = require('react-native');
    const views = UNSAFE_getAllByType(View);
    // The framed container is the one carrying the hairline border.
    const framed = views.map((v: any) => flatten(v.props.style)).find((s) => s.borderWidth === 1);
    expect(framed).toBeTruthy();
    expect(framed!.height).toBe(52);
  });

  test('multiline input releases the fixed height so it cannot overflow its label', () => {
    const { UNSAFE_getAllByType } = render(
      <Input label="Description" value="" multiline numberOfLines={4} onChangeText={() => {}} />,
    );
    const { View } = require('react-native');
    const views = UNSAFE_getAllByType(View);
    const framed = views.map((v: any) => flatten(v.props.style)).find((s) => s.borderWidth === 1);
    expect(framed).toBeTruthy();
    // Height is content-driven, not pinned to the single-line control height.
    expect(framed!.height).toBe('auto');
    expect(framed!.minHeight).toBe(52);
    // The textarea stretches instead of centring inside a 52px row.
    expect(framed!.alignItems).toBe('stretch');
  });
});
