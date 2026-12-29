function isSessionLive(session) {
  if (!session || session.live == null) {
    return String(session?.status || '').toUpperCase() === 'OPEN' && session?.durationMs == null;
  }
  return Boolean(session.live);
}

function isClientToTarget(direction) {
  return String(direction || '').toUpperCase() === 'CLIENT_TO_TARGET';
}

function isTargetToClient(direction) {
  return String(direction || '').toUpperCase() === 'TARGET_TO_CLIENT';
}

function looksLikeJson(value) {
  const text = String(value || '').trim();
  return text.startsWith('{') || text.startsWith('[');
}

function looksLikeXml(value) {
  return String(value || '').trim().startsWith('<');
}

function prettyPrintXml(value) {
  const compact = String(value || '').replace(/>\s+</g, '><').trim();
  if (!compact) {
    return value;
  }
  const tokens = compact.replace(/></g, '>\n<').split('\n');
  let indent = 0;
  const lines = [];
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) continue;
    if (token.startsWith('</')) {
      indent = Math.max(0, indent - 1);
    }
    lines.push('  '.repeat(indent) + token);
    if (token.startsWith('<') && !token.startsWith('</') && !token.endsWith('/>') && !token.includes('</')) {
      indent++;
    }
  }
  return lines.join('\n');
}

function formatBody(decoded) {
  const bodyText = decoded.bodyText || '';
  if (!decoded.isHttp || !bodyText) {
    return bodyText;
  }
  const headers = Array.isArray(decoded.headers) ? decoded.headers : [];
  const contentTypeHeader = headers.find(header => String(header.name || '').toLowerCase() === 'content-type');
  const contentType = String(contentTypeHeader?.value || '').toLowerCase();
  if (contentType.includes('json') || looksLikeJson(bodyText)) {
    try {
      return JSON.stringify(JSON.parse(bodyText), null, 2);
    } catch (error) {
      return bodyText;
    }
  }
  if (contentType.includes('xml') || contentType.includes('soap') || looksLikeXml(bodyText)) {
    return prettyPrintXml(bodyText);
  }
  return bodyText;
}

function setMethodSelectValue(selectId, method) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const value = String(method || 'GET').toUpperCase();
  const hasOption = Array.from(select.options).some(option => option.value === value);
  if (!hasOption) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  }
  select.value = value;
}

function buildHeaderPairRow(name = '', value = '') {
  const row = document.createElement('div');
  row.className = 'header-pair-row';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'header-pair-name';
  nameInput.placeholder = 'Name';
  nameInput.setAttribute('aria-label', 'Header name');
  nameInput.setAttribute('autocomplete', 'off');
  nameInput.setAttribute('spellcheck', 'false');
  nameInput.value = name;
  const valueInput = document.createElement('input');
  valueInput.type = 'text';
  valueInput.className = 'header-pair-value';
  valueInput.placeholder = 'Value';
  valueInput.setAttribute('aria-label', 'Header value');
  valueInput.setAttribute('autocomplete', 'off');
  valueInput.setAttribute('spellcheck', 'false');
  valueInput.value = value;
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'utility icon-only header-pair-remove';
  setButtonContent(removeBtn, '', 'close', { ariaLabel: 'Remove header', title: 'Remove header' });
  removeBtn.addEventListener('click', () => row.remove());
  row.append(nameInput, valueInput, removeBtn);
  return row;
}

function populateHeaderPairs(containerId, headers) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.replaceChildren();
  const list = Array.isArray(headers) && headers.length ? headers : [{ name: '', value: '' }];
  for (const header of list) {
    container.appendChild(buildHeaderPairRow(header.name || '', header.value || ''));
  }
}

function addHeaderPairRow(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.appendChild(buildHeaderPairRow());
}

function serializeHeaderPairs(containerId) {
  const container = document.getElementById(containerId);
  if (!container) return '';
  const lines = [];
  for (const row of container.children) {
    const name = row.querySelector('.header-pair-name')?.value.trim();
    const value = row.querySelector('.header-pair-value')?.value.trim() || '';
    if (name) lines.push(`${name}: ${value}`);
  }
  return lines.join('\n');
}

function setFormatFeedback(feedbackElId, message, tone = '') {
  const feedback = feedbackElId ? document.getElementById(feedbackElId) : null;
  if (!feedback) return;
  feedback.textContent = message || '';
  feedback.classList.remove('is-ok', 'is-error');
  if (tone === 'ok') feedback.classList.add('is-ok');
  if (tone === 'error') feedback.classList.add('is-error');
}

function formatBodyFieldInPlace(textareaId, feedbackElId = '') {
  const field = document.getElementById(textareaId);
  if (!field) return;
  const value = field.value;
  if (looksLikeJson(value)) {
    let formatted;
    try {
      formatted = JSON.stringify(JSON.parse(value), null, 2);
    } catch (error) {
      setFormatFeedback(feedbackElId, 'Invalid JSON', 'error');
      return;
    }
    field.value = formatted;
    if (typeof field.dispatchEvent === 'function' && typeof Event === 'function') {
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setFormatFeedback(feedbackElId, 'Formatted JSON', 'ok');
    return;
  }
  if (looksLikeXml(value)) {
    field.value = prettyPrintXml(value);
    if (typeof field.dispatchEvent === 'function' && typeof Event === 'function') {
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setFormatFeedback(feedbackElId, 'Formatted XML', 'ok');
    return;
  }
  setFormatFeedback(feedbackElId, 'Nothing to format');
}

function buildRouteFlowSummary(containerId, {
  routeId = '',
  listenerAddr = '',
  targetAddr = '',
  listenerTransport = 'PLAIN',
  targetTransport = 'PLAIN',
  badges = []
} = {}) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.replaceChildren();
  if (routeId) {
    const idEl = document.createElement('span');
    idEl.className = 'route-flow-id';
    idEl.textContent = routeId;
    container.appendChild(idEl);

    const sep = document.createElement('span');
    sep.className = 'route-flow-sep';
    sep.setAttribute('aria-hidden', 'true');
    sep.textContent = '/';
    container.appendChild(sep);
  }
  const listenerPart = listenerAddr
    ? `${listenerAddr}${listenerTransport === 'TLS' ? ' (TLS)' : ''}`
    : (listenerTransport || 'PLAIN');
  const targetPart = targetAddr
    ? `${targetAddr}${targetTransport === 'TLS' ? ' (TLS)' : ''}`
    : (targetTransport || 'PLAIN');
  const endpointsEl = document.createElement('span');
  endpointsEl.className = 'route-flow-endpoints';
  endpointsEl.textContent = `${listenerPart} → ${targetPart}`;
  container.appendChild(endpointsEl);

  for (const label of badges || []) {
    if (!label) continue;
    const meta = document.createElement('span');
    meta.className = 'route-flow-meta';
    meta.textContent = label;
    container.appendChild(meta);
  }
}

function togglePasswordVisibility(button) {
  if (!button) return;
  const targetId = button.dataset ? button.dataset.target : '';
  const input = targetId ? document.getElementById(targetId) : null;
  if (!input) return;
  const showing = input.type === 'password';
  input.type = showing ? 'text' : 'password';
  button.setAttribute('aria-pressed', showing ? 'true' : 'false');
  const showLabel = (button.dataset && button.dataset.showLabel) || 'Show password';
  const hideLabel = (button.dataset && button.dataset.hideLabel) || 'Hide password';
  setButtonContent(button, '', showing ? 'eye-off' : 'eye', {
    ariaLabel: showing ? hideLabel : showLabel
  });
}

function buildComposerSummaryPills(containerId, routeId, listenerAddr, targetAddr) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.replaceChildren();
  const parts = [];
  if (routeId) parts.push(routeId);
  if (listenerAddr) parts.push(`Listener ${listenerAddr}`);
  if (targetAddr) parts.push(`Target ${targetAddr}`);
  for (const label of parts) {
    const pill = document.createElement('span');
    pill.className = 'pill route';
    pill.textContent = label;
    container.appendChild(pill);
  }
}

function getHeaderValue(headers, name) {
  if (!Array.isArray(headers)) {
    return '';
  }
  const expected = String(name || '').toLowerCase();
  const header = headers.find(item => String(item?.name || '').toLowerCase() === expected);
  return String(header?.value || '');
}

function detectBodyViewerMode(decoded) {
  const bodyText = String(decoded?.bodyText || '').trim();
  if (!bodyText) {
    return 'text';
  }
  if (!decoded?.isHttp) {
    return 'text';
  }
  const contentType = getHeaderValue(decoded.headers, 'content-type').toLowerCase();
  if (contentType.includes('json') || looksLikeJson(bodyText)) {
    return 'json';
  }
  if (contentType.includes('xml') || contentType.includes('soap') || looksLikeXml(bodyText)) {
    return 'xml';
  }
  return 'text';
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const diffMs = Date.now() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return diffSec + 's ago';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return diffMin + 'm ago';
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return diffHr + 'h ago';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const LATENCY_WARN_MS = 500;
const LATENCY_DANGER_MS = 2000;
const LATENCY_TONE_CLASS = {
  neutral: 'latency-neutral',
  warn: 'latency-warn',
  danger: 'latency-danger'
};

/** Latency is neutral by default and only gets a color once it is slow enough to matter. */
function latencyToneForMs(durationMs) {
  if (durationMs == null || durationMs === '') return null;
  const value = Number(durationMs);
  if (Number.isNaN(value)) return null;
  if (value >= LATENCY_DANGER_MS) return 'danger';
  if (value >= LATENCY_WARN_MS) return 'warn';
  return 'neutral';
}

function latencyClass(durationMs) {
  return LATENCY_TONE_CLASS[latencyToneForMs(durationMs)] || 'muted';
}

function finiteDurationMs(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** p90 of the durations on the visible page, so "slow" means slow compared with its neighbours. */
function computeLatencyPageStats(rows) {
  const values = (Array.isArray(rows) ? rows : [])
    .map(row => finiteDurationMs(row && row.durationMs))
    .filter(value => value != null)
    .sort((a, b) => a - b);
  if (!values.length) return { p90: null };
  return { p90: values[Math.max(0, Math.ceil(values.length * 0.9) - 1)] };
}

/**
 * List latency tone: red once a request is slow in absolute terms, amber only for the outliers
 * of the visible page (above its p90 and above LATENCY_WARN_MS), neutral otherwise.
 */
function latencyTone(row, pageStats) {
  const value = finiteDurationMs(row && row.durationMs);
  if (value == null) return null;
  if (value >= LATENCY_DANGER_MS) return 'danger';
  const p90 = pageStats && pageStats.p90 != null ? Number(pageStats.p90) : null;
  if (p90 != null && value > p90 && value > LATENCY_WARN_MS) return 'warn';
  return 'neutral';
}

/** Absolute capture time with milliseconds; earlier days get a short date prefix. */
function formatClockTime(value, now = new Date()) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (number, width = 2) => String(number).padStart(width, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  if (sameDay) return clock;
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${clock}`;
}

function humanizeDirection(direction) {
  const labels = { CLIENT_TO_TARGET: 'Client \u2192 Target', TARGET_TO_CLIENT: 'Target \u2192 Client' };
  return labels[direction] || String(direction || '');
}

function pluralizeChunks(count) {
  const value = Number(count) || 0;
  return value === 1 ? '1 chunk' : `${value} chunks`;
}

function statusDismissDelay(type) {
  // Errors stay until the user dismisses them; only confirmations fade on their own.
  return type === 'success' ? 5000 : 0;
}

function buildStatusBanner(message, onDismiss) {
  const banner = document.createElement('div');
  banner.className = `banner ${message.type}`;
  banner.setAttribute('role', message.type === 'error' ? 'alert' : 'status');
  const text = document.createElement('span');
  text.className = 'banner-text';
  text.textContent = message.text;
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'utility banner-close';
  dismiss.setAttribute('aria-label', 'Dismiss notification');
  setButtonContent(dismiss, 'Dismiss', 'close');
  if (onDismiss) dismiss.addEventListener('click', onDismiss);
  banner.append(text, dismiss);
  return banner;
}

function formatDurationText(ms) {
  if (ms == null) return '—';
  const n = Number(ms);
  if (Number.isNaN(n)) return '—';
  if (n < 1) return '<1 ms';
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(1)} s`;
}

function formatDuration(ms) {
  if (ms == null) return '<span class="muted">—</span>';
  const n = Number(ms);
  if (isNaN(n)) return '<span class="muted">—</span>';
  return `<span class="${latencyClass(n)}">${escapeHtml(formatDurationText(n))}</span>`;
}

function formatBytes(bytes) {
  if (bytes == null) return '<span class="muted">—</span>';
  const n = Number(bytes);
  if (isNaN(n) || n === 0) return '<span class="muted">0 B</span>';
  return escapeHtml(formatBytesText(n));
}

/** Plain-text size such as `512 B`, `1.5 KB` or `2.0 MB`. */
function formatBytesText(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}

function statusBadge(code) {
  const s = String(code ?? '');
  if (!s) return '';
  const first = s.charAt(0);
  const cls = first === '2' ? 'status-2xx' : first === '3' ? 'status-3xx' : first === '4' ? 'status-4xx' : first === '5' ? 'status-5xx' : 'status-other';
  return `<span class="status-badge ${cls}">${escapeHtml(s)}</span>`;
}

function statusBadgeClass(code) {
  const first = String(code ?? '').charAt(0);
  return first === '2' ? 'status-2xx' : first === '3' ? 'status-3xx' : first === '4' ? 'status-4xx' : first === '5' ? 'status-5xx' : 'status-other';
}

function formatReplayOutcome(result) {
  const verb = result?.destination === 'target' ? 'Sent to target' : 'Sent via proxy';
  const status = result?.responseStatusCode == null ? 'no HTTP status' : String(result.responseStatusCode);
  const durationMs = Number(result?.durationMillis ?? 0);
  return `${verb} \u2192 ${status} in ${formatDurationText(durationMs)}`;
}

function decodeBase64Bytes(base64) {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeBase64Text(base64) {
  if (!base64) return '';
  return new TextDecoder('utf-8').decode(decodeBase64Bytes(base64));
}

/** Above this many cells (lines of a × lines of b) the LCS table is skipped to keep the browser responsive. */
const DIFF_LCS_MAX_CELLS = 4_000_000;

/**
 * Line diff of two texts. Common leading and trailing lines are matched first; the lines in between are aligned
 * with a longest common subsequence. When that middle part is too large, it is reported as removed then added.
 */
function diffLines(a, b) {
  const left = String(a ?? '').split('\n');
  const right = String(b ?? '').split('\n');
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix++;
  let suffix = 0;
  while (suffix < left.length - prefix && suffix < right.length - prefix
    && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix++;

  const result = left.slice(0, prefix).map(text => ({ type: 'equal', text }));
  const midA = left.slice(prefix, left.length - suffix);
  const midB = right.slice(prefix, right.length - suffix);
  if (midA.length * midB.length > DIFF_LCS_MAX_CELLS) {
    result.push(...midA.map(text => ({ type: 'removed', text })), ...midB.map(text => ({ type: 'added', text })));
  } else {
    const n = midA.length;
    const m = midB.length;
    // lengths[i * (m + 1) + j] = LCS length of midA[i..] and midB[j..]
    const lengths = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lengths[i * (m + 1) + j] = midA[i] === midB[j]
          ? lengths[(i + 1) * (m + 1) + j + 1] + 1
          : Math.max(lengths[(i + 1) * (m + 1) + j], lengths[i * (m + 1) + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        result.push({ type: 'equal', text: midA[i] });
        i++;
        j++;
      } else if (lengths[(i + 1) * (m + 1) + j] >= lengths[i * (m + 1) + j + 1]) {
        result.push({ type: 'removed', text: midA[i++] });
      } else {
        result.push({ type: 'added', text: midB[j++] });
      }
    }
    while (i < n) result.push({ type: 'removed', text: midA[i++] });
    while (j < m) result.push({ type: 'added', text: midB[j++] });
  }
  result.push(...left.slice(left.length - suffix).map(text => ({ type: 'equal', text })));
  return result;
}

function headerValuesByName(headers) {
  const values = new Map();
  for (const header of Array.isArray(headers) ? headers : []) {
    if (!header?.name) continue;
    const key = String(header.name).toLowerCase();
    const current = values.get(key);
    const value = String(header.value ?? '');
    values.set(key, current
      ? { name: current.name, value: current.value + ', ' + value }
      : { name: String(header.name), value });
  }
  return values;
}

/**
 * Header diff by case-insensitive name, sorted by name. Repeated headers are joined with ", ".
 * `type` is `equal`, `changed`, `removed` (only in a) or `added` (only in b).
 */
function diffHeaders(a, b) {
  const left = headerValuesByName(a);
  const right = headerValuesByName(b);
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort();
  return keys.map(key => {
    const before = left.get(key);
    const after = right.get(key);
    let type = 'equal';
    if (!before) type = 'added';
    else if (!after) type = 'removed';
    else if (before.value !== after.value) type = 'changed';
    return { name: (before || after).name, type, a: before ? before.value : null, b: after ? after.value : null };
  });
}

const WEBSOCKET_FRAME_TYPES = { 0: 'Continuation', 1: 'Text', 2: 'Binary', 8: 'Close', 9: 'Ping', 10: 'Pong' };
const WEBSOCKET_CONTROL_OPCODES = new Set([8, 9, 10]);
const WEBSOCKET_FRAME_FILTERS = [['all', 'All'], ['data', 'Data'], ['control', 'Control']];

/** Label of a frame for the Frames table: `Text`, `Binary`, `Continuation`, `Ping`, `Pong` or `Close {code} {reason}`. */
function websocketFrameTypeLabel(frame) {
  const opcode = Number(frame?.opcode);
  const label = WEBSOCKET_FRAME_TYPES[opcode] || `Opcode 0x${opcode.toString(16).toUpperCase()}`;
  if (opcode !== 8) return label;
  return [label, frame.closeCode, frame.closeReason].filter(part => part != null && part !== '').join(' ');
}

function isWebSocketControlFrame(frame) {
  return WEBSOCKET_CONTROL_OPCODES.has(Number(frame?.opcode));
}

/** Frames shown for a filter chip: `all`, `data` (text, binary, continuation) or `control` (close, ping, pong). */
function filterWebSocketFrames(frames, filter) {
  if (filter === 'data') return frames.filter(frame => !isWebSocketControlFrame(frame));
  if (filter === 'control') return frames.filter(isWebSocketControlFrame);
  return frames;
}

function websocketDirectionLabel(direction) {
  return direction === 'CLIENT_TO_TARGET' ? 'Client → Target' : 'Target → Client';
}

/** The hex view shows this many bytes until the user asks for the whole body. */
const HEX_VIEW_LIMIT_BYTES = 64 * 1024;

/**
 * Hex dump in the `hexdump -C` layout: 16 bytes per row as an 8-digit offset, two groups of 8 hex bytes and the
 * printable ASCII characters, with every other byte shown as a dot. Offsets start at {@code startOffset}.
 */
function formatHexDump(bytes, startOffset = 0) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const rows = [];
  for (let rowStart = 0; rowStart < data.length; rowStart += 16) {
    const row = data.subarray(rowStart, Math.min(rowStart + 16, data.length));
    const hexCells = [];
    let ascii = '';
    for (let index = 0; index < 16; index++) {
      if (index < row.length) {
        const byte = row[index];
        hexCells.push(byte.toString(16).padStart(2, '0'));
        ascii += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '.';
      } else {
        hexCells.push('  ');
      }
    }
    const offset = (startOffset + rowStart).toString(16).padStart(8, '0');
    const hex = hexCells.slice(0, 8).join(' ') + '  ' + hexCells.slice(8).join(' ');
    rows.push(`${offset}  ${hex}  |${ascii}|`);
  }
  return rows.join('\n');
}

const TEXTUAL_CONTENT_TYPE_PATTERN = /^text\/|json|xml|javascript|ecmascript|x-www-form-urlencoded|graphql|yaml|csv|html|svg/i;

/**
 * Whether a body should open in the hex view: it has a non-text content type, or it is not valid UTF-8.
 * With bytes the UTF-8 check is exact; with only the decoded text it relies on the replacement characters
 * (U+FFFD) the server inserts for invalid sequences.
 */
function isBinaryBody({ contentType = '', bytes = null, text = '' } = {}) {
  const type = String(contentType || '').split(';')[0].trim();
  if (type && !TEXTUAL_CONTENT_TYPE_PATTERN.test(type)) return true;
  if (bytes) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
      return false;
    } catch (_) {
      return true;
    }
  }
  return String(text || '').includes('\uFFFD');
}

function splitHttpMessage(text) {
  const separator = text.indexOf('\r\n\r\n') >= 0 ? '\r\n\r\n' : '\n\n';
  const index = text.indexOf(separator);
  if (index < 0) return { head: text, body: '' };
  return { head: text.slice(0, index), body: text.slice(index + separator.length) };
}

function prettyResponseBody(body) {
  const trimmed = body.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return body;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch (error) {
    return body;
  }
}

function buildReplayResponseView(result) {
  const view = document.createElement('div');
  view.className = 'replay-response';

  const header = document.createElement('div');
  header.className = 'replay-response-header';
  const title = document.createElement('h3');
  title.className = 'replay-response-title';
  title.textContent = 'Response';
  header.appendChild(title);
  if (result.responseStatusCode != null) {
    const status = document.createElement('span');
    status.className = `status-badge ${statusBadgeClass(result.responseStatusCode)}`;
    status.textContent = String(result.responseStatusCode);
    header.appendChild(status);
  }
  const meta = document.createElement('span');
  meta.className = 'replay-response-meta muted';
  meta.textContent = formatReplayOutcome(result);
  header.appendChild(meta);
  view.appendChild(header);

  const text = decodeBase64Text(result.responseBase64 || '');
  if (!text) {
    const empty = document.createElement('p');
    empty.className = 'replay-response-empty muted';
    empty.textContent = 'No response bytes received.';
    view.appendChild(empty);
    return view;
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'utility replay-response-copy';
  setButtonContent(copyBtn, 'Copy response', 'copy');
  copyBtn.addEventListener('click', async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      }
      setButtonContent(copyBtn, 'Copied', 'check');
      setTimeout(() => setButtonContent(copyBtn, 'Copy response', 'copy'), 1500);
    } catch (error) {
      setButtonContent(copyBtn, 'Copy failed', 'copy');
    }
  });
  header.appendChild(copyBtn);

  const { head, body } = result.responseStatusCode != null ? splitHttpMessage(text) : { head: '', body: text };
  if (head) {
    const headBlock = document.createElement('pre');
    headBlock.className = 'replay-response-head mono';
    headBlock.textContent = head;
    view.appendChild(headBlock);
  }
  const bodyBlock = document.createElement('pre');
  bodyBlock.className = 'replay-response-body mono';
  bodyBlock.textContent = body ? prettyResponseBody(body) : 'No body';
  view.appendChild(bodyBlock);

  if (result.responseTruncated) {
    const note = document.createElement('p');
    note.className = 'replay-response-note muted';
    note.textContent = 'Response truncated at 1 MiB';
    view.appendChild(note);
  }
  return view;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeAttr(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function buildEmptyState(message, hint = '', action = null) {
  const empty = document.createElement('div');
  empty.className = 'empty empty-state';

  const body = document.createElement('div');
  body.className = 'empty-state-body';

  const title = document.createElement('strong');
  title.textContent = message;
  body.appendChild(title);

  if (hint) {
    const hintEl = document.createElement('span');
    hintEl.className = 'muted empty-state-hint';
    hintEl.textContent = hint;
    body.appendChild(hintEl);
  }

  if (action) {
    body.appendChild(action);
  }

  empty.appendChild(body);
  return empty;
}

const ICON_PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M20 6v5h-5"/><path d="M4 18v-5h5"/><path d="M19 11a7 7 0 0 0-12-4l-3 3"/><path d="M5 13a7 7 0 0 0 12 4l3-3"/>',
  settings: '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1A2 2 0 1 1 4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1A2 2 0 1 1 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1A2 2 0 1 1 19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.6 1h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  copy: '<path d="M8 8h11v11H8z"/><path d="M5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v1"/>',
  replay: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
  expand: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  wrap: '<path d="M3 6h18"/><path d="M3 12h15a3 3 0 0 1 0 6h-4"/><path d="m16 15-3 3 3 3"/><path d="M3 18h6"/>',
  fold: '<path d="M4 12h16"/><path d="m8 4 4 4 4-4"/><path d="m8 20 4-4 4 4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  warning: '<path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  command: '<path d="M15 6a3 3 0 1 1 3 3h-3Zm0 0v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12"/>',
  activity: '<path d="M3 12h4l3 8 4-16 3 8h4"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M9.9 4.2A10.4 10.4 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.2 3.2"/><path d="M6.6 6.6C4 8.3 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/><path d="m2 2 20 20"/>'
};

function buildIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = ICON_PATHS[name] || ICON_PATHS.file;
  return svg;
}

function setButtonContent(button, label, iconName = '', options = {}) {
  if (!button) return button;
  button.replaceChildren();
  if (iconName) {
    button.appendChild(buildIcon(iconName));
  }
  if (label) {
    const text = document.createElement('span');
    text.className = 'button-label';
    text.textContent = label;
    button.appendChild(text);
  } else {
    button.classList.add('icon-only');
  }
  if (options.ariaLabel) {
    button.setAttribute('aria-label', options.ariaLabel);
  }
  if (options.title) {
    button.title = options.title;
  }
  return button;
}

const SKELETON_VARIANTS = {
  'route-list': ['skeleton-line-md', 'skeleton-line-lg', 'skeleton-line-sm'],
  table: ['skeleton-line-sm', 'skeleton-line-lg', 'skeleton-line-md'],
  payload: ['skeleton-line-lg', 'skeleton-line-lg', 'skeleton-line-md']
};

function buildSkeleton(variant, rowCount = 3) {
  const widths = SKELETON_VARIANTS[variant] || SKELETON_VARIANTS.table;
  const rows = Math.max(1, Number(rowCount) || 1);
  const wrapper = document.createElement('div');
  wrapper.className = 'skeleton skeleton-' + (SKELETON_VARIANTS[variant] ? variant : 'table');
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.dataset.skeletonRows = String(rows);
  for (let index = 0; index < rows; index += 1) {
    const row = document.createElement('div');
    row.className = 'skeleton-row';
    widths.forEach(width => {
      const line = document.createElement('div');
      line.className = 'skeleton-line ' + width;
      row.appendChild(line);
    });
    wrapper.appendChild(row);
  }
  return wrapper;
}

function buildErrorState(message, retryLabel = 'Retry', onRetry = null) {
  const wrapper = document.createElement('div');
  wrapper.className = 'error-state';
  wrapper.setAttribute('role', 'alert');

  const iconWrap = document.createElement('div');
  iconWrap.className = 'error-state-icon';
  iconWrap.appendChild(buildIcon('warning'));
  wrapper.appendChild(iconWrap);

  const text = document.createElement('strong');
  text.className = 'error-state-message';
  text.textContent = message;
  wrapper.appendChild(text);

  if (onRetry) {
    const retry = document.createElement('button');
    retry.className = 'utility';
    retry.dataset.action = 'retry';
    setButtonContent(retry, retryLabel, 'refresh');
    retry.addEventListener('click', onRetry);
    wrapper.appendChild(retry);
  }
  return wrapper;
}

function hydrateStaticIcons(root = document) {
  const targets = root.querySelectorAll('[data-icon]');
  targets.forEach(target => {
    const iconName = target.dataset.icon;
    if (!iconName) return;
    const label = target.dataset.iconLabel || '';
    setButtonContent(target, label, iconName, {
      ariaLabel: target.getAttribute('aria-label') || '',
      title: target.title || ''
    });
  });
  return targets.length;
}

function markStoredSecret(hintId, configured) {
  const hint = document.getElementById(hintId);
  if (!hint) return;
  hint.replaceChildren();
  if (!configured) {
    hint.style.display = 'none';
    return;
  }
  hint.appendChild(buildIcon('lock'));
  hint.appendChild(document.createTextNode('Stored password kept unless you enter a new one'));
  hint.style.display = 'flex';
}

function routeEndpointLabel(routeId, endpoint = 'listener') {
  const config = getState('proxyConfig');
  const route = config && (config.routes || []).find(item => item.id === routeId);
  if (!route) return '';
  const side = endpoint === 'target' ? route.target : route.listener;
  return side && side.host && side.port ? `${side.host}:${side.port}` : '';
}

function activeRouteCaptureHint() {
  const routeId = getState('activeRoute');
  const listener = routeEndpointLabel(routeId, 'listener');
  const target = routeEndpointLabel(routeId, 'target');
  if (listener && target) {
    return `Send client traffic to ${listener}; tcpmon will forward it to ${target}.`;
  }
  if (listener) {
    return `Send client traffic to ${listener} to capture the first exchange.`;
  }
  return 'Send traffic through the selected listener to populate this route.';
}

function activeFilterSummary() {
  const parts = [];
  const query = String(getState('requestSearchValue') || '').trim();
  const method = getState('requestMethodFilterValue');
  const status = getState('requestStatusCodeFilterValue');
  if (query) parts.push(`query "${query}"`);
  if (method) parts.push(`method ${method}`);
  if (status) parts.push(`status ${status}`);
  if (getState('requestFailedOnly')) parts.push('failed connections only');
  const timeRange = typeof describeTimeRange === 'function' ? describeTimeRange() : '';
  if (timeRange) parts.push(`time range ${timeRange}`);
  return parts.join(', ');
}

function getDescribedByTokens(field) {
  const raw = field && typeof field.getAttribute === 'function'
    ? String(field.getAttribute('aria-describedby') || '').trim()
    : '';
  return raw ? raw.split(/\s+/).filter(Boolean) : [];
}

function setFieldInvalid(field, message) {
  if (!field) return;
  field.setAttribute('aria-invalid', 'true');
  const details = field.closest ? field.closest('details') : null;
  if (details) details.open = true;
  const group = field.closest ? field.closest('.form-group') : null;
  if (!group) return;
  const id = field.id ? `${field.id}-error` : '';
  const existing = group.querySelector ? group.querySelector('.field-error') : null;
  if (existing) {
    existing.textContent = message;
  } else {
    const error = document.createElement('div');
    error.className = 'field-error';
    error.textContent = message;
    if (id) {
      error.id = id;
    }
    group.appendChild(error);
  }
  if (id) {
    const tokens = getDescribedByTokens(field);
    if (!tokens.includes(id)) {
      tokens.push(id);
      field.setAttribute('aria-describedby', tokens.join(' '));
    }
  }
}

function clearFieldInvalid(field) {
  if (!field) return;
  field.removeAttribute('aria-invalid');
  const id = field.id ? `${field.id}-error` : '';
  if (id) {
    const remaining = getDescribedByTokens(field).filter(token => token !== id);
    if (remaining.length) {
      field.setAttribute('aria-describedby', remaining.join(' '));
    } else {
      field.removeAttribute('aria-describedby');
    }
  }
  const group = field.closest ? field.closest('.form-group') : null;
  const error = group && group.querySelector ? group.querySelector('.field-error') : null;
  if (error) error.remove();
}

function isInsideClosedDetails(el) {
  let node = el ? (el.parentElement || el.parentNode) : null;
  while (node) {
    if (String(node.tagName || '').toLowerCase() === 'details' && !node.open) {
      if (String(el.tagName || '').toLowerCase() === 'summary' && (el.parentElement || el.parentNode) === node) {
        node = node.parentElement || node.parentNode;
        continue;
      }
      return true;
    }
    node = node.parentElement || node.parentNode;
  }
  return false;
}

function trapModalFocus(event, modal) {
  const focusable = [...modal.querySelectorAll('button, input, select, textarea, summary, a[href], [tabindex]:not([tabindex="-1"])')]
    .filter(el => !el.disabled && el.offsetParent !== null && !isInsideClosedDetails(el));
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function detectPlatform() {
  const nav = typeof navigator === 'undefined' ? null : navigator;
  return (nav && ((nav.userAgentData && nav.userAgentData.platform) || nav.platform)) || '';
}

/** macOS users read Cmd shortcuts as the command symbol, everyone else as Ctrl. */
function platformModifierLabel(platform = detectPlatform()) {
  return /mac|iphone|ipad/i.test(String(platform || '')) ? '\u2318' : 'Ctrl';
}

function applyPlatformShortcutLabels(root = document) {
  const label = platformModifierLabel();
  root.querySelectorAll('[data-shortcut-modifier]').forEach(element => {
    element.textContent = label;
  });
}

/**
 * Moves focus to the previous or next item matching the selector. With { select: true } the
 * item is also opened, so the arrow keys walk through requests the way browser DevTools do.
 */
function moveListFocus(event, selector, options = { select: false }) {
  const current = event.target.closest(selector);
  if (!current) return false;
  const items = [...document.querySelectorAll(selector)];
  const next = items[items.indexOf(current) + (event.key === 'ArrowDown' ? 1 : -1)];
  event.preventDefault();
  if (!next) return true;
  if (options && options.select && typeof options.onSelect === 'function') {
    options.onSelect(next);
    return true;
  }
  next.focus();
  if (typeof next.scrollIntoView === 'function') next.scrollIntoView({ block: 'nearest' });
  return true;
}
