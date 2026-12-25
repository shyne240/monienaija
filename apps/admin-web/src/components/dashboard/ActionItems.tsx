import { NavIcon } from '../../screens/authenticated/NavIcons';
import React from 'react';
import { ApiClient } from '../../services/api-client';
import { useWidgetData } from './useWidgetData';
import { isStatusCountData, type StatusCountData } from './widget-validation';

interface Props {
  canKyc: boolean;
  canSupport: boolean;
  canApprovals: boolean;
  onNavigate: (view: 'kycQueue' | 'support' | 'approvalsInbox') => void;
  onAgents?: (options?: { openApplications?: boolean }) => void;
  canAgentNetwork?: boolean;
  canAgentOnboarding?: boolean;
}

function KycItems({ onNavigate }: { onNavigate: Props['onNavigate'] }) {
  const { data, loading, error } = useWidgetData<StatusCountData>(async () => {
    const response: unknown = await ApiClient.get(
      '/internal/a2/workforce/dashboard/widgets/kyc-queue-summary',
    );
    if (!isStatusCountData(response, 'kyc-queue-summary'))
      throw new Error('The KYC numbers could not be read');
    return response as StatusCountData;
  }, []);
  return (
    <div className="one-action-item">
      <span aria-hidden="true">
        <NavIcon name="compliance" />
      </span>
      <button type="button" onClick={() => onNavigate('kycQueue')}>
        KYC reviews
      </button>
      <span>
        {loading
          ? 'Loading…'
          : error
            ? 'Unavailable'
            : `${(data?.byStatus ?? [])
                .filter((row) => ['PENDING', 'MANUAL_REVIEW', 'IN_PROGRESS'].includes(row.status))
                .reduce((sum, row) => sum + row.count, 0)} waiting`}
      </span>
    </div>
  );
}
function SupportItems({ onNavigate }: { onNavigate: Props['onNavigate'] }) {
  const { data, loading, error } = useWidgetData<number>(async () => {
    const response: any = await ApiClient.get(
      '/internal/support/tickets?page=1&limit=1&status=OPEN',
    );
    if (
      !response ||
      !Array.isArray(response.items) ||
      !response.pagination ||
      response.pagination.page !== 1 ||
      response.pagination.limit !== 1 ||
      !Number.isSafeInteger(response.pagination.total) ||
      response.pagination.total < 0 ||
      response.items.length > Math.min(1, response.pagination.total) ||
      response.items.some((ticket: any) => ticket.status !== 'OPEN')
    )
      throw new Error('The support cases could not be read');
    return response.pagination.total;
  }, []);
  return (
    <div className="one-action-item">
      <span aria-hidden="true">
        <NavIcon name="support" />
      </span>
      <button type="button" onClick={() => onNavigate('support')}>
        Support cases
      </button>
      <span>{loading ? 'Loading…' : error ? 'Unavailable' : `${data} open`}</span>
    </div>
  );
}
function ApprovalsItems({ onNavigate }: { onNavigate: Props['onNavigate'] }) {
  const { data, loading, error } = useWidgetData<number>(async () => {
    const response = (await ApiClient.get(
      '/internal/a2/workforce/approvals?status=REQUESTED&limit=1&offset=0',
    )) as { total?: unknown } | null;
    if (!response || !Number.isSafeInteger(response.total) || (response.total as number) < 0)
      throw new Error('The approvals could not be read');
    return response.total as number;
  }, []);
  return (
    <div className="one-action-item" data-testid="action-item-approvals">
      <span aria-hidden="true">
        <NavIcon name="decide" />
      </span>
      <button type="button" onClick={() => onNavigate('approvalsInbox')}>
        Approvals
      </button>
      <span data-testid="action-item-approvals-count">
        {loading ? 'Loading…' : error ? 'Open to see' : `${data} waiting`}
      </span>
    </div>
  );
}

export const ActionItems: React.FC<Props> = ({
  canKyc,
  canSupport,
  canApprovals,
  onNavigate,
  onAgents,
  canAgentNetwork,
  canAgentOnboarding,
}) => (
  <section className="one-action-queue" aria-label="Action items">
    <h2>Waiting for you</h2>
    {canKyc && <KycItems onNavigate={onNavigate} />}
    {canSupport && <SupportItems onNavigate={onNavigate} />}
    {canApprovals && <ApprovalsItems onNavigate={onNavigate} />}
    {onAgents && canAgentNetwork && (
      <div className="one-action-item">
        <span aria-hidden="true">
          <NavIcon name="agents" />
        </span>
        <button type="button" onClick={() => onAgents()}>
          Agents
        </button>
        <span>Open →</span>
      </div>
    )}
    {onAgents && canAgentOnboarding && (
      <div className="one-action-item">
        <span aria-hidden="true">
          <NavIcon name="agents" />
        </span>
        <button type="button" onClick={() => onAgents({ openApplications: true })}>
          Agent applications
        </button>
        <span>Review →</span>
      </div>
    )}
    {!canKyc &&
      !canSupport &&
      !canApprovals &&
      !(onAgents && (canAgentNetwork || canAgentOnboarding)) && <p>Nothing for your role.</p>}
  </section>
);
