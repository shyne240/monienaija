import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';
import { Button } from './Button';

const ROW = 44;
const VISIBLE_ROWS = 5;
const EARLIEST_YEAR = 1900;
/** Where the wheels rest before a date has been chosen; never saved unless the customer confirms. */
const STARTING_AGE = 25;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (value: number) => String(value).padStart(2, '0');

interface Parts {
  year: number;
  month: number;
  day: number;
}

function parse(value: string): Parts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Keep a date real (no 31 April) and never in the future. */
function clamp(parts: Parts, today: Parts): Parts {
  const month = parts.year === today.year ? Math.min(parts.month, today.month) : parts.month;
  const lastDay =
    parts.year === today.year && month === today.month ? today.day : daysInMonth(parts.year, month);
  return { year: parts.year, month, day: Math.min(parts.day, lastDay) };
}

interface WheelProps {
  name: string;
  options: Array<{ value: number; label: string }>;
  selected: number;
  onSelect: (value: number) => void;
}

const Wheel: React.FC<WheelProps> = ({ name, options, selected, onSelect }) => {
  const scroll = useRef<ScrollView>(null);
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === selected),
  );

  useEffect(() => {
    scroll.current?.scrollTo({ y: index * ROW, animated: false });
  }, [index, options.length]);

  const settle = (offset: number) => {
    const next = options[Math.max(0, Math.min(options.length - 1, Math.round(offset / ROW)))];
    if (next && next.value !== selected) onSelect(next.value);
  };

  return (
    <View style={styles.wheel}>
      <Text style={styles.wheelName}>{name}</Text>
      <ScrollView
        ref={scroll}
        testID={`dob-${name.toLowerCase()}`}
        accessibilityLabel={name}
        style={styles.wheelList}
        contentContainerStyle={styles.wheelContent}
        contentOffset={{ x: 0, y: index * ROW }}
        showsVerticalScrollIndicator={false}
        snapToInterval={ROW}
        decelerationRate="fast"
        nestedScrollEnabled
        onLayout={() => scroll.current?.scrollTo({ y: index * ROW, animated: false })}
        onMomentumScrollEnd={(event) => settle(event.nativeEvent.contentOffset.y)}
      >
        {options.map((option) => {
          const isSelected = option.value === selected;
          return (
            <Pressable
              key={option.value}
              style={styles.option}
              accessibilityRole="button"
              accessibilityLabel={`${name} ${option.label}`}
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(option.value)}
            >
              <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
};

interface DateOfBirthFieldProps {
  /** `YYYY-MM-DD`, or an empty string before a date has been chosen. */
  value: string;
  onChange: (value: string) => void;
  /** Other dates that have already happened, such as a statement period, use the same selector. */
  label?: string;
  /** Choose a coming date, up to the end of next year, instead of a past one. */
  coming?: boolean;
}

/** Date of birth chosen by scrolling day, month and year, so it can never be mistyped. */
export const DateOfBirthField: React.FC<DateOfBirthFieldProps> = ({
  value,
  onChange,
  label = 'Date of birth',
  coming = false,
}) => {
  const now = useMemo<Parts>(() => {
    const date = new Date();
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
  }, []);
  /** The latest date that can be chosen. */
  const today = useMemo<Parts>(
    () => (coming ? { year: now.year + 1, month: 12, day: 31 } : now),
    [coming, now],
  );
  const chosen = parse(value);
  const [draft, setDraft] = useState<Parts | null>(null);

  const open = () =>
    setDraft(chosen ?? (coming ? now : { year: now.year - STARTING_AGE, month: 1, day: 1 }));
  const close = () => setDraft(null);
  const update = (change: Partial<Parts>) =>
    setDraft((current) => (current ? clamp({ ...current, ...change }, today) : current));
  const confirm = () => {
    if (draft) onChange(`${draft.year}-${pad(draft.month)}-${pad(draft.day)}`);
    close();
  };

  const display = chosen
    ? `${chosen.day} ${MONTHS[chosen.month - 1]} ${chosen.year}`
    : label === 'Date of birth'
      ? 'Select your date of birth'
      : 'Select a date';
  const lastMonth = draft?.year === today.year ? today.month : 12;
  const lastDay =
    draft && draft.year === today.year && draft.month === today.month
      ? today.day
      : draft
        ? daysInMonth(draft.year, draft.month)
        : 31;

  const days = useMemo(
    () => range(1, lastDay).map((day) => ({ value: day, label: String(day) })),
    [lastDay],
  );
  const months = useMemo(
    () => MONTHS.slice(0, lastMonth).map((label, index) => ({ value: index + 1, label })),
    [lastMonth],
  );
  const years = useMemo(
    () =>
      range(coming ? now.year : EARLIEST_YEAR, today.year).map((year) => ({
        value: year,
        label: String(year),
      })),
    [coming, now.year, today.year],
  );

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        testID="date-of-birth"
        accessibilityRole="button"
        accessibilityLabel={chosen ? `${label}, ${display}` : `${label}, not selected`}
        accessibilityHint="Opens the date selector"
        onPress={open}
        style={styles.field}
      >
        <Text style={[styles.fieldText, !chosen && styles.placeholder]}>{display}</Text>
        <Feather name="calendar" size={18} color={theme.colors.board.green} accessible={false} />
      </Pressable>
      <Modal visible={!!draft} transparent animationType="slide" onRequestClose={close}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="Close date selector"
            onPress={close}
          />
          {draft && (
            <View style={styles.sheet} accessibilityViewIsModal>
              <Text style={styles.title}>{label}</Text>
              <Text style={styles.preview} testID="dob-preview">
                {`${draft.day} ${MONTHS[draft.month - 1]} ${draft.year}`}
              </Text>
              <View style={styles.wheels}>
                <View style={styles.band} pointerEvents="none" />
                <Wheel
                  name="Day"
                  options={days}
                  selected={draft.day}
                  onSelect={(day) => update({ day })}
                />
                <Wheel
                  name="Month"
                  options={months}
                  selected={draft.month}
                  onSelect={(month) => update({ month })}
                />
                <Wheel
                  name="Year"
                  options={years}
                  selected={draft.year}
                  onSelect={(year) => update({ year })}
                />
              </View>
              <Button label="Use this date" onPress={confirm} />
              <Button label="Cancel" variant="text" onPress={close} />
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
};

const WHEEL_NAME_HEIGHT = 28;
const styles = StyleSheet.create({
  container: { marginBottom: theme.spacing.lg, width: '100%' },
  label: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 12,
    backgroundColor: theme.colors.neutral.white,
    paddingHorizontal: theme.spacing.md,
    height: 50,
  },
  fieldText: { color: theme.colors.board.ink, fontSize: theme.typography.sizes.base },
  placeholder: { color: theme.colors.neutral.gray },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(11, 18, 16, 0.45)' },
  sheet: {
    backgroundColor: theme.colors.neutral.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: theme.spacing.xl,
    paddingTop: theme.spacing.xxl,
    paddingBottom: theme.spacing.xxl,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  title: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
  },
  preview: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    textAlign: 'center',
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.lg,
  },
  wheels: { flexDirection: 'row', marginBottom: theme.spacing.lg },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: WHEEL_NAME_HEIGHT + ROW * Math.floor(VISIBLE_ROWS / 2),
    height: ROW,
    borderRadius: 12,
    backgroundColor: theme.colors.board.mint,
  },
  wheel: { flex: 1 },
  wheelName: {
    height: WHEEL_NAME_HEIGHT,
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
  },
  wheelList: { height: ROW * VISIBLE_ROWS },
  wheelContent: { paddingVertical: ROW * Math.floor(VISIBLE_ROWS / 2) },
  option: { height: ROW, alignItems: 'center', justifyContent: 'center' },
  optionText: { fontSize: theme.typography.sizes.md, color: theme.colors.neutral.slate },
  optionTextSelected: {
    color: theme.colors.board.greenDeep,
    fontWeight: theme.typography.weights.bold,
  },
});

export default DateOfBirthField;
