let bodyModalOpenerEl = null;
let bodyModalIsRequest = true;

function renderBodyViewModalViewer(decoded, bodyText) {
  const merged = { ...(decoded || {}), bodyText: bodyText || '' };
  const formatted = formatBody(merged) || 'No body captured';
  const rawText = String(bodyText || '');
  const mode = detectBodyViewerMode(merged);
  const viewer = buildBodyViewer(formatted, mode, bodyModalIsRequest ? 'Request body' : 'Response body');
  const controlsHost = document.getElementById('body-view-modal-controls');
  const searchHost = document.createElement('div');
  searchHost.className = 'body-view-modal-search-host';
  if (controlsHost) {
    controlsHost.replaceChildren();
    if (typeof attachBodyViewerControls === 'function') {
      attachBodyViewerControls({
        viewer,
        toolbar: controlsHost,
        searchHost,
        formattedText: formatted,
        rawText,
        structuredMode: mode,
        directionKey: bodyModalIsRequest ? 'Request' : 'Response',
        alwaysShowSearch: true,
        loadBodyBytes: buildBodyBytesLoader(
          getState('activeSession') || '', getState('activeExchangeIndex') || 0, bodyModalIsRequest),
        binary: isBinaryBody({ contentType: bodyContentType(merged), text: rawText })
      });
    }
  }
  const container = document.getElementById('body-view-modal-viewer-container');
  container.replaceChildren(searchHost, viewer);
}

async function openBodyViewModal(isRequest) {
  const payload = resolvePayload(isRequest);
  if (!payload) return;

  bodyModalIsRequest = isRequest;
  bodyModalOpenerEl = document.activeElement;

  const decoded = payload.decoded || {};
  const modal = document.getElementById('body-view-modal');

  document.getElementById('body-view-modal-title').textContent = isRequest ? 'Request body' : 'Response body';

  const copyHeadersBtn = document.getElementById('body-view-modal-copy-headers-btn');
  const copyBodyBtn = document.getElementById('body-view-modal-copy-body-btn');
  copyHeadersBtn.dataset.isRequest = String(isRequest);
  copyBodyBtn.dataset.isRequest = String(isRequest);
  copyHeadersBtn.style.display = Array.isArray(decoded.headers) && decoded.headers.length ? '' : 'none';

  renderBodyViewModalViewer(decoded, decoded.bodyText || '');

  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  setTimeout(() => document.getElementById('body-view-modal-close-btn').focus(), 50);

  if (decoded.bodyTruncated) {
    const fullBodyText = await resolveFullBody(payload, isRequest);
    if (bodyModalIsRequest !== isRequest || modal.style.display === 'none') return;
    renderBodyViewModalViewer(decoded, fullBodyText);
  }
}

function closeBodyViewModal() {
  const modal = document.getElementById('body-view-modal');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  if (bodyModalOpenerEl && typeof bodyModalOpenerEl.focus === 'function') {
    bodyModalOpenerEl.focus();
  }
  bodyModalOpenerEl = null;
}
