import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';

const { brand } = theme;

/**
 * A086 Claim verification — the ONE place the beneficiary's identity-evidence state is expressed.
 *
 * A086's footnote is "Exact identity/limits workflow remains policy-gated; no invented approval",
 * and the frame's own notice is "Identity evidence required — a document upload alone does not
 * establish verified identity."
 *
 * The honest constraint is that the Agent App cannot read KYC at all. `GET /customers/:id/kyc`
 * requires the workforce function `kyc.view`, and every Agent-reachable endpoint exposes only
 * `status` / `ownerType` / `display` for a beneficiary. There is no Agent-readable approved /
 * expired / not-assessed value to render.
 *
 * So this component renders what the Agent actually knows, and nothing more:
 *
 *  - It never shows a green "verified" state, because the Agent App has no field to base one on.
 *  - It never shows a red "rejected" state either: absence of an Agent-readable KYC read is not
 *    evidence that the customer failed verification.
 *  - It states the rule the operator's own authorization already enforces server-side (the claim
 *    discriminator requires `c.kyc_status = 'APPROVED'`), and points at the checks that do run.
 *
 * This is presentation only. It adds no check, relaxes none, and reorders none: the server remains
 * the sole authority on whether a claim may settle.
 */
export interface CustomerIdentityEvidenceNoticeProps {
  /**
   * True when the settlement path in play actually requires an approved Customer KYC assessment
   * (Cash→Cash claim with Agent cash payout). When false the notice is not rendered at all, because
   * wallet redemption does not depend on it.
   */
  requiresApprovedAssessment: boolean;
}

export const CustomerIdentityEvidenceNotice: React.FC<CustomerIdentityEvidenceNoticeProps> = ({
  requiresApprovedAssessment,
}) => {
  if (!requiresApprovedAssessment) return null;

  return (
    <View style={styles.banner} testID="customer-identity-evidence-notice">
      <Text style={styles.title}>Identity evidence required</Text>
      <Text style={styles.body}>
        A document upload alone does not establish verified identity. Current identity evidence and
        an approved assessment are checked by MonieNaija when this claim is authorized.
      </Text>
      <Text style={styles.action} testID="customer-identity-evidence-limit">
        This screen cannot display the beneficiary&apos;s assessment result, so it will not claim
        the customer is verified. If the claim is refused for identity reasons, ask the customer to
        complete verification before paying out.
      </Text>
    </View>
  );
};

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
