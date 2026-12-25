/** Only Android can offer a verification message to the app; see sms-code-listener.android.ts. */
export function listenForSms(_onMessage: (message?: string) => void): () => void {
  return () => undefined;
}
