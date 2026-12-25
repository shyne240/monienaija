'use strict';

// Persist only closed categories, never vendor prose, headers, destinations or keys.
function summarizeResponse(body) {
  const fields = ['phone_number', 'message', 'metadata', 'sender_id', 'idempotency_key'];
  const serialized = JSON.stringify(body ?? null).toLowerCase();
  return {
    jsonObject: Boolean(body && typeof body === 'object' && !Array.isArray(body)),
    errorEnvelope: Boolean(body && typeof body === 'object' && body.error),
    validationEnvelope: Boolean(body && typeof body === 'object' && (body.detail || body.errors)),
    mentionedFields: fields.filter((field) => serialized.includes(field)),
    categories: [
      ['sender', /sender/],
      ['credit_or_balance', /credit|balance/],
      ['authentication', /unauthori|api.key|authentication/],
      ['idempotency', /idempoten/],
      ['request_validation', /validat|missing|required|unprocessable/],
    ]
      .filter(([, pattern]) => pattern.test(serialized))
      .map(([name]) => name),
  };
}

function observedFetch(fetchImpl, record) {
  return async (url, init) => {
    // Explicit byte length avoids gateways interpreting a chunked JSON body as absent.
    const request = {
      ...init,
      headers: {
        ...init.headers,
        'Content-Length': String(Buffer.byteLength(init.body || '', 'utf8')),
      },
    };
    record({ phase: 'request_started' });
    let response;
    try {
      response = await fetchImpl(url, request);
    } catch {
      record({ phase: 'transport_failed' });
      throw new Error('LOCAL_ROBASE_TRANSPORT_FAILURE');
    }
    let body;
    let jsonParsed = true;
    try {
      body = await response.json();
    } catch {
      jsonParsed = false;
    }
    record({
      phase: 'http_response',
      status: response.status,
      jsonParsed,
      ...summarizeResponse(body),
    });
    return {
      ok: response.ok,
      status: response.status,
      json: async () => {
        if (!jsonParsed) throw new Error('NON_JSON_PROVIDER_RESPONSE');
        return body;
      },
    };
  };
}

module.exports = { observedFetch, summarizeResponse };
