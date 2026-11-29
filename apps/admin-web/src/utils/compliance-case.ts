/** The customer case endpoint returns persisted case entities, not free-form case summaries. */
export interface CustomerComplianceCaseRow {
  id: string;
  customerId: string;
  customerReference?: string | null;
  customerDisplayName?: string | null;
  caseNumber: string;
  category: string;
  severity: string;
  status: string;
  allowedNextStatuses?: string[];
  openedBy?: string;
  assignedTo?: string | null;
  resolution?: string | null;
  openedAt?: string;
  closedAt?: string | null;
  version?: number;
  createdAt?: string;
  updatedAt?: string;
}

export function validCustomerCase(
  value: unknown,
  customerId: string,
): value is CustomerComplianceCaseRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as CustomerComplianceCaseRow;
  const text = (item: unknown) => typeof item === 'string' && !!item.trim();
  return (
    text(row.id) &&
    row.customerId === customerId &&
    text(row.caseNumber) &&
    text(row.category) &&
    text(row.severity) &&
    text(row.status)
  );
}

export function validQueueComplianceCase(value: unknown): value is CustomerComplianceCaseRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as CustomerComplianceCaseRow;
  const text = (item: unknown) => typeof item === 'string' && !!item.trim();
  return (
    text(row.id) &&
    text(row.customerId) &&
    text(row.caseNumber) &&
    text(row.category) &&
    text(row.severity) &&
    text(row.status)
  );
}
