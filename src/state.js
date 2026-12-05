import fs from 'node:fs';
import path from 'node:path';
import { EVENT_INFO, STOPS } from './stops.js';

const MAX_HISTORY = 60;
export const VALID_STATUSES = new Set([
  'upcoming',
  'next_location',
  'on_location',
  'completed',
  'skipped',
]);

export function createInitialState(now = new Date().toISOString()) {
  return {
    eventStatus: 'not_started', // 'not_started' | 'in_progress' | 'completed'
    currentStopId: null,
    queuedNextStopId: null,
    startedAt: null,
    finishedAt: null,
    updatedAt: now,
    stops: STOPS.map((stop) => ({
      id: stop.id,
      family: stop.family,
      status: 'upcoming',
      arrivedAt: null,
      completedAt: null,
    })),
    history: [],
  };
}

function cloneSnapshot(state) {
  return {
    eventStatus: state.eventStatus,
    currentStopId: state.currentStopId,
    queuedNextStopId: state.queuedNextStopId ?? null,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    updatedAt: state.updatedAt,
    stops: state.stops.map((s) => ({ ...s })),
  };
}

function pushHistory(state) {
  const history = [...(state.history || []), cloneSnapshot(state)];
  if (history.length > MAX_HISTORY) {
    history.shift();
  }
  return history;
}

function getStop(state, stopId) {
  return state.stops.find((s) => s.id === stopId) || null;
}

function findNextUpcomingStop(stops, afterId) {
  const forward = stops.find((s) => s.id > (afterId ?? 0) && s.status === 'upcoming');
  if (forward) return forward;
  return stops.find((s) => s.status === 'upcoming') || null;
}

function findPrevUpcomingStop(stops, beforeId) {
  if (!beforeId) return null;
  for (let i = stops.length - 1; i >= 0; i -= 1) {
    const s = stops[i];
    if (s.id < beforeId && s.status === 'upcoming') {
      return s;
    }
  }
  return null;
}

function clearActiveMarkers(stops, keepId) {
  for (const s of stops) {
    if (s.id !== keepId && (s.status === 'next_location' || s.status === 'on_location')) {
      s.status = 'upcoming';
    }
  }
}

function finalizeIfAllDone(state, now) {
  const anyOpen = state.stops.some(
    (s) => s.status === 'upcoming' || s.status === 'next_location' || s.status === 'on_location'
  );
  if (!anyOpen) {
    state.eventStatus = 'completed';
    state.finishedAt = state.finishedAt || now;
    state.queuedNextStopId = null;
  } else if (state.eventStatus === 'completed') {
    state.eventStatus = 'in_progress';
    state.finishedAt = null;
  }
}

export class StateError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function applyAction(prevState, payload, now = new Date().toISOString()) {
  const { action, stopId, status, direction } = payload || {};
  const next = cloneSnapshot(prevState);
  next.history = prevState.history ? [...prevState.history] : [];

  switch (action) {
    case 'start': {
      if (prevState.eventStatus !== 'not_started') {
        throw new StateError('Event has already started.');
      }
      next.history = pushHistory(prevState);
      next.eventStatus = 'in_progress';
      next.startedAt = now;
      next.finishedAt = null;
      next.currentStopId = 1;
      next.queuedNextStopId = null;
      const first = getStop(next, 1);
      first.status = 'next_location';
      next.updatedAt = now;
      return next;
    }

    case 'on_location': {
      if (prevState.eventStatus !== 'in_progress') {
        throw new StateError('Start the event first.');
      }
      const targetId = Number.isInteger(stopId) ? stopId : next.currentStopId;
      const stop = getStop(next, targetId);
      if (!stop) {
        throw new StateError('No active stop selected.');
      }
      next.history = pushHistory(prevState);
      clearActiveMarkers(next.stops, stop.id);
      next.currentStopId = stop.id;
      if (next.queuedNextStopId === stop.id) {
        next.queuedNextStopId = null;
      }
      stop.status = 'on_location';
      stop.arrivedAt = stop.arrivedAt || now;
      stop.completedAt = null;
      next.updatedAt = now;
      return next;
    }

    case 'completed': {
      if (prevState.eventStatus !== 'in_progress') {
        throw new StateError('Start the event first.');
      }
      const targetId = Number.isInteger(stopId) ? stopId : next.currentStopId;
      const stop = getStop(next, targetId);
      if (!stop) {
        throw new StateError('No active stop selected.');
      }
      next.history = pushHistory(prevState);
      next.currentStopId = stop.id;
      if (next.queuedNextStopId === stop.id) {
        next.queuedNextStopId = null;
      }
      stop.status = 'completed';
      stop.arrivedAt = stop.arrivedAt || now;
      stop.completedAt = now;
      finalizeIfAllDone(next, now);
      next.updatedAt = now;
      return next;
    }

    case 'next_location': {
      if (prevState.eventStatus !== 'in_progress') {
        throw new StateError('Start the event first.');
      }
      const current = getStop(next, next.currentStopId);
      if (!current) {
        throw new StateError('No active stop selected.');
      }
      if (current.status === 'next_location' && !Number.isInteger(stopId) && direction !== 'prev') {
        throw new StateError('Mark current stop On Location, Completed, or Skipped before moving to Next Location.');
      }

      next.history = pushHistory(prevState);
      if (current.status === 'on_location') {
        current.status = 'completed';
        current.completedAt = now;
      }

      let target = null;
      if (Number.isInteger(stopId)) {
        target = getStop(next, stopId);
      } else if (direction === 'prev') {
        target = findPrevUpcomingStop(next.stops, current.id);
      } else {
        const queued = next.queuedNextStopId ? getStop(next, next.queuedNextStopId) : null;
        if (queued && queued.id !== current.id && queued.status === 'upcoming') {
          target = queued;
        } else {
          target = findNextUpcomingStop(next.stops, current.id);
        }
      }

      if (!target) {
        if (direction === 'prev') {
          throw new StateError('No earlier upcoming stop available.');
        }
        next.queuedNextStopId = null;
        finalizeIfAllDone(next, now);
        next.updatedAt = now;
        return next;
      }

      clearActiveMarkers(next.stops, target.id);
      target.status = 'next_location';
      target.completedAt = null;
      next.currentStopId = target.id;
      next.queuedNextStopId = null;
      finalizeIfAllDone(next, now);
      next.updatedAt = now;
      return next;
    }

    case 'set_next_stop': {
      const parsedId = Number(stopId);
      const target = getStop(next, parsedId);
      if (!target) {
        throw new StateError('Invalid stop number.');
      }

      next.history = pushHistory(prevState);

      if (next.eventStatus === 'not_started') {
        next.eventStatus = 'in_progress';
        next.startedAt = now;
        next.finishedAt = null;
        next.currentStopId = target.id;
        next.queuedNextStopId = null;
        target.status = 'next_location';
        next.updatedAt = now;
        return next;
      }

      const current = getStop(next, next.currentStopId);
      if (current && current.status === 'on_location' && target.id !== current.id) {
        if (target.status === 'completed' || target.status === 'skipped') {
          target.status = 'upcoming';
          target.completedAt = null;
        }
        next.queuedNextStopId = target.id;
        next.updatedAt = now;
        return next;
      }

      clearActiveMarkers(next.stops, target.id);
      if (current && current.status === 'next_location' && current.id !== target.id) {
        current.status = 'upcoming';
      }
      target.status = 'next_location';
      target.completedAt = null;
      next.currentStopId = target.id;
      next.queuedNextStopId = null;
      finalizeIfAllDone(next, now);
      next.updatedAt = now;
      return next;
    }

    case 'skip': {
      if (prevState.eventStatus !== 'in_progress') {
        throw new StateError('Start the event first.');
      }
      const targetId = Number.isInteger(stopId) ? stopId : next.currentStopId;
      const stop = getStop(next, targetId);
      if (!stop) {
        throw new StateError('Stop not found.');
      }
      next.history = pushHistory(prevState);
      stop.status = 'skipped';
      stop.completedAt = null;

      const queued = next.queuedNextStopId ? getStop(next, next.queuedNextStopId) : null;
      const upcoming =
        queued && queued.id !== stop.id && queued.status === 'upcoming'
          ? queued
          : findNextUpcomingStop(next.stops, stop.id);

      if (upcoming) {
        clearActiveMarkers(next.stops, upcoming.id);
        upcoming.status = 'next_location';
        next.currentStopId = upcoming.id;
        next.queuedNextStopId = null;
      } else {
        next.currentStopId = stop.id;
        next.queuedNextStopId = null;
        finalizeIfAllDone(next, now);
      }
      next.updatedAt = now;
      return next;
    }

    case 'jump': {
      const parsedId = Number(stopId);
      const stop = getStop(next, parsedId);
      if (!stop) {
        throw new StateError('Invalid stop number.');
      }
      next.history = pushHistory(prevState);
      if (next.eventStatus === 'not_started') {
        next.eventStatus = 'in_progress';
        next.startedAt = now;
      }
      clearActiveMarkers(next.stops, stop.id);
      next.currentStopId = stop.id;
      if (next.queuedNextStopId === stop.id) {
        next.queuedNextStopId = null;
      }
      if (stop.status === 'upcoming' || stop.status === 'skipped') {
        stop.status = 'next_location';
      }
      finalizeIfAllDone(next, now);
      next.updatedAt = now;
      return next;
    }

    case 'set_stop_status': {
      const parsedId = Number(stopId);
      const stop = getStop(next, parsedId);
      if (!stop) {
        throw new StateError('Invalid stop number.');
      }
      if (!VALID_STATUSES.has(status)) {
        throw new StateError('Invalid stop status.');
      }
      next.history = pushHistory(prevState);
      if (next.eventStatus === 'not_started' && status !== 'upcoming') {
        next.eventStatus = 'in_progress';
        next.startedAt = now;
      }
      if (status === 'next_location' || status === 'on_location') {
        clearActiveMarkers(next.stops, stop.id);
        next.currentStopId = stop.id;
      }
      if (next.queuedNextStopId === stop.id) {
        next.queuedNextStopId = null;
      }
      stop.status = status;
      if (status === 'upcoming' || status === 'next_location') {
        stop.completedAt = null;
        if (status === 'upcoming') stop.arrivedAt = null;
      } else if (status === 'on_location') {
        stop.arrivedAt = stop.arrivedAt || now;
        stop.completedAt = null;
      } else if (status === 'completed') {
        stop.arrivedAt = stop.arrivedAt || now;
        stop.completedAt = stop.completedAt || now;
      } else if (status === 'skipped') {
        stop.completedAt = null;
      }
      finalizeIfAllDone(next, now);
      next.updatedAt = now;
      return next;
    }

    case 'undo': {
      if (!prevState.history || prevState.history.length === 0) {
        throw new StateError('Nothing to undo.');
      }
      const history = [...prevState.history];
      const previous = history.pop();
      return {
        ...previous,
        history,
      };
    }

    case 'reset': {
      return createInitialState(now);
    }

    default:
      throw new StateError(`Unknown action: ${action}`);
  }
}

export function toPublicState(state) {
  let completed = 0;
  let skipped = 0;
  let remaining = 0;
  for (const s of state.stops) {
    if (s.status === 'completed') completed += 1;
    else if (s.status === 'skipped') skipped += 1;
    else remaining += 1;
  }

  return {
    event: {
      ...EVENT_INFO,
      status: state.eventStatus,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
    },
    currentStopId: state.currentStopId,
    queuedNextStopId: state.queuedNextStopId ?? null,
    stops: state.stops,
    counts: {
      total: state.stops.length,
      completed,
      skipped,
      remaining,
    },
    canUndo: Boolean(state.history && state.history.length > 0),
    updatedAt: state.updatedAt,
  };
}

export class StateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.stops) && parsed.stops.length === STOPS.length) {
          return parsed;
        }
      }
    } catch {
      // Fall back to fresh initial state if file is missing or unreadable.
    }
    const fresh = createInitialState();
    this.save(fresh);
    return fresh;
  }

  save(state) {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getPublicState() {
    return toPublicState(this.state);
  }

  dispatch(payload) {
    const next = applyAction(this.state, payload);
    this.state = next;
    this.save(next);
    return this.getPublicState();
  }
}
