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
