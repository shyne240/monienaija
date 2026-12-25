import React, { useState } from 'react';
import { TransactionHistoryScreen } from './TransactionHistoryScreen';
import { TransactionObservabilityScreen } from './TransactionObservabilityScreen';
import { CashToCashOperationsScreen } from './CashToCashOperationsScreen';
import { useAuthStore } from '../../store/auth-store';
import './finance-money-workspace.css';

/**
 * Finance — money-movement workspace host.
 *
 * The approved Finance frames (F01–F06, F17, F19) are three related surfaces: the paginated
 * transaction history (F01's list sibling), the exact-reference transaction trace (F01–F02, F03,
 * F04, F17, F19), and the Cash-to-Cash investigation + receipt (F05, F06).
 *
 * They share one rail destination ("Transaction History") deliberately. Earlier rounds replaced
 * the separate cashIn / cashOut / cashToCashOps rail entries with a single unified history
 * destination, and regression tests assert those three rail keys stay absent. Rather than
 * resurrecting them, this host exposes the approved surfaces as contextual workspace tabs inside
 * the one destination: every tab is reached through the same `transaction.view` guard the rail
 * already applied, and the default tab is the history list so direct navigation is unchanged.
 */
export type FinanceMoneyTab = 'history' | 'trace' | 'cashToCash';

export interface FinanceMoneyWorkspaceProps {
  onNavigate?: (view: 'customers' | 'agents') => void;
  /** Deep link: open the trace tab pre-targeted at this exact transaction. */
  initialTransactionId?: string;
  initialTransactionType?: string;
  onOpenJournal?: (journalId: string) => void;
  onOpenSupport?: (context: {
    customerId?: string;
    transactionId?: string;
    reference?: string;
  }) => void;
  onOpenCustomerActivity?: (customerId: string) => void;
  onBackToReconciliation?: () => void;
}

export const FinanceMoneyWorkspace: React.FC<FinanceMoneyWorkspaceProps> = ({
  onNavigate,
  initialTransactionId,
  initialTransactionType,
  onOpenJournal,
  onOpenSupport,
  onOpenCustomerActivity,
  onBackToReconciliation,
}) => {
  const { principal } = useAuthStore();
  const canTrace = Boolean(
    principal &&
    typeof principal === 'object' &&
    ['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type) &&
    Array.isArray(principal.scopes) &&
    principal.scopes.includes('transaction.view'),
  );
  const deepLinkId =
    typeof initialTransactionId === 'string' && initialTransactionId.trim()
      ? initialTransactionId.trim()
      : undefined;
  const deepLinkType =
    typeof initialTransactionType === 'string' && initialTransactionType.trim()
      ? initialTransactionType.trim()
      : 'TRANSFER';
  const [selectedTab, setTab] = useState<FinanceMoneyTab>(
    canTrace && deepLinkId ? 'trace' : 'history',
  );
  const tab: FinanceMoneyTab = canTrace ? selectedTab : 'history';

  const tabs: Array<{ key: FinanceMoneyTab; label: string }> = [
    { key: 'history', label: 'All transactions' },
    { key: 'cashToCash', label: 'Cash to cash' },
    // Reached from a case or a journal that names one transaction; nobody has to type its ID.
    ...(deepLinkId ? [{ key: 'trace' as const, label: 'Linked transaction' }] : []),
  ];

  return (
    <div className="fin-money-workspace">
      {canTrace && (
        <div className="fin-money-workspace__tabs" role="tablist" aria-label="Transactions">
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              id={`finance-money-tab-${entry.key}`}
              aria-controls="finance-money-panel"
              aria-selected={tab === entry.key}
              className={
                tab === entry.key
                  ? 'fin-money-workspace__tab fin-money-workspace__tab--active'
                  : 'fin-money-workspace__tab'
              }
              onClick={() => setTab(entry.key)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}
      <div
        role="tabpanel"
        id="finance-money-panel"
        aria-labelledby={canTrace ? `finance-money-tab-${tab}` : undefined}
        aria-label={canTrace ? undefined : tabs.find((entry) => entry.key === tab)?.label}
      >
        {tab === 'history' && <TransactionHistoryScreen onOpenJournal={onOpenJournal} />}
        {tab === 'trace' && (
          <TransactionObservabilityScreen
            initialType={deepLinkType}
            onNavigate={onNavigate}
            onOpenHistory={() => setTab('history')}
            initialTransactionId={deepLinkId}
            onOpenJournal={onOpenJournal}
            onOpenSupport={onOpenSupport}
            onOpenCustomerActivity={onOpenCustomerActivity}
            onBackToReconciliation={onBackToReconciliation}
          />
        )}
        {tab === 'cashToCash' && <CashToCashOperationsScreen />}
      </div>
    </div>
  );
};
