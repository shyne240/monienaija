import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { theme } from '../theme';
import { Notice } from './Kit';

const { brand } = theme;

/**
 * Cash→Cash availability notice — the ONE place the two availability states are expressed.
 *
 * Why this exists: the product's Cash→Cash funding authorization fails closed until an approved
 * funding policy is provisioned for the Agent's institution, and there is no availability or
 * preflight endpoint. The only authoritative signal is the authorization call itself returning
 * 503 at the Confirm step. Both the entry (Recipient) step and the Amount step must therefore
 * render the SAME settled copy, or an Agent who has just been refused on one step is shown a
 * usable-looking progression on the next.
 *
 * The two states are deliberately not interchangeable:
 *
 *  - PREFLIGHT (`refused === false`) — nothing has been checked yet. The notice must not claim the
 *    operation is unavailable and must never assert that this institution lacks a policy; that is
 *    only knowable from the authorization response. It states the cash-handling rule the Agent
 *    must follow until an authorization actually succeeds.
 *  - REFUSED (`refused === true`) — the server established the refusal. Now the notice may state
 *    the fact of the refusal and give one next action. It still must NOT name a cause: the 503
 *    body masks a missing financial context, an unattributed wallet, a missing policy authority
 *    and an absent/expired policy identically.
 *
 * Neither state teaches ledger mechanics (journal, reservation, settlement, debit). User-facing
 * wording only: no policy check, limit or authorization guard is bypassed, relaxed or reordered,
 * and the approved cash-collection and handover rules are unchanged.
 */
export interface CashToCashAvailabilityNoticeProps {
  /** True only when the server has already refused authorization (fail-closed 503). */
  refused: boolean;
}

export const CashToCashAvailabilityNotice: React.FC<CashToCashAvailabilityNoticeProps> = ({
  refused,
}) => (
  <Notice
    tone={refused ? 'peach' : 'cream'}
    title={refused ? 'Send cash is not available now' : 'Do not take the cash yet'}
    testID="c2c-availability-notice"
  >
    <Text style={styles.body}>
      {refused
        ? 'This transfer was refused. Do not take cash from the customer.'
        : 'MonieNaija checks each transfer when you confirm it.'}
    </Text>
    <Text style={styles.body}>
      {refused
        ? 'Ask MonieNaija support to switch on Send cash for your shop. You can still do cash-in and cash-out.'
        : 'Take the customer’s cash only after this app says the transfer is done.'}
    </Text>
  </Notice>
);

const styles = StyleSheet.create({
  body: {
    marginTop: 3,
    fontSize: theme.typography.sizes.xs,
    lineHeight: 17,
    color: brand.ink.body,
  },
});
