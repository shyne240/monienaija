/**
 * Staff type a phone number the way people say it (0803…), while contacts are stored as +234803….
 * These helpers turn what was typed into the ten-digit national form, or the part of it given.
 */
export function phoneSearchDigits(term: string): string | null {
  const compact = term.replace(/[\s()-]/g, '');
  if (!/^\+?\d{4,14}$/.test(compact)) return null;
  const local = compact.replace(/^\+?234/, '').replace(/^\+?0+/, '');
  return /^\d{3,10}$/.test(local) ? local : null;
}

/** A complete Nigerian mobile number, or null. Knowing the whole number is enough to match on it. */
export function completePhone(term: string): string | null {
  const local = phoneSearchDigits(term);
  return local && /^[789]\d{9}$/.test(local) ? local : null;
}

/** SQL that is true when the customer at `customerId` owns the ten-digit number at `parameter`. */
export function ownsPhoneSql(customerId: string, parameter: string): string {
  return `EXISTS (SELECT 1 FROM customer_contact_methods phone_match
    WHERE phone_match.customer_id = ${customerId} AND phone_match.deleted_at IS NULL
      AND phone_match.type = 'PHONE'
      AND right(regexp_replace(phone_match.value, '[^0-9]', '', 'g'), 10) = ${parameter})`;
}
