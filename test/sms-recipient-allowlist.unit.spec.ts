import {
  NormalizingSmsNotificationProvider,
  parseAllowedSmsRecipients,
} from '../src/notification/normalizing-sms-notification-provider';
import type { ConfigurableSmsNotificationProvider } from '../src/notification/notification-provider-config.service';

describe('NormalizingSmsNotificationProvider SMS recipient allowlist', () => {
  const originalAllowlist = process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS;

  afterEach(() => {
    if (originalAllowlist === undefined) delete process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS;
    else process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS = originalAllowlist;
  });

  it('normalizes comma-separated Nigerian phone numbers into E.164', () => {
    const allowed = parseAllowedSmsRecipients('08012345678, +2348098765432 ');
    expect(allowed).not.toBeNull();
    expect(Array.from(allowed!)).toEqual(['+2348012345678', '+2348098765432']);
  });

  it('delivers only to allowlisted recipients when NOTIFICATION_SMS_ALLOWED_RECIPIENTS is set', async () => {
    process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS = '08012345678';
    const send = jest.fn().mockResolvedValue({ success: true, providerReference: 'sms-1' });
    const provider = new NormalizingSmsNotificationProvider({
      name: 'robase',
      send,
    } as unknown as ConfigurableSmsNotificationProvider);

    const baseSmsRequest = {
      channel: 'SMS' as const,
      message: 'OTP 123456',
      payload: {},
      eventType: 'REGISTRATION_OTP',
      eventKey: 'evt-1',
      recipientType: 'PHONE' as const,
      recipientId: 'phone-1',
    };

    const allowed = await provider.send({
      ...baseSmsRequest,
      destination: '+2348012345678',
    });
    expect(allowed.success).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);

    const blocked = await provider.send({
      ...baseSmsRequest,
      destination: '08099999999',
    });
    expect(blocked).toEqual({
      success: false,
      error: 'SMS_RECIPIENT_NOT_ALLOWLISTED',
      failureDisposition: 'PERMANENT',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('fails closed if NOTIFICATION_SMS_ALLOWED_RECIPIENTS contains an invalid number', async () => {
    process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS = 'not-a-phone';
    const send = jest.fn();
    const provider = new NormalizingSmsNotificationProvider({
      name: 'robase',
      send,
    } as unknown as ConfigurableSmsNotificationProvider);

    const result = await provider.send({
      channel: 'SMS',
      destination: '08012345678',
      message: 'OTP 123456',
      payload: {},
      eventType: 'REGISTRATION_OTP',
      eventKey: 'evt-2',
      recipientType: 'PHONE',
      recipientId: 'phone-1',
    });
    expect(result).toEqual({
      success: false,
      error: 'SMS_RECIPIENT_ALLOWLIST_INVALID',
      failureDisposition: 'PERMANENT',
    });
    expect(send).not.toHaveBeenCalled();
  });
});
