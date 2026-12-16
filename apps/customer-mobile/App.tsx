import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StyleSheet, Text, View } from 'react-native';

import { AppNavigator } from './src/navigation/AppNavigator';
import { ErrorBoundary } from './src/components/ErrorBoundary';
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
          <View style={styles.root}>
            {process.env.EXPO_PUBLIC_PHONE_READ_ONLY === '1' && (
              <Text accessibilityRole="alert" style={styles.notice}>
                Read-only test: transfers, verification, notifications and other changes are
                unavailable. Use only the disposable test account.
              </Text>
            )}
            <NavigationContainer>
              <PushNotificationBridge />
              <AppNavigator />
              <StatusBar style="light" />
            </NavigationContainer>
          </View>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  notice: { backgroundColor: '#fff1c2', color: '#3c3000', padding: 10, textAlign: 'center' },
});
