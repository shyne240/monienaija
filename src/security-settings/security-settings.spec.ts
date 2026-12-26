import { idleTooLong, readSecuritySettings } from './security-settings';
import { SecuritySettingsController } from './security-settings.controller';

describe('security settings', () => {
  const at = (minutesAgo: number, now: Date) => new Date(now.getTime() - minutesAgo * 60_000);

  it('signs out only after the set minutes, with one minute of grace', () => {
    const now = new Date();
    expect(idleTooLong(at(5.9, now), 5, now)).toBe(false);
    expect(idleTooLong(at(6.1, now), 5, now)).toBe(true);
    expect(idleTooLong(at(600, now), null, now)).toBe(false);
  });

  it('keeps the old behaviour where the table does not exist, and never hides a real failure', async () => {
    const missing = {
      query: () => Promise.reject(Object.assign(new Error('x'), { code: '42P01' })),
    };
    await expect(readSecuritySettings(missing)).resolves.toMatchObject({
      appIdleMinutes: null,
      appSessionHours: 1,
    });
    const down = { query: () => Promise.reject(new Error('database is down')) };
    await expect(readSecuritySettings(down)).rejects.toThrow('database is down');
  });

  const governance = { requestChange: jest.fn((command: unknown) => Promise.resolve(command)) };
  const controller = new SecuritySettingsController(
    {} as never,
    { requireFunction: () => Promise.resolve('ok') } as never,
    governance as never,
    {} as never,
  );
  const good = {
    appIdleMinutes: 5,
    appSessionHours: 24,
    staffIdleMinutes: 15,
    firstDayCapEnabled: true,
    firstDayCapMinor: '2000000',
    staffCodeBy: 'EMAIL' as const,
    version: 1,
    reason: 'CBN',
  };

  it('asks for approval instead of changing anything', async () => {
    await controller.request({ authorizationPrincipal: {} as never }, good);
    expect(governance.requestChange).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SECURITY_SETTINGS_CHANGE', payload: good }),
    );
  });

  it.each([
    ['no idle time', { appIdleMinutes: 0 }],
    ['a week long session', { appSessionHours: 168 }],
    ['a cap above the CBN maximum', { firstDayCapMinor: '2000001' }],
    ['no way to send the sign-in code', { staffCodeBy: 'NONE' as never }],
    ['no reason', { reason: ' ' }],
  ])('refuses %s', async (_name, change) => {
    await expect(
      controller.request({ authorizationPrincipal: {} as never }, { ...good, ...change }),
    ).rejects.toThrow();
  });
});
