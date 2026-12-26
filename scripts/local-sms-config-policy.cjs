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
// Everything an agent does in the Agent app. The money is the test copy's own.
const AGENT_JOURNEYS = [
  'sessions',
  'sessions/logout',
  'credentials/rotate',
  'cash-in',
  'cash-out',
  'cash-out/(?:cancel-pending|reconciliation-handoff|recover|replacement-status)',
  'cash-to-cash',
  'cash-to-cash/(?:claim|claim-by-number|claims/recover-by-number|operation-handoff|recover-funding)',
  'me/transaction-pin(?:/change|/verify)?',
  'me/mfa-challenges',
  'me/push-tokens',
  'me/contact/phone',
  'me/transfer-quotes',
  `me/transfer-quotes/${UUID}/confirm`,
  'me/beneficiaries',
  'me/banking/(?:account-enquiry|bank-transfers|beneficiaries/bank-accounts|funding-account)',
  `me/support/tickets(?:/${UUID}/messages)?`,
].map((path) => new RegExp('^/api/v1/agents/' + path + '$'));
const AGENT_CHANGES = [
  'me/contact/notification-preferences',
  `me/beneficiaries/${UUID}(?:/saved)?`,
].map((path) => new RegExp('^/api/v1/agents/' + path + '$'));
const permittedAgentJourney = (method, path) =>
  (method === 'POST' ? AGENT_JOURNEYS : method === 'PATCH' ? AGENT_CHANGES : []).some((pattern) =>
    pattern.test(path),
  );
const permittedCustomerJourney = (method, path) =>
  permittedAgentJourney(method, path) ||
  CUSTOMER_JOURNEYS.some(([verb, pattern]) => verb === method && pattern.test(path));
// The Admin Web answers only on this computer and works on test money, so staff can run their whole
// day here. Each action still needs its own permission, reason and second person where the
// application asks for one. A page must never offer something this test copy then refuses, so all
// staff routes are open except the ones below: company keys and real identity or bank calls, the
// owner's emergency routes, and callbacks that only an outside company may make.
const STAFF_SHUT = new RegExp(
  '^/api/v1/internal/(?:' +
    [
      'a2/workforce/(?:bootstrap|super-admin)',
      'a2/workforce/sessions$',
      'kyc/providers',
      'kyc/review-workspace/customers/[^/]+/verify-identity',
      'banking/credential-profiles',
      'banking/governance',
      'maintenance',
      'partner-callbacks',
      'financial-context',
    ].join('|') +
    ')',
);
const STAFF_WORK = {
  test: (path) =>
    (/^\/api\/v1\/internal\//.test(path) && !STAFF_SHUT.test(path)) ||
    path === '/api/v1/fees/calculate' ||
    new RegExp(`^/api/v1/ledger/journals/${UUID}/(?:reversal|reversal-request)$`).test(path) ||
    new RegExp(`^/api/v1/wallets/${UUID}/ownership-resolution(?:/request)?$`).test(path) ||
    path === '/api/v1/wallets' ||
    new RegExp(`^/api/v1/agents/applications(?:/${UUID}(?:/submit)?)?$`).test(path) ||
    new RegExp(
      `^/api/v1/customers/${UUID}/(?:compliance-cases(?:/${UUID}(?:/(?:assignment|comment|evidence))?)?|wallets|restriction|configuration-recovery/recheck)$`,
    ).test(path),
};
const STAFF_CUSTOMER_RECORD = new RegExp(
  `^/api/v1/customers(?:/registration/otp(?:/verify)?|/${UUID}/(?:profile|registration-profile|address|addresses|contact-method|contact-methods|identity-document|identity-documents|preferences)(?:/${UUID})?(?:/verify)?)?$`,
);
const permittedStaffWork = (method, path) =>
  ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
  (STAFF_WORK.test(path) || STAFF_CUSTOMER_RECORD.test(path));

function permittedRequest(method, rawUrl) {
  const path = rawUrl.split('?')[0];
  // Staff ids carry an address, so ":", "/" and "@" may arrive escaped. No other escape is accepted.
  if (/%(?!3a|2f|40|2b)|\\|\.\./i.test(path)) return false;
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
  if (permittedStaffWork(method, path)) return true;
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

const STAFF_CODE_MESSAGE =
  /^MonieNaija: your Admin Web sign-in code is \d{6}\. It expires in 10 minutes\. Do not share it\.$/;

// The code an agent asks a customer for at the desk.
const DESK_CODE_MESSAGE =
  /^MonieNaija: your verification code is \d{6}\. It expires in \d{1,2} minutes\. Only share it with the agent serving you\. If you did not expect this, contact support\.$/;

// The "Send a test SMS" button, word for word.
const TEST_MESSAGE = 'MonieNaija: this is a test. SMS is working. You do not need to do anything.';

// Any Nigerian mobile may receive its own registration, recovery or staff sign-in code.
const NIGERIAN_MOBILE = /^\+234[789]\d{9}$/;
// Brevo, the email company the owner connected himself in Admin Web. Checking the account and the
// sender, and sending one email to one address, are the only calls let through.
function permittedEmailRequest(url, init) {
  if (init.method === 'GET')
    return url === 'https://api.brevo.com/v3/account' || url === 'https://api.brevo.com/v3/senders';
  if (url !== 'https://api.brevo.com/v3/smtp/email' || init.method !== 'POST') return false;
  try {
    const body = JSON.parse(init.body);
    return Array.isArray(body.to) && body.to.length === 1 && !body.cc && !body.bcc;
  } catch {
    return false;
  }
}

function permittedSmsRequest(url, init) {
  if (url.startsWith('https://api.brevo.com/')) return permittedEmailRequest(url, init);
  const otp = url === 'https://api.robase.dev/v1/otp/send';
  const recovery = url === 'https://api.robase.dev/v1/sms/send';
  if ((!otp && !recovery) || init.method !== 'POST') return false;
  let body;
  try {
    body = JSON.parse(init.body);
  } catch {
    return false;
  }
  if (recovery && typeof body.message === 'string' && DESK_CODE_MESSAGE.test(body.message))
    return NIGERIAN_MOBILE.test(body.phone_number);
  if (recovery && body.message === TEST_MESSAGE) return NIGERIAN_MOBILE.test(body.phone_number);
  if (recovery && body.metadata?.event_type === 'staff.sign_in_code')
    return (
      NIGERIAN_MOBILE.test(body.phone_number) &&
      typeof body.message === 'string' &&
      STAFF_CODE_MESSAGE.test(body.message)
    );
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
