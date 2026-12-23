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

const text = (item: unknown): item is string => typeof item === 'string' && !!item.trim();
const optionalText = (item: unknown) =>
  item === undefined || item === null || typeof item === 'string';
const optionalDate = (item: unknown) =>
  item === undefined ||
  item === null ||
  (typeof item === 'string' && item.trim() !== '' && Number.isFinite(Date.parse(item)));

/** Optional recorded fields, when present, must carry their recorded type: a malformed
 * version, date or next-status list must not reach the drawer as a usable fact. */
function optionalFieldsValid(row: CustomerComplianceCaseRow): boolean {
  if (
    !optionalText(row.customerReference) ||
    !optionalText(row.customerDisplayName) ||
    !optionalText(row.openedBy) ||
    !optionalText(row.assignedTo) ||
    !optionalText(row.resolution)
  )
    return false;
  if (
    !optionalDate(row.openedAt) ||
    !optionalDate(row.closedAt) ||
    !optionalDate(row.createdAt) ||
    !optionalDate(row.updatedAt)
  )
    return false;
  if (
    row.version !== undefined &&
    row.version !== null &&
    (!Number.isSafeInteger(row.version) || row.version < 1)
  )
    return false;
  if (row.allowedNextStatuses !== undefined) {
    if (!Array.isArray(row.allowedNextStatuses)) return false;
    if (!row.allowedNextStatuses.every((status) => text(status))) return false;
    if (new Set(row.allowedNextStatuses).size !== row.allowedNextStatuses.length) return false;
  }
  return true;
}

export function validCustomerCase(
  value: unknown,
  customerId: string,
): value is CustomerComplianceCaseRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!text(customerId)) return false;
  const row = value as CustomerComplianceCaseRow;
  return (
    text(row.id) &&
    row.customerId === customerId &&
    text(row.caseNumber) &&
    text(row.category) &&
    text(row.severity) &&
    text(row.status) &&
    optionalFieldsValid(row)
  );
}

export function validQueueComplianceCase(value: unknown): value is CustomerComplianceCaseRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as CustomerComplianceCaseRow;
  return (
    text(row.id) &&
    text(row.customerId) &&
    text(row.caseNumber) &&
    text(row.category) &&
    text(row.severity) &&
    text(row.status) &&
    optionalFieldsValid(row)
  );
}
