let requestBuilderModalOpenerEl = null;
let requestBuilderSnapshot = null;

function showRequestBuilderModalError(message) {
  const el = document.getElementById('request-builder-modal-error');
  if (!el) return;
  el.textContent = message || '';
  el.style.display = message ? 'block' : 'none';
}

function clearRequestBuilderFormatFeedback() {
  const el = document.getElementById('rb-format-feedback');
  if (!el) return;
  el.textContent = '';
  el.classList.remove('is-ok', 'is-error');
}

function captureRequestBuilderSnapshot() {
  return JSON.stringify({
    routeId: document.getElementById('rb-route-select')?.value || '',
    method: document.getElementById('rb-method')?.value || '',
    path: document.getElementById('rb-path')?.value || '',
    query: document.getElementById('rb-query')?.value || '',
    version: document.getElementById('rb-version')?.value || '',
    headers: serializeHeaderPairs('rb-headers-list'),
    body: document.getElementById('rb-body')?.value || ''
  });
}

function isRequestBuilderDirty() {
  if (requestBuilderSnapshot === null) return false;
  return captureRequestBuilderSnapshot() !== requestBuilderSnapshot;
}

function populateRequestBuilderRoutes() {
  const select = document.getElementById('rb-route-select');
  const config = getState('proxyConfig');
  const routes = config ? (config.routes || []) : [];
  select.replaceChildren(...routes.map(route => {
    const option = document.createElement('option');
    option.value = route.id;
    option.textContent = route.id;
    return option;
  }));
  if (!select.dataset.summaryBound) {
    select.addEventListener('change', updateRequestBuilderSummary);
    select.dataset.summaryBound = 'true';
  }
}

function updateRequestBuilderSummary() {
  const select = document.getElementById('rb-route-select');
  const config = getState('proxyConfig');
  const route = config ? (config.routes || []).find(r => r.id === select.value) : null;
  if (!route) {
    buildRouteFlowSummary('rb-summary', {});
    return;
  }
  const badges = [];
  const activeTargetName = String(route.target?.name || '').trim();
  if (activeTargetName) {
    badges.push(activeTargetName);
  }
  if (Array.isArray(route.targets) && route.targets.length > 1) {
    badges.push(`${route.targets.length} targets`);
  }
  buildRouteFlowSummary('rb-summary', {
    routeId: route.id,
    listenerAddr: `${route.listener.host}:${route.listener.port}`,
    targetAddr: `${route.target.host}:${route.target.port}`,
    listenerTransport: route.listener.transport || 'PLAIN',
    targetTransport: route.target.transport || 'PLAIN',
    badges
  });
}

function openRequestBuilderModal(prefill) {
  populateRequestBuilderRoutes();
  const select = document.getElementById('rb-route-select');
  if (!select.options.length) {
    setStatus('error', 'Add a route before composing a request');
    return;
  }

  requestBuilderModalOpenerEl = document.activeElement;

  setMethodSelectValue('rb-method', prefill?.method);
  document.getElementById('rb-path').value = prefill?.path || '/';
  document.getElementById('rb-query').value = prefill?.query || '';
  document.getElementById('rb-version').value = prefill?.version || 'HTTP/1.1';
  populateHeaderPairs('rb-headers-list', prefill?.headers);
  document.getElementById('rb-body').value = prefill?.bodyText || '';
  updateRequestBuilderSummary();
  showRequestBuilderResponse(null);
  showRequestBuilderModalError('');
  clearRequestBuilderFormatFeedback();
  clearFieldInvalid(document.getElementById('rb-method'));
  clearFieldInvalid(document.getElementById('rb-path'));

  const modal = document.getElementById('request-builder-modal');
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  requestBuilderSnapshot = captureRequestBuilderSnapshot();
  setTimeout(() => select.focus(), 50);
}

async function submitRequestBuilder(destination = 'listener') {
  const modal = document.getElementById('request-builder-modal');
  const routeId = document.getElementById('rb-route-select').value;
  const methodField = document.getElementById('rb-method');
  const pathField = document.getElementById('rb-path');
  showRequestBuilderModalError('');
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
    showRequestBuilderModalError('Review the highlighted fields before sending.');
    invalidFields[0].focus();
    return;
  }
  const buttons = [...modal.querySelectorAll('[data-action="submit-request-builder"]')];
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
          query: document.getElementById('rb-query').value,
          version: document.getElementById('rb-version').value,
          headersText: serializeHeaderPairs('rb-headers-list'),
          bodyText: document.getElementById('rb-body').value
        }
      })
    });
    setStatus('success', formatReplayOutcome(result));
    showRequestBuilderResponse(result);
    requestBuilderSnapshot = captureRequestBuilderSnapshot();
  } catch (error) {
    showRequestBuilderModalError(error?.message || 'Failed to send request.');
  } finally {
    buttons.forEach(btn => {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (savedLabels.has(btn)) btn.textContent = savedLabels.get(btn);
    });
  }
}

function showRequestBuilderResponse(result) {
  const container = document.getElementById('rb-response');
  if (!container) return;
  if (!result) {
    container.replaceChildren();
    container.hidden = true;
    return;
  }
  container.replaceChildren(buildReplayResponseView(result));
  container.hidden = false;
  container.scrollIntoView?.({ block: 'nearest' });
}

function requestCloseRequestBuilderModal() {
  if (!isRequestBuilderDirty()) {
    closeRequestBuilderModal();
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
      closeRequestBuilderModal();
    }
  });
}

function closeRequestBuilderModal() {
  const modal = document.getElementById('request-builder-modal');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  showRequestBuilderModalError('');
  clearRequestBuilderFormatFeedback();
  requestBuilderSnapshot = null;
  if (requestBuilderModalOpenerEl && typeof requestBuilderModalOpenerEl.focus === 'function') {
    requestBuilderModalOpenerEl.focus();
  }
  requestBuilderModalOpenerEl = null;
}
