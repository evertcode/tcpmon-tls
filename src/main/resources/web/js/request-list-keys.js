/**
 * Keyboard path through the request list: j/k (like ↑/↓) walk the rows, Enter moves focus into the
 * inspector, Esc brings it back to the selected row, and a row context menu (right-click, Shift+F10 or the
 * context-menu key) holds the per-request actions.
 */
const REQUEST_ROW_SELECTOR = 'tr.session-entry';
const REQUEST_LIST_STEP_KEYS = { j: 1, k: -1, ArrowDown: 1, ArrowUp: -1 };

let rowContextMenu = null;

function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = String(target.tagName).toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true;
}

function selectedRequestRowElement() {
  return document.querySelector(`${REQUEST_ROW_SELECTOR}.active`);
}

/**
 * Selects the row `delta` steps away from `fromRow`. Without a starting row it starts from the selected
 * row, or opens the first row when nothing is selected yet. Returns false when the list has no rows.
 */
function moveRequestRowSelection(delta, fromRow = null) {
  const rows = [...document.querySelectorAll(REQUEST_ROW_SELECTOR)];
  if (!rows.length) return false;
  const start = fromRow || selectedRequestRowElement();
  const next = start ? rows[rows.indexOf(start) + delta] : rows[0];
  if (next) selectRequestRowAndKeepFocus(next);
  return true;
}

/** The active inspector tab is the entry point, so ←/→ work right away; the tab panel is the fallback. */
function focusInspector() {
  const target = document.querySelector('#payloads [role="tab"][aria-selected="true"]')
    || document.querySelector('#inspector-tabpanel');
  if (!target) return false;
  target.focus();
  return true;
}

function focusSelectedRequestRow() {
  const row = selectedRequestRowElement() || document.querySelector(`${REQUEST_ROW_SELECTOR}[tabindex="0"]`);
  if (!row) return false;
  row.focus();
  if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  return true;
}

async function openRequestRowInInspector(row) {
  if (!row.classList.contains('active')) await selectRequestRowAndKeepFocus(row);
  focusInspector();
}

/**
 * Request list keys for the document keydown handler; returns true when the key was handled.
 * Modals, the palette and text fields are filtered out by the caller.
 */
function handleRequestListKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const row = event.target && typeof event.target.closest === 'function'
    ? event.target.closest(REQUEST_ROW_SELECTOR)
    : null;

  if (row && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
    event.preventDefault();
    openRowContextMenu(row);
    return true;
  }
  if (event.shiftKey) return false;

  const delta = REQUEST_LIST_STEP_KEYS[event.key];
  // ↑/↓ only act on a focused row; j/k also work from anywhere outside text fields.
  if (delta && (row || ((event.key === 'j' || event.key === 'k') && !isTypingTarget(event.target)))) {
    if (!moveRequestRowSelection(delta, row)) return false;
    event.preventDefault();
    return true;
  }
  if (row && event.key === 'Enter') {
    event.preventDefault();
    openRequestRowInInspector(row);
    return true;
  }
  if (event.key === 'Escape' && event.target && typeof event.target.closest === 'function'
    && event.target.closest('.workspace-detail')) {
    return focusSelectedRequestRow();
  }
  return false;
}

/** The loaded row data behind a table row, falling back to what the row element carries. */
function requestRowForElement(rowEl) {
  const { sessionId, exchangeIndex, routeId } = rowEl.dataset;
  const index = Number(exchangeIndex || 0);
  return requestRowsForActiveRoute().find(request =>
    request.sessionId === sessionId && Number(request.exchangeIndex || 0) === index)
    || { sessionId, exchangeIndex: index, routeId };
}

/** "api.example.com:443" → "api.example.com"; bracketed IPv6 keeps its address. */
function hostFromAddress(address) {
  const value = String(address || '').trim();
  if (!value) return '';
  const bracketed = /^\[([^\]]+)\]/.exec(value);
  if (bracketed) return bracketed[1];
  const colon = value.lastIndexOf(':');
  return colon > 0 && value.indexOf(':') === colon ? value.slice(0, colon) : value;
}

/** Filters the list by one value of a row (host, status or method), keeping the other filters. */
async function applyRequestFilterFromRow(filter, value) {
  const keys = {
    status: 'requestStatusCodeFilterValue',
    method: 'requestMethodFilterValue'
  };
  if (!value || (filter !== 'host' && !keys[filter])) return;
  if (filter === 'host') {
    // The host has no toolbar control, so it becomes a host: token (and a chip) in the search text.
    setState('requestSearchValue', setFilterToken(getState('requestSearchValue'), 'host', value));
  } else {
    patchState({ [keys[filter]]: String(value) });
  }
  await reloadRequestList();
}

/** Compares this row with the selected one (selected first, as A). */
async function compareRowWithSelected(request) {
  const selected = selectedRequestRowElement();
  if (!selected) return;
  setState('compareSelection', [
    compareItemFromRowElement(selected),
    compareItemFromRow(request)
  ]);
  await openCompareModal();
}

/** Selects the row first so actions that work on the loaded exchange (cURL, replay) use this one. */
async function runOnRequestRow(rowEl, action) {
  if (!rowEl.classList.contains('active')) await selectRequestRowAndKeepFocus(rowEl);
  await action();
}

/** Context menu entries for a request row: [id, label, enabled, run]. */
function rowContextMenuItems(rowEl, request) {
  const hasExchange = request.exchangeIndex != null && Boolean(request.requestMethod);
  const selected = selectedRequestRowElement();
  const canCompare = Boolean(selected) && selected !== rowEl && hasExchange;
  const host = hostFromAddress(request.targetAddress);
  const status = String(request.responseStatusCode || '');
  const method = String(request.requestMethod || '');
  return [
    ['copy-curl', 'Copy as cURL', hasExchange, () => runOnRequestRow(rowEl, () => copyCurlFromSession())],
    ['replay', 'Send via proxy', hasExchange, () => runOnRequestRow(rowEl, () => replayPayload(
      request.routeId, request.sessionId, Number(request.exchangeIndex || 0), 'listener'))],
    ['compare', 'Compare with selected', canCompare, () => compareRowWithSelected(request)],
    ['filter-host', host ? `Filter by host ${host}` : 'Filter by host', Boolean(host), () => applyRequestFilterFromRow('host', host)],
    ['filter-status', status ? `Filter by status ${status}` : 'Filter by status', Boolean(status), () => applyRequestFilterFromRow('status', status)],
    ['filter-method', method ? `Filter by method ${method}` : 'Filter by method', Boolean(method), () => applyRequestFilterFromRow('method', method)]
  ];
}

function buildRowContextMenu(rowEl) {
  const request = requestRowForElement(rowEl);
  const menu = document.createElement('div');
  menu.className = 'row-context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `Actions for ${[request.requestMethod, request.requestPath].filter(Boolean).join(' ') || 'request'}`);

  for (const [id, label, enabled, run] of rowContextMenuItems(rowEl, request)) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'payload-menu-item row-context-menu-item';
    item.setAttribute('role', 'menuitem');
    item.dataset.rowAction = id;
    item.textContent = label;
    item.tabIndex = -1;
    if (!enabled) {
      item.disabled = true;
      item.setAttribute('aria-disabled', 'true');
    }
    item.addEventListener('click', async () => {
      if (item.disabled) return;
      closeRowContextMenu({ restoreFocus: id !== 'compare' });
      await run();
    });
    menu.appendChild(item);
  }

  menu.addEventListener('keydown', event => handleRowContextMenuKey(event, menu));
  return menu;
}

function enabledRowMenuItems(menu) {
  return [...menu.querySelectorAll('.row-context-menu-item')].filter(item => !item.disabled);
}

function handleRowContextMenuKey(event, menu) {
  const items = enabledRowMenuItems(menu);
  const index = items.indexOf(event.target);
  let next = null;
  if (event.key === 'ArrowDown') next = items[(index + 1) % items.length];
  else if (event.key === 'ArrowUp') next = items[(index - 1 + items.length) % items.length];
  else if (event.key === 'Home') next = items[0];
  else if (event.key === 'End') next = items[items.length - 1];
  else if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
    closeRowContextMenu({ restoreFocus: true });
    return;
  } else {
    return;
  }
  event.preventDefault();
  if (typeof event.stopPropagation === 'function') event.stopPropagation();
  if (next) next.focus();
}

/** Opens at the pointer for right-click, or under the row's start for the keyboard. */
function openRowContextMenu(rowEl, point = null) {
  closeRowContextMenu();
  const root = document.getElementById('row-context-menu-root');
  const menu = buildRowContextMenu(rowEl);
  let x = point ? point.x : 0;
  let y = point ? point.y : 0;
  if (!point && typeof rowEl.getBoundingClientRect === 'function') {
    const rect = rowEl.getBoundingClientRect();
    x = rect.left + 16;
    y = rect.bottom;
  }
  menu.style.position = 'fixed';
  menu.style.left = `${Math.max(8, Math.round(x))}px`;
  menu.style.top = `${Math.max(8, Math.round(y))}px`;
  root.replaceChildren(menu);
  rowContextMenu = { menu, rowEl };
  keepRowContextMenuInViewport(menu);
  const first = enabledRowMenuItems(menu)[0];
  if (first) first.focus();
  return menu;
}

function keepRowContextMenuInViewport(menu) {
  if (typeof menu.getBoundingClientRect !== 'function' || typeof window.innerWidth !== 'number') return;
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth - 8) menu.style.left = `${Math.max(8, Math.round(window.innerWidth - rect.width - 8))}px`;
  if (rect.bottom > window.innerHeight - 8) menu.style.top = `${Math.max(8, Math.round(window.innerHeight - rect.height - 8))}px`;
}

function isRowContextMenuOpen() {
  return rowContextMenu !== null;
}

function closeRowContextMenu({ restoreFocus = false } = {}) {
  if (!rowContextMenu) return false;
  const { menu, rowEl } = rowContextMenu;
  rowContextMenu = null;
  menu.remove();
  if (restoreFocus) {
    // The table may have re-rendered since the menu opened, so look the row up again.
    const selector = `${REQUEST_ROW_SELECTOR}[data-session-id="${rowEl.dataset.sessionId}"][data-exchange-index="${rowEl.dataset.exchangeIndex}"]`;
    const current = document.querySelector(selector) || rowEl;
    current.focus();
  }
  return true;
}
