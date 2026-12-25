import React, { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { ApiClient, ApiError } from '../services/api-client';
import {
  disableFingerprint,
  enableFingerprint,
  fingerprintOwner,
  fingerprintSupported,
} from '../services/fingerprint-sign-in';
import { ORDINARY_CUSTOMER_AUDIENCE, useAuthStore } from '../store/auth-store';
import { theme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { Input } from './Input';

/** Switches fingerprint sign-in on or off. The passcode is checked before it is ever saved. */
export const FingerprintCard: React.FC<{ customerId: string | null }> = ({ customerId }) => {
  const [supported] = useState(fingerprintSupported);
  const [on, setOn] = useState(false);
  const [asking, setAsking] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void fingerprintOwner().then((owner) => {
      if (live) setOn(!!owner && owner === customerId);
    });
    return () => {
      live = false;
    };
  }, [customerId]);

  if (!supported || !customerId) return null;

  const change = async (next: boolean) => {
    setError('');
    if (next) {
      setAsking(true);
      return;
    }
    await disableFingerprint();
    setOn(false);
    setAsking(false);
  };

  const confirm = async () => {
    if (!passcode) {
      setError('Enter your login passcode.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const session = await ApiClient.post<{
        accessToken?: string;
        sessionId?: string;
        expiresAt?: string;
        customerId?: string;
      }>(
        '/customers/sessions',
        { identifier: customerId, password: passcode },
        { preserveSessionOn401: true },
      );
      if (!session.accessToken || session.customerId !== customerId)
        throw new Error('Unexpected sign-in answer');
      await useAuthStore.getState().acceptSession({
        accessToken: session.accessToken,
        sessionId: session.sessionId ?? '',
        expiresAt: session.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString(),
        customerId,
        audience: ORDINARY_CUSTOMER_AUDIENCE,
      });
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 401
          ? 'That passcode is not correct.'
          : caught instanceof ApiError && (caught.status === 423 || caught.status === 429)
            ? 'Too many attempts. Wait a while, then try again.'
            : 'Your passcode could not be checked. Try again.',
      );
      setBusy(false);
      return;
    }
    try {
      await enableFingerprint(customerId, passcode);
      setOn(true);
      setAsking(false);
      setPasscode('');
    } catch {
      setError('Your fingerprint was not confirmed, so nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="elevated" style={styles.card}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={styles.title}>Fingerprint sign-in</Text>
          <Text style={styles.body}>Sign in without typing your passcode on this phone.</Text>
        </View>
        <Switch
          value={on || asking}
          disabled={busy}
          onValueChange={(next) => void change(next)}
          accessibilityLabel="Fingerprint sign-in"
          testID="fingerprint-switch"
        />
      </View>
      {asking ? (
        <View style={styles.form}>
          <Input
            label="Login passcode"
            accessibilityLabel="Login passcode"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            value={passcode}
            onChangeText={(text) => {
              setPasscode(text);
              setError('');
            }}
            onSubmitEditing={() => void confirm()}
          />
          <Button label="Turn on" loading={busy} onPress={() => void confirm()} />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </Card>
  );
};

const styles = StyleSheet.create({
  card: { marginBottom: theme.spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md },
  copy: { flex: 1 },
  title: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm, marginTop: 2 },
  form: { marginTop: theme.spacing.md, gap: theme.spacing.sm },
  error: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    marginTop: theme.spacing.sm,
  },
});
