import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { theme } from '../theme';

const { brand } = theme;
import type { RootStackParamList } from './types';
import { useAuthStore } from '../store/auth-store';

import { SplashScreen } from '../screens/unauthenticated/SplashScreen';
import { LoginScreen } from '../screens/unauthenticated/LoginScreen';
import { RotateCredentialScreen } from '../screens/unauthenticated/RotateCredentialScreen';

import { HomeScreen } from '../screens/authenticated/HomeScreen';
import { QuotedSendMoneyScreen } from '../screens/authenticated/QuotedSendMoneyScreen';
import { AccountScreen } from '../screens/authenticated/AccountScreen';
import { ContactDetailsScreen } from '../screens/authenticated/account/ContactDetailsScreen';
import { ServicesLimitsScreen } from '../screens/authenticated/account/ServicesLimitsScreen';
import { OutletsTerminalsScreen } from '../screens/authenticated/account/OutletsTerminalsScreen';
import { FundingAccountScreen } from '../screens/authenticated/FundingAccountScreen';
import { TransactionsScreen } from '../screens/authenticated/TransactionsScreen';
import { TransactionReceiptScreen } from '../screens/authenticated/TransactionReceiptScreen';
import { TransactionPinManageScreen } from '../screens/authenticated/pin/TransactionPinManageScreen';
import { SetTransactionPinScreen } from '../screens/authenticated/pin/SetTransactionPinScreen';
import { SupportScreen } from '../screens/authenticated/support/SupportScreen';
import { CreateSupportTicketScreen } from '../screens/authenticated/support/CreateSupportTicketScreen';
import { SupportTicketDetailScreen } from '../screens/authenticated/support/SupportTicketDetailScreen';
import { CashToWalletRecipientScreen } from '../screens/authenticated/cash-in/CashToWalletRecipientScreen';
import { CashToWalletAmountScreen } from '../screens/authenticated/cash-in/CashToWalletAmountScreen';
import { CashToWalletConfirmScreen } from '../screens/authenticated/cash-in/CashToWalletConfirmScreen';
import { CashToWalletSuccessScreen } from '../screens/authenticated/cash-in/CashToWalletSuccessScreen';
import { CashToCashRecipientScreen } from '../screens/authenticated/cash-to-cash/CashToCashRecipientScreen';
import { CashToCashAmountScreen } from '../screens/authenticated/cash-to-cash/CashToCashAmountScreen';
import { CashToCashConfirmScreen } from '../screens/authenticated/cash-to-cash/CashToCashConfirmScreen';
import { CashToCashSuccessScreen } from '../screens/authenticated/cash-to-cash/CashToCashSuccessScreen';
import { CashToCashClaimRecipientScreen } from '../screens/authenticated/cash-to-cash/CashToCashClaimRecipientScreen';
import { CashToCashClaimConfirmScreen } from '../screens/authenticated/cash-to-cash/CashToCashClaimConfirmScreen';
import { CashToCashClaimSuccessScreen } from '../screens/authenticated/cash-to-cash/CashToCashClaimSuccessScreen';
import { WalletToCashRecipientScreen } from '../screens/authenticated/cash-out/WalletToCashRecipientScreen';
import { AgentBankWithdrawalScreen } from '../screens/authenticated/BankWithdrawalScreen';
import { WalletToCashAmountScreen } from '../screens/authenticated/cash-out/WalletToCashAmountScreen';
import { WalletToCashConfirmScreen } from '../screens/authenticated/cash-out/WalletToCashConfirmScreen';
import { WalletToCashSuccessScreen } from '../screens/authenticated/cash-out/WalletToCashSuccessScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

/**
 * Foundation navigation (spec §8):
 *  - loading session restore → Splash
 *  - pending mandatory credential rotation → RotateCredential ONLY
 *  - unauthenticated → Login
 *  - authenticated → Home + Account + Support + Transactions/History + PIN Management + Cash→Wallet + Cash→Cash + Wallet→Cash + Cash→Cash Claim
 */

/**
 * Tab-root header options.
 *
 * Home, History, Support and Account are top-level destinations reached from `AgentTabBar`, not
 * screens pushed on top of one another. React Navigation renders a back chevron for any screen that
 * has a previous entry, so arriving at Support from Home drew a back arrow that visually offered
 * "return to Home" while the tab bar was already the way back. Removing the leading affordance is
 * what makes the four roots read as siblings; pushed screens (receipts, cash flows) keep theirs.
 */
const TAB_ROOT_OPTIONS = { headerLeft: () => null, headerBackVisible: false } as const;

export const AppNavigator: React.FC = () => {
  const { isAuthenticated, isLoading, pendingRotation } = useAuthStore();

  if (isLoading) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Splash" component={SplashScreen} />
      </Stack.Navigator>
    );
  }

  return (
    <Stack.Navigator
      /**
       * Approved page chrome, applied once for every stacked screen.
       *
       * The old configuration drew a filled forest-green bar with white type on a cool-grey
       * page. The approved Customer App language is the inverse: a white bar on an off-white
       * page, a hairline rule under the bar, ink-coloured centred title, and an ink-tinted back
       * chevron. Setting it here keeps all ~20 stacked screens consistent and means a new screen
       * inherits the design instead of having to remember it.
       *
       * AGENT BEHAVIOUR IS UNCHANGED — only colours, the hairline and the title alignment differ.
       * Per-screen titles and the `headerBackVisible: false` terminal steps are untouched.
       */
      screenOptions={{
        headerStyle: { backgroundColor: brand.surface.page },
        headerTintColor: brand.ink.strong,
        headerShadowVisible: true,
        headerTitleAlign: 'center',
        headerTitleStyle: {
          fontWeight: theme.typography.weights.bold,
          fontSize: theme.typography.sizes.md,
          color: brand.ink.strong,
        },
        headerBackTitleVisible: false,
        contentStyle: { backgroundColor: brand.surface.page },
      }}
    >
      {pendingRotation ? (
        <Stack.Screen
          name="RotateCredential"
          component={RotateCredentialScreen}
          // The contract renames this surface: the Agent sets a six-digit PASSCODE, not a password.
          // The header was the one place still saying "password" after the screens were rewritten.
          options={{ title: 'Choose your passcode', headerBackVisible: false }}
        />
      ) : !isAuthenticated ? (
        <Stack.Screen
          name="Login"
          component={LoginScreen}
          options={{ title: 'Agent Log In', headerShown: false }}
        />
      ) : (
        <>
          <Stack.Screen
            name="Home"
            component={HomeScreen}
            // The approved Home board carries its own brand bar (wordmark + Help), so the native
            // stack header is suppressed to avoid a second, conflicting title bar.
            options={{ headerShown: false }}
          />
          <Stack.Screen
            name="SendMoney"
            component={QuotedSendMoneyScreen}
            options={{ title: 'Send Money' }}
          />
          <Stack.Screen
            name="Account"
            component={AccountScreen}
            options={{ title: 'Agent Account', ...TAB_ROOT_OPTIONS }}
          />
          {/*
            A081–A083: approved Account sub-screens. Registered as ordinary pushed screens inside
            the authenticated stack, so they inherit the existing session guard and the same
            permissions — navigation grants nothing.
          */}
          <Stack.Screen
            name="AccountContactDetails"
            component={ContactDetailsScreen}
            options={{ title: 'Contact details' }}
          />
          <Stack.Screen
            name="AccountServicesLimits"
            component={ServicesLimitsScreen}
            options={{ title: 'Services & limits' }}
          />
          <Stack.Screen
            name="AccountOutletsTerminals"
            component={OutletsTerminalsScreen}
            options={{ title: 'Outlets & terminals' }}
          />
          <Stack.Screen
            name="FundingAccount"
            component={FundingAccountScreen}
            options={{ title: 'Funding account' }}
          />
          <Stack.Screen
            name="Support"
            component={SupportScreen}
            options={{ title: 'Agent Support', ...TAB_ROOT_OPTIONS }}
          />
          <Stack.Screen
            name="CreateSupportTicket"
            component={CreateSupportTicketScreen}
            options={{ title: 'New Support Request' }}
          />
          <Stack.Screen
            name="SupportTicketDetail"
            component={SupportTicketDetailScreen}
            options={{ title: 'Support Request' }}
          />
          <Stack.Screen
            name="TransactionPinManage"
            component={TransactionPinManageScreen}
            options={{ title: 'Transaction PIN' }}
          />
          <Stack.Screen
            name="SetTransactionPin"
            component={SetTransactionPinScreen}
            options={({ route }) => ({
              title: route.params?.mode === 'ROTATE' ? 'Change PIN' : 'Set PIN',
            })}
          />
          <Stack.Screen
            name="Transactions"
            component={TransactionsScreen}
            options={{ title: 'Transaction History' }}
          />
          {/* `Transactions` keeps its back arrow: it is reached by deep-linking from Home. */}
          <Stack.Screen
            name="History"
            component={TransactionsScreen}
            options={{ title: 'Transaction History', ...TAB_ROOT_OPTIONS }}
          />
          <Stack.Screen
            name="TransactionReceipt"
            component={TransactionReceiptScreen}
            options={{ title: 'Transaction Receipt' }}
          />
          <Stack.Screen
            name="CashToWallet"
            component={CashToWalletRecipientScreen}
            options={{ title: 'Cash→Wallet' }}
          />
          <Stack.Screen
            name="CashToWalletAmount"
            component={CashToWalletAmountScreen}
            options={{ title: 'Amount' }}
          />
          <Stack.Screen
            name="CashToWalletConfirm"
            component={CashToWalletConfirmScreen}
            options={{ title: 'Confirm & Authorize', headerBackVisible: false }}
          />
          <Stack.Screen
            name="CashToWalletSuccess"
            component={CashToWalletSuccessScreen}
            options={{ title: 'Cash→Wallet Complete', headerBackVisible: false }}
          />
          <Stack.Screen
            name="CashToCash"
            component={CashToCashRecipientScreen}
            options={{ title: 'Cash→Cash' }}
          />
          <Stack.Screen
            name="CashToCashAmount"
            component={CashToCashAmountScreen}
            options={{ title: 'Amount' }}
          />
          <Stack.Screen
            name="CashToCashConfirm"
            component={CashToCashConfirmScreen}
            options={{ title: 'Confirm & Authorize', headerBackVisible: false }}
          />
          <Stack.Screen
            name="CashToCashSuccess"
            component={CashToCashSuccessScreen}
            options={{ title: 'Cash→Cash Complete', headerBackVisible: false }}
          />
          <Stack.Screen
            name="CashToCashClaim"
            component={CashToCashClaimRecipientScreen}
            options={{ title: 'Cash→Cash Claim' }}
          />
          <Stack.Screen
            name="CashToCashClaimConfirm"
            component={CashToCashClaimConfirmScreen}
            options={{ title: 'Confirm Claim', headerBackVisible: false }}
          />
          <Stack.Screen
            name="CashToCashClaimSuccess"
            component={CashToCashClaimSuccessScreen}
            options={{ title: 'Claim Complete', headerBackVisible: false }}
          />
          <Stack.Screen
            name="WalletToCash"
            component={WalletToCashRecipientScreen}
            options={{ title: 'Wallet→Cash' }}
          />
          <Stack.Screen
            name="WalletToCashAmount"
            component={WalletToCashAmountScreen}
            options={{ title: 'Amount' }}
          />
          <Stack.Screen
            name="WalletToCashConfirm"
            component={WalletToCashConfirmScreen}
            options={{ title: 'Confirm & Authorize', headerBackVisible: false }}
          />
          <Stack.Screen
            name="WalletToCashSuccess"
            component={WalletToCashSuccessScreen}
            options={{ title: 'Cash-out Complete', headerBackVisible: false }}
          />
          <Stack.Screen
            name="BankWithdrawal"
            component={AgentBankWithdrawalScreen}
            options={{ title: 'Withdraw to bank' }}
          />
        </>
      )}
    </Stack.Navigator>
  );
};

export default AppNavigator;
