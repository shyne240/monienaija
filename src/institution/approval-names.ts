import type { EntityManager } from 'typeorm';

/**
 * Names for the person who has to answer a request, so nobody approves a link between two codes.
 * They are only shown; the approval itself is still tied to the ids.
 */
export async function namesForApproval(
  manager: Pick<EntityManager, 'query'>,
  ids: { institutionId: string; customerId?: string; agentId?: string },
): Promise<{ institutionName?: string; customerName?: string; agentName?: string }> {
  const rows = await manager.query<
    Array<{ institution: string | null; customer: string | null; agent: string | null }>
  >(
    `SELECT (SELECT COALESCE(i.display_name, i.legal_name) FROM financial_institutions i
              WHERE i.id::text = $1) AS institution,
            (SELECT COALESCE(p.display_name, p.legal_name) FROM customer_profiles p
              WHERE p.customer_id::text = $2 AND p.is_active = TRUE AND p.deleted_at IS NULL
              LIMIT 1) AS customer,
            (SELECT o.business_name FROM agents g
               JOIN agent_applications o ON o.id = g.origin_application_id
              WHERE g.id::text = $3) AS agent`,
    [ids.institutionId, ids.customerId ?? null, ids.agentId ?? null],
  );
  const row = Array.isArray(rows) ? rows[0] : undefined;
  return {
    ...(row?.institution ? { institutionName: row.institution } : {}),
    ...(row?.customer ? { customerName: row.customer } : {}),
    ...(row?.agent ? { agentName: row.agent } : {}),
  };
}
