# Agent App audit resumption — provisional source inventory

Source revision: c9163c603f7ebfcd9558bc49271e0a9228b9d183. This is a static file/route census, NOT a reachability or acceptance matrix. Before/after screenshots, intended-role paths, backend persistence, refusal, recovery, loading, empty and success states and native acceptance remain unverified in this pass. Route conditions may limit reachability.

Earlier independent inventory `.review/agent-app-handoff-354a0459/INVENTORY.md` covers 95 states at 354a0459aac4c64b528fc98950901ad392dbed95: 69 integrated browser captures, 12 fixture, 8 missing, 3 not implemented, 1 reference asset, 1 blocked, 1 partial. It is historical and cannot be attributed to the current head. Prior Customer theme commit bf66b898182e0bb3480cf3d79a80bb3f924f8a2c exists in the current history; it is not proof of current visual acceptance.

Customer catalog reference is root tree 5fe909ae at commit 1ddb759b6857f9852cb232ef69ac085bfa81ca95; its apps/customer-mobile tree is 26c5bb9c8f6ae6d60def8de8e02865946d01709b. Current customer tree is 4a39b918bc3d5a043e5915d19a5b13edea121699. Do not claim the current tree is identical to the requested catalog; no changes to customer files were made.

| Screen source | Navigator route (static) | Current-pass browser / native / states |
|---|---|---|
| `apps/agent-mobile/src/screens/authenticated/AccountScreen.tsx` | Account | Not tested |
| `apps/agent-mobile/src/screens/authenticated/BankWithdrawalScreen.tsx` | BankWithdrawal | Not tested |
| `apps/agent-mobile/src/screens/authenticated/FundingAccountScreen.tsx` | FundingAccount | Not tested |
| `apps/agent-mobile/src/screens/authenticated/HomeScreen.tsx` | Home | Not tested |
| `apps/agent-mobile/src/screens/authenticated/PlaceholderScreen.tsx` | not directly registered / inspect | Not tested |
| `apps/agent-mobile/src/screens/authenticated/QuotedSendMoneyScreen.tsx` | SendMoney | Not tested |
| `apps/agent-mobile/src/screens/authenticated/SessionExpiredRecoveryScreen.tsx` | SessionExpiredRecovery | Not tested |
| `apps/agent-mobile/src/screens/authenticated/TransactionReceiptScreen.tsx` | TransactionReceipt | Not tested |
| `apps/agent-mobile/src/screens/authenticated/TransactionsScreen.tsx` | Transactions, History | Not tested |
| `apps/agent-mobile/src/screens/authenticated/account/ContactDetailsScreen.tsx` | AccountContactDetails | Not tested |
| `apps/agent-mobile/src/screens/authenticated/account/OutletsTerminalsScreen.tsx` | AccountOutletsTerminals | Not tested |
| `apps/agent-mobile/src/screens/authenticated/account/ServicesLimitsScreen.tsx` | AccountServicesLimits | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-in/CashToWalletAmountScreen.tsx` | CashToWalletAmount | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-in/CashToWalletConfirmScreen.tsx` | CashToWalletConfirm | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-in/CashToWalletRecipientScreen.tsx` | CashToWallet | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-in/CashToWalletSuccessScreen.tsx` | CashToWalletSuccess | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-out/WalletToCashAmountScreen.tsx` | WalletToCashAmount | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-out/WalletToCashConfirmScreen.tsx` | WalletToCashConfirm | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-out/WalletToCashRecipientScreen.tsx` | WalletToCash | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-out/WalletToCashSuccessScreen.tsx` | WalletToCashSuccess | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashAmountScreen.tsx` | CashToCashAmount | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashClaimConfirmScreen.tsx` | CashToCashClaimConfirm | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashClaimRecipientScreen.tsx` | CashToCashClaim | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashClaimSuccessScreen.tsx` | CashToCashClaimSuccess | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashConfirmScreen.tsx` | CashToCashConfirm | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashRecipientScreen.tsx` | CashToCash | Not tested |
| `apps/agent-mobile/src/screens/authenticated/cash-to-cash/CashToCashSuccessScreen.tsx` | CashToCashSuccess | Not tested |
| `apps/agent-mobile/src/screens/authenticated/pin/SetTransactionPinScreen.tsx` | SetTransactionPin | Not tested |
| `apps/agent-mobile/src/screens/authenticated/pin/TransactionPinManageScreen.tsx` | TransactionPinManage | Not tested |
| `apps/agent-mobile/src/screens/authenticated/support/CreateSupportTicketScreen.tsx` | CreateSupportTicket | Not tested |
| `apps/agent-mobile/src/screens/authenticated/support/SupportScreen.tsx` | Support | Not tested |
| `apps/agent-mobile/src/screens/authenticated/support/SupportTicketDetailScreen.tsx` | SupportTicketDetail | Not tested |
| `apps/agent-mobile/src/screens/unauthenticated/LoginScreen.tsx` | Login | Not tested |
| `apps/agent-mobile/src/screens/unauthenticated/RotateCredentialScreen.tsx` | RotateCredential | Not tested |
| `apps/agent-mobile/src/screens/unauthenticated/SplashScreen.tsx` | Splash | Not tested |

Prior candidate CI: run 49289401005 passed at 9e3b6b8844039561b51b32d47763f78e43d05b52; it is not current-head CI. Backend review run 49325472139 failed format:check at e0a21b9732171c96c53fa4d3b92b90c544aa01a1; backend/PG downstream work skipped. Baseline KYC tier test 11 passed/1 failed (/tmp/isobase-kyc-tier-transition.log); isolated browser networkidle timeouts unresolved (/tmp/iso2.log). Native Android acceptance remains outstanding.
