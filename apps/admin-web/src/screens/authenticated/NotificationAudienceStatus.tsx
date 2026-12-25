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
    state: 'Existing customer-send flow with scope',
    control: 'Open a customer in Customer 360 to preview and confirm one message',
    enabled: true,
  },
  {
    audience: 'Agent',
    state: 'Push client/source integration open',
    control: 'Not enabled',
    enabled: false,
  },
  {
    audience: 'Staff',
    state: 'WebAuthn registration closed pending implementation',
    control: 'Not enabled',
    enabled: false,
  },
  {
    audience: 'Groups / bulk',
    state: 'Disabled · no approved audience model',
    control: 'Not enabled',
    enabled: false,
  },
];

const PRESERVES: readonly [string, string][] = [
  ['Custom message', 'Authorized individual send only'],
  ['Templates', 'Governed event templates'],
  ['Consent', 'Per-recipient/channel rules'],
  ['Security payload', 'Generic lock-screen-safe content'],
];

export const NotificationAudienceStatus: React.FC = () => (
  <div
    className="notif-audience"
    data-testid="notif-panel-audiences"
    role="region"
    aria-label="Customer, Agent and staff messaging"
    style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}
  >
    <section
      aria-label="Delivery and authority status"
      style={{ border: '1px solid #dde7e2', borderRadius: 8, padding: 16, background: '#fff' }}
    >
      <h3 style={{ margin: '0 0 4px', fontSize: 18 }}>Delivery and authority status</h3>
      <p style={{ margin: '0 0 12px', color: '#4b5b55', fontSize: 13 }}>
        The target audience is a requirement, not a claim that all channels are integrated.
      </p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
        <thead>
          <tr style={{ background: '#f0f5f2', textAlign: 'left' }}>
            <th scope="col" style={{ padding: '8px 10px' }}>
              Audience
            </th>
            <th scope="col" style={{ padding: '8px 10px' }}>
              Design / contract state
            </th>
            <th scope="col" style={{ padding: '8px 10px' }}>
              Control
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
              <td style={{ padding: '10px' }}>{row.state}</td>
              <td style={{ padding: '10px', color: row.enabled ? '#1f3b33' : '#6b7a74' }}>
                {row.enabled ? row.control : <span aria-disabled="true">{row.control}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div
        role="note"
        style={{
          marginTop: 14,
          padding: 12,
          background: '#fdf7e2',
          border: '1px solid #e8d9a0',
          borderRadius: 6,
          fontSize: 13,
        }}
      >
        <strong>No capability grant in the design.</strong> Agent and staff send functions, staff
        registration and bulk remain disabled until their approved implementations and acceptance
        exist.
      </div>
    </section>
    <aside
      aria-label="What this preserves"
      style={{
        border: '1px solid #dde7e2',
        borderRadius: 8,
        padding: 16,
        background: '#fff',
        alignSelf: 'start',
      }}
    >
      <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>What this preserves</h3>
      <dl
        style={{
          margin: 0,
          display: 'grid',
          gridTemplateColumns: 'auto 1fr',
          gap: '8px 12px',
          fontSize: 13,
        }}
      >
        {PRESERVES.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt style={{ color: '#6b7a74' }}>{k}</dt>
            <dd style={{ margin: 0, fontWeight: 600, textAlign: 'right' }}>{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </aside>
  </div>
);
