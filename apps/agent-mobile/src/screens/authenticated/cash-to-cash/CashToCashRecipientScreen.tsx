import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  describeApiError,
  isCashToCashAuthorizationRefused,
  isCashToCashFundingUnavailable,
  resolveAgentRecipient,
  type ResolvedRecipientView,
} from '../../../services/agent-api';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Normalizes any Nigerian phone number or receiving number to 10-digit canonical form.
 * Matches backend AgentReceivingNumberService.canonicalizeTo10.
 */
export function canonicalizePhoneNumber(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  let digits = input.replace(/[\s()+-]/g, '').trim();
  if (digits.startsWith('234')) digits = digits.slice(3);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (!/^[789]\d{9}$/.test(digits)) return null;
  return digits;
}

/**
 * Cash→Cash — Step 1: Beneficiary Phone (V1-AGENT-MOBILE-07 / C2C-1).
 *
 * The agent enters the beneficiary's Nigerian phone number.
 * The sender's cash is collected while the transfer principal is reserved for an eligible Customer's claim.
 * If verified via the resolver, AGENT recipients are strictly blocked (backend rule).
 * Unregistered recipients remain valid initiation targets but must register before a claim can be completed.
 * Never exposes internal database or customer IDs.
 */
export const CashToCashRecipientScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [senderPhoneInput, setSenderPhoneInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [clientError, setClientError] = useState('');
  const [resolvedView, setResolvedView] = useState<ResolvedRecipientView | null>(null);
  const [isUnregistered, setIsUnregistered] = useState(false);

  const resolveMutation = useMutation({
    mutationFn: (canonical: string) => resolveAgentRecipient(canonical),
    onSuccess: (view) => {
      setResolvedView(view);
      setIsUnregistered(false);
      if (view.ownerType === 'AGENT') {
        setClientError('Agent recipients cannot receive Cash→Cash.');
      } else {
        setClientError('');
      }
    },
    onError: (err: any) => {
      // 404 from resolver means unregistered beneficiary — the standard target for Cash→Cash!
      if (err?.status === 404 || err?.message?.includes('not found')) {
        setIsUnregistered(true);
        setResolvedView(null);
        setClientError('');
      } else {
        setClientError(describeApiError(err));
      }
    },
  });

  const getCanonicalOrSetError = (): string | null => {
    const canonical = canonicalizePhoneNumber(phoneInput);
    if (!canonical) {
      setClientError('Enter a valid 10-digit Nigerian phone number (e.g. 08012345678)');
      return null;
    }
    return canonical;
  };

  const handleVerify = () => {
    const canonical = getCanonicalOrSetError();
    if (!canonical) return;
    setClientError('');
    resolveMutation.mutate(canonical);
  };

  const handleContinue = () => {
    const canonical = getCanonicalOrSetError();
    if (!canonical) return;
    const canonicalSender = canonicalizePhoneNumber(senderPhoneInput);
    if (!canonicalSender) {
      setClientError('Enter a valid 10-digit Nigerian sender phone number (e.g. 08031234567)');
      return;
    }
    if (resolvedView?.ownerType === 'AGENT') {
      setClientError('Agent recipients cannot receive Cash→Cash.');
      return;
    }
    setClientError('');
    navigation.navigate('CashToCashAmount', {
      senderPhone: canonicalSender,
      beneficiaryPhone: canonical,
    });
  };

  const isAgent = resolvedView?.ownerType === 'AGENT';

  /**
   * Whether the server has established that sending cannot be authorized.
   *
   * There is no availability/preflight endpoint, so nothing is knowable on a first visit: the only
   * authoritative signal is the authorization call itself failing closed with 503. (The body masks
   * the reason, so the client learns "refused", not "no approved policy" — see
   * `isCashToCashAuthorizationRefused`.) What we must never do is keep offering a usable-looking
   * "Continue to Amount" after the server has already refused. Once a 503 has been observed, the
   * progression is withdrawn and only the unavailable state remains.
   */
  const sendingUnavailable =
    isCashToCashFundingUnavailable() || isCashToCashAuthorizationRefused(resolveMutation.error);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Send cash to beneficiary</Text>
        {/*
          Availability copy (audit finding, revised per review).

          Cash→Cash funding authorization is fail-closed in the product until an approved funding
          policy is provisioned for the Agent's institution, so a transfer cannot be authorized on
          the normal path. The screen must therefore NOT instruct the Agent to collect the sender's
          cash, and must not teach the ledger mechanics — the Agent needs to know two things only:
          it is unavailable right now, and what to do instead.

          The previous version ran to three sentences of settlement/policy explanation in the main
          flow; that belongs in support material, not above the first field. This keeps a single
          concise unavailable state with one clear next action.

          User-facing wording only: no policy check, limit or authorization guard is bypassed,
          relaxed, or reordered. Cash-collection and handover rules are unchanged.
        */}
        {/*
          Shown whenever this screen is reachable, because Cash→Cash funding authorization is
          fail-closed in the product: there is no approved funding-policy source, so the operation
          cannot be authorized. The Agent is told the state and the next action, not the mechanics.
        */}
        <View style={styles.unavailableBanner} testID="c2c-availability-notice">
          {sendingUnavailable ? (
            <>
              {/* Authoritative state: the server refused (503). The response body masks the exact
                  reason, so the screen states what it can prove — sending cannot be authorized
                  right now — and must NOT assert that this institution lacks a policy. */}
              <Text style={styles.unavailableTitle}>Cash→Cash is unavailable right now</Text>
              <Text style={styles.unavailableBody}>
                The authorizing server refused this transfer, so it cannot be created. Do not take
                cash from a customer.
              </Text>
              <Text style={styles.unavailableAction}>
                Check with your institution that Cash→Cash funding is enabled for your outlet. Use
                Cash→Wallet or Wallet→Cash for customers until then.
              </Text>
            </>
          ) : (
            <>
              {/* Preflight state: nothing has been checked yet. There is no availability endpoint,
                  so the app must NOT claim this institution lacks a policy — that is only knowable
                  from the authorization response. State the rule the Agent must follow until then,
                  without asserting an outcome. */}
              <Text style={styles.unavailableTitle}>Availability is confirmed when you send</Text>
              <Text style={styles.unavailableBody}>
                Cash→Cash needs an approved funding policy for your institution. We only know
                whether yours has one once you authorize a transfer.
              </Text>
              <Text style={styles.unavailableAction}>
                Do not take cash from a customer before an authorization succeeds. If it is
                refused, nothing is collected and no transfer is created.
              </Text>
            </>
          )}
        </View>

        <Card style={styles.card}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="phone-pad"
            label="Sender phone number"
            placeholder="e.g. 08031234567"
            value={senderPhoneInput}
            maxLength={20}
            testID="sender-phone-input"
            onChangeText={(text) => {
              setSenderPhoneInput(text);
              setClientError('');
            }}
          />
          <Text style={[styles.helper, styles.fieldNotice]} testID="sender-phone-notice">
            Enter the sending customer&apos;s Nigerian phone number (never your Agent login phone).
            Confirm it carefully before sending — the issued sender phone and 6-digit transfer
            number cannot be edited later.
          </Text>

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="phone-pad"
            label="Beneficiary phone number"
            placeholder="e.g. 08012345678"
            value={phoneInput}
            maxLength={18}
            testID="beneficiary-phone-input"
            onChangeText={(text) => {
              setPhoneInput(text);
              setClientError('');
              setResolvedView(null);
              setIsUnregistered(false);
              resolveMutation.reset();
            }}
          />
          <View style={styles.buttonRow}>
            <Button
              loading={resolveMutation.isPending}
              label="Verify phone (optional)"
              variant="outline"
              onPress={handleVerify}
              testID="beneficiary-verify-button"
            />
          </View>
        </Card>

        {(!!clientError || (resolveMutation.isError && !isUnregistered)) && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText} testID="beneficiary-error">
              {clientError || describeApiError(resolveMutation.error)}
            </Text>
          </View>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} testID="beneficiary-resolving">
            Verifying phone number…
          </Text>
        )}

        {isUnregistered && (
          <Card style={styles.card} testID="beneficiary-unregistered-card">
            <Text style={styles.sectionTitle}>Unregistered Beneficiary</Text>
            <Text style={styles.infoText}>
              This phone is unregistered. The recipient must register and become eligible before a
              claim can be completed. An eligible claim can credit the Customer wallet or the
              claiming Agent's NGN float for cash payout; physical handover is separate from ledger
              settlement.
            </Text>
          </Card>
        )}

        {resolvedView && (
          <Card style={styles.card} testID="beneficiary-resolved-card">
            <Text style={styles.sectionTitle}>
              {resolvedView.ownerType === 'CUSTOMER' ? 'Registered Customer' : 'Agent Account'}
            </Text>
            <Text style={styles.displayName} testID="beneficiary-display">
              {resolvedView.display}
            </Text>
            <Text selectable style={styles.receivingNumber} testID="beneficiary-number">
              {resolvedView.receivingNumber}
            </Text>
            {isAgent && (
              <Text style={styles.errorText} testID="beneficiary-agent-ineligible">
                Agent accounts cannot receive Cash→Cash transfers.
              </Text>
            )}
          </Card>
        )}

        {!isAgent && !sendingUnavailable && (
          <Button
            label="Continue to Amount"
            onPress={handleContinue}
            testID="beneficiary-continue"
          />
        )}
        {!isAgent && sendingUnavailable && (
          <Text style={styles.unavailableFootnote} testID="c2c-unavailable-progression-note">
            There is no next step to take here. Do not take cash from a customer for this transfer.
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  /**
   * Inline note under a field. The Input primitive already ends with its own bottom margin, so this
   * only needs to guarantee separation from the NEXT field's label — without it the note sits
   * flush against "Beneficiary phone number" and reads as if it belonged to that label.
   */
  fieldNotice: {
    marginBottom: theme.spacing.sm,
  },
  /**
   * Unavailable state. Informational, not an error — the Agent has done nothing wrong — so it uses
   * the approved amber notice wash rather than the red error treatment, and states the situation
   * plus the next action instead of explaining the ledger.
   */
  unavailableBanner: {
    marginTop: theme.spacing.xs,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.md,
    backgroundColor: brand.alert.amberWash,
    gap: theme.spacing.xs,
  },
  unavailableTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.alert.amberInk,
  },
  unavailableBody: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 20,
  },
  unavailableAction: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  unavailableFootnote: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
    textAlign: 'center',
  },
  card: {},
  buttonRow: {
    marginTop: theme.spacing.xs,
  },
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
  infoText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 18,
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
