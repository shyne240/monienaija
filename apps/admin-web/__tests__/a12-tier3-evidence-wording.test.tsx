/**
 * The Tier 3 panel must speak to a reviewer, not to an engineer.
 *
 * These tests pin the wording rules that the browser walkthrough asserts on: every blocked state
 * says *which* evidence is missing or expired, *who* must act next, and — critically — the staff
 * sentence never leads with a raw action constant or a customer UUID.
 */
import { describeEvidence } from '../src/screens/authenticated/Tier3AddressReviewPanel';

const future = new Date(Date.now() + 90 * 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();

describe('Tier 3 address evidence wording', () => {
  it('says who must act when no lifetime has been approved, and keeps the constant out of the headline', () => {
    const state = describeEvidence(null, true, false);
    expect(state.code).toBe('NO_LIFETIME');
    expect(state.tone).toBe('blocked');
    expect(state.headline).toMatch(/no approved validity period/i);
    expect(state.nextStep).toMatch(/Compliance approver/i);
    expect(state.nextStep).toMatch(/not the submitter/i);
    // The constant may be referenced for the audit trail, but never in the sentence staff read first.
    expect(state.headline).not.toMatch(/KYC_|kyc\./);
    expect(state.nextStep).not.toMatch(/KYC_|kyc\./);
  });

  it('distinguishes "never asked" from "the provider could not confirm"', () => {
    expect(describeEvidence(null, false, false)).toMatchObject({
      code: 'NO_EVIDENCE',
      tone: 'attention',
    });
    expect(
      describeEvidence(
        { outcome: 'UNKNOWN', expiresAt: null, completedAt: past },
        false,
        false,
      ),
    ).toMatchObject({ code: 'UNUSABLE', tone: 'attention' });
    expect(
      describeEvidence({ outcome: 'REVIEW', expiresAt: null, completedAt: past }, false, false)
        .headline,
    ).toMatch(/awaiting the provider/i);
  });

  it('reports an expired verification as expired, with the date, not as a generic failure', () => {
    const state = describeEvidence(
      { outcome: 'EXPIRED', expiresAt: past, completedAt: past },
      false,
      false,
    );
    expect(state.code).toBe('EXPIRED');
    expect(state.headline).toMatch(/expired on/i);
    expect(state.nextStep).toMatch(/collect current address evidence/i);
  });

  it('tells staff the evidence is valid and that a second person must approve', () => {
    const state = describeEvidence(
      { outcome: 'MATCH', expiresAt: future, completedAt: past },
      false,
      false,
    );
    expect(state).toMatchObject({ code: 'VERIFIED', tone: 'ready' });
    expect(state.nextStep).toMatch(/second reviewer/i);
    expect(state.nextStep).toMatch(/not the submitter/i);
    expect(state.nextStep).toMatch(/Valid until/i);
  });

  it('treats a recorded match with no expiry as unusable rather than valid forever', () => {
    const state = describeEvidence(
      { outcome: 'MATCH', expiresAt: null, completedAt: past },
      false,
      false,
    );
    expect(state.code).toBe('EXPIRED');
    expect(state.headline).toMatch(/no expiry recorded/i);
  });

  it('says a provider route is missing when the capability is unavailable', () => {
    expect(describeEvidence(null, false, true)).toMatchObject({
      code: 'NO_ROUTE',
      tone: 'blocked',
    });
  });
});
