import type {
  NotificationProvider,
  NotificationSendRequest,
  NotificationSendResult,
} from './notification.types';
import { buildPushEnvelope, isPushAppScope } from './push-payload';

/**
 * ARENA 22 — non-production console stand-in for the PUSH channel.
 *
 * It performs no network call and produces no receipt. Every result is marked `simulated: true`,
 * which the delivery pipeline persists as `simulated_delivery=true`; that flag is what stops a
 * console run from ever being reported as handset delivery. It exists so the resolver, worker,
 * lease and retry machinery can be exercised end-to-end without Firebase credentials.
 */
export class ConsolePushProvider implements NotificationProvider {
  readonly name = 'console-push';
  public readonly accepted: Array<{ providerRef: string }> = [];

  // eslint-disable-next-line @typescript-eslint/require-await -- provider interface is async by contract
  async send(request: NotificationSendRequest): Promise<NotificationSendResult> {
    if (request.channel !== 'PUSH') {
      return { success: false, error: 'PUSH_CHANNEL_MISMATCH', failureDisposition: 'PERMANENT' };
    }
    // Same safety construction as the real adapter: an unsafe payload is refused here too, so a
    // local run cannot validate a payload shape the real adapter would reject.
    const envelope = buildPushEnvelope({
      id: request.eventKey,
      eventType: request.eventType,
      message: request.message,
      payload: request.payload ?? {},
    });
    if (!envelope) {
      return { success: false, error: 'PUSH_PAYLOAD_UNSAFE', failureDisposition: 'PERMANENT' };
    }
    // Mirrors the real adapter's fail-closed scope rule, so a simulated run cannot accept a
    // delivery the FCM adapter would refuse (or that would need a defaulted platform block).
    if (request.pushAppScope === undefined || request.pushAppScope === null) {
      return { success: false, error: 'PUSH_APP_SCOPE_REQUIRED', failureDisposition: 'PERMANENT' };
    }
    if (!isPushAppScope(request.pushAppScope)) {
      return {
        success: false,
        error: 'PUSH_APP_SCOPE_UNSUPPORTED',
        failureDisposition: 'PERMANENT',
      };
    }
    const providerRef = `console-push-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.accepted.push({ providerRef });
    return { success: true, providerRef, simulated: true };
  }

  clear(): void {
    this.accepted.length = 0;
  }
}
