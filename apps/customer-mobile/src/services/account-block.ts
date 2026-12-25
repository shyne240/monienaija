import { ApiClient } from './api-client';

/** Stops all sending and signs out every phone until MonieNaija staff reactivate the account. */
export const blockMyAccount = (passcode: string, accessToken?: string) =>
  ApiClient.post<{ blocked: boolean }>(
    '/customers/me/block',
    { passcode },
    {
      preserveSessionOn401: true,
      ...(accessToken ? { customerSession: { accessToken, isCurrent: () => true } } : {}),
    },
  );
