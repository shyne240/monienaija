import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Image, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';

interface LoadingStateProps {
  message?: string;
}

// Start with the still frame until the system motion preference is known.
export const LoadingState: React.FC<LoadingStateProps> = ({
  message = 'Loading MonieNaija...',
}) => {
  const [reduceMotion, setReduceMotion] = useState(true);

  useEffect(() => {
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      receivedChange = true;
      if (active) setReduceMotion(value);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active && !receivedChange) setReduceMotion(value);
      })
      .catch(() => {
        // Fail safe to the static frame if the preference cannot be read.
      });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return (
    <View style={styles.container} accessibilityRole="progressbar" accessibilityLabel={message}>
      <Image
        testID="brand-loader"
        accessible={false}
        source={
          reduceMotion
            ? require('../../assets/monienaija-loading-static.png')
            : require('../../assets/monienaija-loading-logo.gif')
        }
        style={styles.image}
        resizeMode="contain"
      />
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: theme.colors.neutral.white,
    padding: theme.spacing.xl,
  },
  image: { width: 220, height: 220 },
  message: {
    marginTop: theme.spacing.md,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.primary.main,
    textAlign: 'center',
  },
});
