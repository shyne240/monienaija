import React, { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../theme';

const { brand } = theme;
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { getAgentCapabilities, getAgentFinancialPosition } from '../../services/agent-api';
import { formatNairaFromMinor } from '../../utils/format';
import { AgentBankingApi, type AgentDeposit } from '../../services/agent-banking';

/**
 * Agent funding account.
 *
 * An agent's float has to arrive from somewhere, and the honest instrument is a bank transfer into an
 * account bound to that agent, its institution and one provider. This screen shows that account — or
 * the honest reason there isn't one.
 *
 * What it deliberately does NOT do:
 *
 * - It never shows a number the bank has not issued. Every non-issued state renders as words.
 * - It never implies the float was credited. A transfer that arrived is reported as 'Received — credit
 *   pending' until the inbound verification path actually posts the float, because an agent who reads
 *   'credited' and then sees an unchanged balance will assume the platform lost their money.
 * - It never offers a retry while an earlier request is `UNKNOWN`. A second submission can open a second
 *   real account, and that account cannot be safely closed.
 */
export const FundingAccountScreen: React.FC = () => {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

  // The wallet id comes from the ledger-derived financial position, not from a stored guess: this is the
  // authoritative statement of which wallet is the agent's.
  const positionQuery = useQuery({
    queryKey: ['agent-financial-position'],
    queryFn: getAgentFinancialPosition,
    staleTime: 15_000,
  });
  const walletId = positionQuery.data?.walletId ?? null;

  // Fail-closed in-screen gate (N1): Home hides Add float without AGENT_FUNDING, but a direct
  // route must not offer a funding-account request the backend has not allowed.
  const capabilitiesQuery = useQuery({
    queryKey: ['agent-capabilities'],
    queryFn: getAgentCapabilities,
    staleTime: 15_000,
    retry: false,
  });
  const fundingAllowed =
    capabilitiesQuery.data?.evaluations.find((e) => e.canonicalService === 'AGENT_FUNDING')
      ?.allowed === true;

  const accountQuery = useQuery({
    queryKey: ['agent-funding-account', walletId],
    queryFn: () => AgentBankingApi.fundingAccount(walletId!),
    enabled: !!walletId,
    staleTime: 15_000,
    // A 404 here means "not this agent's wallet", which is a refusal, not a transient failure: do not
    // hammer it.
    retry: false,
  });

  const depositsQuery = useQuery({
    queryKey: ['agent-funding-deposits', walletId],
    queryFn: () => AgentBankingApi.deposits(walletId!),
    enabled: !!walletId,
    staleTime: 15_000,
    retry: false,
  });

  const requestMutation = useMutation({
    mutationFn: () => AgentBankingApi.requestFundingAccount(walletId!),
    onSuccess: (next) => {
      if (next.state === 'PROVISIONED' && next.accountNumber) {
        setNotice('Your funding account is ready. Transfers will appear below once confirmed.');
      } else if (next.state === 'UNKNOWN') {
        setNotice(
          'We are still confirming your account with the bank. Do not request another — it may create a duplicate account.',
        );
      } else if (next.state === 'PENDING') {
        setNotice('The bank is still setting up your account. Check back shortly.');
      } else {
        setNotice('No account could be created right now. Nothing has changed on your float.');
      }
      void queryClient.invalidateQueries({ queryKey: ['agent-funding-account', walletId] });
    },
    onError: () => {
      setNotice('We could not request an account. Nothing has changed on your float.');
    },
  });

  const copy = useCallback(async (value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setNotice('Copy failed. Long-press the account number to copy it manually.');
    }
  }, []);

  const refresh = useCallback(() => {
    void positionQuery.refetch();
    void accountQuery.refetch();
    void depositsQuery.refetch();
  }, [positionQuery, accountQuery, depositsQuery]);

  const account = accountQuery.data;
  const deposits: AgentDeposit[] = depositsQuery.data ?? [];
  const isRefreshing = positionQuery.isRefetching || accountQuery.isRefetching;

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={refresh}
          tintColor={brand.green.main}
        />
      }
    >
      <Text style={styles.eyebrow}>Float</Text>
      <Text style={styles.title} accessibilityRole="header">
        Fund agent wallet
      </Text>
      <Text style={styles.subtitle}>
        Transfer from your bank to the official MonieNaija collection account below. It is yours
        alone and is tied to your agent wallet.
      </Text>

      {!!positionQuery.data?.walletExists && (
        <View style={styles.floatPanel} testID="funding-available-float">
          <Text style={styles.floatLabel}>Available float</Text>
          <Text
            style={styles.floatAmount}
            accessibilityLabel={`Available float ${formatNairaFromMinor(positionQuery.data.availableBalanceMinor)}`}
          >
            {formatNairaFromMinor(positionQuery.data.availableBalanceMinor)}
          </Text>
        </View>
      )}

      {!!notice && (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      )}

      {positionQuery.isLoading || capabilitiesQuery.isLoading || accountQuery.isLoading ? (
        <Card>
          <Text style={styles.body} accessibilityLiveRegion="polite">
            Checking your funding details…
          </Text>
        </Card>
      ) : capabilitiesQuery.isError || !fundingAllowed ? (
        <Card testID="funding-not-available">
          <Text style={styles.cardTitle}>Add float is not available</Text>
          <Text style={styles.body}>
            Funding is not enabled for this agent right now, so no funding account can be shown or
            requested here. Your existing float is unaffected.
          </Text>
          <Button
            label="Check again"
            variant="outline"
            testID="funding-capability-retry"
            onPress={() => void capabilitiesQuery.refetch()}
          />
        </Card>
      ) : positionQuery.isError ? (
        <Card testID="funding-position-error">
          <Text style={styles.cardTitle}>Funding details unavailable</Text>
          <Text style={styles.body}>
            We could not load your agent wallet right now. This does not mean you have no wallet —
            your float and existing transactions are unaffected.
          </Text>
          <Button
            label="Retry"
            variant="outline"
            testID="funding-position-retry"
            onPress={() => void positionQuery.refetch()}
          />
        </Card>
      ) : !walletId ? (
        <Card>
          <Text style={styles.cardTitle}>No agent wallet yet</Text>
          <Text style={styles.body}>
            MonieNaija has not provisioned a float wallet for this agent, so there is nothing to
            fund. Funding becomes available once a wallet exists.
          </Text>
        </Card>
      ) : accountQuery.isError ? (
        <Card>
          <Text style={styles.cardTitle}>Funding details unavailable</Text>
          <Text style={styles.body}>
            We could not load your funding account right now. Your float balance and existing
            transactions are unaffected — pull down to try again.
          </Text>
          <Button
            label="Retry"
            variant="outline"
            testID="funding-account-retry"
            onPress={() => void accountQuery.refetch()}
          />
        </Card>
      ) : account?.state === 'PROVISIONED' && account.accountNumber ? (
        <Card style={styles.officialCard} testID="funding-official-account">
          <Text style={styles.officialTitle}>Official collection account</Text>
          <Text style={styles.rowLabel}>Bank</Text>
          <Text style={styles.bodyStrong}>{account.bankName ?? 'Your bank'}</Text>
          <Text style={styles.rowLabel}>Account number</Text>
          <Text style={styles.accountNumber} selectable>
            {account.accountNumber}
          </Text>
          <Button
            label={copied ? 'Copied' : 'Copy account number'}
            variant="outline"
            testID="funding-copy-account-number"
            accessibilityLabel="Copy account number"
            onPress={() => void copy(account.accountNumber ?? '')}
          />
          <Text style={styles.rowLabel}>Account name</Text>
          <Text style={styles.bodyStrong}>{account.accountName ?? '—'}</Text>
          <Text style={styles.hint}>
            MonieNaija will never ask you to send float to a different account. Check this number in
            the app before every transfer.
          </Text>
          <View style={styles.waitingPanel}>
            <Text style={styles.waitingTitle}>Waiting for confirmation</Text>
            <Text style={styles.waitingBody}>
              We will credit your agent wallet after we confirm your transfer. A transfer is not
              credited float until it appears as credited below.
            </Text>
          </View>
        </Card>
      ) : account?.state === 'UNKNOWN' ? (
        <Card style={styles.waitingCard}>
          <Text style={styles.cardTitle}>Still confirming your account</Text>
          <Text style={styles.body}>
            We asked the bank for your funding account and have not received a final answer yet.
          </Text>
          <Text style={styles.hint}>
            Do not request another account. A second request could open a duplicate real account
            that cannot be safely closed. This screen updates once the bank confirms.
          </Text>
        </Card>
      ) : account?.state === 'PENDING' ? (
        <Card style={styles.waitingCard}>
          <Text style={styles.cardTitle}>Account being set up</Text>
          <Text style={styles.body}>
            The bank is still creating your funding account. Check back shortly.
          </Text>
        </Card>
      ) : account?.state === 'NO_INSTITUTION' ? (
        <Card>
          <Text style={styles.cardTitle}>No funding account available</Text>
          <Text style={styles.body}>
            Your agent wallet is not yet linked to a banking institution, so no account can be
            issued. This is something MonieNaija resolves — you do not need to do anything.
          </Text>
        </Card>
      ) : account?.state === 'WALLET_NOT_AGENT_OWNED' ? (
        <Card>
          <Text style={styles.cardTitle}>Wallet not eligible</Text>
          <Text style={styles.body}>
            This wallet is not an agent float wallet, so it cannot have a funding account. Contact
            your supervisor if you believe this is wrong.
          </Text>
        </Card>
      ) : (
        <Card>
          <Text style={styles.cardTitle}>No funding account yet</Text>
          <Text style={styles.body}>
            You do not have a funding account. Requesting one is free and takes a moment.
          </Text>
          <Button
            label={requestMutation.isPending ? 'Requesting…' : 'Get my funding account'}
            onPress={() => requestMutation.mutate()}
            disabled={requestMutation.isPending}
          />
        </Card>
      )}

      {fundingAllowed && !!walletId && (
      <Card>
        <Text style={styles.cardTitle} accessibilityRole="header">
          Float received
        </Text>
        {depositsQuery.isLoading ? (
          <Text style={styles.body} accessibilityLiveRegion="polite">
            Checking transfers received…
          </Text>
        ) : depositsQuery.isError ? (
          <>
            <Text style={styles.body} testID="funding-deposits-error">
              Transfers received could not be loaded. This does not mean none have arrived.
            </Text>
            <Button
              label="Retry"
              variant="outline"
              testID="funding-deposits-retry"
              onPress={() => void depositsQuery.refetch()}
            />
          </>
        ) : deposits.length === 0 ? (
          <Text style={styles.body}>No transfers have arrived yet.</Text>
        ) : (
          deposits.slice(0, 10).map((deposit) => (
            <View key={deposit.id} style={styles.depositRow}>
              <Text style={styles.depositAmount}>
                {deposit.currency} {(Number(deposit.amountMinor) / 100).toLocaleString()}
              </Text>
              {/*
                'Credited' and 'Received' are different facts. Saying 'credited' before the float is
                posted would make an agent believe their balance is wrong.
              */}
              <View
                style={[
                  styles.depositPill,
                  deposit.state === 'FLOAT_CREDITED'
                    ? styles.depositPillMint
                    : deposit.state === 'REJECTED'
                      ? styles.depositPillPeach
                      : styles.depositPillCream,
                ]}
              >
                <Text style={styles.depositState}>
                  {deposit.state === 'FLOAT_CREDITED'
                    ? 'Credited to float'
                    : deposit.state === 'VERIFIED_AWAITING_FLOAT_CREDIT'
                      ? 'Received — credit pending'
                      : deposit.state === 'CONFIRMING'
                        ? 'Confirming with bank'
                        : 'Rejected'}
                </Text>
              </View>
            </View>
          ))
        )}
      </Card>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  eyebrow: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  subtitle: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  cardTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  body: { fontSize: theme.typography.sizes.sm, color: brand.ink.muted, lineHeight: 20 },
  rowLabel: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: theme.spacing.sm,
  },
  accountNumber: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: 2,
  },
  hint: { fontSize: theme.typography.sizes.xs, color: brand.ink.muted, lineHeight: 18 },
  notice: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
  },
  floatPanel: {
    backgroundColor: brand.wash.mint,
    borderRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  floatLabel: { fontSize: theme.typography.sizes.sm, color: brand.ink.body },
  floatAmount: {
    fontSize: theme.typography.sizes.huge,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -1,
  },
  officialCard: {
    backgroundColor: brand.wash.mint,
    borderColor: brand.green.hairline,
    gap: theme.spacing.xs,
  },
  officialTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.green.dark,
    marginBottom: theme.spacing.sm,
  },
  bodyStrong: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  waitingCard: { backgroundColor: brand.wash.cream, borderColor: 'transparent' },
  waitingPanel: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.md,
    marginTop: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  waitingTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.alert.amberInk,
  },
  waitingBody: { fontSize: theme.typography.sizes.sm, color: brand.ink.body, lineHeight: 20 },
  noticeText: { fontSize: theme.typography.sizes.sm, color: brand.ink.strong },
  depositRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    paddingVertical: 6,
  },
  depositPill: {
    borderRadius: theme.radius.pill,
    paddingVertical: 4,
    paddingHorizontal: theme.spacing.md,
  },
  depositPillMint: { backgroundColor: brand.wash.mint },
  depositPillCream: { backgroundColor: brand.wash.cream },
  depositPillPeach: { backgroundColor: brand.wash.peach },
  depositAmount: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  depositState: { fontSize: theme.typography.sizes.xs, color: brand.ink.body, fontWeight: theme.typography.weights.semibold },
});
