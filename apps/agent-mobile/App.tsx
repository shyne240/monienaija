import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { AppNavigator, setNavigationRef } from './src/navigation/AppNavigator';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { PushNotificationBridge } from './src/components/PushNotificationBridge';
import { useSessionRestore } from './src/hooks/use-session-restore';
import type { RootStackParamList } from './src/navigation/types';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  // Startup bootstrap: clears the store's initial `isLoading: true` by reading back any persisted
  // session, so a signed-out launch settles on Sign In and a valid stored session restores the
  // workspace. Without this the navigator holds the Splash route forever.
  useSessionRestore();

  // A088: a stable ref so the post-sign-in recovery hook can navigate once the authenticated
  // screen tree has mounted. Without it, navigating in the same tick as the auth flip lands on a
  // route that does not exist yet.
  const navigationRef = React.useMemo(
    () => createNavigationContainerRef<RootStackParamList>(),
    [],
  );
  React.useEffect(() => {
    setNavigationRef(navigationRef);
  }, [navigationRef]);

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <NavigationContainer ref={navigationRef}>
            {/* Inert off Android. Owns the channel, the foreground gate and tap handling; it
                never initiates money movement and never reconstructs privileged params. */}
            <PushNotificationBridge />
            <AppNavigator />
            <StatusBar style="light" />
          </NavigationContainer>
        </QueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
