import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Notice, PersonCard } from '../../../components/Kit';
import { CashToCashAvailabilityNotice } from '../../../components/CashToCashAvailabilityNotice';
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
 * Normalizes any For example 08012345678 or receiving number to 10-digit canonical form.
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
 * Display masking for phone/receiving numbers (board 05/06: `080***3421`).
 * Display only — never used for lookup, navigation params or the public claim
 * locator, where the exact sender phone is part of the locator contract.
 * Values that are not phone-like are returned unchanged.
 */
export function maskPhoneNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7) return value;
  return `${digits.slice(0, 3)}***${digits.slice(-4)}`;
}

/**
 * Cash→Cash — Step 1: Beneficiary Phone (V1-AGENT-MOBILE-07 / C2C-1).
 *
 * The agent enters the beneficiary's For example 08012345678.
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
  const lookupGeneration = useRef(0);
  const resolvedPhone = useRef<string | null>(null);

  const resolveMutation = useMutation({
    mutationFn: ({ phone }: { phone: string; generation: number }) => resolveAgentRecipient(phone),
    onSuccess: (view, { phone, generation }) => {
      if (generation !== lookupGeneration.current) return;
      resolvedPhone.current = phone;
      setResolvedView(view);
      setIsUnregistered(false);
      if (view.ownerType === 'AGENT') {
        setClientError('Agent recipients cannot receive Cash→Cash.');
      } else {
        setClientError('');
      }
    },
    onError: (err: unknown, { generation }) => {
      if (generation !== lookupGeneration.current) return;
      // 404 from resolver means unregistered beneficiary — the standard target for Cash→Cash!
      // Narrowed rather than `any`: this decides whether an unregistered recipient is offered, so a
      // malformed error must not be able to steer that branch by accident.
      const status = (err as { status?: number } | null)?.status;
      const message = (err as { message?: unknown } | null)?.message;
      if (status === 404 || (typeof message === 'string' && message.includes('not found'))) {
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
      setClientError('Enter a valid For example 08012345678 (e.g. 08012345678)');
      return null;
    }
    return canonical;
  };

  const handleVerify = () => {
    const canonical = getCanonicalOrSetError();
    if (!canonical) return;
    setClientError('');
    setResolvedView(null);
    resolvedPhone.current = null;
    setIsUnregistered(false);
    resolveMutation.mutate({ phone: canonical, generation: ++lookupGeneration.current });
  };

  const handleContinue = () => {
    const canonical = getCanonicalOrSetError();
    if (!canonical) return;
    const canonicalSender = canonicalizePhoneNumber(senderPhoneInput);
    if (!canonicalSender) {
      setClientError('Enter a valid Nigerian sender phone number (e.g. 08031234567)');
      return;
    }
    if (resolvedView?.ownerType === 'AGENT') {
      setClientError('Agent recipients cannot receive Cash→Cash.');
      return;
    }
    setClientError('');
    const display =
      resolvedView?.ownerType === 'CUSTOMER' &&
      resolvedPhone.current === canonical &&
      typeof resolvedView.display === 'string'
        ? resolvedView.display.trim()
        : '';
    lookupGeneration.current += 1; // A pending optional lookup cannot change this attempt later.
    navigation.navigate('CashToCashAmount', {
      senderPhone: canonicalSender,
      beneficiaryPhone: canonical,
      ...(display ? { resolvedBeneficiary: { phone: canonical, display } } : {}),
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
   * "Continue" after the server has already refused. Once a 503 has been observed, the
   * progression is withdrawn and only the unavailable state remains.
   */
  const sendingUnavailable =
    isCashToCashFundingUnavailable() || isCashToCashAuthorizationRefused(resolveMutation.error);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          Send for cash pickup
        </Text>
        <Text style={styles.helper}>Who is sending, and who will receive the cash?</Text>
        {/* The server decides whether this is allowed; there is nothing to ask it beforehand. */}
        <CashToCashAvailabilityNotice refused={sendingUnavailable} />
        <View style={styles.entryForm}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="phone-pad"
            accessibilityLabel="Sender phone number"
            autoComplete="tel"
            textContentType="telephoneNumber"
            returnKeyType="next"
            icon="user"
            label="Sender’s phone number"
            placeholder="For example 08012345678"
            value={senderPhoneInput}
            maxLength={20}
            testID="sender-phone-input"
            onChangeText={(text) => {
              setSenderPhoneInput(text);
              setClientError('');
            }}
          />
          <Text style={[styles.helper, styles.fieldNotice]} testID="sender-phone-notice">
            The sender’s own phone, not yours. Check it well. It cannot be changed later.
          </Text>

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="phone-pad"
            accessibilityLabel="Receiver’s phone number"
            autoComplete="tel"
            textContentType="telephoneNumber"
            returnKeyType="done"
            onSubmitEditing={handleVerify}
            icon="user"
            label="Receiver’s phone number"
            placeholder="For example 08012345678"
            value={phoneInput}
            maxLength={18}
            testID="beneficiary-phone-input"
            onChangeText={(text) => {
              lookupGeneration.current += 1;
              resolvedPhone.current = null;
              setPhoneInput(text);
              setClientError('');
              setResolvedView(null);
              setIsUnregistered(false);
              resolveMutation.reset();
            }}
          />
          <Button
            loading={resolveMutation.isPending}
            label="Check this number"
            variant="text"
            size="small"
            style={styles.check}
            onPress={handleVerify}
            testID="beneficiary-verify-button"
          />
        </View>

        {!isAgent && (!!clientError || (resolveMutation.isError && !isUnregistered)) && (
          <Notice tone="peach" title="Check the number">
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              testID="beneficiary-error"
            >
              {clientError || describeApiError(resolveMutation.error)}
            </Text>
          </Notice>
        )}

        {resolveMutation.isPending && (
          <Text
            style={styles.muted}
            accessibilityLiveRegion="polite"
            testID="beneficiary-resolving"
          >
            Checking…
          </Text>
        )}

        {isUnregistered && (
          <Notice icon="user" title="No MonieNaija wallet" testID="beneficiary-unregistered-card">
            You can still send. The receiver must open a MonieNaija account before they collect the
            money.
          </Notice>
        )}

        {resolvedView && (
          <View style={styles.result} testID="beneficiary-resolved-card">
            <PersonCard name={resolvedView.display} nameTestID="beneficiary-display">
              <Text style={styles.muted} testID="beneficiary-number">
                {maskPhoneNumber(resolvedView.receivingNumber)}
              </Text>
            </PersonCard>
            {isAgent && (
              <Notice tone="peach" title="Not a customer">
                <Text style={styles.errorText} testID="beneficiary-agent-ineligible">
                  This number belongs to an agent. Use the receiver’s own number.
                </Text>
              </Notice>
            )}
          </View>
        )}

        <View style={styles.spacer} />
        {!isAgent && !sendingUnavailable && (
          <Button
            size="large"
            label="Continue"
            onPress={handleContinue}
            testID="beneficiary-continue"
          />
        )}
        {!isAgent && sendingUnavailable && (
          <Text style={styles.muted} testID="c2c-unavailable-progression-note">
            Do not take cash from the customer for this transfer.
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
  /**
   * Inline note under a field. The Input primitive already ends with its own bottom margin, so this
   * only needs to guarantee separation from the NEXT field's label — without it the note sits
   * flush against "Receiver’s phone number" and reads as if it belonged to that label.
   */
  fieldNotice: {
    marginBottom: theme.spacing.sm,
  },
  /**
   * Unavailable state. Informational, not an error — the Agent has done nothing wrong — so it uses
   * the approved amber notice wash rather than the red error treatment, and states the situation
   * plus the next action instead of explaining the ledger.
   */
  entryForm: { marginTop: theme.spacing.xs },
  // Cream = pending/registration still required; peach = cannot receive (board washes).
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  spacer: { flex: 1, minHeight: theme.spacing.md },
  check: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  result: { gap: theme.spacing.md },
});
