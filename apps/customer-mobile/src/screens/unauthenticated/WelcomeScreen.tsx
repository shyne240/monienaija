import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { BrandWordmark } from '../../components/BrandWordmark';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Welcome'>;

export const WelcomeScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <BrandWordmark />
          <Text style={styles.title}>Money for{'\n'}everyday life</Text>
          <View
            style={styles.illustration}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View style={styles.cardBack} />
            <View style={styles.cardFront} />
            <View style={styles.wallet}>
              <View style={styles.walletClasp} />
            </View>
          </View>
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
  illustration: {
    width: 220,
    height: 150,
    marginTop: 34,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mint,
    borderRadius: 90,
  },
  cardBack: {
    position: 'absolute',
    width: 100,
    height: 70,
    borderRadius: 10,
    backgroundColor: '#FFD15B',
    transform: [{ rotate: '-16deg' }],
    top: 20,
  },
  cardFront: {
    position: 'absolute',
    width: 105,
    height: 70,
    borderRadius: 10,
    backgroundColor: '#FFDF86',
    transform: [{ rotate: '-7deg' }],
    top: 29,
  },
  wallet: {
    width: 130,
    height: 82,
    borderRadius: 14,
    backgroundColor: theme.colors.board.greenDeep,
    marginTop: 38,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  walletClasp: {
    width: 36,
    height: 26,
    borderTopLeftRadius: 8,
    borderBottomLeftRadius: 8,
    backgroundColor: '#006D3B',
    borderWidth: 7,
    borderColor: '#006D3B',
  },
  footer: { width: '100%', gap: theme.spacing.sm, paddingBottom: theme.spacing.lg },
  button: { width: '100%', borderRadius: 999, minHeight: 50 },
});
