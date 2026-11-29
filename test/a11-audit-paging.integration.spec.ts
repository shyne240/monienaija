import type { DataSource, Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';

import { AuditService } from '../src/operations/audit.service';
import { AuditEvent } from '../src/operations/audit-event.entity';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * Arena 11A Group 2.2 — real-PostgreSQL regression for operational audit paging.
 *
 * Measured defect (2026-11-29, integration head a5a3b01): `GET /internal/audit/inspection?page=1&limit=25`
 * returned 1,081 rows for `limit=25`. A `take()`-only query builder in TypeORM emits `LIMIT` from
 * `take()` but re-applies the bound in memory, and the observed projection returned the whole
 * filtered set. `total` was correct, so the console's size check rejected the page and rendered
 * nothing.
 *
 * This suite proves three things against a REAL PostgreSQL table rather than a mock:
 *   1. a 25-row page returns exactly 25 rows;
 *   2. `total` still describes the whole filtered set (the fix must not narrow the count);
 *   3. pages do not overlap, and the last page holds the remainder.
 */
describe('audit inspection paging (real PostgreSQL)', () => {
  const TOTAL = 81;
  let dataSource: DataSource;
  let service: AuditService;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a11auditpaging');
    service = new AuditService(
      dataSource.getRepository(AuditEvent) as unknown as Repository<AuditEvent>,
    );
    const rows = Array.from({ length: TOTAL }, (_, index) => ({
      id: randomUUID(),
      entityType: 'A11_PAGING_FIXTURE',
      entityId: randomUUID(),
      action: 'a11.paging.fixture',
      actor: `a11-paging-actor-${index % 3}`,
      correlationId: null,
      requestId: null,
      previousValues: null,
      newValues: { seq: index },
      occurredAt: new Date(Date.UTC(2026, 10, 29, 0, 0, index)),
    }));
    await dataSource.getRepository(AuditEvent).insert(rows);
  });

  afterAll(async () => {
    if (dataSource && dataSource.isInitialized) await destroyIntegrationDataSource(dataSource);
  });

  it('returns at most the requested page size while keeping the full total', async () => {
    const page = await service.inspect({ page: 1, limit: 25 });
    expect(page.limit).toBe(25);
    expect(page.data).toHaveLength(25);
    expect(page.total).toBe(TOTAL);
    expect(page.totalPages).toBe(Math.ceil(TOTAL / 25));
    expect(page.hasNextPage).toBe(true);
  });

  it('honours limit=25 for every small page size the console may ask for', async () => {
    for (const limit of [1, 7, 25, 100]) {
      const page = await service.inspect({ page: 1, limit });
      expect(page.limit).toBe(limit);
      expect(page.data.length).toBeLessThanOrEqual(limit);
      expect(page.data.length).toBe(Math.min(limit, TOTAL));
      expect(page.total).toBe(TOTAL);
    }
  });

  it('pages do not overlap and the last page holds the remainder', async () => {
    const first = await service.inspect({ page: 1, limit: 25 });
    const second = await service.inspect({ page: 2, limit: 25 });
    const last = await service.inspect({ page: 4, limit: 25 });
    const ids = new Set(first.data.map((row) => row.id));
    for (const row of second.data) expect(ids.has(row.id)).toBe(false);
    expect(last.data).toHaveLength(TOTAL - 75);
    expect(last.hasNextPage).toBe(false);
    expect(last.total).toBe(TOTAL);
  });

  it('keeps the count correct when a filter matches fewer rows than the page size', async () => {
    const page = await service.inspect({ actor: 'a11-paging-actor-0', page: 1, limit: 25 });
    expect(page.total).toBe(27);
    expect(page.data).toHaveLength(25);
    expect(page.data.every((row) => row.actor === 'a11-paging-actor-0')).toBe(true);
  });
});
