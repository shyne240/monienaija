import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RefreshControl, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { UnavailableIllustration } from '../../components/UnavailableIllustration';
import { LoadingState } from '../../components/LoadingState';
import type { RootStackParamList } from '../../navigation/types';
import { CustomerKycVerificationPanel } from '../../components/CustomerKycVerificationPanel';
import {
  customerKycWorkflowApi,
  type CustomerKycWorkflowStatus,
} from '../../services/customer-kyc-verification';
import {
  CustomerAccountApi,
  type CustomerKycProjection,
  type CustomerLimits,
  type CustomerLimitProduct,
} from '../../services/customer-account';
import {
  evidenceLabel,
  formatDateTime,
  formatMinor,
  kycPathwayCopy,
  KYC_LEVEL_LABELS,
  KYC_STATUS_LABELS,
  productLabel,
  statusLabel,
} from '../../services/presentation';

interface RequirementGroup {
  layer: 'Regulatory' | 'MonieNaija policy';
  all: string[];
  any: string[][];
}

function requirementGroups(projection: CustomerKycProjection | null): RequirementGroup[] {
  if (!projection?.requirements) return [];
  const { regulatory, operator } = projection.requirements;
  const groups: RequirementGroup[] = [
    { layer: 'Regulatory', all: regulatory.all, any: regulatory.any },
    { layer: 'MonieNaija policy', all: operator.all, any: operator.any },
  ];
  return groups.filter((group) => group.all.length > 0 || group.any.length > 0);
}

/**
 * ARENA 4 — verification, tier and limits.
 *
 * Everything here is read from `GET /customers/me/kyc` (tier, status, the approved policy's
 * requirement *shape*, the evidence-assessment state and the upgrade pathway) and
 * `GET /customers/me/limits` (per-product windows and remaining allowances).
 *
 * The screen never derives a tier or states a regulatory threshold the policy did not publish.
 * Customer verification uses a separate backend-owned workflow projection and explicit consent;
 * an identity-provider result is not treated as a tier change until the governed transition applies.
 */
export const KycStatusScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'KycStatus'>>();
  const [kyc, setKyc] = useState<CustomerKycProjection | null>(null);
  const [workflow, setWorkflow] = useState<CustomerKycWorkflowStatus | null>(null);
  const [limits, setLimits] = useState<CustomerLimits | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [limitsError, setLimitsError] = useState('');
  const scrollRef = useRef<ScrollView | null>(null);
  const requirementsOffset = useRef(0);
  const pathwayOffset = useRef(0);
  const verificationOffset = useRef(0);

  const load = useCallback(async () => {
    setError('');
    setLimitsError('');
    try {
      setKyc(await CustomerAccountApi.kyc());
    } catch (caught) {
      setKyc(null);
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'Verification status is temporarily unavailable.',
      );
    }
    try {
      setWorkflow(await customerKycWorkflowApi().status());
    } catch {
      setWorkflow(null);
    }
    try {
      setLimits(await CustomerAccountApi.limits());
    } catch {
      setLimits(null);
      setLimitsError('Transaction limits could not be loaded. This does not change your tier.');
    }
  }, []);

  useEffect(() => {
    let live = true;
    setIsLoading(true);
    void load().finally(() => {
      if (live) setIsLoading(false);
    });
    return () => {
      live = false;
    };
  }, [load]);

  // v8: p17 'Verify identity'; p51 status-unavailable 'Verification'.
  useLayoutEffect(() => {
    navigation.setOptions?.({
      title: error && !kyc ? 'Verification' : 'Verify identity',
    });
  }, [navigation, error, kyc]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    void load().finally(() => setIsRefreshing(false));
  }, [load]);

  if (isLoading) {
    return <LoadingState message="Loading your verification…" />;
  }

  // ARENA 20 — N26 (v8 p51): when the status projection itself could not load, show the
  // dedicated honest state instead of a dashboard of unknown values. Nothing about access
  // changes; the only action is to re-read the authoritative status (or get help).
  if (error && !kyc) {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.unavailableContent}>
          <View accessibilityRole="alert" style={styles.unavailableMessage}>
            <UnavailableIllustration />
            <Text style={styles.unavailableHeading}>Your status couldn't load</Text>
            <Text style={styles.unavailableDescription}>
              Try again before submitting more information.
            </Text>
            <View style={styles.unavailableNotice}>
              <Text style={styles.unavailableTitle}>We haven't changed your access</Text>
              <Text style={styles.cardBody}>Your existing account eligibility still applies.</Text>
            </View>
          </View>
          <View style={styles.unavailableActions}>
            <Button label="Refresh status" loading={isRefreshing} onPress={onRefresh} />
            <Button
              label="Get help"
              variant="outline"
              onPress={() => navigation.navigate('Support')}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const tierLabel = KYC_LEVEL_LABELS[kyc?.kycLevel ?? ''] ?? 'Tier unavailable';
  const statusLabelText =
    KYC_STATUS_LABELS[kyc?.kycStatus ?? ''] ??
    (kyc?.kycStatus
      ? kyc.kycStatus
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/^./, (c) => c.toUpperCase())
      : 'Unknown');
  const pathway = workflow?.verificationEnabled
    ? {
        title: 'Review your identity verification options',
        body: 'Check the approved route and read the configured consent notice before you decide whether to submit an identity number. A provider response alone does not change your tier or financial eligibility.',
        actionLabel: 'Review verification options',
      }
    : kycPathwayCopy(kyc?.upgradePathway.status, kyc?.upgradePathway.nextLevel, tierLabel);
  const groups = requirementGroups(kyc);
  const evidenceNote =
    workflow?.candidateAssessment.status && workflow.candidateAssessment.status !== 'UNAVAILABLE'
      ? 'Your verified identity evidence is available. The review status below does not itself change your tier or financial eligibility.'
      : (kyc?.evidenceAssessment.note ??
        'We cannot review trusted identity evidence yet, so no requirement is marked satisfied or missing.');
  const candidateStatus = workflow?.candidateAssessment.status;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.board.green]}
            tintColor={theme.colors.board.green}
          />
        }
      >
        {/* Board 04 level banner — the only level/status claim on the screen. */}
        <View style={styles.levelBanner}>
          <View style={styles.levelIcon}>
            <Feather name="shield" size={20} color={theme.colors.board.green} />
          </View>
          <View style={styles.levelCopy}>
            <Text style={styles.levelTitle}>Current level: {tierLabel}</Text>
            <Text style={styles.levelBody}>Your current wallet tier</Text>
          </View>
        </View>

        <View
          style={styles.card}
          onLayout={(event) => {
            pathwayOffset.current = event.nativeEvent.layout.y;
          }}
        >
          <Text style={styles.cardTitle}>{pathway.title}</Text>
          <Text style={styles.cardBody}>{pathway.body}</Text>
          {pathway.actionLabel && (workflow?.verificationEnabled || groups.length > 0) ? (
            <Button
              label={pathway.actionLabel}
              accessibilityRole="button"
              style={styles.pathwayAction}
              variant="primary"
              accessibilityHint={
                workflow?.verificationEnabled
                  ? 'Scrolls to the verification options. Nothing is submitted until you review the notice and consent.'
                  : 'Scrolls to the published next-tier requirements. It does not submit identity data or start a verification check.'
              }
              onPress={() =>
                scrollRef.current?.scrollTo({
                  y: Math.max(
                    0,
                    (workflow?.verificationEnabled
                      ? verificationOffset.current
                      : pathwayOffset.current + requirementsOffset.current) - 12,
                  ),
                  animated: true,
                })
              }
            />
          ) : null}
          <View style={styles.evidenceBlock}>
            <Text style={styles.evidenceTitle}>Verification evidence</Text>
            <Text style={styles.cardMeta}>{evidenceNote}</Text>
            {candidateStatus && candidateStatus !== 'UNAVAILABLE' ? (
              <Text style={styles.reasonCode}>
                Review status: {statusLabel(candidateStatus)} — this does not change your tier or
                financial access.
              </Text>
            ) : null}
          </View>
          {groups.length > 0 ? (
            <View
              style={styles.requirementsBlock}
              onLayout={(event) => {
                requirementsOffset.current = event.nativeEvent.layout.y;
              }}
            >
              <Text style={styles.evidenceTitle}>
                What{' '}
                {kyc?.requirements ? KYC_LEVEL_LABELS[kyc.requirements.level] : 'the next tier'}{' '}
                requires
              </Text>
              {groups.map((group) => (
                <View key={group.layer} style={styles.group}>
                  <Text style={styles.groupLayer}>{group.layer}</Text>
                  {group.all.map((code) => (
                    <Text key={`${group.layer}-all-${code}`} style={styles.requirementRow}>
                      • {evidenceLabel(code)}
                    </Text>
                  ))}
                  {group.any.map((options, index) => (
                    <Text key={`${group.layer}-any-${index}`} style={styles.requirementRow}>
                      • One of: {options.map(evidenceLabel).join(' or ')}
                    </Text>
                  ))}
                </View>
              ))}
              <Text style={styles.cardMeta}>
                These are the requirement types for this tier. This list is a description of the
                tier, not a statement about your verification.
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Current status</Text>
          </View>
          <Text style={styles.cardBody}>{statusLabelText}</Text>
          <Text style={styles.cardMeta}>
            {kyc?.policy.configured
              ? 'Your tier follows the requirements MonieNaija currently applies to your account.'
              : 'We have not published upgrade requirements for your account yet.'}
          </Text>
          {kyc?.assessment ? (
            <View style={styles.assessmentBlock}>
              <Text style={styles.assessmentLine}>
                Latest identity review ·{' '}
                {KYC_LEVEL_LABELS[kyc.assessment.level] ?? kyc.assessment.level}
              </Text>
              <Text style={styles.cardMeta}>
                {statusLabel(kyc.assessment.status)}
                {kyc.assessment.expiresAt
                  ? ` · expires ${formatDateTime(kyc.assessment.expiresAt)}`
                  : ''}
              </Text>
            </View>
          ) : null}
          {kyc?.manualHold ? (
            <View style={styles.holdBlock} accessibilityRole="alert">
              <Text style={styles.holdTitle}>Manual review in progress</Text>
              <Text style={styles.holdBody}>
                Opened {formatDateTime(kyc.manualHold.since)}. A compliance reviewer must clear this
                before any tier change. You do not need to resubmit anything.
              </Text>
            </View>
          ) : null}
        </View>

        <CustomerKycVerificationPanel
          api={customerKycWorkflowApi()}
          workflow={workflow}
          onRefresh={load}
          onLayout={(event) => {
            verificationOffset.current = event.nativeEvent.layout.y;
          }}
        />

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Transaction limits</Text>
          {limitsError ? <Text style={styles.cardBody}>{limitsError}</Text> : null}
          {!limitsError &&
          (!limits || limits.products.filter((product) => product.configured).length === 0) ? (
            <Text style={styles.cardBody}>No spending limits apply to your account right now.</Text>
          ) : null}
          {limits?.products
            .filter((product) => product.configured)
            .map((product) => (
              <LimitProduct key={`${product.product}-${product.direction}`} product={product} />
            ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>How tiers work here</Text>
          <Text style={styles.cardBody}>
            MonieNaija grants the highest tier whose requirements are all satisfied, using the
            requirements in effect at the time of review. Tier decisions are made by MonieNaija;
            this app never computes or assumes a tier.
          </Text>
          <Text style={styles.cardMeta}>
            {kyc ? `Evaluated ${formatDateTime(kyc.asOf)}` : 'No evaluation time available.'}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const LimitProduct: React.FC<{ product: CustomerLimitProduct }> = ({ product }) => (
  <View style={styles.productBlock}>
    <View style={styles.productHeader}>
      <Text style={styles.productTitle}>{productLabel(product.product)}</Text>
    </View>
    <Text style={styles.cardMeta}>
      {product.direction === 'INCOMING' ? 'Money in' : 'Money out'} · {product.currency}
    </Text>
    {product.perTransactionMinMinor || product.perTransactionMaxMinor ? (
      <Text style={styles.limitRow}>
        Per transaction: {formatMinor(product.perTransactionMinMinor)} –{' '}
        {formatMinor(product.perTransactionMaxMinor)}
      </Text>
    ) : null}
    {product.walletBalanceMaxMinor ? (
      <Text style={styles.limitRow}>
        Maximum wallet balance: {formatMinor(product.walletBalanceMaxMinor)}
      </Text>
    ) : null}
    {product.windows.map((window) => (
      <Text key={`${window.dimension}-${window.period}`} style={styles.limitRow}>
        {window.period.charAt(0) + window.period.slice(1).toLowerCase()}:{' '}
        {window.kind === 'AMOUNT'
          ? `${formatMinor(window.limitMinor)} limit · ${formatMinor(window.remainingMinor)} remaining`
          : `${window.limitCount ?? '—'} transactions · ${window.remainingCount ?? '—'} remaining`}
      </Text>
    ))}
  </View>
);

const styles = StyleSheet.create({
  unavailableContent: { flexGrow: 1, padding: 20 },
  unavailableMessage: { alignItems: 'center', gap: 12 },
  unavailableHeading: {
    fontSize: 21,
    fontWeight: '700',
    textAlign: 'center',
    color: theme.colors.board.ink,
  },
  unavailableDescription: {
    fontSize: 14,
    textAlign: 'center',
    color: theme.colors.neutral.slate,
    lineHeight: 20,
  },
  unavailableNotice: {
    alignSelf: 'stretch',
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: 16,
    gap: 4,
    marginTop: 8,
  },
  unavailableActions: { gap: 8, marginTop: 'auto', paddingTop: 24 },
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.neutral.white,
  },
  loadingText: {
    marginTop: theme.spacing.md,
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: theme.colors.board.greenDeep,
    marginBottom: theme.spacing.xxs,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.md,
  },
  levelBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.board.mint,
    borderRadius: 14,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.lg,
  },
  levelIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.colors.board.mintStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelCopy: { flex: 1 },
  levelTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  levelBody: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
    marginTop: 2,
  },
  // ARENA 20 — N26 unavailable-status state (v8 p51).
  unavailableCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  unavailableTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  card: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.sm,
  },
  cardTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
    flexShrink: 1,
  },
  cardBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  cardMeta: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    lineHeight: 18,
    marginTop: theme.spacing.xs,
  },
  assessmentBlock: {
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: 1,
    borderTopColor: theme.colors.board.hairline,
  },
  assessmentLine: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.neutral.charcoal,
  },
  holdBlock: {
    marginTop: theme.spacing.md,
    backgroundColor: theme.colors.feedback.warningLight,
    borderRadius: 10,
    padding: theme.spacing.md,
  },
  holdTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.warning,
  },
  holdBody: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.charcoal,
    lineHeight: 18,
    marginTop: theme.spacing.xxs,
  },
  pathwayAction: { marginTop: theme.spacing.md },
  evidenceBlock: {
    marginTop: theme.spacing.md,
    backgroundColor: theme.colors.board.mintSoft,
    borderRadius: 12,
    padding: theme.spacing.md,
  },
  evidenceTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.neutral.charcoal,
  },
  reasonCode: {
    marginTop: theme.spacing.xs,
    fontSize: 10,
    letterSpacing: 0.6,
    color: theme.colors.neutral.slate,
  },
  requirementsBlock: { marginTop: theme.spacing.md },
  group: { marginTop: theme.spacing.sm },
  groupLayer: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.greenDeep,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: theme.spacing.xxs,
  },
  requirementRow: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    lineHeight: 22,
    paddingVertical: 2,
  },
  productBlock: {
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: 1,
    borderTopColor: theme.colors.board.hairline,
  },
  productHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: theme.spacing.xxs,
  },
  productTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.neutral.charcoal,
    flex: 1,
    marginRight: theme.spacing.sm,
  },
  limitRow: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.charcoal,
    marginTop: theme.spacing.xs,
    lineHeight: 18,
  },
});
