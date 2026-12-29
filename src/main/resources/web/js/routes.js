/** Route id of imported sessions whose original route does not exist here (SessionStore.IMPORTED_ROUTE_ID). */
const IMPORTED_ROUTE_ID = 'imported';

function groupedRoutes() {
  const sessions = getState('allSessions');
  const routeStats = getState('routeStats') || {};
  const config = getState('proxyConfig');
  const configRouteIds = config ? new Set((config.routes || []).map(r => r.id)) : null;
  const map = new Map();
  for (const session of sessions) {
    const routeId = session.routeId || 'default';
    if (configRouteIds && !configRouteIds.has(routeId) && routeId !== IMPORTED_ROUTE_ID) continue;
    const current = map.get(routeId) || {
      routeId,
      sessions: [],
      targetAddress: session.targetAddress || '',
      listenerAddress: session.listenerAddress || '',
      clientAddress: session.clientAddress || '',
      status: 'CLOSED'
    };
    current.sessions.push(session);
    if (!current.targetAddress && session.targetAddress) current.targetAddress = session.targetAddress;
    if (!current.listenerAddress && session.listenerAddress) current.listenerAddress = session.listenerAddress;
    if (!current.clientAddress && session.clientAddress) current.clientAddress = session.clientAddress;
    if (isSessionLive(session)) current.status = 'OPEN';
    if (String(session.status || '').toUpperCase() === 'ERROR') current.status = 'ERROR';
    map.set(routeId, current);
  }
  for (const route of map.values()) {
    const stats = routeStats[route.routeId] || {};
    route.requestCount = Number(stats.requestCount || 0);
    route.avgDurationMs = stats.avgDurationMs != null ? Number(stats.avgDurationMs) : null;
    route.errorCount = Number(stats.errorCount || 0);
  }
  return [...map.values()].sort((a, b) => a.routeId.localeCompare(b.routeId));
}

const ROUTE_ORDER_STORAGE_KEY = 'tcpmon-route-order';

function getStoredRouteOrder() {
  try {
    const raw = localStorage.getItem(ROUTE_ORDER_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(id => typeof id === 'string') : [];
  } catch (error) {
    return [];
  }
}

function initializeRouteOrder() {
  setState('routeOrder', getStoredRouteOrder());
}

function persistRouteOrder(order) {
  setState('routeOrder', order);
  try {
    localStorage.setItem(ROUTE_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch (error) {
    // Ignore storage failures; in-memory order still applies for this session.
  }
}

function applyRouteOrder(routes) {
  const storedOrder = getState('routeOrder') || [];
  const orderIndex = new Map(storedOrder.map((id, index) => [id, index]));
  const known = routes
    .filter(r => orderIndex.has(r.routeId))
    .sort((a, b) => orderIndex.get(a.routeId) - orderIndex.get(b.routeId));
  const unknown = routes
    .filter(r => !orderIndex.has(r.routeId))
    .sort((a, b) => a.routeId.localeCompare(b.routeId));
  const merged = [...known, ...unknown];

  // Only reconcile (prune stale ids / append new ones) once proxyConfig has
  // loaded — before that, `routes` is an incomplete transient snapshot and
  // must not be treated as authoritative, or the stored order gets wiped.
  if (getState('proxyConfig')) {
    const reconciledIds = merged.map(r => r.routeId);
    const changed = reconciledIds.length !== storedOrder.length
      || reconciledIds.some((id, i) => id !== storedOrder[i]);
    if (changed) {
      persistRouteOrder(reconciledIds);
    }
  }
  return merged;
}

let draggedRouteId = null;

function reorderRoutes(draggedId, targetRouteId, placeAfter) {
  if (!draggedId || draggedId === targetRouteId) return;
  const order = (getState('routeOrder') || []).slice();
  const fromIndex = order.indexOf(draggedId);
  if (fromIndex !== -1) order.splice(fromIndex, 1);
  const targetIndex = order.indexOf(targetRouteId);
  if (targetIndex === -1) {
    order.push(draggedId);
  } else {
    order.splice(targetIndex + (placeAfter ? 1 : 0), 0, draggedId);
  }
  persistRouteOrder(order);
  renderRouteList();
}

function clearRouteDragIndicators() {
  document.querySelectorAll('.route-row.drag-over-before, .route-row.drag-over-after')
    .forEach(el => el.classList.remove('drag-over-before', 'drag-over-after'));
}

function handleRouteDragStart(event) {
  const handle = event.target.closest('.route-drag-handle');
  if (!handle) return;
  const row = handle.closest('.route-row');
  if (!row) return;
  draggedRouteId = row.dataset.routeId;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', draggedRouteId);
  try {
    event.dataTransfer.setDragImage(row, 16, 16);
  } catch (error) {
    // Some browsers may reject a custom drag image; fall back to default.
  }
  row.classList.add('dragging');
}

function handleRouteDragOver(event) {
  if (!draggedRouteId) return;
  const row = event.target.closest('.route-row');
  if (!row || row.dataset.routeId === draggedRouteId) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  clearRouteDragIndicators();
  const rect = row.getBoundingClientRect();
  const placeAfter = event.clientY - rect.top > rect.height / 2;
  row.classList.add(placeAfter ? 'drag-over-after' : 'drag-over-before');
}

function handleRouteDrop(event) {
  if (!draggedRouteId) return;
  const row = event.target.closest('.route-row');
  clearRouteDragIndicators();
  if (row && row.dataset.routeId !== draggedRouteId) {
    event.preventDefault();
    const rect = row.getBoundingClientRect();
    const placeAfter = event.clientY - rect.top > rect.height / 2;
    reorderRoutes(draggedRouteId, row.dataset.routeId, placeAfter);
  }
  draggedRouteId = null;
}

function handleRouteDragEnd() {
  draggedRouteId = null;
  clearRouteDragIndicators();
  const draggingRow = document.querySelector('.route-row.dragging');
  if (draggingRow) draggingRow.classList.remove('dragging');
}

function moveRouteOrderByKeyboard(routeId, moveDown) {
  const rows = [...document.querySelectorAll('.route-row')];
  const index = rows.findIndex(r => r.dataset.routeId === routeId);
  const targetRow = rows[index + (moveDown ? 1 : -1)];
  if (!targetRow) return;
  reorderRoutes(routeId, targetRow.dataset.routeId, moveDown);
  requestAnimationFrame(() => {
    document.querySelector(`.route-row-select[data-route-id="${CSS.escape(routeId)}"]`)?.focus();
  });
}

function filteredRoutes(applySearch = true) {
  const query = applySearch ? document.getElementById('route-search').value.trim().toLowerCase() : '';
  const sessionRoutes = groupedRoutes();
  const sessionRouteIds = new Set(sessionRoutes.map(r => r.routeId));
  const config = getState('proxyConfig');
  const configRoutes = config ? (config.routes || []) : [];
  const configOnly = configRoutes
    .filter(cr => !sessionRouteIds.has(cr.id))
    .map(cr => ({
      routeId: cr.id,
      sessions: [],
      targetAddress: cr.target.host + ':' + cr.target.port,
      listenerAddress: cr.listener.host + ':' + cr.listener.port,
      clientAddress: '',
      status: 'CLOSED',
      requestCount: 0,
      avgDurationMs: null,
      errorCount: 0
    }));
  const all = applyRouteOrder([...sessionRoutes, ...configOnly]);
  return all.filter(route => {
    if (!query) return true;
    return [route.routeId, route.targetAddress, route.clientAddress].join(' ').toLowerCase().includes(query);
  });
}

function renderRouteSwitcher(routes, selectedRouteId) {
  const switcher = document.getElementById('route-switcher');
  if (!switcher) return;
  const options = routes.map(route => {
    const option = document.createElement('option');
    option.value = route.routeId;
    option.textContent = route.routeId;
    option.selected = route.routeId === selectedRouteId;
    return option;
  });
  if (!options.length) {
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'No routes yet';
    options.push(placeholder);
  }
  switcher.replaceChildren(...options);
  switcher.value = selectedRouteId || (routes[0] ? routes[0].routeId : '');
}

/**
 * The sidebar marks a route as selected only while the list is scoped to it. Under All routes,
 * `activeRoute` is just the context of the selected row, so highlighting it would contradict the scope.
 */
function sidebarSelectedRouteId(state = window.uiState) {
  return state.searchAllRoutes ? null : (state.activeRoute || null);
}

function renderRouteList() {
  const routes = filteredRoutes();
  const selectedRouteId = getState('activeRoute');
  const highlightedRouteId = sidebarSelectedRouteId();
  const container = document.getElementById('routes');
  renderRouteSwitcher(filteredRoutes(false), selectedRouteId);
  container.setAttribute('role', 'list');
  container.setAttribute('aria-label', 'Routes');
  if (!routes.length) {
    if (getState('proxyConfig') === null) {
      container.replaceChildren(buildSkeleton('route-list', 4));
      return;
    }
    const query = document.getElementById('route-search').value.trim();
    if (query) {
      container.replaceChildren(buildEmptyState(`No route matches "${query}".`, 'Search checks route ID, target address, and client address.'));
    } else {
      const addBtn = document.createElement('button');
      addBtn.className = 'primary';
      setButtonContent(addBtn, 'Add route', 'plus');
      addBtn.addEventListener('click', () => openAddRouteModal());
      container.replaceChildren(buildEmptyState('No routes yet', 'Create your first route to start capturing traffic.', addBtn));
    }
    return;
  }
  const items = routes.map(route => buildRouteListItem(route, highlightedRouteId));
  container.replaceChildren(...items);
}

/** Picking a route narrows the request list to it; "All routes" in the toolbar widens it again. */
async function selectRoute(routeId) {
  patchState({
    searchAllRoutes: false,
    activeRoute: routeId,
    activeSession: null,
    activeExchangeIndex: 0,
    requestSearchValue: '',
    requestMethodFilterValue: '',
    requestStatusCodeFilterValue: '',
    requestFailedOnly: false,
    requestCurrentCursor: null,
    requestNextCursor: null,
    requestHasMore: false,
    requestCursorStack: []
  });
  await loadRequestsForRoute(routeId);
  const sessions = sessionsForActiveRoute();
  const requestRows = getState('requestRows');
  if (requestRows.length) {
    patchState({
      activeSession: requestRows[0].sessionId,
      activeExchangeIndex: Number(requestRows[0].exchangeIndex || 0)
    });
  } else {
    setState('activeSession', sessions[0] ? sessions[0].sessionId : null);
  }
  await renderRouteSelectionState();
}

function renderRouteHeader() {
  syncBodyFocusMode();
  const header = document.getElementById('route-header');
  const exchangeHeader = document.getElementById('exchange-header');
  if (getState('searchAllRoutes')) {
    // All routes is the default scope: the toolbar scope select and the table footer already say so.
    const requestRows = requestRowsForActiveRoute();
    header.replaceChildren();
    const selectedSessionId = getState('activeSession');
    const loadedSession = getState('lastLoadedSession');
    const activeSession = resolveActiveSessionSummary(
      getState('allSessions') || [],
      requestRows,
      selectedSessionId,
      getState('activeExchangeIndex'),
      loadedSession
    );
    const selection = buildActiveSelectionViewModel(activeSession, selectedSessionId, loadedSession);
    const notesContainer = document.getElementById('exchange-notes');
    if (selection.empty) {
      exchangeHeader?.replaceChildren();
      notesContainer?.replaceChildren();
    } else {
      const notesOpen = Boolean(getState('notesOpen'));
      const actionsEl = (loadedSession && loadedSession.sessionId === selectedSessionId && typeof renderRequestActions === 'function')
        ? renderRequestActions(loadedSession, getState('activeExchangeIndex') || 0)
        : null;
      exchangeHeader?.replaceChildren(buildExchangeHeader(selection, notesOpen, actionsEl));
      if (notesContainer) {
        if (notesOpen) {
          notesContainer.replaceChildren(buildSessionNotesSection(selection.notes));
        } else {
          notesContainer.replaceChildren();
        }
      }
    }
    updateTopbarSubtitle();
    return;
  }
  const selectedRouteId = getState('activeRoute');
  const selectedSessionId = getState('activeSession');
  const config = getState('proxyConfig');
  const sessions = sessionsForActiveRoute();
  const requestRows = requestRowsForActiveRoute();
  if (!selectedRouteId) {
    header.replaceChildren();
    exchangeHeader?.replaceChildren();
    document.getElementById('exchange-notes')?.replaceChildren();
    updateTopbarSubtitle();
    return;
  }
  if (!sessions.length) {
    const configRoute = config && (config.routes || []).find(r => r.id === selectedRouteId);
    const listenerAddr = configRoute ? configRoute.listener.host + ':' + configRoute.listener.port : '';
    const targetAddr = configRoute ? configRoute.target.host + ':' + configRoute.target.port : '';
    header.replaceChildren(buildRouteHeaderEmptyCard(selectedRouteId, listenerAddr, targetAddr));
    exchangeHeader?.replaceChildren();
    document.getElementById('exchange-notes')?.replaceChildren();
    updateTopbarSubtitle();
    return;
  }
  const routeHeaderData = buildRouteHeaderViewModel(
    selectedRouteId,
    sessions,
    requestRows,
    selectedSessionId,
    getState('activeExchangeIndex'),
    getState('lastLoadedSession')
  );
  header.replaceChildren(buildRouteScopeBar(routeHeaderData));
  const selection = routeHeaderData.activeSelection;
  const notesOpen = Boolean(getState('notesOpen')) && !selection.empty;
  const loadedSession = getState('lastLoadedSession');
  const actionsEl = (!selection.empty && loadedSession && loadedSession.sessionId === selectedSessionId && typeof renderRequestActions === 'function')
    ? renderRequestActions(loadedSession, getState('activeExchangeIndex') || 0)
    : null;
  exchangeHeader?.replaceChildren(buildExchangeHeader(selection, notesOpen, actionsEl));
  const notesContainer = document.getElementById('exchange-notes');
  if (notesContainer) {
    if (notesOpen) {
      notesContainer.replaceChildren(buildSessionNotesSection(selection.notes));
    } else {
      notesContainer.replaceChildren();
    }
  }
  updateTopbarSubtitle();
}

function buildRouteHeaderViewModel(routeId, sessions, requestRows, selectedSessionId, selectedExchangeIndex, lastLoadedSession) {
  const first = sessions[0] || {};
  const facets = getState('requestFacets') || {};
  const liveCount = sessions.filter(session => isSessionLive(session)).length;
  const pendingCount = sessions.reduce((sum, session) => sum + Number(session.pendingCount || 0), 0);
  const activeSession = resolveActiveSessionSummary(sessions, requestRows, selectedSessionId, selectedExchangeIndex, lastLoadedSession);
  const total = facets.totalRequests != null ? Number(facets.totalRequests) : requestRows.length;
  const avgDurationMs = facets.avgDurationMs != null ? Number(facets.avgDurationMs) : calculateAverageDuration(requestRows);
  return {
    routeId,
    listenerAddress: first.listenerAddress || '',
    targetAddress: first.targetAddress || '',
    total,
    liveCount,
    pendingCount,
    avgDurationMs,
    pendingStatClass: pendingCount >= 3 ? 'stat-danger' : pendingCount > 0 ? 'stat-warn' : '',
    activeSelection: buildActiveSelectionViewModel(activeSession, selectedSessionId, lastLoadedSession)
  };
}

function calculateAverageDuration(sessions) {
  const withDuration = sessions.filter(session => session.durationMs != null && !Number.isNaN(Number(session.durationMs)));
  if (!withDuration.length) {
    return null;
  }
  return Math.round(withDuration.reduce((sum, session) => sum + Number(session.durationMs), 0) / withDuration.length);
}

function buildActiveSelectionViewModel(activeSession, selectedSessionId, lastLoadedSession) {
  const notes = (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId)
    ? (lastLoadedSession.notes || '')
    : '';
  if (!activeSession) {
    return {
      empty: true,
      clientAddress: 'Select a request above to inspect its payloads and timing.',
      statusCode: '',
      durationMs: null,
      startedAt: '',
      notes
    };
  }
  const statusCode = String(activeSession.responseStatusCode || '');
  const noResponseSource = (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId)
    ? lastLoadedSession
    : activeSession;
  const noResponseText = !statusCode && typeof describeNoResponse === 'function'
    ? describeNoResponse(noResponseSource)
    : '';
  return {
    empty: false,
    clientAddress: activeSession.clientAddress || 'Unknown client',
    statusCode,
    noResponseText,
    status: activeSession.status || '',
    live: activeSession.live,
    endedAt: activeSession.endedAt || '',
    requestMethod: activeSession.requestMethod || '',
    requestPath: activeSession.requestPath || '',
    requestUrl: (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId)
      ? buildExchangeRequestUrl(lastLoadedSession, activeSession.exchangeIndex, activeSession.requestPath)
      : '',
    responseSizeBytes: activeSession.responseSizeBytes == null ? null : Number(activeSession.responseSizeBytes),
    durationMs: activeSession.durationMs == null ? null : Number(activeSession.durationMs),
    startedAt: activeSession.startedAt || '',
    captureTruncated: Boolean(activeSession.captureTruncated
      || (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId && lastLoadedSession.captureTruncated)),
    websocket: Boolean(activeSession.websocket
      || (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId && lastLoadedSession.websocket)),
    exchangePosition: exchangePositionOf(lastLoadedSession, selectedSessionId, activeSession.exchangeIndex),
    notes
  };
}

/**
 * Full URL as the client asked for it: scheme from the inbound TLS state, host from the
 * request's Host header. Falls back to the bare path when there is no Host header.
 */
function buildExchangeRequestUrl(session, exchangeIndex, requestPath) {
  const path = requestPath || '';
  const exchanges = Array.isArray(session && session.exchanges) ? session.exchanges : [];
  const exchange = exchanges.find(item => Number(item.index) === Number(exchangeIndex || 0)) || exchanges[0] || {};
  const request = exchange.request || (session && session.latestRequest) || {};
  const headers = Array.isArray(request.decoded && request.decoded.headers) ? request.decoded.headers : [];
  const hostHeader = headers.find(header => String(header.name || '').toLowerCase() === 'host');
  const host = hostHeader ? String(hostHeader.value || '').trim() : '';
  if (!host || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return path;
  const secure = Boolean(session.inboundTls && (session.inboundTls.protocol || session.inboundTls.cipherSuite));
  return `${secure ? 'https' : 'http'}://${host}${path.startsWith('/') ? path : '/' + path}`;
}

function resolveActiveSessionSummary(sessions, requestRows, selectedSessionId, selectedExchangeIndex, lastLoadedSession) {
  if (!selectedSessionId) {
    return null;
  }
  const requestSummary = requestRows.find(request =>
    request.sessionId === selectedSessionId && Number(request.exchangeIndex || 0) === Number(selectedExchangeIndex || 0)
  ) || null;
  const sessionSummary = sessions.find(session => session.sessionId === selectedSessionId) || null;
  if (requestSummary) {
    return { ...sessionSummary, ...requestSummary };
  }
  const exchangeSummary = summarizeUnlistedExchange(lastLoadedSession, selectedSessionId, selectedExchangeIndex);
  if (exchangeSummary) {
    return { ...sessionSummary, ...exchangeSummary };
  }
  // Session now includes latest exchange info from backend — use it as first fallback
  if (sessionSummary && (sessionSummary.requestMethod || sessionSummary.requestPath)) {
    return sessionSummary;
  }
  if (lastLoadedSession && lastLoadedSession.sessionId === selectedSessionId) {
    return {
      ...sessionSummary,
      sessionId: selectedSessionId,
      clientAddress: sessionSummary?.clientAddress || lastLoadedSession.clientAddress || '',
      responseStatusCode: sessionSummary?.responseStatusCode || extractSelectedResponseStatusCode(lastLoadedSession),
      durationMs: sessionSummary?.durationMs ?? lastLoadedSession.durationMs ?? null,
      startedAt: sessionSummary?.startedAt || lastLoadedSession.startedAt || '',
      requestMethod: sessionSummary?.requestMethod || ((lastLoadedSession.latestRequest || {}).request || {}).method,
      requestPath: sessionSummary?.requestPath || buildSelectedSessionPath(lastLoadedSession)
    };
  }
  return sessionSummary;
}

/**
 * An exchange of a reused connection that the list does not show (another page, or filtered out). The session
 * summary describes the latest exchange, so method, path and status come from the messages of this one.
 */
function summarizeUnlistedExchange(session, sessionId, exchangeIndex) {
  const position = exchangePositionOf(session, sessionId, exchangeIndex);
  if (!position) return null;
  const exchange = session.exchanges[position.index];
  const [method = '', path = ''] = String(exchange.request?.decoded?.startLine || '').split(' ');
  const statusCode = String(exchange.response?.decoded?.startLine || '').split(' ')[1] || '';
  return {
    sessionId,
    exchangeIndex: position.index,
    requestMethod: method,
    requestPath: path,
    responseStatusCode: statusCode,
    responseSizeBytes: null,
    durationMs: null
  };
}

/**
 * @typedef {object} ExchangePosition
 * @property {number} index zero-based position of the exchange on its connection
 * @property {number} total exchanges captured on that connection
 */

/**
 * @returns {ExchangePosition|null} null when the connection carried a single exchange or is not loaded yet
 */
function exchangePositionOf(session, sessionId, exchangeIndex) {
  if (!session || session.sessionId !== sessionId) return null;
  const total = Array.isArray(session.exchanges) ? session.exchanges.length : 0;
  const index = Number(exchangeIndex || 0);
  return total > 1 && index < total ? { index, total } : null;
}

function extractSelectedResponseStatusCode(session) {
  const response = (session && session.latestResponse) || {};
  const value = ((response.response || {}).statusCode);
  return value == null ? '' : String(value);
}

function buildSelectedSessionPath(session) {
  if (!session) {
    return '';
  }
  const request = (session.latestRequest || {}).request || {};
  const path = request.path || '';
  const query = request.query || '';
  if (path && query) {
    return `${path}?${query}`;
  }
  return path;
}

function buildSelectedSessionLabel(session, selectedSessionId) {
  if (!session) {
    return 'None';
  }
  const method = session.requestMethod ? `${session.requestMethod} ` : '';
  const path = session.requestPath || (selectedSessionId ? `${selectedSessionId.slice(0, 8)}\u2026` : '');
  return `${method}${path}`.trim() || 'None';
}

async function loadConfig() {
  try {
    setState('proxyConfig', await fetchJson('/api/config'));
    renderConfigButton();
    renderApp({ detail: false });
    if (!getState('activeRoute')) {
      const routes = filteredRoutes();
      if (routes.length) await selectRoute(routes[0].routeId);
    }
  } catch (e) {
    // Config panel unavailable.
  }
}

function renderConfigButton() {
  const el = document.getElementById('topbar-config');
  if (!el) return;
  const wrap = document.createElement('div');
  wrap.className = 'topbar-tools';

  const activeView = getState('activeView');
  const viewSwitch = document.createElement('div');
  viewSwitch.className = 'view-switch';
  viewSwitch.setAttribute('role', 'group');
  viewSwitch.setAttribute('aria-label', 'View');
  for (const [view, label, iconName] of [
    ['overview', 'Overview', 'activity'],
    ['routes', 'Routes', 'grip']
  ]) {
    const viewButton = document.createElement('button');
    viewButton.className = 'view-switch-btn' + (activeView === view ? ' is-active' : '');
    viewButton.dataset.action = 'show-view';
    viewButton.dataset.view = view;
    viewButton.setAttribute('aria-pressed', activeView === view ? 'true' : 'false');
    setButtonContent(viewButton, label, iconName);
    viewSwitch.appendChild(viewButton);
  }

  const themeCluster = document.createElement('div');
  themeCluster.className = 'theme-cluster';

  const currentPreference = getState('themePreference');
  const themeLabel = document.createElement('label');
  themeLabel.className = 'theme-label';
  themeLabel.setAttribute('for', 'theme-select');
  themeLabel.textContent = 'Theme';

  const themeSelect = document.createElement('select');
  themeSelect.id = 'theme-select';
  themeSelect.className = 'theme-select';
  themeSelect.value = currentPreference;
  themeSelect.setAttribute('aria-label', 'Theme preference');
  for (const option of [
    ['system', 'Auto'],
    ['light', 'Light'],
    ['dark', 'Dark']
  ]) {
    const optionEl = document.createElement('option');
    optionEl.value = option[0];
    optionEl.textContent = option[1];
    themeSelect.appendChild(optionEl);
  }
  themeSelect.value = currentPreference;
  themeCluster.append(themeLabel, themeSelect);

  const paletteBtn = document.createElement('button');
  paletteBtn.type = 'button';
  paletteBtn.className = 'utility topbar-shortcut-btn';
  paletteBtn.dataset.action = 'open-command-palette';
  const modLabel = typeof platformModifierLabel === 'function' ? platformModifierLabel() : 'Ctrl';
  const paletteLabel = modLabel === '\u2318' ? '\u2318K' : 'Ctrl K';
  paletteBtn.title = `Command palette (${paletteLabel})`;
  paletteBtn.setAttribute('aria-label', `Open command palette (${paletteLabel})`);
  setButtonContent(paletteBtn, paletteLabel, 'command');

  const shortcutsBtn = document.createElement('button');
  shortcutsBtn.type = 'button';
  shortcutsBtn.className = 'utility topbar-shortcut-btn';
  shortcutsBtn.dataset.action = 'open-shortcuts-dialog';
  shortcutsBtn.title = 'Keyboard shortcuts (?)';
  shortcutsBtn.setAttribute('aria-label', 'Keyboard shortcuts');
  shortcutsBtn.textContent = '?';

  const button = document.createElement('button');
  button.className = 'utility';
  button.dataset.action = 'toggle-config-panel';
  setButtonContent(button, 'Config', 'settings');
  wrap.append(viewSwitch, themeCluster, paletteBtn, shortcutsBtn, button);
  el.replaceChildren(wrap);
}

function buildRouteListItem(route, selectedRouteId) {
  const pending = route.sessions.reduce((sum, session) => sum + Number(session.pendingCount || 0), 0);
  const statusClass = String(route.status || 'closed').toLowerCase();
  const isOpen = statusClass === 'open';
  const isError = statusClass === 'error';
  const latest = route.sessions.slice().sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))[0];
  const avgDuration = route.avgDurationMs;
  const errors = route.errorCount || 0;

  const isActive = route.routeId === selectedRouteId;

  const row = document.createElement('div');
  row.className = `route-row${isActive ? ' active' : ''}${isOpen ? ' status-open' : isError ? ' status-error' : ''}`;
  row.dataset.routeId = route.routeId;
  row.setAttribute('role', 'listitem');

  const select = document.createElement('button');
  select.type = 'button';
  select.className = 'route-row-select';
  select.dataset.action = 'select-route';
  select.dataset.routeId = route.routeId;
  if (isActive) {
    select.setAttribute('aria-current', 'true');
  }

  const title = document.createElement('strong');
  title.className = 'route-row-title';
  title.textContent = route.routeId;
  title.title = route.routeId;

  const reqCount = document.createElement('span');
  reqCount.className = 'route-line route-req-count';
  reqCount.textContent = `${route.requestCount || 0} req`;

  const top = document.createElement('div');
  top.className = 'row-top';
  if (isOpen || isError) {
    const dot = document.createElement('span');
    dot.className = `route-status-dot status-${statusClass}`;
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', isOpen ? 'Connection open' : 'Last request failed');
    dot.title = isOpen ? 'Connection open' : 'Last request failed';
    top.append(dot);
  }
  top.append(title, reqCount);

  const bottom = document.createElement('div');
  bottom.className = 'row-bottom';

  const routeConfig = routeConfigById(route.routeId);
  const listenerAddress = route.listenerAddress || routeEndpointLabel(route.routeId, 'listener');
  const activeTargetAddr = routeConfig && routeConfig.target
    ? `${routeConfig.target.host}:${routeConfig.target.port}`
    : route.targetAddress;
  // Listener and target sit on their own lines so the full target host is readable, not cut at "f…".
  const flowLine = document.createElement('span');
  flowLine.className = 'route-line route-flow';
  flowLine.textContent = listenerAddress || '';
  const targetLine = document.createElement('span');
  targetLine.className = 'route-line route-target-line';
  targetLine.textContent = activeTargetAddr ? `→ ${activeTargetAddr}` : '';
  const flowText = listenerAddress && activeTargetAddr
    ? `${listenerAddress} → ${activeTargetAddr}`
    : (activeTargetAddr || listenerAddress || '');
  if (flowText) {
    flowLine.title = flowText;
    targetLine.title = flowText;
  }
  bottom.append(flowLine, targetLine);

  const extraTargetCount = routeConfig && Array.isArray(routeConfig.targets) && routeConfig.targets.length > 1
    ? routeConfig.targets.length - 1
    : 0;
  if (extraTargetCount > 0) {
    const targetsBadge = document.createElement('span');
    targetsBadge.className = 'pill route-targets-badge';
    targetsBadge.textContent = `+${extraTargetCount} targets`;
    targetsBadge.title = `${routeConfig.targets.length} configured target hosts`;
    bottom.append(targetsBadge);
  }

  select.append(top, bottom);

  if (latest && (latest.requestMethod || latest.requestPath)) {
    select.appendChild(buildLatestPreview(latest));
  }

  const perfLine = buildRoutePerfLine(avgDuration, errors);
  if (perfLine) {
    select.appendChild(perfLine);
  }

  const side = document.createElement('div');
  side.className = 'route-row-side';

  if (pending > 0) {
    const pendingPill = document.createElement('span');
    pendingPill.className = `pill ${pending >= 3 ? 'pending-alarm' : 'pending'}`;
    pendingPill.textContent = String(pending);
    const pendingLabel = `${pending} intercepted payload${pending === 1 ? '' : 's'} pending`;
    pendingPill.title = pendingLabel;
    pendingPill.setAttribute('aria-label', pendingLabel);
    side.appendChild(pendingPill);
  }

  if (isRouteInterceptEnabled(route.routeId)) {
    const interceptPill = document.createElement('span');
    interceptPill.className = 'pill intercepting';
    interceptPill.setAttribute('role', 'img');
    interceptPill.setAttribute('aria-label', 'Intercepting');
    interceptPill.title = 'Intercepting: requests on this route pause until you forward or drop them.';
    interceptPill.appendChild(buildIcon('pause'));
    side.appendChild(interceptPill);
  }

  if (isOpen || isError) {
    const statusPill = document.createElement('span');
    statusPill.className = `pill ${statusClass}`;
    statusPill.textContent = isOpen ? 'Live' : 'Error';
    side.appendChild(statusPill);
  }

  if (isConfiguredRoute(route.routeId)) {
    side.appendChild(buildRouteRowMenu(route.routeId));
  }

  row.append(buildRouteDragHandle(route.routeId), select, side);
  return row;
}

function buildRouteDragHandle(routeId) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'utility icon-only route-drag-handle';
  handle.draggable = true;
  handle.dataset.routeId = routeId;
  setButtonContent(handle, '', 'grip', {
    title: 'Drag to reorder',
    ariaLabel: `Reorder route "${routeId}"`
  });
  handle.addEventListener('click', event => event.stopPropagation());
  return handle;
}

/** Session groups such as imported sessions have no route on the server, so route actions do not apply. */
function isConfiguredRoute(routeId, config = getState('proxyConfig')) {
  return Boolean(config && (config.routes || []).some(route => route.id === routeId));
}

/** Edit, duplicate and delete live in one overflow menu, so a row carries one control instead of three icons. */
function buildRouteRowMenu(routeId) {
  const menu = document.createElement('details');
  menu.className = 'payload-actions-menu route-row-menu';

  const summary = document.createElement('summary');
  summary.className = 'utility icon-only payload-actions-menu-trigger route-row-menu-trigger';
  setButtonContent(summary, '', 'more', {
    title: 'Route actions',
    ariaLabel: `Actions for route "${routeId}"`
  });

  const items = document.createElement('div');
  items.className = 'payload-actions-menu-items route-row-menu-items';
  for (const [action, label, icon] of [
    ['edit-route', 'Edit route', 'edit'],
    ['duplicate-route', 'Duplicate route', 'copy'],
    ['delete-route', 'Delete route', 'trash']
  ]) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `payload-menu-item${action === 'delete-route' ? ' route-action-delete' : ''}`;
    item.dataset.action = action;
    item.dataset.routeId = routeId;
    setButtonContent(item, label, icon);
    items.appendChild(item);
  }
  menu.append(summary, items);
  // The route list scrolls, so the open menu is placed in the viewport instead of being clipped by it.
  menu.addEventListener('toggle', () => {
    if (!menu.open || typeof summary.getBoundingClientRect !== 'function' || typeof window === 'undefined') {
      items.style.position = '';
      items.style.top = '';
      items.style.left = '';
      return;
    }
    const rect = summary.getBoundingClientRect();
    items.style.position = 'fixed';
    items.style.top = `${Math.round(rect.bottom + 4)}px`;
    items.style.left = `${Math.max(8, Math.round(rect.left))}px`;
  });
  return menu;
}

const ROUTE_ACTION_ICONS = {
  'delete-route': 'trash',
  'duplicate-route': 'copy',
  'edit-route': 'edit'
};

function buildRouteActionButton(action, routeId, title) {
  const button = document.createElement('button');
  button.className = `utility route-action-btn icon-only${action === 'delete-route' ? ' route-action-delete' : ''}`;
  button.dataset.action = action;
  button.dataset.routeId = routeId;
  setButtonContent(button, '', ROUTE_ACTION_ICONS[action] || 'edit', {
    title,
    ariaLabel: `${title} route "${routeId}"`
  });
  return button;
}

function buildLatestPreview(latest) {
  const preview = document.createElement('div');
  preview.className = 'route-preview';

  const method = document.createElement('span');
  const methodLower = (latest.requestMethod || '').toLowerCase();
  method.className = `method-tag${methodLower ? ' method-' + methodLower : ''}`;
  method.textContent = latest.requestMethod || '';

  const pathText = latest.requestPath || latest.sessionId.slice(0, 12) + '\u2026';
  preview.title = `${latest.requestMethod ? latest.requestMethod + ' ' : ''}${pathText}`;
  preview.append(method, document.createTextNode(pathText));
  return preview;
}

function buildRoutePerfLine(avgDuration, errors) {
  if (avgDuration == null && errors <= 0) {
    return null;
  }
  const line = document.createElement('div');
  line.className = 'route-preview route-perf-line';

  const parts = [];
  if (avgDuration != null) {
    const duration = document.createElement('span');
    duration.className = latencyClass(avgDuration);
    duration.textContent = `avg ${formatDurationText(avgDuration)}`;
    parts.push(duration);
  }
  if (errors > 0) {
    const errorPart = document.createElement('span');
    errorPart.className = 'route-perf-errors';
    errorPart.textContent = `${errors} error${errors !== 1 ? 's' : ''}`;
    parts.push(errorPart);
  }

  parts.forEach((part, index) => {
    if (index > 0) {
      line.appendChild(document.createTextNode(' · '));
    }
    line.appendChild(part);
  });
  return line;
}

function toggleConfigPanel() {
  setState('configPanelOpen', !getState('configPanelOpen'));
  renderConfigPanel();
}

function renderConfigPanel() {
  const el = document.getElementById('config-panel-container');
  if (!el) return;
  const configPanelOpen = getState('configPanelOpen');
  const config = getState('proxyConfig');
  if (!configPanelOpen || !config) {
    el.replaceChildren();
    return;
  }
  el.replaceChildren(buildConfigPanel(config));
}

function buildRouteHeaderEmptyCard(routeId, listenerAddr, targetAddr) {
  const card = document.createElement('section');
  card.className = 'route-card route-header-card route-header-card-empty';
  card.append(
    buildRouteHeaderTop({
      routeId,
      listenerAddress: listenerAddr,
      targetAddress: targetAddr,
      showExport: false
    })
  );
  return card;
}

/** One compact bar for the route in scope: identity, intercept, active target, stats and route actions. */
function buildRouteScopeBar(data) {
  const card = document.createElement('section');
  card.className = 'route-card route-header-card route-scope-bar';
  card.setAttribute('aria-label', `Route ${data.routeId}`);
  card.append(
    buildRouteHeaderTop({
      routeId: data.routeId,
      listenerAddress: data.listenerAddress,
      targetAddress: data.targetAddress,
      pending: data.pendingCount,
      showExport: true
    }),
    buildRouteStats(data.total, data.liveCount, data.pendingCount, data.avgDurationMs, data.pendingStatClass)
  );
  return card;
}

function buildRouteHeaderTop(data) {
  const top = document.createElement('div');
  top.className = 'route-header-top';
  top.append(
    buildRouteHeaderIdentity(data.routeId, data.listenerAddress, data.targetAddress),
    buildRouteHeaderActions(data.routeId, data.pending || 0, data.showExport)
  );
  return top;
}

function routeConfigById(routeId, config = getState('proxyConfig')) {
  return config && Array.isArray(config.routes) ? config.routes.find(r => r.id === routeId) || null : null;
}

function routeTargetShortLabel(target) {
  if (!target) return '';
  const name = String(target.name || '').trim();
  if (name) return name;
  return target.host && target.port ? `${target.host}:${target.port}` : (target.host || target.id || '');
}

function formatRouteTargetLabel(target) {
  if (!target) return '';
  const addr = target.host && target.port ? `${target.host}:${target.port}` : (target.host || '');
  const name = String(target.name || '').trim();
  return name && addr ? `${name} (${addr})` : (name || addr || target.id || '');
}

function activeTargetToastText(target) {
  return `Active target switched to ${routeTargetShortLabel(target)}`;
}

function buildRouteHeaderIdentity(routeId, listenerAddress, targetAddress) {
  const identity = document.createElement('div');
  identity.className = 'route-header-identity';

  const titleRow = document.createElement('div');
  titleRow.className = 'route-header-title-row';

  const title = document.createElement('strong');
  title.className = 'route-header-name';
  title.textContent = routeId;

  const flow = document.createElement('div');
  flow.className = 'route-header-flow';

  const listener = document.createElement('span');
  listener.className = 'route-endpoint mono';
  listener.textContent = listenerAddress || 'Listener unavailable';

  const arrow = document.createElement('span');
  arrow.className = 'route-flow-arrow';
  arrow.textContent = '→';

  const routeConfig = routeConfigById(routeId);
  const targets = routeConfig && Array.isArray(routeConfig.targets) ? routeConfig.targets : [];
  if (targets.length > 1) {
    const activeTargetId = routeConfig.activeTargetId || routeConfig.target?.id || targets[0].id;
    const switcher = document.createElement('select');
    switcher.className = 'route-active-target-select mono';
    switcher.dataset.action = 'switch-route-target';
    switcher.dataset.routeId = routeId;
    switcher.setAttribute('aria-label', 'Switch active target');
    switcher.title = 'Active target';
    for (const target of targets) {
      const opt = document.createElement('option');
      opt.value = target.id;
      opt.textContent = formatRouteTargetLabel(target);
      opt.selected = target.id === activeTargetId;
      switcher.appendChild(opt);
    }
    switcher.value = activeTargetId;
    flow.append(listener, arrow, switcher);
  } else {
    const target = document.createElement('span');
    target.className = 'route-endpoint mono';
    const resolvedTarget = routeConfig && routeConfig.target
      ? `${routeConfig.target.host}:${routeConfig.target.port}`
      : targetAddress;
    target.textContent = resolvedTarget || 'Target unavailable';
    flow.append(listener, arrow, target);
  }

  titleRow.append(title);
  identity.append(titleRow, flow);
  return identity;
}

function buildRouteHeaderActions(routeId, pending, showExport) {
  const actions = document.createElement('div');
  actions.className = 'route-header-actions';
  const configured = isConfiguredRoute(routeId);
  if (configured) {
    actions.appendChild(buildInterceptToggle(routeId, isRouteInterceptEnabled(routeId)));
  }

  const statusCluster = document.createElement('div');
  statusCluster.className = 'route-status-cluster';
  if (pending > 0) {
    statusCluster.appendChild(buildRoutePendingBadge(pending));
  }

  if (statusCluster.children.length) {
    actions.appendChild(statusCluster);
  }

  if (showExport) {
    const exportButton = document.createElement('button');
    exportButton.className = 'utility';
    exportButton.dataset.action = 'export-har';
    setButtonContent(exportButton, 'Export HAR', 'download');
    actions.appendChild(exportButton);
  }

  if (!configured) {
    return actions;
  }

  const routeCrud = document.createElement('div');
  routeCrud.className = 'route-header-crud';
  routeCrud.append(
    buildRouteActionButton('edit-route', routeId, 'Edit route', 'edit'),
    buildRouteActionButton('duplicate-route', routeId, 'Duplicate route', 'copy'),
    buildRouteActionButton('delete-route', routeId, 'Delete route', 'trash', 'route-action-delete')
  );
  actions.appendChild(routeCrud);

  return actions;
}

function isRouteInterceptEnabled(routeId, config = getState('proxyConfig')) {
  const route = config && Array.isArray(config.routes) ? config.routes.find(r => r.id === routeId) : null;
  return Boolean(route && route.interceptEnabled);
}

function replaceConfigRoute(config, updatedRoute) {
  if (!config || !Array.isArray(config.routes) || !updatedRoute) return config;
  return {
    ...config,
    routes: config.routes.map(route => (route.id === updatedRoute.id ? updatedRoute : route))
  };
}

function interceptToastText(routeId, enabled) {
  return `Intercept ${enabled ? 'on' : 'off'} for ${routeId}`;
}

function buildInterceptToggle(routeId, enabled) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `utility intercept-toggle${enabled ? ' is-on' : ''}`;
  button.dataset.action = 'toggle-route-intercept';
  button.dataset.routeId = routeId;
  button.dataset.enabled = String(enabled);
  button.setAttribute('aria-pressed', String(enabled));
  button.title = enabled
    ? 'Requests on this route pause until you forward or drop them. Click to stop intercepting.'
    : 'Pause requests on this route so you can inspect, edit, forward or drop them.';
  setButtonContent(button, enabled ? 'Intercepting' : 'Intercept', 'pause');
  return button;
}

/** Newest first, so the badge leads to the request whose client has waited the least. */
function findNewestPendingSession(sessions) {
  const pending = (sessions || []).filter(session => Number(session.pendingCount || 0) > 0);
  if (!pending.length) return null;
  return pending.reduce((newest, session) =>
    String(session.startedAt || '') > String(newest.startedAt || '') ? session : newest);
}

function buildRoutePendingBadge(pending) {
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = `route-pending-badge${pending >= 3 ? ' high' : ''}`;
  badge.dataset.action = 'jump-to-pending';
  badge.setAttribute('aria-label', `Go to pending request (${pending} pending)`);
  badge.title = 'Go to pending request';

  const label = document.createElement('span');
  label.className = 'route-pending-label';
  label.textContent = 'Pending';

  const value = document.createElement('strong');
  value.className = 'route-pending-value';
  value.textContent = String(pending);

  badge.append(label, value);
  return badge;
}

function buildRouteHeaderEmptyHint(text) {
  const hint = document.createElement('div');
  hint.className = 'route-header-empty-hint';
  hint.textContent = text;
  return hint;
}

function buildRouteStats(total, liveCount, pendingCount, avgDurationMs, pendingStatClass) {
  const stats = document.createElement('div');
  stats.className = 'route-stats';
  stats.append(
    buildRouteStatBlock(String(total), 'Captured'),
    buildRouteStatBlock(String(liveCount), 'Live'),
    buildRouteStatBlock(String(pendingCount), 'Pending', pendingStatClass),
    buildRouteStatBlock(formatDurationText(avgDurationMs), 'Avg duration', avgDurationMs == null ? '' : durationMetricClass(avgDurationMs))
  );
  return stats;
}

function buildRouteStatBlock(value, label, extraClass = '') {
  const block = document.createElement('div');
  block.className = `stat-block${extraClass ? ' ' + extraClass : ''}`;

  const statValue = document.createElement('span');
  statValue.className = 'stat-value';
  statValue.textContent = String(value);

  const statLabel = document.createElement('span');
  statLabel.className = 'stat-label';
  statLabel.textContent = label;

  block.append(statValue, statLabel);
  return block;
}

function durationMetricClass(ms) {
  if (ms == null || Number.isNaN(Number(ms))) {
    return '';
  }
  const tone = latencyToneForMs(ms);
  return tone === 'danger' ? 'stat-danger' : tone === 'warn' ? 'stat-warn' : '';
}

function buildExchangeHeader(selection, notesOpen = false, actionsEl = null) {
  const panel = document.createElement('section');
  panel.className = `exchange-header${selection.empty ? ' empty' : ''}`;
  panel.setAttribute('aria-label', 'Selected request');

  if (selection.empty) {
    const emptyCopy = document.createElement('div');
    emptyCopy.className = 'exchange-header-empty';
    emptyCopy.textContent = selection.clientAddress;
    panel.appendChild(emptyCopy);
    return panel;
  }

  const top = document.createElement('div');
  top.className = 'exchange-header-top';
  const request = buildInspectorSummary(selection);

  const noteButton = document.createElement('button');
  noteButton.type = 'button';
  noteButton.className = `utility exchange-note-toggle${selection.notes ? ' has-note' : ''}`;
  noteButton.dataset.action = 'toggle-session-notes';
  noteButton.setAttribute('aria-expanded', String(notesOpen));
  if (notesOpen) {
    noteButton.setAttribute('aria-controls', 'session-notes');
  }
  noteButton.title = selection.notes ? 'This request has a note' : 'Add a note to this request';
  setButtonContent(noteButton, 'Note', 'edit');

  const controls = document.createElement('div');
  controls.className = 'exchange-header-actions';
  if (actionsEl) {
    controls.appendChild(actionsEl);
  }
  controls.append(noteButton, buildBodyFocusButton());

  top.append(request, controls);
  panel.append(top);
  return panel;
}

/**
 * Sticky inspector summary: method, full URL, status, duration and response size on one line.
 * Client and start time are already on the selected row, so they stay out of it.
 */
function buildInspectorSummary(selection) {
  const request = document.createElement('div');
  request.className = 'exchange-header-request inspector-summary';
  if (selection.requestMethod) {
    const method = document.createElement('span');
    method.className = `method-badge ${methodBadgeClass(selection.requestMethod)}`;
    method.textContent = selection.requestMethod;
    request.appendChild(method);
  }
  const target = selection.requestUrl || selection.requestPath || '/';
  const path = document.createElement('span');
  path.className = 'exchange-header-path mono';
  path.title = target;
  // The origin truncates before the path, which is what tells requests apart.
  const originMatch = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)(.*)$/i.exec(target);
  if (originMatch) {
    const origin = document.createElement('span');
    origin.className = 'exchange-header-origin';
    origin.textContent = originMatch[1];
    const pathname = document.createElement('span');
    pathname.className = 'exchange-header-pathname';
    pathname.textContent = originMatch[2] || '/';
    path.append(origin, pathname);
  } else {
    path.textContent = target;
  }
  request.appendChild(path);

  const status = document.createElement('span');
  status.className = 'exchange-header-status';
  if (selection.statusCode) {
    const badge = document.createElement('span');
    badge.className = `status-badge ${statusBadgeClass(selection.statusCode)}`;
    badge.textContent = selection.statusCode;
    status.appendChild(badge);
  } else {
    status.className += ' muted';
    status.textContent = selection.noResponseText
      || (typeof describeNoResponse === 'function' ? describeNoResponse(selection) : 'Waiting for response');
  }
  request.append(status);
  if (selection.durationMs != null) {
    const duration = document.createElement('span');
    duration.className = `exchange-header-duration ${durationMetricClass(selection.durationMs)}`.trim();
    duration.textContent = formatDurationText(selection.durationMs);
    request.append(duration);
  }
  if (selection.responseSizeBytes != null) {
    const size = document.createElement('span');
    size.className = 'exchange-header-size muted';
    size.textContent = formatBytesText(selection.responseSizeBytes);
    size.title = 'Response size';
    request.append(size);
  }
  if (selection.captureTruncated) request.append(buildCaptureTruncatedBadge());
  if (selection.websocket) request.append(buildWebSocketBadge());
  if (selection.exchangePosition) request.append(buildExchangeNav(selection.exchangePosition));
  return request;
}

/**
 * Steps through the exchanges of a reused connection, even those the list has on another page.
 * @param {ExchangePosition} position
 */
function buildExchangeNav({ index, total }) {
  const nav = document.createElement('div');
  nav.className = 'exchange-nav';
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', 'Exchanges on this connection');

  const buildStep = (direction, target, iconName, label) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'utility';
    button.dataset.action = 'select-exchange';
    button.dataset.exchangeNav = direction;
    button.dataset.exchangeIndex = String(target);
    button.disabled = target < 0 || target >= total;
    return setButtonContent(button, '', iconName, { ariaLabel: label, title: label });
  };

  const text = document.createElement('span');
  text.className = 'exchange-nav-position';
  text.title = `Exchange ${index + 1} of ${total} on this connection`;
  const scope = document.createElement('span');
  scope.className = 'exchange-nav-scope';
  scope.textContent = ' on this connection';
  text.append(`${index + 1} of ${total}`, scope);

  nav.append(
    buildStep('previous', index - 1, 'chevron-left', 'Previous exchange on this connection'),
    text,
    buildStep('next', index + 1, 'chevron-right', 'Next exchange on this connection')
  );
  return nav;
}

function buildCaptureTruncatedBadge() {
  const badge = document.createElement('span');
  badge.className = 'status-badge status-truncated';
  badge.textContent = 'Capture truncated';
  const config = typeof getState === 'function' ? getState('proxyConfig') : null;
  const limit = config && config.capture && config.capture.maxBytesPerSessionLabel;
  badge.title = limit
    ? `Traffic beyond ${limit} was forwarded but not stored.`
    : 'Traffic beyond the capture limit was forwarded but not stored.';
  return badge;
}

function buildWebSocketBadge() {
  const badge = document.createElement('span');
  badge.className = 'status-badge status-websocket';
  badge.textContent = 'WebSocket';
  badge.title = 'The connection was upgraded to WebSocket; its frames are in the Frames tab.';
  return badge;
}

function buildSessionNotesSection(notes) {
  const section = document.createElement('div');
  section.className = 'session-notes';
  section.id = 'session-notes';

  const label = document.createElement('label');
  label.className = 'label';
  label.setAttribute('for', 'session-notes-input');
  label.textContent = 'Notes';

  const textarea = document.createElement('textarea');
  textarea.id = 'session-notes-input';
  textarea.className = 'session-notes-input';
  textarea.rows = 3;
  textarea.placeholder = 'Add a note about this session…';
  textarea.value = notes || '';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'utility';
  saveBtn.dataset.action = 'save-session-notes';
  saveBtn.textContent = 'Save notes';

  section.append(label, textarea, saveBtn);
  return section;
}

function buildConfigPanel(config) {
  const panelWrap = document.createElement('div');
  panelWrap.className = 'config-panel-wrap';

  const header = document.createElement('div');
  header.className = 'config-panel-header';

  const title = document.createElement('strong');
  title.textContent = 'Proxy Configuration';

  const closeButton = document.createElement('button');
  closeButton.className = 'utility';
  closeButton.dataset.action = 'toggle-config-panel';
  closeButton.textContent = 'Close';

  header.append(title, closeButton);

  const details = document.createElement('div');
  details.className = 'config-panel';
  for (const route of config.routes || []) {
    details.appendChild(buildConfigRouteBlock(route));
  }

  panelWrap.append(
    header,
    buildConfigRow('Intercept Mode', config.interceptMode || ''),
    details
  );
  return panelWrap;
}

function buildConfigRouteBlock(route) {
  const block = document.createElement('div');
  block.className = 'config-route-block';
  block.append(
    buildConfigRow('Route', route.id || ''),
    buildConfigRow('Listener', `${route.listener.host}:${route.listener.port} (${route.listener.transport})`),
    buildConfigRow('Target', `${route.target.host}:${route.target.port} (${route.target.transport})`),
    buildConfigRow('Client Auth', route.listener.clientAuth || ''),
    buildConfigRow('Trust All', String(route.target.insecureTrustAll || false))
  );
  if (Array.isArray(route.targets) && route.targets.length > 1) {
    const activeTargetId = route.activeTargetId || route.target?.id || route.targets[0].id;
    const section = document.createElement('div');
    section.className = 'config-targets-section';
    const label = document.createElement('span');
    label.className = 'config-key';
    label.textContent = 'Configured targets';
    const list = document.createElement('div');
    list.className = 'config-targets-list';
    for (const target of route.targets) {
      const item = document.createElement('div');
      item.className = 'config-target-item';
      const info = document.createElement('span');
      info.className = 'config-val mono';
      info.textContent = `${formatRouteTargetLabel(target)} (${target.transport || 'PLAIN'})`;
      item.appendChild(info);
      if (target.id === activeTargetId) {
        const badge = document.createElement('span');
        badge.className = 'pill config-target-active';
        badge.textContent = 'Active';
        item.appendChild(badge);
      } else {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'utility';
        useBtn.dataset.action = 'switch-route-target-btn';
        useBtn.dataset.routeId = route.id;
        useBtn.dataset.targetId = target.id;
        useBtn.textContent = 'Use';
        item.appendChild(useBtn);
      }
      list.appendChild(item);
    }
    section.append(label, list);
    block.appendChild(section);
  }
  return block;
}

function buildConfigRow(key, value) {
  const row = document.createElement('div');
  row.className = 'config-row';

  const keyEl = document.createElement('span');
  keyEl.className = 'config-key';
  keyEl.textContent = key;

  const valueEl = document.createElement('span');
  valueEl.className = 'config-val';
  valueEl.textContent = value;

  row.append(keyEl, valueEl);
  return row;
}

/** Options for the toolbar route scope select: every route, plus All routes first. */
function buildRouteScopeOptions(routes = filteredRoutes(false), state = window.uiState) {
  const current = state.searchAllRoutes ? '' : (state.activeRoute || '');
  return [{ value: '', label: 'All routes', selected: current === '' }].concat(
    routes.map(route => ({ value: route.routeId, label: route.routeId, selected: route.routeId === current }))
  );
}

async function setRequestScope(routeId) {
  if (!routeId) {
    await toggleSearchAllRoutes(true);
    return;
  }
  await selectRoute(routeId);
}

const ROUTES_PANEL_STORAGE_KEY = 'tcpmon-routes-panel-collapsed';

function initializeRoutesPanel() {
  let stored = null;
  try {
    stored = localStorage.getItem(ROUTES_PANEL_STORAGE_KEY);
  } catch (error) {
    stored = null;
  }
  applyRoutesPanelCollapsed(stored === 'true', false);
}

function applyRoutesPanelCollapsed(collapsed, persist = true) {
  const next = Boolean(collapsed);
  setState('routesPanelCollapsed', next);
  document.getElementById('app-layout')?.classList[next ? 'add' : 'remove']('routes-collapsed');
  const toggle = document.getElementById('routes-panel-toggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', next ? 'false' : 'true');
    const label = next ? 'Show routes' : 'Hide routes';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }
  if (persist) {
    try {
      localStorage.setItem(ROUTES_PANEL_STORAGE_KEY, String(next));
    } catch (error) {
      // Storage unavailable: the panel state still applies for this page.
    }
  }
  return next;
}

function toggleRoutesPanel() {
  return applyRoutesPanelCollapsed(!getState('routesPanelCollapsed'));
}
