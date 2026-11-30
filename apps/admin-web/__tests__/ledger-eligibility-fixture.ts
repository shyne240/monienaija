import { FinanceOperationsApi, ReversalEligibility } from '../src/services/finance-operations-api';
import { useAuthStore } from '../src/store/auth-store';

// Ledger write tests use a real-shaped eligibility read, independent of the base-journal read.
export function eligibleJournal(journalId: string): ReversalEligibility {
  const maker = useAuthStore.getState().principal?.roles.includes('FINANCE_PREPARER') === true;
  return {
    journalId,
    eligible: true,
    nextAction: maker ? 'REQUEST_REVERSAL' : 'EXECUTE_REVERSAL',
    nextActionLabel: maker ? 'Request governed reversal' : 'Execute the approved reversal',
    reasonCode: maker ? 'ELIGIBLE_TO_REQUEST' : 'APPROVED_AWAITING_EXECUTION',
    reason: 'Synthetic eligibility',
    permissions: { canView: true, canRequest: maker, canExecute: !maker },
    approval: null,
    blockers: [],
    governance: {
      actionType: 'LEDGER_JOURNAL_REVERSAL',
      resourceType: 'LEDGER_JOURNAL',
      makerRole: 'FINANCE_PREPARER',
      checkerRole: 'FINANCE_CONTROLLER',
      note: 'Governed reversal.',
    },
  };
}
export function mockEligibility() {
  return jest
    .spyOn(FinanceOperationsApi, 'reversalEligibility')
    .mockImplementation(async (id) => eligibleJournal(id));
}
