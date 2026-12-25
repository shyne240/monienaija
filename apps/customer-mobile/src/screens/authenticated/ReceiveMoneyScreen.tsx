import React, { useCallback, useRef, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { BrandWordmark } from '../../components/BrandWordmark';
import { Button } from '../../components/Button';
import { FormScrollView } from '../../components/FormScrollView';
import { Input } from '../../components/Input';
import { LoadingState } from '../../components/LoadingState';
import { QrCode } from '../../components/QrCode';
import { formatNaira, NOTE_MAX_LENGTH, toMinor } from '../../components/TransferSteps';
import type { RootStackParamList } from '../../navigation/types';
import { formatEditableAmount } from '../../services/bank-amount-input';
import { CustomerAccountApi } from '../../services/customer-account';
import { writePaymentCode } from '../../services/payment-code';
import { shareReceiptImage } from '../../services/receipt-image';
import { theme } from '../../theme';

/**
 * Receive money: the customer's own QR code, and a request that also carries an amount and a reason.
 * A request only fills in the other person's form. They still see the name and enter their own PIN.
 */
export const ReceiveMoneyScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const cardRef = useRef<View>(null);
  const [me, setMe] = useState<{ name: string; number: string | null } | null>(null);
  const [error, setError] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const home = await CustomerAccountApi.dashboard();
      setMe({
        name: home.profile?.displayName?.trim() || home.profile?.legalName?.trim() || 'MonieNaija',
        number: home.receivingIdentity ?? null,
      });
    } catch {
      setError('Your receiving number could not be loaded. Try again.');
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (!me && !error) return <LoadingState message="Loading your code…" />;
  if (!me?.number)
    return (
      <View style={styles.centre}>
        <Text style={styles.body}>{error || 'Your receiving number is not ready yet.'}</Text>
        <Button label="Try again" variant="outline" onPress={() => void load()} />
      </View>
    );

  const amountMinor = toMinor(amount) || undefined;
  const code = writePaymentCode({ to: me.number, amountMinor, note });
  const shareMessage = async () => {
    const lines = [
      amountMinor
        ? `${me.name} is asking for ${formatNaira(amountMinor)} on MonieNaija.`
        : `Send money to ${me.name} on MonieNaija.`,
      note.trim() ? `For: ${note.trim()}` : '',
      `MonieNaija account number: ${me.number}`,
    ].filter(Boolean);
    await Share.share({ message: lines.join('\n') }).catch(() => undefined);
  };
  const sharePicture = async () => {
    setBusy(true);
    setError('');
    try {
      await shareReceiptImage(cardRef, `MonieNaija-${me.number}`);
    } catch {
      setError('The code could not be shared on this phone.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View ref={cardRef} collapsable={false} style={styles.card}>
        <BrandWordmark />
        <QrCode value={code} size={240} />
        <Text style={styles.name}>{me.name}</Text>
        <Text style={styles.number} selectable>
          {me.number}
        </Text>
        {amountMinor ? (
          <Text style={styles.amount} testID="request-amount">
            {formatNaira(amountMinor)}
          </Text>
        ) : null}
        {note.trim() ? <Text style={styles.body}>{note.trim()}</Text> : null}
      </View>
      <Text style={styles.body}>
        Ask someone to scan this in their MonieNaija app. Add an amount to make it a request.
      </Text>
      <Input
        label="Amount (optional)"
        accessibilityLabel="Amount to request, optional"
        keyboardType="decimal-pad"
        placeholder="₦0.00"
        testID="request-amount-input"
        value={amount ? formatEditableAmount(amount) : ''}
        onChangeText={(text) => {
          const raw = text.replace(/[^\d.]/g, '');
          if (/^\d{0,10}(\.\d{0,2})?$/.test(raw)) setAmount(raw);
        }}
      />
      <Input
        label="What is it for? (optional)"
        accessibilityLabel="What is it for, optional"
        placeholder="For example, Rent"
        testID="request-note"
        maxLength={NOTE_MAX_LENGTH}
        value={note}
        onChangeText={(text) => setNote(text.replace(/[<>\n\r]/g, ''))}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label="Share code"
          icon="share-2"
          variant="accent"
          loading={busy}
          onPress={() => void sharePicture()}
          style={styles.action}
        />
        <Button
          label="Send as message"
          icon="message-circle"
          variant="mint"
          onPress={() => void shareMessage()}
          style={styles.action}
        />
      </View>
      <Button
        label="Scan someone’s code"
        icon="maximize"
        variant="outline"
        onPress={() => navigation.navigate('ScanCode')}
      />
    </FormScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: theme.spacing.huge },
  centre: { flex: 1, justifyContent: 'center', padding: theme.spacing.lg, gap: theme.spacing.md },
  card: {
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.neutral.white,
  },
  name: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
  },
  number: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.md },
  amount: {
    color: theme.colors.board.green,
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
  },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
  actions: { flexDirection: 'row', gap: theme.spacing.sm },
  action: { flex: 1 },
});
