/*
 * Live capture: pause the request list, count what arrives while paused,
 * follow the newest request, and flag rows that arrived since the last render.
 *
 * Pausing only freezes the request rows. Route stats, pending (held) request
 * badges and the selected exchange keep updating, because a held request blocks
 * its client and must never be hidden by a paused list.
 */

const FOLLOW_NEWEST_STORAGE_KEY = 'tcpmon-follow-newest';

function isLiveCapturePaused() {
  return Boolean(getState('liveCapturePaused'));
}

function initializeFollowNewest() {
  let stored = null;
  try {
    stored = localStorage.getItem(FOLLOW_NEWEST_STORAGE_KEY);
  } catch (error) {
    // Storage unavailable: keep the in-memory default.
  }
  setState('followNewest', stored === 'true');
}

/** Counts connections that arrive in the current scope while the list is paused. */
function noteLiveCaptureEvent(payload) {
  if (!payload || payload.type !== 'session-created') return false;
  if (!isLiveCapturePaused()) {
    return false;
  }
  const activeRoute = getState('activeRoute');
  const inScope = getState('searchAllRoutes') || !activeRoute || payload.routeId === activeRoute;
  if (!inScope) return false;
  setState('bufferedNewRequestCount', Number(getState('bufferedNewRequestCount') || 0) + 1);
  renderLiveCaptureIndicators();
  return true;
}

async function toggleLiveCapture() {
  if (isLiveCapturePaused()) {
    await resumeLiveCapture();
    return;
  }
  patchState({ liveCapturePaused: true, bufferedNewRequestCount: 0 });
  renderLiveCaptureIndicators();
}

async function resumeLiveCapture() {
  patchState({ liveCapturePaused: false, bufferedNewRequestCount: 0 });
  renderLiveCaptureIndicators();
  if (getState('activeView') === 'overview') return;
  await refreshSessionsView(true, false);
  await applyFollowNewest();
}

async function setFollowNewest(enabled) {
  const next = Boolean(enabled);
  setState('followNewest', next);
  try {
    localStorage.setItem(FOLLOW_NEWEST_STORAGE_KEY, String(next));
  } catch (error) {
    // Ignore storage failures and keep using the in-memory value.
  }
  // Re-arm: the next follow pass selects the current newest row.
  setState('lastFollowedRowKey', null);
  renderLiveCaptureIndicators();
  if (next) await applyFollowNewest();
}

function requestRowKey(row) {
  return `${row.sessionId}:${Number(row.exchangeIndex || 0)}`;
}

function newestRequestRow(rows) {
  let newest = null;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!newest || String(row.startedAt || '') > String(newest.startedAt || '')) {
      newest = row;
    }
  }
  return newest;
}

/**
 * Selects the newest request when Follow newest is on, the list is live and the
 * user is on the first page. A row is followed once, so picking an older row
 * by hand sticks until something newer arrives.
 */
async function applyFollowNewest() {
  if (!getState('followNewest') || isLiveCapturePaused()) return false;
  if ((getState('requestCursorStack') || []).length) return false;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (typeof isTextEntryTarget === 'function' && isTextEntryTarget(active)) return false;
  const newest = newestRequestRow(getState('requestRows'));
  if (!newest) return false;
  const key = requestRowKey(newest);
  if (key === getState('lastFollowedRowKey')) return false;
  setState('lastFollowedRowKey', key);
  const isAlreadyActive = newest.sessionId === getState('activeSession')
    && Number(newest.exchangeIndex || 0) === Number(getState('activeExchangeIndex') || 0);
  if (isAlreadyActive) return false;
  await selectSession(newest.sessionId, Number(newest.exchangeIndex || 0));
  return true;
}

/**
 * Returns the keys of rows that were not in the previous render of the same
 * list. A different route, filter or page is a new list, so nothing is new.
 */
function takeNewRequestRowKeys(rows, scopeKey) {
  const keys = (Array.isArray(rows) ? rows : []).map(requestRowKey);
  const previousScope = getState('knownRequestRowScope');
  const previousKeys = getState('knownRequestRowKeys');
  patchState({ knownRequestRowScope: scopeKey, knownRequestRowKeys: keys });
  if (previousScope !== scopeKey || !Array.isArray(previousKeys)) {
    return new Set();
  }
  const known = new Set(previousKeys);
  return new Set(keys.filter(key => !known.has(key)));
}

function currentRequestListScopeKey() {
  const range = getState('requestTimeRange') || {};
  return JSON.stringify([
    getState('searchAllRoutes') ? '*' : getState('activeRoute') || '',
    getState('requestSearchValue') || '',
    getState('requestMethodFilterValue') || '',
    getState('requestStatusCodeFilterValue') || '',
    getState('requestFailedOnly') ? 'failed' : '',
    range.preset || 'all',
    range.from || '',
    range.to || '',
    getState('requestCurrentCursor') || ''
  ]);
}

function liveCaptureStateLabel() {
  return isLiveCapturePaused() ? 'Paused' : 'Capturing';
}

function buildCaptureStatePill(state = window.uiState) {
  const paused = Boolean(state.liveCapturePaused);
  const group = document.createElement('div');
  group.className = 'capture-cluster';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Live capture');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'capture-toggle-btn';
  toggle.className = 'utility capture-toggle' + (paused ? ' is-paused' : ' is-live');
  toggle.dataset.action = 'toggle-live-capture';
  toggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
  const actionLabel = paused ? 'Resume capture' : 'Pause capture';
  toggle.title = `${actionLabel} (P)`;
  toggle.setAttribute('aria-label', `${paused ? 'Paused' : 'Capturing'}: ${actionLabel.toLowerCase()} (P)`);
  if (paused) {
    toggle.appendChild(buildIcon('pause'));
  } else {
    const dot = document.createElement('span');
    dot.className = 'capture-dot';
    dot.setAttribute('aria-hidden', 'true');
    toggle.appendChild(dot);
  }
  const text = document.createElement('span');
  text.className = 'button-label';
  text.textContent = paused ? 'Paused' : 'Capturing';
  toggle.appendChild(text);

  const follow = document.createElement('button');
  follow.type = 'button';
  follow.id = 'follow-newest-btn';
  follow.className = 'utility follow-toggle' + (state.followNewest ? ' is-on' : '');
  follow.dataset.action = 'toggle-follow-newest';
  follow.setAttribute('aria-pressed', state.followNewest ? 'true' : 'false');
  follow.title = 'Select each new request as it arrives';
  follow.textContent = 'Follow newest';

  const clear = document.createElement('button');
  clear.type = 'button';
  clear.id = 'clear-captured-btn';
  clear.className = 'utility clear-captured-btn';
  clear.dataset.action = 'clear-captured-requests';
  clear.title = 'Clear captured requests';
  setButtonContent(clear, 'Clear', 'trash');

  group.append(toggle, follow, clear);
  return group;
}

/** The clear follows the list scope: the route in scope, or every route under All routes. */
function clearCapturedRequestsScope(state = window.uiState) {
  const routeId = state.searchAllRoutes ? null : (state.activeRoute || null);
  return { routeId, label: routeId ? `route "${routeId}"` : 'all routes' };
}

function confirmClearCapturedRequests() {
  const scope = clearCapturedRequestsScope();
  const facets = getState('requestFacets') || {};
  const count = Number(facets.totalRequests || (getState('requestRows') || []).length || 0);
  showConfirmDialog({
    title: 'Clear captured requests',
    message: `Delete ${count} captured request${count !== 1 ? 's' : ''} for ${scope.label}? This cannot be undone. `
      + 'Connections that are still open or hold an intercepted request are kept.',
    confirmLabel: 'Clear requests',
    cancelLabel: 'Cancel',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: () => clearCapturedRequests(scope.routeId)
  });
}

async function clearCapturedRequests(routeId) {
  const confirmBtn = document.getElementById('confirm-modal-confirm-btn');
  if (confirmBtn) {
    confirmBtn.disabled = true;
    setButtonContent(confirmBtn, 'Clearing...', 'trash');
  }
  try {
    const url = '/api/sessions' + (routeId ? `?routeId=${encodeURIComponent(routeId)}` : '');
    const result = await fetchJson(url, { method: 'DELETE' });
    closeConfirmModal();
    applySessionsCleared({ routeId: routeId || null });
    const deleted = Number(result.deletedCount || 0);
    const kept = Number(result.keptCount || 0);
    const keptText = kept ? `; kept ${kept} still open` : '';
    setStatus('success', `Cleared ${deleted} captured connection${deleted !== 1 ? 's' : ''}${keptText}`);
  } catch (error) {
    showConfirmModalError(`Could not clear captured requests: ${error.message}`);
    if (confirmBtn) {
      confirmBtn.disabled = false;
      setButtonContent(confirmBtn, 'Clear requests', 'trash');
    }
  }
}

/**
 * After a clear (from this tab or another one, through the `sessions-cleared` event) the selected
 * request is gone when its route was in the cleared scope, so the inspector goes back to empty.
 */
function applySessionsCleared(payload = {}) {
  const clearedRouteId = payload.routeId || null;
  const loaded = getState('lastLoadedSession');
  const selectedRouteId = (loaded && loaded.routeId) || getState('activeRoute');
  if (getState('activeSession') && (!clearedRouteId || clearedRouteId === selectedRouteId)) {
    patchState({ activeSession: null, activeExchangeIndex: 0, lastLoadedSession: null, compareSelection: [] });
    closeInspectorDrawer();
    document.getElementById('exchange-header')?.replaceChildren();
    document.getElementById('exchange-notes')?.replaceChildren();
    renderDetailEmpty('Captured requests were cleared.', 'New traffic appears here as it arrives.');
  }
  patchState({ bufferedNewRequestCount: 0 });
  if (isLiveCapturePaused()) {
    // A paused list keeps its rows on refresh; after a clear those rows no longer exist.
    Promise.resolve(refreshSessionsView(true, false)).catch(() => {});
    renderLiveCaptureIndicators();
    return;
  }
  scheduleListRefresh();
  scheduleRequestTableRefresh();
}

/** The notice above a paused list: how much arrived, and the way back to live. */
function buildNewRequestsPill(count, paused = true) {
  if (!paused) return null;
  const total = Math.max(0, Number(count) || 0);
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.id = 'new-requests-pill';
  pill.className = 'new-requests-pill' + (total > 0 ? ' has-new' : '');
  pill.dataset.action = 'resume-live-capture';
  const summary = document.createElement('span');
  summary.className = 'new-requests-count';
  summary.textContent = total > 0
    ? `${total} new connection${total === 1 ? '' : 's'}`
    : 'Capture paused';
  const action = document.createElement('span');
  action.className = 'new-requests-action';
  action.textContent = 'Resume capture';
  pill.append(summary, action);
  return pill;
}

function buildLiveCaptureSlot() {
  const slot = document.createElement('div');
  slot.id = 'live-capture-slot';
  slot.className = 'live-capture-slot';
  const pill = buildNewRequestsPill(getState('bufferedNewRequestCount'), isLiveCapturePaused());
  if (pill) slot.appendChild(pill);
  return slot;
}

function renderCaptureControls() {
  const container = document.getElementById('topbar-capture');
  if (!container) return;
  const focusedId = document.activeElement && document.activeElement.id;
  container.replaceChildren(buildCaptureStatePill(window.uiState));
  if (['capture-toggle-btn', 'follow-newest-btn', 'clear-captured-btn'].includes(focusedId)) {
    document.getElementById(focusedId)?.focus();
  }
}

function renderLiveCaptureIndicators() {
  renderCaptureControls();
  const slot = document.getElementById('live-capture-slot');
  if (!slot) return;
  const focusedPill = document.activeElement && document.activeElement.id === 'new-requests-pill';
  const pill = buildNewRequestsPill(getState('bufferedNewRequestCount'), isLiveCapturePaused());
  slot.replaceChildren(...(pill ? [pill] : []));
  if (pill && focusedPill) pill.focus();
}

/** `p` pauses and resumes, like the record button in browser network panels. */
function isLiveCaptureShortcut(event) {
  return Boolean(event)
    && String(event.key || '').toLowerCase() === 'p'
    && !event.ctrlKey && !event.metaKey && !event.altKey;
}
