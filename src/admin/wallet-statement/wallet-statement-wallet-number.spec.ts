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

const verified = (value: string, at: string, isPrimary = false, createdAt = at) => ({
  value,
  normalizedValue: value.replace(/^\+234/, ''),
  isPrimary,
  verifiedAt: at,
  createdAt,
});

describe('selecting the wallet number', () => {
  test('a single verified primary number is the wallet number', () => {
    expect(
      selectVerifiedWalletPhone([verified('+2348031234567', '2026-10-01T09:00:00Z', true)]),
    ).toBe('+2348031234567');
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

  /*
   * The contract is the platform's identification rule, not a preference: a customer is identified by
   * the one verified primary phone the eligibility gate requires. A verified *secondary* number can
   * receive an SMS, but it is not the wallet's number, so it is never printed as one — the document
   * says unavailable instead. These three cases are what separate "identifies the wallet" from
   * "could reach the customer".
   */
  test('verified secondary numbers alone are not a wallet number', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
        verified('+2348031234567', '2026-11-20T10:00:00Z'),
      ]),
    ).toBeNull();
  });

  test('a primary whose verification was invalidated leaves the wallet number unavailable', () => {
    // Exactly what `CustomerService.updateContactMethod` leaves behind after an unproven value change.
    expect(
      selectVerifiedWalletPhone([
        { value: '+2348105550001', isPrimary: true, verifiedAt: null },
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
      ]),
    ).toBeNull();
  });

  test('the verified primary is used even when a secondary was verified more recently', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+2348022220002', '2026-11-25T09:00:00Z'),
        verified('+2348031234567', '2026-09-01T09:00:00Z', true),
      ]),
    ).toBe('+2348031234567');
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

  test('a verified primary holding a masked value is not printed, and is not replaced', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+234••••4567', '2026-11-20T10:00:00Z', true),
        verified('+2348022220002', '2026-10-01T09:00:00Z'),
      ]),
    ).toBeNull();
  });

  /*
   * The tiebreak exists because the platform's own selector has one. `NotificationChannelResolver`
   * picks a customer's SMS destination with `ORDER BY is_primary DESC, verified_at DESC, created_at
   * ASC`; if two verified rows tie on the first two keys, "whichever the database returned first"
   * would be a statement number the platform itself would not use. Two rows verified at the same
   * instant but created apart must therefore resolve to the older row.
   */
  test('a tie on verification resolves the same way the platform resolves it', () => {
    expect(
      selectVerifiedWalletPhone([
        verified('+2348022220002', '2026-10-01T09:00:00Z', true, '2026-11-20T09:00:00Z'),
        verified('+2348031234567', '2026-10-01T09:00:00Z', true, '2026-09-01T09:00:00Z'),
      ]),
    ).toBe('+2348031234567');
  });

  test('the primary wins regardless of how the other rows are ordered or dated', () => {
    const rows = [
      verified('+2348011110001', '2026-11-01T00:00:00Z', false, '2026-08-01T00:00:00Z'),
      verified('+2348022220002', '2026-09-01T00:00:00Z', true, '2026-07-01T00:00:00Z'),
      verified('+2348033330003', '2026-12-01T00:00:00Z', false, '2026-06-01T00:00:00Z'),
    ];
    for (const rotation of [rows, [rows[1]!, rows[2]!, rows[0]!], [rows[2]!, rows[0]!, rows[1]!]]) {
      expect(selectVerifiedWalletPhone(rotation)).toBe('+2348022220002');
    }
    expect(selectVerifiedWalletPhone(rows.filter((row) => !row.isPrimary))).toBeNull();
  });

  test('two primaries still resolve deterministically, newest verification first', () => {
    // The application clears the old primary before setting a new one, so this is malformed data —
    // but a malformed record must not make the printed number depend on row order.
    const older = verified('+2348022220002', '2026-09-01T00:00:00Z', true, '2026-07-01T00:00:00Z');
    const newer = verified('+2348031234567', '2026-11-01T00:00:00Z', true, '2026-08-01T00:00:00Z');
    expect(selectVerifiedWalletPhone([older, newer])).toBe('+2348031234567');
    expect(selectVerifiedWalletPhone([newer, older])).toBe('+2348031234567');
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
