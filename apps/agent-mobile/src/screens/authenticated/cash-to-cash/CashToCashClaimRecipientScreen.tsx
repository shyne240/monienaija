import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { CustomerIdentityEvidenceNotice } from '../../../components/CustomerIdentityEvidenceNotice';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  describeApiError,
  describeIdentityEligibility,
  preflightIdentityEligibility,
  recoverAgentCashToCashClaimByNumber,
  resolveCustomerRecipient,
  type IdentityEligibilityView,
  type ResolvedCustomerRecipientView,
} from '../../../services/agent-api';
import { canonicalizePhoneNumber, maskPhoneNumber } from './CashToCashRecipientScreen';
import {
  classifyCashToCashClaimIdentifier,
  validateSixDigitTransferNumber,
} from './cash-to-cash-reference-handoff.plan';
import {
  loadPendingCashToCashLocatorClaim,
  type PendingCashToCashLocatorClaim,
} from '../../../services/pending-operation';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Cash Claim Assist — Step 1: Beneficiary, Sender Phone & 6-Digit Transfer Number
 * (V1-AGENT-MOBILE-09 + ARENA 1 Approved Six-Digit Redemption Contract).
 *
 * Replaces raw UUID entry with:
 * - Beneficiary's Nigerian phone number (verified as an ACTIVE Customer account).
 * - Sender's Nigerian phone number (canonicalized to 10 digits).
 * - Exact 6-digit transfer number string (`^[0-9]{6}$`, preserving leading zeros e.g. "000042").
 *
 * Never substitutes the 6-digit transfer number into `transferId`, never converts to `Number`,
 * and never zero-pads shorter inputs.
 */
export const CashToCashClaimRecipientScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId } = useAuthStore();
  const [pending, setPending] = useState<PendingCashToCashLocatorClaim | null>(null);
  const [pendingChecked, setPendingChecked] = useState(false);
  const [pendingError, setPendingError] = useState('');
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    let active = true;
    setPendingChecked(false);
    if (!agentId) {
      setPendingError('Agent session unavailable. Sign in again.');
      return () => {
        active = false;
      };
    }
    void loadPendingCashToCashLocatorClaim(agentId)
      .then((value) => {
        if (active) {
          setPending(value);
          setPendingChecked(true);
        }
      })
      .catch(() => {
        if (active)
          setPendingError(
            'Claim recovery storage is unavailable. Do not start another claim; contact support.',
          );
      });
    return () => {
      active = false;
    };
  }, [agentId]);
  const recoverPending = async () => {
    if (!pending || recovering) return;
    setRecovering(true);
    setPendingError('');
    try {
      const result = await recoverAgentCashToCashClaimByNumber({
        senderPhone: pending.senderPhone,
        transferNumber: pending.transferNumber,
        idempotencyKey: pending.idempotencyKey,
      });
      navigation.reset({
        index: 0,
        routes: [
          {
            name: 'CashToCashClaimSuccess',
            params: {
              result,
              customerReceivingNumber: pending.beneficiaryPhone,
              pendingLocatorClaim: true,
            },
          },
        ],
      });
    } catch {
      setPendingError(
        'The previous claim remains unresolved. Check again later or contact support; do not submit a replacement.',
      );
    } finally {
      setRecovering(false);
    }
  };
  const [phoneInput, setPhoneInput] = useState('');
  const [senderPhoneInput, setSenderPhoneInput] = useState('');
  const [transferNumberInput, setTransferNumberInput] = useState('');
  const [clientError, setClientError] = useState('');
  const [customer, setCustomer] = useState<ResolvedCustomerRecipientView | null>(null);

  const resolveMutation = useMutation({
    mutationFn: (canonicalPhone: string) => resolveCustomerRecipient(canonicalPhone),
    onSuccess: (view) => {
      setCustomer(view);
      setClientError('');
    },
    onError: (err) => {
      setCustomer(null);
      setClientError(describeBeneficiaryLookupError(err));
    },
  });

  const validateLocatorInputs = (): {
    beneficiaryPhone: string;
    senderPhone: string;
    transferNumber: string;
  } | null => {
    const canonicalBeneficiary = canonicalizePhoneNumber(phoneInput);
    if (!canonicalBeneficiary) {
      setClientError('Enter a valid Nigerian phone number (e.g. 08012345678)');
      setCustomer(null);
      return null;
    }

    const canonicalSender = canonicalizePhoneNumber(senderPhoneInput);
    if (!canonicalSender) {
      setClientError('Enter a valid Nigerian sender phone number (e.g. 08031234567)');
      setCustomer(null);
      return null;
    }

    const classified = classifyCashToCashClaimIdentifier(transferNumberInput);
    if (classified.kind === 'TRANSFER_REFERENCE') {
      setClientError(
        'You entered a receipt reference (CASH_TO_CASH-… / C2C-…). Enter the exact 6-digit transfer number (e.g. 000042) instead.',
      );
      setCustomer(null);
      return null;
    }
    if (classified.kind === 'UUID') {
      setClientError(
        'Enter the 6-digit transfer number (e.g. 000042) with the sender phone, not an internal UUID.',
      );
      setCustomer(null);
      return null;
    }

    const validTransferNumber = validateSixDigitTransferNumber(transferNumberInput);
    if (!validTransferNumber) {
      setClientError(
        'Enter the exact 6-digit transfer number (including any leading zeros, e.g. 000042)',
      );
      setCustomer(null);
      return null;
    }

    return {
      beneficiaryPhone: canonicalBeneficiary,
      senderPhone: canonicalSender,
      transferNumber: validTransferNumber,
    };
  };

  /**
   * A086 advisory preflight. Runs AFTER the beneficiary resolves, purely to inform the Agent.
   *
   * Deliberately not wired into `handleProceed`: it must never block or authorize. If it fails or
   * returns UNABLE_TO_DETERMINE, the Agent can still proceed — settlement revalidates and is the only
   * thing that decides. Treating this as a gate would let a transient read failure stop a valid
   * claim, and treating it as approval is exactly what the design forbids.
   */
  const [identityEligibility, setIdentityEligibility] = useState<IdentityEligibilityView | null>(
    null,
  );
  const [eligibilityUnavailable, setEligibilityUnavailable] = useState(false);
  useEffect(() => {
    const phone = customer?.receivingNumber;
    if (!customer || !phone) {
      setIdentityEligibility(null);
      setEligibilityUnavailable(false);
      return;
    }
    let active = true;
    setEligibilityUnavailable(false);
    const fail = () => {
      // A failed preflight is not a refusal. Surface it as "could not determine" so the Agent is
      // never told a real customer is ineligible on the strength of a broken check.
      if (active) {
        setIdentityEligibility(null);
        setEligibilityUnavailable(true);
      }
    };
    try {
      // An advisory call must never be able to take the claim screen down with it — that would
      // turn a nice-to-have hint into an outage. Both the sync throw (transport missing) and the
      // async rejection land in the same benign "could not determine" state.
      void preflightIdentityEligibility(phone, 'AGENT_CASH')
        .then((result) => {
          if (active) setIdentityEligibility(result.eligibility);
        })
        .catch(fail);
    } catch {
      fail();
    }
    return () => {
      active = false;
    };
  }, [customer]);

  const handleVerify = () => {
    if (!pendingChecked || pending) return;
    const validated = validateLocatorInputs();
    if (!validated) return;
    setClientError('');
    resolveMutation.mutate(validated.beneficiaryPhone);
  };

  const handleProceed = () => {
    if (!pendingChecked || pending) return;
    if (!customer) return;
    if (customer.ownerType !== 'CUSTOMER') {
      setClientError('Only Customer accounts can claim Cash→Cash transfers.');
      return;
    }
    if (customer.status !== 'ACTIVE') {
      setClientError('This customer account is not active and cannot claim transfers.');
      return;
    }
    const validated = validateLocatorInputs();
    if (!validated) return;

    navigation.navigate('CashToCashClaimConfirm', {
      customer,
      senderPhone: validated.senderPhone,
      transferNumber: validated.transferNumber,
      beneficiaryPhone: validated.beneficiaryPhone,
    });
  };

  const eligible = customer?.ownerType === 'CUSTOMER' && customer?.status === 'ACTIVE';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          Find cash transfer
        </Text>
        <Text style={styles.helper} testID="c2c-settlement-method-notice">
          Look up the transfer with the beneficiary phone, sender phone and 6-digit transfer
          number. Find and verify the transfer before handing cash to a beneficiary — never pay
          out before a confirmed authorization. An eligible claim can credit the
          beneficiary&apos;s Customer wallet or the claiming Agent&apos;s NGN float for cash
          payout; physical cash handover is separate from that ledger settlement.
        </Text>

        {pending && (
          <Card style={[styles.card, styles.guardCard]}>
            <Text
              style={styles.guardText}
              accessibilityRole="alert"
              testID="c2c-pending-claim-notice"
            >
              A previous claim needs receipt recovery before another claim can be started. Do not
              start another claim and do not hand over cash for it until recovery confirms the
              outcome.
            </Text>
            <Button
              label="Recover claim receipt"
              loading={recovering}
              onPress={() => {
                void recoverPending();
              }}
              testID="c2c-recover-pending-claim"
            />
          </Card>
        )}
        {!!pendingError && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText} accessibilityRole="alert" testID="c2c-pending-claim-error">
              {pendingError}
            </Text>
          </View>
        )}
        {pendingChecked && !pending && (
          <Card style={styles.card}>
            <Input
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="phone-pad"
              accessibilityLabel="Beneficiary phone number"
              autoComplete="tel"
              textContentType="telephoneNumber"
              returnKeyType="next"
              label="Beneficiary phone number"
              placeholder="e.g. 08012345678"
              value={phoneInput}
              maxLength={20}
              testID="c2c-claim-phone-input"
              onChangeText={(text) => {
                setPhoneInput(text);
                setClientError('');
                setCustomer(null);
                resolveMutation.reset();
              }}
            />

            <Input
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="phone-pad"
              accessibilityLabel="Sender phone number"
              autoComplete="tel"
              textContentType="telephoneNumber"
              returnKeyType="next"
              label="Sender phone number"
              placeholder="e.g. 08031234567"
              value={senderPhoneInput}
              maxLength={20}
              testID="c2c-claim-sender-phone-input"
              onChangeText={(text) => {
                setSenderPhoneInput(text);
                setClientError('');
                setCustomer(null);
                resolveMutation.reset();
              }}
            />

            <Input
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              accessibilityLabel="6-digit transfer number"
              autoComplete="off"
              returnKeyType="done"
              onSubmitEditing={handleVerify}
              label="6-digit transfer number"
              placeholder="e.g. 000042"
              value={transferNumberInput}
              maxLength={64}
              testID="c2c-claim-transfer-number-input"
              onChangeText={(text) => {
                setTransferNumberInput(text);
                setClientError('');
                setCustomer(null);
                resolveMutation.reset();
              }}
            />
            <Text style={styles.helper} testID="c2c-claim-locator-hint">
              Enter all 6 digits exactly as issued, including any leading zeros (for example,
              000042).
            </Text>

            <Button
              loading={resolveMutation.isPending}
              label="Verify Beneficiary"
              onPress={handleVerify}
              testID="c2c-claim-verify-button"
            />

            {/*
              A086: the approved identity-evidence notice. The Agent App has no Agent-readable KYC
              read, so this states the rule and explicitly declines to claim the customer is
              verified — it never invents an approval.
            */}
            <CustomerIdentityEvidenceNotice requiresApprovedAssessment />
            {identityEligibility && (
              <Text style={styles.eligibilityText} testID="c2c-claim-identity-eligibility">
                {describeIdentityEligibility(identityEligibility)}
              </Text>
            )}
            {eligibilityUnavailable && (
              <Text style={styles.eligibilityText} testID="c2c-claim-identity-eligibility-unknown">
                {describeIdentityEligibility({
                  verdict: 'UNABLE_TO_DETERMINE',
                  reason: 'SYSTEM_UNAVAILABLE',
                  checkedAt: '',
                  advisory: true,
                })}
              </Text>
            )}
          </Card>
        )}

        {(!!clientError || resolveMutation.isError) && (
          <View style={styles.errorBanner}>
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              testID="c2c-claim-recipient-error"
            >
              {clientError || describeApiError(resolveMutation.error)}
            </Text>
          </View>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} accessibilityLiveRegion="polite" testID="c2c-claim-resolving">
            Verifying beneficiary…
          </Text>
        )}

        {customer && (
          <Card
            style={[styles.card, eligible ? styles.verifiedCard : styles.ineligibleCard]}
            testID="c2c-claim-customer-card"
          >
            <Text style={styles.sectionTitle}>
              {eligible ? 'Beneficiary verified' : 'Beneficiary customer'}
            </Text>
            <Text style={styles.displayName} testID="c2c-claim-customer-display">
              {customer.display}
            </Text>
            <Text style={styles.receivingNumber} testID="c2c-claim-customer-number">
              {maskPhoneNumber(customer.receivingNumber)}
            </Text>
            <Text style={styles.muted} testID="c2c-claim-customer-status">
              Account status: {customer.status}
            </Text>
            {customer.ownerType !== 'CUSTOMER' && (
              <Text style={styles.errorText} testID="c2c-claim-customer-ineligible">
                Only Customer accounts can claim Cash→Cash transfers.
              </Text>
            )}
            {customer.ownerType === 'CUSTOMER' && customer.status !== 'ACTIVE' && (
              <Text style={styles.errorText} testID="c2c-claim-customer-inactive">
                This customer account is not active and cannot claim transfers.
              </Text>
            )}
          </Card>
        )}

        {customer && eligible && (
          <Button label="Continue" onPress={handleProceed} testID="c2c-claim-continue" />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function describeBeneficiaryLookupError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 404) {
      return 'Beneficiary customer not found. An active customer account is required to claim.';
    }
    // Same definitive outcome as cash-out: no unique ACTIVE NGN wallet means this beneficiary
    // cannot be paid into right now. Retrying the lookup will not change it.
    if (status === 409) {
      return 'This beneficiary has no single active NGN wallet available. Confirm the number or ask the customer to contact support.';
    }
  }
  return describeApiError(error);
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  // Advisory only — visually secondary to the outcome, never a success/error colour.
  eligibilityText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  card: {
    gap: theme.spacing.xs,
  },
  // Cream guard = claim blocked pending recovery; mint = verified; peach = cannot claim.
  guardCard: { backgroundColor: brand.wash.cream, borderColor: brand.wash.cream },
  guardText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.alert.amberInk,
    fontWeight: theme.typography.weights.semibold,
    lineHeight: 20,
  },
  verifiedCard: { backgroundColor: brand.wash.mint, borderColor: brand.green.hairline },
  ineligibleCard: { backgroundColor: brand.wash.peach, borderColor: brand.wash.peach },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.xs,
  },
  displayName: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
  },
  receivingNumber: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 1.5,
    color: brand.ink.body,
    fontVariant: ['tabular-nums'],
    marginVertical: theme.spacing.xs,
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
});
