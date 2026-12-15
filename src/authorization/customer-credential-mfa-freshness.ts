/**
 * Approved issuance-time limit. This only evaluates a timestamp: it is NOT proof of MFA,
 * session authenticity, or authorization. A future issuance path must first verify that
 * the timestamp is the auth_time of the MFA assertion bound to an active protected A2
 * session; session issuance, refresh, last_seen and caller-provided timestamps are not proof.
 *
 * A2 accepts clock skew while validating token validity, but issuance explicitly requires
 * auth_time to be in the preceding five minutes. Future timestamps therefore fail closed,
 * including those within the A2 token clock-skew tolerance.
 */
export function isCustomerCredentialMfaFresh(authTime: unknown, now: Date): boolean {
  if (!(authTime instanceof Date) || !(now instanceof Date)) return false;
  const authMillis = authTime.getTime();
  const nowMillis = now.getTime();
  if (!Number.isFinite(authMillis) || !Number.isFinite(nowMillis)) return false;
  const age = nowMillis - authMillis;
  return age >= 0 && age <= 5 * 60 * 1000;
}
