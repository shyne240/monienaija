import {
  isPrintablePhone,
  selectVerifiedWalletPhone,
  WALLET_NUMBER_LABEL,
  WALLET_NUMBER_UNAVAILABLE,
  walletNumberLabel,
  walletNumberLine,
} from './wallet-statement-wallet-number';

/**
 * The wallet's number is resolved here, so the properties that matter are proved here:
 *
 *  - only a *verified* phone of the wallet's own owner can be printed;
 *  - the primary number wins, then the most recently verified one;
 *  - a masked, redacted or empty value is never printed as if it were a number;
 *  - "no number" is an explicit sentence, never a blank or a fragment of an id.
 *
 * The last one is the regression this feature exists for: the statement used to print
 * `•••• F356`, the tail of the wallet's UUID, in the place where a wallet number belongs.
 */

const verified = (value: string, at: string, isPrimary = false) => ({
  value,
  normalizedValue: value.replace(/^\+234/, ''),
  isPrimary,
  verifiedAt: at,
});

describe('selecting the wallet number', () => {
  test('a single verified number is the wallet number', () => {
    expect(selectVerifiedWalletPhone([verified('+2348031234567', '2026-10-01T09:00:00Z')])).toBe(
      '+2348031234567',
    );
  });

  test('an unverified number is never printed, even when it is the only one', () => {
    expect(
      selectVerifiedWalletPhone([
        { value: '+2348031234567', isPrimary: true, verifiedAt: null },
        { value: '+2348099990001', isPrimary: false },
      ]),
    ).toBeNull();
  });

  test('the primary verified number wins over a newer secondary one', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+2348022220002', '2026-11-20T10:00:00Z'),
        verified('+2348031234567', '2026-10-01T09:00:00Z', true),
      ]),
    ).toBe('+2348031234567');
  });

  test('without a primary, the most recently verified number is used', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
        verified('+2348031234567', '2026-11-20T10:00:00Z'),
      ]),
    ).toBe('+2348031234567');
  });

  test('an unverified primary loses to a verified secondary', () => {
    expect(
      selectVerifiedWalletPhone([
        { value: '+2348031234567', isPrimary: true, verifiedAt: null },
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
      ]),
    ).toBe('+2348022220002');
  });

  test('a masked or malformed value is not a printable number', () => {
    expect(isPrintablePhone('+234••••4567')).toBe(false);
    expect(isPrintablePhone('•••• F356')).toBe(false);
    expect(isPrintablePhone('')).toBe(false);
    expect(isPrintablePhone('  ')).toBe(false);
    // A UUID fragment is exactly what this feature removed; it must never pass as a number.
    expect(isPrintablePhone('F356')).toBe(false);
    expect(isPrintablePhone('+2348031234567')).toBe(true);
    expect(isPrintablePhone('8031234567')).toBe(true);
  });

  test('a verified row holding a masked value is skipped rather than printed', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+234••••4567', '2026-11-20T10:00:00Z', true),
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
      ]),
    ).toBe('+2348022220002');
  });

  test('no candidates at all means no number, not an empty string', () => {
    expect(selectVerifiedWalletPhone([])).toBeNull();
  });
});

describe('what the document and the preview print', () => {
  test('a number is labelled "Wallet number" and printed in full', () => {
    expect(WALLET_NUMBER_LABEL).toBe('Wallet number');
    expect(walletNumberLine('+2348031234567')).toBe('Wallet number +2348031234567');
    expect(walletNumberLabel('+2348031234567')).toBe('+2348031234567');
  });

  test('a wallet with no verified number says so, once, in the words the reader sees', () => {
    expect(WALLET_NUMBER_UNAVAILABLE).toBe('Wallet number unavailable.');
    expect(walletNumberLine(null)).toBe('Wallet number unavailable.');
    expect(walletNumberLabel(null)).toBe('Wallet number unavailable.');
  });

  test('a non-printable value is treated as no number rather than shown raw', () => {
    expect(walletNumberLine('•••• F356')).toBe('Wallet number unavailable.');
    expect(walletNumberLabel('+234••••4567')).toBe('Wallet number unavailable.');
  });

  test('nothing in this module can echo a UUID fragment as a number', () => {
    // The exact value the statement used to print, taken from a real wallet id suffix.
    const uuidSuffix = '•••• F356';
    expect(walletNumberLine(uuidSuffix)).not.toContain('F356');
    expect(walletNumberLine(uuidSuffix)).toBe(WALLET_NUMBER_UNAVAILABLE);
  });
});
