import {
  STATUS_LABELS,
  escapeHtml,
  formatTime,
  getNextUpcomingStop,
  getPrevUpcomingStop,
  renderStatusBadge,
  startLiveClock,
  subscribeLiveState,
} from './shared.js';

startLiveClock();

const PIN_STORAGE_KEY = 'carols_admin_pin';

const el = {
  loginSection: document.getElementById('loginSection'),
  loginForm: document.getElementById('loginForm'),
  pinInput: document.getElementById('pinInput'),
  loginError: document.getElementById('loginError'),
  logoutBtn: document.getElementById('logoutBtn'),
  adminPanel: document.getElementById('adminPanel'),
  thumbDock: document.getElementById('thumbDock'),
  dockActiveLabel: document.getElementById('dockActiveLabel'),
  dockStepHint: document.getElementById('dockStepHint'),
  actionError: document.getElementById('actionError'),
  adminCounts: document.getElementById('adminCounts'),
  adminCurrentSummary: document.getElementById('adminCurrentSummary'),
  btnStart: document.getElementById('btnStart'),
  btnOnLocation: document.getElementById('btnOnLocation'),
  btnCompleted: document.getElementById('btnCompleted'),
  navRow: document.getElementById('navRow'),
  btnPrevLocation: document.getElementById('btnPrevLocation'),
  btnNextLocation: document.getElementById('btnNextLocation'),
  btnPickStop: document.getElementById('btnPickStop'),
  pickerModal: document.getElementById('pickerModal'),
  pickerSub: document.getElementById('pickerSub'),
  pickerGrid: document.getElementById('pickerGrid'),
  closePickerBtn: document.getElementById('closePickerBtn'),
  btnUndo: document.getElementById('btnUndo'),
  btnSkip: document.getElementById('btnSkip'),
  btnReset: document.getElementById('btnReset'),
  resetConfirmModal: document.getElementById('resetConfirmModal'),
  resetModalSub: document.getElementById('resetModalSub'),
  cancelResetBtn: document.getElementById('cancelResetBtn'),
  confirmResetBtn: document.getElementById('confirmResetBtn'),
  adminSearch: document.getElementById('adminSearch'),
  adminStopsList: document.getElementById('adminStopsList'),
};

let adminPin = sessionStorage.getItem(PIN_STORAGE_KEY) || '';
let latestState = null;
let isBusy = false;

function showLogin(message = '') {
  adminPin = '';
  sessionStorage.removeItem(PIN_STORAGE_KEY);
  document.body.classList.remove('has-bottom-dock');
  el.loginSection.classList.remove('hidden');
  el.adminPanel.classList.add('hidden');
  el.thumbDock.classList.add('hidden');
  el.logoutBtn.classList.add('hidden');
  closePicker();
  closeResetConfirm();
  if (message) {
    el.loginError.textContent = message;
    el.loginError.classList.remove('hidden');
  } else {
    el.loginError.classList.add('hidden');
  }
}

function showPanel() {
  document.body.classList.add('has-bottom-dock');
  el.loginSection.classList.add('hidden');
  el.adminPanel.classList.remove('hidden');
  el.thumbDock.classList.remove('hidden');
  el.logoutBtn.classList.remove('hidden');
  el.loginError.classList.add('hidden');
}

function showActionError(message) {
  if (!message) {
    el.actionError.classList.add('hidden');
    el.actionError.textContent = '';
    return;
  }
  el.actionError.textContent = message;
  el.actionError.classList.remove('hidden');
}

async function verifyPin(pin) {
  const res = await fetch('/api/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return res.ok;
}

async function sendAction(payload) {
  if (isBusy) return;
  isBusy = true;
  showActionError('');
  renderControls();

  try {
    const res = await fetch('/api/admin/action', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-pin': adminPin,
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 401) {
      showLogin('Session expired or PIN changed. Please unlock again.');
      return;
    }

    const data = await res.json();
    if (!res.ok) {
      showActionError(data.error || 'Could not update status.');
      return;
    }

    latestState = data;
    renderAdmin();
  } catch {
    showActionError('Network error. Check connection and try again.');
  } finally {
    isBusy = false;
    renderControls();
  }
}

function openPicker() {
  if (!latestState) return;
  renderPickerGrid(latestState);
  el.pickerModal.classList.remove('hidden');
}

function closePicker() {
  el.pickerModal.classList.add('hidden');
}

function openResetConfirm() {
  if (!latestState) return;
  const completed = latestState.counts?.completed ?? 0;
  el.resetModalSub.textContent =
    completed > 0
      ? `This will clear ${completed} of 32 visited stops and set the route back to Not Started. This cannot be undone.`
      : 'This will set the route back to Not Started. This cannot be undone.';
  el.resetConfirmModal.classList.remove('hidden');
}

function closeResetConfirm() {
  el.resetConfirmModal.classList.add('hidden');
}

function renderPickerGrid(state) {
  const current = state.stops.find((s) => s.id === state.currentStopId) || null;
  if (current && current.status === 'on_location') {
    el.pickerSub.textContent = `Currently On Location at #${current.id}. Tap a number to queue it as Next Location.`;
  } else {
    el.pickerSub.textContent = 'Tap any number to move Next Location there immediately.';
  }

  el.pickerGrid.innerHTML = state.stops
    .map((stop) => {
      const classes = ['pick-tile'];
      if (stop.id === state.currentStopId) classes.push('is-current');
      else if (stop.id === state.queuedNextStopId) classes.push('is-queued');
      else if (stop.status === 'completed') classes.push('is-completed');
      else if (stop.status === 'skipped') classes.push('is-skipped');

      const shortName = stop.family.split('&')[0].trim().split(' ')[0];
      return `
        <button class="${classes.join(' ')}" type="button" data-pick-stop="${stop.id}">
          <span>${stop.id}</span>
          <small>${escapeHtml(shortName)}</small>
        </button>
      `;
    })
    .join('');
}

function renderControls() {
  if (!latestState) return;
  const { event, currentStopId, stops, canUndo } = latestState;
  const current = stops.find((s) => s.id === currentStopId) || null;
  const nextUpcoming = getNextUpcomingStop(latestState);
  const prevUpcoming = getPrevUpcomingStop(latestState);

  const notStarted = event.status === 'not_started';
  const inProgress = event.status === 'in_progress';

  el.btnStart.classList.toggle('hidden', !notStarted);
  el.btnOnLocation.classList.toggle('hidden', notStarted);
  el.btnCompleted.classList.toggle('hidden', notStarted);
  el.navRow.classList.toggle('hidden', notStarted);

  el.btnStart.disabled = isBusy || !notStarted;
  el.btnOnLocation.disabled =
    isBusy || !inProgress || !current || current.status === 'on_location';
  el.btnCompleted.disabled =
    isBusy || !inProgress || !current || current.status === 'completed';

  el.btnPrevLocation.disabled =
    isBusy || !inProgress || !prevUpcoming;
  el.btnPrevLocation.textContent = prevUpcoming ? `Prev (#${prevUpcoming.id})` : 'Prev';

  el.btnNextLocation.disabled =
    isBusy ||
    !inProgress ||
    !current ||
    current.status === 'next_location' ||
    (!nextUpcoming && current.status !== 'on_location');

  el.btnPickStop.disabled = isBusy || event.status === 'completed';

  el.btnStart.classList.toggle('btn-highlight', notStarted);
  el.btnOnLocation.classList.toggle(
    'btn-highlight',
    inProgress && current?.status === 'next_location'
  );
  el.btnCompleted.classList.toggle(
    'btn-highlight',
    inProgress && current?.status === 'on_location'
  );
  el.btnNextLocation.classList.toggle(
    'btn-highlight',
    inProgress && (current?.status === 'completed' || current?.status === 'skipped') && Boolean(nextUpcoming)
  );

  if (current && current.status === 'on_location' && !nextUpcoming) {
    el.btnNextLocation.textContent = 'Finish Last';
  } else if (nextUpcoming) {
    el.btnNextLocation.textContent = `Next (#${nextUpcoming.id})`;
  } else {
    el.btnNextLocation.textContent = 'Next';
  }

  if (notStarted) {
    el.dockActiveLabel.textContent = 'Ready to begin at #1';
    el.dockStepHint.textContent = 'Starts 4:30 PM';
  } else if (event.status === 'completed') {
    el.dockActiveLabel.textContent = 'All 32 Stops Completed';
    el.dockStepHint.textContent = 'Finished';
  } else if (current) {
    el.dockActiveLabel.textContent = `#${current.id} ${current.family}`;
    el.dockStepHint.textContent = STATUS_LABELS[current.status] || '';
  }

  el.btnUndo.disabled = isBusy || !canUndo;
  el.btnSkip.disabled =
    isBusy || !inProgress || !current || current.status === 'completed' || current.status === 'skipped';
  el.btnReset.disabled = isBusy || notStarted;
}

function renderSummary(state) {
  const { event, currentStopId, stops, counts } = state;
  const current = stops.find((s) => s.id === currentStopId) || null;
  const nextUpcoming = getNextUpcomingStop(state);

  el.adminCounts.textContent = `${counts.completed} / ${counts.total} Done`;

  if (event.status === 'not_started') {
    el.adminCurrentSummary.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal is-muted">01</div>
        <div>
          <h2 class="hero-title">Ready to Start</h2>
          <div class="hero-subline">
            <span>Tap <strong>Start Carols</strong> below or use <strong>Choose #</strong>.</span>
          </div>
        </div>
      </div>
    `;
    return;
  }

  if (event.status === 'completed') {
    el.adminCurrentSummary.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal is-green">32</div>
        <div>
          <h2 class="hero-title">All 32 Stops Completed</h2>
          <div class="hero-subline">
            ${renderStatusBadge('completed')}
            <span>Finished ${formatTime(event.finishedAt)}</span>
          </div>
        </div>
      </div>
    `;
    return;
  }

  const nextLabel = state.queuedNextStopId === nextUpcoming?.id ? 'Queued Next' : 'Up Next';
  const nextLine = nextUpcoming
    ? `<div class="next-banner"><strong>${nextLabel}:</strong> #${nextUpcoming.id} ${escapeHtml(nextUpcoming.family)}</div>`
    : '';

  if (current) {
    const sealTone =
      current.status === 'completed'
        ? 'is-green'
        : current.status === 'next_location'
          ? 'is-navy'
          : '';
    el.adminCurrentSummary.innerHTML = `
      <div class="hero-now">
        <div class="stop-seal ${sealTone}">#${current.id}</div>
        <div>
          <h2 class="hero-title">${escapeHtml(current.family)}</h2>
          <div class="hero-subline">
            ${renderStatusBadge(current.status)}
          </div>
        </div>
      </div>
      ${current.status === 'next_location' ? '' : nextLine}
    `;
  }
}

function renderStops(state) {
  const query = el.adminSearch.value.trim().toLowerCase();
  const filtered = state.stops.filter((stop) => {
    if (!query) return true;
    return (
      String(stop.id) === query ||
      `#${stop.id}` === query ||
      stop.family.toLowerCase().includes(query)
    );
  });

  const statusOptions = Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }));

  el.adminStopsList.innerHTML = filtered
    .map((stop) => {
      const optionsHtml = statusOptions
        .map(
          ({ value, label }) =>
            `<option value="${value}" ${stop.status === value ? 'selected' : ''}>${escapeHtml(label)}</option>`
        )
        .join('');

      const isCurrent = stop.id === state.currentStopId;
      const isQueued = stop.id === state.queuedNextStopId;
      const timeLabel = stop.completedAt
        ? `Done ${formatTime(stop.completedAt)}`
        : stop.arrivedAt
          ? `Arrived ${formatTime(stop.arrivedAt)}`
          : isQueued
            ? 'Queued as Next Location'
            : 'Tap Focus to jump here';

      return `
        <article class="stop-item admin-stop-item is-${escapeHtml(stop.status)}">
          <div class="admin-stop-top">
            <div class="stop-num">${stop.id}</div>
            <div class="stop-body">
              <div class="stop-family">
                ${escapeHtml(stop.family)}
                ${isCurrent ? '<span class="badge badge-on_location" style="margin-left: 4px;">Active</span>' : ''}
                ${isQueued ? '<span class="badge badge-next_location" style="margin-left: 4px;">Queued</span>' : ''}
              </div>
              <div class="stop-sub">${escapeHtml(timeLabel)}</div>
            </div>
            ${renderStatusBadge(stop.status)}
          </div>
          <div class="admin-stop-controls">
            <select class="mini-select" data-stop-status="${stop.id}" aria-label="Status for stop ${stop.id}">
              ${optionsHtml}
            </select>
            <button class="mini-btn" type="button" data-jump-stop="${stop.id}">
              Focus
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAdmin() {
  if (!latestState) return;
  renderSummary(latestState);
  renderControls();
  renderStops(latestState);
  if (!el.pickerModal.classList.contains('hidden')) {
    renderPickerGrid(latestState);
  }
}

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = el.pinInput.value.trim();
  if (!pin) return;
  const ok = await verifyPin(pin);
  if (!ok) {
    showLogin('Incorrect PIN. Please try again.');
    el.pinInput.select();
    return;
  }
  adminPin = pin;
  sessionStorage.setItem(PIN_STORAGE_KEY, pin);
  el.pinInput.value = '';
  showPanel();
  renderAdmin();
});

el.logoutBtn.addEventListener('click', () => {
  showLogin();
});

el.btnStart.addEventListener('click', () => sendAction({ action: 'start' }));
el.btnOnLocation.addEventListener('click', () => sendAction({ action: 'on_location' }));
el.btnCompleted.addEventListener('click', () => sendAction({ action: 'completed' }));
el.btnPrevLocation.addEventListener('click', () =>
  sendAction({ action: 'next_location', direction: 'prev' })
);
el.btnNextLocation.addEventListener('click', () =>
  sendAction({ action: 'next_location', direction: 'next' })
);
el.btnPickStop.addEventListener('click', openPicker);
el.closePickerBtn.addEventListener('click', closePicker);
el.pickerModal.addEventListener('click', (e) => {
  if (e.target === el.pickerModal) closePicker();
});
el.pickerGrid.addEventListener('click', (e) => {
  const tile = e.target.closest('[data-pick-stop]');
  if (!tile) return;
  const stopId = Number(tile.dataset.pickStop);
  closePicker();
  sendAction({ action: 'set_next_stop', stopId });
});

el.btnUndo.addEventListener('click', () => sendAction({ action: 'undo' }));
el.btnSkip.addEventListener('click', () => sendAction({ action: 'skip' }));
el.btnReset.addEventListener('click', openResetConfirm);
el.cancelResetBtn.addEventListener('click', closeResetConfirm);
el.confirmResetBtn.addEventListener('click', () => {
  closeResetConfirm();
  sendAction({ action: 'reset' });
});
el.resetConfirmModal.addEventListener('click', (e) => {
  if (e.target === el.resetConfirmModal) closeResetConfirm();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closePicker();
    closeResetConfirm();
  }
});

el.adminSearch.addEventListener('input', () => {
  if (latestState) renderStops(latestState);
});

el.adminStopsList.addEventListener('change', (e) => {
  const select = e.target.closest('[data-stop-status]');
  if (!select) return;
  const stopId = Number(select.dataset.stopStatus);
  sendAction({ action: 'set_stop_status', stopId, status: select.value });
});

el.adminStopsList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-jump-stop]');
  if (!btn) return;
  const stopId = Number(btn.dataset.jumpStop);
  sendAction({ action: 'jump', stopId });
});

async function init() {
  if (adminPin) {
    const ok = await verifyPin(adminPin);
    if (ok) {
      showPanel();
    } else {
      showLogin();
    }
  } else {
    showLogin();
  }

  subscribeLiveState({
    onState: (state) => {
      latestState = state;
      if (adminPin) renderAdmin();
    },
  });
}

init();
