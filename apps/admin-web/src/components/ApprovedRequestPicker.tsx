import React, { useCallback, useEffect, useState } from 'react';
import { Arena4OperationsApi } from '../services/arena4-operations-api';
import type { ApprovalRecord } from '../utils/approval-evaluation';
import { Button } from '../design-system/primitives';
import { plainWords } from '../utils/plain-words';
import { lagosDateTime } from '../utils/display-time';

function said(row: ApprovalRecord): string {
  const role = (row.policy?.requestDetails as { roleKey?: unknown } | undefined)?.roleKey;
  return typeof role === 'string'
    ? `${plainWords(role)}, asked ${lagosDateTime(row.requestedAt)}`
    : `Asked ${lagosDateTime(row.requestedAt)}${row.reason ? ` · ${row.reason}` : ''}`;
}

/**
 * Lets staff pick a request that has already been approved, instead of copying its internal ID.
 * The server still checks that the approval matches the exact change being made.
 */
export const ApprovedRequestPicker: React.FC<{
  actionType: string;
  value: string;
  onChange: (approvalId: string, request?: ApprovalRecord) => void;
  disabled?: boolean;
}> = ({ actionType, value, onChange, disabled = false }) => {
  const [rows, setRows] = useState<ApprovalRecord[] | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    setProblem('');
    try {
      const page = await Arena4OperationsApi.approvals({ status: 'APPROVED', actionType });
      setRows(page.items ?? []);
    } catch {
      setRows(null);
      setProblem('Approved requests could not be loaded.');
    }
  }, [actionType]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="mn-approved-pick">
      <label htmlFor="approved-request">Approved request</label>
      <div className="mn-approved-pick__row">
        <select
          id="approved-request"
          value={rows?.some((row) => row.id === value) ? value : ''}
          disabled={disabled || !rows?.length}
          onChange={(event) =>
            onChange(
              event.target.value,
              rows?.find((row) => row.id === event.target.value),
            )
          }
        >
          <option value="">
            {rows === null
              ? 'Not loaded'
              : rows.length === 0
                ? 'Nothing approved yet'
                : 'Choose the approved request'}
          </option>
          {(rows ?? []).map((row) => (
            <option key={row.id} value={row.id}>
              {said(row)}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" disabled={disabled} onClick={() => void load()}>
          Check again
        </Button>
      </div>
      {problem ? <p role="alert">{problem}</p> : null}
    </div>
  );
};
