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

function getStoredSplitRatio() {
  try {
    return clampSplitRatio(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
  } catch (error) {
    return SPLIT_RATIO_DEFAULT;
  }
}

function applySplitRatio(value, persist = true) {
  const ratio = clampSplitRatio(value);
  const workspace = document.getElementById('route-workspace');
  const splitter = document.getElementById('workspace-splitter');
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
