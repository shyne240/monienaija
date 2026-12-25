import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { FingerprintCard } from '../../components/FingerprintCard';
import { FormScrollView } from '../../components/FormScrollView';
import { Input } from '../../components/Input';
import { ApiClient, ApiError } from '../../services/api-client';
import { blockMyAccount } from '../../services/account-block';
import { disableFingerprint } from '../../services/fingerprint-sign-in';
import { useAuthStore } from '../../store/auth-store';
import { theme } from '../../theme';

interface SessionRow {
  id: string;
  status: string;
  issuedAt: string;
  expiresAt: string;
  lastSeenAt: string | null;
  current?: boolean;
}

/** Where the account is signed in, and the emergency block for a lost or stolen phone. */
export const SecurityScreen: React.FC = () => {
  const { customerId, logout } = useAuthStore();
  const [others, setOthers] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'others' | 'block' | null>(null);
  const [asking, setAsking] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [blockError, setBlockError] = useState('');

  const load = useCallback(async () => {
    try {
      const { sessions } = await ApiClient.get<{ sessions: SessionRow[] }>(
        '/customers/me/sessions',
      );
      setError('');
      setOthers(
        sessions.filter(
          (row) =>
            !row.current &&
            row.status === 'ACTIVE' &&
            new Date(row.expiresAt).getTime() > Date.now(),
        ),
      );
    } catch {
      setError('We could not check where you are signed in. Try again.');
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const signOutOthers = async () => {
    setBusy('others');
    try {
      await ApiClient.post('/customers/me/sessions/revoke-others');
      await load();
    } catch {
      setError('The other phones could not be signed out. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const block = async () => {
    if (!passcode) {
      setBlockError('Enter your login passcode.');
      return;
    }
    setBusy('block');
    setBlockError('');
    try {
      await blockMyAccount(passcode);
    } catch (caught) {
      setBlockError(
        caught instanceof ApiError && caught.status === 401
          ? 'That passcode is not correct. Your account is not blocked.'
          : 'Your account could not be blocked. Try again now, or contact support.',
      );
      setBusy(null);
      return;
    }
    await disableFingerprint();
    await logout();
  };

  return (
    <FormScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <FingerprintCard customerId={customerId} />
      <Card variant="elevated">
        <Text style={styles.title}>Other phones</Text>
        <Text style={styles.body}>
          {error ||
            (others === null
              ? 'Checking…'
              : others.length === 0
                ? 'Your account is signed in on this phone only.'
                : `Your account is also signed in at ${others.length === 1 ? '1 other place' : `${others.length} other places`}.`)}
        </Text>
        {(others ?? []).slice(0, 5).map((row) => (
          <Text key={row.id} style={styles.body}>
            • Last used {when(row.lastSeenAt ?? row.issuedAt)}
          </Text>
        ))}
        {others?.length ? (
          <Button
            label="Sign out other phones"
            variant="outline"
            loading={busy === 'others'}
            disabled={busy !== null}
            onPress={() => void signOutOthers()}
            style={styles.button}
          />
        ) : null}
      </Card>
      <Card variant="elevated">
        <Text style={styles.title}>Block my account</Text>
        <Text style={styles.body}>
          Use this if your phone is stolen or someone knows your passcode. Nobody can sign in or
          send money, on any phone. Your balance is safe. Only MonieNaija support can open the
          account again.
        </Text>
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
                setBlockError('');
              }}
            />
            {blockError ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {blockError}
              </Text>
            ) : null}
            <Button
              label="Block my account now"
              testID="confirm-block"
              loading={busy === 'block'}
              disabled={busy !== null}
              onPress={() => void block()}
            />
            <Button
              label="Cancel"
              variant="outline"
              disabled={busy !== null}
              onPress={() => {
                setAsking(false);
                setPasscode('');
                setBlockError('');
              }}
            />
          </View>
        ) : (
          <Button
            label="Block my account"
            variant="outline"
            testID="start-block"
            onPress={() => setAsking(true)}
            style={styles.button}
          />
        )}
      </Card>
    </FormScrollView>
  );
};

const when = (value: string) =>
  new Date(value).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.lg, paddingBottom: theme.spacing.huge },
  title: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  body: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    marginTop: theme.spacing.xs,
  },
  button: { marginTop: theme.spacing.md },
  form: { marginTop: theme.spacing.md, gap: theme.spacing.sm },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
});
