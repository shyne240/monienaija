import { startSmsHandling } from '@eabdullazyanov/react-native-sms-user-consent';

/** Starts Google's SMS User Consent prompt; returns a function that stops it. */
export function listenForSms(onMessage: (message?: string) => void): () => void {
  return startSmsHandling((event) => onMessage(event?.sms));
}
