import { plainWords } from '../../utils/plain-words';
import React from 'react';

/**
 * Administration N12 — Customer, Agent & staff messaging (approved frame N12).
 *
 * Presentation of the delivery and authority state per audience. It makes no API call and carries no
 * send control of its own:
 *  - Customer: the individual customer-send flow exists in Customer 360 (preview, then confirm, scoped
 *    to the customer). It is reached from that customer's record, not from this page.
 *  - Agent: the push client/source integration is open. No agent send function is registered.
 *  - Staff: WebAuthn registration is closed pending implementation. No staff send exists.
 *  - Groups / bulk: disabled, no approved audience model.
 * Nothing on this page sends, previews or grants a capability.
 */

interface AudienceRow {
  audience: string;
  state: string;
  control: string;
  enabled: boolean;
}

const ROWS: readonly AudienceRow[] = [
  {
    audience: 'Customer',
    state: 'Ready',
    control: 'Open the customer’s page and choose Send a message',
    enabled: true,
  },
  { audience: 'Agent', state: 'Not ready', control: 'Needs the agent app first', enabled: false },
  { audience: 'Staff', state: 'Not ready', control: 'Not built yet', enabled: false },
  { audience: 'Many people at once', state: 'Not ready', control: 'Not built yet', enabled: false },
];

export const NotificationAudienceStatus: React.FC = () => (
  <div
    className="notif-audience"
    data-testid="notif-panel-audiences"
    role="region"
    aria-label="Customer, Agent and staff messaging"
    style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1fr)' }}
  >
    <section
      aria-label="Delivery and authority status"
      style={{ border: '1px solid #dde7e2', borderRadius: 8, padding: 16, background: '#fff' }}
    >
      <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>Who can we message?</h3>
      <p style={{ margin: '0 0 12px', color: '#4b5b55', fontSize: 13 }}>
        One person at a time for now.
      </p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ background: '#f0f5f2', textAlign: 'left' }}>
            <th scope="col" style={{ padding: '8px 10px' }}>
              Who
            </th>
            <th scope="col" style={{ padding: '8px 10px' }}>
              State
            </th>
            <th scope="col" style={{ padding: '8px 10px' }}>
              How
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr
              key={row.audience}
              data-testid={`notif-audience-${row.audience.replace(/[^a-z]+/gi, '-').toLowerCase()}`}
              style={{ borderTop: '1px solid #e6eeea' }}
            >
              <td style={{ padding: '10px' }}>{row.audience}</td>
              <td style={{ padding: '10px' }}>{plainWords(row.state)}</td>
              <td style={{ padding: '10px', color: row.enabled ? '#1f3b33' : '#6b7a74' }}>
                {row.enabled ? row.control : <span aria-disabled="true">{row.control}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  </div>
);
