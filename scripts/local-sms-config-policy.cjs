'use strict';

// This workstation profile exposes notification configuration, not financial writes.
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

function permittedSmsRequest(url, init, authorizedPhones = []) {
  if (url !== 'https://api.robase.dev/v1/otp/send' || init.method !== 'POST') return false;
  let body;
  try {
    body = JSON.parse(init.body);
  } catch {
    return false;
  }
  return (
    body.metadata?.event_type === 'customer.registration.phone_verification' &&
    /^\+234[789]\d{9}$/.test(body.phone_number) &&
    authorizedPhones.includes(body.phone_number) &&
    /^\d{6}$/.test(body.code) &&
    body.code_length === 6 &&
    Number.isInteger(body.ttl_seconds) &&
    body.ttl_seconds >= 1 &&
    body.ttl_seconds <= 300
  );
}

module.exports = { permittedRequest, permittedSmsRequest };
