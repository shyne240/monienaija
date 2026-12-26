import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { ApiClient } from '../../services/api-client';
import { theme } from '../../theme';
import { toPressHandler } from '../../utils/press-handler';

const { brand } = theme;

type Contact = { registeredPhone: string | null; verifiedAt: string | null; smsEnabled: boolean };

/** OTP and its short-lived verification token remain in memory and are never logged or persisted. */
export const AgentContactCard: React.FC = () => {
  const [contact, setContact] = React.useState<Contact | null>(null);
  const [phone, setPhone] = React.useState('');
  const [requestedPhone, setRequestedPhone] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const inFlight = React.useRef(false);
  const [contactLoading, setContactLoading] = React.useState(true);
  const [contactError, setContactError] = React.useState(false);
  const [readAttempt, setReadAttempt] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    setContactLoading(true);
    setContactError(false);
    ApiClient.get<Contact>('api/v1/agents/me/contact').then(
      (result) => {
        if (alive) {
          setContact(result);
          setContactLoading(false);
        }
      },
      () => {
        if (alive) {
          setContactError(true);
          setContactLoading(false);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [readAttempt]);
  const requestCode = async () => {
    if (inFlight.current || !phone.trim()) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    setCode('');
    setRequestedPhone('');
    try {
      const requested = phone.trim();
      await ApiClient.post('api/v1/customers/registration/otp', { phone: requested });
      setRequestedPhone(requested);
      setMessage('If this number can be verified, a code may arrive.');
    } catch {
      setMessage('Could not request a code. Try again later.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const verifyCode = async () => {
    if (inFlight.current || !requestedPhone || !/^\d{6}$/.test(code)) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const proof = await ApiClient.post<{ verificationToken: string }>(
        'api/v1/customers/registration/otp/verify',
        { phone: requestedPhone, code },
      );
      setCode('');
      const updated = await ApiClient.post<Contact>('api/v1/agents/me/contact/phone', {
        phone: requestedPhone,
        verificationToken: proof.verificationToken,
      });
      setContact(updated);
      setRequestedPhone('');
      setPhone('');
      setMessage('Registered phone verified.');
    } catch {
      setCode('');
      setRequestedPhone('');
      setMessage('Verification could not be completed. Request a new code or contact support.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const preference = async (smsEnabled: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      setContact(
        await ApiClient.patch<Contact>('api/v1/agents/me/contact/notification-preferences', {
          smsEnabled,
        }),
      );
    } catch {
      setMessage('Could not update SMS preference.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <Card style={styles.card} testID="agent-contact-card">
      <Text style={styles.title}>Registered phone</Text>
      {contactLoading ? (
        <Text style={styles.body}>Loading contact information…</Text>
      ) : contactError ? (
        <>
          <Text style={styles.body} accessibilityRole="alert">
            Contact information is unavailable.
          </Text>
          <Button
            label="Retry contact information"
            variant="outline"
            onPress={() => setReadAttempt((n) => n + 1)}
          />
        </>
      ) : (
        <Text style={styles.body}>
          {contact?.registeredPhone
            ? `Verified: ${contact.registeredPhone}`
            : 'No verified registered phone.'}
        </Text>
      )}
      <Text style={styles.helper}>
        A receiving number is not a verified phone. Verify a phone you control to receive eligible
        notifications.
      </Text>
      <Input
        label="Phone number"
        accessibilityLabel="Phone number"
        testID="agent-contact-phone"
        value={phone}
        keyboardType="phone-pad"
        editable={!busy}
        placeholder="Nigerian phone number"
        onChangeText={(value) => {
          setPhone(value);
          setRequestedPhone('');
          setCode('');
        }}
      />
      <Button
        label="Request verification code"
        onPress={toPressHandler(requestCode)}
        loading={busy}
      />
      {!!requestedPhone && (
        <>
          <Text style={styles.body}>Enter the code for {requestedPhone}.</Text>
          <Input
            label="Verification code"
            accessibilityLabel="Verification code"
            testID="agent-contact-code"
            value={code}
            keyboardType="number-pad"
            editable={!busy}
            secureTextEntry
            maxLength={6}
            placeholder="Six-digit code"
            onChangeText={setCode}
          />
          <Button label="Verify phone" onPress={toPressHandler(verifyCode)} loading={busy} />
        </>
      )}
      {contact?.registeredPhone && (
        <>
          <Text>SMS notifications: {contact.smsEnabled ? 'Enabled' : 'Disabled'}</Text>
          <Button
            variant="outline"
            label={contact.smsEnabled ? 'Disable SMS notifications' : 'Enable SMS notifications'}
            onPress={() => void preference(!contact.smsEnabled)}
            loading={busy}
          />
        </>
      )}
      {!!message && <Text testID="agent-contact-message">{message}</Text>}
    </Card>
  );
};

const styles = StyleSheet.create({
  card: { marginBottom: 16, gap: theme.spacing.sm },
  title: { fontSize: 18, fontWeight: '600', color: brand.ink.body },
  body: { color: brand.ink.body, fontSize: theme.typography.sizes.sm, lineHeight: 20 },
  helper: { color: brand.ink.muted, fontSize: theme.typography.sizes.sm, lineHeight: 20 },
});
