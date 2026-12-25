import React, { useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CameraView, useCameraPermissions } from 'expo-camera';

import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import type { RootStackParamList } from '../../navigation/types';
import { readPaymentCode } from '../../services/payment-code';
import { theme } from '../../theme';

/** Scans a MonieNaija code and opens the ordinary send form, filled in but never sent. */
export const ScanCodeScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [permission, ask] = useCameraPermissions();
  const [message, setMessage] = useState('Point the camera at a MonieNaija code.');
  const done = useRef(false);

  if (!permission) return <LoadingState message="Opening the camera…" />;
  if (!permission.granted)
    return (
      <View style={styles.centre}>
        <Text style={styles.text}>MonieNaija needs the camera to scan a payment code.</Text>
        <Button
          label={permission.canAskAgain ? 'Allow camera' : 'Open phone settings'}
          onPress={() => void (permission.canAskAgain ? ask() : Linking.openSettings())}
        />
      </View>
    );

  const found = (text: string) => {
    if (done.current) return;
    const code = readPaymentCode(text);
    if (!code) {
      setMessage('That is not a MonieNaija code. Try another one.');
      return;
    }
    done.current = true;
    navigation.replace('SendMoney', {
      identifier: code.to,
      ...(code.amountMinor ? { amountMinor: code.amountMinor } : {}),
      ...(code.note ? { note: code.note } : {}),
    });
  };

  return (
    <View style={styles.screen}>
      <CameraView
        style={styles.camera}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => found(data)}
      />
      <Text style={styles.hint} accessibilityLiveRegion="polite">
        {message}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000' },
  camera: { flex: 1 },
  hint: {
    padding: theme.spacing.lg,
    textAlign: 'center',
    color: theme.colors.board.ink,
    backgroundColor: theme.colors.neutral.white,
    fontSize: theme.typography.sizes.md,
  },
  centre: { flex: 1, justifyContent: 'center', padding: theme.spacing.lg, gap: theme.spacing.lg },
  text: { textAlign: 'center', color: theme.colors.board.ink, fontSize: theme.typography.sizes.md },
});
