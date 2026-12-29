async function refreshSessions(preserveSelection = true) {
  return refreshSessionsView(preserveSelection, true);
}

/**
 * `keepRequestRows` refreshes routes, stats and pending badges but leaves the
 * request rows alone, which is how a paused live capture stays frozen.
 */
async function refreshSessionsView(preserveSelection = true, refreshDetail = true, options = {}) {
  const data = await fetchJson('/api/sessions');
  setState('allSessions', Array.isArray(data.sessions) ? data.sessions : []);
  setState('routeStats', data.routeStats || {});
  const sessions = getState('allSessions');
  const selectedRouteId = getState('activeRoute');
  const selectedSessionId = getState('activeSession');
  const selectedExchangeIndex = getState('activeExchangeIndex');

  const routes = groupedRoutes();
  if (!sessions.length || !routes.length) {
    // Sessions may all belong to routes that are no longer configured, or were all cleared:
    // nothing to select, and the rows from before must not linger.
    patchState({
      activeSession: null,
      activeExchangeIndex: 0,
      requestRows: [],
      requestHasMore: false,
      requestNextCursor: null,
      requestCursorStack: [],
      requestFacets: { ...(getState('requestFacets') || {}), totalRequests: 0 }
    });
    renderApp({
      detail: true,
      detailEmptyMessage: 'No sessions yet.'
    });
    return;
  }

  // A configured route with no captured sessions (for example right after a clear) stays in scope.
  const configuredRouteIds = ((getState('proxyConfig') || {}).routes || []).map(route => route.id);
  const selectedRouteExists = routes.some(r => r.routeId === selectedRouteId) || configuredRouteIds.includes(selectedRouteId);
  const needsRouteChange = !preserveSelection || !selectedRouteId || !selectedRouteExists;
  const targetRouteId = needsRouteChange ? routes[0].routeId : selectedRouteId;

  if (needsRouteChange) {
    setState('activeRoute', targetRouteId);
    patchState({
      requestSearchValue: '',
      requestMethodFilterValue: '',
      requestStatusCodeFilterValue: '',
      requestFailedOnly: false
    });
  }

  if (!options.keepRequestRows || needsRouteChange) {
    await loadRequestsForRoute(getState('searchAllRoutes') ? null : targetRouteId);
  }

  const routeRequests = getState('requestRows');
  const routeSessions = sessionsForActiveRoute();
  const hasSelectedRequest = preserveSelection
    && selectedSessionId
    && (routeRequests.some(r => r.sessionId === selectedSessionId && Number(r.exchangeIndex || 0) === selectedExchangeIndex)
      || (getState('unlistedExchangeKey') === activeExchangeKey() && routeSessions.some(s => s.sessionId === selectedSessionId)));
  let autoSelected = false;
  if (routeRequests.length) {
    if (!hasSelectedRequest) {
      patchState({
        activeSession: routeRequests[0].sessionId,
        activeExchangeIndex: Number(routeRequests[0].exchangeIndex || 0)
      });
      autoSelected = true;
    }
  } else if (!preserveSelection || !selectedSessionId || !routeSessions.some(s => s.sessionId === selectedSessionId)) {
    patchState({
      activeSession: routeSessions[0] ? routeSessions[0].sessionId : null,
      activeExchangeIndex: 0
    });
    autoSelected = true;
  }

  await renderApp({
    detail: refreshDetail || autoSelected || !getState('activeSession')
  });
}

async function loadRequestsForRoute(routeId) {
  // Relative presets are resolved once here, so every page of this result uses the same window.
  const range = resolveTimeRange(getState('requestTimeRange'));
  setState('requestResolvedRange', range);
  const params = buildRequestQueryParams({
    routeId,
    limit: getState('requestPageSize') || 50,
    ...activeRequestFilters(),
    range
  });
  const facetsParams = buildRequestQueryParams({ routeId, range });

  const [requestsData, facetsData] = await Promise.all([
    fetchJson('/api/requests?' + params),
    fetchJson('/api/request-facets?' + facetsParams)
  ]);

  patchState({
    requestCurrentCursor: null,
    requestNextCursor: requestsData.nextCursor || null,
    requestHasMore: Boolean(requestsData.hasMore),
    requestCursorStack: [],
    requestRows: Array.isArray(requestsData.requests) ? requestsData.requests : [],
    requestFacets: facetsData || null
  });
}

function showRequestTableSkeleton() {
  const container = document.getElementById('request-table');
  if (!container) return;
  container.replaceChildren(buildSkeleton('table', Number(getState('requestPageSize')) > 10 ? 6 : 4));
}

async function loadRequestsPage(routeId, cursor, resetStack) {
  showRequestTableSkeleton();
  const params = buildRequestQueryParams({
    routeId,
    limit: getState('requestPageSize') || 50,
    cursor,
    ...activeRequestFilters(),
    range: getState('requestResolvedRange')
  });

  let requestsData;
  try {
    requestsData = await fetchJson('/api/requests?' + params);
  } catch (error) {
    const container = document.getElementById('request-table');
    if (container) {
      const reason = error && error.message ? error.message : 'Unexpected error';
      container.replaceChildren(buildErrorState(
        `Could not load requests: ${reason}`,
        'Retry',
        () => loadRequestsPage(routeId, cursor, resetStack)
      ));
    }
    throw error;
  }

  if (resetStack) {
    patchState({ requestCursorStack: [] });
  }
  patchState({
    requestCurrentCursor: cursor || null,
    requestNextCursor: requestsData.nextCursor || null,
    requestHasMore: Boolean(requestsData.hasMore),
    requestRows: Array.isArray(requestsData.requests) ? requestsData.requests : []
  });
}

async function toggleSearchAllRoutes(checked) {
  setState('searchAllRoutes', checked);
  const routeId = checked ? null : getState('activeRoute');
  if (checked || routeId) {
    await loadRequestsForRoute(routeId);
  }
  await renderApp({ detail: false });
}

function sessionsForActiveRoute() {
  const sessions = getState('allSessions');
  const selectedRouteId = getState('activeRoute');
  return sessions
    .filter(session => (session.routeId || 'default') === selectedRouteId)
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
}

/** True once any route is configured or any session was captured (imported sessions count too). */
function hasAnyRoute() {
  const config = getState('proxyConfig');
  const configured = config && Array.isArray(config.routes) ? config.routes.length : 0;
  return configured > 0 || (getState('allSessions') || []).length > 0;
}

function requestRowsForActiveRoute() {
  return getState('requestRows');
}

/** The route scope select: All routes, or one route. It replaces the old "Search all routes" checkbox. */
function buildRouteScopeField() {
  return buildToolbarSelectField('request-route-scope', 'Route', buildRouteScopeOptions(), 'Show requests from');
}

/** Shown above an empty list, where the toolbar is not, so the scope can still be widened. */
function buildRouteScopeRow() {
  const row = document.createElement('div');
  row.className = 'request-scope-row';
  row.appendChild(buildRouteScopeField());
  return row;
}

function buildToolbarSelectField(id, labelText, options, titleText) {
  const field = document.createElement('label');
  field.className = 'toolbar-field';
  field.setAttribute('for', id);
  field.title = titleText;

  const caption = document.createElement('span');
  caption.className = 'toolbar-field-label';
  caption.textContent = labelText;

  const select = buildSelectElement(id, options);
  select.setAttribute('aria-label', titleText);
  select.title = titleText;

  field.append(caption, select);
  return field;
}

const REQUEST_TIME_RANGE_STORAGE_KEY = 'tcpmon-request-time-range';
const REQUEST_TIME_RANGE_PRESETS = [
  { value: '15m', label: 'Last 15 min', minutes: 15 },
  { value: '1h', label: 'Last hour', minutes: 60 },
  { value: '24h', label: 'Last 24 h', minutes: 24 * 60 },
  { value: 'all', label: 'All time', minutes: null },
  { value: 'custom', label: 'Custom…', minutes: null }
];

/** Query string for /api/requests and /api/request-facets. Empty values are left out. */
const FILTER_QUERY_KEYS = ['method', 'status', 'host', 'failed'];
const FILTER_TOKEN_PATTERN = /^([a-z]+):(\S+)$/i;

/** Normalized value for a recognized `key:value` token, or null when the token is plain text. */
function normalizeFilterToken(key, value) {
  if (key === 'method') return /^[a-z]+$/i.test(value) ? value.toUpperCase() : null;
  if (key === 'status') {
    if (/^[1-5]\d\d$/.test(value)) return value;
    return /^[1-5]xx$/i.test(value) ? value.toLowerCase() : null;
  }
  if (key === 'host') return value;
  if (key === 'failed') {
    if (/^(true|yes|1)$/i.test(value)) return true;
    return /^(false|no|0)$/i.test(value) ? false : null;
  }
  return null;
}

/**
 * Reads the search box: `method:POST`, `status:404` or `status:5xx`, `host:api` and `failed:true` become
 * filters (the last one of a key wins); anything else, including unknown keys, stays as free text in `q`.
 */
function parseFilterQuery(text) {
  const result = { method: null, status: null, host: null, failed: null, q: '', tokens: [] };
  const words = [];
  for (const word of String(text || '').trim().split(/\s+/).filter(Boolean)) {
    const match = FILTER_TOKEN_PATTERN.exec(word);
    const key = match ? match[1].toLowerCase() : null;
    const value = key && FILTER_QUERY_KEYS.includes(key) ? normalizeFilterToken(key, match[2]) : null;
    if (value === null) {
      words.push(word);
      continue;
    }
    result[key] = value;
    result.tokens = result.tokens.filter(token => token.key !== key);
    result.tokens.push({ key, value, raw: word });
  }
  result.q = words.join(' ');
  return result;
}

/** Removes every token of `key` from the search text, keeping the rest as typed. */
function removeFilterToken(text, key) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).filter(word => {
    const match = FILTER_TOKEN_PATTERN.exec(word);
    return !(match && match[1].toLowerCase() === key && normalizeFilterToken(key, match[2]) !== null);
  }).join(' ');
}

/** Replaces the `key` token in the search text (or appends it), e.g. from "Filter by host". */
function setFilterToken(text, key, value) {
  const rest = removeFilterToken(text, key);
  return [rest, `${key}:${value}`].filter(Boolean).join(' ');
}

/** Filters for /api/requests: search tokens win over the toolbar's method, status and Failed controls. */
function activeRequestFilters() {
  const parsed = parseFilterQuery(getState('requestSearchValue'));
  return {
    method: parsed.method || getState('requestMethodFilterValue'),
    statusCode: parsed.status || getState('requestStatusCodeFilterValue'),
    host: parsed.host,
    failed: parsed.failed === null ? Boolean(getState('requestFailedOnly')) : parsed.failed,
    q: parsed.q
  };
}

function buildRequestQueryParams({ routeId, limit, cursor, method, statusCode, host, q, range, failed } = {}) {
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(limit));
  if (routeId) params.set('routeId', routeId);
  if (cursor) params.set('cursor', cursor);
  if (method) params.set('method', method);
  if (statusCode) params.set('statusCode', statusCode);
  if (host) params.set('host', host);
  const query = String(q || '').trim();
  if (query) params.set('q', query);
  if (range?.from) params.set('from', range.from);
  if (range?.to) params.set('to', range.to);
  if (failed) params.set('failed', 'true');
  return params;
}

function normalizeTimeRange(raw) {
  const preset = REQUEST_TIME_RANGE_PRESETS.some(option => option.value === raw?.preset) ? raw.preset : 'all';
  if (preset !== 'custom') return { preset, from: null, to: null };
  const validIso = value => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
  return { preset, from: validIso(raw.from), to: validIso(raw.to) };
}

/** Turns a preset into absolute ISO bounds; relative presets end at {@code now} and leave {@code to} open. */
function resolveTimeRange(range, now = Date.now()) {
  const normalized = normalizeTimeRange(range);
  if (normalized.preset === 'custom') return { from: normalized.from, to: normalized.to };
  const preset = REQUEST_TIME_RANGE_PRESETS.find(option => option.value === normalized.preset);
  if (!preset || preset.minutes == null) return { from: null, to: null };
  return { from: new Date(now - preset.minutes * 60_000).toISOString(), to: null };
}

function isTimeRangeActive(range = getState('requestTimeRange')) {
  return normalizeTimeRange(range).preset !== 'all';
}

function describeTimeRange(range = getState('requestTimeRange')) {
  const normalized = normalizeTimeRange(range);
  if (normalized.preset === 'all') return '';
  if (normalized.preset !== 'custom') {
    const label = REQUEST_TIME_RANGE_PRESETS.find(option => option.value === normalized.preset).label;
    return label.charAt(0).toLowerCase() + label.slice(1);
  }
  const format = iso => new Date(iso).toLocaleString();
  if (normalized.from && normalized.to) return `${format(normalized.from)} – ${format(normalized.to)}`;
  if (normalized.from) return `from ${format(normalized.from)}`;
  if (normalized.to) return `until ${format(normalized.to)}`;
  return 'custom';
}

function initializeRequestTimeRange() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(REQUEST_TIME_RANGE_STORAGE_KEY) || 'null');
  } catch (_) {
    stored = null;
  }
  setState('requestTimeRange', normalizeTimeRange(stored));
}

function setRequestTimeRange(range) {
  const normalized = normalizeTimeRange(range);
  setState('requestTimeRange', normalized);
  try {
    localStorage.setItem(REQUEST_TIME_RANGE_STORAGE_KEY, JSON.stringify(normalized));
  } catch (_) {
    // A browser that blocks storage still applies the range for this page load.
  }
}

/** Value for a datetime-local input (local time, minute precision). */
function toLocalInputValue(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInputValue(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function selectRequestTimeRangePreset(preset, now = Date.now()) {
  if (preset === 'custom') {
    const current = normalizeTimeRange(getState('requestTimeRange'));
    // Start the custom range from what is on screen, so switching to Custom does not change the rows.
    const seed = current.preset === 'custom' ? current : resolveTimeRange(current, now);
    setRequestTimeRange({
      preset: 'custom',
      from: seed.from || new Date(now - 60 * 60_000).toISOString(),
      to: seed.to || new Date(now).toISOString()
    });
    return;
  }
  setRequestTimeRange({ preset });
}

/** Clears every request filter, including the stored time range. Used by Clear filters. */
function resetRequestFilterState() {
  patchState({
    requestSearchValue: '',
    requestMethodFilterValue: '',
    requestStatusCodeFilterValue: '',
    requestFailedOnly: false
  });
  setRequestTimeRange({ preset: 'all' });
}

/** The inputs have minute precision, so "To" covers its whole minute (10:05 means up to 10:05:59.999). */
function updateCustomTimeRange(fromValue, toValue) {
  const toStart = fromLocalInputValue(toValue);
  const to = toStart ? new Date(Date.parse(toStart) + 59_999).toISOString() : null;
  setRequestTimeRange({ preset: 'custom', from: fromLocalInputValue(fromValue), to });
}

function renderTimeRangeOptions() {
  const current = normalizeTimeRange(getState('requestTimeRange')).preset;
  return REQUEST_TIME_RANGE_PRESETS.map(option => ({ value: option.value, label: option.label, selected: option.value === current }));
}

function buildToolbarDateTimeField(id, labelText, value, titleText) {
  const field = document.createElement('label');
  field.className = 'toolbar-field';
  field.setAttribute('for', id);
  field.title = titleText;
  const caption = document.createElement('span');
  caption.className = 'toolbar-field-label';
  caption.textContent = labelText;
  const input = document.createElement('input');
  input.id = id;
  input.type = 'datetime-local';
  input.value = value;
  input.setAttribute('aria-label', titleText);
  field.append(caption, input);
  return field;
}

function buildRequestToolbar(searchVal, hasActiveFilters) {
  const toolbar = document.createElement('div');
  toolbar.className = 'request-toolbar';
  toolbar.appendChild(buildRouteScopeField());

  const searchInput = document.createElement('input');
  searchInput.id = 'request-search';
  searchInput.type = 'search';
  searchInput.value = searchVal || '';
  // Short enough to stay readable when the toolbar wraps; the title carries the full syntax.
  searchInput.placeholder = 'Filter, e.g. status:5xx';
  searchInput.title = 'Free text matches the path or target host. Tokens: method:POST, status:404 or status:5xx, host:api, failed:true.';
  searchInput.setAttribute('aria-label', 'Filter requests');
  toolbar.appendChild(searchInput);

  toolbar.append(
    buildToolbarSelectField('request-method-filter', 'Method', renderMethodOptions(), 'Filter by HTTP method'),
    buildToolbarSelectField('request-status-code-filter', 'Status', renderStatusCodeOptions(), 'Filter by response status'),
    ...buildFailedFilterToggle(),
    buildToolbarSelectField('request-time-range', 'Time', renderTimeRangeOptions(), 'Filter by request start time')
  );
  const timeRange = normalizeTimeRange(getState('requestTimeRange'));
  if (timeRange.preset === 'custom') {
    toolbar.append(
      buildToolbarDateTimeField('request-time-from', 'From', toLocalInputValue(timeRange.from), 'Requests started at or after'),
      buildToolbarDateTimeField('request-time-to', 'To', toLocalInputValue(timeRange.to), 'Requests started at or before')
    );
  }
  if (hasActiveFilters) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'utility';
    clearBtn.textContent = 'Clear filters';
    clearBtn.dataset.action = 'clear-request-filters';
    toolbar.appendChild(clearBtn);
  }
  if ((getState('compareSelection') || []).length) {
    toolbar.appendChild(buildCompareButton());
  }
  toolbar.appendChild(buildTableOptionsMenu());
  const chips = buildFilterChips(searchVal);
  if (chips) toolbar.appendChild(chips);
  return toolbar;
}

const FILTER_CHIP_LABELS = { method: 'Method', status: 'Status', host: 'Host', failed: 'Failed' };

/** One removable chip per filter token in the search text, under the toolbar. */
function buildFilterChips(searchText = getState('requestSearchValue')) {
  const { tokens } = parseFilterQuery(searchText);
  if (!tokens.length) return null;
  const list = document.createElement('ul');
  list.className = 'filter-chips';
  list.setAttribute('aria-label', 'Filters from the search');
  for (const token of tokens) {
    const item = document.createElement('li');
    item.className = 'filter-chip';
    item.dataset.filterKey = token.key;
    const label = document.createElement('span');
    label.className = 'filter-chip-label';
    label.textContent = `${FILTER_CHIP_LABELS[token.key]}: ${token.value === true ? 'yes' : token.value === false ? 'no' : token.value}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'filter-chip-remove';
    remove.dataset.action = 'remove-filter-chip';
    remove.dataset.filterKey = token.key;
    remove.setAttribute('aria-label', `Remove ${FILTER_CHIP_LABELS[token.key].toLowerCase()} filter`);
    remove.textContent = '\u00d7';
    item.append(label, remove);
    list.appendChild(item);
  }
  return list;
}

/** Drops a chip's token from the search text and reloads the list with what is left. */
async function removeFilterChip(key) {
  const text = removeFilterToken(getState('requestSearchValue'), key);
  setState('requestSearchValue', text);
  const input = document.getElementById('request-search');
  if (input) input.value = text;
  await reloadRequestList();
}

/**
 * "Failed" quick filter: connections that failed (TLS, connect, target or client error) and never
 * got a response. Shown once the scope has any, or while it is on, with the count from the facets.
 */
function buildFailedFilterToggle() {
  const active = Boolean(getState('requestFailedOnly'));
  const failedCount = Number((getState('requestFacets') || {}).failedCount || 0);
  if (!active && failedCount === 0) return [];
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'request-failed-filter';
  button.className = `utility failed-filter-toggle${active ? ' is-on' : ''}`;
  button.dataset.action = 'toggle-failed-filter';
  button.setAttribute('aria-pressed', String(active));
  button.title = 'Show only connections that failed before getting a response';
  const label = document.createElement('span');
  label.className = 'failed-filter-label';
  label.textContent = 'Failed';
  const count = document.createElement('span');
  count.className = 'failed-filter-count';
  count.textContent = String(failedCount);
  button.append(label, count);
  return [button];
}

async function toggleFailedFilter() {
  setState('requestFailedOnly', !getState('requestFailedOnly'));
  const activeRoute = getState('activeRoute');
  const searchAllRoutes = getState('searchAllRoutes');
  if (!activeRoute && !searchAllRoutes) return;
  await loadRequestsForRoute(searchAllRoutes ? null : activeRoute);
  renderRequestTable();
  document.getElementById('request-failed-filter')?.focus();
}

/** Settings people change rarely live behind one button, so the filter bar stays on one line. */
function buildTableOptionsMenu() {
  const menu = document.createElement('details');
  menu.className = 'payload-actions-menu table-options-menu';
  if (getState('tableOptionsOpen')) {
    menu.open = true;
    menu.setAttribute('open', '');
  }

  const summary = document.createElement('summary');
  summary.className = 'utility payload-actions-menu-trigger table-options-trigger';
  setButtonContent(summary, 'Table options', 'settings');

  const panel = document.createElement('div');
  panel.className = 'payload-actions-menu-items table-options-panel';
  panel.append(
    buildToolbarSelectField('request-page-size', 'Rows', renderPageSizeOptions(), 'Requests per page'),
    buildToolbarSelectField('request-density', 'Density', renderDensityOptions(), 'Table row density')
  );
  if (requestRowsForActiveRoute().length) {
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'payload-menu-item';
    exportBtn.dataset.action = 'export-filtered-har';
    exportBtn.title = 'Export every request that matches the current filters, across all pages';
    setButtonContent(exportBtn, 'Export filtered as HAR', 'download');
    panel.appendChild(exportBtn);
  }
  menu.append(summary, panel);
  return menu;
}

const REQUEST_TABLE_CONTROL_IDS = new Set([
  'request-route-scope',
  'request-method-filter',
  'request-status-code-filter',
  'request-failed-filter',
  'request-time-range',
  'request-time-from',
  'request-time-to',
  'request-page-size',
  'request-density'
]);

function captureRequestTableFocus() {
  const focused = document.activeElement;
  if (!focused) return null;
  if (focused.id === 'request-search') {
    return { type: 'search', caret: focused.selectionStart };
  }
  if (focused.id && REQUEST_TABLE_CONTROL_IDS.has(focused.id)) {
    return { type: 'id', id: focused.id };
  }
  if (focused.dataset?.action === 'sort-requests' && focused.dataset.sortKey) {
    return { type: 'sort', sortKey: focused.dataset.sortKey };
  }
  if (focused.dataset?.action === 'change-request-page' && focused.dataset.delta != null) {
    return { type: 'pager', delta: String(focused.dataset.delta) };
  }
  return null;
}

function restoreRequestTableFocus(snapshot) {
  if (!snapshot) return;
  if (snapshot.type === 'search') {
    restoreRequestSearchFocus(true, snapshot.caret);
    return;
  }
  const container = document.getElementById('request-table');
  if (snapshot.type === 'id') {
    const el = container?.querySelector(`#${snapshot.id}`) || document.getElementById(snapshot.id);
    if (el && typeof el.focus === 'function') el.focus();
    return;
  }
  if (!container) return;
  if (snapshot.type === 'sort') {
    const btn = Array.from(container.querySelectorAll('.sort-header-btn'))
      .find(el => el.dataset.sortKey === snapshot.sortKey);
    if (btn && typeof btn.focus === 'function') btn.focus();
    return;
  }
  if (snapshot.type === 'pager') {
    const pagerButtons = Array.from(container.querySelectorAll('[data-action="change-request-page"]'));
    const primary = pagerButtons.find(el => String(el.dataset.delta) === snapshot.delta);
    if (primary && !primary.disabled && typeof primary.focus === 'function') {
      primary.focus();
      return;
    }
    const fallbackDelta = snapshot.delta === '1' ? '-1' : '1';
    const fallback = pagerButtons.find(el => String(el.dataset.delta) === fallbackDelta);
    if (fallback && !fallback.disabled && typeof fallback.focus === 'function') {
      fallback.focus();
    }
  }
}

/** Re-rendering replaces the search input, so carry focus and caret over to the new one. */
function restoreRequestSearchFocus(hadFocus, caret) {
  if (!hadFocus) return;
  const input = document.getElementById('request-search');
  if (!input || typeof input.focus !== 'function') return;
  input.focus();
  if (typeof input.setSelectionRange === 'function' && caret != null) {
    input.setSelectionRange(caret, caret);
  }
}

function renderRequestTable() {
  const requestRows = requestRowsForActiveRoute();
  const container = document.getElementById('request-table');
  const searchVal = getState('requestSearchValue');
  const methodVal = getState('requestMethodFilterValue');
  const statusVal = getState('requestStatusCodeFilterValue');
  const hasActiveFilters = Boolean(searchVal || methodVal || statusVal || getState('requestFailedOnly') || isTimeRangeActive());
  const searchAllRoutes = getState('searchAllRoutes');
  const focusSnapshot = captureRequestTableFocus();

  if (!requestRows.length) {
    const facets = getState('requestFacets');
    const total = facets ? Number(facets.totalRequests || 0) : 0;
    if (total > 0 || hasActiveFilters) {
      // Filters are what produced the empty result, so keep them on screen to adjust.
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'utility';
      clearBtn.textContent = 'Clear filters';
      clearBtn.dataset.action = 'clear-request-filters';
      const filterSummary = activeFilterSummary();
      const card = document.createElement('section');
      card.className = 'table-card';
      card.append(
        buildRequestToolbar(searchVal, hasActiveFilters),
        buildEmptyState(
          filterSummary ? `No requests match ${filterSummary}.` : 'No requests match the current filters.',
          'Broaden the search, or use Clear filters above.',
          // The toolbar already carries Clear filters whenever a filter is active.
          hasActiveFilters ? undefined : clearBtn
        )
      );
      container.replaceChildren(buildLiveCaptureSlot(), card);
      restoreRequestTableFocus(focusSnapshot);
      return;
    }
    let emptyContent;
    if (!hasAnyRoute() || (!searchAllRoutes && !getState('activeRoute'))) {
      const addRouteBtn = document.createElement('button');
      addRouteBtn.type = 'button';
      addRouteBtn.className = 'primary';
      addRouteBtn.dataset.action = 'open-add-route';
      addRouteBtn.textContent = 'Add route';
      emptyContent = buildEmptyState(
        'No proxy routes configured yet',
        'Add a route to start intercepting and inspecting TCP/TLS traffic.',
        addRouteBtn
      );
      container.replaceChildren(emptyContent);
      return;
    }
    const newRequestBtn = document.createElement('button');
    newRequestBtn.type = 'button';
    newRequestBtn.className = 'primary';
    newRequestBtn.dataset.action = 'open-request-builder';
    newRequestBtn.textContent = 'New request';
    if (searchAllRoutes) {
      emptyContent = buildEmptyState(
        'No traffic captured on any route yet.',
        'Send a request through one of your routes or open Request Builder to capture traffic.',
        newRequestBtn
      );
    } else {
      const routeId = getState('activeRoute');
      const listener = routeEndpointLabel(routeId, 'listener');
      emptyContent = buildEmptyState(
        routeId ? `No traffic captured on ${routeId} yet` : 'No traffic captured for this route yet',
        listener
          ? `Send a request to ${listener} or open Request Builder to capture traffic.`
          : 'Send a request through this route or open Request Builder to capture traffic.',
        newRequestBtn
      );
    }
    container.replaceChildren(buildRouteScopeRow(), buildLiveCaptureSlot(), emptyContent);
    return;
  }
  const card = document.createElement('section');
  card.className = 'table-card';
  card.appendChild(buildRequestToolbar(searchVal, hasActiveFilters));
  card.appendChild(renderRequestTableContent(requestRows, searchAllRoutes));
  container.replaceChildren(buildLiveCaptureSlot(), card);
  restoreRequestTableFocus(focusSnapshot);
}

/** When a filter hides the selected exchange, the detail pane must not keep showing it. */
function clearSelectionIfFilteredOut() {
  const activeSession = getState('activeSession');
  if (!activeSession) return false;
  const activeExchangeIndex = Number(getState('activeExchangeIndex') || 0);
  const stillVisible = requestRowsForActiveRoute().some(row =>
    row.sessionId === activeSession && Number(row.exchangeIndex || 0) === activeExchangeIndex);
  if (stillVisible) return false;
  patchState({ activeSession: null, activeExchangeIndex: 0 });
  document.getElementById('exchange-header')?.replaceChildren();
  document.getElementById('exchange-notes')?.replaceChildren();
  const hint = requestRowsForActiveRoute().length
    ? 'Pick a request from the filtered list, or clear the filters to bring it back.'
    : 'Clear the filters to bring it back.';
  renderDetailEmpty('The selected request is hidden by the current filters.', hint);
  return true;
}

function buildSelectElement(id, options) {
  const select = document.createElement('select');
  select.id = id;
  for (const option of options) {
    const optionEl = document.createElement('option');
    optionEl.value = option.value;
    optionEl.textContent = option.label;
    optionEl.selected = option.selected;
    select.appendChild(optionEl);
  }
  return select;
}

function renderRequestTableContent(requestRows, showRoute = false) {
  const hasMore = getState('requestHasMore');
  const cursorStack = getState('requestCursorStack');
  const hasPrev = cursorStack.length > 0;
  const facets = getState('requestFacets') || {};
  const totalRequests = facets.totalRequests != null ? Number(facets.totalRequests) : null;
  const pageSize = getState('requestPageSize') || 50;
  const rangeStart = cursorStack.length * pageSize + 1;
  const rangeEnd = rangeStart + requestRows.length - 1;
  const activeSession = getState('activeSession');
  const activeExchangeIndex = getState('activeExchangeIndex');
  const fragment = document.createDocumentFragment();
  const scroller = document.createElement('div');
  scroller.className = 'request-table-scroll';
  scroller.appendChild(buildRequestTableElement(requestRows, activeSession, activeExchangeIndex, showRoute, {
    sortKey: getState('requestSortKey'),
    sortDirection: getState('requestSortDirection'),
    density: getState('tableDensity'),
    newRowKeys: takeNewRequestRowKeys(requestRows, currentRequestListScopeKey())
  }));
  fragment.appendChild(scroller);
  fragment.appendChild(buildRequestTableFooter(rangeStart, rangeEnd, totalRequests, hasPrev, hasMore));
  return fragment;
}

function renderMethodOptions() {
  const requestMethodFilterValue = getState('requestMethodFilterValue');
  const facets = getState('requestFacets') || {};
  const methods = facets.methods || [];
  return [{ value: '', label: 'All methods', selected: requestMethodFilterValue === '' }]
    .concat(methods.map(method => ({
      value: method,
      label: method,
      selected: method === requestMethodFilterValue
    })));
}

function renderDensityOptions() {
  const current = getState('tableDensity') === 'comfortable' ? 'comfortable' : 'compact';
  return [
    { value: 'comfortable', label: 'Comfortable', selected: current === 'comfortable' },
    { value: 'compact', label: 'Compact', selected: current === 'compact' }
  ];
}

function toggleRequestSort(sortKey) {
  if (!REQUEST_SORT_ACCESSORS[sortKey]) return;
  const currentKey = getState('requestSortKey');
  const currentDirection = getState('requestSortDirection');
  if (currentKey === sortKey && currentDirection === 'desc') {
    patchState({ requestSortDirection: 'asc' });
  } else if (currentKey === sortKey && currentDirection === 'asc') {
    patchState({ requestSortKey: null, requestSortDirection: 'desc' });
  } else {
    patchState({ requestSortKey: sortKey, requestSortDirection: 'desc' });
  }
  renderRequestTable();
}

const TABLE_DENSITY_STORAGE_KEY = 'tcpmon-table-density';

function initializeTableDensity() {
  let stored = null;
  try {
    stored = localStorage.getItem(TABLE_DENSITY_STORAGE_KEY);
  } catch (_) {
    stored = null;
  }
  // Compact is the default: the list is for scanning traffic. Comfortable stays a saved choice.
  setState('tableDensity', stored === 'comfortable' ? 'comfortable' : 'compact');
}

function setTableDensity(density) {
  const next = density === 'comfortable' ? 'comfortable' : 'compact';
  setState('tableDensity', next);
  try {
    localStorage.setItem(TABLE_DENSITY_STORAGE_KEY, next);
  } catch (_) {
    // A browser that blocks storage still applies the density for this page load.
  }
  renderRequestTable();
}

function renderPageSizeOptions() {
  const current = getState('requestPageSize') || 50;
  return [10, 25, 50, 100].map(n => ({ value: String(n), label: `${n} / page`, selected: n === current }));
}

function renderStatusCodeOptions() {
  const requestStatusCodeFilterValue = getState('requestStatusCodeFilterValue');
  const facets = getState('requestFacets') || {};
  const codes = facets.statusCodes || [];
  return [{ value: '', label: 'All statuses', selected: requestStatusCodeFilterValue === '' }]
    .concat(codes.map(code => ({
      value: code,
      label: code,
      selected: code === requestStatusCodeFilterValue
    })));
}

async function resetRequestPageAndRender() {
  const pageSizeEl = document.getElementById('request-page-size');
  patchState({
    requestSearchValue: document.getElementById('request-search')?.value ?? getState('requestSearchValue'),
    requestMethodFilterValue: document.getElementById('request-method-filter')?.value ?? getState('requestMethodFilterValue'),
    requestStatusCodeFilterValue: document.getElementById('request-status-code-filter')?.value ?? getState('requestStatusCodeFilterValue'),
    requestPageSize: pageSizeEl ? Number(pageSizeEl.value) : getState('requestPageSize')
  });
  await reloadRequestList();
}

/** Reloads the first page with the filters already in state; the toolbar re-renders from that state. */
async function reloadRequestList() {
  const activeRoute = getState('activeRoute');
  const searchAllRoutes = getState('searchAllRoutes');
  if (!activeRoute && !searchAllRoutes) return;
  await loadRequestsForRoute(searchAllRoutes ? null : activeRoute);
  renderRequestTable();
  clearSelectionIfFilteredOut();
}

function debounceRequestSearch() {
  patchState({
    requestSearchValue: document.getElementById('request-search')?.value ?? getState('requestSearchValue')
  });
  const timer = getState('requestSearchDebounceTimer');
  if (timer) clearTimeout(timer);
  setState('requestSearchDebounceTimer', setTimeout(async () => {
    setState('requestSearchDebounceTimer', null);
    const activeRoute = getState('activeRoute');
    const searchAllRoutes = getState('searchAllRoutes');
    if (!activeRoute && !searchAllRoutes) return;
    await loadRequestsForRoute(searchAllRoutes ? null : activeRoute);
    renderRequestTable();
    clearSelectionIfFilteredOut();
  }, 300));
}

async function changeRequestPage(delta) {
  const activeRouteId = getState('activeRoute');
  const searchAllRoutes = getState('searchAllRoutes');
  if (!activeRouteId && !searchAllRoutes) return;
  const effectiveRouteId = searchAllRoutes ? null : activeRouteId;
  if (delta > 0) {
    const nextCursor = getState('requestNextCursor');
    if (!nextCursor) return;
    const currentCursor = getState('requestCurrentCursor');
    setState('requestCursorStack', [...getState('requestCursorStack'), currentCursor]);
    await loadRequestsPage(effectiveRouteId, nextCursor, false);
  } else {
    const stack = [...getState('requestCursorStack')];
    if (!stack.length) return;
    const prevCursor = stack.pop();
    setState('requestCursorStack', stack);
    await loadRequestsPage(effectiveRouteId, prevCursor, false);
  }
  renderRequestTable();
}

const REQUEST_SORT_ACCESSORS = {
  route: row => String(row.routeId || ''),
  method: row => String(row.requestMethod || ''),
  path: row => String(row.requestPath || ''),
  response: row => Number(row.responseStatusCode) || 0,
  duration: row => (row.durationMs == null ? -1 : Number(row.durationMs)),
  size: row => Number(row.responseSizeBytes || 0),
  client: row => String(row.clientAddress || ''),
  started: row => String(row.startedAt || '')
};

const REQUEST_TABLE_COLUMNS = [
  ['route', 'Route'],
  ['method', 'Method'],
  ['path', 'Path'],
  ['response', 'Response'],
  ['duration', 'Duration'],
  ['size', 'Size'],
  ['client', 'Client'],
  ['started', 'Started']
];

/**
 * Sorts the rows of the current page. The sort is stable: rows that compare
 * equal keep the order the server sent.
 */
function sortRequestRows(rows, sortKey, sortDirection) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const accessor = REQUEST_SORT_ACCESSORS[sortKey];
  if (!accessor) return list;
  const factor = sortDirection === 'asc' ? 1 : -1;
  return list
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const a = accessor(left.row);
      const b = accessor(right.row);
      if (a < b) return -factor;
      if (a > b) return factor;
      return left.index - right.index;
    })
    .map(entry => entry.row);
}

function buildRequestSortHeader(key, label, sortKey, sortDirection) {
  const th = document.createElement('th');
  th.dataset.sortKey = key;
  th.className = 'sortable-header';
  const isActive = key === sortKey;
  th.setAttribute('aria-sort', isActive ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
  if (isActive) th.classList.add('is-sorted');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sort-header-btn';
  button.dataset.action = 'sort-requests';
  button.dataset.sortKey = key;
  button.title = `Sort by ${label}`;
  button.setAttribute('aria-label', `Sort by ${label}`);

  const text = document.createElement('span');
  text.textContent = label;
  button.appendChild(text);
  if (isActive) {
    button.appendChild(buildIcon(sortDirection === 'asc' ? 'chevron-up' : 'chevron-down'));
  }
  th.appendChild(button);
  return th;
}

function buildRequestTableElement(pageItems, activeSession, activeExchangeIndex, showRoute = false, viewOptions = {}) {
  const sortKey = viewOptions.sortKey || null;
  const sortDirection = viewOptions.sortDirection === 'asc' ? 'asc' : 'desc';
  const density = viewOptions.density === 'compact' ? 'compact' : 'comfortable';
  const newRowKeys = viewOptions.newRowKeys && typeof viewOptions.newRowKeys.has === 'function'
    ? viewOptions.newRowKeys
    : new Set();

  const table = document.createElement('table');
  table.className = 'request-table' + (density === 'compact' ? ' request-table-compact' : '');
  table.dataset.density = density;

  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');
  const columns = showRoute
    ? REQUEST_TABLE_COLUMNS
    : REQUEST_TABLE_COLUMNS.filter(column => column[0] !== 'route');
  for (const [key, label] of columns) {
    const th = buildRequestSortHeader(key, label, sortKey, sortDirection);
    th.dataset.column = key;
    headerRow.appendChild(th);
  }
  thead.appendChild(headerRow);

  const tbody = document.createElement('tbody');
  const sortedRequests = sortRequestRows(pageItems, sortKey, sortDirection);
  const activeRowIndex = sortedRequests.findIndex(request =>
    request.sessionId === activeSession && Number(request.exchangeIndex || 0) === activeExchangeIndex
  );
  const tabbableIndex = activeRowIndex >= 0 ? activeRowIndex : 0;
  const latencyStats = computeLatencyPageStats(sortedRequests);

  for (let i = 0; i < sortedRequests.length; i += 1) {
    const request = sortedRequests[i];
    const row = document.createElement('tr');
    const exchangeIndex = Number(request.exchangeIndex || 0);
    const isActive = request.sessionId === activeSession && exchangeIndex === activeExchangeIndex;
    const isCompared = isInCompareSelection(request.sessionId, exchangeIndex);
    const isNew = newRowKeys.has(`${request.sessionId}:${exchangeIndex}`);
    row.className = `session-entry${isActive ? ' active' : ''}${isCompared ? ' compare-selected' : ''}${isNew ? ' is-new' : ''}`;
    row.dataset.action = 'select-session';
    row.dataset.sessionId = request.sessionId;
    row.dataset.exchangeIndex = String(exchangeIndex);
    row.dataset.routeId = request.routeId || '';
    row.tabIndex = i === tabbableIndex ? 0 : -1;
    if (isActive) {
      row.setAttribute('aria-current', 'true');
    }
    if (isCompared) {
      row.setAttribute('aria-selected', 'true');
    }

    if (showRoute) {
      row.appendChild(buildTextCell(request.routeId || '', 'mono'));
    }
    row.appendChild(buildMethodCell(request.requestMethod || ''));
    row.appendChild(buildPathCell(request));
    row.appendChild(buildStatusCell(request));
    row.appendChild(buildDurationCell(request.durationMs, request.heldMs, latencyTone(request, latencyStats)));
    row.appendChild(buildBytesCell(request.responseSizeBytes));
    row.appendChild(buildTextCell(request.clientAddress || '', 'mono'));
    row.appendChild(buildStartedCell(request.startedAt));
    // Column markers let the stylesheet drop low-value columns when the list pane is narrow.
    columns.forEach(([key], index) => {
      if (row.children[index]) row.children[index].dataset.column = key;
    });
    tbody.appendChild(row);
  }

  table.append(thead, tbody);
  return table;
}

function buildRequestTableFooter(rangeStart, rangeEnd, totalRequests, hasPrev, hasMore) {
  const footer = document.createElement('div');
  footer.className = 'table-footer';

  const summary = document.createElement('div');
  summary.className = 'muted';
  summary.textContent = totalRequests != null
    ? `Showing ${rangeStart}–${rangeEnd} of ${totalRequests} requests`
    : `Showing ${rangeStart}–${rangeEnd} requests`;

  const pager = document.createElement('div');
  pager.className = 'pager';
  pager.append(
    buildPagerButton('Previous', -1, !hasPrev),
    buildPagerButton('Next', 1, !hasMore)
  );

  footer.append(summary, pager);
  return footer;
}

function buildPagerButton(label, delta, disabled) {
  const button = document.createElement('button');
  button.className = 'secondary nav';
  button.textContent = label;
  button.disabled = disabled;
  button.dataset.action = 'change-request-page';
  button.dataset.delta = String(delta);
  return button;
}

function buildMutedSpan(text) {
  const span = document.createElement('span');
  span.className = 'muted';
  span.textContent = text;
  return span;
}

function buildTextCell(text, className = '') {
  const cell = document.createElement('td');
  if (className) {
    cell.className = className;
  }
  cell.textContent = text;
  return cell;
}

function methodBadgeClass(method) {
  switch ((method || '').toUpperCase()) {
    case 'GET':     return 'method-get';
    case 'POST':    return 'method-post';
    case 'PUT':     return 'method-put';
    case 'DELETE':  return 'method-delete';
    case 'PATCH':   return 'method-patch';
    case 'HEAD':    return 'method-head';
    case 'OPTIONS': return 'method-options';
    default:        return 'method-other';
  }
}

function buildMethodCell(method) {
  const cell = document.createElement('td');
  if (!method) return cell;
  const badge = document.createElement('span');
  badge.className = `method-badge ${methodBadgeClass(method)}`;
  badge.textContent = method;
  cell.appendChild(badge);
  return cell;
}

function buildPathCell(session) {
  const cell = document.createElement('td');
  cell.className = 'mono url-cell';
  cell.title = session.requestPath || session.sessionId || '';
  cell.textContent = session.requestPath || session.sessionId.slice(0, 8) + '\u2026';
  return cell;
}

/** Badge copy for `failureReason` on request rows (see the backend FailureReason enum). */
const FAILURE_REASON_LABELS = {
  TLS_INBOUND: { label: 'TLS failed', description: 'The TLS handshake with the client failed.' },
  TLS_OUTBOUND: { label: 'TLS failed', description: 'The TLS handshake with the target failed.' },
  CONNECT: { label: 'Connect failed', description: 'The proxy could not connect to the target.' },
  TARGET_ERROR: { label: 'Target error', description: 'The connection to the target failed before a response arrived.' },
  CLIENT_ERROR: { label: 'Client error', description: 'The client connection failed before a response arrived.' }
};

function buildStatusCell(request) {
  const cell = document.createElement('td');
  const value = String(request.responseStatusCode ?? '');
  const badge = document.createElement('span');
  if (value) {
    const first = value.charAt(0);
    const cls = first === '2' ? 'status-2xx' : first === '3' ? 'status-3xx' : first === '4' ? 'status-4xx' : first === '5' ? 'status-5xx' : 'status-other';
    badge.className = `status-badge ${cls}`;
    badge.textContent = value;
  } else if (FAILURE_REASON_LABELS[request.failureReason]) {
    const failure = FAILURE_REASON_LABELS[request.failureReason];
    badge.className = 'status-badge status-failed';
    badge.textContent = failure.label;
    badge.title = failure.description;
  } else if (request.live) {
    badge.className = 'status-badge status-pending';
    badge.textContent = 'Pending';
  } else if (request.durationMs == null && request.responseSizeBytes == null) {
    badge.className = 'status-badge status-no-response';
    badge.textContent = 'No response';
    if (typeof describeNoResponse === 'function') {
      const loaded = typeof getState === 'function' ? getState('lastLoadedSession') : null;
      const source = loaded && loaded.sessionId === request.sessionId ? loaded : request;
      badge.title = describeNoResponse(source);
    }
  } else {
    return cell;
  }
  cell.appendChild(badge);
  if (request.mocked) {
    const mockedBadge = document.createElement('span');
    mockedBadge.className = 'status-badge status-mocked';
    mockedBadge.textContent = 'Mocked';
    mockedBadge.title = "This response was served by the route's mock, not the target";
    cell.appendChild(mockedBadge);
  }
  if (request.captureTruncated && typeof buildCaptureTruncatedBadge === 'function') {
    cell.appendChild(buildCaptureTruncatedBadge());
  }
  if (request.websocket && typeof buildWebSocketBadge === 'function') {
    cell.appendChild(buildWebSocketBadge());
  }
  return cell;
}

/** Absolute time reads as a timeline; the relative age stays one hover away. */
function buildStartedCell(startedAt) {
  const cell = document.createElement('td');
  cell.className = 'started-cell';
  cell.textContent = formatClockTime(startedAt);
  const relative = formatTime(startedAt);
  if (relative) cell.title = relative;
  return cell;
}

/** `tone` comes from latencyTone (page outliers); without it the fixed thresholds apply. */
function buildDurationCell(ms, heldMs = null, tone = undefined) {
  const cell = document.createElement('td');
  const value = Number(ms);
  const span = document.createElement('span');
  if (ms == null || Number.isNaN(value)) {
    span.className = 'muted';
    span.textContent = '—';
  } else {
    span.className = tone === undefined ? latencyClass(value) : (LATENCY_TONE_CLASS[tone] || 'muted');
    span.textContent = formatDurationText(value);
  }
  cell.appendChild(span);
  const held = Number(heldMs);
  if (heldMs != null && !Number.isNaN(held) && held > 0) {
    const marker = document.createElement('span');
    marker.className = 'held-marker';
    const title = `Held by the proxy for ${formatDurationText(held)}. Not included in the duration.`;
    marker.title = title;
    marker.setAttribute('aria-label', title);
    marker.appendChild(buildIcon('pause'));
    cell.appendChild(marker);
  }
  return cell;
}

function buildBytesCell(bytes) {
  const cell = document.createElement('td');
  const span = document.createElement('span');
  if (bytes == null) {
    span.className = 'muted';
    span.textContent = '—';
  } else {
    const value = Number(bytes);
    if (Number.isNaN(value) || value === 0) {
      span.className = 'muted';
      span.textContent = '0 B';
    } else if (value < 1024) {
      span.textContent = `${value} B`;
    } else if (value < 1048576) {
      span.textContent = `${(value / 1024).toFixed(1)} KB`;
    } else {
      span.textContent = `${(value / 1048576).toFixed(1)} MB`;
    }
  }
  cell.appendChild(span);
  return cell;
}

async function selectSession(sessionId, exchangeIndex = 0) {
  patchState({
    activeSession: sessionId,
    activeExchangeIndex: Number(exchangeIndex || 0)
  });
  await renderApp({
    banner: false,
    detail: true
  });
}

function updateRequestTableRovingTabIndex(activeRow, container = document) {
  const rows = [...container.querySelectorAll('tr.session-entry')];
  if (!rows.length) return;
  const target = activeRow && rows.includes(activeRow)
    ? activeRow
    : rows.find(r => r.classList.contains('active')) || rows[0];
  for (const row of rows) {
    row.tabIndex = row === target ? 0 : -1;
  }
}

/** Mouse and keyboard selection both keep focus on the row, so ↑ and ↓ work right after a click. */
async function selectRequestRowAndKeepFocus(row) {
  const { sessionId, exchangeIndex, routeId } = row.dataset;
  await selectSessionRow(sessionId, exchangeIndex, routeId);
  // The table re-renders on selection, so find the row again before moving focus.
  const selector = `tr.session-entry[data-session-id="${sessionId}"][data-exchange-index="${exchangeIndex}"]`;
  const selected = document.querySelector(selector);
  if (selected) {
    updateRequestTableRovingTabIndex(selected);
    selected.focus();
    if (typeof selected.scrollIntoView === 'function') selected.scrollIntoView({ block: 'nearest' });
  }
}

/**
 * With All routes in scope, a row from any route opens in place: the route becomes the context for
 * route actions without narrowing the list. With one route in scope, rows only come from that route.
 */
async function selectSessionRow(sessionId, exchangeIndex, routeId) {
  if (routeId && getState('searchAllRoutes')) {
    setState('activeRoute', routeId);
  } else if (routeId && routeId !== getState('activeRoute')) {
    await selectRoute(routeId);
  }
  await selectSession(sessionId, exchangeIndex);
}
