import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PremblyCredentialSettings } from '../src/components/PremblyCredentialSettings';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
const get = ApiClient.get as jest.Mock;
const post = ApiClient.post as jest.Mock;

// jsdom's crypto (jest-environment-jsdom 29.7 / jsdom 20) has getRandomValues
// but no randomUUID, which createKycRequestId requires before proposing; in a
// secure browser context it exists. Stub a deterministic UUID for this suite
// so the propose path reaches the (mocked) POST instead of failing locally.
if (typeof globalThis.crypto.randomUUID !== 'function') {
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    configurable: true,
    value: () => '11111111-1111-4111-8111-111111111111',
  });
}

const status = {
  provider: 'PREMBLY',
  encryptionAvailable: true,
  sandboxTestEnabled: false,
  productionReleased: false,
  sandbox: {
    configured: true,
    version: 1,
    fingerprint: 'fp-sandbox',
    keyVersion: 'v1',
    updatedAt: null,
  },
  production: {
    configured: false,
    version: 0,
    fingerprint: null,
    keyVersion: null,
    updatedAt: null,
  },
};
const principal = {
  principalId: 'maker-1',
  assuranceLevel: 'MFA',
  readOnlyPrincipal: false,
  roles: ['SUPER_ADMIN'],
  scopes: ['kyc.provider.propose'],
} as never;

beforeEach(() => jest.resetAllMocks());

test('K10 a failed proposals read is not empty and does not discard the status read', async () => {
  let proposalReads = 0;
  get.mockImplementation((path: string) => {
    if (path.endsWith('/credentials')) return Promise.resolve(status);
    proposalReads += 1;
    return proposalReads === 1
      ? Promise.reject(new Error('proposals unavailable'))
      : Promise.resolve([]);
  });
  render(<PremblyCredentialSettings principal={principal} />);
  expect(await screen.findByText(/Server-side encryption: available/)).toBeTruthy();
  expect(await screen.findByText(/failed read is not an empty proposal list/)).toBeTruthy();
  expect(screen.queryByText('No Prembly credential proposals.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload Prembly credential proposals' }));
  expect(await screen.findByText("Prembly credential status is unavailable. No key values were returned.")).toBeTruthy();
  expect(screen.getByText(/credential-proposal read succeeded/)).toBeTruthy();
});

test('K10 a malformed status is unverified while proposals keep their truthful empty', async () => {
  get.mockImplementation((path: string) =>
    path.endsWith('/credentials')
      ? Promise.resolve({ provider: 'PREMBLY', sandbox: { configured: 'yes' } })
      : Promise.resolve([]),
  );
  render(<PremblyCredentialSettings principal={principal} />);
  expect(
    await screen.findByText(
      'Prembly credential status is unavailable. No key values were returned.',
    ),
  ).toBeTruthy();
  expect(await screen.findByText("Prembly credential status is unavailable. No key values were returned.")).toBeTruthy();
  expect(screen.queryByText(/Server-side encryption:/)).toBeNull();
});

test('K10 a recorded proposal survives a failed refresh and is not reported as failed', async () => {
  let statusReads = 0;
  get.mockImplementation((path: string) => {
    if (path.endsWith('/credentials')) {
      statusReads += 1;
      return statusReads === 1
        ? Promise.resolve(status)
        : Promise.reject(new Error('status unavailable'));
    }
    return Promise.resolve([]);
  });
  post.mockResolvedValue({ id: 'proposal-1', replay: false });
  render(<PremblyCredentialSettings principal={principal} />);
  const input = await screen.findByLabelText(/New Prembly test key/i);
  fireEvent.change(input, { target: { value: 'synthetic-key-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Propose sandbox key' }));
  expect(
    await screen.findByText(
      /Credential proposal proposal-1 submitted for independent checker review/,
    ),
  ).toBeTruthy();
  expect(
    await screen.findByText(
      'Prembly credential status is unavailable. No key values were returned.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/We could not confirm it\./i)).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(
    '/internal/kyc/providers/prembly/credential-proposals',
    expect.objectContaining({
      requestId: '11111111-1111-4111-8111-111111111111',
      environment: 'sandbox',
      operation: 'SET',
      apiKey: 'synthetic-key-value',
    }),
  );
});
