'use strict';

// This workstation profile exposes notification configuration, test registration and the customer
// journeys below. Money stays inside the isolated ledger: the only bank it can reach is the
// simulated one in local-bank-sandbox.cjs. Every other write stays shut.
const UUID = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const route = (method, path) => [
  method,
  new RegExp('^/api/v1/customers/' + path.replaceAll(':id', UUID) + '$'),
];
// Matched exactly by both this server and the phone relay. Each one still passes the
// application's own ownership, PIN, limit and idempotency checks.
const CUSTOMER_JOURNEYS = [
  route('POST', 'me/transfer-quotes'),
  route('POST', 'me/transfer-quotes/:id/confirm'),
  route('POST', 'me/banking/account-enquiry'),
  route('POST', 'me/banking/beneficiaries/bank-accounts'),
  route('PATCH', 'me/banking/beneficiaries/:id'),
  route('POST', 'me/withdrawal-commitments'),
  route('POST', 'me/beneficiaries'),
  route('PATCH', 'me/beneficiaries/:id'),
  route('POST', 'me/support/tickets'),
  route('POST', 'me/support/tickets/:id/messages'),
  route('POST', 'me/transaction-pin/change'),
  route('POST', 'me/password'),
  route('PATCH', 'me/profile'),
  route('POST', 'me/block'),
  route('POST', 'me/scheduled-transfers'),
  route('POST', 'me/scheduled-transfers/:id/cancel'),
  route('POST', 'me/sessions/revoke-others'),
  route('PATCH', ':id/preferences'),
  route('POST', 'credential-recovery/challenges'),
  route('POST', 'credential-recovery/challenges/verify'),
  route('POST', 'credential-recovery/complete'),
];
const permittedCustomerJourney = (method, path) =>
  CUSTOMER_JOURNEYS.some(([verb, pattern]) => verb === method && pattern.test(path));
// Staff answer and progress the support cases customers raise here.
const STAFF_SUPPORT_POST = new RegExp(
  `^/api/v1/internal/support/tickets/${UUID}/(assign|status|resolve|close|messages)$`,
);

function permittedRequest(method, rawUrl) {
  const path = rawUrl.split('?')[0];
  if (/%|\\|\.\./.test(path)) return false;
  if (method === 'GET' || method === 'HEAD') return true;
  if (
    method === 'POST' &&
    /^\/api\/v1\/customers\/registration-sessions\/(start|status|otp|otp\/verify|test-complete)$/.test(
      path,
    )
  )
    return true;
  if (method === 'POST' && /^\/api\/v1\/customers\/sessions(?:\/logout)?$/.test(path)) return true;
  if (permittedCustomerJourney(method, path)) return true;
  if (method === 'POST' && STAFF_SUPPORT_POST.test(path)) return true;
  // Staff suspend and reactivate customers, including one who blocked their own account.
  if (method === 'PATCH' && new RegExp(`^/api/v1/customers/${UUID}$`).test(path)) return true;
  if (method === 'POST' && path === '/api/v1/internal/a2/workforce/local-admin-sessions')
    return true;
  if (
    method === 'DELETE' &&
    /^\/api\/v1\/internal\/a2\/workforce\/sessions\/[a-f0-9-]+$/.test(path)
  )
    return true;
  if (
    method === 'POST' &&
    /^\/api\/v1\/internal\/a2\/workforce\/approvals\/[a-f0-9-]+\/(approve|reject)$/.test(path)
  )
    return true;
  return method === 'POST' && /^\/api\/v1\/internal\/notifications\//.test(path);
}

// The application's own credential-recovery text, word for word. No other message may be sent.
const RECOVERY_MESSAGE =
  /^MonieNaija: your recovery code to reset your (login passcode|transaction PIN) is \d{6}\. It expires in \d{1,2} minutes\. If you did not request this, contact support immediately\.$/;

// Any Nigerian mobile may receive its own registration or recovery code. Nothing else is sent.
const NIGERIAN_MOBILE = /^\+234[789]\d{9}$/;
function permittedSmsRequest(url, init) {
  const otp = url === 'https://api.robase.dev/v1/otp/send';
  const recovery = url === 'https://api.robase.dev/v1/sms/send';
  if ((!otp && !recovery) || init.method !== 'POST') return false;
  let body;
  try {
    body = JSON.parse(init.body);
  } catch {
    return false;
  }
  if (recovery)
    return (
      body.metadata?.event_type === 'customer.credentials.recovery_otp' &&
      NIGERIAN_MOBILE.test(body.phone_number) &&
      typeof body.message === 'string' &&
      RECOVERY_MESSAGE.test(body.message)
    );
  return (
    body.metadata?.event_type === 'customer.registration.phone_verification' &&
    NIGERIAN_MOBILE.test(body.phone_number) &&
    /^\d{6}$/.test(body.code) &&
    body.code_length === 6 &&
    Number.isInteger(body.ttl_seconds) &&
    body.ttl_seconds >= 1 &&
    body.ttl_seconds <= 300
  );
}

module.exports = { permittedCustomerJourney, permittedRequest, permittedSmsRequest };
