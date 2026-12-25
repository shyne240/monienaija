import React from 'react';
import { Image, StyleSheet, useWindowDimensions } from 'react-native';

// Decorative artwork cropped from the approved Customer v8 N26 reference.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const illustration = require('../../assets/unavailable-approved-v8.png');

export const UnavailableIllustration: React.FC = () => {
  const { height } = useWindowDimensions();
  return (
    <Image
      source={illustration}
      style={[styles.art, height < 650 && styles.compact]}
      resizeMode="contain"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="unavailable-illustration"
    />
  );
};

const styles = StyleSheet.create({
  art: { width: 190, height: 160, alignSelf: 'center' },
  compact: { width: 140, height: 110 },
});
