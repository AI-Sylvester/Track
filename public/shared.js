export const STATUS_LABELS = {
  upcoming: 'Upcoming',
  next_location: 'Next Location',
  on_location: 'On Location',
  completed: 'Completed',
  skipped: 'Skipped',
};

export function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function startLiveClock(elementId = 'currentTimeText') {
  const el = document.getElementById(elementId);
  if (!el) return () => {};

  function update() {
    el.textContent = new Date().toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  update();
  const timer = setInterval(update, 1000);
  return () => clearInterval(timer);
}

export function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderStatusBadge(status) {
  const label = STATUS_LABELS[status] || status;
  return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}

export function getNextUpcomingStop(state) {
  if (!state || !Array.isArray(state.stops)) return null;
  if (state.queuedNextStopId) {
    const queued = state.stops.find(
      (s) =>
        s.id === state.queuedNextStopId &&
        s.id !== state.currentStopId &&
        s.status === 'upcoming'
    );
    if (queued) return queued;
  }
  const currentId = state.currentStopId ?? 0;
  return (
    state.stops.find((s) => s.id > currentId && s.status === 'upcoming') ||
    state.stops.find((s) => s.status === 'upcoming') ||
    null
  );
}

export function getPrevUpcomingStop(state) {
  if (!state || !Array.isArray(state.stops) || !state.currentStopId) return null;
  for (let i = state.stops.length - 1; i >= 0; i -= 1) {
    const s = state.stops[i];
    if (s.id < state.currentStopId && s.status === 'upcoming') {
      return s;
    }
  }
  return null;
}

export function getOrderedUpcomingStops(state) {
  if (!state || !Array.isArray(state.stops)) return [];
  const upcoming = state.stops.filter((s) => s.status === 'upcoming');
  if (upcoming.length === 0) return [];

  const queued = state.queuedNextStopId
    ? upcoming.find((s) => s.id === state.queuedNextStopId) || null
    : null;
  const anchorId = queued ? queued.id : (state.currentStopId ?? 0);

  const afterAnchor = upcoming.filter((s) => s.id > anchorId && (!queued || s.id !== queued.id));
  const beforeAnchor = upcoming.filter((s) => s.id < anchorId && (!queued || s.id !== queued.id));

  return queued ? [queued, ...afterAnchor, ...beforeAnchor] : [...afterAnchor, ...beforeAnchor];
}

export function getMyStopEstimate(stop, state) {
  if (!stop || !state) return null;
  const total = state.stops?.length || 32;

  if (state.event.status === 'not_started') {
    const ahead = stop.id - 1;
    return {
      headline: ahead === 0 ? 'First House' : `${stop.id} houses away`,
      detail:
        ahead === 0
          ? 'Starts at 4:30 PM from your house'
          : `${ahead} ${ahead === 1 ? 'house' : 'houses'} before yours • House #${stop.id} of ${total}`,
      tone: 'upcoming',
    };
  }

  if (stop.status === 'on_location') {
    return {
      headline: 'Here Now',
      detail: stop.arrivedAt
        ? `Carolers are at your house (arrived ${formatTime(stop.arrivedAt)})`
        : 'Carolers are singing at your house now',
      tone: 'on_location',
    };
  }

  if (stop.status === 'next_location') {
    return {
      headline: 'On the Way',
      detail: 'Next house — get ready!',
      tone: 'next_location',
    };
  }

  if (stop.status === 'completed') {
    return {
      headline: 'Visited',
      detail: stop.completedAt
        ? `Carolers visited at ${formatTime(stop.completedAt)}`
        : 'Carol visit completed',
      tone: 'completed',
    };
  }

  if (stop.status === 'skipped') {
    return {
      headline: 'Skipped',
      detail: 'Marked skipped for now',
      tone: 'skipped',
    };
  }

  const ordered = getOrderedUpcomingStops(state);
  const queueIndex = ordered.findIndex((s) => s.id === stop.id);
  const current = state.stops.find((s) => s.id === state.currentStopId) || null;
  const currentInTransit = current && current.status === 'next_location' ? 1 : 0;
  const housesAhead = (queueIndex >= 0 ? queueIndex : 0) + currentInTransit;
  const stopsToReach = housesAhead + 1;
  const isQueued = state.queuedNextStopId === stop.id;

  return {
    headline: stopsToReach === 1 ? '1 house away' : `${stopsToReach} houses away`,
    detail: isQueued
      ? `Next up after current house (Queued) • House #${stop.id} of ${total}`
      : housesAhead === 0
        ? `Next up after current house • House #${stop.id} of ${total}`
        : `${housesAhead} ${housesAhead === 1 ? 'house' : 'houses'} before yours • House #${stop.id} of ${total}`,
    tone: isQueued ? 'next_location' : 'upcoming',
  };
}

export function subscribeLiveState({ onState, onConnectionChange }) {
  let eventSource = null;
  let pollTimer = null;
  let sseActive = false;
  let stopped = false;

  function schedulePoll(intervalMs) {
    clearInterval(pollTimer);
    if (stopped) return;
    pollTimer = setInterval(fetchOnce, intervalMs);
  }

  async function fetchOnce() {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        onConnectionChange?.(true);
        onState(data);
      } else if (!sseActive) {
        onConnectionChange?.(false);
      }
    } catch {
      if (!sseActive) {
        onConnectionChange?.(false);
      }
    }
  }

  function connect() {
    if (eventSource) eventSource.close();
    eventSource = new EventSource('/api/stream');

    eventSource.addEventListener('open', () => {
      sseActive = true;
      onConnectionChange?.(true);
      schedulePoll(30000);
    });

    eventSource.addEventListener('state', (event) => {
      try {
        const parsed = JSON.parse(event.data);
        sseActive = true;
        onConnectionChange?.(true);
        onState(parsed);
      } catch {
        // Ignore malformed payloads.
      }
    });

    eventSource.addEventListener('error', () => {
      if (!sseActive) {
        // Serverless host (e.g., Netlify) without persistent SSE: switch cleanly to 4s polling.
        eventSource.close();
        schedulePoll(4000);
        return;
      }
      sseActive = false;
      onConnectionChange?.(false);
      schedulePoll(4000);
    });
  }

  fetchOnce();
  connect();
  schedulePoll(4000);

  return () => {
    stopped = true;
    clearInterval(pollTimer);
    if (eventSource) eventSource.close();
  };
}
