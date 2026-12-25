import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TextStyle,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';
import { Button } from './Button';
import { Input } from './Input';
import { FormScrollView } from './FormScrollView';
import { editDisplayedAmount, formatEditableAmount } from '../services/bank-amount-input';

// The steps shared by "To MonieNaija" and "To Banks": amount (O21), review (O10), PIN (O14).
// Each step is its own screen-sized view; the two journeys own the requests and the state.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const lockArt = require('../../assets/arena20/recovery-lock.png');

/** Decimal string → minor units, without floating point. */
export function toMinor(value: string): string | null {
  const match = /^(\d{1,15})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return null;
  const result = `${match[1]}${(match[2] ?? '').padEnd(2, '0')}`.replace(/^0+/, '') || '0';
  return result === '0' ? null : result;
}

export function formatNaira(minor: string): string {
  const v = minor.padStart(3, '0');
  return `₦${v.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${v.slice(-2)}`;
}

export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();
}

const AVATAR_TINTS = [
  theme.colors.board.creamTile,
  theme.colors.board.mintSoft,
  theme.colors.board.tileWarm,
];

/** Square initials tile. The tint follows the name, so a person keeps the same colour. */
export function InitialsTile({
  name,
  size = 44,
  onMint = false,
}: {
  name: string;
  size?: number;
  /** On a mint card the tile is always cream, so it never disappears into the card. */
  onMint?: boolean;
}) {
  const tint = onMint ? 0 : [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  return (
    <View
      style={[
        styles.initials,
        {
          width: size,
          height: size,
          borderRadius: size * 0.28,
          backgroundColor: AVATAR_TINTS[tint % AVATAR_TINTS.length],
        },
      ]}
    >
      <Text style={[styles.initialsText, { fontSize: size * 0.36 }]}>{initialsOf(name)}</Text>
    </View>
  );
}

export function RecipientSummary({
  name,
  detail,
  onChange,
  changeDisabled,
  testID,
}: {
  name: string;
  detail: string;
  onChange?: () => void;
  changeDisabled?: boolean;
  testID?: string;
}) {
  return (
    <View style={styles.recipient} testID={testID}>
      <InitialsTile name={name} size={52} onMint />
      <View style={styles.flex}>
        <Text style={styles.recipientName}>{name}</Text>
        <Text style={styles.recipientDetail}>{detail}</Text>
      </View>
      {onChange ? (
        <TouchableOpacity
          style={styles.iconButton}
          accessibilityRole="button"
          accessibilityLabel="Change recipient"
          testID="change-recipient"
          disabled={changeDisabled}
          onPress={onChange}
        >
          <Feather name="edit-2" size={18} color={theme.colors.board.greenDeep} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** "Save recipient (optional)". Off until the customer turns it on. */
export function SaveRecipientSwitch({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.saveRow}>
      <View style={styles.flex}>
        <Text style={styles.saveTitle}>Save recipient (optional)</Text>
        <Text style={styles.saveHint}>Find this account more quickly next time.</Text>
      </View>
      <Switch
        testID="save-recipient-toggle"
        accessibilityLabel="Save recipient"
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: theme.colors.neutral.lightGray, true: theme.colors.board.green }}
        thumbColor={theme.colors.neutral.white}
      />
    </View>
  );
}

const PRESETS = ['1000', '2000', '5000', '10000'];

/** Matches the server's limit. */
export const NOTE_MAX_LENGTH = 60;

export function AmountStep({
  name,
  detail,
  amount,
  onAmount,
  error,
  busy,
  onReview,
  onChangeRecipient,
  testIDPrefix,
  note,
  onNote,
}: {
  name: string;
  detail: string;
  amount: string;
  onAmount: (raw: string) => void;
  error: string;
  busy: boolean;
  onReview: () => void;
  onChangeRecipient: () => void;
  testIDPrefix: 'send' | 'bank';
  note: string;
  onNote: (text: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>();
  const key = useRef<string | undefined>();
  const caret = useRef<{ start: number; end: number } | undefined>();
  const parsed = toMinor(amount);
  const clearCaret = () => {
    caret.current = undefined;
    setSelection(undefined);
  };
  const shown = !focused && parsed ? formatNaira(parsed) : formatEditableAmount(amount);
  return (
    <FormScrollView
      style={styles.screen}
      contentContainerStyle={styles.step}
      keyboardShouldPersistTaps="handled"
      testID={`${testIDPrefix}-amount-stage`}
    >
      <RecipientSummary
        name={name}
        detail={detail}
        onChange={onChangeRecipient}
        changeDisabled={busy}
      />
      <View>
        <Text style={styles.amountLabel}>Amount</Text>
        <TextInput
          testID={`${testIDPrefix}-amount`}
          accessibilityLabel="Amount in naira"
          style={[
            styles.amountInput,
            Platform.OS === 'web' &&
              ({ outlineColor: theme.colors.board.green } as unknown as TextStyle),
          ]}
          keyboardType="decimal-pad"
          placeholder="₦0.00"
          placeholderTextColor={theme.colors.neutral.gray}
          value={shown}
          selection={selection}
          onSelectionChange={(event) => {
            caret.current = event.nativeEvent.selection;
            setSelection(event.nativeEvent.selection);
          }}
          onKeyPress={(event) => {
            key.current = event.nativeEvent.key;
          }}
          onFocus={() => {
            setFocused(true);
            clearCaret();
            if (parsed && /^\d+(?:\.\d{0,2})?$/.test(amount)) {
              const [whole, fraction = ''] = amount.split('.');
              onAmount(`${whole}.${fraction.padEnd(2, '0')}`);
            }
          }}
          onBlur={() => {
            setFocused(false);
            clearCaret();
          }}
          onChangeText={(text) => {
            const edit = editDisplayedAmount(shown, text, key.current, caret.current);
            key.current = undefined;
            onAmount(edit.raw);
            caret.current = { start: edit.caret, end: edit.caret };
            setSelection(caret.current);
          }}
        />
        <View style={styles.chips}>
          {PRESETS.map((preset) => {
            const selected = !!parsed && parsed === toMinor(preset);
            return (
              <TouchableOpacity
                key={preset}
                accessibilityRole="button"
                accessibilityLabel={`Set amount ${preset} naira`}
                accessibilityState={{ selected }}
                style={[styles.chip, selected && styles.chipSelected]}
                onPress={() => {
                  onAmount(preset);
                  setSelection(undefined);
                }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                  {formatNaira(`${preset}00`).slice(0, -3)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <Input
        label="Note (optional)"
        accessibilityLabel="Note, optional"
        placeholder="For example, Rent"
        testID={`${testIDPrefix}-note`}
        value={note}
        maxLength={NOTE_MAX_LENGTH}
        onChangeText={(text) => onNote(text.replace(/[<>\n\r]/g, ''))}
      />
      {!!error && (
        <Text style={styles.error} testID={`${testIDPrefix}-error`} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <View style={styles.actions}>
        <Button
          testID="review-transfer"
          label={busy ? 'Preparing review…' : 'Review transfer'}
          loading={busy}
          disabled={busy}
          onPress={onReview}
        />
      </View>
    </FormScrollView>
  );
}

export function TransferBreakdown({
  amountMinor,
  feeMinor,
  vatMinor,
  totalMinor,
  amountLabel = 'Amount',
  note,
  testID = 'quote-summary',
}: {
  amountMinor: string;
  feeMinor: string;
  vatMinor: string;
  totalMinor: string;
  amountLabel?: string;
  note?: string;
  testID?: string;
}) {
  return (
    <View style={styles.breakdown} testID={testID}>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>{amountLabel}</Text>
        <Text style={styles.rowStrong}>{formatNaira(amountMinor)}</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>Fee</Text>
        <Text style={styles.rowValue} testID="quote-fee">
          {formatNaira(feeMinor)}
        </Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.rowLabel}>VAT</Text>
        <Text style={styles.rowValue} testID="quote-vat">
          {formatNaira(vatMinor)}
        </Text>
      </View>
      {note?.trim() ? (
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Note</Text>
          <Text style={[styles.rowValue, styles.rowNote]}>{note.trim()}</Text>
        </View>
      ) : null}
      <View style={styles.total}>
        <Text style={styles.totalLabel}>Total</Text>
        <Text style={styles.totalValue} testID="quote-total">
          {formatNaira(totalMinor)}
        </Text>
      </View>
    </View>
  );
}

export const PIN_LENGTH = 4;
const KEY_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['', '0', 'back'],
];

/**
 * O14 — the in-app keypad. The PIN is handed over as soon as its last digit is entered and is
 * cleared here at the same moment; it is never kept, logged or shown.
 */
export function PinStep({
  title = 'Enter your transaction PIN',
  hint,
  busy,
  error,
  onComplete,
  testIDPrefix,
}: {
  title?: string;
  hint?: string;
  busy: boolean;
  error: string;
  onComplete: (pin: string) => void;
  testIDPrefix: 'send' | 'bank';
}) {
  const [pin, setPin] = useState('');
  // On short screens the artwork gives way so every key stays on screen.
  const [compact, setCompact] = useState(false);
  const complete = useRef(onComplete);
  useEffect(() => {
    complete.current = onComplete;
  });
  const enter = (next: string) => {
    if (busy) return;
    const digits = next.replace(/\D/g, '').slice(0, PIN_LENGTH);
    if (digits.length < PIN_LENGTH) {
      setPin(digits);
      return;
    }
    setPin('');
    complete.current(digits);
  };
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.pinStep, compact && styles.pinStepCompact]}
      onLayout={(event) => setCompact(event.nativeEvent.layout.height < 620)}
      keyboardShouldPersistTaps="handled"
    >
      {compact ? null : (
        <Image
          source={lockArt}
          style={styles.lock}
          resizeMode="contain"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
      <Text style={styles.pinTitle} accessibilityRole="header">
        {title}
      </Text>
      {!!hint && <Text style={styles.pinHint}>{hint}</Text>}
      <View style={styles.pinBoxes}>
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <View key={index} style={[styles.pinBox, index === pin.length && styles.pinBoxNext]}>
            {index < pin.length ? <View style={styles.pinDot} /> : null}
          </View>
        ))}
        {/* Hardware keyboards and screen readers type here; the system keyboard stays closed. */}
        <TextInput
          testID={`${testIDPrefix}-pin`}
          accessibilityLabel="Transaction PIN"
          accessibilityValue={{ text: `${pin.length} of ${PIN_LENGTH} digits entered` }}
          style={styles.pinInput}
          secureTextEntry
          caretHidden
          showSoftInputOnFocus={false}
          keyboardType="number-pad"
          autoComplete="off"
          maxLength={PIN_LENGTH}
          editable={!busy}
          value={pin}
          onChangeText={enter}
        />
      </View>
      {busy ? (
        <View style={styles.pinStatus} accessibilityLiveRegion="polite">
          <ActivityIndicator color={theme.colors.board.green} />
          <Text style={styles.pinHint}>Sending securely…</Text>
        </View>
      ) : error ? (
        <Text
          style={[styles.error, styles.pinError]}
          testID={`${testIDPrefix}-error`}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <View style={styles.keypad}>
        {KEY_ROWS.map((row) => (
          <View key={row.join()} style={styles.keyRow}>
            {row.map((value) =>
              value === '' ? (
                <View key="blank" style={styles.keySlot} />
              ) : (
                <TouchableOpacity
                  key={value}
                  style={[styles.keySlot, styles.key, compact && styles.keyCompact]}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={value === 'back' ? 'Delete last digit' : value}
                  onPress={() => (value === 'back' ? setPin(pin.slice(0, -1)) : enter(pin + value))}
                >
                  {value === 'back' ? (
                    <Feather name="delete" size={22} color={theme.colors.board.ink} />
                  ) : (
                    <Text style={styles.keyText}>{value}</Text>
                  )}
                </TouchableOpacity>
              ),
            )}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: theme.colors.neutral.white },
  step: { flexGrow: 1, padding: 20, gap: 24 },
  actions: { marginTop: 'auto', gap: 8, paddingTop: 20 },
  error: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: theme.colors.feedback.error },
  initials: { alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontWeight: '700', color: theme.colors.board.ink },
  recipient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 18,
    backgroundColor: theme.colors.board.mint,
  },
  recipientName: { fontSize: 18, fontWeight: '700', color: theme.colors.board.ink },
  recipientDetail: {
    fontSize: 13,
    lineHeight: 18,
    color: theme.colors.neutral.slate,
    marginTop: 3,
  },
  iconButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  saveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: theme.colors.board.hairline,
  },
  saveTitle: { fontSize: 15, fontWeight: '700', color: theme.colors.board.ink },
  saveHint: { fontSize: 13, lineHeight: 18, color: theme.colors.neutral.slate, marginTop: 2 },
  amountLabel: { fontSize: 16, fontWeight: '600', color: theme.colors.board.ink, marginBottom: 8 },
  amountInput: {
    borderWidth: 1.5,
    borderColor: theme.colors.board.green,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 26,
    fontWeight: '700',
    color: theme.colors.board.ink,
  },
  chips: { flexDirection: 'row', gap: 6, marginTop: 14 },
  chip: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mint,
  },
  chipSelected: { backgroundColor: theme.colors.board.green },
  chipText: { fontSize: 12, fontWeight: '700', color: theme.colors.board.ink },
  chipTextSelected: { color: theme.colors.neutral.white },
  breakdown: {
    borderWidth: 1,
    borderColor: theme.colors.neutral.lightGray,
    borderRadius: 16,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.board.hairline,
  },
  rowLabel: { fontSize: 15, color: theme.colors.neutral.charcoal },
  rowNote: { flexShrink: 1, textAlign: 'right', marginLeft: 16 },
  rowValue: { fontSize: 15, color: theme.colors.board.ink },
  rowStrong: { fontSize: 16, fontWeight: '700', color: theme.colors.board.ink },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: theme.colors.board.cream,
  },
  totalLabel: { fontSize: 15, fontWeight: '700', color: theme.colors.board.ink },
  totalValue: { fontSize: 20, fontWeight: '700', color: theme.colors.board.ink },
  pinStep: { flexGrow: 1, padding: 20, gap: 14, alignItems: 'center' },
  pinStepCompact: { padding: 16, gap: 8 },
  lock: { width: 128, height: 100 },
  pinTitle: {
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    color: theme.colors.board.ink,
  },
  pinHint: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    color: theme.colors.neutral.slate,
  },
  pinBoxes: { flexDirection: 'row', gap: 14, marginVertical: 6 },
  pinBox: {
    width: 52,
    height: 52,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.colors.board.mintLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBoxNext: { borderColor: theme.colors.board.green },
  pinDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: theme.colors.board.ink,
  },
  pinInput: { ...StyleSheet.absoluteFillObject, opacity: 0 },
  pinStatus: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pinError: { textAlign: 'center' },
  keypad: { gap: 10, width: '100%', maxWidth: 360, marginTop: 'auto' },
  keyRow: { flexDirection: 'row', gap: 10 },
  keySlot: { flex: 1, minHeight: 54 },
  keyCompact: { minHeight: 46 },
  key: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: theme.colors.board.mintChip,
  },
  keyText: { fontSize: 22, fontWeight: '700', color: theme.colors.board.ink },
});
