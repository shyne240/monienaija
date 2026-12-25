import React from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { theme } from '../theme';
import { RootStackParamList } from './types';
import { useAuthStore } from '../store/auth-store';

// Import Screens
import { SplashScreen } from '../screens/unauthenticated/SplashScreen';
import { WelcomeScreen } from '../screens/unauthenticated/WelcomeScreen';
import { LoginScreen } from '../screens/unauthenticated/LoginScreen';
import { BlockAccountScreen } from '../screens/unauthenticated/BlockAccountScreen';
import { RegistrationScreen } from '../screens/unauthenticated/RegistrationScreen';
import { CredentialRecoveryScreen } from '../screens/unauthenticated/CredentialRecoveryScreen';
import { CredentialRotationScreen } from '../screens/unauthenticated/CredentialRotationScreen';

import { HomeScreen } from '../screens/authenticated/HomeScreen';
import { CardsScreen } from '../screens/authenticated/CardsScreen';
import { QuotedSendMoneyScreen as SendMoneyScreen } from '../screens/authenticated/QuotedSendMoneyScreen';
import { TransferChooserScreen } from '../screens/authenticated/TransferChooserScreen';
import { BankTransferScreen } from '../screens/authenticated/BankTransferScreen';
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
import { SavedBeneficiariesScreen } from '../screens/authenticated/SavedBeneficiariesScreen';
import { NewScheduledTransferScreen } from '../screens/authenticated/NewScheduledTransferScreen';
import { ScheduledTransfersScreen } from '../screens/authenticated/ScheduledTransfersScreen';
import { ReceiveMoneyScreen } from '../screens/authenticated/ReceiveMoneyScreen';
import { ScanCodeScreen } from '../screens/authenticated/ScanCodeScreen';
import { SecurityScreen } from '../screens/authenticated/SecurityScreen';
import { StatementScreen } from '../screens/authenticated/StatementScreen';
import { NotificationsScreen } from '../screens/authenticated/NotificationsScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

export const AppNavigator: React.FC = () => {
  const { isAuthenticated, isHydrating } = useAuthStore();
  // Android draws behind the status bar and, on newer versions, the system navigation. React
  // Native's own SafeAreaView ignores both there, so every screen is inset once, here. Screens
  // with the native header are already below the status bar; the others need the top inset too.
  const insets = React.useContext(SafeAreaInsetsContext) ?? {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  };
  const contentStyle = {
    backgroundColor: theme.colors.neutral.white,
    paddingLeft: insets.left,
    paddingRight: insets.right,
    paddingBottom: insets.bottom,
  };
  const headerless = {
    headerShown: false,
    contentStyle: { ...contentStyle, paddingTop: insets.top },
  };

  // Splash only while the initial session restore runs. A session operation's
  // `isLoading` must NOT remount the navigator: the sign-in screen has to stay mounted
  // to render its own attempt outcome (N40 connection-unavailable, N10 sign-in error).
  if (isHydrating) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Splash" component={SplashScreen} />
      </Stack.Navigator>
    );
  }

  return (
    <Stack.Navigator
      screenOptions={{
        // Approved v8 header pattern (pp.5-73): green back arrow, centred bold
        // title, no shadow. Welcome/Home/Profile/Splash opt out below; Login,
        // Registration and CredentialRecovery start back-only (title '') and
        // set their step titles dynamically, matching pp.5-8.
        headerStyle: {
          backgroundColor: theme.colors.neutral.white,
        },
        headerTintColor: theme.colors.board.green,
        headerTitleStyle: {
          fontSize: 15,
          fontWeight: theme.typography.weights.bold,
          color: theme.colors.board.ink,
        },
        headerTitleAlign: 'center',
        headerShadowVisible: false,
        headerBackTitle: '',
        contentStyle,
      }}
    >
      {!isAuthenticated ? (
        // Unauthenticated Stack
        <>
          <Stack.Screen name="Welcome" component={WelcomeScreen} options={headerless} />
          <Stack.Screen name="Login" component={LoginScreen} options={{ title: '' }} />
          <Stack.Screen
            name="BlockAccount"
            component={BlockAccountScreen}
            options={{ title: '' }}
          />
          <Stack.Screen
            name="Registration"
            component={RegistrationScreen}
            options={{ title: '' }}
          />
          <Stack.Screen
            name="CredentialRecovery"
            component={CredentialRecoveryScreen}
            options={{ title: '' }}
          />
          <Stack.Screen
            name="CredentialRotation"
            component={CredentialRotationScreen}
            options={{ title: 'Set login passcode' }}
          />
        </>
      ) : (
        // Authenticated Stack
        <>
          <Stack.Screen name="Home" component={HomeScreen} options={headerless} />
          <Stack.Screen name="Cards" component={CardsScreen} options={{ title: 'Cards' }} />
          <Stack.Screen
            name="SendMoney"
            component={SendMoneyScreen}
            options={{ title: 'To MonieNaija' }}
          />
          <Stack.Screen
            name="TransferChooser"
            component={TransferChooserScreen}
            options={{ title: 'Transfer' }}
          />
          <Stack.Screen
            name="BankTransfer"
            component={BankTransferScreen}
            options={{ title: 'To Banks' }}
          />
          <Stack.Screen
            name="SavedBeneficiaries"
            component={SavedBeneficiariesScreen}
            options={{ title: 'Saved beneficiaries' }}
          />
          <Stack.Screen
            name="Transactions"
            component={TransactionsScreen}
            options={{ title: 'Transaction history' }}
          />
          <Stack.Screen
            name="TransactionDetail"
            component={TransactionDetailScreen}
            options={{ title: 'Transaction details' }}
          />
          <Stack.Screen
            name="TransactionReceipt"
            component={TransactionReceiptScreen}
            options={{ title: 'Receipt' }}
          />
          <Stack.Screen
            name="KycStatus"
            component={KycStatusScreen}
            options={{ title: 'Verify identity' }}
          />
          <Stack.Screen
            name="AddMoney"
            component={AddMoneyScreen}
            options={{ title: 'Add money' }}
          />
          <Stack.Screen
            name="BankWithdrawal"
            component={BankWithdrawalScreen}
            options={{ title: 'To Banks' }}
          />
          <Stack.Screen
            name="TransferStatus"
            component={TransferStatusScreen}
            options={{ title: 'Transfer status' }}
          />
          <Stack.Screen
            name="ScheduledTransfers"
            component={ScheduledTransfersScreen}
            options={{ title: 'Scheduled transfers' }}
          />
          <Stack.Screen
            name="NewScheduledTransfer"
            component={NewScheduledTransferScreen}
            options={{ title: 'New schedule' }}
          />
          <Stack.Screen
            name="ReceiveMoney"
            component={ReceiveMoneyScreen}
            options={{ title: 'Receive money' }}
          />
          <Stack.Screen
            name="ScanCode"
            component={ScanCodeScreen}
            options={{ title: 'Scan code' }}
          />
          <Stack.Screen
            name="Statement"
            component={StatementScreen}
            options={{ title: 'Account statement' }}
          />
          <Stack.Screen
            name="Security"
            component={SecurityScreen}
            options={{ title: 'Security' }}
          />
          <Stack.Screen name="Profile" component={ProfileScreen} options={headerless} />
          <Stack.Screen
            name="TransactionPin"
            component={TransactionPinScreen}
            options={{ title: 'Transaction PIN' }}
          />
          <Stack.Screen
            name="Support"
            component={SupportScreen}
            options={{ title: 'Help and support' }}
          />
          <Stack.Screen
            name="CreateSupportTicket"
            component={CreateSupportTicketScreen}
            options={{ title: 'Report a problem' }}
          />
          <Stack.Screen
            name="SupportTicketDetail"
            component={SupportTicketDetailScreen}
            options={{ title: 'Case details' }}
          />
          <Stack.Screen
            name="Notifications"
            component={NotificationsScreen}
            options={{ title: 'Notifications' }}
          />
        </>
      )}
    </Stack.Navigator>
  );
};
export default AppNavigator;
