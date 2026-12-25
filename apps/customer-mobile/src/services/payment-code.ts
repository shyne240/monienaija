import qrcode from 'qrcode-generator';

/** What a MonieNaija QR code says: who to pay and, for a request, how much and what for. */
export interface PaymentCode {
  to: string;
  /** Kobo. */
  amountMinor?: string;
  note?: string;
}

const PREFIX = 'monienaija:pay?';

export function writePaymentCode(code: PaymentCode): string {
  const parts = [`to=${code.to}`];
  if (code.amountMinor) parts.push(`amount=${code.amountMinor}`);
  if (code.note?.trim()) parts.push(`note=${encodeURIComponent(code.note.trim())}`);
  return PREFIX + parts.join('&');
}

/**
 * Reads a scanned code. Anything that is not a MonieNaija payment code is refused. The name is
 * never taken from the code: the app always looks the number up and shows who it belongs to.
 */
export function readPaymentCode(text: string): PaymentCode | null {
  const value = text.trim();
  if (/^\d{10}$/.test(value)) return { to: value };
  if (!value.startsWith(PREFIX) || value.length > 400) return null;
  const found: Record<string, string> = {};
  for (const part of value.slice(PREFIX.length).split('&')) {
    const at = part.indexOf('=');
    if (at > 0) found[part.slice(0, at)] = part.slice(at + 1);
  }
  if (!/^\d{10}$/.test(found.to ?? '')) return null;
  let note = '';
  try {
    note = decodeURIComponent(found.note ?? '')
      .replace(/[<>\n\r]/g, '')
      .trim()
      .slice(0, 60);
  } catch {
    return null;
  }
  return {
    to: found.to as string,
    ...(/^[1-9]\d{0,14}$/.test(found.amount ?? '') ? { amountMinor: found.amount } : {}),
    ...(note ? { note } : {}),
  };
}

/** The black squares of a QR code, as rows of true and false. */
export function qrSquares(text: string): boolean[][] {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_unused, column) => code.isDark(row, column)),
  );
}
