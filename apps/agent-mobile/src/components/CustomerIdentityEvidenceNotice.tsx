import React from 'react';
import { StyleSheet, Text } from 'react-native';

import { theme } from '../theme';
import { Notice } from './Kit';

const { brand } = theme;

/**
 * A086 Claim verification — the ONE place the beneficiary's identity-evidence state is expressed.
 *
 * A086's footnote is "Exact identity/limits workflow remains policy-gated; no invented approval",
 * and the frame's own notice is "Customer must be confirmed — a document upload alone does not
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
   * (Claim cash with Agent cash payout). When false the notice is not rendered at all, because
   * wallet redemption does not depend on it.
   */
  requiresApprovedAssessment: boolean;
}

export const CustomerIdentityEvidenceNotice: React.FC<CustomerIdentityEvidenceNoticeProps> = ({
  requiresApprovedAssessment,
}) => {
  if (!requiresApprovedAssessment) return null;

  return (
    <Notice
      tone="cream"
      icon="shield"
      title="Customer must be confirmed"
      testID="customer-identity-evidence-notice"
    >
      <Text style={styles.body}>MonieNaija checks the customer’s ID before the cash is paid.</Text>
      <Text style={styles.body} testID="customer-identity-evidence-limit">
        If it is refused, ask the customer to finish their ID check in the MonieNaija app.
      </Text>
    </Notice>
  );
};

const styles = StyleSheet.create({
  body: {
    marginTop: 3,
    fontSize: theme.typography.sizes.xs,
    lineHeight: 17,
    color: brand.ink.body,
  },
});
