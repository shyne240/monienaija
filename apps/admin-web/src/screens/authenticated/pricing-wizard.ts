/**
 * Plain-word pricing: what staff type, turned into the exact rule the server stores.
 * Amounts are handled as whole kobo and whole basis points; nothing passes through a float.
 */
export type PricingKind = 'fees' | 'commissions';

/** One line of a fee by amount range. The start of a line is always the end of the one before it. */
export interface BandLine {
  upTo: string;
  /** "25" is ₦25; "0.5%" is a percentage of the amount. */
  fee: string;
}

export interface PricingForm {
  productCode: string;
  productName: string;
  /** Commission only: who earns it, and whether the percentage is of the amount or of the fee. */
  recipientType: 'AGENT' | 'AGGREGATOR' | 'PLATFORM';
  basis: 'PRINCIPAL' | 'FEE';
  how: 'fixed' | 'percent' | 'both' | 'bands';
  bands: BandLine[];
  fixed: string;
  percent: string;
  least: string;
  most: string;
  vat: string;
  who: 'everyone' | 'class';
  classId: string;
  className: string;
  start: 'approved' | 'date';
  startDate: string;
  reason: string;
}

export const emptyPricing = (): PricingForm => ({
  productCode: '',
  productName: '',
  recipientType: 'AGENT',
  basis: 'PRINCIPAL',
  how: 'fixed',
  bands: [
    { upTo: '', fee: '' },
    { upTo: '', fee: '' },
  ],
  fixed: '',
  percent: '',
  least: '',
  most: '',
  vat: '7.5',
  who: 'everyone',
  classId: '',
  className: '',
  start: 'approved',
  startDate: '',
  reason: '',
});

const scaled = (text: string, places: number): bigint | null => {
  const value = text.replace(/[,₦%\s]/g, '');
  if (!new RegExp(`^\\d{1,15}(?:\\.\\d{1,${places}})?$`).test(value)) return null;
  const [whole = '0', part = ''] = value.split('.');
  return BigInt(whole + part.padEnd(places, '0'));
};
/** "50" or "50.50" naira as kobo. */
export const kobo = (text: string): bigint | null => scaled(text, 2);
/** "1.5" percent as basis points. */
export const basisPoints = (text: string): bigint | null => scaled(text, 2);

export const naira = (amount: bigint): string =>
  `₦${(amount / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${
    amount % 100n ? `.${String(amount % 100n).padStart(2, '0')}` : ''
  }`;

/** A stored amount in kobo as staff read it. */
export const plainNaira = (minor: unknown): string =>
  /^\d+$/.test(String(minor)) ? naira(BigInt(String(minor))) : 'Amount not readable';

const usesFixed = (form: PricingForm) => form.how === 'fixed' || form.how === 'both';
const usesPercent = (form: PricingForm) => form.how === 'percent' || form.how === 'both';

export interface Band {
  upToMinor: string | null;
  flatFeeMinor: string;
  percentageBps: number;
}
/** The typed lines as the server stores them, or the first thing that is wrong. */
export function readBands(lines: BandLine[]): { bands: Band[]; problem: string } {
  const bands: Band[] = [];
  let before = 0n;
  for (const [index, line] of lines.entries()) {
    const last = index === lines.length - 1;
    const name = `Line ${index + 1}`;
    const upTo = last ? null : kobo(line.upTo);
    if (!last && upTo === null)
      return { bands: [], problem: `${name}: enter the amount it goes up to, in naira.` };
    if (upTo !== null && upTo <= before)
      return { bands: [], problem: `${name}: “up to” must be more than ${naira(before)}.` };
    const percent = line.fee.trim().endsWith('%');
    const fee = percent ? basisPoints(line.fee) : kobo(line.fee);
    if (fee === null || (percent && fee > 10_000n))
      return {
        bands: [],
        problem: `${name}: enter the fee, for example 25 or 0.5%. Use 0 when it is free.`,
      };
    bands.push({
      upToMinor: upTo === null ? null : upTo.toString(),
      flatFeeMinor: percent ? '0' : fee.toString(),
      percentageBps: percent ? Number(fee) : 0,
    });
    if (upTo !== null) before = upTo;
  }
  return { bands, problem: '' };
}
/** Where a line starts: one kobo after the line before it ends. */
export function bandStart(lines: BandLine[], index: number): string {
  if (index === 0) return '₦0';
  const end = kobo(lines[index - 1]!.upTo);
  return end === null ? 'above the line before' : `above ${naira(end)}`;
}
export function bandWords(bands: Band[]): string[] {
  return bands.map((band, index) => {
    const fee =
      BigInt(band.flatFeeMinor) > 0n
        ? naira(BigInt(band.flatFeeMinor))
        : band.percentageBps
          ? `${band.percentageBps / 100}%`
          : 'free';
    const from = index ? bands[index - 1]!.upToMinor : null;
    if (band.upToMinor === null)
      return from === null ? `any amount: ${fee}` : `above ${naira(BigInt(from))}: ${fee}`;
    return `up to ${naira(BigInt(band.upToMinor))}: ${fee}`;
  });
}
/** A fixed part plus a percentage has no least or most: the server's formula has no such model. */
const usesBounds = (form: PricingForm, kind: PricingKind) =>
  form.how === 'percent' || (kind === 'fees' && form.how === 'both');

export const PRICING_STEPS = ['Service', 'Amount', 'Who', 'Check and send'] as const;

export function pricingProblem(step: number, form: PricingForm, kind: PricingKind): string {
  if (step === 0 && !form.productCode) return 'Choose the service.';
  if (step === 1) {
    if (form.how === 'bands') {
      const { problem } = readBands(form.bands);
      if (problem) return problem;
    }
    if (usesFixed(form) && kobo(form.fixed) === null) return 'Enter the fixed amount in naira.';
    if (usesPercent(form)) {
      const rate = basisPoints(form.percent);
      if (rate === null || rate === 0n) return 'Enter the percentage, for example 1.5.';
      if (rate > 10_000n) return 'The percentage cannot be more than 100.';
    }
    if (usesBounds(form, kind)) {
      if (form.least && kobo(form.least) === null) return 'Enter the least amount in naira.';
      if (form.most && kobo(form.most) === null) return 'Enter the most amount in naira.';
      if (form.least && form.most && kobo(form.least)! > kobo(form.most)!)
        return 'The least amount is bigger than the most.';
    }
    if (kind === 'fees') {
      const vat = basisPoints(form.vat);
      if (vat === null || vat > 10_000n)
        return 'Enter the VAT percentage, for example 7.5. Use 0 when there is no VAT.';
    }
  }
  if (step === 2) {
    if (form.who === 'class' && !form.classId) return 'Choose the class.';
    if (form.start === 'date' && !form.startDate) return 'Choose the start date.';
  }
  if (step === 3 && !form.reason.trim()) return 'Say why, in a few words.';
  return '';
}

/** An example for staff to check, using the same order as the server: work out, then least and most. */
export function pricingExample(
  form: PricingForm,
  kind: PricingKind,
  amount: bigint,
): bigint | null {
  if (kind === 'commissions' && form.basis === 'FEE' && usesPercent(form)) return null;
  if (form.how === 'bands') {
    const band = readBands(form.bands).bands.find(
      (row) => row.upToMinor === null || amount <= BigInt(row.upToMinor),
    );
    return band
      ? BigInt(band.flatFeeMinor) + (amount * BigInt(band.percentageBps)) / 10_000n
      : null;
  }
  const fixed = usesFixed(form) ? kobo(form.fixed) : 0n;
  const rate = usesPercent(form) ? basisPoints(form.percent) : 0n;
  if (fixed === null || rate === null) return null;
  let result = fixed + (amount * rate) / 10_000n;
  if (usesBounds(form, kind)) {
    const least = form.least ? kobo(form.least) : null;
    const most = form.most ? kobo(form.most) : null;
    if (least !== null && result < least) result = least;
    if (most !== null && result > most) result = most;
  }
  return result;
}

export function pricingSentence(form: PricingForm, kind: PricingKind): string {
  if (form.how === 'bands') return bandWords(readBands(form.bands).bands).join(' · ');
  const parts = [
    usesFixed(form) && kobo(form.fixed) !== null ? naira(kobo(form.fixed)!) : '',
    usesPercent(form) && form.percent
      ? `${form.percent.replace(/[%\s]/g, '')}% of the ${
          kind === 'commissions' && form.basis === 'FEE' ? 'fee' : 'amount'
        }`
      : '',
  ].filter(Boolean);
  const bounds = usesBounds(form, kind)
    ? [
        form.least && kobo(form.least) !== null ? `at least ${naira(kobo(form.least)!)}` : '',
        form.most && kobo(form.most) !== null ? `at most ${naira(kobo(form.most)!)}` : '',
      ].filter(Boolean)
    : [];
  return parts.join(' plus ') + (bounds.length ? `, ${bounds.join(' and ')}` : '');
}

/** Class rules sit above everyone rules, so a new everyone price can never override a class price. */
const CLASS_PRIORITY = 1_000;
export interface ExistingRule {
  priority?: unknown;
  customerClassCode?: unknown;
  agentClassId?: unknown;
}
/** The newest approved rule for the same people must win, and two rules may never tie. */
export function nextPriority(rules: ExistingRule[], classId: string): number {
  const base = classId ? CLASS_PRIORITY : 0;
  const ceiling = classId ? 1_000_000 : CLASS_PRIORITY - 1;
  const top = rules
    .filter((rule) => (rule.customerClassCode ?? rule.agentClassId ?? '') === classId)
    .reduce(
      (highest, rule) =>
        typeof rule.priority === 'number' ? Math.max(highest, rule.priority) : highest,
      base,
    );
  return Math.min(ceiling, top + 1);
}

/** The exact body for the existing governed create route. */
export function pricingPayload(
  form: PricingForm,
  kind: PricingKind,
  priority: number,
  now: Date,
): Record<string, unknown> {
  const text = (value: bigint | null) => (value === null ? undefined : value.toString());
  const rate = usesPercent(form) ? Number(basisPoints(form.percent)) : undefined;
  const least = usesBounds(form, kind) && form.least ? kobo(form.least) : null;
  const most = usesBounds(form, kind) && form.most ? kobo(form.most) : null;
  const common = {
    reason: form.reason.trim(),
    productCode: form.productCode,
    currency: 'NGN',
    effectiveFrom: (form.start === 'date'
      ? new Date(`${form.startDate}T00:00:00+01:00`)
      : now
    ).toISOString(),
    priority,
    isActive: true,
  };
  const body: Record<string, unknown> =
    kind === 'fees'
      ? {
          ...common,
          flatFeeMinor: usesFixed(form) ? text(kobo(form.fixed)) : undefined,
          percentageBps: rate,
          minimumFeeMinor: text(least),
          maximumFeeMinor: text(most),
          amountBands: form.how === 'bands' ? readBands(form.bands).bands : undefined,
          // Always said, even when it is 0: the server refuses to guess the VAT.
          vatBps: Number(basisPoints(form.vat)),
          customerClassCode: form.who === 'class' ? form.classId : undefined,
        }
      : {
          ...common,
          recipientType: form.recipientType,
          calculationBasis: form.basis,
          calculationModel:
            form.how === 'fixed'
              ? 'FIXED'
              : form.how === 'both'
                ? 'FLAT_PLUS_PERCENTAGE'
                : least !== null && most !== null
                  ? 'PERCENTAGE_MIN_MAX'
                  : least !== null
                    ? 'PERCENTAGE_MIN'
                    : most !== null
                      ? 'PERCENTAGE_MAX'
                      : 'PERCENTAGE',
          flatCommissionMinor: usesFixed(form) ? text(kobo(form.fixed)) : undefined,
          percentageBps: rate,
          minimumCommissionMinor: text(least),
          maximumCommissionMinor: text(most),
          agentClassId: form.who === 'class' ? form.classId : undefined,
        };
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}
