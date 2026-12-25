import { ApiClient, setBaseUrl } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

jest.mock('../src/services/secure-storage', () => ({
  SecureStorage: { getDurable: jest.fn(), removeDurable: jest.fn() },
}));

describe('session-bound push requests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setBaseUrl('https://example.invalid');
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('uses the starting session bearer rather than a later stored bearer', async () => {
    (SecureStorage.getDurable as jest.Mock).mockResolvedValue('bearer-B');
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({}),
    } as unknown as Response);
    await ApiClient.post(
      '/customers/me/push-tokens',
      {},
      {
        customerSession: { accessToken: 'bearer-A', isCurrent: () => true },
      },
    );
    expect((fetchMock.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBe(
      'Bearer bearer-A',
    );
  });

  it('does not dispatch when the captured session is already stale', async () => {
    const fetchMock = jest.spyOn(global, 'fetch');
    await expect(
      ApiClient.patch(
        '/customers/a/preferences',
        {},
        {
          customerSession: { accessToken: 'bearer-A', isCurrent: () => false },
        },
      ),
    ).rejects.toThrow(/session changed/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not purge the new session when an old session request returns 401', async () => {
    let finish!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    jest.spyOn(global, 'fetch').mockReturnValue(response);
    (SecureStorage.getDurable as jest.Mock).mockResolvedValue('bearer-A');
    let current = true;
    const pending = ApiClient.post('/customers/me/push-tokens', {}, {
      customerSession: { accessToken: 'bearer-A', isCurrent: () => current },
    } as never).catch(() => undefined);
    while (!(global.fetch as jest.Mock).mock.calls.length) await Promise.resolve();
    current = false;
    finish({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json' },
      json: async () => ({ message: 'expired' }),
    } as unknown as Response);
    await pending;
    expect(SecureStorage.removeDurable).not.toHaveBeenCalled();
  });
});
