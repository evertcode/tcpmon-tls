/**
 * Compare two exchanges (for example an original request and its replay): select two rows with Cmd/Ctrl+click,
 * then open the comparison with `Compare (2)` or the command palette.
 */
const COMPARE_SELECTION_LIMIT = 2;
let compareModalOpenerEl = null;
let compareModalData = null;
let compareModalTab = 'request';

function compareItemKey(item) {
  return `${item.sessionId}:${Number(item.exchangeIndex || 0)}`;
}

function isInCompareSelection(sessionId, exchangeIndex, selection = getState('compareSelection')) {
  const key = compareItemKey({ sessionId, exchangeIndex });
  return (selection || []).some(item => compareItemKey(item) === key);
}

/** Adds or removes a row from the selection. A third row replaces the oldest one. */
function toggleCompareSelection(item) {
  const selection = [...(getState('compareSelection') || [])];
  const key = compareItemKey(item);
  const existing = selection.findIndex(entry => compareItemKey(entry) === key);
  if (existing >= 0) {
    selection.splice(existing, 1);
  } else {
    selection.push(item);
    while (selection.length > COMPARE_SELECTION_LIMIT) selection.shift();
  }
  setState('compareSelection', selection);
  return selection;
}

function clearCompareSelection() {
  setState('compareSelection', []);
}

/** Selection entry for a request row, keeping what the modal needs to label each side. */
function compareItemFromRow(row) {
  return {
    sessionId: row.sessionId,
    exchangeIndex: Number(row.exchangeIndex || 0),
    routeId: row.routeId || '',
    method: row.requestMethod || '',
    path: row.requestPath || '',
    status: row.responseStatusCode || '',
    startedAt: row.startedAt || null
  };
}

/** Selection entry for a clicked table row, using the loaded row data when it is still on the page. */
function compareItemFromRowElement(rowEl) {
  const { sessionId, exchangeIndex, routeId } = rowEl.dataset;
  const index = Number(exchangeIndex || 0);
  const row = requestRowsForActiveRoute().find(request =>
    request.sessionId === sessionId && Number(request.exchangeIndex || 0) === index);
  return compareItemFromRow(row || { sessionId, exchangeIndex: index, routeId });
}

/** Earlier exchange first, so A is the original and B the replay or later call. Unknown times keep click order. */
function orderCompareSelection(selection) {
  const time = item => (item.startedAt ? Date.parse(item.startedAt) : NaN);
  const [first, second] = selection;
  return time(first) > time(second) ? [second, first] : [first, second];
}

function describeCompareItem(item) {
  const request = [item.method, item.path].filter(Boolean).join(' ') || 'Request';
  const status = item.status ? ` → ${item.status}` : '';
  const time = item.startedAt ? ` · ${formatTime(item.startedAt)}` : '';
  return `${request}${status}${time}`;
}

function buildCompareButton(selection = getState('compareSelection') || []) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'utility';
  button.dataset.action = 'open-compare-modal';
  button.disabled = selection.length < COMPARE_SELECTION_LIMIT;
  button.title = selection.length < COMPARE_SELECTION_LIMIT
    ? 'Cmd/Ctrl+click one more request to compare'
    : 'Compare the two selected requests';
  button.textContent = `Compare (${selection.length})`;
  return button;
}

function buildCompareSideHeader(label, item, side) {
  const header = document.createElement('div');
  header.className = `compare-side compare-side-${side}`;
  const tag = document.createElement('span');
  tag.className = 'compare-side-tag';
  tag.textContent = label;
  const text = document.createElement('span');
  text.className = 'mono';
  text.textContent = describeCompareItem(item);
  header.append(tag, text);
  return header;
}

function buildCompareHeadersTable(headersA, headersB) {
  const rows = diffHeaders(headersA, headersB);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'muted compare-empty';
    empty.textContent = 'No headers in either exchange.';
    return empty;
  }
  const wrap = document.createElement('div');
  wrap.className = 'diff-wrap';
  const table = document.createElement('table');
  table.className = 'diff-table compare-headers-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.className = 'diff-header-row';
  headRow.append(buildDiffHeader('Header', 'diff-field-col'), buildDiffHeader('A'), buildDiffHeader('B'));
  thead.appendChild(headRow);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.className = `compare-header-${row.type}${row.type === 'equal' ? '' : ' diff-row-changed'}`;
    tr.dataset.diffType = row.type;
    const name = buildDiffLabelCell(row.name);
    const valueCell = value => {
      const td = document.createElement('td');
      const span = document.createElement('span');
      span.className = value == null ? 'muted' : 'mono diff-value';
      span.textContent = value == null ? '—' : value;
      td.appendChild(span);
      return td;
    };
    tr.append(name, valueCell(row.a), valueCell(row.b));
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}

function buildCompareTextDiff(textA, textB, labels = { empty: 'No body in either exchange.', identical: 'Bodies are identical.' }) {
  if (!textA && !textB) {
    const empty = document.createElement('p');
    empty.className = 'muted compare-empty';
    empty.textContent = labels.empty;
    return empty;
  }
  const lines = diffLines(textA, textB);
  const wrap = document.createElement('div');
  wrap.className = 'compare-body';
  if (labels.identical && lines.every(line => line.type === 'equal')) {
    const same = document.createElement('p');
    same.className = 'muted compare-empty';
    same.textContent = labels.identical;
    wrap.appendChild(same);
  }
  const pre = document.createElement('pre');
  pre.className = 'compare-body-diff';
  const prefixes = { equal: '  ', removed: '- ', added: '+ ' };
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = `compare-line compare-line-${line.type}`;
    div.textContent = prefixes[line.type] + line.text;
    pre.appendChild(div);
  }
  wrap.appendChild(pre);
  return wrap;
}

/** Text to compare for one side: JSON and XML bodies are pretty-printed so the diff is per field, not per line. */
function compareBodyText(payload, fullBodyText) {
  if (!payload) return '';
  const decoded = payload.decoded || {};
  return formatBody({ ...decoded, bodyText: fullBodyText ?? decoded.bodyText ?? '' }) || '';
}

/**
 * Content of one tab: start line, headers diff and body diff. `a` and `b` are
 * `{ item, payload, bodyText }`, where payload is the request or response of the exchange.
 */
function buildComparePart(part, a, b) {
  const section = document.createElement('div');
  section.className = 'compare-part';
  section.dataset.part = part;
  if (!a.payload && !b.payload) {
    const empty = document.createElement('p');
    empty.className = 'muted compare-empty';
    empty.textContent = `No ${part} captured in either exchange.`;
    section.appendChild(empty);
    return section;
  }
  const startA = a.payload?.decoded?.startLine || '';
  const startB = b.payload?.decoded?.startLine || '';
  const startTitle = document.createElement('h3');
  startTitle.className = 'compare-section-title';
  startTitle.textContent = 'Start line';
  section.append(startTitle, buildCompareTextDiff(startA, startB, { empty: 'No start line in either exchange.', identical: '' }));

  const headersTitle = document.createElement('h3');
  headersTitle.className = 'compare-section-title';
  headersTitle.textContent = 'Headers';
  section.append(headersTitle, buildCompareHeadersTable(a.payload?.decoded?.headers, b.payload?.decoded?.headers));

  const bodyTitle = document.createElement('h3');
  bodyTitle.className = 'compare-section-title';
  bodyTitle.textContent = 'Body';
  section.append(bodyTitle, buildCompareTextDiff(
    compareBodyText(a.payload, a.bodyText),
    compareBodyText(b.payload, b.bodyText)
  ));
  return section;
}

function renderCompareModal() {
  const content = document.getElementById('compare-modal-content');
  const sides = document.getElementById('compare-modal-sides');
  if (!content || !compareModalData) return;
  const { a, b } = compareModalData;
  if (sides) {
    sides.replaceChildren(buildCompareSideHeader('A', a.item, 'a'), buildCompareSideHeader('B', b.item, 'b'));
  }
  for (const tab of document.querySelectorAll('#compare-modal [data-compare-tab]')) {
    const selected = tab.dataset.compareTab === compareModalTab;
    tab.setAttribute('aria-selected', String(selected));
    tab.classList.toggle('active', selected);
    tab.tabIndex = selected ? 0 : -1;
  }
  content.replaceChildren(buildComparePart(compareModalTab, a[compareModalTab], b[compareModalTab]));
}

function selectCompareTab(tab) {
  compareModalTab = tab === 'response' ? 'response' : 'request';
  renderCompareModal();
}

async function loadCompareSide(item) {
  const details = await fetchJson('/api/sessions/' + encodeURIComponent(item.sessionId));
  const exchange = findSessionExchange(details, item.exchangeIndex);
  if (!exchange) throw new Error(`exchange ${item.exchangeIndex + 1} of ${item.sessionId} is no longer stored`);
  const [requestBody, responseBody] = await Promise.all([
    exchange.request
      ? fetchFullBodyText(item.sessionId, item.exchangeIndex, 'request', exchange.request.decoded || {})
      : Promise.resolve(''),
    exchange.response
      ? fetchFullBodyText(item.sessionId, item.exchangeIndex, 'response', exchange.response.decoded || {})
      : Promise.resolve('')
  ]);
  return {
    item,
    request: { payload: exchange.request || null, bodyText: requestBody },
    response: { payload: exchange.response || null, bodyText: responseBody }
  };
}

async function openCompareModal() {
  const selection = getState('compareSelection') || [];
  if (selection.length < COMPARE_SELECTION_LIMIT) {
    setStatus('error', 'Select two requests with Cmd/Ctrl+click to compare them');
    return;
  }
  compareModalOpenerEl = document.activeElement;
  try {
    const [a, b] = await Promise.all(orderCompareSelection(selection).map(loadCompareSide));
    compareModalData = {
      a: { item: a.item, request: a.request, response: a.response },
      b: { item: b.item, request: b.request, response: b.response }
    };
  } catch (error) {
    setStatus('error', 'Could not compare: ' + error.message);
    return;
  }
  compareModalTab = 'request';
  const modal = document.getElementById('compare-modal');
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  renderCompareModal();
  setTimeout(() => document.getElementById('compare-modal-close-btn')?.focus(), 50);
}

function closeCompareModal() {
  const modal = document.getElementById('compare-modal');
  if (!modal) return;
  // Move focus out before hiding, so the focused element is never inside an aria-hidden dialog.
  if (compareModalOpenerEl && typeof compareModalOpenerEl.focus === 'function') {
    compareModalOpenerEl.focus();
  }
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  compareModalOpenerEl = null;
  compareModalData = null;
}
