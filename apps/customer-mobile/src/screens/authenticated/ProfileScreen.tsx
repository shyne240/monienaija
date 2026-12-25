import React, { useEffect, useState } from 'react';
import {
  AppState,
  Linking,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { TabBar } from '../../components/TabBar';
import { Button } from '../../components/Button';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Card } from '../../components/Card';
import { LoadingState } from '../../components/LoadingState';
import { Feather } from '@expo/vector-icons';
import { useAuthStore } from '../../store/auth-store';
import { ApiClient } from '../../services/api-client';
import { pushNotifications } from '../../services/push-notifications';
import { KYC_LEVEL_LABELS, KYC_STATUS_LABELS } from '../../services/presentation';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Profile'>;

const PUSH_DISABLED = process.env.EXPO_PUBLIC_PUSH_DISABLED === '1';

interface CustomerIdentity {
  id: string;
  reference: string;
  type: string;
  status: string;
  kycLevel?: string;
  kycStatus?: string;
  createdAt: string;
}

interface CustomerProfileDetail {
  profile?: { displayName?: string | null; legalName?: string | null } | null;
}

interface LimitWindowView {
  dimension: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  kind: 'AMOUNT' | 'COUNT';
  limitMinor: string | null;
  limitCount: number | null;
  remainingMinor: string | null;
  remainingCount: number | null;
}

interface LimitProductView {
  product: string;
  direction: 'INCOMING' | 'OUTGOING';
  configured: boolean;
  perTransactionMinMinor: string | null;
  perTransactionMaxMinor: string | null;
  windows: LimitWindowView[];
}

interface CustomerLimitsResponse {
  products: LimitProductView[];
}

interface CustomerPreferencesResponse {
  notifications?: { push?: boolean };
}

type OsPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

function getNotificationPermissions() {
  // Keep native permission APIs lazy so non-Android runtimes stay inert.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-notifications') as typeof import('expo-notifications');
}

function permissionState(status: string): OsPermission {
  if (status === 'granted') return 'granted';
  if (status === 'denied') return 'denied';
  return 'undetermined';
}

function PushPreferencesCard({ customerId }: { customerId: string | null }) {
  const [preference, setPreference] = React.useState<{
    customerId: string;
    enabled: boolean;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  const [failedValue, setFailedValue] = React.useState<boolean | null>(null);
  const [permission, setPermission] = React.useState<OsPermission>('unavailable');
  const [permissionBusy, setPermissionBusy] = React.useState(false);
  const activeRef = React.useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  const initiatingSession = useAuthStore.getState().session;
  const isCurrent = () => {
    const auth = useAuthStore.getState();
    return (
      activeRef.current &&
      !!customerId &&
      !!initiatingSession?.sessionId &&
      !!initiatingSession?.accessToken &&
      auth.isAuthenticated &&
      !auth.isLoading &&
      auth.customerId === customerId &&
      auth.session?.sessionId === initiatingSession?.sessionId &&
      auth.session?.accessToken === initiatingSession?.accessToken
    );
  };

  useEffect(() => {
    let active = true;
    setPreference(null);
    setLoading(true);
    setError('');
    setFailedValue(null);
    if (!customerId || !initiatingSession?.accessToken || !initiatingSession.sessionId) {
      setLoading(false);
      return () => {
        active = false;
      };
    }

    void (async () => {
      let consentEnabled = false;
      try {
        const customerSession = { accessToken: initiatingSession.accessToken, isCurrent };
        const me = await ApiClient.get<CustomerIdentity>('/customers/me', { customerSession });
        if (!isCurrent()) return;
        if (me.id !== customerId) throw new Error('Authenticated customer identity mismatch');
        const response = await ApiClient.get<CustomerPreferencesResponse>(
          `/customers/${encodeURIComponent(me.id)}/preferences`,
          { customerSession },
        );
        if (!isCurrent()) return;
        consentEnabled = response.notifications?.push === true;
        if (active) setPreference({ customerId: me.id, enabled: consentEnabled });
      } catch {
        if (active) setError('Could not load your saved notification preference. Try again later.');
      } finally {
        if (active) setLoading(false);
      }

      // Do not touch Android permission APIs until the account's saved opt-in is confirmed.
      if (!active || !consentEnabled) {
        if (active) setPermission('unavailable');
        return;
      }
      try {
        const notifications = getNotificationPermissions();
        const status = await notifications.getPermissionsAsync();
        if (active) setPermission(permissionState(status.status));
      } catch {
        if (active) setPermission('unavailable');
      }
    })();

    return () => {
      active = false;
    };
  }, [customerId, initiatingSession?.sessionId, initiatingSession?.accessToken]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', async (state) => {
      if (
        state !== 'active' ||
        !customerId ||
        preference?.customerId !== customerId ||
        !preference.enabled
      )
        return;
      try {
        const notifications = getNotificationPermissions();
        const status = await notifications.getPermissionsAsync();
        if (!isCurrent()) return;
        const nextPermission = permissionState(status.status);
        setPermission(nextPermission);
        if (
          nextPermission === 'granted' &&
          preference?.customerId === customerId &&
          preference.enabled &&
          customerId
        ) {
          await pushNotifications.register(customerId, {
            requestPermission: false,
            isCurrent,
            ...(initiatingSession?.accessToken
              ? { customerSession: { accessToken: initiatingSession.accessToken, isCurrent } }
              : {}),
          });
          if (isCurrent()) pushNotifications.notifyConsentChanged(customerId, true);
        }
      } catch {
        setPermission('unavailable');
      }
    });
    return () => subscription.remove();
  }, [customerId, preference]);

  const savePreference = async (enabled: boolean) => {
    if (!customerId || preference?.customerId !== customerId || saving || !isCurrent()) return;
    setSaving(true);
    setError('');
    let saved: boolean;
    try {
      const response = await ApiClient.patch<CustomerPreferencesResponse>(
        `/customers/${encodeURIComponent(customerId)}/preferences`,
        { notifications: { push: enabled } },
        ...(initiatingSession?.accessToken
          ? [{ customerSession: { accessToken: initiatingSession.accessToken, isCurrent } }]
          : []),
      );
      if (!isCurrent()) return;
      if (typeof response.notifications?.push !== 'boolean') throw new Error('Missing preference');
      saved = response.notifications.push;
      setPreference({ customerId, enabled: saved });
      setFailedValue(null);
    } catch {
      if (isCurrent()) {
        setFailedValue(enabled);
        setError('Could not confirm your saved notification preference. Refresh and try again.');
      }
      if (activeRef.current) setSaving(false);
      return;
    }
    if (!saved) {
      setPermission('unavailable');
      pushNotifications.notifyConsentChanged(customerId, false);
      setSaving(false);
      return;
    }
    try {
      const result = await pushNotifications.register(customerId, {
        requestPermission: true,
        isCurrent,
        ...(initiatingSession?.accessToken
          ? { customerSession: { accessToken: initiatingSession.accessToken, isCurrent } }
          : {}),
      });
      if (!isCurrent()) return;
      const status = await getNotificationPermissions().getPermissionsAsync();
      if (!isCurrent()) return;
      setPermission(permissionState(status.status));
      if (result.outcome !== 'REGISTERED' && result.outcome !== 'ALREADY_REGISTERED') {
        setError(
          'Preference saved, but this device is not registered for push notifications. Check device permission and try again.',
        );
      }
      pushNotifications.notifyConsentChanged(customerId, true);
    } catch {
      if (isCurrent())
        setError('Preference saved, but device registration could not be confirmed. Try again.');
    } finally {
      if (activeRef.current) setSaving(false);
    }
  };

  const requestPermission = async () => {
    if (!customerId || preference?.customerId !== customerId || !preference.enabled || !isCurrent())
      return;
    setPermissionBusy(true);
    try {
      if (permission === 'denied') {
        await Linking.openSettings();
        return;
      }
      const notifications = getNotificationPermissions();
      const result = await notifications.requestPermissionsAsync();
      if (!isCurrent()) return;
      const nextPermission = permissionState(result.status);
      setPermission(nextPermission);
      if (nextPermission === 'granted') {
        await pushNotifications.register(customerId, {
          requestPermission: false,
          isCurrent,
          ...(initiatingSession?.accessToken
            ? { customerSession: { accessToken: initiatingSession.accessToken, isCurrent } }
            : {}),
        });
        if (isCurrent()) pushNotifications.notifyConsentChanged(customerId, true);
      }
    } catch {
      setPermission('unavailable');
    } finally {
      setPermissionBusy(false);
    }
  };

  const savedForCustomer = preference?.customerId === customerId;
  return (
    <Card variant="elevated" style={styles.detailsCard}>
      <Text style={styles.sectionTitle}>Push notifications</Text>
      <View style={styles.preferenceRow}>
        <View style={styles.preferenceCopy}>
          <Text style={styles.label}>Account preference</Text>
          <Text accessibilityLiveRegion="polite" style={styles.value}>
            {loading
              ? 'Loading saved preference…'
              : !savedForCustomer
                ? 'Unavailable'
                : preference.enabled
                  ? 'On'
                  : 'Off'}
          </Text>
        </View>
        <Switch
          accessibilityLabel="Push notifications for this account"
          accessibilityHint="Saves your account notification preference. Device permission is managed separately."
          value={savedForCustomer && preference.enabled}
          disabled={loading || saving || !savedForCustomer}
          onValueChange={savePreference}
          testID="profile-push-preference-switch"
        />
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.preferenceError}>
          {error}
        </Text>
      )}
      {failedValue !== null && (
        <Button
          label="Retry saving preference"
          variant="outline"
          onPress={() => savePreference(failedValue)}
        />
      )}
      <View style={styles.divider} />
      <View style={styles.preferenceCopy}>
        <Text style={styles.label}>Android notification permission</Text>
        <Text accessibilityLiveRegion="polite" style={styles.value}>
          {permission === 'granted'
            ? 'Allowed'
            : permission === 'denied'
              ? 'Denied'
              : permission === 'unavailable'
                ? 'Unavailable'
                : 'Not granted'}
        </Text>
        <Text style={styles.permissionHelp}>
          Account preference and device permission are separate. Both must be enabled for this
          device to receive pushes.
        </Text>
      </View>
      {permission !== 'granted' && (
        <Button
          label={
            permissionBusy
              ? 'Checking permission…'
              : permission === 'denied'
                ? 'Open Android notification settings'
                : 'Allow notifications on this device'
          }
          variant="outline"
          loading={permissionBusy}
          disabled={permissionBusy || loading || !savedForCustomer || !preference?.enabled}
          onPress={requestPermission}
        />
      )}
    </Card>
  );
}

// V1-CUSTOMER-08 — friendly, customer-facing labels for the product codes returned by
// GET /customers/me/limits. The backend intentionally returns only machine codes (never
// internal rule/profile/assignment ids); display text is a mobile-only concern.
const PRODUCT_LABELS: Record<string, string> = {
  WALLET_TRANSFER: 'Send to Wallet',
  CASH_TO_WALLET: 'Cash-In via Agent',
  WALLET_TO_CASH: 'Cash-Out via Agent',
  CASH_TO_CASH: 'Cash-to-Cash (Received)',
  CUSTOMER_FUNDING: 'Wallet Funding',
};

const PERIOD_LABELS: Record<string, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
};

function formatNaira(minor: string | number | null | undefined): string {
  if (minor === null || minor === undefined) return '—';
  const value = Number(minor) / 100;
  return `₦${value.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusStyle(status: string | undefined) {
  switch ((status || '').toUpperCase()) {
    case 'ACTIVE':
      return { color: theme.colors.feedback.success };
    case 'SUSPENDED':
    case 'CLOSED':
      return { color: theme.colors.feedback.error };
    case 'DRAFT':
      return { color: theme.colors.feedback.warning };
    default:
      return { color: theme.colors.neutral.charcoal };
  }
}

function kycStatusStyle(status: string | undefined) {
  switch ((status || '').toUpperCase()) {
    case 'APPROVED':
      return { color: theme.colors.feedback.success };
    case 'REJECTED':
      return { color: theme.colors.feedback.error };
    case 'PENDING':
      return { color: theme.colors.feedback.warning };
    default:
      return { color: theme.colors.neutral.slate };
  }
}

// ARENA 20 correction — customer screens never show raw internal codes.
function accountTypeLabel(type: string | undefined): string {
  const value = (type || '').toUpperCase();
  if (!value) return 'Unavailable';
  if (value === 'INDIVIDUAL') return 'Personal account';
  if (value === 'BUSINESS') return 'Business account';
  return value.charAt(0) + value.slice(1).toLowerCase();
}
function accountStatusLabel(status: string | undefined): string {
  const value = (status || '').toUpperCase();
  if (value === 'ACTIVE') return 'Active';
  if (value === 'SUSPENDED') return 'Suspended';
  if (value === 'PENDING') return 'In review';
  if (!value) return 'Unknown';
  return value.charAt(0) + value.slice(1).toLowerCase();
}
function verificationLevelLabel(level: string | undefined): string {
  if (!level) return 'Unavailable';
  return KYC_LEVEL_LABELS[level] ?? 'Unavailable';
}
function verificationStatusLabel(status: string | undefined): string {
  if (!status) return 'Unavailable';
  return KYC_STATUS_LABELS[status] ?? 'Unavailable';
}

/**
 * V1-CUSTOMER-02 — reads from the authenticated `GET /customers/me` and
 * `GET /customers/me/profile` routes instead of the legacy unauthenticated
 * `GET /customers/:id` route.
 *
 * V1-CUSTOMER-08 — status/KYC are rendered exactly as returned by the backend
 * (never computed or duplicated client-side; see Customer.status /
 * Customer.kycLevel / Customer.kycStatus, the single authoritative source —
 * ProfileScreen never re-derives these). The Transaction Limits section reads
 * GET /customers/me/limits, a read-only customer-safe projection of the
 * authoritative limit-catalog enforcement engine; it is purely informational
 * and never used to gate any action in this app.
 */
export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const { customerId, session, logout } = useAuthStore();
  const [identity, setIdentity] = useState<CustomerIdentity | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [limits, setLimits] = useState<LimitProductView[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const me = await ApiClient.get<CustomerIdentity>('/customers/me');
        setIdentity(me);
        try {
          const detail = await ApiClient.get<CustomerProfileDetail>('/customers/me/profile');
          setDisplayName(detail.profile?.displayName ?? null);
        } catch {
          // Profile detail is optional; identity alone is enough to render the screen.
        }
        try {
          const limitsResponse =
            await ApiClient.get<CustomerLimitsResponse>('/customers/me/limits');
          setLimits(limitsResponse.products ?? []);
        } catch {
          // Limits are informational only; their absence must never block the profile screen.
          setLimits(null);
        }
      } catch (err: any) {
        setError('Failed to load profile details.');
      } finally {
        setIsLoading(false);
      }
    };
    fetchProfile();
  }, []);

  if (isLoading) {
    return <LoadingState message="Fetching profile details..." />;
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* ARENA 20 (O15): the profile is taller than the viewport — scroll the content so
          the lower actions (Support, Log out) can never sit underneath the fixed footer. */}
      <ScrollView
        testID="profile-content"
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand} accessibilityRole="header" accessibilityLabel="Profile">
          <BrandWordmark />
        </View>
        <View style={styles.header}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(
                displayName
                  ?.trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part.charAt(0))
                  .join('') || 'M'
              ).toUpperCase()}
            </Text>
          </View>
          <Text style={styles.name}>{displayName || 'MonieNaija Customer'}</Text>
        </View>

        {identity?.kycStatus === 'APPROVED' ? (
          <View style={styles.verifiedBanner}>
            <Feather name="shield" size={18} color={theme.colors.board.green} />
            <View style={styles.verifiedCopy}>
              <Text style={styles.verifiedTitle}>Verified account</Text>
              <Text style={styles.verifiedBody}>Your identity is verified.</Text>
            </View>
          </View>
        ) : null}

        {/* Board 05 account menu — only rows with a real destination. */}
        <View style={styles.menuCard}>
          <Text style={styles.menuSection}>Account</Text>
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('KycStatus')}
            testID="profile-menu-verification"
          >
            <View style={styles.menuIcon}>
              <Feather name="shield" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Verification</Text>
            {identity?.kycStatus === 'APPROVED' ? (
              <View style={styles.menuChip}>
                <Text style={styles.menuChipText}>Verified</Text>
              </View>
            ) : null}
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
          <View style={styles.menuDivider} />
          {/* ARENA 20 — O24: saved-beneficiary management entry (v8 p13). */}
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('SavedBeneficiaries')}
            testID="profile-menu-beneficiaries"
          >
            <View style={styles.menuIcon}>
              <Feather name="users" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Saved beneficiaries</Text>
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
          <View style={styles.menuDivider} />
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('Statement')}
            testID="profile-menu-statement"
          >
            <View style={styles.menuIcon}>
              <Feather name="file-text" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Account statement</Text>
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
          <View style={styles.menuDivider} />
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('Security')}
            testID="profile-menu-security"
          >
            <View style={styles.menuIcon}>
              <Feather name="lock" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Security and fingerprint</Text>
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
          <View style={styles.menuDivider} />
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('Notifications')}
            testID="profile-menu-notifications"
          >
            <View style={styles.menuIcon}>
              <Feather name="bell" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Notifications</Text>
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
          <View style={styles.menuDivider} />
          <TouchableOpacity
            style={styles.menuRow}
            accessibilityRole="button"
            onPress={() => navigation.navigate('Support')}
            testID="profile-menu-help"
          >
            <View style={styles.menuIcon}>
              <Feather name="help-circle" size={16} color={theme.colors.board.green} />
            </View>
            <Text style={styles.menuLabel}>Help and support</Text>
            <Feather name="chevron-right" size={18} color={theme.colors.neutral.slate} />
          </TouchableOpacity>
        </View>

        {!PUSH_DISABLED && Platform.OS === 'android' && (
          <PushPreferencesCard
            key={`${customerId ?? 'signed-out'}:${session?.sessionId ?? 'no-session'}`}
            customerId={customerId ?? null}
          />
        )}

        {!!error && (
          <View style={styles.errorBanner} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        <Card variant="elevated" style={styles.detailsCard}>
          <Text style={styles.sectionTitle}>Account Information</Text>

          <View style={styles.row}>
            <Text style={styles.label}>Account type</Text>
            <Text style={styles.value}>{accountTypeLabel(identity?.type)}</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.label}>Account status</Text>
            <Text style={[styles.value, styles.statusBold, statusStyle(identity?.status)]}>
              {accountStatusLabel(identity?.status)}
            </Text>
          </View>

          {identity?.status === 'SUSPENDED' && (
            <View style={styles.restrictionBanner}>
              <Text style={styles.restrictionText}>
                Your account is suspended. Some actions may be unavailable. Please contact Support
                for help.
              </Text>
            </View>
          )}

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.label}>Verification level</Text>
            <Text style={styles.value}>{verificationLevelLabel(identity?.kycLevel)}</Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.label}>Verification status</Text>
            <Text style={[styles.value, styles.statusBold, kycStatusStyle(identity?.kycStatus)]}>
              {verificationStatusLabel(identity?.kycStatus)}
            </Text>
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <Text style={styles.label}>Registered on</Text>
            <Text style={styles.value}>
              {identity?.createdAt && !Number.isNaN(new Date(identity.createdAt).getTime())
                ? new Date(identity.createdAt).toLocaleDateString('en-NG')
                : 'Unavailable'}
            </Text>
          </View>
        </Card>

        {!!limits && limits.some((p) => p.configured) && (
          <Card variant="elevated" style={styles.detailsCard}>
            <Text style={styles.sectionTitle}>Transaction Limits</Text>
            {limits
              .filter((p) => p.configured)
              .map((p) => (
                <View key={`${p.product}-${p.direction}`} style={styles.limitBlock}>
                  <Text style={styles.limitProductLabel}>
                    {PRODUCT_LABELS[p.product] || p.product}
                  </Text>
                  {(p.perTransactionMinMinor || p.perTransactionMaxMinor) && (
                    <View style={styles.row}>
                      <Text style={styles.label}>Per transaction</Text>
                      <Text style={styles.value}>
                        {p.perTransactionMinMinor
                          ? `Min ${formatNaira(p.perTransactionMinMinor)} · `
                          : ''}
                        {p.perTransactionMaxMinor
                          ? `Max ${formatNaira(p.perTransactionMaxMinor)}`
                          : ''}
                      </Text>
                    </View>
                  )}
                  {p.windows
                    .filter((w) => w.kind === 'AMOUNT')
                    .map((w) => (
                      <View style={styles.row} key={w.dimension}>
                        <Text style={styles.label}>
                          {PERIOD_LABELS[w.period] || w.period} remaining
                        </Text>
                        <Text style={styles.value}>
                          {formatNaira(w.remainingMinor)} of {formatNaira(w.limitMinor)}
                        </Text>
                      </View>
                    ))}
                  {p.windows
                    .filter((w) => w.kind === 'COUNT')
                    .map((w) => (
                      <View style={styles.row} key={w.dimension}>
                        <Text style={styles.label}>
                          {PERIOD_LABELS[w.period] || w.period} transactions left
                        </Text>
                        <Text style={styles.value}>
                          {w.remainingCount} of {w.limitCount}
                        </Text>
                      </View>
                    ))}
                </View>
              ))}
            <Text style={styles.limitsFootnote}>
              Limits are set and enforced by MonieNaija and may change. Figures reflect your account
              as of now.
            </Text>
          </Card>
        )}

        <View style={styles.actionsGroup}>
          <Button
            label="Verification & limits"
            style={styles.actionBtn}
            variant="outline"
            onPress={() => navigation.navigate('KycStatus')}
          />
          <Button
            label="Transaction PIN"
            style={styles.actionBtn}
            variant="outline"
            onPress={() => navigation.navigate('TransactionPin')}
          />
          <Button
            label="Notifications"
            style={styles.actionBtn}
            variant="outline"
            onPress={() => navigation.navigate('Notifications')}
          />
          <Button
            label="Support"
            style={styles.actionBtn}
            variant="outline"
            onPress={() => navigation.navigate('Support')}
          />
        </View>

        <Button
          label="Log Out of Session"
          style={styles.logoutBtn}
          variant="outline"
          onPress={logout}
        />
      </ScrollView>
      <TabBar active="Profile" />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  verifiedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.board.cream,
    borderRadius: 12,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  verifiedCopy: { flex: 1 },
  verifiedTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  verifiedBody: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.orange,
    marginTop: 2,
  },
  menuCard: {
    backgroundColor: theme.colors.surface.white,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 16,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: 2,
  },
  menuSection: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.slate,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: theme.spacing.xs,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    minHeight: 48,
  },
  menuIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: theme.colors.board.tileMint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuLabel: {
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.board.ink,
  },
  menuChip: {
    backgroundColor: theme.colors.board.pill,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  menuChipText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.pillInk,
  },
  menuDivider: {
    height: 1,
    backgroundColor: theme.colors.board.hairline,
    marginVertical: theme.spacing.xs,
  },
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  content: {
    flexGrow: 1,
    padding: theme.spacing.xl,
  },
  brand: { marginBottom: theme.spacing.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.board.mintSoft,
    borderRadius: 14,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    gap: theme.spacing.md,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: theme.colors.board.mintChip,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.greenDeep,
  },
  name: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
    marginBottom: theme.spacing.xxs,
    flexShrink: 1,
  },
  phone: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  detailsCard: {
    width: '100%',
    marginBottom: theme.spacing.xl,
  },
  preferenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
  },
  preferenceCopy: { flex: 1 },
  preferenceError: { color: theme.colors.feedback.error, marginTop: theme.spacing.sm },
  permissionHelp: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.xs,
    marginTop: theme.spacing.xs,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
    marginBottom: theme.spacing.md,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
  },
  label: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  value: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    color: theme.colors.neutral.charcoal,
  },
  statusBold: {
    fontWeight: theme.typography.weights.bold,
  },
  restrictionBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.sm,
    borderRadius: 8,
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.xs,
  },
  restrictionText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
  limitBlock: {
    marginBottom: theme.spacing.sm,
  },
  limitProductLabel: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
    marginTop: theme.spacing.xs,
    marginBottom: theme.spacing.xxs,
  },
  limitsFootnote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    marginTop: theme.spacing.xs,
  },
  divider: {
    height: 1,
    backgroundColor: theme.colors.neutral.lightGray,
    marginVertical: theme.spacing.xs,
  },
  actionsGroup: {
    width: '100%',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },
  actionBtn: {
    width: '100%',
  },
  logoutBtn: {
    width: '100%',
    borderColor: theme.colors.feedback.error,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    width: '100%',
    marginBottom: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.xs,
  },
});
