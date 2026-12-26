import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../theme';
import { AgentTabBar } from '../../components/AgentTabBar';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { MenuRow, PersonCard, plainNumber, statusWord } from '../../components/Kit';
import { toPressHandler } from '../../utils/press-handler';
import {
  describeApiError,
  getAgentProfile,
  getAgentTransactionPinStatus,
} from '../../services/agent-api';
import { useAuthStore } from '../../store/auth-store';
import type { RootStackParamList } from '../../navigation/types';

const { brand } = theme;

/** Agent account (A062/A063): who the agent is, five places to go, and sign out. */
export const AccountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { agentId, logout, isLoading: isLoggingOut } = useAuthStore();

  const profileQuery = useQuery({
    queryKey: ['agent-profile', agentId],
    queryFn: getAgentProfile,
    enabled: !!agentId,
    staleTime: 30_000,
  });
  const pinStatusQuery = useQuery({
    queryKey: ['agent-transaction-pin-status', agentId],
    queryFn: getAgentTransactionPinStatus,
    enabled: !!agentId,
    staleTime: 10_000,
  });

  const profile = profileQuery.data;
  const number = plainNumber(profile?.reference);
  const pin = pinStatusQuery.data?.status;

  return (
    <View style={styles.screen}>
      <ScrollView
        testID="account-scroll"
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={profileQuery.isRefetching || pinStatusQuery.isRefetching}
            onRefresh={() => {
              void profileQuery.refetch();
              void pinStatusQuery.refetch();
            }}
          />
        }
      >
        {profileQuery.isLoading ? (
          <Text style={styles.muted} testID="account-profile-loading">
            Loading your account…
          </Text>
        ) : profileQuery.isError ? (
          <Card>
            <Text style={styles.errorText} testID="account-profile-error">
              {describeApiError(profileQuery.error)}
            </Text>
            <Button
              label="Try again"
              variant="outline"
              onPress={() => void profileQuery.refetch()}
              testID="account-profile-retry"
            />
          </Card>
        ) : (
          <PersonCard name={profile?.name || `Agent ${number}`} testID="account-profile-card">
            <Text style={styles.detail}>
              Agent <Text selectable testID="account-reference">{number}</Text>
              {' · '}
              <Text testID="account-status">{statusWord(profile?.status)}</Text>
            </Text>
            {!!profile?.agentClass && (
              <Text style={styles.detail} testID="account-class">
                {profile.agentClass.name}
              </Text>
            )}
          </PersonCard>
        )}

        <Card style={styles.menu} testID="account-support-card">
          <View testID="account-pin-card">
            <MenuRow
              first
              icon="shield"
              title="Transaction PIN"
              label="Transaction PIN"
              detail="Set or change your 4-digit PIN"
              onPress={() => navigation.navigate('TransactionPinManage')}
              testID="nav-transaction-pin"
            >
              {pinStatusQuery.isError ? (
                <Text style={styles.muted} testID="account-pin-error">
                  Not loaded
                </Text>
              ) : !!pin && (
                <Text
                  style={[styles.pill, pin !== 'ACTIVE' && styles.pillWait]}
                  testID="account-pin-status"
                >
                  {pin === 'NOT_SET' ? 'Not set' : statusWord(pin)}
                </Text>
              )}
            </MenuRow>
          </View>
          <MenuRow
            icon="user"
            title="Contact details"
            detail="Your phone and receiving number"
            onPress={() => navigation.navigate('AccountContactDetails')}
            testID="account-section-contact"
          />
          <MenuRow
            icon="credit-card"
            title="Services & limits"
            detail="What you can do, and how much"
            onPress={() => navigation.navigate('AccountServicesLimits')}
            testID="account-section-services"
          />
          <MenuRow
            icon="map-pin"
            title="Outlets & terminals"
            detail="Your shops and POS machines"
            onPress={() => navigation.navigate('AccountOutletsTerminals')}
            testID="account-section-network"
          />
          <MenuRow
            icon="headphones"
            title="Contact support"
            detail="We’re here to help"
            onPress={() => navigation.navigate('Support')}
            testID="nav-support"
          />
        </Card>

        <Button
          loading={isLoggingOut}
          label="Sign out"
          size="large"
          variant="outline"
          onPress={toPressHandler(logout)}
          testID="account-logout"
        />
      </ScrollView>

      <AgentTabBar active="Account" onNavigate={(key) => navigation.navigate(key)} />
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    gap: theme.spacing.lg,
    backgroundColor: brand.surface.page,
  },
  menu: { paddingVertical: theme.spacing.xs },
  detail: { marginTop: 2, fontSize: theme.typography.sizes.xs, color: brand.ink.body },
  pill: {
    overflow: 'hidden',
    borderRadius: theme.radius.pill,
    backgroundColor: brand.wash.mint,
    color: brand.green.dark,
    paddingVertical: 4,
    paddingHorizontal: theme.spacing.md,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
  },
  pillWait: { backgroundColor: brand.wash.cream, color: brand.alert.amberInk },
  muted: { fontSize: theme.typography.sizes.sm, color: brand.ink.muted },
  errorText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
    marginBottom: theme.spacing.sm,
  },
});
