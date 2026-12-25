import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, Switch, Text, View } from 'react-native';

import { ApiClient, ApiError } from '../services/api-client';
import {
  disableFingerprint,
  enableFingerprint,
  FingerprintDeclined,
  fingerprintOwner,
  fingerprintSupported,
} from '../services/fingerprint-sign-in';
import { SecureStorage } from '../services/secure-storage';
import { ORDINARY_CUSTOMER_AUDIENCE, useAuthStore } from '../store/auth-store';
import { theme } from '../theme';
import { Button } from './Button';
import { Card } from './Card';
import { Input } from './Input';

const OFFER_KEY = 'fingerprint.offer.closed';

/**
 * Switches fingerprint sign-in on or off. The passcode is checked before it is ever saved.
 * With `offer`, it is the one-time question on Home: shown only while it can be answered.
 */
export const FingerprintCard: React.FC<{ customerId: string | null; offer?: boolean }> = ({
  customerId,
  offer = false,
}) => {
  const [supported, setSupported] = useState(fingerprintSupported);
  const [offerOpen, setOfferOpen] = useState(false);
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

  // A fingerprint may be added in the phone's settings while the app is open.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') setSupported(fingerprintSupported());
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    if (!offer || !supported || !customerId) return;
    let live = true;
    void Promise.all([fingerprintOwner(), SecureStorage.getDurable(OFFER_KEY).catch(() => 'yes')])
      .then(([owner, closed]) => {
        if (live) setOfferOpen(owner !== customerId && !closed);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [offer, supported, customerId]);

  const closeOffer = () => {
    setOfferOpen(false);
    void SecureStorage.setDurable(OFFER_KEY, 'yes').catch(() => undefined);
  };

  if (!customerId) return null;
  if (offer && !offerOpen) return null;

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
      if (offer) closeOffer();
    } catch (caught) {
      setError(
        caught instanceof FingerprintDeclined
          ? 'Your fingerprint was not confirmed, so nothing was changed. Try again.'
          : `Fingerprint sign-in could not be saved on this phone. Send this to support: ${
              caught instanceof Error ? caught.message.slice(0, 160) : 'unknown'
            }`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card variant="elevated" style={styles.card}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text style={styles.title}>
            {offer ? 'Use your fingerprint next time?' : 'Fingerprint sign-in'}
          </Text>
          <Text style={styles.body}>
            {supported
              ? 'Sign in without typing your passcode on this phone.'
              : 'This phone has no fingerprint saved. Add one in your phone’s Settings, then come back here.'}
          </Text>
        </View>
        {offer ? null : (
          <Switch
            value={supported && (on || asking)}
            disabled={busy || !supported}
            onValueChange={(next) => void change(next)}
            accessibilityLabel="Fingerprint sign-in"
            testID="fingerprint-switch"
          />
        )}
      </View>
      {offer && !asking ? (
        <View style={styles.choices}>
          <Button label="Turn on" size="small" onPress={() => setAsking(true)} />
          <Button label="Not now" size="small" variant="secondary" onPress={closeOffer} />
        </View>
      ) : null}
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
  choices: { flexDirection: 'row', gap: theme.spacing.sm, marginTop: theme.spacing.md },
  form: { marginTop: theme.spacing.md, gap: theme.spacing.sm },
  error: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    marginTop: theme.spacing.sm,
  },
});
