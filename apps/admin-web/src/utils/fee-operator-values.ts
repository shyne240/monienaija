/** NGN fee form values. Unit labels (₦, %) belong outside the editable text. */
type StoredInteger = string | number | null | undefined;

const unpad = (digits: string) => digits.replace(/^0+(?=\d)/, '');

/** For unscaled integer controls (e.g. priority, or commission bps with its existing label). */
export function integerInput(value: StoredInteger): string {
  if (value == null) return '';
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new Error('Expected an exact integer; larger amounts must arrive as digit strings.');
  }
  const text = String(value).trim();
  if (text && !/^\d+$/.test(text)) throw new Error('Expected a non-negative whole number.');
  return unpad(text);
}

/** Move the decimal point in text. Never multiply floating point or round away a third place. */
function hundredths(input: string, label: string): string {
  const text = input.trim();
  if (text === '') return '';
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.startsWith('.') ? `0${text}` : text);
  if (!match) throw new Error(`${label} must be a non-negative decimal with at most two places.`);
  return unpad(match[1] + (match[2] ?? '').padEnd(2, '0'));
}

function twoPlaces(digits: string): string {
  if (digits === '') return '';
  const padded = digits.padStart(3, '0');
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

// With leading zeroes removed, length then lexical order compares even BIGINTs exactly.
function bounded(digits: string, max: string, message: string): string {
  if (digits.length > max.length || (digits.length === max.length && digits > max)) {
    throw new RangeError(message);
  }
  return digits;
}

const kobo = (digits: string) =>
  bounded(digits, '9223372036854775807', 'Fee amount exceeds the supported minor-unit range.');
const bps = (digits: string) => bounded(digits, '10000', 'Rate cannot exceed 100%.');

/** Optional body values: blank is omitted; explicit zero is the string '0' (money) or number 0 (rate). */
export function nairaToMinor(input: string): string | undefined {
  const digits = kobo(hundredths(input, 'Naira amount'));
  return digits === '' ? undefined : digits;
}

export function minorToNairaInput(value: StoredInteger): string {
  return twoPlaces(kobo(integerInput(value)));
}

export function percentToBps(input: string): number | undefined {
  const digits = bps(hundredths(input, 'Percentage'));
  return digits === '' ? undefined : Number(digits); // Bounded to 0–10000 before conversion.
}

export function bpsToPercentInput(value: StoredInteger): string {
  return twoPlaces(bps(integerInput(value)));
}
