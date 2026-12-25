import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Button } from '../../components/Button';
import { DateOfBirthField } from '../../components/DateOfBirthField';
import { FormScrollView } from '../../components/FormScrollView';
import { Input } from '../../components/Input';
import {
  formatNaira,
  NOTE_MAX_LENGTH,
  PinStep,
  RecipientSummary,
  toMinor,
} from '../../components/TransferSteps';
import { useStepBack } from '../../hooks/use-step-back';
import type { RootStackParamList } from '../../navigation/types';
import { ApiClient, ApiError } from '../../services/api-client';
import { formatEditableAmount } from '../../services/bank-amount-input';
import {
  describeSchedule,
  ScheduledTransferApi,
  showDay,
  type ScheduleFrequency,
} from '../../services/scheduled-transfers';
import { theme } from '../../theme';

const newKey = () => `schedule-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const localToday = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

export const NewScheduledTransferScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [number, setNumber] = useState('');
  const [found, setFound] = useState<{ number: string; name: string } | null>(null);
  const [lookup, setLookup] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [frequency, setFrequency] = useState<ScheduleFrequency>('MONTHLY');
  const [startsOn, setStartsOn] = useState(localToday);
  const [step, setStep] = useState<'form' | 'pin'>('form');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  useStepBack(
    navigation,
    step === 'pin' && !busy
      ? () => {
          setStep('form');
          setError('');
        }
      : null,
  );
  const changed = useCallback(() => {
    // Different details are a different schedule.
    key.current = newKey();
    setError('');
  }, []);

  useEffect(() => {
    setFound(null);
    if (!/^\d{10}$/.test(number)) {
      setLookup('');
      return;
    }
    let live = true;
    setLookup('Checking this account…');
    ApiClient.get<{ display: string; status: string; receivingNumber: string }>(
      `/customers/me/transfer-recipient?identifier=${number}&currency=NGN`,
    )
      .then((person) => {
        if (!live) return;
        if (person.status !== 'ACTIVE' || person.receivingNumber.replace(/\D/g, '') !== number)
          throw new Error('Recipient unavailable');
        setFound({ number, name: person.display });
        setLookup('');
      })
      .catch((caught) => {
        if (live)
          setLookup(
            caught instanceof ApiError && caught.status === 404
              ? 'Not a MonieNaija account. Check the number.'
              : 'We could not check this account. Try again.',
          );
      });
    return () => {
      live = false;
    };
  }, [number]);

  const amountMinor = toMinor(amount);
  const review = () => {
    if (!found) setError('Enter a MonieNaija account number first.');
    else if (!amountMinor) setError('Enter an amount greater than zero.');
    else if (startsOn < localToday()) setError('Choose today or a later date.');
    else {
      setError('');
      setStep('pin');
    }
  };
  const save = async (pin: string) => {
    if (busy || !found || !amountMinor) return;
    setBusy(true);
    setError('');
    try {
      await ScheduledTransferApi.create(
        {
          recipientNumber: found.number,
          amountMinor,
          ...(note.trim() ? { note: note.trim() } : {}),
          frequency,
          startsOn,
          pin,
        },
        key.current,
      );
      navigation.goBack();
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 401
          ? 'That PIN was not accepted. Nothing was scheduled.'
          : caught instanceof ApiError && (caught.status === 400 || caught.status === 409)
            ? caught.message
            : 'This could not be saved just now. Try again.',
      );
      setBusy(false);
    }
  };

  if (step === 'pin' && found && amountMinor)
    return (
      <PinStep
        testIDPrefix="send"
        title="Confirm this schedule"
        hint={`${formatNaira(amountMinor)} to ${found.name}. ${describeSchedule(frequency, startsOn)}, starting ${showDay(startsOn)}.`}
        busy={busy}
        error={error}
        onComplete={(pin) => void save(pin)}
      />
    );

  return (
    <FormScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Input
        label="MonieNaija account number"
        accessibilityLabel="MonieNaija account number"
        placeholder="Enter account number"
        testID="schedule-number"
        keyboardType="number-pad"
        maxLength={10}
        value={number}
        onChangeText={(text) => {
          setNumber(text.replace(/\D/g, ''));
          changed();
        }}
      />
      {lookup ? (
        <Text style={styles.body} accessibilityLiveRegion="polite">
          {lookup}
        </Text>
      ) : null}
      {found ? (
        <RecipientSummary
          name={found.name}
          detail={`MonieNaija · •••• ${found.number.slice(-4)}`}
        />
      ) : null}
      <Input
        label="Amount"
        accessibilityLabel="Amount in naira"
        keyboardType="decimal-pad"
        placeholder="₦0.00"
        testID="schedule-amount"
        value={amount ? formatEditableAmount(amount) : ''}
        onChangeText={(text) => {
          const raw = text.replace(/[^\d.]/g, '');
          if (/^\d{0,10}(\.\d{0,2})?$/.test(raw)) {
            setAmount(raw);
            changed();
          }
        }}
      />
      <View>
        <Text style={styles.label}>How often?</Text>
        <View style={styles.choices}>
          {(
            [
              ['ONCE', 'Once'],
              ['WEEKLY', 'Weekly'],
              ['MONTHLY', 'Monthly'],
            ] as Array<[ScheduleFrequency, string]>
          ).map(([value, label]) => {
            const on = value === frequency;
            return (
              <TouchableOpacity
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={[styles.choice, on && styles.choiceOn]}
                onPress={() => {
                  setFrequency(value);
                  changed();
                }}
              >
                <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <DateOfBirthField
        label={frequency === 'ONCE' ? 'Send on' : 'First payment'}
        value={startsOn}
        coming
        onChange={(value) => {
          setStartsOn(value);
          changed();
        }}
      />
      <Text style={styles.body} testID="schedule-summary">
        {describeSchedule(frequency, startsOn)}
      </Text>
      <Input
        label="Note (optional)"
        accessibilityLabel="Note, optional"
        placeholder="For example, Rent"
        testID="schedule-note"
        maxLength={NOTE_MAX_LENGTH}
        value={note}
        onChangeText={(text) => {
          setNote(text.replace(/[<>\n\r]/g, ''));
          changed();
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <Button label="Continue" testID="schedule-continue" onPress={review} />
      <Text style={styles.body}>
        Keep enough money in your wallet on the day. You can cancel at any time.
      </Text>
    </FormScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: theme.spacing.huge },
  label: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.sm,
    marginBottom: theme.spacing.xs,
  },
  choices: { flexDirection: 'row', gap: theme.spacing.sm },
  choice: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
  },
  choiceOn: {
    backgroundColor: theme.colors.board.mintSoft,
    borderColor: theme.colors.board.green,
  },
  choiceText: { color: theme.colors.board.ink, fontSize: theme.typography.sizes.md },
  choiceTextOn: { fontWeight: theme.typography.weights.bold },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
});
