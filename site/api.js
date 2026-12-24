// Talks to the script. Used by the page and the service worker.

import { get, set } from './db.js';

export class ApiError extends Error {
  constructor(message, { offline = false, code } = {}) {
    super(message);
    this.offline = offline;
    this.code = code;
  }
}

const NO_ANSWER = 'Could not reach the script. Check your connection. If that is fine, check that the script is deployed with access for "Anyone".';

export async function callWith({ url, key }, action, params = {}) {
  let text;
  try {
    // Sent as plain text: Apps Script cannot answer the check that browsers make
    // before sending JSON to another site.
    const response = await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ ...params, key, action }),
      signal: AbortSignal.timeout(60000),
    });
    text = await response.text();
  } catch {
    throw new ApiError(NO_ANSWER, { offline: true });
  }
  let reply;
  try {
    reply = JSON.parse(text);
  } catch {
    // Google shows an HTML page when the script is overloaded or not public.
    throw new ApiError('Google answered with a page instead of data. Try again in a minute. If it keeps happening, check the script\'s deployment.', { offline: true });
  }
  if (!reply.ok) throw new ApiError(reply.error, { code: reply.code });
  return reply.state;
}

export async function call(action, params) {
  const connection = await get('connection');
  if (!connection) throw new ApiError('This device is not connected.', { code: 'key' });
  const state = await callWith(connection, action, params);
  await set('state', state);
  return state;
}
