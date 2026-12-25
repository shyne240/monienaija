import React from 'react';
import { KeyboardAvoidingView, StyleSheet } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AppNavigator } from './src/navigation/AppNavigator';
import { IdleGuard } from './src/components/IdleGuard';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { MoneyArrivalBanner } from './src/components/MoneyArrivalBanner';
import { PushNotificationBridge } from './src/components/PushNotificationBridge';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <NavigationContainer>
            <StatusBar style="dark" />
            <PushNotificationBridge />
            {/* The one keyboard handler. Measured from the full window, so headers never skew it. */}
            <KeyboardAvoidingView behavior="padding" style={styles.app}>
              <IdleGuard style={styles.app}>
                <AppNavigator />
              </IdleGuard>
            </KeyboardAvoidingView>
            <MoneyArrivalBanner />
          </NavigationContainer>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ app: { flex: 1, backgroundColor: '#FFFFFF' } });
