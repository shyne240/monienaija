import type { DataSource } from 'typeorm';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';

const identity = {
  database_name: 'test_database',
  server_address: '127.0.0.1/32',
  server_port: 5432,
  server_started_at: new Date('2026-01-01T00:00:00Z'),
};
const verified = {
  status: 'verified' as const,
  checks: {},
  observed: {
    runtimeLoginRole: 'runtime',
    authorityLoginRole: 'authority',
    authorityActiveRole: 'authority',
  },
};

describe('opt-in verified authority connection', () => {
  it('does not fall back to ordinary runtime credentials', async () => {
    const runtime = {} as DataSource;
    const service = new ProtectedAuthorityService(runtime, runtime);
    await expect(service.requireVerifiedDataSource()).rejects.toThrow(
      'Protected authority unavailable',
    );
  });
  it('refuses unsafe inspection and mismatched databases', async () => {
    const runtime = { query: jest.fn().mockResolvedValue([identity]) } as unknown as DataSource;
    const authority = {
      query: jest.fn().mockResolvedValue([{ ...identity, database_name: 'other' }]),
    } as unknown as DataSource;
    const service = new ProtectedAuthorityService(runtime, authority);
    const inspect = jest.spyOn(service, 'inspect');
    inspect.mockResolvedValueOnce({ ...verified, status: 'unsafe' });
    await expect(service.requireVerifiedDataSource()).rejects.toThrow(
      'Protected authority unavailable',
    );
    inspect.mockResolvedValue(verified);
    await expect(service.requireVerifiedDataSource()).rejects.toThrow(
      'Protected authority unavailable',
    );
  });
  it('returns the separate source only after verification and matching database identity', async () => {
    const runtime = { query: jest.fn().mockResolvedValue([identity]) } as unknown as DataSource;
    const authority = { query: jest.fn().mockResolvedValue([identity]) } as unknown as DataSource;
    const service = new ProtectedAuthorityService(runtime, authority);
    jest.spyOn(service, 'inspect').mockResolvedValue(verified);
    await expect(service.requireVerifiedDataSource()).resolves.toBe(authority);
  });
});
