import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { qrSquares } from '../services/payment-code';

/** A QR code drawn with plain boxes, with the clear border that cameras need around it. */
export const QrCode: React.FC<{ value: string; size?: number }> = ({ value, size = 220 }) => {
  const rows = useMemo(() => qrSquares(value), [value]);
  const square = Math.max(2, Math.floor(size / (rows.length + 8)));
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Payment QR code"
      style={[styles.sheet, { padding: square * 4 }]}
      testID="qr-code"
    >
      {rows.map((row, y) => (
        <View key={y} style={styles.row}>
          {runs(row).map(([dark, length], x) => (
            <View
              key={x}
              style={{
                width: square * length,
                height: square,
                backgroundColor: dark ? '#000000' : '#FFFFFF',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
};

/** Joins neighbouring squares of the same colour, so far fewer boxes are drawn. */
function runs(row: boolean[]): Array<[boolean, number]> {
  const joined: Array<[boolean, number]> = [];
  for (const dark of row) {
    const last = joined[joined.length - 1];
    if (last && last[0] === dark) last[1] += 1;
    else joined.push([dark, 1]);
  }
  return joined;
}

const styles = StyleSheet.create({
  sheet: { backgroundColor: '#FFFFFF', alignSelf: 'center' },
  row: { flexDirection: 'row' },
});
