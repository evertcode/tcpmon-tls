function renderRequestActions(data, exchangeIndex) {
  if (!data?.sessionId || !data?.routeId) {
    return null;
  }
  const actions = document.createElement('div');
  actions.className = 'payload-actions';
  if (livePendingEvents(data).length) {
    // Replaying a copy while the original is still held would send the request twice.
    const note = document.createElement('p');
    note.className = 'muted payload-actions-note';
    note.textContent = 'Replay is available after this request is forwarded or dropped.';
    actions.appendChild(note);
    return actions;
  }
  const replayDataset = {
    routeId: data.routeId,
    sessionId: data.sessionId,
    exchangeIndex: String(exchangeIndex),
  };
  actions.append(
    buildPayloadActionButton('primary action-main', 'replay-payload', {
      ...replayDataset, destination: 'listener'
    }, 'Send via proxy', 'replay'),
    buildPayloadActionButton('secondary action-alt', 'replay-payload', {
      ...replayDataset, destination: 'target'
    }, 'Send to target', 'send'),
    buildPayloadActionButton('secondary action-alt', 'copy-curl-from-session', {}, 'Copy as cURL', 'copy'),
    buildPayloadActionsMenu()
  );
  // Narrow inspectors show these as icons, so the tooltip carries the label.
  actions.querySelectorAll('.action-alt').forEach(button => {
    button.title = button.textContent;
  });
  return actions;
}

function buildPayloadActionsMenu() {
  const menu = document.createElement('details');
  menu.className = 'payload-actions-menu';

  const summary = document.createElement('summary');
  summary.className = 'utility payload-actions-menu-trigger';
  summary.title = 'More actions';
  setButtonContent(summary, 'More', 'more');

  const items = document.createElement('div');
  items.className = 'payload-actions-menu-items';
  items.append(
    buildPayloadActionButton('payload-menu-item', 'download-exchange', { format: 'json' }, 'Download JSON', 'download'),
    buildPayloadActionButton('payload-menu-item', 'download-exchange', { format: 'xml' }, 'Download XML', 'download'),
    buildPayloadActionButton('payload-menu-item', 'edit-and-resend', {}, 'Edit & send', 'edit')
  );

  menu.append(summary, items);
  menu.addEventListener('toggle', () => {
    if (!menu.open || typeof window === 'undefined' || window.innerWidth <= 760 || typeof summary.getBoundingClientRect !== 'function') {
      items.style.position = '';
      items.style.top = '';
      items.style.right = '';
      items.style.bottom = '';
      return;
    }
    const rect = summary.getBoundingClientRect();
    items.style.position = 'fixed';
    items.style.top = `${Math.round(rect.bottom + 6)}px`;
    items.style.right = `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`;
    items.style.bottom = 'auto';
  });
  return menu;
}

async function fetchFullBodyText(sessionId, exchangeIndex, direction, decoded) {
  if (!decoded.bodyTruncated) return decoded.bodyText || '';
  try {
    const data = await fetchJson(
      `/api/sessions/${sessionId}/exchanges/${exchangeIndex}/body?direction=${direction}`
    );
    return data.bodyText || '';
  } catch {
    return decoded.bodyText || '';
  }
}

/**
 * Builds one HAR 1.2 entry from a decoded exchange of /api/sessions/{id}.
 * Body texts default to the decoded preview when the full body was not fetched.
 */
function buildHarEntry({ exchange, targetAddress, events, startedAt, durationMs, requestBodyText, responseBodyText }) {
  const req = exchange.request;
  const res = exchange.response;
  const reqDecoded = req.decoded || {};
  const resDecoded = res ? (res.decoded || {}) : {};
  const reqHeaders = Array.isArray(reqDecoded.headers) ? reqDecoded.headers : [];
  const resHeaders = Array.isArray(resDecoded.headers) ? resDecoded.headers : [];
  const reqMeta = reqDecoded.request || {};
  const resStart = resDecoded.startLine || '';
  const statusCode = parseInt((resStart.split(' ')[1] || '0'), 10) || 0;
  const ttfb = calcTtfb(events || []);
  const totalMs = durationMs != null ? Number(durationMs) : 0;
  const reqBodyText = requestBodyText ?? reqDecoded.bodyText ?? '';
  const resBodyText = responseBodyText ?? resDecoded.bodyText ?? '';
  const url = 'https://' + (targetAddress || 'unknown') + (reqMeta.path || '/') + (reqMeta.query ? '?' + reqMeta.query : '');
  return {
    startedDateTime: new Date(startedAt || Date.now()).toISOString(),
    time: totalMs,
    request: {
      method: reqMeta.method || 'GET',
      url,
      httpVersion: reqMeta.version || 'HTTP/1.1',
      headers: reqHeaders.map(h => ({ name: h.name || '', value: h.value || '' })),
      queryString: [],
      cookies: [],
      headersSize: -1,
      bodySize: req.size || 0,
      postData: reqBodyText ? { mimeType: '', text: reqBodyText } : undefined
    },
    response: res ? {
      status: statusCode,
      statusText: resStart.split(' ').slice(2).join(' ') || '',
      httpVersion: (resStart.split(' ')[0]) || 'HTTP/1.1',
      headers: resHeaders.map(h => ({ name: h.name || '', value: h.value || '' })),
      cookies: [],
      content: {
        size: res.size || 0,
        mimeType: (resHeaders.find(h => String(h.name || '').toLowerCase() === 'content-type') || {}).value || '',
        text: resBodyText
      },
      redirectURL: '',
      headersSize: -1,
      bodySize: res.size || 0
    } : { status: 0, statusText: '', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: '', text: '' }, redirectURL: '', headersSize: -1, bodySize: -1 },
    cache: {},
    timings: { send: 0, wait: ttfb != null ? ttfb : totalMs, receive: 0 }
  };
}

function buildHarDocument(entries) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'tcpmon-tls', version: '1.0' },
      entries
    }
  };
}

function findSessionExchange(details, exchangeIndex) {
  const exchanges = Array.isArray(details?.exchanges) ? details.exchanges : [];
  return exchanges.find(exchange => Number(exchange.index ?? 0) === Number(exchangeIndex ?? 0)) || null;
}

function harBodyKey(sessionId, exchangeIndex) {
  return `${sessionId}:${Number(exchangeIndex ?? 0)}`;
}

/**
 * HAR with one entry per request row, in row order. Rows whose session details or exchange are missing are left out,
 * so the file holds only the requests of the filtered view.
 */
function buildHarFromRows(rows, detailsBySessionId, bodyTextsByKey = {}) {
  const entries = [];
  for (const row of rows || []) {
    const details = detailsBySessionId[row.sessionId];
    const exchange = findSessionExchange(details, row.exchangeIndex);
    if (!exchange || !exchange.request) continue;
    const bodies = bodyTextsByKey[harBodyKey(row.sessionId, row.exchangeIndex)] || {};
    entries.push(buildHarEntry({
      exchange,
      targetAddress: details.targetAddress || row.targetAddress,
      events: details.events || [],
      startedAt: row.startedAt,
      durationMs: row.durationMs,
      requestBodyText: bodies.request,
      responseBodyText: bodies.response
    }));
  }
  return buildHarDocument(entries);
}

function downloadHar(har, fileStem) {
  const blob = new Blob([JSON.stringify(har, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  link.href = URL.createObjectURL(blob);
  link.download = `tcpmon-${fileStem || 'export'}-${dateStr}.har`;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function exportHar() {
  const sessions = sessionsForActiveRoute();
  const activeRoute = getState('activeRoute');
  if (!sessions.length) { setStatus('error', 'No sessions to export'); return; }
  setStatus('info', 'Building HAR export...');
  const entries = [];
  for (const session of sessions) {
    try {
      const data = await fetchJson('/api/sessions/' + session.sessionId);
      const exchanges = data.exchanges || [];
      for (const exchange of exchanges) {
        if (!exchange.request) continue;
        const exchangeIndex = exchange.index ?? 0;
        const [requestBodyText, responseBodyText] = await Promise.all([
          fetchFullBodyText(session.sessionId, exchangeIndex, 'request', exchange.request.decoded || {}),
          exchange.response
            ? fetchFullBodyText(session.sessionId, exchangeIndex, 'response', exchange.response.decoded || {})
            : Promise.resolve('')
        ]);
        entries.push(buildHarEntry({
          exchange,
          targetAddress: data.targetAddress,
          events: data.events || [],
          startedAt: session.startedAt,
          durationMs: session.durationMs,
          requestBodyText,
          responseBodyText
        }));
      }
    } catch (e) {
      // Skip failed sessions.
    }
  }
  downloadHar(buildHarDocument(entries), activeRoute);
  setStatus('success', `HAR exported: ${entries.length} request${entries.length !== 1 ? 's' : ''}`);
}

/** Upper bound on rows in a filtered HAR export, so a broad filter cannot trigger thousands of detail requests. */
const FILTERED_HAR_MAX_ROWS = 1000;
const FILTERED_HAR_PAGE_SIZE = 200;

/** Reads every row matching the current filters (all pages), with the same time window as the table. */
async function fetchAllFilteredRequestRows() {
  const routeId = getState('searchAllRoutes') ? null : getState('activeRoute');
  const rows = [];
  let cursor = null;
  do {
    const params = buildRequestQueryParams({
      routeId,
      limit: FILTERED_HAR_PAGE_SIZE,
      cursor,
      ...activeRequestFilters(),
      range: getState('requestResolvedRange')
    });
    const page = await fetchJson('/api/requests?' + params);
    rows.push(...(Array.isArray(page.requests) ? page.requests : []));
    cursor = page.hasMore ? page.nextCursor : null;
  } while (cursor && rows.length < FILTERED_HAR_MAX_ROWS);
  return { rows: rows.slice(0, FILTERED_HAR_MAX_ROWS), capped: Boolean(cursor) || rows.length > FILTERED_HAR_MAX_ROWS };
}

async function exportFilteredHar() {
  setStatus('info', 'Building HAR export of the filtered requests...');
  try {
    const { rows, capped } = await fetchAllFilteredRequestRows();
    if (!rows.length) { setStatus('error', 'No requests match the current filters'); return; }
    const detailsBySessionId = {};
    for (const sessionId of new Set(rows.map(row => row.sessionId))) {
      try {
        detailsBySessionId[sessionId] = await fetchJson('/api/sessions/' + encodeURIComponent(sessionId));
      } catch (_) {
        // A session removed since the listing (for example by retention) is left out of the export.
      }
    }
    const bodyTextsByKey = {};
    for (const row of rows) {
      const exchange = findSessionExchange(detailsBySessionId[row.sessionId], row.exchangeIndex);
      if (!exchange || !exchange.request) continue;
      const exchangeIndex = exchange.index ?? 0;
      const [request, response] = await Promise.all([
        fetchFullBodyText(row.sessionId, exchangeIndex, 'request', exchange.request.decoded || {}),
        exchange.response ? fetchFullBodyText(row.sessionId, exchangeIndex, 'response', exchange.response.decoded || {}) : Promise.resolve('')
      ]);
      bodyTextsByKey[harBodyKey(row.sessionId, row.exchangeIndex)] = { request, response };
    }
    const har = buildHarFromRows(rows, detailsBySessionId, bodyTextsByKey);
    const routeId = getState('searchAllRoutes') ? 'all-routes' : getState('activeRoute');
    downloadHar(har, `${routeId || 'export'}-filtered`);
    const count = har.log.entries.length;
    const suffix = capped ? ` (first ${FILTERED_HAR_MAX_ROWS} matches)` : '';
    setStatus('success', `HAR exported: ${count} request${count !== 1 ? 's' : ''}${suffix}`);
  } catch (error) {
    setStatus('error', 'HAR export failed: ' + error.message);
  }
}

/** Export URL for the server-side session bundle; scoped to a route when one is selected. */
function buildSessionExportUrl(routeId) {
  return routeId ? '/api/export?routeId=' + encodeURIComponent(routeId) : '/api/export';
}

function formatImportResult(result) {
  const imported = Number(result?.imported) || 0;
  const skipped = Number(result?.skipped) || 0;
  return `Imported ${imported} session${imported !== 1 ? 's' : ''} (${skipped} skipped)`;
}

async function exportSessions() {
  const routeId = getState('activeRoute');
  setStatus('info', routeId ? `Exporting sessions of ${routeId}...` : 'Exporting all sessions...');
  try {
    const blob = await fetchBlob(buildSessionExportUrl(routeId));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `tcpmon-export-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus('success', 'Sessions exported');
  } catch (error) {
    setStatus('error', 'Export failed: ' + error.message);
  }
}

function openSessionImportPicker() {
  const input = document.getElementById('session-import-file-input');
  if (!input) return;
  input.value = '';
  input.click();
}

async function handleSessionImportFileSelected(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  setStatus('info', 'Importing sessions...');
  try {
    const result = await fetchJson('/api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await file.text()
    });
    setStatus('success', formatImportResult(result));
  } catch (error) {
    setStatus('error', 'Import failed: ' + error.message);
  }
}

function resolvePayload(isRequest) {
  const data = getState('lastLoadedSession');
  if (!data) return null;
  const activeExchangeIndex = getState('activeExchangeIndex');
  const exchange = (data.exchanges || [])[activeExchangeIndex] || {};
  return isRequest
    ? (exchange.request || data.latestRequest)
    : (exchange.response || data.latestResponse);
}

async function resolveFullBody(payload, isRequest) {
  const decoded = payload.decoded || {};
  if (!decoded.bodyTruncated) return decoded.bodyText || '';
  const sessionId = getState('activeSession') || '';
  const exchangeIndex = getState('activeExchangeIndex') || 0;
  return fetchFullBodyText(sessionId, exchangeIndex, isRequest ? 'request' : 'response', decoded);
}

async function saveSessionNotes() {
  const sessionId = getState('activeSession');
  if (!sessionId) return;
  const notes = document.getElementById('session-notes-input').value;
  try {
    await fetchJson('/api/sessions/' + encodeURIComponent(sessionId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes })
    });
    const lastLoadedSession = getState('lastLoadedSession');
    if (lastLoadedSession && lastLoadedSession.sessionId === sessionId) {
      lastLoadedSession.notes = notes;
    }
    setStatus('success', 'Notes saved');
    renderRouteHeader();
    document.getElementById('session-notes-input')?.focus();
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function copyCurrentBody(isRequest, triggerBtn = null) {
  const payload = resolvePayload(isRequest);
  if (!payload) return;
  const fullBodyText = await resolveFullBody(payload, isRequest);
  const bodyText = formatBody({ ...(payload.decoded || {}), bodyText: fullBodyText });
  if (!bodyText) return;
  copyText(bodyText);
  if (triggerBtn) {
    flashButtonCopied(triggerBtn, 'Copy body', 'copy');
  }
}

function copyCurrentHeaders(isRequest, triggerBtn = null) {
  const payload = resolvePayload(isRequest);
  if (!payload) return;
  const headers = Array.isArray(payload.decoded?.headers) ? payload.decoded.headers : [];
  if (!headers.length) return;
  const text = headers.map(h => (h.name || '') + ': ' + (h.value || '')).join('\n');
  copyText(text);
  if (triggerBtn) {
    flashButtonCopied(triggerBtn, 'Copy headers', 'copy');
  }
}

async function copyCurlFromSession() {
  const lastLoadedSession = getState('lastLoadedSession');
  const payload = resolvePayload(true);
  if (!payload) return;
  const decoded = payload.decoded || {};
  const fullBodyText = await resolveFullBody(payload, true);
  const curl = generateCurl((lastLoadedSession || {}).targetAddress || '', { ...decoded, bodyText: fullBodyText });
  copyText(curl);
}

async function downloadExchange(format) {
  const lastLoadedSession = getState('lastLoadedSession');
  if (!lastLoadedSession) return;
  const exchangeIndex = getState('activeExchangeIndex') || 0;
  const exchange = (lastLoadedSession.exchanges || [])[exchangeIndex] || {};
  const reqPayload = exchange.request || lastLoadedSession.latestRequest;
  const resPayload = exchange.response || lastLoadedSession.latestResponse;
  const reqDecoded = reqPayload?.decoded || {};
  const resDecoded = resPayload?.decoded || {};
  const [reqBody, resBody] = await Promise.all([
    reqPayload ? resolveFullBody(reqPayload, true) : Promise.resolve(''),
    resPayload ? resolveFullBody(resPayload, false) : Promise.resolve('')
  ]);
  const reqMeta = reqDecoded.request || {};
  const resStart = (resDecoded.startLine || '').split(' ');
  const meta = {
    exportedAt: new Date().toISOString(),
    sessionId: lastLoadedSession.sessionId || '',
    targetAddress: lastLoadedSession.targetAddress || '',
    startedAt: lastLoadedSession.startedAt || '',
    durationMs: lastLoadedSession.durationMs ?? null
  };
  const requestBody = formatExportBody(reqDecoded, reqBody);
  const responseBody = formatExportBody(resDecoded, resBody);
  const request = {
    method: reqMeta.method || '',
    path: reqMeta.path || '',
    query: reqMeta.query || '',
    body: requestBody
  };
  const response = {
    body: responseBody
  };
  const sessionId = lastLoadedSession.sessionId || 'exchange';
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `tcpmon-${sessionId}-ex${exchangeIndex}-${dateStr}`;
  if (format === 'xml') {
    const xml = buildExchangeXml(meta, request, response);
    triggerDownload(xml, `${filename}.xml`, 'application/xml');
  } else {
    const json = JSON.stringify({
      meta,
      request: { ...request, body: formatExportJsonBody(reqDecoded, reqBody) },
      response: { ...response, body: formatExportJsonBody(resDecoded, resBody) }
    }, null, 2);
    triggerDownload(json, `${filename}.json`, 'application/json');
  }
}

function formatExportBody(decoded, bodyText) {
  return formatBody({ ...(decoded || {}), bodyText: bodyText || '' });
}

function formatExportJsonBody(decoded, bodyText) {
  const rawBody = String(bodyText || '');
  if (!rawBody) {
    return '';
  }
  const contentType = getHeaderValue(decoded?.headers, 'content-type').toLowerCase();
  if (contentType.includes('json') || looksLikeJson(rawBody)) {
    try {
      return JSON.parse(rawBody);
    } catch {
      return formatExportBody(decoded, rawBody);
    }
  }
  return formatExportBody(decoded, rawBody);
}

function buildExchangeXml(meta, request, response) {
  function tag(name, value) {
    return `<${name}>${escapeXml(String(value ?? ''))}</${name}>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<exchange>
  <meta>
    ${tag('exportedAt', meta.exportedAt)}
    ${tag('sessionId', meta.sessionId)}
    ${tag('targetAddress', meta.targetAddress)}
    ${tag('startedAt', meta.startedAt)}
    ${tag('durationMs', meta.durationMs ?? '')}
  </meta>
  <request>
    ${tag('method', request.method)}
    ${tag('path', request.path)}
    ${tag('query', request.query)}
${buildXmlBodyTag(request.body, '    ')}
  </request>
  <response>
${buildXmlBodyTag(response.body, '    ')}
  </response>
</exchange>`;
}

function buildXmlBodyTag(body, indent = '') {
  const text = String(body ?? '');
  if (!text) {
    return `${indent}<body/>`;
  }
  const cdata = wrapCdata(text);
  return `${indent}<body>\n${indent}  ${cdata}\n${indent}</body>`;
}

function wrapCdata(value) {
  return `<![CDATA[${String(value ?? '').replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function generateCurl(targetAddress, decoded) {
  if (!decoded.isHttp) return '';
  const req = decoded.request || {};
  const headers = Array.isArray(decoded.headers) ? decoded.headers : [];
  const method = req.method || 'GET';
  const path = req.path || '/';
  const query = req.query ? '?' + req.query : '';
  let host = targetAddress || '';
  if (host && !host.startsWith('http')) {
    host = 'https://' + host;
  }
  const url = host + path + query;
  const parts = [`curl -X ${method} '${url}'`];
  for (const h of headers) {
    const name = String(h.name || '').toLowerCase();
    if (name === 'content-length' || name === 'transfer-encoding') continue;
    parts.push(`  -H '${h.name}: ${String(h.value || '').replaceAll("'", "\\'")}'`);
  }
  const body = decoded.bodyText || '';
  if (body) {
    parts.push(`  -d '${body.replaceAll("'", "\\'")}'`);
  }
  return parts.join(' \\\n');
}

function flashButtonCopied(button, defaultLabel = 'Copy', defaultIcon = 'copy') {
  if (!button) return;
  const originalLabel = button.dataset.copiedRestoreLabel || button.textContent || defaultLabel;
  const originalIcon = button.dataset.copiedRestoreIcon || defaultIcon;
  button.dataset.copiedRestoreLabel = originalLabel;
  button.dataset.copiedRestoreIcon = originalIcon;
  if (button._copiedTimer) {
    clearTimeout(button._copiedTimer);
  }
  setButtonContent(button, 'Copied', 'check');
  button.classList.add('is-copied');
  button._copiedTimer = setTimeout(() => {
    setButtonContent(button, originalLabel, originalIcon);
    button.classList.remove('is-copied');
    button._copiedTimer = null;
  }, 1500);
}

function copyHeaderValue(value, triggerBtn = null) {
  if (typeof copyText === 'function') {
    copyText(String(value ?? ''));
  }
  if (triggerBtn) {
    flashButtonCopied(triggerBtn, 'Copy value', 'copy');
  }
}

function renderHeadersTable(headers, decoded, isRequest, filterQuery = '') {
  if (!decoded.isHttp) {
    const pre = document.createElement('pre');
    pre.textContent = 'Non-HTTP payload';
    return pre;
  }
  if (!headers.length) {
    const pre = document.createElement('pre');
    pre.textContent = 'No headers';
    return pre;
  }
  const needle = String(filterQuery || '').trim().toLowerCase();
  const filtered = needle
    ? headers.filter(h =>
      String(h.name || '').toLowerCase().includes(needle) ||
      String(h.value || '').toLowerCase().includes(needle))
    : headers;

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'headers-filter-empty muted';
    empty.textContent = `No headers match "${String(filterQuery || '').trim()}".`;
    return empty;
  }

  const fragment = document.createDocumentFragment();

  const table = document.createElement('table');
  table.className = 'headers-table';
  const tbody = document.createElement('tbody');
  for (const header of filtered) {
    const row = document.createElement('tr');
    row.className = 'header-row';
    const name = header.name || '';
    const value = header.value || '';

    const valueCell = document.createElement('td');
    valueCell.className = 'header-value-cell';
    if (isRedactedHeaderValue(value)) {
      valueCell.appendChild(buildRedactedHeaderValue());
      row.append(buildHeaderCell(name), valueCell);
      tbody.appendChild(row);
      continue;
    }
    const valueText = document.createElement('span');
    valueText.className = 'header-value-text';
    valueText.textContent = value;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'utility header-copy-btn';
    copyBtn.dataset.action = 'copy-header-value';
    copyBtn.dataset.headerValue = value;
    copyBtn.title = `Copy ${name || 'header'} value`;
    copyBtn.setAttribute('aria-label', `Copy ${name || 'header'} value`);
    setButtonContent(copyBtn, 'Copy value', 'copy');

    valueCell.append(valueText, copyBtn);
    row.append(buildHeaderCell(name), valueCell);
    tbody.appendChild(row);
  }
  table.appendChild(tbody);

  fragment.appendChild(table);
  return fragment;
}

// Must match HeaderRedactor.PLACEHOLDER on the server.
const REDACTED_HEADER_PLACEHOLDER = '[redacted]';

function isRedactedHeaderValue(value) {
  return String(value || '').trim() === REDACTED_HEADER_PLACEHOLDER;
}

function buildRedactedHeaderValue() {
  const placeholder = document.createElement('span');
  placeholder.className = 'header-value-text header-value-redacted';
  placeholder.textContent = '••• (redacted)';
  placeholder.title = 'Hidden by ui.redactHeaders. Replay uses the original value.';
  return placeholder;
}

function showEdit(pendingId, decodedPayload, base64Value) {
  const editor = document.getElementById('editor');
  if (!editor) return;
  editor.dataset.pendingId = pendingId;
  if (decodedPayload?.isHttp) {
    const request = decodedPayload.request || {};
    editor.replaceChildren(buildHttpEditorCard(pendingId, request, decodedPayload));
    return;
  }
  editor.replaceChildren(buildRawEditorCard(pendingId, base64Value || ''));
}

function pendingRequestLabel(pendingId, session) {
  if (!session) return pendingId;
  const events = Array.isArray(session.events) ? session.events : [];
  const match = events.find(e => e && e.pendingId === pendingId);
  const startLine = match?.decoded?.startLine || session.latestRequest?.decoded?.startLine || '';
  if (startLine) {
    const parts = startLine.trim().split(/\s+/);
    if (parts.length >= 2) {
      const target = parts[1].split('?')[0];
      return `${parts[0]} ${target}`;
    }
  }
  const method = session.requestMethod || session.latestRequest?.decoded?.request?.method || '';
  const path = session.requestPath || session.latestRequest?.decoded?.request?.path || '';
  if (method && path) {
    return `${method} ${path}`;
  }
  return pendingId;
}

function pendingToastText(action, pendingId, session = null) {
  const label = pendingRequestLabel(pendingId, session);
  if (action === 'drop' || action === 'dropped') return `${label} dropped`;
  if (action === 'edit' || action === 'edited' || action === 'forward-edited') return `${label} forwarded with edits`;
  return `${label} forwarded`;
}

function resolveSessionForPending(pendingId) {
  const loaded = typeof getState === 'function' ? getState('lastLoadedSession') : null;
  if (loaded && Array.isArray(loaded.events) && loaded.events.some(e => e && e.pendingId === pendingId)) {
    return loaded;
  }
  if (loaded && loaded.sessionId === getState('activeSession')) {
    return loaded;
  }
  const sessions = typeof getState === 'function' ? (getState('allSessions') || []) : [];
  return sessions.find(s => s && s.sessionId === getState('activeSession')) || null;
}

async function releasePending(pendingId) {
  try {
    const session = resolveSessionForPending(pendingId);
    await fetchJson('/api/pending/' + pendingId + '/forward', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    setStatus('success', pendingToastText('forward', pendingId, session));
    refreshAfterPendingResolved();
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function dropPending(pendingId) {
  try {
    const session = resolveSessionForPending(pendingId);
    await fetchJson('/api/pending/' + encodeURIComponent(pendingId) + '/drop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    setStatus('success', pendingToastText('drop', pendingId, session));
    refreshAfterPendingResolved();
  } catch (error) {
    setStatus('error', error.message);
  }
}

/** The server event can lag behind the response, so refresh the Pending count and the panel now. */
function refreshAfterPendingResolved() {
  if (typeof scheduleListRefresh === 'function') scheduleListRefresh();
  const activeSession = getState('activeSession');
  if (activeSession) loadSessionDetails(activeSession).catch(() => {});
}

/** Selects the most recent held request on the active route and puts focus on its main action. */
async function jumpToNewestPending() {
  const session = findNewestPendingSession(sessionsForActiveRoute());
  if (!session) {
    setStatus('info', 'No request is held on this route.');
    return;
  }
  await selectSession(session.sessionId, 0);
  document.querySelector('#exchange-intercept [data-action="release-pending"]')?.focus();
}

async function toggleRouteIntercept(routeId, enabled) {
  try {
    const updated = await fetchJson('/api/routes/' + encodeURIComponent(routeId) + '/intercept', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    setState('proxyConfig', replaceConfigRoute(getState('proxyConfig'), updated));
    setStatus('success', interceptToastText(routeId, Boolean(updated.interceptEnabled)));
    renderApp({ detail: false });
    document.querySelector('#route-header [data-action="toggle-route-intercept"]')?.focus();
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function switchRouteActiveTarget(routeId, targetId) {
  if (!routeId || !targetId) return;
  try {
    const updated = await fetchJson('/api/routes/' + encodeURIComponent(routeId) + '/active-target', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetId })
    });
    setState('proxyConfig', replaceConfigRoute(getState('proxyConfig'), updated));
    setStatus('success', activeTargetToastText(updated.target));
    renderApp({ detail: false });
    if (getState('configPanelOpen') && typeof renderConfigPanel === 'function') {
      renderConfigPanel();
    }
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function submitEdited(pendingId) {
  const content = document.getElementById('payload-editor').value;
  try {
    const session = resolveSessionForPending(pendingId);
    await fetchJson('/api/pending/' + pendingId + '/forward', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ encoding: 'utf8', content })
    });
    setStatus('success', pendingToastText('edit', pendingId, session));
    refreshAfterPendingResolved();
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function submitStructuredHttp(pendingId) {
  try {
    const session = resolveSessionForPending(pendingId);
    await fetchJson('/api/pending/' + pendingId + '/forward', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        http: {
          method: document.getElementById('http-method').value,
          path: document.getElementById('http-path').value,
          query: document.getElementById('http-query').value,
          version: document.getElementById('http-version').value,
          headersText: document.getElementById('http-headers').value,
          bodyText: document.getElementById('http-body').value
        }
      })
    });
    setStatus('success', pendingToastText('edit', pendingId, session));
    refreshAfterPendingResolved();
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function replayEvent(sessionId, eventId, destination) {
  try {
    const result = await fetchJson('/api/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, eventId, destination })
    });
    setStatus('success', formatReplayOutcome(result));
  } catch (error) {
    setStatus('error', error.message);
  }
}

async function replayPayload(routeId, sessionId, exchangeIndex, destination) {
  try {
    const result = await fetchJson('/api/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ routeId, sessionId, exchangeIndex, destination })
    });
    setStatus('success', formatReplayOutcome(result));
  } catch (error) {
    setStatus('error', error.message);
  }
}

/** Moves to another exchange of the same connection; the list follows when it shows that exchange. */
async function selectExchange(index) {
  const activeSession = getState('activeSession');
  if (!activeSession) return;
  const direction = document.activeElement?.dataset?.exchangeNav || '';
  await selectSession(activeSession, index);
  const row = document.querySelector('tr.session-entry.active');
  row?.scrollIntoView?.({ block: 'nearest' });
  // Live refreshes replace a selection the list does not have, unless the arrows led there.
  setState('unlistedExchangeKey', row ? '' : activeExchangeKey());
  if (!direction) return;
  // The header was redrawn: keep focus on the same arrow, or on the other one at either end.
  const buttons = [...document.querySelectorAll('.exchange-nav button')].filter(button => !button.disabled);
  (buttons.find(button => button.dataset.exchangeNav === direction) || buttons[0])?.focus();
}

async function copyText(text) {
  if (!text) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', 'true');
      helper.style.position = 'absolute';
      helper.style.left = '-9999px';
      document.body.appendChild(helper);
      helper.select();
      document.execCommand('copy');
      document.body.removeChild(helper);
    }
    setStatus('success', 'Copied to clipboard');
  } catch (error) {
    setStatus('error', 'Unable to copy');
  }
}

function buildHttpEditorCard(pendingId, request, decodedPayload) {
  const card = document.createElement('section');
  card.className = 'editor-card';

  const title = document.createElement('h3');
  title.textContent = 'Edit pending HTTP payload';

  const grid = document.createElement('div');
  grid.className = 'editor-grid';

  const requestGrid = document.createElement('div');
  requestGrid.className = 'request-grid';
  requestGrid.append(
    buildEditorInput('http-method', request.method || '', 'Method'),
    buildEditorInput('http-path', request.path || '', 'Path'),
    buildEditorInput('http-query', request.query || '', 'Query'),
    buildEditorInput('http-version', request.version || 'HTTP/1.1', 'Version')
  );

  const headers = document.createElement('textarea');
  headers.id = 'http-headers';
  headers.rows = 8;
  headers.placeholder = 'Headers';
  headers.setAttribute('aria-label', 'HTTP headers');
  headers.value = decodedPayload.headersText || '';

  const body = document.createElement('textarea');
  body.id = 'http-body';
  body.rows = 10;
  body.placeholder = 'Body';
  body.setAttribute('aria-label', 'HTTP body');
  body.value = decodedPayload.bodyText || '';

  const actions = document.createElement('div');
  actions.className = 'actions editor-actions';
  actions.append(
    buildEditorCancelButton(),
    buildEditorActionButton('submit-structured-http', pendingId, 'Forward edited HTTP')
  );

  grid.append(requestGrid, headers, body, actions);
  card.append(title, grid);
  return card;
}

function decodePendingRawBase64(base64Value) {
  if (!base64Value) return '';
  try {
    return atob(base64Value);
  } catch {
    return String(base64Value);
  }
}

function buildRawEditorCard(pendingId, base64Value) {
  const card = document.createElement('section');
  card.className = 'editor-card';

  const title = document.createElement('h3');
  title.textContent = 'Edit pending payload';

  const grid = document.createElement('div');
  grid.className = 'editor-grid';

  const textarea = document.createElement('textarea');
  textarea.id = 'payload-editor';
  textarea.rows = 10;
  textarea.placeholder = 'Raw payload';
  textarea.setAttribute('aria-label', 'Raw payload content');
  textarea.value = decodePendingRawBase64(base64Value);

  const actions = document.createElement('div');
  actions.className = 'actions editor-actions';
  actions.append(
    buildEditorCancelButton(),
    buildEditorActionButton('submit-edited', pendingId, 'Forward edited')
  );

  grid.append(textarea, actions);
  card.append(title, grid);
  return card;
}

function buildEditorCancelButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.dataset.action = 'cancel-edit-pending';
  button.textContent = 'Cancel';
  return button;
}

function buildEditorInput(id, value, placeholder) {
  const input = document.createElement('input');
  input.id = id;
  input.value = value;
  input.placeholder = placeholder;
  if (placeholder) input.setAttribute('aria-label', placeholder);
  return input;
}

function buildEditorActionButton(action, pendingId, label) {
  const button = document.createElement('button');
  button.className = 'primary action-edit';
  button.dataset.action = action;
  button.dataset.pendingId = pendingId;
  setButtonContent(button, label, 'send');
  return button;
}

function buildPayloadActionButton(className, action, dataset, label, iconName = '') {
  const button = document.createElement('button');
  button.className = className;
  button.dataset.action = action;
  for (const [key, value] of Object.entries(dataset)) {
    button.dataset[key] = value;
  }
  setButtonContent(button, label, iconName);
  return button;
}

function buildHeaderCell(text) {
  const cell = document.createElement('td');
  cell.textContent = text;
  return cell;
}
