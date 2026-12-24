async function loadSessionDetails(sessionId) {
  const payloadsEl = document.getElementById('payloads');
  if (payloadsEl) {
    if (!payloadsEl.children.length) {
      payloadsEl.replaceChildren(buildSkeleton('payload', 2));
    }
    // A refresh of the exchange on screen must not dim it or swallow clicks.
    if (payloadsEl.querySelector('.payload-grid')?.dataset.sessionId !== String(sessionId)) {
      payloadsEl.classList.add('loading-overlay');
    }
  }
  try {
    const data = await fetchJson('/api/sessions/' + sessionId);
    setState('lastLoadedSession', data);
    if (getState('activeSession') === sessionId) {
      renderRouteHeader();
    }
    const exchanges = data.exchanges || [];
    const activeExchangeIndex = getState('activeExchangeIndex');
    if (activeExchangeIndex >= exchanges.length) {
      setState('activeExchangeIndex', 0);
    }
    const selectedExchangeIndex = getState('activeExchangeIndex');
    const activeExchange = exchanges[selectedExchangeIndex] || {};
    await hydrateExchangeBodies(data, activeExchange, selectedExchangeIndex);
    renderInterceptPanel(data);
    // Other exchanges of the session trigger refreshes too: leave the bodies alone unless this one changed.
    if (!isPayloadGridCurrent(activeExchange, data)) {
      const bodyViewState = captureBodyViewState();
      renderPayloads(activeExchange, data);
      restoreBodyViewState(bodyViewState);
    }
    renderEventsAndEditor(data);
  } catch (error) {
    if (payloadsEl) {
      const reason = error && error.message ? error.message : 'Unexpected error';
      payloadsEl.replaceChildren(buildErrorState(
        `Could not load request details: ${reason}`,
        'Retry',
        () => loadSessionDetails(sessionId)
      ));
    }
  } finally {
    if (payloadsEl) payloadsEl.classList.remove('loading-overlay');
  }
}

async function hydrateExchangeBodies(session, exchange, exchangeIndex) {
  if (!session?.sessionId || !exchange) return;
  await Promise.all([
    hydratePayloadBody(session.sessionId, exchangeIndex, exchange.request || session.latestRequest, 'request'),
    hydratePayloadBody(session.sessionId, exchangeIndex, exchange.response || session.latestResponse, 'response')
  ]);
}

async function hydratePayloadBody(sessionId, exchangeIndex, payload, direction) {
  const decoded = payload?.decoded;
  if (!decoded?.bodyTruncated) return;
  try {
    const data = await fetchJson(
      `/api/sessions/${sessionId}/exchanges/${exchangeIndex}/body?direction=${direction}`
    );
    decoded.bodyText = data.bodyText || '';
    decoded.bodyTruncated = false;
  } catch {
    // Keep the preview and fallback button if the full body cannot be fetched.
  }
}

const PAYLOAD_LAYOUT_STORAGE_KEY = 'tcpmon-payload-layout';
const BODY_WRAP_STORAGE_KEY = 'tcpmon-body-wrap';

function initializeBodyWrap() {
  let stored = null;
  try {
    stored = localStorage.getItem(BODY_WRAP_STORAGE_KEY);
  } catch (_) {
    stored = null;
  }
  setState('bodyWrap', stored === 'true');
}

function setBodyWrap(enabled) {
  const next = Boolean(enabled);
  setState('bodyWrap', next);
  try {
    localStorage.setItem(BODY_WRAP_STORAGE_KEY, String(next));
  } catch (_) {
    // Ignore storage failures and keep the in-memory wrap state.
  }
  document.querySelectorAll('.body-viewer').forEach(viewer => {
    viewer.classList.toggle('is-wrapped', next);
  });
  document.querySelectorAll('.body-wrap-toggle').forEach(btn => {
    btn.classList.toggle('active', next);
    btn.setAttribute('aria-pressed', String(next));
  });
}

function initializePayloadLayout() {
  let stored = null;
  try {
    stored = localStorage.getItem(PAYLOAD_LAYOUT_STORAGE_KEY);
  } catch (_) {
    stored = null;
  }
  setState('payloadLayout', stored === 'stacked' ? 'stacked' : 'split');
}

function setPayloadLayout(layout) {
  const next = layout === 'stacked' ? 'stacked' : 'split';
  setState('payloadLayout', next);
  try {
    localStorage.setItem(PAYLOAD_LAYOUT_STORAGE_KEY, next);
  } catch (_) {
    // Ignore storage errors and keep the in-memory layout preference.
  }
  const payloads = document.getElementById('payloads');
  const grid = payloads?.querySelector('.payload-grid');
  if (grid) {
    grid.classList.toggle('payload-grid-stacked', next === 'stacked');
  }
  payloads?.querySelectorAll('.payload-layout-btn').forEach(btn => {
    const active = btn.dataset.layout === next;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function buildPayloadsLayoutBar(activeLayout = 'split') {
  const bar = document.createElement('div');
  bar.className = 'payloads-layout-bar';

  const group = document.createElement('div');
  group.className = 'payload-layout-switch';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Payload layout');

  for (const [value, label] of [['split', 'Side-by-side'], ['stacked', 'Stacked']]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = activeLayout === value;
    btn.className = `payload-layout-btn${isActive ? ' active' : ''}`;
    btn.dataset.action = 'set-payload-layout';
    btn.dataset.layout = value;
    btn.setAttribute('aria-pressed', String(isActive));
    btn.textContent = label;
    group.appendChild(btn);
  }

  bar.appendChild(group);
  return bar;
}

const PAYLOAD_SIDE_STORAGE_KEY = 'tcpmon-payload-side';

function initializePayloadSide() {
  let stored = null;
  try {
    stored = localStorage.getItem(PAYLOAD_SIDE_STORAGE_KEY);
  } catch (_) {
    stored = null;
  }
  setState('payloadSide', stored === 'request' ? 'request' : 'response');
}

function activeExchangeKey() {
  return `${getState('activeSession') || ''}#${getState('activeExchangeIndex') || 0}`;
}

/**
 * The body a narrow inspector shows. Without a response it is the request, unless the user picked Response
 * for this same exchange to read why there is none.
 */
function resolvePayloadSide(exchange) {
  if (getState('payloadSide') === 'request') return 'request';
  if (exchange?.response || getState('payloadSideChosenFor') === activeExchangeKey()) return 'response';
  return 'request';
}

function setPayloadSide(side) {
  const next = side === 'request' ? 'request' : 'response';
  setState('payloadSide', next);
  setState('payloadSideChosenFor', activeExchangeKey());
  try {
    localStorage.setItem(PAYLOAD_SIDE_STORAGE_KEY, next);
  } catch (_) {
    // Ignore storage errors and keep the in-memory side.
  }
  const payloads = document.getElementById('payloads');
  const grid = payloads?.querySelector('.payload-grid');
  if (grid) grid.dataset.activeSide = next;
  payloads?.querySelectorAll('.payload-side-btn').forEach(btn => {
    const active = btn.dataset.side === next;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

/** Request/Response switch for the Body tab; CSS shows it only while the inspector is too narrow for both bodies. */
function buildPayloadSideSwitch(exchange, side) {
  const group = document.createElement('div');
  group.className = 'payload-layout-switch payload-side-switch';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Visible body');
  for (const [value, label] of [['request', 'Request'], ['response', 'Response']]) {
    const payload = exchange?.[value];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `payload-side-btn${value === side ? ' active' : ''}`;
    btn.dataset.action = 'set-payload-side';
    btn.dataset.side = value;
    btn.setAttribute('aria-pressed', String(value === side));
    btn.append(label);
    if (payload) {
      const size = document.createElement('span');
      size.className = 'payload-side-size';
      size.textContent = ` \u00b7 ${formatBytesText(payload.size)}`;
      btn.appendChild(size);
      btn.title = payloadMetaText(payload);
    }
    group.appendChild(btn);
  }
  return group;
}

const INSPECTOR_TAB_STORAGE_KEY = 'tcpmon-inspector-tab';
// Bodies are what users open an exchange for, so Body comes first and is the fallback.
const INSPECTOR_TAB_DEFAULT = 'body';
const INSPECTOR_TABS = [
  ['body', 'Body'],
  ['headers', 'Headers'],
  ['timing', 'Timing'],
  ['tls', 'TLS'],
  ['frames', 'Frames']
];

function initializeInspectorTab() {
  let stored = null;
  try {
    stored = localStorage.getItem(INSPECTOR_TAB_STORAGE_KEY);
  } catch (_) {
    stored = null;
  }
  setState('inspectorTab', INSPECTOR_TABS.some(([value]) => value === stored) ? stored : INSPECTOR_TAB_DEFAULT);
}

/** Frames only exists for sessions upgraded to WebSocket. */
function inspectorTabsFor(data) {
  return INSPECTOR_TABS.filter(([value]) => value !== 'frames' || Boolean(data && data.websocket));
}

/** The stored tab wins unless this session lacks it (Frames on a plain HTTP session). */
function resolveInspectorTab(data) {
  const stored = getState('inspectorTab');
  return inspectorTabsFor(data).some(([value]) => value === stored) ? stored : INSPECTOR_TAB_DEFAULT;
}

/** Arrow keys move along the tablist and wrap; Home and End jump to the ends. */
function nextInspectorTab(tabValues, current, key) {
  const index = Math.max(0, tabValues.indexOf(current));
  if (key === 'ArrowRight') return tabValues[(index + 1) % tabValues.length];
  if (key === 'ArrowLeft') return tabValues[(index - 1 + tabValues.length) % tabValues.length];
  if (key === 'Home') return tabValues[0];
  if (key === 'End') return tabValues[tabValues.length - 1];
  return null;
}

function buildInspectorTabs(data, activeTab = resolveInspectorTab(data)) {
  const tabs = document.createElement('div');
  tabs.className = 'inspector-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Exchange details');
  const available = inspectorTabsFor(data);
  for (const [value, label] of available) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `inspector-tab-${value}`;
    tab.className = `inspector-tab${value === activeTab ? ' active' : ''}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(value === activeTab));
    tab.setAttribute('aria-controls', 'inspector-tabpanel');
    tab.tabIndex = value === activeTab ? 0 : -1;
    tab.dataset.action = 'select-inspector-tab';
    tab.dataset.inspectorTab = value;
    tab.textContent = label;
    tabs.appendChild(tab);
  }
  tabs.addEventListener('keydown', event => {
    const next = nextInspectorTab(available.map(([value]) => value), resolveInspectorTab(data), event.key);
    if (!next) return;
    event.preventDefault();
    selectInspectorTab(next, { focus: true });
  });
  return tabs;
}

function selectInspectorTab(tab, options = {}) {
  const next = INSPECTOR_TABS.some(([value]) => value === tab) ? tab : INSPECTOR_TAB_DEFAULT;
  setState('inspectorTab', next);
  if (options.persist !== false) {
    // A tab the user picks in focus mode is the one to keep when leaving it.
    setState('bodyFocusReturnTab', null);
    try {
      localStorage.setItem(INSPECTOR_TAB_STORAGE_KEY, next);
    } catch (_) {
      // Ignore storage errors and keep the in-memory tab.
    }
  }
  const data = getState('lastLoadedSession');
  if (!data) return;
  const exchanges = data.exchanges || [];
  renderPayloads(exchanges[getState('activeExchangeIndex')] || {}, data);
  if (options.focus) {
    document.getElementById('payloads')
      ?.querySelector(`[data-inspector-tab="${resolveInspectorTab(data)}"]`)
      ?.focus();
  }
}

/**
 * What the Body and Headers cards show, so two equal signatures mean there is nothing to redraw.
 * chunkCount is left out: the API counts the chunks of the whole connection, so every later exchange raises it.
 */
function payloadGridSignature(request, response, data, tab) {
  return JSON.stringify([
    data.sessionId, getState('activeExchangeIndex') || 0, tab, request || null, response || null,
    response ? '' : responseEmptyMessage(data),
    Array.isArray(data.events) ? calcTtfb(data.events) : null
  ], (key, value) => (key === 'chunkCount' ? undefined : value));
}

function isPayloadGridCurrent(activeExchange, data) {
  const grid = document.getElementById('payloads')?.querySelector('.payload-grid');
  return Boolean(grid) && grid._signature === payloadGridSignature(
    activeExchange.request || data.latestRequest,
    activeExchange.response || data.latestResponse,
    data,
    resolveInspectorTab(data)
  );
}

function renderPayloads(activeExchange, data) {
  const request = activeExchange.request || data.latestRequest;
  const response = activeExchange.response || data.latestResponse;
  const payloads = document.getElementById('payloads');
  const layout = getState('payloadLayout') === 'stacked' ? 'stacked' : 'split';
  const tab = resolveInspectorTab(data);
  const panel = document.createElement('section');
  panel.id = 'inspector-tabpanel';
  panel.className = `inspector-tabpanel inspector-tabpanel-${tab}`;
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', `inspector-tab-${tab}`);
  const tabbar = document.createElement('div');
  tabbar.className = 'inspector-tabbar';
  tabbar.appendChild(buildInspectorTabs(data, tab));
  payloads.replaceChildren(tabbar, panel);

  if (tab === 'frames') {
    const frames = document.createElement('section');
    frames.id = 'ws-frames-panel';
    frames.className = 'ws-frames';
    panel.appendChild(frames);
    showWebSocketFrames(data.sessionId);
    return;
  }
  if (tab === 'timing') {
    panel.appendChild(buildTimingPanel(data));
    return;
  }
  if (tab === 'tls') {
    panel.appendChild(buildTlsPanel(data) || buildPayloadEmptySection('This connection did not use TLS on either side.'));
    return;
  }
  const grid = document.createElement('section');
  grid.className = `payload-grid${layout === 'stacked' ? ' payload-grid-stacked' : ''}`;
  grid._signature = payloadGridSignature(request, response, data, tab);
  grid.dataset.sessionId = String(data.sessionId || '');
  grid.dataset.exchangeIndex = String(getState('activeExchangeIndex') || 0);
  grid.append(
    buildPayloadCard('Request', request, 'CLIENT_TO_TARGET', data, tab),
    buildPayloadCard('Response', response, 'TARGET_TO_CLIENT', data, tab)
  );
  if (tab === 'body') {
    const side = resolvePayloadSide({ request, response });
    grid.dataset.activeSide = side;
    tabbar.appendChild(buildPayloadSideSwitch({ request, response }, side));
  }
  tabbar.appendChild(buildPayloadsLayoutBar(layout));
  panel.appendChild(grid);
}

const WEBSOCKET_FRAMES_PAGE_SIZE = 500;

/** Renders the Frames tab for a session, loading its frames the first time. */
function showWebSocketFrames(sessionId) {
  const cache = getState('webSocketFrames');
  if (cache.sessionId === sessionId) {
    renderWebSocketFramesPanel();
    // Frames that arrived while the tab was closed are fetched after the last loaded one.
    if (!cache.loading && !cache.hasMore && !cache.error) loadWebSocketFrames(sessionId);
    return;
  }
  setState('webSocketFrames', { sessionId, frames: [], hasMore: false, selectedSeq: null, loading: true, error: null });
  renderWebSocketFramesPanel();
  loadWebSocketFrames(sessionId);
}

/** Fetches the frames after the last loaded one and appends them; used for the first page, `Load more` and live updates. */
async function loadWebSocketFrames(sessionId) {
  const cache = getState('webSocketFrames');
  const lastSeq = cache.sessionId === sessionId && cache.frames.length ? cache.frames[cache.frames.length - 1].seq : null;
  const after = lastSeq == null ? '' : `&afterSeq=${lastSeq}`;
  try {
    const page = await fetchJson(`/api/sessions/${encodeURIComponent(sessionId)}/ws-frames?limit=${WEBSOCKET_FRAMES_PAGE_SIZE}${after}`);
    const current = getState('webSocketFrames');
    if (current.sessionId !== sessionId) return;
    const frames = [...current.frames, ...(page.frames || [])];
    setState('webSocketFrames', {
      ...current,
      frames,
      hasMore: Boolean(page.hasMore),
      selectedSeq: current.selectedSeq ?? (frames.length ? frames[0].seq : null),
      loading: false,
      error: null
    });
  } catch (error) {
    const current = getState('webSocketFrames');
    if (current.sessionId !== sessionId) return;
    setState('webSocketFrames', { ...current, loading: false, error: error.message || 'Unexpected error' });
  }
  renderWebSocketFramesPanel();
}

function selectWebSocketFrame(seq) {
  setState('webSocketFrames', { ...getState('webSocketFrames'), selectedSeq: Number(seq) });
  renderWebSocketFramesPanel();
}

/** Live update from the `ws-frame` event: appends new frames when the Frames tab of that session is open. */
function handleWebSocketFrameEvent(sessionId) {
  const cache = getState('webSocketFrames');
  if (getState('activeSession') !== sessionId || getState('inspectorTab') !== 'frames' || cache.sessionId !== sessionId) return;
  if (cache.loading || cache.hasMore || getState('webSocketFramesRefreshTimer')) return;
  setState('webSocketFramesRefreshTimer', setTimeout(() => {
    setState('webSocketFramesRefreshTimer', null);
    loadWebSocketFrames(sessionId);
  }, 250));
}

function renderWebSocketFramesPanel() {
  const panel = document.getElementById('ws-frames-panel');
  if (!panel) return;
  const { frames, hasMore, selectedSeq, loading, error } = getState('webSocketFrames');
  if (error) {
    panel.replaceChildren(buildErrorState(`Could not load frames: ${error}`, 'Retry', () => {
      const sessionId = getState('webSocketFrames').sessionId;
      setState('webSocketFrames', { ...getState('webSocketFrames'), error: null, loading: true });
      loadWebSocketFrames(sessionId);
    }));
    return;
  }
  if (!frames.length) {
    const empty = document.createElement('p');
    empty.className = 'muted ws-frames-empty';
    empty.textContent = loading ? 'Loading frames…' : 'No frames captured yet.';
    panel.replaceChildren(empty);
    return;
  }
  const filter = getState('webSocketFrameFilter') || 'all';
  const visible = filterWebSocketFrames(frames, filter);
  const list = document.createElement('div');
  list.className = 'ws-frames-list';
  list.appendChild(buildWebSocketFrameFilterChips(filter));
  if (visible.length) {
    list.appendChild(buildWebSocketFramesTable(visible, selectedSeq));
  } else {
    const none = document.createElement('p');
    none.className = 'muted ws-frames-empty';
    none.textContent = filter === 'control' ? 'No control frames.' : 'No data frames.';
    list.appendChild(none);
  }
  if (hasMore) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'utility ws-frames-more';
    more.dataset.action = 'load-more-ws-frames';
    more.textContent = 'Load more frames';
    list.appendChild(more);
  }
  const selected = visible.find(frame => frame.seq === selectedSeq) || visible[0];
  if (!selected) {
    panel.replaceChildren(list);
    return;
  }
  // Live updates re-render the list often: keep its scroll position, and keep the preview (and its
  // Pretty/Raw/Hex choice) while the same frame stays selected.
  const previousList = panel.querySelector('.ws-frames-list');
  if (previousList) list.scrollTop = previousList.scrollTop;
  const previousPreview = panel.querySelector('.ws-frame-preview');
  const preview = previousPreview && previousPreview.dataset.seq === String(selected.seq)
    ? previousPreview
    : buildWebSocketFramePreview(selected);
  panel.replaceChildren(list, preview);
}

function buildWebSocketFrameFilterChips(activeFilter) {
  const chips = document.createElement('div');
  chips.className = 'segmented-control ws-frames-filter';
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Frame types');
  for (const [value, label] of WEBSOCKET_FRAME_FILTERS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'segmented-option';
    chip.dataset.action = 'filter-ws-frames';
    chip.dataset.filter = value;
    chip.setAttribute('aria-pressed', String(value === activeFilter));
    chip.textContent = label;
    chips.appendChild(chip);
  }
  return chips;
}

function setWebSocketFrameFilter(filter) {
  setState('webSocketFrameFilter', ['data', 'control'].includes(filter) ? filter : 'all');
  renderWebSocketFramesPanel();
}

function buildWebSocketFramesTable(frames, selectedSeq) {
  const table = document.createElement('table');
  table.className = 'ws-frames-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['#', 'Direction', 'Type', 'Size', 'Time']) {
    const th = document.createElement('th');
    th.textContent = label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  const tbody = document.createElement('tbody');
  for (const frame of frames) {
    const row = document.createElement('tr');
    const selected = frame.seq === selectedSeq;
    row.className = `ws-frame-row ws-frame-${frame.direction === 'CLIENT_TO_TARGET' ? 'out' : 'in'}${selected ? ' active' : ''}`;
    row.dataset.action = 'select-ws-frame';
    row.dataset.seq = String(frame.seq);
    row.tabIndex = selected ? 0 : -1;
    if (selected) row.setAttribute('aria-selected', 'true');
    const cells = [
      String(frame.seq),
      websocketDirectionLabel(frame.direction),
      websocketFrameTypeLabel(frame),
      formatBytesText(frame.length),
      formatTime(frame.timestamp)
    ];
    for (const [index, text] of cells.entries()) {
      const td = document.createElement('td');
      td.textContent = text;
      if (index === 2 && frame.compressed) td.appendChild(buildWebSocketCompressedTag());
      row.appendChild(td);
    }
    tbody.appendChild(row);
  }
  table.append(thead, tbody);
  return table;
}

function buildWebSocketCompressedTag() {
  const tag = document.createElement('span');
  tag.className = 'ws-frame-tag';
  tag.textContent = 'compressed';
  tag.title = 'Sent with permessage-deflate; the payload shown is inflated.';
  return tag;
}

/**
 * Preview of one frame: Pretty/Raw for JSON or XML text, Text otherwise, and Hex for every frame. The final
 * fragment of a fragmented message shows the whole reassembled message.
 */
function buildWebSocketFramePreview(frame) {
  const preview = document.createElement('div');
  preview.className = 'payload-body ws-frame-preview';
  preview.dataset.seq = String(frame.seq);
  const message = frame.message || null;
  const content = message || frame;
  const bytes = decodeBase64Bytes(content.payloadBase64 || '');
  const isText = Number(content.opcode) === 1;
  const text = new TextDecoder('utf-8').decode(bytes);
  const binary = !isText || isBinaryBody({ bytes });
  const decoded = { isHttp: true, headers: [], bodyText: binary ? '' : text };
  const mode = binary ? 'text' : detectBodyViewerMode(decoded);

  const head = document.createElement('div');
  head.className = 'payload-body-head';
  const title = document.createElement('div');
  title.className = 'payload-body-title';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = `Frame #${frame.seq}`;
  const chip = document.createElement('span');
  chip.className = 'payload-meta-chip';
  chip.textContent = `${websocketFrameTypeLabel(frame)} · ${formatBytesText(frame.length)}`;
  title.append(label, chip);
  if (message) {
    const messageChip = document.createElement('span');
    messageChip.className = 'payload-meta-chip';
    messageChip.textContent = `${websocketFrameTypeLabel(message)} message reassembled from fragments · ${formatBytesText(message.payloadBytes)}`;
    title.appendChild(messageChip);
  }
  if (frame.compressed) title.appendChild(buildWebSocketCompressedTag());
  const payloadBytes = Number(content.payloadBytes ?? content.storedBytes);
  if (Number(content.storedBytes) < payloadBytes) {
    const cut = document.createElement('span');
    cut.className = 'payload-meta-chip';
    cut.textContent = `first ${formatBytesText(content.storedBytes)} stored`;
    title.appendChild(cut);
  }
  head.appendChild(title);
  const toolbar = document.createElement('div');
  toolbar.className = 'payload-body-toolbar';
  head.appendChild(toolbar);

  const formatted = binary ? '' : formatBody(decoded);
  const viewer = buildBodyViewer(formatted, mode, `Frame ${frame.seq} payload`);
  const searchHost = document.createElement('div');
  searchHost.className = 'payload-body-search-host';
  attachBodyViewerControls({
    viewer,
    toolbar,
    searchHost,
    formattedText: formatted,
    rawText: binary ? '' : text,
    structuredMode: mode,
    directionKey: 'Frame',
    loadBodyBytes: async () => ({ bytes, totalBytes: bytes.length }),
    binary
  });
  preview.append(head, searchHost, viewer);
  return preview;
}

/** TLS tab content: negotiated protocol and cipher on each side of the proxy. */
function hasTlsDetails(tls) {
  return Boolean(tls && (tls.protocol || tls.cipherSuite || tls.error));
}

function buildTlsPanel(data, now = Date.now()) {
  const inbound = data.inboundTls || {};
  const outbound = data.outboundTls || {};
  if (!hasTlsDetails(inbound) && !hasTlsDetails(outbound)) return null;

  const section = document.createElement('div');
  section.className = 'route-card tls-panel tls-section tls-section-padded';
  section.append(
    buildTlsColumn('Inbound (client \u2192 proxy)', inbound, 'inbound', now),
    buildTlsColumn('Outbound (proxy \u2192 target)', outbound, 'outbound', now)
  );
  return section;
}

const CERTIFICATE_EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Expiry state of one certificate: expired (danger), within 30 days (warn) or valid (ok). */
function certificateExpiry(notAfter, now = Date.now()) {
  const expiresAt = notAfter ? new Date(notAfter).getTime() : NaN;
  if (Number.isNaN(expiresAt)) return null;
  if (expiresAt <= now) {
    return { tone: 'danger', text: `Expired ${new Date(expiresAt).toISOString().slice(0, 10)}` };
  }
  const days = Math.floor((expiresAt - now) / DAY_MS);
  const text = days === 0 ? 'Expires today' : `Expires in ${days} ${days === 1 ? 'day' : 'days'}`;
  return { tone: days <= CERTIFICATE_EXPIRY_WARNING_DAYS ? 'warn' : 'ok', text };
}

/** "CN=api.example.com,O=Example" reads best as its common name; other names are kept whole. */
function certificateCommonName(distinguishedName) {
  const match = /(?:^|,)\s*CN=([^,]+)/.exec(String(distinguishedName || ''));
  return match ? match[1] : String(distinguishedName || '');
}

/**
 * Sessions captured before handshake details existed have no certificates array: they only show protocol,
 * cipher and the old peer certificate count, never a "None" for fields that were not recorded.
 */
function buildTlsColumn(label, tls, side, now = Date.now()) {
  const column = document.createElement('div');
  column.className = 'tls-col';

  const title = document.createElement('span');
  title.className = 'label';
  title.textContent = label;
  column.appendChild(title);

  if (!hasTlsDetails(tls)) {
    const empty = document.createElement('p');
    empty.className = 'tls-col-empty muted';
    empty.textContent = side === 'inbound' ? 'Plain TCP from the client.' : 'Plain TCP to the target.';
    column.appendChild(empty);
    return column;
  }

  if (tls.error) {
    const failure = document.createElement('p');
    failure.className = 'tls-handshake-error';
    failure.setAttribute('role', 'status');
    failure.textContent = `Handshake failed: ${tls.error}`;
    column.appendChild(failure);
  }

  const legacy = !Array.isArray(tls.certificates);
  const rows = [];
  if (tls.protocol) rows.push(buildTlsRow('Protocol', tls.protocol));
  if (tls.cipherSuite) rows.push(buildTlsRow('Cipher', tls.cipherSuite));
  if (!legacy && !tls.error) rows.push(buildTlsRow('ALPN', tls.alpn || 'Not negotiated'));
  if (tls.sniHost) rows.push(buildTlsRow('SNI', tls.sniHost));
  else if (!legacy) rows.push(buildTlsRow('SNI', side === 'inbound' ? 'Not sent by the client' : 'None'));
  if (Number.isFinite(tls.handshakeMs)) rows.push(buildTlsRow('Handshake', formatDurationText(tls.handshakeMs)));
  if (legacy && tls.peerCertificates != null) rows.push(buildTlsRow('Peer certs', tls.peerCertificates));
  column.append(...rows);

  if (tls.peerVerified === false) {
    column.appendChild(buildTlsBadge('Not verified', 'warn',
      'The target chain was accepted without checking it (insecure trust all).'));
  }

  if (!legacy && !tls.error) column.appendChild(buildCertificateChain(tls.certificates, side, now));
  return column;
}

function buildTlsBadge(text, tone, title) {
  const badge = document.createElement('span');
  badge.className = `tls-badge tls-badge-${tone}`;
  badge.textContent = text;
  if (title) badge.title = title;
  return badge;
}

function buildCertificateChain(certificates, side, now = Date.now()) {
  const chain = document.createElement('div');
  chain.className = 'tls-chain';
  const heading = document.createElement('span');
  heading.className = 'tls-chain-label';
  heading.textContent = side === 'inbound' ? 'Client certificate chain' : 'Target certificate chain';
  chain.appendChild(heading);

  if (!certificates.length) {
    const empty = document.createElement('p');
    empty.className = 'tls-col-empty muted';
    empty.textContent = side === 'inbound' ? 'The client sent no certificate.' : 'The target sent no certificate.';
    chain.appendChild(empty);
    return chain;
  }

  const list = document.createElement('ol');
  list.className = 'tls-chain-list';
  for (const certificate of certificates) {
    list.appendChild(buildCertificateItem(certificate, now));
  }
  chain.appendChild(list);
  return chain;
}

function buildCertificateItem(certificate, now = Date.now()) {
  const item = document.createElement('li');
  item.className = 'tls-cert';

  const header = document.createElement('div');
  header.className = 'tls-cert-header';
  const subject = document.createElement('span');
  subject.className = 'tls-cert-subject';
  subject.textContent = certificateCommonName(certificate.subject);
  subject.title = certificate.subject || '';
  header.appendChild(subject);
  const expiry = certificateExpiry(certificate.notAfter, now);
  if (expiry) header.appendChild(buildTlsBadge(expiry.text, expiry.tone, certificate.notAfter));
  item.appendChild(header);

  const issuer = document.createElement('span');
  issuer.className = 'tls-cert-meta';
  issuer.textContent = `Issued by ${certificateCommonName(certificate.issuer)}`;
  issuer.title = certificate.issuer || '';
  item.appendChild(issuer);

  const names = Array.isArray(certificate.subjectAltNames) ? certificate.subjectAltNames : [];
  if (names.length) {
    const sans = document.createElement('span');
    sans.className = 'tls-cert-meta tls-cert-sans';
    sans.textContent = names.join(', ');
    item.appendChild(sans);
  }

  if (certificate.sha256Fingerprint) {
    const fingerprint = document.createElement('span');
    fingerprint.className = 'tls-cert-fingerprint';
    fingerprint.textContent = `SHA-256 ${certificate.sha256Fingerprint}`;
    item.appendChild(fingerprint);
  }
  return item;
}

let interceptHoldTimerId = null;

function clearInterceptHoldTimer() {
  if (interceptHoldTimerId !== null) {
    clearInterval(interceptHoldTimerId);
    interceptHoldTimerId = null;
  }
}

function holdIntervalFromEvents(events) {
  if (!Array.isArray(events)) return null;
  const arrivals = new Map();
  let firstStart = null;
  let lastEnd = null;
  let totalMs = 0;
  for (const event of events) {
    if (!event || !event.timestamp) continue;
    const ts = new Date(event.timestamp).getTime();
    if (Number.isNaN(ts)) continue;
    if (event.type === 'PAYLOAD' && event.pendingId) {
      if (!arrivals.has(event.pendingId)) {
        arrivals.set(event.pendingId, ts);
      }
    } else if (event.type === 'PENDING_RELEASED' || event.type === 'PENDING_DROPPED') {
      const pendingId = (event.details && event.details.pendingId) || event.pendingId;
      if (pendingId && arrivals.has(pendingId)) {
        const arrival = arrivals.get(pendingId);
        const dur = Math.max(0, ts - arrival);
        totalMs += dur;
        if (firstStart === null || arrival < firstStart) firstStart = arrival;
        if (lastEnd === null || ts > lastEnd) lastEnd = ts;
      }
    }
  }
  return totalMs > 0 ? { start: firstStart, end: lastEnd, durationMs: totalMs } : null;
}

function heldMsFromEvents(events) {
  const interval = holdIntervalFromEvents(events);
  return interval ? interval.durationMs : 0;
}

function formatHeldElapsed(timestamp, nowMs = Date.now()) {
  const started = timestamp ? new Date(timestamp).getTime() : NaN;
  if (Number.isNaN(started)) return 'Held for 0 s';
  const seconds = Math.max(0, Math.floor((nowMs - started) / 1000));
  return `Held for ${seconds} s`;
}

function calcTtfb(events) {
  if (!Array.isArray(events)) return null;
  const firstReq = events.find(e => e.type === 'PAYLOAD' && isClientToTarget(e.direction));
  const firstRes = events.find(e => e.type === 'PAYLOAD' && isTargetToClient(e.direction));
  if (!firstReq || !firstRes) return null;
  const t1 = new Date(firstReq.timestamp).getTime();
  const t2 = new Date(firstRes.timestamp).getTime();
  if (isNaN(t1) || isNaN(t2) || t2 < t1) return null;
  const heldMs = heldMsFromEvents(events);
  return Math.max(0, (t2 - t1) - heldMs);
}

function buildTlsRow(key, value) {
  const row = document.createElement('div');
  row.className = 'tls-row';
  const keyEl = document.createElement('span');
  keyEl.className = 'tls-key';
  keyEl.textContent = key;
  const valueEl = document.createElement('span');
  valueEl.className = 'tls-val';
  valueEl.textContent = String(value);
  row.append(keyEl, valueEl);
  return row;
}

/** Time, message size and chunk count: the details the compact row leaves to a tooltip. */
function payloadMetaText(payload) {
  const chunks = payload.chunkCount ? ` \u00b7 ${pluralizeChunks(payload.chunkCount)}` : '';
  const time = payload.timestamp ? ` \u00b7 ${formatTime(payload.timestamp)} (${payload.timestamp})` : '';
  const kind = payload.decoded?.isHttp === false ? 'TCP payload' : 'HTTP message';
  return `${kind} of ${payload.size || 0} bytes${chunks}${time}`;
}

/** The Body tab's version of the card header: it shares one row with the body controls. */
function buildPayloadSummary(title, payload, ttfb) {
  const summary = document.createElement('div');
  summary.className = 'payload-summary';
  const heading = document.createElement('h3');
  heading.textContent = title;
  summary.appendChild(heading);
  if (!payload) return summary;

  const meta = payloadMetaText(payload);
  summary.title = meta;
  const size = document.createElement('span');
  size.className = 'payload-summary-size muted';
  size.textContent = formatBytesText(payload.size);
  const details = document.createElement('span');
  details.className = 'sr-only';
  details.textContent = meta;
  summary.append(size, details);
  if (ttfb !== null) {
    const metric = document.createElement('span');
    metric.className = 'payload-summary-ttfb muted';
    const value = document.createElement('span');
    value.className = latencyClass(ttfb);
    value.textContent = formatDurationText(ttfb);
    const metricLabel = document.createElement('span');
    metricLabel.className = 'payload-summary-ttfb-label';
    metricLabel.textContent = 'TTFB ';
    metric.title = 'Time to first byte';
    metric.append(metricLabel, value);
    summary.appendChild(metric);
  }
  if (payload.mocked) summary.appendChild(buildMockedBadge());
  if (payload.decoded?.isHttp === false) summary.appendChild(buildRawTcpBadge());
  return summary;
}

function buildMockedBadge() {
  const badge = document.createElement('span');
  badge.className = 'status-badge status-mocked';
  badge.textContent = 'Mocked';
  badge.title = "This response was served by the route's mock, not the target";
  return badge;
}

function buildRawTcpBadge() {
  const badge = document.createElement('span');
  badge.className = 'pill route';
  badge.textContent = 'Raw TCP';
  return badge;
}

function buildPayloadHeader(title, timestamp, size, chunkText, direction, ttfb, mocked = false, isHttp = true) {
  const header = document.createElement('div');
  header.className = 'payload-header';

  const left = document.createElement('div');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const meta = document.createElement('div');
  meta.className = 'muted';
  meta.textContent = `${formatTime(timestamp) || '\u2014'} \u00b7 ${size} bytes${chunkText}`;
  if (timestamp) meta.title = timestamp;
  left.append(heading, meta);

  if (ttfb !== null) {
    const ttfbWrap = document.createElement('span');
    ttfbWrap.className = 'payload-header-metric muted';
    ttfbWrap.append('TTFB: ');
    const ttfbValue = document.createElement('span');
    ttfbValue.className = latencyClass(ttfb);
    ttfbValue.textContent = formatDurationText(ttfb);
    ttfbWrap.appendChild(ttfbValue);
    left.appendChild(ttfbWrap);
  }

  const right = document.createElement('div');
  right.className = 'payload-header-right';
  if (mocked) {
    right.appendChild(buildMockedBadge());
  }
  if (!isHttp) {
    right.appendChild(buildRawTcpBadge());
  } else {
    const pill = document.createElement('span');
    pill.className = 'pill route';
    pill.textContent = humanizeDirection(direction);
    right.appendChild(pill);
  }

  header.append(left, right);
  return header;
}

function describeNoResponse(data) {
  const events = Array.isArray(data?.events) ? data.events : [];
  // Failures come first: the proxy also records a DROP of the request it could not forward.
  if (events.some(e => e && e.type === 'TARGET_CONNECT_FAILED')) {
    return 'No response \u00b7 target connection failed';
  }
  if (events.some(e => e && e.type === 'TLS_OUTBOUND_FAILED')) {
    return 'No response \u00b7 TLS handshake with the target failed';
  }
  if (events.some(e => e && e.type === 'TLS_INBOUND_FAILED')) {
    return 'No response \u00b7 TLS handshake with the client failed';
  }
  if (events.some(e => e && (e.type === 'PENDING_DROPPED' || e.type === 'DROP'))) {
    return 'No response \u00b7 dropped by you';
  }
  if (events.some(e => e && e.type === 'IDLE_TIMEOUT')) {
    return 'No response \u00b7 closed by idle timeout';
  }
  const status = String(data?.status || '').toUpperCase();
  const closedEvent = events.find(e => e && (e.type === 'CLIENT_CLOSED' || e.type === 'TARGET_CLOSED'));
  const isClosed = Boolean(data?.endedAt)
    || Boolean(closedEvent)
    || (Boolean(status) && status !== 'OPEN')
    || data?.live === false;
  if (isClosed) {
    const firstReq = events.find(e => e && e.type === 'PAYLOAD' && isClientToTarget(e.direction));
    const startRaw = firstReq?.timestamp || data?.startedAt;
    const endRaw = data?.endedAt || closedEvent?.timestamp;
    const startMs = startRaw ? new Date(startRaw).getTime() : NaN;
    const endMs = endRaw ? new Date(endRaw).getTime() : NaN;
    const heldMs = heldMsFromEvents(events);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      const elapsed = Math.max(0, (endMs - startMs) - heldMs);
      return `No response \u00b7 connection closed after ${formatDurationText(elapsed)}`;
    }
    if (data?.durationMs != null && !Number.isNaN(Number(data.durationMs))) {
      return `No response \u00b7 connection closed after ${formatDurationText(Number(data.durationMs))}`;
    }
    return 'No response \u00b7 connection closed';
  }
  return 'Waiting for response';
}

function responseEmptyMessage(data) {
  return describeNoResponse(data);
}

function buildPayloadEmptySection(message) {
  const section = document.createElement('div');
  section.className = 'payload-section muted';
  section.textContent = message;
  return section;
}

function buildStartLineSection(text, options = false) {
  const reserveMetricSpace = typeof options === 'object' && options !== null
    ? Boolean(options.showTtfbSpacer)
    : Boolean(options);
  const section = document.createElement('div');
  section.className = 'payload-section';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = 'Start line';
  const pre = document.createElement('pre');
  pre.textContent = text;
  section.appendChild(label);
  if (reserveMetricSpace) {
    const spacer = document.createElement('div');
    spacer.className = 'payload-startline-spacer';
    spacer.setAttribute('aria-hidden', 'true');
    section.appendChild(spacer);
  }
  section.appendChild(pre);
  return section;
}

function buildPayloadHeadersDetails(title, headers, decoded, isRequest, payloadHeadersExpanded) {
  const safeHeaders = Array.isArray(headers) ? headers : [];
  const details = document.createElement('details');
  details.className = 'payload-details';
  details.dataset.action = 'toggle-payload-headers';
  details.dataset.title = title;
  details.open = Boolean(payloadHeadersExpanded[title]);

  const summary = document.createElement('summary');
  summary.className = 'payload-headers-summary';

  const summaryTitle = document.createElement('span');
  summaryTitle.className = 'payload-headers-title';
  summaryTitle.textContent = safeHeaders.length ? `Headers (${safeHeaders.length})` : 'Headers';
  summary.appendChild(summaryTitle);

  if (safeHeaders.length) {
    const copyBtn = buildPayloadToolbarButton(
      'copy-current-headers',
      { isRequest: String(isRequest) },
      'Copy headers'
    );
    copyBtn.type = 'button';
    copyBtn.classList.add('payload-headers-copy');
    summary.appendChild(copyBtn);
  }

  const body = document.createElement('div');
  body.className = 'payload-details-body';

  const tableHost = document.createElement('div');
  tableHost.className = 'headers-table-host';
  tableHost.appendChild(renderHeadersTable(safeHeaders, decoded, isRequest, ''));

  if (safeHeaders.length >= 6) {
    const filterWrap = document.createElement('div');
    filterWrap.className = 'headers-filter-wrap';
    const filterInput = document.createElement('input');
    filterInput.type = 'search';
    filterInput.className = 'headers-filter-input';
    filterInput.placeholder = 'Filter headers...';
    filterInput.setAttribute('aria-label', `Filter ${title.toLowerCase()} headers`);
    filterInput.addEventListener('input', () => {
      tableHost.replaceChildren(renderHeadersTable(safeHeaders, decoded, isRequest, filterInput.value));
    });
    filterWrap.appendChild(filterInput);
    body.appendChild(filterWrap);
  }

  body.appendChild(tableHost);

  details.append(summary, body);
  return details;
}

function buildBodyViewer(text, mode, label = 'Payload body') {
  const ariaLabel = typeof label === 'object' && label !== null
    ? (label.ariaLabel || 'Payload body')
    : (label || 'Payload body');
  const root = document.createElement('div');
  root.className = `body-viewer${getState('bodyWrap') ? ' is-wrapped' : ''}`;
  root.dataset.mode = mode;
  root._bodyViewerMode = mode;
  root._bodyViewerSearch = '';
  root._bodyViewerMatchCount = 0;
  root._bodyViewerFoldCount = 0;

  const scroll = document.createElement('div');
  scroll.className = 'body-viewer-scroll';

  const gutter = document.createElement('div');
  gutter.className = 'body-viewer-gutter';

  const code = document.createElement('div');
  code.className = 'body-viewer-code';
  code.setAttribute('role', 'region');
  code.setAttribute('aria-label', ariaLabel);
  code.tabIndex = 0;

  scroll.append(gutter, code);
  root.appendChild(scroll);

  root.setValue = (value, nextMode = root._bodyViewerMode) => {
    root._bodyViewerText = String(value || '');
    root._bodyViewerMode = nextMode || 'text';
    root.dataset.mode = root._bodyViewerMode;
    root._bodyViewerCollapsed = new Set();
    renderBodyViewer(root, root._bodyViewerText, root._bodyViewerMode);
  };
  root.setValue(text, mode);
  return root;
}

function appendTextWithSearchHighlights(parent, text, needleLower, className = '') {
  const source = String(text || '');
  if (!needleLower) {
    if (className) {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = source;
      parent.appendChild(span);
    } else {
      parent.appendChild(document.createTextNode(source));
    }
    return 0;
  }
  const lower = source.toLowerCase();
  let matches = 0;
  let cursor = 0;
  let idx = lower.indexOf(needleLower, cursor);
  while (idx !== -1) {
    if (idx > cursor) {
      const before = source.slice(cursor, idx);
      if (className) {
        const span = document.createElement('span');
        span.className = className;
        span.textContent = before;
        parent.appendChild(span);
      } else {
        parent.appendChild(document.createTextNode(before));
      }
    }
    const mark = document.createElement('mark');
    mark.className = `body-search-match${className ? ' ' + className : ''}`;
    mark.textContent = source.slice(idx, idx + needleLower.length);
    parent.appendChild(mark);
    matches += 1;
    cursor = idx + needleLower.length;
    idx = lower.indexOf(needleLower, cursor);
  }
  if (cursor < source.length) {
    const rest = source.slice(cursor);
    if (className) {
      const span = document.createElement('span');
      span.className = className;
      span.textContent = rest;
      parent.appendChild(span);
    } else {
      parent.appendChild(document.createTextNode(rest));
    }
  }
  return matches;
}

function appendHighlightedLineWithSearch(target, text, mode, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) {
    appendHighlightedLine(target, text, mode);
    return 0;
  }
  if (!text) {
    target.textContent = ' ';
    return 0;
  }
  const tokens = mode === 'json'
    ? tokenizeJsonLine(text)
    : mode === 'xml'
      ? tokenizeXmlLine(text)
      : [{ type: 'text', value: text }];
  let matches = 0;
  for (const token of tokens) {
    const cls = token.type === 'text' ? '' : `tok-${token.type}`;
    matches += appendTextWithSearchHighlights(target, token.value, needle, cls);
  }
  return matches;
}

function renderBodyViewer(root, text, mode) {
  const scroll = root.children[0];
  const gutter = scroll.children[0];
  const code = scroll.children[1];
  const lines = String(text || '').split('\n');
  const foldRanges = buildFoldRanges(lines, mode);
  const collapsed = root._bodyViewerCollapsed || new Set();
  const query = root._bodyViewerSearch || '';
  root._bodyViewerFoldCount = foldRanges.size;

  gutter.replaceChildren();
  code.replaceChildren();

  let totalMatches = 0;
  for (let index = 0; index < lines.length; index++) {
    const range = foldRanges.get(index);
    const isCollapsed = Boolean(range && collapsed.has(index));

    gutter.appendChild(buildBodyViewerGutterLine(root, index, range, isCollapsed, mode));
    const line = document.createElement('div');
    line.className = 'body-viewer-line';
    const displayLine = isCollapsed ? collapsedLineText(lines[index], lines[range.end], mode) : lines[index];
    totalMatches += appendHighlightedLineWithSearch(line, displayLine, mode, query);
    code.appendChild(line);

    if (isCollapsed) {
      index = range.end;
    }
  }
  root._bodyViewerMatchCount = totalMatches;
}

function setAllBodyFolds(root, collapsed) {
  if (!root) return 0;
  const mode = root._bodyViewerMode || 'text';
  const lines = String(root._bodyViewerText || '').split('\n');
  const foldRanges = buildFoldRanges(lines, mode);
  root._bodyViewerCollapsed = collapsed ? new Set(foldRanges.keys()) : new Set();
  renderBodyViewer(root, root._bodyViewerText || '', mode);
  return root._bodyViewerCollapsed.size;
}

function applyBodySearch(root, query) {
  if (!root) return { matchCount: 0 };
  root._bodyViewerSearch = String(query || '').trim();
  renderBodyViewer(root, root._bodyViewerText || '', root._bodyViewerMode || 'text');
  return { matchCount: Number(root._bodyViewerMatchCount || 0) };
}

function formatBodySearchCount(query, matchCount) {
  if (!String(query || '').trim()) return '';
  if (matchCount === 0) return 'No matches';
  return matchCount === 1 ? '1 match' : `${matchCount} matches`;
}

function attachBodyViewerControls(options) {
  const {
    viewer,
    toolbar,
    searchHost,
    noticeHost = toolbar,
    formattedText,
    rawText,
    structuredMode,
    directionKey,
    alwaysShowSearch = false,
    loadBodyBytes = null,
    binary = false
  } = options;
  const isStructured = structuredMode === 'json' || structuredMode === 'xml';
  const canShowHex = typeof loadBodyBytes === 'function';
  const storedModes = getState('payloadBodyViewMode') || {};
  let currentView = canShowHex && binary
    ? 'hex'
    : (isStructured && storedModes[directionKey] === 'raw' ? 'raw' : 'pretty');
  const hexState = { bytes: null, totalBytes: 0 };

  const foldAllBtn = document.createElement('button');
  foldAllBtn.type = 'button';
  foldAllBtn.className = 'utility body-fold-all-btn';
  let allFolded = false;
  const setAllFolded = folded => {
    allFolded = folded;
    const label = folded ? 'Expand all' : 'Fold all';
    setButtonContent(foldAllBtn, label, 'fold', { title: label });
  };
  setAllFolded(false);

  const syncFoldAllVisibility = () => {
    const canFold = viewer._bodyViewerFoldCount > 0 && viewer._bodyViewerMode !== 'text' && viewer._bodyViewerMode !== 'hex';
    foldAllBtn.style.display = canFold ? '' : 'none';
    if (!canFold) {
      setAllFolded(false);
    }
  };

  foldAllBtn.addEventListener('click', () => {
    setAllFolded(!allFolded);
    setAllBodyFolds(viewer, allFolded);
  });

  const hexNotice = document.createElement('span');
  hexNotice.className = 'body-hex-notice';
  hexNotice.style.display = 'none';
  const hexNoticeText = document.createElement('span');
  hexNoticeText.textContent = `Showing first ${HEX_VIEW_LIMIT_BYTES / 1024} KiB`;
  const loadAllBtn = document.createElement('button');
  loadAllBtn.type = 'button';
  loadAllBtn.className = 'utility body-hex-load-all';
  loadAllBtn.textContent = 'Load all';
  hexNotice.append(hexNoticeText, loadAllBtn);

  const refreshSearchCount = () => {
    if (searchCountEl && searchInput) {
      searchCountEl.textContent = formatBodySearchCount(searchInput.value, viewer._bodyViewerMatchCount || 0);
    }
  };

  const renderHex = () => {
    if (currentView !== 'hex') return;
    viewer.setValue(hexState.bytes.length ? formatHexDump(hexState.bytes) : 'No body bytes captured', 'hex');
    hexNotice.style.display = hexState.bytes.length < hexState.totalBytes ? '' : 'none';
    syncFoldAllVisibility();
    refreshSearchCount();
  };

  // Restoring already loaded bytes makes a load in flight stale.
  let hexRequest = 0;
  const loadHex = async maxBytes => {
    const request = ++hexRequest;
    viewer.setValue('Loading bytes...', 'hex');
    try {
      const result = await loadBodyBytes(maxBytes);
      if (request !== hexRequest) return;
      hexState.bytes = result.bytes;
      hexState.totalBytes = result.totalBytes;
      renderHex();
    } catch (error) {
      if (request === hexRequest && currentView === 'hex') {
        viewer.setValue(`Could not load body bytes: ${error?.message || 'unexpected error'}`, 'hex');
      }
    }
  };

  loadAllBtn.addEventListener('click', async () => {
    loadAllBtn.disabled = true;
    await loadHex(null);
    loadAllBtn.disabled = false;
  });

  const modeButtons = [];
  const switchMode = nextView => {
    currentView = nextView;
    if (directionKey && nextView !== 'hex') {
      setState('payloadBodyViewMode', {
        ...(getState('payloadBodyViewMode') || {}),
        [directionKey]: currentView
      });
    }
    for (const button of modeButtons) {
      const active = button.dataset.bodyView === currentView;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    setAllFolded(false);
    if (currentView === 'hex') {
      if (hexState.bytes) {
        renderHex();
      } else {
        loadHex(HEX_VIEW_LIMIT_BYTES);
      }
      return;
    }
    hexNotice.style.display = 'none';
    viewer.setValue(
      currentView === 'raw' || !isStructured ? rawText : formattedText,
      currentView === 'raw' || !isStructured ? 'text' : structuredMode
    );
    syncFoldAllVisibility();
    refreshSearchCount();
  };

  const views = [];
  if (isStructured) views.push({ value: 'pretty', label: 'Pretty' });
  if (isStructured || canShowHex) views.push({ value: isStructured ? 'raw' : 'pretty', label: isStructured ? 'Raw' : 'Text' });
  if (canShowHex) views.push({ value: 'hex', label: 'Hex' });

  if (views.length > 1) {
    const modeSwitch = document.createElement('div');
    modeSwitch.className = 'body-mode-switch';
    modeSwitch.setAttribute('role', 'group');
    modeSwitch.setAttribute('aria-label', 'Body format view');
    for (const view of views) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `body-mode-btn${currentView === view.value ? ' active' : ''}`;
      button.dataset.bodyView = view.value;
      button.setAttribute('aria-pressed', String(currentView === view.value));
      button.textContent = view.label;
      button.addEventListener('click', () => switchMode(view.value));
      modeButtons.push(button);
      modeSwitch.appendChild(button);
    }
    toolbar.appendChild(modeSwitch);
    if (canShowHex) noticeHost.appendChild(hexNotice);

    if (currentView === 'raw') {
      viewer.setValue(rawText, 'text');
    } else if (currentView === 'hex') {
      loadHex(HEX_VIEW_LIMIT_BYTES);
    }
  }

  const wrapBtn = document.createElement('button');
  wrapBtn.type = 'button';
  const wrapped = Boolean(getState('bodyWrap'));
  wrapBtn.className = `utility body-wrap-toggle${wrapped ? ' active' : ''}`;
  wrapBtn.setAttribute('aria-pressed', String(wrapped));
  setButtonContent(wrapBtn, 'Wrap', 'wrap', { title: 'Wrap long lines' });
  wrapBtn.addEventListener('click', () => {
    setBodyWrap(!getState('bodyWrap'));
  });
  toolbar.appendChild(wrapBtn);

  toolbar.appendChild(foldAllBtn);
  syncFoldAllVisibility();

  const searchBar = document.createElement('div');
  searchBar.className = 'body-search-bar';
  if (!alwaysShowSearch) {
    searchBar.style.display = 'none';
  }

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'body-search-input';
  searchInput.placeholder = 'Find in body...';
  searchInput.setAttribute('aria-label', 'Find in body');

  const searchCountEl = document.createElement('span');
  searchCountEl.className = 'body-search-count muted';
  searchCountEl.setAttribute('aria-live', 'polite');

  searchInput.addEventListener('input', () => {
    const { matchCount } = applyBodySearch(viewer, searchInput.value);
    searchCountEl.textContent = formatBodySearchCount(searchInput.value, matchCount);
  });
  searchBar.append(searchInput, searchCountEl);

  let setSearchOpen = () => {};
  if (!alwaysShowSearch) {
    const findBtn = document.createElement('button');
    findBtn.type = 'button';
    findBtn.className = 'utility body-find-toggle';
    findBtn.setAttribute('aria-expanded', 'false');
    setButtonContent(findBtn, 'Find', 'search', { title: 'Find in body' });
    setSearchOpen = open => {
      searchBar.style.display = open ? 'flex' : 'none';
      findBtn.setAttribute('aria-expanded', String(open));
      findBtn.classList.toggle('active', open);
    };
    findBtn.addEventListener('click', () => {
      const opening = searchBar.style.display === 'none';
      setSearchOpen(opening);
      if (opening) {
        searchInput.focus();
      } else if (searchInput.value) {
        searchInput.value = '';
        applyBodySearch(viewer, '');
        searchCountEl.textContent = '';
      }
    });
    toolbar.appendChild(findBtn);
  }

  if (searchHost) {
    searchHost.appendChild(searchBar);
  }

  viewer._bodyViewerControls = {
    capture: () => ({
      view: currentView,
      text: rawText,
      searchQuery: searchInput.value || '',
      searchOpen: searchBar.style.display !== 'none',
      foldedLines: [...(viewer._bodyViewerCollapsed || [])],
      allFolded,
      hex: { ...hexState }
    }),
    /** Returns whether the body text is still the one that was captured. */
    restore: saved => {
      const sameText = saved.text === rawText;
      if (sameText && saved.hex.bytes) {
        hexRequest += 1;
        Object.assign(hexState, saved.hex);
      }
      const view = modeButtons.some(button => button.dataset.bodyView === saved.view) ? saved.view : currentView;
      if (view !== currentView || (view === 'hex' && hexState.bytes)) switchMode(view);
      if (saved.searchOpen && !alwaysShowSearch) setSearchOpen(true);
      if (saved.searchQuery) {
        searchInput.value = saved.searchQuery;
        viewer._bodyViewerSearch = saved.searchQuery.trim();
      }
      if (sameText && saved.foldedLines.length) {
        viewer._bodyViewerCollapsed = new Set(saved.foldedLines);
        setAllFolded(saved.allFolded);
      }
      if (saved.searchQuery || saved.foldedLines.length) {
        renderBodyViewer(viewer, viewer._bodyViewerText || '', viewer._bodyViewerMode || 'text');
        refreshSearchCount();
      }
      return sameText;
    }
  };

  return { syncFoldAllVisibility, searchBar, searchInput, searchCountEl };
}

/**
 * What the user was doing in the body viewers, kept while a live refresh rebuilds them.
 * @typedef {Object} BodySideState
 * @property {'pretty'|'raw'|'hex'} view
 * @property {string} text the raw body text, used to tell whether folds still apply
 * @property {string} searchQuery
 * @property {boolean} searchOpen
 * @property {number[]} foldedLines
 * @property {boolean} allFolded
 * @property {{bytes: Uint8Array|null, totalBytes: number}} hex
 * @property {number} scrollTop
 * @property {number} scrollLeft
 *
 * @typedef {Object} BodyFocusState
 * @property {string} scope selector of the card or tab bar that has the focus
 * @property {string|null} selector the search field or the text, which survive a changed body
 * @property {number} index position among the focusable elements of the scope
 *
 * @typedef {Object} BodyViewState
 * @property {string} sessionId
 * @property {string} exchangeIndex
 * @property {Object<string, BodySideState>} sides
 * @property {BodyFocusState|null} focus
 */

const BODY_FOCUSABLE_SELECTOR = 'button, input, .body-viewer-code';

/** @returns {BodyFocusState|null} */
function captureBodyFocus(payloads) {
  const active = document.activeElement;
  if (!active || typeof active.closest !== 'function' || !active.closest('#payloads')) return null;
  const card = active.closest('.payload-card');
  const scope = card ? `.payload-card[data-side="${card.dataset.side}"]` : '.inspector-tabbar';
  const root = payloads.querySelector(scope);
  const index = root ? Array.from(root.querySelectorAll(BODY_FOCUSABLE_SELECTOR)).indexOf(active) : -1;
  if (index < 0) return null;
  const selector = ['body-search-input', 'body-viewer-code'].find(name => active.classList.contains(name));
  return { scope, selector: selector ? `.${selector}` : null, index };
}

/** @returns {BodyViewState|null} */
function captureBodyViewState() {
  const payloads = document.getElementById('payloads');
  const grid = payloads?.querySelector('.payload-grid');
  if (!grid) return null;
  const sides = {};
  for (const card of grid.querySelectorAll('.payload-card')) {
    const viewer = card.querySelector('.body-viewer');
    if (!viewer?._bodyViewerControls) continue;
    const scroll = viewer.querySelector('.body-viewer-scroll');
    sides[card.dataset.side] = {
      ...viewer._bodyViewerControls.capture(),
      scrollTop: scroll.scrollTop || 0,
      scrollLeft: scroll.scrollLeft || 0
    };
  }
  return {
    sessionId: grid.dataset.sessionId,
    exchangeIndex: grid.dataset.exchangeIndex,
    sides,
    focus: captureBodyFocus(payloads)
  };
}

/** @param {BodyViewState|null} state */
function restoreBodyViewState(state) {
  const payloads = document.getElementById('payloads');
  const grid = payloads?.querySelector('.payload-grid');
  if (!state || !grid) return;
  if (grid.dataset.sessionId !== state.sessionId || grid.dataset.exchangeIndex !== state.exchangeIndex) return;
  let sameText = true;
  for (const [side, saved] of Object.entries(state.sides)) {
    const viewer = grid.querySelector(`.payload-card[data-side="${side}"]`)?.querySelector('.body-viewer');
    if (!viewer?._bodyViewerControls) continue;
    sameText = viewer._bodyViewerControls.restore(saved) && sameText;
    // The browser clamps the offset when the new body is shorter.
    const scroll = viewer.querySelector('.body-viewer-scroll');
    scroll.scrollTop = saved.scrollTop;
    scroll.scrollLeft = saved.scrollLeft;
  }
  if (!state.focus) return;
  const { scope, selector, index } = state.focus;
  const root = payloads.querySelector(scope);
  const target = selector
    ? root?.querySelector(selector)
    : (sameText ? root?.querySelectorAll(BODY_FOCUSABLE_SELECTOR)[index] : null);
  target?.focus({ preventScroll: true });
}

function buildBodyViewerGutterLine(root, index, range, isCollapsed, mode) {
  const lineNumber = document.createElement('span');
  lineNumber.className = 'body-viewer-line-number';
  if (!range || mode === 'text') {
    lineNumber.textContent = String(index + 1);
    return lineNumber;
  }

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'body-viewer-fold-toggle';
  toggle.textContent = isCollapsed ? '+' : '-';
  toggle.title = isCollapsed ? 'Expand section' : 'Collapse section';
  toggle.setAttribute('aria-expanded', String(!isCollapsed));
  toggle.setAttribute('aria-label', `${isCollapsed ? 'Expand' : 'Collapse'} section at line ${index + 1}`);
  toggle.addEventListener('click', () => {
    const collapsed = root._bodyViewerCollapsed || new Set();
    if (collapsed.has(index)) {
      collapsed.delete(index);
    } else {
      collapsed.add(index);
    }
    root._bodyViewerCollapsed = collapsed;
    renderBodyViewer(root, root._bodyViewerText || '', root.dataset.mode || mode);
  });

  const number = document.createElement('span');
  number.textContent = String(index + 1);
  lineNumber.append(toggle, number);
  return lineNumber;
}

function buildFoldRanges(lines, mode) {
  if (mode === 'json') {
    return buildJsonFoldRanges(lines);
  }
  if (mode === 'xml') {
    return buildXmlFoldRanges(lines);
  }
  return new Map();
}

function buildJsonFoldRanges(lines) {
  const ranges = new Map();
  const stack = [];
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    let inString = false;
    let escaped = false;
    for (let charIndex = 0; charIndex < line.length; charIndex++) {
      const char = line[charIndex];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{' || char === '[') {
        stack.push({ lineIndex, char });
      } else if (char === '}' || char === ']') {
        const expected = char === '}' ? '{' : '[';
        for (let stackIndex = stack.length - 1; stackIndex >= 0; stackIndex--) {
          const opener = stack[stackIndex];
          stack.splice(stackIndex);
          if (opener.char === expected && lineIndex > opener.lineIndex + 1) {
            ranges.set(opener.lineIndex, { start: opener.lineIndex, end: lineIndex, closeText: char });
          }
          break;
        }
      }
    }
  }
  return ranges;
}

function buildXmlFoldRanges(lines) {
  const ranges = new Map();
  const stack = [];
  const openPattern = /^<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>$/;
  const closePattern = /^<\/([A-Za-z_][\w:.-]*)>$/;
  for (let index = 0; index < lines.length; index++) {
    const trimmed = lines[index].trim();
    if (!trimmed || trimmed.startsWith('<?') || trimmed.startsWith('<!--') || trimmed.endsWith('/>') || /<[^>]+>.*<\/[^>]+>$/.test(trimmed)) {
      continue;
    }
    const close = trimmed.match(closePattern);
    if (close) {
      for (let stackIndex = stack.length - 1; stackIndex >= 0; stackIndex--) {
        const opener = stack[stackIndex];
        stack.splice(stackIndex);
        if (opener.name === close[1] && index > opener.lineIndex + 1) {
          ranges.set(opener.lineIndex, { start: opener.lineIndex, end: index, closeText: trimmed });
        }
        break;
      }
      continue;
    }
    const open = trimmed.match(openPattern);
    if (open) {
      stack.push({ lineIndex: index, name: open[1] });
    }
  }
  return ranges;
}

function collapsedLineText(openLine, closeLine, mode) {
  if (mode === 'xml') {
    return `${openLine} ... ${String(closeLine || '').trim()}`;
  }
  const closeText = String(closeLine || '').trim();
  const closing = closeText.match(/^([\]}])[,]?/)?.[0] || '...';
  return `${openLine} ... ${closing}`;
}

function appendHighlightedLine(line, text, mode) {
  const tokens = mode === 'json'
    ? tokenizeJsonLine(text)
    : mode === 'xml'
      ? tokenizeXmlLine(text)
      : [{ type: 'text', value: text }];

  if (!tokens.length) {
    line.appendChild(document.createTextNode(''));
    return;
  }

  for (const token of tokens) {
    if (!token.value) continue;
    if (token.type === 'text') {
      line.appendChild(document.createTextNode(token.value));
      continue;
    }
    const span = document.createElement('span');
    span.className = `tok-${token.type}`;
    span.textContent = token.value;
    line.appendChild(span);
  }
}

function tokenizeJsonLine(text) {
  const tokens = [];
  const pattern = /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\btrue\b|\bfalse\b|\bnull\b|[{}\[\],:]/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const value = match[0];
    const index = match.index || 0;
    if (index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, index) });
    }
    const trailing = text.slice(index + value.length);
    const type = value.startsWith('"') && trailing.trimStart().startsWith(':')
      ? 'json-key'
      : value.startsWith('"')
        ? 'json-string'
        : value === 'true' || value === 'false'
          ? 'json-boolean'
          : value === 'null'
            ? 'json-null'
            : /^[{}\[\],:]$/.test(value)
              ? 'json-punctuation'
              : 'json-number';
    tokens.push({ type, value });
    lastIndex = index + value.length;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return tokens;
}

function tokenizeXmlLine(text) {
  const tokens = [];
  const pattern = /<!--.*?-->|<\/?[\w:-]+|\/?>|[\w:-]+="[^"]*"/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const value = match[0];
    const index = match.index || 0;
    if (index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, index) });
    }
    const type = value.startsWith('<!--')
      ? 'xml-comment'
      : value.includes('=')
        ? 'xml-attr'
        : value.startsWith('<')
          ? 'xml-tag'
          : 'text';
    tokens.push({ type, value });
    lastIndex = index + value.length;
  }
  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return tokens;
}

function detectBodyMetadata(decoded, viewerMode, hasBody) {
  const formatLabel = !hasBody
    ? ''
    : viewerMode === 'json'
      ? 'JSON'
      : viewerMode === 'xml'
        ? 'XML'
        : 'Text';
  const headers = Array.isArray(decoded?.headers) ? decoded.headers : [];
  const encodings = [];
  for (const h of headers) {
    const name = String(h?.name || '').toLowerCase();
    const val = String(h?.value || '').toLowerCase();
    if (name === 'content-encoding') {
      for (const token of val.split(',').map(v => v.trim()).filter(Boolean)) {
        if (token !== 'identity' && !encodings.includes(token)) encodings.push(token);
      }
    } else if (name === 'transfer-encoding' && val.includes('chunked') && !encodings.includes('chunked')) {
      encodings.push('chunked');
    }
  }
  return {
    formatLabel,
    encodingLabel: encodings.join(' \u00b7 ')
  };
}

/** Loads the body bytes of an exchange for the hex view; {@code maxBytes} null loads the whole body. */
function buildBodyBytesLoader(sessionId, exchangeIndex, isRequest) {
  if (!sessionId) return null;
  return async maxBytes => {
    const limit = maxBytes ? `&maxBytes=${maxBytes}` : '';
    const data = await fetchJson(
      `/api/sessions/${sessionId}/exchanges/${exchangeIndex}/body?direction=${isRequest ? 'request' : 'response'}${limit}`
    );
    return { bytes: decodeBase64Bytes(data.bodyBase64), totalBytes: Number(data.bodyByteLength || 0) };
  };
}

function bodyContentType(decoded) {
  const headers = Array.isArray(decoded?.headers) ? decoded.headers : [];
  const header = headers.find(h => String(h.name || '').toLowerCase() === 'content-type');
  return header ? String(header.value || '') : '';
}

function buildPayloadBodySection(bodyText, hasBody, isRequest, bodyTruncated, sessionId, exchangeIndex, decoded, hasHeaders = false, summary = null) {
  const body = document.createElement('div');
  body.className = 'payload-body';
  const viewerMode = detectBodyViewerMode(decoded || {});
  const meta = detectBodyMetadata(decoded || {}, viewerMode, hasBody);

  const head = document.createElement('div');
  head.className = 'payload-body-head';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'payload-body-title';
  if (summary) {
    summary.title = [summary.title, meta.formatLabel, meta.encodingLabel].filter(Boolean).join(' \u00b7 ');
    titleWrap.appendChild(summary);
  } else {
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'Body';
    titleWrap.appendChild(label);
  }
  if (meta.formatLabel) {
    const formatChip = document.createElement('span');
    formatChip.className = 'payload-meta-chip';
    formatChip.textContent = meta.formatLabel;
    titleWrap.appendChild(formatChip);
  }
  if (meta.encodingLabel) {
    const encChip = document.createElement('span');
    encChip.className = 'payload-meta-chip';
    encChip.textContent = meta.encodingLabel;
    titleWrap.appendChild(encChip);
  }
  head.appendChild(titleWrap);

  const toolbar = document.createElement('div');
  toolbar.className = 'payload-body-toolbar';
  if (hasBody && !bodyTruncated) {
    toolbar.appendChild(buildPayloadToolbarButton('copy-current-body', { isRequest: String(isRequest) }, 'Copy body'));
  }
  if (hasBody) {
    toolbar.appendChild(buildPayloadToolbarButton('expand-body-view', { isRequest: String(isRequest) }, 'Expand', 'expand'));
  }
  if (toolbar.children.length) {
    head.appendChild(toolbar);
  }

  if (!hasBody && !bodyTruncated) {
    const empty = document.createElement('div');
    empty.className = 'payload-body-empty muted';
    empty.textContent = 'No body captured';
    body.append(head, empty);
    return body;
  }

  const viewer = buildBodyViewer(bodyText, viewerMode, isRequest ? 'Request body' : 'Response body');
  const rawBodyText = String(decoded?.bodyText ?? bodyText ?? '');
  const searchHost = document.createElement('div');
  searchHost.className = 'payload-body-search-host';

  if (hasBody) {
    attachBodyViewerControls({
      viewer,
      toolbar,
      searchHost,
      noticeHost: searchHost,
      formattedText: bodyText,
      rawText: rawBodyText,
      structuredMode: viewerMode,
      directionKey: isRequest ? 'Request' : 'Response',
      alwaysShowSearch: false,
      loadBodyBytes: buildBodyBytesLoader(sessionId, exchangeIndex, isRequest),
      binary: isBinaryBody({ contentType: bodyContentType(decoded), text: rawBodyText })
    });
    if (!toolbar.parentNode) {
      head.appendChild(toolbar);
    }
  }

  if (bodyTruncated) {
    const expandBtn = document.createElement('button');
    expandBtn.className = 'utility';
    setButtonContent(expandBtn, 'Load full body', 'download');
    expandBtn.addEventListener('click', async () => {
      expandBtn.disabled = true;
      setButtonContent(expandBtn, 'Loading...', 'download');
      try {
        const direction = isRequest ? 'request' : 'response';
        const data = await fetchJson(
          `/api/sessions/${sessionId}/exchanges/${exchangeIndex}/body?direction=${direction}`
        );
        const fullBodyText = formatBody({ ...(decoded || {}), bodyText: data.bodyText || '' });
        viewer.setValue(fullBodyText);
        toolbar.appendChild(buildPayloadToolbarButton('copy-current-body', { isRequest: String(isRequest) }, 'Copy body'));
        expandBtn.remove();
      } catch {
        setButtonContent(expandBtn, 'Load failed - retry?', 'download');
        expandBtn.disabled = false;
      }
    });
    toolbar.appendChild(expandBtn);
    if (!toolbar.parentNode) {
      head.appendChild(toolbar);
    }
    body.append(head, searchHost, viewer);
  } else {
    body.append(head, searchHost, viewer);
  }

  return body;
}

function buildPayloadToolbarButton(action, dataset, label, icon = 'copy') {
  const button = document.createElement('button');
  button.className = 'utility';
  button.dataset.action = action;
  for (const [key, value] of Object.entries(dataset || {})) {
    button.dataset[key] = value;
  }
  setButtonContent(button, label, icon, { title: label });
  return button;
}

/**
 * `part` picks what the card shows: 'headers' (start line and headers), 'body', or 'all'.
 * The inspector tabs render one part at a time; 'all' keeps the full card for other callers.
 */
function buildPayloadCard(title, payload, expectedDirection, data, part = 'all') {
  const payloadHeadersExpanded = getState('payloadHeadersExpanded');
  const article = document.createElement('article');
  article.className = 'payload-card';
  article.dataset.side = title === 'Request' ? 'request' : 'response';
  if (!payload) {
    article.classList.add('payload-card-compact');
    const emptyMessage = title === 'Response'
      ? responseEmptyMessage(data)
      : `No ${title.toLowerCase()} payload captured yet.`;
    article.append(
      part === 'body' ? buildPayloadSummary(title, null, null) : buildPayloadHeader(title, '', 0, '', expectedDirection, null),
      buildPayloadEmptySection(emptyMessage)
    );
    return article;
  }
  const decoded = payload.decoded || {};
  const isHttp = decoded.isHttp !== false;
  const headers = Array.isArray(decoded.headers) ? decoded.headers : [];
  const bodyText = formatBody(decoded);
  const hasBody = Boolean(bodyText);
  const bodyTruncated = Boolean(decoded.bodyTruncated);
  const chunkText = payload.chunkCount ? ` \u00b7 ${pluralizeChunks(payload.chunkCount)}` : '';
  const isRequest = title === 'Request';
  const sessionId = data?.sessionId || '';
  const exchangeIndex = getState('activeExchangeIndex') || 0;
  const responseTtfb = data && Array.isArray(data.events) ? calcTtfb(data.events) : null;
  const ttfb = title === 'Response' ? responseTtfb : null;
  if (!hasBody && !bodyTruncated) {
    article.classList.add('payload-card-compact');
  }
  if (!isHttp) {
    article.classList.add('payload-card-raw');
    if (part === 'body') {
      article.appendChild(buildPayloadBodySection(bodyText, hasBody, isRequest, bodyTruncated, sessionId, exchangeIndex, decoded, false, buildPayloadSummary(title, payload, ttfb)));
      return article;
    }
    article.append(
      buildPayloadHeader(title, payload.timestamp || '', payload.size || 0, chunkText, payload.direction || expectedDirection, ttfb, Boolean(payload.mocked), false),
      part === 'headers'
        ? buildPayloadEmptySection('Raw TCP payload: there are no HTTP headers. The bytes are in the Body tab.')
        : buildPayloadBodySection(bodyText, hasBody, isRequest, bodyTruncated, sessionId, exchangeIndex, decoded, false)
    );
    return article;
  }
  if (part === 'body') {
    article.appendChild(buildPayloadBodySection(bodyText, hasBody, isRequest, bodyTruncated, sessionId, exchangeIndex, decoded, false, buildPayloadSummary(title, payload, ttfb)));
    return article;
  }
  article.append(
    buildPayloadHeader(title, payload.timestamp || '', payload.size || 0, chunkText, payload.direction || expectedDirection, ttfb, Boolean(payload.mocked), true),
    buildStartLineSection(decoded.startLine || 'No HTTP start line', { showTtfbSpacer: isRequest && responseTtfb != null })
  );
  article.appendChild(buildPayloadHeadersDetails(title, headers, decoded, isRequest, payloadHeadersExpanded));
  if (part !== 'headers') {
    article.appendChild(buildPayloadBodySection(bodyText, hasBody, isRequest, bodyTruncated, sessionId, exchangeIndex, decoded, headers.length > 0));
  }
  return article;
}

/** DNS + connect + TLS from the stored connection timing, or null for sessions recorded before it existed. */
function measuredUpstreamMs(timing) {
  if (!timing) return null;
  const phases = [timing.dnsMs, timing.connectMs, timing.tlsHandshakeMs].filter(Number.isFinite);
  return phases.length ? phases.reduce((sum, ms) => sum + ms, 0) : null;
}

function renderWaterfall(data) {
  const events = Array.isArray(data.events) ? data.events : [];
  function firstTs(type) {
    const ev = events.find(e => e.type === type);
    return ev ? new Date(ev.timestamp).getTime() : null;
  }
  function firstPayloadTs(matchDirection) {
    const ev = events.find(e => e.type === 'PAYLOAD' && matchDirection(e.direction));
    return ev ? new Date(ev.timestamp).getTime() : null;
  }
  function lastPayloadTs(matchDirection) {
    const evs = events.filter(e => e.type === 'PAYLOAD' && matchDirection(e.direction));
    return evs.length ? new Date(evs[evs.length - 1].timestamp).getTime() : null;
  }
  function fmtDur(d) {
    return formatDurationText(d);
  }
  function fmtMs(ta, tb) {
    return formatDurationText(tb - ta);
  }
  const t0 = data.startedAt ? new Date(data.startedAt).getTime() : firstTs('CLIENT_CONNECTED');
  const tClientConn = firstTs('CLIENT_CONNECTED');
  const tTlsIn = firstTs('TLS_INBOUND');
  const tTlsOut = firstTs('TLS_OUTBOUND');
  const tTargetConn = firstTs('TARGET_CONNECTED');
  const tFirstReq = firstPayloadTs(isClientToTarget);
  const tFirstRes = firstPayloadTs(isTargetToClient);
  const tLastRes = lastPayloadTs(isTargetToClient);
  const tEnd = data.endedAt ? new Date(data.endedAt).getTime() : tLastRes || firstTs('CLIENT_CLOSED');
  const hold = holdIntervalFromEvents(events);
  const heldMs = hold ? hold.durationMs : 0;
  if (!t0 || !tEnd || tEnd <= t0) {
    return '<div class="wf-empty">Timing data not available for this session.</div>';
  }
  const total = tEnd - t0;
  function pct(t) { return ((t - t0) / total * 100).toFixed(2); }
  function wpct(ta, tb) { return Math.max(0.3, (tb - ta) / total * 100).toFixed(2); }
  function wfBar(left, w, cls) {
    return '<div class="wf-bar ' + cls + '" data-left="' + left + '" data-width="' + w + '"></div>';
  }
  function wfRow(label, barHtml, dur, extra) {
    return '<div class="wf-row' + (extra || '') + '">'
      + '<span class="wf-label">' + escapeHtml(label) + '</span>'
      + '<div class="wf-track">' + barHtml + '</div>'
      + '<span class="wf-dur">' + escapeHtml(dur) + '</span>'
      + '</div>';
  }
  const rows = [];
  if (tClientConn && tTlsIn && tTlsIn > tClientConn) {
    rows.push(wfRow('TLS Inbound', wfBar(pct(tClientConn), wpct(tClientConn, tTlsIn), 'wf-bar-tls-in'), fmtMs(tClientConn, tTlsIn)));
  }
  const connEnd = tTlsOut || tTargetConn;
  // With measured connection timing (v20+), the row shows DNS + connect + TLS like the breakdown bar above,
  // ending at the event that marked the upstream ready. Older sessions span from the client side instead.
  const measuredConnectMs = measuredUpstreamMs(data.connectionTiming);
  const connStart = measuredConnectMs != null && connEnd
    ? Math.max(t0, connEnd - measuredConnectMs)
    : (tTlsIn || tClientConn || t0);
  // A measured sub-millisecond connect still gets its row (the bar keeps a minimum visible width).
  if (connEnd && (connEnd > connStart || (measuredConnectMs != null && connEnd >= connStart))) {
    const label = tTlsOut ? 'Connect + TLS' : 'Connect';
    const cls = tTlsOut ? 'wf-bar-tls-out' : 'wf-bar-connect';
    const duration = measuredConnectMs != null ? fmtDur(measuredConnectMs) : fmtMs(connStart, connEnd);
    rows.push(wfRow(label, wfBar(pct(connStart), wpct(connStart, connEnd), cls), duration));
  }
  if (hold && hold.durationMs > 0) {
    rows.push(wfRow('Held', wfBar(pct(hold.start), wpct(hold.start, hold.end), 'wf-bar-held'), fmtDur(hold.durationMs)));
  }
  if (tFirstReq && tFirstRes && tFirstRes > tFirstReq) {
    const waitStart = (hold && hold.end > tFirstReq && hold.end <= tFirstRes) ? hold.end : tFirstReq;
    const waitMs = Math.max(0, (tFirstRes - tFirstReq) - heldMs);
    rows.push(wfRow('Wait (TTFB)', wfBar(pct(waitStart), wpct(waitStart, tFirstRes), 'wf-bar-wait'), fmtDur(waitMs)));
  }
  if (tFirstRes && tLastRes && tLastRes > tFirstRes) {
    rows.push(wfRow('Download', wfBar(pct(tFirstRes), wpct(tFirstRes, tLastRes), 'wf-bar-dl'), fmtMs(tFirstRes, tLastRes)));
  }
  if (!rows.length) {
    return '<div class="wf-empty">Not enough events to calculate timing breakdown.</div>';
  }
  const netTotalMs = Math.max(0, (tEnd - t0) - heldMs);
  const totalRow = wfRow('Total', wfBar('0', '100', 'wf-bar-total'), fmtDur(netTotalMs), ' wf-row-total');
  return '<div class="waterfall">' + rows.join('') + '<div class="wf-sep"></div>' + totalRow + '</div>';
}

/**
 * Payload events keep their pendingId after the payload is forwarded or dropped, so only the
 * payloads the server still holds can be acted on. Older payloads fall back to lifecycle events.
 */
function livePendingEvents(data) {
  const events = (data && data.events) || [];
  const candidates = events.filter(event => event.pendingId);
  if (Array.isArray(data && data.pendingPayloads)) {
    const held = new Set(data.pendingPayloads.map(payload => payload && payload.pendingId).filter(Boolean));
    return candidates.filter(event => held.has(event.pendingId));
  }
  const resolved = new Set(events
    .filter(event => event.type === 'PENDING_RELEASED' || event.type === 'PENDING_DROPPED')
    .map(event => event.details && event.details.pendingId)
    .filter(Boolean));
  return candidates.filter(event => !resolved.has(event.pendingId));
}

/** Timing tab content: exchange count, net duration and the waterfall. */
function buildTimingPanel(data) {
  const exchanges = data.exchanges || [];
  const events = data.events || [];
  const startMs = data.startedAt ? new Date(data.startedAt).getTime() : null;
  const endMs = data.endedAt ? new Date(data.endedAt).getTime() : null;
  const heldMs = heldMsFromEvents(events);
  const netDurMs = (startMs && endMs && endMs > startMs) ? Math.max(0, (endMs - startMs) - heldMs) : null;
  const durLabel = netDurMs != null ? ' \u00b7 ' + formatDurationText(netDurMs) : '';

  const panel = document.createElement('div');
  panel.className = 'route-card timing-panel';

  const meta = document.createElement('p');
  meta.className = 'muted timing-panel-meta';
  meta.textContent = `${exchanges.length} exchange${exchanges.length !== 1 ? 's' : ''}${durLabel}`;

  const breakdown = buildConnectionBreakdown(data);
  panel.append(meta);
  if (breakdown) panel.append(breakdown);
  panel.append(applyWaterfallGeometry(htmlToFragment(renderWaterfall(data))));
  return panel;
}

const CONNECTION_PHASES = [
  ['dns', 'DNS'],
  ['connect', 'Connect'],
  ['tls', 'TLS'],
  ['wait', 'Wait'],
  ['transfer', 'Transfer']
];

/**
 * Where the session's time went, in order. DNS, Connect and TLS come from the stored connection timing; Wait
 * (first request byte to first response byte, minus held time) and Transfer (first to last response byte) come
 * from the payload events. Phases that did not happen or were not recorded (IP targets, plain TCP, sessions
 * captured before connection timing existed) are left out rather than shown as zero.
 */
function computeConnectionBreakdown(data) {
  const timing = (data && data.connectionTiming) || {};
  const events = Array.isArray(data && data.events) ? data.events : [];
  const responses = events.filter(e => e && e.type === 'PAYLOAD' && isTargetToClient(e.direction));
  let transfer = null;
  if (responses.length) {
    const first = new Date(responses[0].timestamp).getTime();
    const last = new Date(responses[responses.length - 1].timestamp).getTime();
    if (!Number.isNaN(first) && !Number.isNaN(last) && last >= first) transfer = last - first;
  }
  const values = {
    dns: timing.dnsMs,
    connect: timing.connectMs,
    tls: timing.tlsHandshakeMs,
    wait: calcTtfb(events),
    transfer
  };
  return CONNECTION_PHASES
    .filter(([key]) => Number.isFinite(values[key]))
    .map(([key, label]) => ({ key, label, ms: values[key] }));
}

function buildConnectionBreakdown(data) {
  const phases = computeConnectionBreakdown(data);
  if (!phases.length) return null;

  const section = document.createElement('section');
  section.className = 'connection-breakdown';
  section.setAttribute('aria-label', 'Connection breakdown');

  const bar = document.createElement('div');
  bar.className = 'connection-breakdown-bar';
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', phases.map(phase => `${phase.label} ${formatDurationText(phase.ms)}`).join(', '));
  const total = phases.reduce((sum, phase) => sum + phase.ms, 0);
  for (const phase of phases) {
    const segment = document.createElement('span');
    segment.className = `connection-breakdown-segment cb-${phase.key}`;
    segment.dataset.phase = phase.key;
    // Proportional widths; an all-zero breakdown splits evenly so every phase stays visible.
    segment.style.flexGrow = String(total > 0 ? phase.ms : 1);
    segment.title = `${phase.label} ${formatDurationText(phase.ms)}`;
    bar.appendChild(segment);
  }

  const legend = document.createElement('ul');
  legend.className = 'connection-breakdown-legend';
  for (const phase of phases) {
    const item = document.createElement('li');
    item.dataset.phase = phase.key;
    const swatch = document.createElement('span');
    swatch.className = `connection-breakdown-swatch cb-${phase.key}`;
    swatch.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'connection-breakdown-label';
    label.textContent = phase.label;
    const value = document.createElement('span');
    value.className = 'connection-breakdown-value';
    value.textContent = formatDurationText(phase.ms);
    item.append(swatch, label, value);
    legend.appendChild(item);
  }

  section.append(bar, legend);
  return section;
}

/**
 * Keep-alive sessions carry several exchanges: the switcher (and Compare) sits above the tabs
 * so it is reachable from every tab. Single-exchange sessions render nothing here.
 */
function renderEventsAndEditor(data) {
  const exchanges = data.exchanges || [];
  const container = document.getElementById('events-and-editor');
  const switcher = buildExchangeButtons(exchanges);
  if (!switcher.children || !switcher.children.length) {
    container.replaceChildren();
    return;
  }
  const strip = document.createElement('div');
  strip.className = 'exchange-switcher';
  strip.setAttribute('aria-label', 'Exchanges on this connection');
  const label = document.createElement('span');
  label.className = 'muted exchange-switcher-label';
  label.textContent = 'Exchange';
  strip.append(label, switcher);
  container.replaceChildren(strip);
}

/**
 * A held request blocks a real client, so its actions sit right under the exchange header
 * instead of at the bottom of the Timing card. The edit form opens in the same place.
 */
function renderInterceptPanel(data) {
  clearInterceptHoldTimer();
  const container = document.getElementById('exchange-intercept');
  if (!container) return;
  const pendingEvents = livePendingEvents(data);
  setState('activePendingIds', pendingEvents.map(event => event.pendingId));
  if (!pendingEvents.length) {
    container.replaceChildren();
    return;
  }
  const heldIds = new Set(pendingEvents.map(event => event.pendingId));
  const previousEditor = document.getElementById('editor');
  const keepEditor = previousEditor
    && previousEditor.dataset.pendingId
    && heldIds.has(previousEditor.dataset.pendingId)
    && container.contains(previousEditor);
  const editor = keepEditor ? previousEditor : document.createElement('div');
  editor.id = 'editor';
  const panel = buildInterceptPanel(pendingEvents);
  container.replaceChildren(panel, editor);
  interceptHoldTimerId = setInterval(() => {
    const timers = container.querySelectorAll('.intercept-held-timer');
    if (!timers.length) {
      clearInterceptHoldTimer();
      return;
    }
    for (const timer of timers) {
      timer.textContent = formatHeldElapsed(timer.dataset.heldSince);
    }
  }, 1000);
}

function buildInterceptPanel(pendingEvents) {
  const count = pendingEvents.length;
  const panel = document.createElement('div');
  panel.className = 'intercept-panel';

  const header = document.createElement('div');
  header.className = 'intercept-panel-header';

  const title = document.createElement('strong');
  title.className = 'intercept-title';
  title.textContent = `${count} payload${count !== 1 ? 's' : ''} intercepted`;

  const subtitle = document.createElement('span');
  subtitle.className = 'muted';
  subtitle.textContent = 'Held by the proxy. The client is waiting.';

  header.append(title, subtitle);
  panel.appendChild(header);

  for (const event of pendingEvents) {
    const decoded = event.decoded || {};
    const isOut = isClientToTarget(event.direction);
    const preview = decoded.startLine || (isOut ? '\u2192 Outbound payload' : '\u2190 Inbound payload');
    panel.appendChild(buildInterceptItem(event, preview));
  }

  return panel;
}

function buildInterceptItem(event, preview) {
  const item = document.createElement('div');
  item.className = 'intercept-item';

  const top = document.createElement('div');
  top.className = 'intercept-item-top';

  const previewEl = document.createElement('span');
  previewEl.className = 'mono intercept-preview';
  previewEl.textContent = preview;
  top.appendChild(previewEl);

  const meta = document.createElement('span');
  meta.className = 'intercept-item-meta';

  const heldTimer = document.createElement('span');
  heldTimer.className = 'muted intercept-held-timer';
  heldTimer.dataset.heldSince = event.timestamp || '';
  heldTimer.textContent = formatHeldElapsed(event.timestamp);
  meta.appendChild(heldTimer);

  if (event.size) {
    const size = document.createElement('span');
    size.className = 'muted';
    size.textContent = `${event.size} B`;
    meta.appendChild(size);
  }
  top.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'intercept-actions';
  actions.append(
    buildPendingActionButton('primary', 'release-pending', event.pendingId, 'Forward original'),
    buildEditPendingButton(event),
    buildPendingActionButton('danger', 'drop-pending', event.pendingId, 'Drop')
  );

  item.append(top, actions);
  return item;
}

function buildPendingActionButton(className, action, pendingId, label) {
  const button = document.createElement('button');
  button.className = className;
  button.dataset.action = action;
  button.dataset.pendingId = pendingId;
  button.textContent = label;
  return button;
}

function buildEditPendingButton(event) {
  const button = buildPendingActionButton('secondary', 'show-edit-pending', event.pendingId, 'Edit and forward');
  button.dataset.decodedPayload = JSON.stringify(event.decoded || null);
  button.dataset.base64Value = event.details?.base64 || '';
  return button;
}

// Bar geometry travels as data attributes because the Content-Security-Policy blocks inline
// style attributes; setting the properties through the CSSOM is allowed.
function applyWaterfallGeometry(fragment) {
  fragment.querySelectorAll('.wf-bar[data-left]').forEach((bar) => {
    bar.style.left = bar.dataset.left + '%';
    bar.style.width = bar.dataset.width + '%';
  });
  return fragment;
}

function htmlToFragment(html) {
  const range = document.createRange();
  return range.createContextualFragment(html);
}

function timelineConfig(event) {
  const type = event.type || '';
  const dir = String(event.direction || '');
  const details = event.details || {};
  const decoded = event.decoded || {};
  const isPending = !!event.pendingId;
  switch (type) {
    case 'CLIENT_CONNECTED':
      return { icon: '\u2192', dotClass: 'dot-accent', label: 'Client connected', detail: details.client || '' };
    case 'TARGET_CONNECTED':
      return { icon: '\u2192', dotClass: 'dot-ok', label: 'Target connected', detail: details.target || '' };
    case 'TLS_INBOUND':
      return { icon: '\u25b2', dotClass: 'dot-ok', label: 'TLS inbound', detail: (details.sniHost || details.sni) ? 'SNI: ' + (details.sniHost || details.sni) : 'Handshake OK' };
    case 'TLS_OUTBOUND':
      return { icon: '\u25b2', dotClass: 'dot-ok', label: 'TLS outbound', detail: 'Handshake OK' };
    case 'TLS_INBOUND_FAILED':
      return { icon: '\u2715', dotClass: 'dot-danger', label: 'TLS inbound failed', detail: details.error || '' };
    case 'TLS_OUTBOUND_FAILED':
      return { icon: '\u2715', dotClass: 'dot-danger', label: 'TLS outbound failed', detail: details.error || '' };
    case 'TARGET_CONNECT_FAILED':
      return { icon: '\u2715', dotClass: 'dot-danger', label: 'Target connection failed', detail: details.error || '' };
    case 'DROP':
      return { icon: '\u2715', dotClass: 'dot-danger', label: 'Request dropped', detail: details.reason || '' };
    case 'PAYLOAD': {
      const isOut = isClientToTarget(dir);
      const startLine = decoded.startLine || '';
      const sizeStr = event.size ? ' \u00b7 ' + event.size + ' B' : '';
      return {
        icon: isOut ? '\u2192' : '\u2190',
        dotClass: isPending ? 'dot-warn' : (isOut ? 'dot-accent' : 'dot-ok'),
        label: isPending ? (isOut ? 'Request intercepted' : 'Response intercepted') : (isOut ? 'Request' : 'Response'),
        detail: startLine + sizeStr
      };
    }
    case 'CLIENT_CLOSED':
      return { icon: '\u25cb', dotClass: 'dot-muted', label: 'Session closed', detail: '' };
    case 'IDLE_TIMEOUT':
      return {
        icon: '\u25cb',
        dotClass: 'dot-warn',
        label: 'Closed: idle timeout',
        detail: details.idleTimeoutMs ? 'No traffic for ' + formatDurationText(Number(details.idleTimeoutMs)) : ''
      };
    case 'PENDING_RELEASED':
      return { icon: '\u2713', dotClass: 'dot-ok', label: 'Payload released', detail: '' };
    case 'PENDING_DROPPED':
      return { icon: '\u00d7', dotClass: 'dot-muted', label: 'Payload dropped', detail: '' };
    default:
      return { icon: '\u00b7', dotClass: 'dot-muted', label: type, detail: '' };
  }
}

function buildExchangeButtons(exchanges) {
  const diffMode = getState('diffMode');
  const activeExchangeIndex = getState('activeExchangeIndex');
  if (exchanges.length <= 1) {
    setState('diffMode', false);
    return document.createDocumentFragment();
  }
  const fragment = document.createDocumentFragment();
  const actions = document.createElement('div');
  actions.className = 'actions';

  for (const exchange of exchanges) {
    const button = document.createElement('button');
    button.className = !diffMode && exchange.index === activeExchangeIndex ? 'primary' : 'secondary';
    button.dataset.action = 'select-exchange';
    button.dataset.exchangeIndex = String(exchange.index);
    button.textContent = String(exchange.index + 1);
    actions.appendChild(button);
  }

  if (exchanges.length >= 2) {
    const compareButton = document.createElement('button');
    compareButton.className = diffMode ? 'primary' : 'secondary';
    compareButton.dataset.action = 'toggle-diff-mode';
    compareButton.textContent = 'Compare';
    actions.appendChild(compareButton);
  }

  fragment.appendChild(actions);
  if (diffMode) {
    fragment.appendChild(buildExchangeDiff(exchanges));
  }
  return fragment;
}

function toggleDiffMode() {
  const diffMode = getState('diffMode');
  const lastLoadedSession = getState('lastLoadedSession');
  const activeExchangeIndex = getState('activeExchangeIndex');
  setState('diffMode', !diffMode);
  if (lastLoadedSession) {
    renderEventsAndEditor(lastLoadedSession);
    renderPayloads(
      (lastLoadedSession.exchanges || [])[activeExchangeIndex] || {},
      lastLoadedSession
    );
  }
}

function buildExchangeDiff(exchanges) {
  if (exchanges.length < 2) return document.createDocumentFragment();
  const rows = [];
  const ex0 = exchanges[0];
  const ex1 = exchanges[1];
  const status0 = extractExchangeStatus(ex0);
  const status1 = extractExchangeStatus(ex1);
  rows.push(buildDiffRow('Status', status0, status1));
  const reqH0 = extractHeaders(ex0.request);
  const reqH1 = extractHeaders(ex1.request);
  const allReqKeys = [...new Set([...Object.keys(reqH0), ...Object.keys(reqH1)])].sort();
  for (const key of allReqKeys) {
    const v0 = reqH0[key] ?? '';
    const v1 = reqH1[key] ?? '';
    if (v0 !== v1) rows.push(buildDiffRow('Req: ' + key, v0, v1));
  }
  const resH0 = extractHeaders(ex0.response);
  const resH1 = extractHeaders(ex1.response);
  const allResKeys = [...new Set([...Object.keys(resH0), ...Object.keys(resH1)])].sort();
  for (const key of allResKeys) {
    const v0 = resH0[key] ?? '';
    const v1 = resH1[key] ?? '';
    if (v0 !== v1) rows.push(buildDiffRow('Res: ' + key, v0, v1));
  }
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'muted diff-empty';
    empty.textContent = 'No differences between Exchange 1 and Exchange 2.';
    return empty;
  }

  const wrap = document.createElement('div');
  wrap.className = 'diff-wrap';

  const table = document.createElement('table');
  table.className = 'diff-table';

  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  headerRow.className = 'diff-header-row';
  headerRow.append(
    buildDiffHeader('Field', 'diff-field-col'),
    buildDiffHeader('Exchange 1'),
    buildDiffHeader('Exchange 2')
  );
  thead.appendChild(headerRow);

  const tbody = document.createElement('tbody');
  tbody.append(...rows);
  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}

function buildDiffHeader(label, extraClass = '') {
  const th = document.createElement('th');
  if (extraClass) {
    th.className = extraClass;
  }
  th.textContent = label;
  return th;
}

function buildDiffRow(label, v0, v1) {
  const changed = v0 !== v1;
  const row = document.createElement('tr');
  if (changed) {
    row.className = 'diff-row-changed';
  }
  row.append(
    buildDiffLabelCell(label),
    buildDiffValueCell(v0, v1, changed),
    buildDiffValueCell(v1, v0, changed)
  );
  return row;
}

function buildDiffLabelCell(label) {
  const td = document.createElement('td');
  td.className = 'diff-label-cell';
  td.textContent = label;
  return td;
}

function buildDiffValueCell(value, otherValue, changed) {
  const td = document.createElement('td');
  const span = document.createElement('span');
  if (!value && otherValue) {
    span.className = 'muted';
    span.textContent = '—';
  } else {
    span.className = 'mono diff-value';
    if (value && !otherValue) {
      span.classList.add('diff-added');
    } else if (!changed) {
      span.classList.add('muted');
    }
    span.textContent = value;
  }
  td.appendChild(span);
  return td;
}

function extractExchangeStatus(exchange) {
  if (!exchange?.response) return '';
  const startLine = exchange.response.decoded?.startLine || '';
  return startLine.split(' ').slice(1, 3).join(' ');
}

function extractHeaders(payload) {
  if (!payload) return {};
  const headers = payload.decoded?.headers || [];
  const result = {};
  for (const h of headers) {
    if (h.name) result[String(h.name).toLowerCase()] = String(h.value || '');
  }
  return result;
}

function setPayloadHeadersExpanded(title, open) {
  const payloadHeadersExpanded = {
    ...getState('payloadHeadersExpanded'),
    [title]: open
  };
  setState('payloadHeadersExpanded', payloadHeadersExpanded);
}

function renderDetailEmpty(message, hint = 'Select a route and captured request to inspect payloads.') {
  // Without a request there is no exit button, so focus mode ends before the empty state is drawn.
  syncBodyFocusMode();
  clearInterceptHoldTimer();
  setState('activePendingIds', []);
  document.getElementById('exchange-intercept')?.replaceChildren();
  const payloadsEl = document.getElementById('payloads');
  if (message) {
    payloadsEl.replaceChildren(buildEmptyState(message, hint));
  } else {
    payloadsEl.replaceChildren();
  }
  document.getElementById('events-and-editor').replaceChildren();
}

function renderEmptyState(message) {
  clearInterceptHoldTimer();
  document.getElementById('status-banner').replaceChildren();

  document.getElementById('route-header').replaceChildren(
    buildEmptyState(message, 'Proxy traffic through the configured listener to begin capturing.')
  );

  document.getElementById('request-table').replaceChildren();
  document.getElementById('exchange-header')?.replaceChildren();
  document.getElementById('exchange-notes')?.replaceChildren();
  document.getElementById('exchange-intercept')?.replaceChildren();
  document.getElementById('payloads').replaceChildren();
  document.getElementById('events-and-editor').replaceChildren();
}
