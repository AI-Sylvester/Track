import { getStore } from '@netlify/blobs';
import { isPinValid } from '../../src/auth.js';
import { applyAction, createInitialState, StateError, toPublicState } from '../../src/state.js';
import { STOPS } from '../../src/stops.js';

const STORE_NAME = 'carols-tracker';
const STATE_KEY = 'state';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readOrInitState(blobStore) {
  try {
    const existing = await blobStore.get(STATE_KEY, { type: 'json' });
    if (existing && Array.isArray(existing.stops) && existing.stops.length === STOPS.length) {
      return existing;
    }
  } catch {
    // Fall back to fresh initial state if key doesn't exist yet.
  }
  const fresh = createInitialState();
  await blobStore.setJSON(STATE_KEY, fresh);
  return fresh;
}

export function createNetlifyHandler(options = {}) {
  const getBlobStore = options.getBlobStore || (() => getStore(STORE_NAME));
  const getAdminPin =
    options.getAdminPin ||
    (() => String(globalThis.Netlify?.env?.get('ADMIN_PIN') || process.env.ADMIN_PIN || '1225'));

  return async (req) => {
    const url = new URL(req.url);
    const route = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api');
    const adminPin = getAdminPin();

    if (req.method === 'GET' && route === '/api/health') {
      return jsonResponse({ ok: true, platform: 'netlify' });
    }

    if (req.method === 'GET' && route === '/api/state') {
      const blobStore = getBlobStore();
      const state = await readOrInitState(blobStore);
      return jsonResponse(toPublicState(state));
    }

    if (req.method === 'GET' && route === '/api/stream') {
      return jsonResponse(
        { error: 'SSE stream is not enabled on serverless; use polling on /api/state.' },
        501
      );
    }

    if (req.method === 'POST' && route === '/api/admin/verify') {
      let body = {};
      try {
        body = await req.json();
      } catch {
        body = {};
      }
      const pin = typeof body?.pin === 'string' ? body.pin : req.headers.get('x-admin-pin') ?? '';
      if (!isPinValid(pin, adminPin)) {
        return jsonResponse({ error: 'Incorrect PIN. Please try again.' }, 401);
      }
      return jsonResponse({ ok: true });
    }

    if (req.method === 'POST' && route === '/api/admin/action') {
      const pin = req.headers.get('x-admin-pin') ?? '';
      if (!isPinValid(pin, adminPin)) {
        return jsonResponse({ error: 'Invalid admin PIN.' }, 401);
      }

      let payload = {};
      try {
        payload = await req.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
      }

      try {
        const blobStore = getBlobStore();
        const current = await readOrInitState(blobStore);
        const next = applyAction(current, payload);
        await blobStore.setJSON(STATE_KEY, next);
        return jsonResponse(toPublicState(next));
      } catch (err) {
        if (err instanceof StateError) {
          return jsonResponse({ error: err.message }, err.statusCode);
        }
        return jsonResponse({ error: 'Unexpected server error.' }, 500);
      }
    }

    return jsonResponse({ error: 'Not found.' }, 404);
  };
}

const handler = createNetlifyHandler();
export default handler;

export const config = {
  path: '/api/*',
};
