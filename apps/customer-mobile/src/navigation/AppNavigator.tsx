import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { theme } from '../theme';
import { RootStackParamList } from './types';
import { useAuthStore } from '../store/auth-store';

// Import Screens
import { SplashScreen } from '../screens/unauthenticated/SplashScreen';
import { WelcomeScreen } from '../screens/unauthenticated/WelcomeScreen';
import { LoginScreen } from '../screens/unauthenticated/LoginScreen';
import { RegistrationScreen } from '../screens/unauthenticated/RegistrationScreen';
import { CredentialRecoveryScreen } from '../screens/unauthenticated/CredentialRecoveryScreen';
import { CredentialRotationScreen } from '../screens/unauthenticated/CredentialRotationScreen';

import { HomeScreen } from '../screens/authenticated/HomeScreen';
import { CardsScreen } from '../screens/authenticated/CardsScreen';
import { QuotedSendMoneyScreen as SendMoneyScreen } from '../screens/authenticated/QuotedSendMoneyScreen';
import { TransactionsScreen } from '../screens/authenticated/TransactionsScreen';
import { ProfileScreen } from '../screens/authenticated/ProfileScreen';
import { TransactionPinScreen } from '../screens/authenticated/TransactionPinScreen';
import { SupportScreen } from '../screens/authenticated/SupportScreen';
import { CreateSupportTicketScreen } from '../screens/authenticated/CreateSupportTicketScreen';
import { SupportTicketDetailScreen } from '../screens/authenticated/SupportTicketDetailScreen';
import { TransactionDetailScreen } from '../screens/authenticated/TransactionDetailScreen';
import { TransactionReceiptScreen } from '../screens/authenticated/TransactionReceiptScreen';
import { KycStatusScreen } from '../screens/authenticated/KycStatusScreen';
import { AddMoneyScreen } from '../screens/authenticated/AddMoneyScreen';
import { TransferStatusScreen } from '../screens/authenticated/TransferStatusScreen';
import { BankWithdrawalScreen } from '../screens/authenticated/BankWithdrawalScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

export const AppNavigator: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuthStore();

  if (isLoading) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Splash" component={SplashScreen} />
      </Stack.Navigator>
    );
  }

  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: {
          backgroundColor: theme.colors.neutral.white,
        },
        headerTintColor: theme.colors.board.ink,
        headerTitleStyle: {
          fontWeight: theme.typography.weights.bold,
          color: theme.colors.board.ink,
        },
        headerTitleAlign: 'left',
        contentStyle: {
          backgroundColor: theme.colors.neutral.white,
        },
      }}
    >
      {!isAuthenticated ? (
        // Unauthenticated Stack
        <>
          <Stack.Screen name="Welcome" component={WelcomeScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Login" component={LoginScreen} options={{ title: 'Log In' }} />
          <Stack.Screen
            name="Registration"
            component={RegistrationScreen}
            options={{ title: 'Create Wallet' }}
          />
          <Stack.Screen
            name="CredentialRecovery"
            component={CredentialRecoveryScreen}
            options={{ title: 'Account Recovery' }}
          />
          <Stack.Screen
            name="CredentialRotation"
            component={CredentialRotationScreen}
            options={{ title: 'Change Password' }}
          />
        </>
      ) : (
        // Authenticated Stack
        <>
          <Stack.Screen name="Home" component={HomeScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Cards" component={CardsScreen} options={{ title: 'Cards' }} />
          <Stack.Screen
            name="SendMoney"
            component={SendMoneyScreen}
            options={{ title: 'Send Money' }}
          />
          <Stack.Screen
            name="Transactions"
            component={TransactionsScreen}
            options={{ title: 'Transaction history', headerTitleAlign: 'center' }}
          />
          <Stack.Screen
            name="TransactionDetail"
            component={TransactionDetailScreen}
            options={{ title: 'Transaction details', headerTitleAlign: 'center' }}
          />
          <Stack.Screen
            name="TransactionReceipt"
            component={TransactionReceiptScreen}
            options={{ title: 'Receipt', headerTitleAlign: 'center' }}
          />
          <Stack.Screen
            name="KycStatus"
            component={KycStatusScreen}
            options={{ title: 'Verification' }}
          />
          <Stack.Screen
            name="AddMoney"
            component={AddMoneyScreen}
            options={{ title: 'Add Money' }}
          />
          <Stack.Screen
            name="BankWithdrawal"
            component={BankWithdrawalScreen}
            options={{ title: 'Withdraw to Bank' }}
          />
          <Stack.Screen
            name="TransferStatus"
            component={TransferStatusScreen}
            options={{ title: 'Transfer status' }}
          />
          <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
          <Stack.Screen
            name="TransactionPin"
            component={TransactionPinScreen}
            options={{ title: 'Transaction PIN' }}
          />
          <Stack.Screen name="Support" component={SupportScreen} options={{ title: 'Support' }} />
          <Stack.Screen
            name="CreateSupportTicket"
            component={CreateSupportTicketScreen}
            options={{ title: 'New Ticket' }}
          />
          <Stack.Screen
            name="SupportTicketDetail"
            component={SupportTicketDetailScreen}
            options={{ title: 'Ticket' }}
          />
        </>
      )}
    </Stack.Navigator>
  );
};
export default AppNavigator;
