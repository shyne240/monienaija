import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';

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
  <View style={styles.banner} testID="c2c-availability-notice">
    {refused ? (
      <>
        <Text style={styles.title}>Cash→Cash is unavailable right now</Text>
        <Text style={styles.body}>
          The authorizing server refused this transfer, so it cannot be created. Do not take cash
          from a customer.
        </Text>
        <Text style={styles.action}>
          Check with your institution that Cash→Cash funding is enabled for your outlet. Use
          Cash→Wallet or Wallet→Cash for customers until then.
        </Text>
      </>
    ) : (
      <>
        <Text style={styles.title}>Availability is confirmed when you send</Text>
        <Text style={styles.body}>
          Cash→Cash needs an approved funding policy for your institution. We only know whether
          yours has one once you authorize a transfer.
        </Text>
        <Text style={styles.action}>
          Do not take cash from a customer before an authorization succeeds. If it is refused,
          nothing is collected and no transfer is created.
        </Text>
      </>
    )}
  </View>
);

const styles = StyleSheet.create({
  banner: {
    marginTop: theme.spacing.xs,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.md,
    backgroundColor: brand.alert.amberWash,
    gap: theme.spacing.xs,
  },
  title: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.alert.amberInk,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 20,
  },
  action: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
});
