import {
  escapeHtml,
  formatTime,
  getMyStopEstimate,
  getNextUpcomingStop,
  startLiveClock,
  subscribeLiveState,
} from './shared.js';

startLiveClock();

const MY_STOP_KEY = 'carols_my_stop_id';

const PUBLIC_STATUS_LABELS = {
  upcoming: 'Waiting',
  next_location: 'On the Way',
  on_location: 'Here Now',
  completed: 'Visited',
  skipped: 'Skipped',
};

const elements = {
  liveIndicator: document.getElementById('liveIndicator'),
  liveText: document.getElementById('liveText'),
  lastUpdated: document.getElementById('lastUpdated'),
  heroContent: document.getElementById('heroContent'),
  progressText: document.getElementById('progressText'),
  remainingText: document.getElementById('remainingText'),
  progressBar: document.getElementById('progressBar'),
  changeHouseBtn: document.getElementById('changeHouseBtn'),
  housePickerWrap: document.getElementById('housePickerWrap'),
  myHouseInput: document.getElementById('myHouseInput'),
  houseMatchesWrap: document.getElementById('houseMatchesWrap'),
  houseStatusWrap: document.getElementById('houseStatusWrap'),
  openTimelineBtn: document.getElementById('openTimelineBtn'),
  closeTimelineBtn: document.getElementById('closeTimelineBtn'),
  timelineDrawerBackdrop: document.getElementById('timelineDrawerBackdrop'),
  searchInput: document.getElementById('searchInput'),
  jumpCurrentBtn: document.getElementById('jumpCurrentBtn'),
  timelineTrack: document.getElementById('timelineTrack'),
  tabs: Array.from(document.querySelectorAll('.seg-btn[data-filter]')),
};

let latestState = null;
let activeFilter = 'all';
let isTimelineOpen = false;
let myStopId = Number(localStorage.getItem(MY_STOP_KEY)) || null;

function renderPublicBadge(status) {
  const label = PUBLIC_STATUS_LABELS[status] || status;
  return `<span class="badge badge-${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}

function getSealClass(status) {
  if (status === 'completed') return 'is-green';
  if (status === 'next_location') return 'is-navy';
  if (status === 'on_location') return '';
  return 'is-muted';
}

function renderHero(state) {
  const { event, currentStopId, stops, counts } = state;
  const currentStop = stops.find((s) => s.id === currentStopId) || null;
  const nextStop = getNextUpcomingStop(state);

  elements.lastUpdated.textContent = state.updatedAt
    ? `Updated ${formatTime(state.updatedAt)}`
    : '';

  const pct = counts.total > 0 ? Math.round((counts.completed / counts.total) * 100) : 0;
  elements.progressText.textContent = `${counts.completed} of ${counts.total} houses visited (${pct}%)`;
  const skippedPart = counts.skipped > 0 ? ` (${counts.skipped} skipped)` : '';
  elements.remainingText.textContent = `${counts.remaining} remaining${skippedPart}`;
  elements.progressBar.style.width = `${pct}%`;

  if (event.status === 'not_started') {
    const first = stops[0];
    elements.heroContent.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal is-muted">01</div>
        <div>
          <h2 class="hero-title">Starts at 4:30 PM</h2>
          <div class="hero-subline">
            ${renderPublicBadge('upcoming')}
            <span>Starting from <strong>#${first.id} ${escapeHtml(first.family)}</strong></span>
          </div>
        </div>
      </div>
    `;
    return;
  }

  if (event.status === 'completed') {
    elements.heroContent.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal is-green">32</div>
        <div>
          <h2 class="hero-title">All 32 Houses Visited</h2>
          <div class="hero-subline">
            ${renderPublicBadge('completed')}
            <span>Merry Christmas from Lourdhu Madha Anbiyam</span>
          </div>
        </div>
      </div>
    `;
    return;
  }

  const nextHtml = nextStop
    ? `
      <div class="next-banner">
        <strong>Next House:</strong> #${nextStop.id} ${escapeHtml(nextStop.family)}
      </div>
    `
    : '';

  if (currentStop) {
    const timeNote =
      currentStop.status === 'on_location' && currentStop.arrivedAt
        ? `Carolers are singing here now (arrived ${formatTime(currentStop.arrivedAt)})`
        : currentStop.status === 'completed' && currentStop.completedAt
          ? `Finished at ${formatTime(currentStop.completedAt)}`
          : 'Carolers are on the way to this house';

    elements.heroContent.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal ${getSealClass(currentStop.status)}">#${currentStop.id}</div>
        <div>
          <h2 class="hero-title">${escapeHtml(currentStop.family)}</h2>
          <div class="hero-subline">
            ${renderPublicBadge(currentStop.status)}
            <span>${escapeHtml(timeNote)}</span>
          </div>
        </div>
      </div>
      ${currentStop.status === 'next_location' ? '' : nextHtml}
    `;
  }
}

function renderHouseMatches(state) {
  const query = elements.myHouseInput.value.trim().toLowerCase();
  if (!query) {
    elements.houseMatchesWrap.innerHTML = '';
    return;
  }

  const matches = state.stops.filter(
    (s) =>
      String(s.id) === query ||
      `#${s.id}` === query ||
      s.family.toLowerCase().includes(query)
  );

  if (matches.length === 0) {
    elements.houseMatchesWrap.innerHTML = `
      <div class="my-match-empty">No matching family found for "${escapeHtml(elements.myHouseInput.value)}".</div>
    `;
    return;
  }

  elements.houseMatchesWrap.innerHTML = `
    <div class="my-matches-list">
      ${matches
        .slice(0, 6)
        .map((stop) => {
          const estimate = getMyStopEstimate(stop, state);
          return `
            <button class="my-match-item" type="button" data-pin-stop="${stop.id}">
              <div style="min-width: 0;">
                <div class="my-position-family">#${stop.id} ${escapeHtml(stop.family)}</div>
                <div class="my-position-detail">${escapeHtml(estimate.detail)}</div>
              </div>
              <div class="my-position-metric">
                <div class="my-metric-big tone-${escapeHtml(estimate.tone)}">${escapeHtml(estimate.headline)}</div>
              </div>
            </button>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderMyHouse(state) {
  const myStop = myStopId ? state.stops.find((s) => s.id === myStopId) || null : null;

  if (!myStop) {
    elements.changeHouseBtn.classList.add('hidden');
    elements.housePickerWrap.classList.remove('hidden');
    elements.houseStatusWrap.classList.add('hidden');
    renderHouseMatches(state);
    return;
  }

  const estimate = getMyStopEstimate(myStop, state);
  elements.changeHouseBtn.classList.remove('hidden');
  elements.housePickerWrap.classList.add('hidden');
  elements.houseStatusWrap.classList.remove('hidden');

  elements.houseStatusWrap.innerHTML = `
    <div class="my-position-box">
      <div>
        <div class="my-position-family">#${myStop.id} ${escapeHtml(myStop.family)}</div>
        <div class="my-position-detail">${escapeHtml(estimate.detail)}</div>
      </div>
      <div class="my-position-metric">
        <div class="my-metric-big tone-${escapeHtml(estimate.tone)}">${escapeHtml(estimate.headline)}</div>
      </div>
    </div>
  `;
}

function matchesFilter(stop, state) {
  if (activeFilter === 'all') return true;
  if (activeFilter === 'completed') return stop.status === 'completed';
  if (activeFilter === 'remaining') {
    return stop.status === 'upcoming' || stop.status === 'next_location' || stop.status === 'on_location';
  }
  if (activeFilter === 'active') {
    const nextStop = getNextUpcomingStop(state);
    return (
      stop.id === state.currentStopId ||
      stop.status === 'on_location' ||
      stop.status === 'next_location' ||
      (nextStop && stop.id === nextStop.id)
    );
  }
  return true;
}

function renderTimeline(state) {
  if (!isTimelineOpen) return;

  const query = elements.searchInput.value.trim().toLowerCase();
  const filtered = state.stops.filter((stop) => {
    if (!matchesFilter(stop, state)) return false;
    if (!query) return true;
    return (
      String(stop.id) === query ||
      `#${stop.id}` === query ||
      stop.family.toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    elements.timelineTrack.innerHTML = `
      <div style="text-align: center; color: var(--muted); padding: 16px;">
        No matching houses found.
      </div>
    `;
    return;
  }

  elements.timelineTrack.innerHTML = filtered
    .map((stop) => {
      const estimate = getMyStopEstimate(stop, state);
      const isMine = myStopId === stop.id;
      const subParts = [];
      if (stop.arrivedAt) subParts.push(`Arrived ${formatTime(stop.arrivedAt)}`);
      if (stop.completedAt) subParts.push(`Visited ${formatTime(stop.completedAt)}`);
      if (stop.status === 'upcoming' && state.event.status === 'in_progress') {
        subParts.push(estimate.headline);
      }
      if (isMine) subParts.push('Your house');
      const subText = subParts.length > 0 ? subParts.join(' • ') : 'Scheduled order';

      return `
        <div id="stop-${stop.id}" class="tl-row is-${escapeHtml(stop.status)} ${isMine ? 'is-mine' : ''}">
          <div class="tl-rail">
            <div class="tl-node">${stop.id}</div>
          </div>
          <div class="tl-card">
            <div style="min-width: 0;">
              <div class="tl-family">${escapeHtml(stop.family)}</div>
              <div class="tl-sub">${escapeHtml(subText)}</div>
            </div>
            ${renderPublicBadge(stop.status)}
          </div>
        </div>
      `;
    })
    .join('');
}

function setDrawerOpen(open) {
  isTimelineOpen = open;
  document.body.classList.toggle('drawer-open', open);
  elements.timelineDrawerBackdrop.classList.toggle('is-open', open);
  elements.timelineDrawerBackdrop.setAttribute('aria-hidden', String(!open));
  elements.openTimelineBtn.setAttribute('aria-expanded', String(open));
  if (open && latestState) {
    renderTimeline(latestState);
  }
}

function renderAll(state) {
  latestState = state;
  renderHero(state);
  renderMyHouse(state);
  renderTimeline(state);
}

elements.myHouseInput.addEventListener('input', () => {
  if (latestState) renderHouseMatches(latestState);
});

elements.houseMatchesWrap.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pin-stop]');
  if (!btn) return;
  const val = Number(btn.dataset.pinStop);
  myStopId = val || null;
  if (myStopId) {
    localStorage.setItem(MY_STOP_KEY, String(myStopId));
    elements.myHouseInput.value = '';
  }
  if (latestState) renderAll(latestState);
});

elements.changeHouseBtn.addEventListener('click', () => {
  myStopId = null;
  localStorage.removeItem(MY_STOP_KEY);
  elements.myHouseInput.value = '';
  if (latestState) renderAll(latestState);
  elements.myHouseInput.focus();
});

elements.openTimelineBtn.addEventListener('click', () => setDrawerOpen(true));
elements.closeTimelineBtn.addEventListener('click', () => setDrawerOpen(false));
elements.timelineDrawerBackdrop.addEventListener('click', (e) => {
  if (e.target === elements.timelineDrawerBackdrop) setDrawerOpen(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isTimelineOpen) setDrawerOpen(false);
});

elements.searchInput.addEventListener('input', () => {
  if (latestState) renderTimeline(latestState);
});

for (const tab of elements.tabs) {
  tab.addEventListener('click', () => {
    activeFilter = tab.dataset.filter;
    for (const t of elements.tabs) {
      t.classList.toggle('active', t === tab);
    }
    if (latestState) renderTimeline(latestState);
  });
}

elements.jumpCurrentBtn.addEventListener('click', () => {
  if (!latestState) return;
  activeFilter = 'all';
  for (const t of elements.tabs) {
    t.classList.toggle('active', t.dataset.filter === 'all');
  }
  elements.searchInput.value = '';
  renderTimeline(latestState);
  const targetId = latestState.currentStopId || 1;
  const el = document.getElementById(`stop-${targetId}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

subscribeLiveState({
  onState: renderAll,
  onConnectionChange: (isOnline) => {
    elements.liveIndicator.classList.toggle('offline', !isOnline);
    elements.liveText.textContent = isOnline ? 'Live' : 'Reconnecting';
  },
});
