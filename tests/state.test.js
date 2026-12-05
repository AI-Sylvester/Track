import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyAction, createInitialState, StateError, toPublicState } from '../src/state.js';
import { createApp } from '../src/server.js';
import { createNetlifyHandler } from '../netlify/functions/api.mjs';
import { getMyStopEstimate } from '../public/shared.js';

test('linear workflow 1 -> 32 through Start, On Location, Completed, Next Location', () => {
  let state = createInitialState('2026-12-25T16:30:00Z');
  assert.equal(state.stops.length, 32);
  assert.equal(state.eventStatus, 'not_started');

  state = applyAction(state, { action: 'start' }, '2026-12-25T16:31:00Z');
  assert.equal(state.eventStatus, 'in_progress');
  assert.equal(state.currentStopId, 1);
  assert.equal(state.stops[0].status, 'next_location');

  for (let i = 1; i <= 32; i += 1) {
    state = applyAction(state, { action: 'on_location' }, '2026-12-25T16:35:00Z');
    assert.equal(state.stops[i - 1].status, 'on_location');

    state = applyAction(state, { action: 'completed' }, '2026-12-25T16:40:00Z');
    assert.equal(state.stops[i - 1].status, 'completed');

    if (i < 32) {
      state = applyAction(state, { action: 'next_location' }, '2026-12-25T16:41:00Z');
      assert.equal(state.currentStopId, i + 1);
      assert.equal(state.stops[i].status, 'next_location');
    }
  }

  assert.equal(state.eventStatus, 'completed');
  assert.ok(state.stops.every((s) => s.status === 'completed'));
});

test('undo, skip, jump, and reset behave accurately', () => {
  let state = createInitialState();
  state = applyAction(state, { action: 'start' });
  state = applyAction(state, { action: 'skip' });
  assert.equal(state.stops[0].status, 'skipped');
  assert.equal(state.currentStopId, 2);
  assert.equal(state.stops[1].status, 'next_location');

  state = applyAction(state, { action: 'undo' });
  assert.equal(state.currentStopId, 1);
  assert.equal(state.stops[0].status, 'next_location');
  assert.equal(state.stops[1].status, 'upcoming');

  state = applyAction(state, { action: 'jump', stopId: 14 });
  assert.equal(state.currentStopId, 14);
  assert.equal(state.stops[13].status, 'next_location');
  assert.equal(state.stops[0].status, 'upcoming');

  state = applyAction(state, { action: 'reset' });
  assert.equal(state.eventStatus, 'not_started');
  assert.equal(state.currentStopId, null);
  assert.ok(state.stops.every((s) => s.status === 'upcoming'));
});

test('supports out-of-order jumps (7 -> 2) and reverse stepping (18 -> 17 -> 16)', () => {
  let state = createInitialState();
  state = applyAction(state, { action: 'start' });
  state = applyAction(state, { action: 'jump', stopId: 7 });
  state = applyAction(state, { action: 'on_location' });

  // While On Location at #7, queue #2 via Choose #
  state = applyAction(state, { action: 'set_next_stop', stopId: 2 });
  assert.equal(state.currentStopId, 7);
  assert.equal(state.queuedNextStopId, 2);

  // Advancing Next Location completes #7 and moves to #2
  state = applyAction(state, { action: 'next_location' });
  assert.equal(state.stops[6].status, 'completed');
  assert.equal(state.currentStopId, 2);
  assert.equal(state.stops[1].status, 'next_location');
  assert.equal(state.queuedNextStopId, null);

  // Jump to #18 and step backwards 18 -> 17 -> 16
  state = applyAction(state, { action: 'jump', stopId: 18 });
  state = applyAction(state, { action: 'on_location' });
  state = applyAction(state, { action: 'next_location', direction: 'prev' });
  assert.equal(state.stops[17].status, 'completed');
  assert.equal(state.currentStopId, 17);
  assert.equal(state.stops[16].status, 'next_location');

  state = applyAction(state, { action: 'on_location' });
  state = applyAction(state, { action: 'next_location', direction: 'prev' });
  assert.equal(state.stops[16].status, 'completed');
  assert.equal(state.currentStopId, 16);
  assert.equal(state.stops[15].status, 'next_location');
});

test('getMyStopEstimate computes stops to reach user house accurately', () => {
  let state = createInitialState();
  let pub = toPublicState(state);
  assert.equal(getMyStopEstimate(pub.stops[0], pub).headline, 'First House');
  assert.equal(getMyStopEstimate(pub.stops[9], pub).headline, '10 houses away');

  state = applyAction(state, { action: 'start' });
  state = applyAction(state, { action: 'jump', stopId: 6 });
  state = applyAction(state, { action: 'on_location' });
  pub = toPublicState(state);

  assert.equal(getMyStopEstimate(pub.stops[5], pub).headline, 'Here Now');
  assert.equal(getMyStopEstimate(pub.stops[6], pub).headline, '1 house away');
  assert.equal(getMyStopEstimate(pub.stops[7], pub).headline, '2 houses away');

  // Queue #2 while singing at #6
  state = applyAction(state, { action: 'set_next_stop', stopId: 2 });
  pub = toPublicState(state);
  assert.equal(getMyStopEstimate(pub.stops[1], pub).headline, '1 house away');
  assert.match(getMyStopEstimate(pub.stops[1], pub).detail, /Queued/);
});

test('prevents invalid transitions with StateError', () => {
  const initial = createInitialState();
  assert.throws(() => applyAction(initial, { action: 'on_location' }), StateError);

  const started = applyAction(initial, { action: 'start' });
  assert.throws(() => applyAction(started, { action: 'next_location' }), StateError);
});

test('HTTP API enforces admin PIN and broadcasts updates via SSE', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carols-test-'));
  const dataFile = path.join(tmpDir, 'state.json');
  const { app } = createApp({ dataFile, adminPin: '9999' });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Public HTML & static assets check
    for (const assetPath of ['/', '/admin', '/styles.css', '/shared.js', '/app.js', '/admin.js', '/images/santa.png']) {
      const assetRes = await fetch(`${baseUrl}${assetPath}`);
      assert.equal(assetRes.status, 200, `Expected 200 for ${assetPath}`);
    }

    // Public state check
    const initialRes = await fetch(`${baseUrl}/api/state`);
    assert.equal(initialRes.status, 200);
    const initialJson = await initialRes.json();
    assert.equal(initialJson.counts.total, 32);
    assert.equal(initialJson.event.status, 'not_started');

    // Wrong PIN rejected
    const badVerify = await fetch(`${baseUrl}/api/admin/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    });
    assert.equal(badVerify.status, 401);

    const badAction = await fetch(`${baseUrl}/api/admin/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-pin': '0000',
      },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(badAction.status, 401);

    // Connect SSE stream and verify live broadcast on admin action
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/stream`, { signal: controller.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    const firstText = decoder.decode(firstChunk.value);
    assert.match(firstText, /event: state/);

    const startRes = await fetch(`${baseUrl}/api/admin/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-pin': '9999',
      },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(startRes.status, 200);
    const startedJson = await startRes.json();
    assert.equal(startedJson.event.status, 'in_progress');
    assert.equal(startedJson.currentStopId, 1);

    const secondChunk = await reader.read();
    const secondText = decoder.decode(secondChunk.value);
    assert.match(secondText, /"currentStopId":1/);
    assert.match(secondText, /"status":"next_location"/);

    controller.abort();
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Netlify serverless handler persists state in blob store and enforces PIN', async () => {
  const memory = new Map();
  const mockStore = {
    async get(key) {
      return memory.has(key) ? JSON.parse(memory.get(key)) : null;
    },
    async setJSON(key, val) {
      memory.set(key, JSON.stringify(val));
    },
  };
  const handler = createNetlifyHandler({
    getBlobStore: () => mockStore,
    getAdminPin: () => '4321',
  });

  const stateRes = await handler(new Request('https://example.netlify.app/api/state'));
  assert.equal(stateRes.status, 200);
  const initial = await stateRes.json();
  assert.equal(initial.counts.total, 32);
  assert.equal(initial.event.status, 'not_started');

  const unauthRes = await handler(
    new Request('https://example.netlify.app/api/admin/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-pin': '0000' },
      body: JSON.stringify({ action: 'start' }),
    })
  );
  assert.equal(unauthRes.status, 401);

  const startRes = await handler(
    new Request('https://example.netlify.app/api/admin/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-pin': '4321' },
      body: JSON.stringify({ action: 'start' }),
    })
  );
  assert.equal(startRes.status, 200);
  const started = await startRes.json();
  assert.equal(started.event.status, 'in_progress');
  assert.equal(started.currentStopId, 1);

  const reloadRes = await handler(new Request('https://example.netlify.app/api/state'));
  const reloaded = await reloadRes.json();
  assert.equal(reloaded.event.status, 'in_progress');
  assert.equal(reloaded.stops[0].status, 'next_location');
});
