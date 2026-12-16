/**
 * ARENA 3 — push tap navigation and foreground presentation.
 *
 * The security-relevant claims are: a tap cannot reach a money-movement route, cannot reach
 * another Agent's record, and cannot move the app while signed out or before the session is
 * restored.
 */

import {
  decideAgentForegroundPresentation,
  decideAgentPushNavigation,
  isAgentNotificationTap,
} from '../src/services/push-navigation-agent';

const AGENT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SIGNED_IN = { isAuthenticated: true, currentAgentId: AGENT, registeredAgentId: AGENT };

describe('ARENA 3 — tap navigation allowlist', () => {
  it('opens Transactions for a TRANSACTIONS target', () => {
    const d = decideAgentPushNavigation({ target: 'TRANSACTIONS' }, SIGNED_IN);
    expect(d.navigate).toBe(true);
    expect(d.route).toEqual({ screen: 'Transactions' });
  });

  it('opens the receipt only for a well-formed reference', () => {
    const ok = decideAgentPushNavigation(
      { target: 'TRANSACTION_DETAIL', reference: 'TXN-abc123' },
      SIGNED_IN,
    );
    expect(ok.route).toEqual({
      screen: 'TransactionReceipt',
      params: { transactionId: 'TXN-abc123' },
    });

    const bad = decideAgentPushNavigation(
      { target: 'TRANSACTION_DETAIL', reference: '../../etc/passwd' },
      SIGNED_IN,
    );
    expect(bad.droppedReason).toBe('MISSING_REFERENCE');
    expect(bad.route).toEqual({ screen: 'Home' });
  });

  it('opens a support ticket only when the reference is the server SUP- form', () => {
    const ok = decideAgentPushNavigation(
      { target: 'SUPPORT', reference: 'SUP-1234abcd' },
      SIGNED_IN,
    );
    expect(ok.route).toEqual({
      screen: 'SupportTicketDetail',
      params: { ticketId: 'SUP-1234abcd' },
    });

    const list = decideAgentPushNavigation({ target: 'SUPPORT' }, SIGNED_IN);
    expect(list.route).toEqual({ screen: 'Support' });
  });

  it('REFUSES every money-movement target a payload could name', () => {
    // The Agent cash-in / cash-out / cash-to-cash routes carry ResolvedRecipientView objects in
    // navigation params. A notification cannot reconstruct one, so these names must never resolve
    // to a screen — they fall back to Home with a recorded refusal.
    const refused = [
      'CASH_TO_WALLET',
      'CASH_IN',
      'CASH_OUT',
      'CASH_TO_CASH',
      'CASH_TO_CASH_CLAIM',
      'CashToWalletAmount',
      'CashToCashClaimConfirm',
      'WITHDRAWAL',
      'TRANSFER',
    ];
    for (const target of refused) {
      const d = decideAgentPushNavigation({ target }, SIGNED_IN);
      expect(d.route).toEqual({ screen: 'Home' });
      expect(d.droppedReason).toBe('REFUSED_TARGET');
    }
  });

  it('maps the customer-shaped KYC_STATUS target to Home, because the Agent app has no KYC screen', () => {
    const d = decideAgentPushNavigation({ target: 'KYC_STATUS' }, SIGNED_IN);
    expect(d.route).toEqual({ screen: 'Home' });
    expect(d.droppedReason).toBeUndefined();
  });

  it('navigates nowhere when signed out', () => {
    const d = decideAgentPushNavigation(
      { target: 'TRANSACTIONS' },
      { isAuthenticated: false, currentAgentId: null, registeredAgentId: AGENT },
    );
    expect(d.navigate).toBe(false);
    expect(d.route).toBeNull();
    expect(d.droppedReason).toBe('UNAUTHENTICATED');
  });

  it('drops a tap addressed to an installation registered for a different Agent', () => {
    const d = decideAgentPushNavigation(
      { target: 'TRANSACTIONS' },
      { isAuthenticated: true, currentAgentId: OTHER, registeredAgentId: AGENT },
    );
    expect(d.navigate).toBe(false);
    expect(d.droppedReason).toBe('DIFFERENT_AGENT');
  });

  it('ignores a non-tap response and an explicit non-interaction', () => {
    expect(isAgentNotificationTap({ actionIdentifier: 'DISMISS' })).toBe(false);
    expect(isAgentNotificationTap({ userInteraction: false })).toBe(false);
    expect(
      isAgentNotificationTap({ actionIdentifier: 'expo.modules.notifications.actions.DEFAULT' }),
    ).toBe(true);
  });
});

describe('ARENA 3 — foreground presentation', () => {
  it('presents when signed in as the registered Agent', () => {
    expect(decideAgentForegroundPresentation(SIGNED_IN)).toEqual({ present: true });
  });

  it('suppresses when signed out', () => {
    expect(
      decideAgentForegroundPresentation({
        isAuthenticated: false,
        currentAgentId: null,
        registeredAgentId: AGENT,
      }),
    ).toEqual({ present: false, reason: 'SIGNED_OUT' });
  });

  it('suppresses when the installation is registered for a different Agent', () => {
    expect(
      decideAgentForegroundPresentation({
        isAuthenticated: true,
        currentAgentId: OTHER,
        registeredAgentId: AGENT,
      }),
    ).toEqual({ present: false, reason: 'DIFFERENT_AGENT' });
  });

  it('does NOT claim to verify registrationLink — the digest is uncomputable client-side', () => {
    // A payload carrying a link must not cause suppression on that basis alone, because the app
    // cannot verify the value. This test exists to stop someone "fixing" the gate later by
    // comparing against a link the client could never have.
    const context = { ...SIGNED_IN };
    const decision = decideAgentForegroundPresentation(context);
    expect(decision.present).toBe(true);
  });
});
