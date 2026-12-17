// Resizable split between the request list (top) and the exchange detail (bottom).
const SPLIT_RATIO_STORAGE_KEY = 'tcpmon-split-ratio';
const SPLIT_RATIO_DEFAULT = 0.5;
const SPLIT_RATIO_MIN = 0.3;
const SPLIT_RATIO_MAX = 0.7;
const SPLIT_RATIO_KEYBOARD_STEP = 0.05;

function clampSplitRatio(value) {
  const ratio = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(ratio)) {
    return SPLIT_RATIO_DEFAULT;
  }
  return Math.round(Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) * 100) / 100;
}

/** Returns null until the user drags the splitter, so the list can fit its rows by default. */
function getStoredSplitRatio() {
  try {
    const stored = localStorage.getItem(SPLIT_RATIO_STORAGE_KEY);
    return stored === null || stored === undefined || stored === '' ? null : clampSplitRatio(stored);
  } catch (error) {
    return null;
  }
}

/**
 * A null ratio means auto mode: the list pane takes the height of its rows, up to half the
 * workspace, and the detail gets the rest. A number fixes the split and leaves auto mode.
 */
function applySplitRatio(value, persist = true) {
  const workspace = document.getElementById('route-workspace');
  const splitter = document.getElementById('workspace-splitter');
  if (value === null || value === undefined) {
    if (workspace) workspace.classList.add('split-auto');
    if (splitter) splitter.setAttribute('aria-valuetext', 'Fit to the request list');
    return null;
  }
  const ratio = clampSplitRatio(value);
  if (workspace) {
    workspace.classList.remove('split-auto');
    workspace.style.setProperty('--split-list', `${ratio}fr`);
    workspace.style.setProperty('--split-detail', `${(1 - ratio).toFixed(4)}fr`);
  }
  if (splitter) {
    splitter.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    if (typeof splitter.removeAttribute === 'function') splitter.removeAttribute('aria-valuetext');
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

function measuredSplitRatio(workspace) {
  const list = document.getElementById('request-table');
  const bounds = workspace.getBoundingClientRect();
  if (!list || !bounds.height) return SPLIT_RATIO_DEFAULT;
  return clampSplitRatio(list.getBoundingClientRect().height / bounds.height);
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
    if (!bounds.height) return;
    ratio = applySplitRatio((event.clientY - bounds.top) / bounds.height, false);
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
    if (ratio === null) ratio = measuredSplitRatio(workspace);
    const steps = {
      ArrowUp: ratio - SPLIT_RATIO_KEYBOARD_STEP,
      ArrowDown: ratio + SPLIT_RATIO_KEYBOARD_STEP,
      Home: SPLIT_RATIO_MIN,
      End: SPLIT_RATIO_MAX
    };
    if (!(event.key in steps)) return;
    event.preventDefault();
    ratio = applySplitRatio(steps[event.key]);
  });
}
