import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { Button } from '../../components/Button';
import { DateOfBirthField } from '../../components/DateOfBirthField';
import { ApiClient, ApiError } from '../../services/api-client';
import { savePdf, sharePdf } from '../../services/pdf-file';
import { statementPeriods, type StatementChoice } from '../../services/statement-periods';
import { theme } from '../../theme';

interface StatementFile {
  fileName: string;
  transactions: number;
  contentBase64: string;
}

/** Account statement: pick a period, then download or share the official PDF. */
export const StatementScreen: React.FC = () => {
  const [periods] = useState(() => statementPeriods(new Date()));
  const [choice, setChoice] = useState<StatementChoice>('THIS_MONTH');
  const [from, setFrom] = useState(periods.THIS_MONTH.from);
  const [to, setTo] = useState(periods.THIS_MONTH.to);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const range = choice === 'CUSTOM' ? { from, to } : periods[choice];

  const get = async (action: 'save' | 'share') => {
    if (range.from > range.to) {
      setError('The end date must be on or after the start date.');
      return;
    }
    setBusy(action);
    setError('');
    setDone('');
    try {
      const file = await ApiClient.get<StatementFile>(
        `/customers/me/statement?from=${range.from}&to=${range.to}`,
      );
      const name = file.fileName.replace(/\.pdf$/i, '').replace(/[^\w-]/g, '-');
      await (action === 'save' ? savePdf : sharePdf)(file.contentBase64, name);
      if (action === 'save')
        setDone(
          file.transactions === 0
            ? 'Statement saved. There were no transactions in this period.'
            : 'Statement saved.',
        );
    } catch (caught) {
      if (caught instanceof Error && caught.message === 'CANCELLED') return;
      setError(
        caught instanceof ApiError && (caught.status === 400 || caught.status === 404)
          ? caught.message
          : 'Your statement could not be made just now. Try again.',
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.body}>
        A statement lists every transaction in the period, with your opening and closing balance.
      </Text>
      <View style={styles.choices}>
        {(
          [
            ['THIS_MONTH', 'This month'],
            ['LAST_MONTH', 'Last month'],
            ['THREE_MONTHS', 'Last 3 months'],
            ['THIS_YEAR', 'This year'],
            ['CUSTOM', 'Choose dates'],
          ] as Array<[StatementChoice, string]>
        ).map(([value, label]) => {
          const selected = value === choice;
          return (
            <TouchableOpacity
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              style={[styles.choice, selected && styles.choiceOn]}
              onPress={() => {
                setChoice(value);
                setError('');
                setDone('');
              }}
            >
              <Text style={[styles.choiceText, selected && styles.choiceTextOn]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {choice === 'CUSTOM' ? (
        <>
          <DateOfBirthField label="From" value={from} onChange={setFrom} />
          <DateOfBirthField label="To" value={to} onChange={setTo} />
        </>
      ) : (
        <Text style={styles.range} testID="statement-range">
          {day(range.from)} to {day(range.to)}
        </Text>
      )}
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {done ? (
        <Text accessibilityLiveRegion="polite" style={styles.done}>
          {done}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label="Download PDF"
          icon="download"
          variant="mint"
          testID="statement-download"
          loading={busy === 'save'}
          disabled={busy !== null}
          onPress={() => void get('save')}
          style={styles.action}
        />
        <Button
          label="Share"
          icon="share-2"
          variant="accent"
          testID="statement-share"
          loading={busy === 'share'}
          disabled={busy !== null}
          onPress={() => void get('share')}
          style={styles.action}
        />
      </View>
    </ScrollView>
  );
};

const day = (value: string) =>
  new Date(`${value}T12:00:00`).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.lg },
  body: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.md, lineHeight: 22 },
  choices: { gap: theme.spacing.sm },
  choice: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.lg,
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
  range: {
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    textAlign: 'center',
  },
  error: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
  done: { color: theme.colors.board.green, fontSize: theme.typography.sizes.sm },
  actions: { flexDirection: 'row', gap: theme.spacing.sm },
  action: { flex: 1 },
});
