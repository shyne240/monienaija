/**
 * Arena20 isolated browser evidence entry, never imported by the application entry point.
 * It mounts the real screen with a fictional local session/recovery record so the harness can
 * render otherwise unreachable status states without any real confirmation or provider call.
 * The accompanying harness intercepts all API requests and denies external traffic.
 */
import React from 'react';
import { Button, View } from 'react-native';
import { registerRootComponent } from 'expo';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TransferStatusScreen } from './src/screens/authenticated/TransferStatusScreen';
import { QuotedSendMoneyScreen } from './src/screens/authenticated/QuotedSendMoneyScreen';
import { useAuthStore } from './src/store/auth-store';
import { theme } from './src/theme';
import type { RootStackParamList } from './src/navigation/types';

const state = new URLSearchParams(window.location.search).get('state');
if (!['O11', 'O22', 'N19', 'N20', 'N21', 'N22'].includes(state ?? '')) {
  throw new Error('Explicit local fixture state required');
}
const session = {
  accessToken: 'fixture-only',
  sessionId: 'fixture-session',
  customerId: 'fixture-owner',
  audience: 'customer-api',
  expiresAt: '2099-01-01T00:00:00Z',
};
useAuthStore.setState({
  isAuthenticated: true,
  isHydrating: false,
  isLoading: false,
  session,
  customerId: session.customerId,
});
if (state === 'N19' || state === 'N20' || state === 'N21' || state === 'N22') {
  localStorage.setItem(
    'p2p.confirm.fixture-owner',
    JSON.stringify({
      ownerId: 'fixture-owner',
      key: 'fixture-original-confirmation-key',
      quote: {
        quoteId: 'fixture-quote',
        sourceWalletId: 'fixture-source',
        destinationWalletId: 'fixture-destination',
        recipientType: 'CUSTOMER',
        recipientId: 'fixture-recipient',
        amountMinor: '500000',
        feeMinor: '0',
        vatMinor: '0',
        totalDebitMinor: '500000',
        currency: 'NGN',
        expiresAt: '2099-01-01T00:00:00Z',
        status: 'ACTIVE',
      },
      recipient: {
        ownerType: 'CUSTOMER',
        ownerId: 'fixture-recipient',
        walletId: 'fixture-destination',
        receivingNumber: '0000000001',
        display: 'Sample Recipient',
        status: 'ACTIVE',
      },
    }),
  );
}
const Stack = createNativeStackNavigator<RootStackParamList>();
function FixtureApp() {
  const selected = state === 'O11' || state === 'O22' ? 'TransferStatus' : 'SendMoney';
  const HomeFixture = ({ navigation }: any) => (
    <View>
      <Button
        title="Open fixture transfer"
        onPress={() =>
          selected === 'TransferStatus'
            ? navigation.navigate('TransferStatus', { operationReference: 'fixture-reference' })
            : navigation.navigate('SendMoney')
        }
      />
    </View>
  );
  return (
    <SafeAreaProvider>
      <NavigationContainer>
        <Stack.Navigator initialRouteName="Home">
          <Stack.Screen name="Home" component={HomeFixture} options={{ title: 'Fixture home' }} />
          <Stack.Screen
            name="TransferStatus"
            component={TransferStatusScreen}
            initialParams={{ operationReference: 'fixture-reference' }}
            options={{ title: 'Transfer status' }}
          />
          <Stack.Screen
            name="SendMoney"
            component={QuotedSendMoneyScreen}
            options={{
              title: 'To MonieNaija',
              headerTitleAlign: 'center',
              headerTintColor: theme.colors.board.green,
              headerTitleStyle: { color: theme.colors.board.ink },
              headerShadowVisible: false,
            }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
registerRootComponent(FixtureApp);
