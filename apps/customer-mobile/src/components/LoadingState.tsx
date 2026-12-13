import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Image, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';

interface LoadingStateProps {
  message?: string;
}

// Warm the loader artwork while the bundle evaluates (the white page before React first
// paints). The splash screen lives only as long as the session restore, so without a
// primed cache the artwork misses that window on web and the loader flashes blank — and
// the animated GIF would only start decoding once the screen is already going away.
// Native resolves local assets synchronously, so this web-only priming is a no-op there.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const stillFrame = require('../../assets/monienaija-loading-static.png');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const animatedFrame = require('../../assets/monienaija-loading-logo.gif');
if (typeof document !== 'undefined') {
  for (const asset of [stillFrame, animatedFrame]) {
    if (asset && typeof asset.uri === 'string') {
      const priming = document.createElement('img');
      priming.src = asset.uri;
    }
  }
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
        source={reduceMotion ? stillFrame : animatedFrame}
        // Web paints the still frame from the first commit: the Image state machine
        // (IDLE -> LOADED) otherwise leaves the artwork blank for the whole time this
        // short-lived screen is mounted, which showed up as a blank flash in captures.
        defaultSource={stillFrame}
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
