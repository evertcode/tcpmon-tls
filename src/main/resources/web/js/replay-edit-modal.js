let replayEditModalOpenerEl = null;
let replayEditSnapshot = null;

function showReplayEditModalError(message) {
  const el = document.getElementById('replay-edit-modal-error');
  if (!el) return;
  el.textContent = message || '';
  el.style.display = message ? 'block' : 'none';
}

function clearReplayEditFormatFeedback() {
  const el = document.getElementById('replay-edit-format-feedback');
  if (!el) return;
  el.textContent = '';
  el.classList.remove('is-ok', 'is-error');
}

function captureReplayEditSnapshot() {
  return JSON.stringify({
    method: document.getElementById('replay-edit-method')?.value || '',
    path: document.getElementById('replay-edit-path')?.value || '',
    query: document.getElementById('replay-edit-query')?.value || '',
    version: document.getElementById('replay-edit-version')?.value || '',
    headers: serializeHeaderPairs('replay-edit-headers-list'),
    body: document.getElementById('replay-edit-body')?.value || ''
  });
}

function isReplayEditDirty() {
  if (replayEditSnapshot === null) return false;
  return captureReplayEditSnapshot() !== replayEditSnapshot;
}

async function openReplayEditModal() {
  const payload = resolvePayload(true);
  if (!payload) return;
  const decoded = payload.decoded || {};
  if (!decoded.isHttp) {
    setStatus('error', 'Only HTTP requests can be edited before resending');
    return;
  }
  const lastLoadedSession = getState('lastLoadedSession');
  const routeId = lastLoadedSession?.routeId;
  if (!routeId) return;

  replayEditModalOpenerEl = document.activeElement;

  const request = decoded.request || {};
  setMethodSelectValue('replay-edit-method', request.method);
  document.getElementById('replay-edit-path').value = request.path || '';
  document.getElementById('replay-edit-query').value = request.query || '';
  document.getElementById('replay-edit-version').value = request.version || 'HTTP/1.1';
  populateHeaderPairs('replay-edit-headers-list', decoded.headers);
  const bodyField = document.getElementById('replay-edit-body');
  bodyField.value = decoded.bodyText || '';

  const modal = document.getElementById('replay-edit-modal');
  modal.dataset.routeId = routeId;
  const config = getState('proxyConfig');
  const route = config ? (config.routes || []).find(r => r.id === routeId) : null;
  buildRouteFlowSummary('replay-edit-summary', {
    routeId,
    listenerAddr: lastLoadedSession.listenerAddress || '',
    targetAddr: lastLoadedSession.targetAddress || '',
    listenerTransport: route?.listener?.transport || 'PLAIN',
    targetTransport: route?.target?.transport || 'PLAIN'
  });
  showReplayEditModalError('');
  clearReplayEditFormatFeedback();
  clearFieldInvalid(document.getElementById('replay-edit-method'));
  clearFieldInvalid(document.getElementById('replay-edit-path'));
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  replayEditSnapshot = captureReplayEditSnapshot();
  setTimeout(() => document.getElementById('replay-edit-method').focus(), 50);

  if (decoded.bodyTruncated) {
    const previousPlaceholder = bodyField.placeholder;
    bodyField.disabled = true;
    bodyField.placeholder = 'Loading full request body...';
    try {
      bodyField.value = await resolveFullBody(payload, true);
      replayEditSnapshot = captureReplayEditSnapshot();
    } catch (error) {
      showReplayEditModalError(error?.message || 'Failed to load full request body.');
    } finally {
      bodyField.disabled = false;
      bodyField.placeholder = previousPlaceholder;
    }
  }
}

async function submitReplayEdit(destination = 'listener') {
  const modal = document.getElementById('replay-edit-modal');
  const routeId = modal.dataset.routeId;
  const methodField = document.getElementById('replay-edit-method');
  const pathField = document.getElementById('replay-edit-path');
  showReplayEditModalError('');
  clearFieldInvalid(methodField);
  clearFieldInvalid(pathField);
  const invalidFields = [];
  if (!methodField.value.trim()) {
    setFieldInvalid(methodField, 'Method is required.');
    invalidFields.push(methodField);
  }
  if (!pathField.value.trim()) {
    setFieldInvalid(pathField, 'Path is required.');
    invalidFields.push(pathField);
  }
  if (invalidFields.length) {
    showReplayEditModalError('Review the highlighted fields before sending.');
    invalidFields[0].focus();
    return;
  }
  const buttons = [...modal.querySelectorAll('[data-action="submit-replay-edit"]')];
  const savedLabels = new Map();
  buttons.forEach(btn => {
    savedLabels.set(btn, btn.textContent);
    btn.disabled = true;
    if (btn.dataset.destination === destination) {
      btn.textContent = 'Sending...';
      btn.setAttribute('aria-busy', 'true');
    }
  });
  try {
    const result = await fetchJson('/api/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routeId,
        destination,
        http: {
          method: methodField.value,
          path: pathField.value,
          query: document.getElementById('replay-edit-query').value,
          version: document.getElementById('replay-edit-version').value,
          headersText: serializeHeaderPairs('replay-edit-headers-list'),
          bodyText: document.getElementById('replay-edit-body').value
        }
      })
    });
    setStatus('success', formatReplayOutcome(result));
    closeReplayEditModal();
  } catch (error) {
    showReplayEditModalError(error?.message || 'Failed to send request.');
  } finally {
    buttons.forEach(btn => {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (savedLabels.has(btn)) btn.textContent = savedLabels.get(btn);
    });
  }
}

function requestCloseReplayEditModal() {
  if (!isReplayEditDirty()) {
    closeReplayEditModal();
    return;
  }
  showConfirmDialog({
    title: 'Discard changes',
    message: 'Discard unsaved request edits?',
    confirmLabel: 'Discard',
    cancelLabel: 'Keep editing',
    tone: 'danger',
    iconName: '',
    onConfirm: () => {
      closeConfirmModal();
      closeReplayEditModal();
    }
  });
}

function closeReplayEditModal() {
  const modal = document.getElementById('replay-edit-modal');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  showReplayEditModalError('');
  clearReplayEditFormatFeedback();
  replayEditSnapshot = null;
  if (replayEditModalOpenerEl && typeof replayEditModalOpenerEl.focus === 'function') {
    replayEditModalOpenerEl.focus();
  }
  replayEditModalOpenerEl = null;
}
