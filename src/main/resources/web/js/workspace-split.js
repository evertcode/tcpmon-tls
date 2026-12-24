// Resizable split between the request list (left) and the exchange inspector (right).
// At 1180px and below there is no room for both, so the inspector becomes a drawer over the list.
const SPLIT_RATIO_STORAGE_KEY = 'tcpmon-split-ratio-h';
// The list and the inspector start with the same width, so bodies are readable without dragging.
const SPLIT_RATIO_DEFAULT = 0.5;
const SPLIT_RATIO_MIN = 0.3;
const SPLIT_RATIO_MAX = 0.7;
const SPLIT_RATIO_KEYBOARD_STEP = 0.05;
const INSPECTOR_DRAWER_QUERY = '(max-width: 1180px)';

function clampSplitRatio(value) {
  const ratio = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(ratio)) {
    return SPLIT_RATIO_DEFAULT;
  }
  return Math.round(Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) * 100) / 100;
}

/** The list width the user last chose, or the default half when they never dragged. */
function getStoredSplitRatio() {
  try {
    const stored = localStorage.getItem(SPLIT_RATIO_STORAGE_KEY);
    return stored === null || stored === undefined || stored === '' ? SPLIT_RATIO_DEFAULT : clampSplitRatio(stored);
  } catch (error) {
    return SPLIT_RATIO_DEFAULT;
  }
}

function applySplitRatio(value, persist = true) {
  const workspace = document.getElementById('route-workspace');
  const splitter = document.getElementById('workspace-splitter');
  const ratio = clampSplitRatio(value);
  if (workspace) {
    workspace.style.setProperty('--split-list', `${ratio}fr`);
    workspace.style.setProperty('--split-detail', `${(1 - ratio).toFixed(4)}fr`);
  }
  if (splitter) {
    splitter.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  }
  if (persist) {
    try {
      localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(ratio));
    } catch (error) {
      // Storage unavailable: the ratio still applies for this page.
    }
  }
  return ratio;
}

/** Arrow keys move the vertical divider the way the pointer does: left narrows the list. */
function nextSplitRatioForKey(ratio, key) {
  const steps = {
    ArrowLeft: ratio - SPLIT_RATIO_KEYBOARD_STEP,
    ArrowRight: ratio + SPLIT_RATIO_KEYBOARD_STEP,
    Home: SPLIT_RATIO_MIN,
    End: SPLIT_RATIO_MAX
  };
  return key in steps ? clampSplitRatio(steps[key]) : null;
}

function initWorkspaceSplitter() {
  const workspace = document.getElementById('route-workspace');
  const splitter = document.getElementById('workspace-splitter');
  if (!workspace || !splitter) return;
  let ratio = applySplitRatio(getStoredSplitRatio(), false);

  splitter.addEventListener('pointerdown', event => {
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    splitter.classList.add('is-dragging');
  });
  splitter.addEventListener('pointermove', event => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    const bounds = workspace.getBoundingClientRect();
    if (!bounds.width) return;
    ratio = applySplitRatio((event.clientX - bounds.left) / bounds.width, false);
  });
  const finishDrag = event => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    splitter.releasePointerCapture(event.pointerId);
    splitter.classList.remove('is-dragging');
    ratio = applySplitRatio(ratio);
  };
  splitter.addEventListener('pointerup', finishDrag);
  splitter.addEventListener('pointercancel', finishDrag);

  // Below the split width the inspector is a drawer, so focus mode has nothing left to widen.
  if (typeof window.matchMedia === 'function') {
    window.matchMedia(INSPECTOR_DRAWER_QUERY).addEventListener?.('change', syncBodyFocusMode);
  }

  splitter.addEventListener('keydown', event => {
    const next = nextSplitRatioForKey(ratio, event.key);
    if (next === null) return;
    event.preventDefault();
    ratio = applySplitRatio(next);
  });
}

function isInspectorDrawerMode() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(INSPECTOR_DRAWER_QUERY).matches;
}

function isInspectorDrawerOpen() {
  const workspace = document.getElementById('route-workspace');
  return Boolean(workspace && workspace.classList.contains('inspector-open'));
}

/** Opens the inspector over the list on narrow screens; on wide screens it is always visible. */
function openInspectorDrawer() {
  if (!isInspectorDrawerMode()) return false;
  const workspace = document.getElementById('route-workspace');
  if (!workspace) return false;
  // The drawer lives inside the layout's stacking context, so it starts below the sticky topbar.
  const topbar = document.querySelector('.topbar');
  const detail = document.getElementById('workspace-detail');
  if (topbar && detail && detail.style && typeof detail.style.setProperty === 'function') {
    detail.style.setProperty('--drawer-top', `${Math.max(0, Math.round(topbar.getBoundingClientRect().bottom))}px`);
  }
  workspace.classList.add('inspector-open');
  document.getElementById('inspector-close-btn')?.focus();
  return true;
}

/** Closes the drawer and puts focus back on the row whose exchange it was showing. */
function closeInspectorDrawer() {
  const workspace = document.getElementById('route-workspace');
  if (!workspace || !workspace.classList.contains('inspector-open')) return false;
  workspace.classList.remove('inspector-open');
  const row = document.querySelector('tr.session-entry.active') || document.querySelector('tr.session-entry');
  if (row) {
    if (typeof updateRequestTableRovingTabIndex === 'function') updateRequestTableRovingTabIndex(row);
    row.focus();
  }
  return true;
}

/** Focus mode needs a selected request and the wide layout; the drawer already gives the inspector the window. */
function canFocusBodies(state = window.uiState) {
  return Boolean(state.activeSession) && state.activeView !== 'overview' && !isInspectorDrawerMode();
}

function updateBodyFocusButton(button) {
  const label = getState('bodyFocusMode') ? 'Exit focus' : 'Focus bodies';
  return setButtonContent(button, label, 'columns', { title: `${label} (F)` });
}

function buildBodyFocusButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'utility body-focus-toggle';
  button.dataset.action = 'toggle-body-focus';
  return updateBodyFocusButton(button);
}

/**
 * Focus mode hides the routes and shrinks the list to a rail so both bodies fit side by side. It only lasts for
 * this page: the stored tab, layout and split are left alone.
 */
function setBodyFocusMode(enabled) {
  const next = Boolean(enabled);
  if (next === Boolean(getState('bodyFocusMode')) || (next && !canFocusBodies())) return;
  const active = document.activeElement;
  const inHiddenChrome = Boolean(active?.closest?.('.sidebar, #route-header, .request-toolbar, .table-footer, .workspace-splitter'));
  const onRow = Boolean(active?.closest?.('tr.session-entry'));
  setState('bodyFocusMode', next);
  document.getElementById('app-layout')?.classList.toggle('body-focus', next);

  if (next) {
    const tab = getState('inspectorTab');
    if (tab !== 'body') selectInspectorTab('body', { persist: false });
    setState('bodyFocusReturnTab', tab);
  } else {
    const returnTab = getState('bodyFocusReturnTab');
    setState('bodyFocusReturnTab', null);
    if (returnTab && returnTab !== getState('inspectorTab')) selectInspectorTab(returnTab, { persist: false });
  }

  // The button is updated in place: redrawing the header would discard a note being written.
  const button = document.querySelector('.body-focus-toggle');
  if (button) updateBodyFocusButton(button);
  if (next ? inHiddenChrome : !onRow) {
    if (button && !isInspectorDrawerMode()) button.focus();
    else focusSelectedRequestRow();
  }
}

function toggleBodyFocusMode() {
  setBodyFocusMode(!getState('bodyFocusMode'));
}

/** Leaves focus mode when the window narrows, the selection is cleared or Overview opens. */
function syncBodyFocusMode() {
  if (getState('bodyFocusMode') && !canFocusBodies()) setBodyFocusMode(false);
}

function isBodyFocusShortcut(event) {
  return Boolean(event)
    && String(event.key || '').toLowerCase() === 'f'
    && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat
    && !isTypingTarget(event.target)
    && !(typeof getOpenModal === 'function' && getOpenModal());
}

/** Esc in focus mode: an open menu closes first, and text being typed is never cut short. */
function handleBodyFocusEscape(event) {
  if (!getState('bodyFocusMode')) return false;
  if (document.querySelector('details.payload-actions-menu[open]')) {
    closeOpenPayloadMenus();
    return true;
  }
  if (isTypingTarget(event.target) && event.target.value) return true;
  setBodyFocusMode(false);
  return true;
}
