import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Button } from '../../components/Button';
import { FormScrollView } from '../../components/FormScrollView';
import { Input } from '../../components/Input';
import { SupportContact } from '../../components/SupportContact';
import type { RootStackParamList } from '../../navigation/types';
import { blockMyAccount } from '../../services/account-block';
import { ApiClient, ApiError } from '../../services/api-client';
import { theme } from '../../theme';

/** For a stolen phone: blocks the account from any other phone, without signing in on it. */
export const BlockAccountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [phone, setPhone] = useState('');
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);

  const block = async () => {
    if (!phone.trim() || !passcode) {
      setError('Enter your phone number and login passcode.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const session = await ApiClient.post<{ accessToken?: string }>('/customers/sessions', {
        identifier: phone.trim(),
        password: passcode,
      });
      if (!session.accessToken) throw new Error('No session');
      await blockMyAccount(passcode, session.accessToken);
      setPasscode('');
      setBlocked(true);
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0;
      setError(
        status === 401
          ? 'That phone number or passcode is not correct. Nothing was blocked.'
          : status === 403
            ? 'This account is already blocked or closed. Contact support for help.'
            : 'Your account could not be blocked. Check your connection and try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  if (blocked)
    return (
      <View style={styles.done} testID="account-blocked">
        <Text style={styles.title}>Your account is blocked</Text>
        <Text style={styles.body}>
          Nobody can sign in or send money. Your balance is safe. Contact MonieNaija support when
          you are ready to open it again.
        </Text>
        <SupportContact />
        <Button label="Done" onPress={() => navigation.popToTop()} />
      </View>
    );

  return (
    <FormScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Block my account</Text>
      <Text style={styles.body}>
        Use this if your phone is lost or stolen. Every phone is signed out and no money can be
        sent. Only MonieNaija support can open the account again.
      </Text>
      <Input
        label="Phone number"
        accessibilityLabel="Phone number"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={(text) => {
          setPhone(text);
          setError('');
        }}
      />
      <Input
        label="6-digit login passcode"
        accessibilityLabel="6-digit login passcode"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        value={passcode}
        onChangeText={(text) => {
          setPasscode(text);
          setError('');
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Button label="Block my account now" loading={busy} onPress={() => void block()} />
      <SupportContact />
    </FormScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: theme.spacing.xl, gap: theme.spacing.md },
  done: { flex: 1, justifyContent: 'center', padding: theme.spacing.xl, gap: theme.spacing.lg },
  title: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
  },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.md, lineHeight: 22 },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
});
