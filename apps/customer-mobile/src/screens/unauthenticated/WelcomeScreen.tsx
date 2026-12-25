import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { BrandWordmark } from '../../components/BrandWordmark';
import { RootStackParamList } from '../../navigation/types';

// React Native bundles image assets through a static require.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const welcomeWallet = require('../../../assets/welcome-wallet-approved-v8.png');

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Welcome'>;

export const WelcomeScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <BrandWordmark large />
          <Text accessibilityRole="header" style={styles.title}>
            Money for{'\n'}everyday life
          </Text>
          <Image
            source={welcomeWallet}
            style={styles.illustration}
            resizeMode="contain"
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </View>
        <View style={styles.footer}>
          <Button
            label="Sign in"
            style={styles.button}
            onPress={() => navigation.navigate('Login')}
          />
          <Button
            label="Create account"
            style={styles.button}
            variant="outline"
            onPress={() => navigation.navigate('Registration')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { flexGrow: 1, paddingHorizontal: theme.spacing.xl, paddingVertical: theme.spacing.xl },
  hero: { flex: 1, minHeight: 380, justifyContent: 'center', alignItems: 'center' },
  title: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '800',
    color: '#111111',
    textAlign: 'center',
    marginTop: 30,
  },
  // Cropped from the approved v8 O01 illustration; decorative, not a status indicator.
  illustration: { width: 260, height: 165, marginTop: 34 },
  footer: { width: '100%', gap: theme.spacing.sm, paddingBottom: theme.spacing.lg },
  button: { width: '100%', borderRadius: 999, minHeight: 50 },
});
