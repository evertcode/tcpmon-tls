import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const webRoot = path.join(repoRoot, 'src', 'main', 'resources', 'web');
const jsRoot = path.join(webRoot, 'js');

// Minimal CSS selector engine covering what the app's JS actually uses:
// tag/#id/.class/[attr]/[attr="value"] tokens, :not(...), descendant
// combinators ("A B"), and comma-separated selector lists.
function parseCompoundSelector(compound) {
  let remaining = compound;
  const notSelectors = [];
  remaining = remaining.replace(/:not\(([^)]*)\)/g, (_, inner) => {
    notSelectors.push(inner.trim());
    return '';
  });
  const attrs = [];
  remaining = remaining.replace(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g, (_, name, value) => {
    attrs.push({ name, value: value === undefined ? null : value });
    return '';
  });
  const classes = [];
  remaining = remaining.replace(/\.([a-zA-Z0-9_-]+)/g, (_, cls) => {
    classes.push(cls);
    return '';
  });
  let id = null;
  remaining = remaining.replace(/#([a-zA-Z0-9_-]+)/g, (_, val) => {
    id = val;
    return '';
  });
  const tag = remaining.trim() || null;
  return { tag, id, classes, attrs, notSelectors };
}

function elementMatchesCompound(node, parsed) {
  if (!node || node.nodeType !== 'element') return false;
  if (parsed.tag && node.tagName !== parsed.tag) return false;
  if (parsed.id && node.id !== parsed.id) return false;
  for (const cls of parsed.classes) {
    const nodeClasses = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
    if (!nodeClasses.has(cls)) return false;
  }
  for (const attr of parsed.attrs) {
    let actual = node.attributes ? node.attributes[attr.name] : undefined;
    if (actual === undefined && attr.name === 'tabindex' && typeof node.tabIndex === 'number') {
      actual = String(node.tabIndex);
    }
    if (actual === undefined && attr.name.startsWith('data-') && node.dataset) {
      const key = attr.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      actual = node.dataset[key];
    }
    if (actual === undefined) return false;
    if (attr.value !== null && actual !== attr.value) return false;
  }
  for (const notSelector of parsed.notSelectors) {
    if (elementMatchesCompound(node, parseCompoundSelector(notSelector))) return false;
  }
  return true;
}

function matchesSimpleSelector(node, simpleSelector) {
  const parts = simpleSelector.trim().split(/\s+/).map(parseCompoundSelector);
  if (!parts.length || !elementMatchesCompound(node, parts[parts.length - 1])) return false;
  let ancestor = node.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (ancestor) {
      if (elementMatchesCompound(ancestor, parts[i])) {
        found = true;
        break;
      }
      ancestor = ancestor.parentNode;
    }
    if (!found) return false;
    ancestor = ancestor.parentNode;
  }
  return true;
}

function matchesSelector(node, selector) {
  return selector.split(',').some(part => matchesSimpleSelector(node, part));
}

function collectMatches(root, selector, results) {
  for (const child of root.children || []) {
    if (matchesSelector(child, selector)) results.push(child);
    collectMatches(child, selector, results);
  }
}

class FakeNode {
  constructor(tagName, nodeType = 'element') {
    this.tagName = tagName;
    this.nodeType = nodeType;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.id = '';
    this._textContent = '';
    this.attributes = {};
    this.listeners = {};
    this.parentNode = null;
    this.tabIndex = -1;
    this.classList = {
      add: (...tokens) => {
        const classes = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
        for (const token of tokens) classes.add(token);
        this.className = [...classes].join(' ');
      },
      remove: (...tokens) => {
        const removeSet = new Set(tokens);
        this.className = String(this.className || '')
          .split(/\s+/)
          .filter(Boolean)
          .filter(token => !removeSet.has(token))
          .join(' ');
      },
      contains: token => new Set(String(this.className || '').split(/\s+/).filter(Boolean)).has(token),
      toggle: (token, force) => {
        const has = new Set(String(this.className || '').split(/\s+/).filter(Boolean)).has(token);
        const shouldHave = force === undefined ? !has : Boolean(force);
        if (shouldHave) {
          this.classList.add(token);
        } else {
          this.classList.remove(token);
        }
        return shouldHave;
      }
    };
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...items) {
    for (const item of items) {
      if (typeof item === 'string') {
        this.appendChild(new FakeNode('#text', 'text')).textContent = item;
      } else {
        this.appendChild(item);
      }
    }
  }

  replaceChildren(...items) {
    this.children = [];
    this.append(...items);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  focus() {
    this.focused = true;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }

  querySelectorAll(selector) {
    const results = [];
    collectMatches(this, selector, results);
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (matchesSelector(node, selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  set textContent(value) {
    this._textContent = String(value);
  }

  get textContent() {
    if (this.nodeType === 'text') {
      return this._textContent;
    }
    if (this.children.length) {
      return this.children.map(child => child.textContent).join('');
    }
    return this._textContent;
  }
}

function findFirst(node, predicate) {
  if (predicate(node)) {
    return node;
  }
  for (const child of node.children || []) {
    const match = findFirst(child, predicate);
    if (match) return match;
  }
  return null;
}

class FakeDocument {
  constructor() {
    this.nodesById = new Map();
  }

  createElement(tagName) {
    return new FakeNode(tagName);
  }

  createElementNS(_namespace, tagName) {
    return new FakeNode(tagName);
  }

  createDocumentFragment() {
    return new FakeNode('#fragment', 'fragment');
  }

  createTextNode(text) {
    const node = new FakeNode('#text', 'text');
    node.textContent = text;
    return node;
  }

  createRange() {
    return {
      createContextualFragment: html => {
        const fragment = this.createDocumentFragment();
        fragment.html = html;
        return fragment;
      }
    };
  }

  getElementById(id) {
    if (!this.nodesById.has(id)) {
      const node = new FakeNode('div');
      node.id = id;
      this.nodesById.set(id, node);
    }
    return this.nodesById.get(id);
  }

  querySelectorAll(selector) {
    const seen = new Set();
    const results = [];
    for (const root of this.nodesById.values()) {
      if (matchesSelector(root, selector) && !seen.has(root)) {
        seen.add(root);
        results.push(root);
      }
      for (const node of root.querySelectorAll(selector)) {
        if (!seen.has(node)) {
          seen.add(node);
          results.push(node);
        }
      }
    }
    return results;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createBrowserLikeContext() {
  const document = new FakeDocument();
  const context = {
    console,
    Date,
    setTimeout: (fn, ms) => {
      const id = setTimeout(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearTimeout,
    setInterval: (fn, ms) => {
      const id = setInterval(fn, ms);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval,
    URL,
    URLSearchParams,
    Blob,
    atob,
    TextDecoder,
    navigator: {},
    fetch: () => { throw new Error('fetch not implemented in unit test'); },
    document,
    window: null,
    globalThis: null
  };
  context.window = context;
  context.globalThis = context;
  return vm.createContext(context);
}

function loadScript(context, fileName) {
  const source = fs.readFileSync(path.join(jsRoot, fileName), 'utf8');
  vm.runInContext(source, context, { filename: fileName });
}

function loadWebHelpers() {
  const context = createBrowserLikeContext();
  loadScript(context, 'state.js');
  loadScript(context, 'utils.js');
  loadScript(context, 'routes.js');
  loadScript(context, 'route-modal.js');
  loadScript(context, 'sessions.js');
  loadScript(context, 'live-capture.js');
  loadScript(context, 'details.js');
  loadScript(context, 'overview.js');
  loadScript(context, 'command-palette.js');
  loadScript(context, 'actions.js');
  loadScript(context, 'compare-modal.js');
  loadScript(context, 'request-list-keys.js');
  loadScript(context, 'workspace-split.js');
  return context;
}

test('formatDuration renders timing classes and placeholders', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.formatDuration(null), '<span class="muted">—</span>');
  assert.equal(ctx.formatDuration('oops'), '<span class="muted">—</span>');
  assert.equal(ctx.formatDuration(150), '<span class="latency-neutral">150 ms</span>');
  assert.equal(ctx.formatDuration(750), '<span class="latency-warn">750 ms</span>');
  assert.equal(ctx.formatDuration(2500), '<span class="latency-danger">2.5 s</span>');
});

test('formatBytes renders bytes, kilobytes and megabytes', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.formatBytes(null), '<span class="muted">—</span>');
  assert.equal(ctx.formatBytes(0), '<span class="muted">0 B</span>');
  assert.equal(ctx.formatBytes(12), '12 B');
  assert.equal(ctx.formatBytes(2048), '2.0 KB');
  assert.equal(ctx.formatBytes(3 * 1024 * 1024), '3.0 MB');
});

test('formatBody pretty prints json and xml payloads', () => {
  const ctx = loadWebHelpers();

  const jsonBody = ctx.formatBody({
    isHttp: true,
    bodyText: '{"a":1,"b":{"c":2}}',
    headers: [{ name: 'Content-Type', value: 'application/json' }]
  });
  assert.equal(jsonBody, '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}');

  const xmlBody = ctx.formatBody({
    isHttp: true,
    bodyText: '<root><child>ok</child></root>',
    headers: [{ name: 'Content-Type', value: 'application/xml' }]
  });
  assert.equal(xmlBody, '<root>\n  <child>ok</child>\n</root>');
});

test('prettyPrintXml indents nested elements', () => {
  const ctx = loadWebHelpers();

  assert.equal(
    ctx.prettyPrintXml('<a><b/><c><d>v</d></c></a>'),
    '<a>\n  <b/>\n  <c>\n    <d>v</d>\n  </c>\n</a>'
  );
});

test('formatExportBody pretty prints downloaded payload bodies', () => {
  const ctx = loadWebHelpers();

  assert.equal(
    ctx.formatExportBody(
      {
        isHttp: true,
        headers: [{ name: 'Content-Type', value: 'application/json' }]
      },
      '{"id":5,"products":[{"productId":7,"quantity":1}]}'
    ),
    '{\n  "id": 5,\n  "products": [\n    {\n      "productId": 7,\n      "quantity": 1\n    }\n  ]\n}'
  );
});

test('formatExportJsonBody embeds valid JSON bodies as JSON values', () => {
  const ctx = loadWebHelpers();

  const body = ctx.formatExportJsonBody(
    {
      isHttp: true,
      headers: [{ name: 'Content-Type', value: 'application/json' }]
    },
    '{"id":5,"products":[{"productId":7,"quantity":1}]}'
  );

  assert.deepEqual(JSON.parse(JSON.stringify(body)), {
    id: 5,
    products: [{ productId: 7, quantity: 1 }]
  });
  assert.equal(
    ctx.formatExportJsonBody(
      {
        isHttp: true,
        headers: [{ name: 'Content-Type', value: 'application/xml' }]
      },
      '<root><ok>true</ok></root>'
    ),
    '<root>\n  <ok>true</ok>\n</root>'
  );
});

test('buildExchangeXml preserves readable body content inside CDATA', () => {
  const ctx = loadWebHelpers();

  const xml = ctx.buildExchangeXml(
    {
      exportedAt: '2026-04-23T12:00:00.000Z',
      sessionId: 'session-1',
      targetAddress: 'api.example.com:443',
      startedAt: '2026-04-23T11:59:59.000Z',
      durationMs: 123
    },
    {
      method: 'POST',
      path: '/orders',
      query: '',
      body: '{\n  "id": 5,\n  "userId": 3\n}'
    },
    {
      body: '<root>\n  <ok>true</ok>\n</root>'
    }
  );

  assert.match(xml, /<body>\n\s+<!\[CDATA\[\{\n  "id": 5,\n  "userId": 3\n\}\]\]>\n\s+<\/body>/);
  assert.match(xml, /<body>\n\s+<!\[CDATA\[<root>\n  <ok>true<\/ok>\n<\/root>\]\]>\n\s+<\/body>/);
  assert.equal(xml.includes('&quot;id&quot;'), false);
});

test('calcTtfb returns milliseconds between first request and response payload', () => {
  const ctx = loadWebHelpers();

  const ttfb = ctx.calcTtfb([
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-03-17T10:00:00.000Z' },
    { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-03-17T10:00:00.125Z' }
  ]);

  assert.equal(ttfb, 125);
  assert.equal(ctx.calcTtfb([]), null);
});

test('generateCurl builds a reproducible curl command from decoded request data', () => {
  const ctx = loadWebHelpers();

  const curl = ctx.generateCurl('api.example.com:443', {
    isHttp: true,
    request: {
      method: 'POST',
      path: '/v1/messages',
      query: 'limit=10'
    },
    headers: [
      { name: 'Content-Type', value: 'application/json' },
      { name: 'X-Custom', value: "it's ok" },
      { name: 'Content-Length', value: '99' }
    ],
    bodyText: '{"hello":"world"}'
  });

  assert.equal(
    curl,
    "curl -X POST 'https://api.example.com:443/v1/messages?limit=10' \\\n" +
      "  -H 'Content-Type: application/json' \\\n" +
      "  -H 'X-Custom: it\\'s ok' \\\n" +
      "  -d '{\"hello\":\"world\"}'"
  );
});

test('buildPayloadActionButton creates a button with dataset and label', () => {
  const ctx = loadWebHelpers();

  const button = ctx.buildPayloadActionButton('primary action-main', 'replay-payload', {
    routeId: 'route-a',
    destination: 'listener'
  }, 'Recapture request', 'replay');

  assert.equal(button.tagName, 'button');
  assert.equal(button.className, 'primary action-main');
  assert.equal(button.dataset.action, 'replay-payload');
  assert.equal(button.dataset.routeId, 'route-a');
  assert.equal(button.dataset.destination, 'listener');
  assert.equal(button.textContent, 'Recapture request');
  assert.equal(button.children[0].tagName, 'svg');
  assert.equal(button.children[0].attributes['aria-hidden'], 'true');
});

test('buildEmptyState renders message, hint and optional action', () => {
  const ctx = loadWebHelpers();
  const action = ctx.document.createElement('button');
  action.textContent = 'Create route';

  const empty = ctx.buildEmptyState('No routes configured yet.', 'Create a listener and target.', action);

  assert.equal(empty.className, 'empty empty-state');
  assert.equal(empty.textContent, 'No routes configured yet.Create a listener and target.Create route');
  assert.equal(findFirst(empty, node => node.tagName === 'button').textContent, 'Create route');
});

test('activeRouteCaptureHint uses configured listener and target', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({
    activeRoute: 'route-a',
    proxyConfig: {
      routes: [{
        id: 'route-a',
        listener: { host: '127.0.0.1', port: 9000 },
        target: { host: 'api.example.test', port: 443 }
      }]
    }
  });

  assert.equal(
    ctx.activeRouteCaptureHint(),
    'Send client traffic to 127.0.0.1:9000; tcpmon will forward it to api.example.test:443.'
  );
});

test('updateRouteModalSummary renders route draft context', () => {
  const ctx = loadWebHelpers();
  ctx.document.getElementById('rm-id').value = 'orders-proxy';
  ctx.document.getElementById('rm-listener-host').value = '0.0.0.0';
  ctx.document.getElementById('rm-listener-port').value = '9001';
  ctx.document.getElementById('rm-listener-transport').value = 'TLS';
  ctx.document.getElementById('rm-target-host').value = 'api.internal.test';
  ctx.document.getElementById('rm-target-port').value = '443';
  ctx.document.getElementById('rm-target-transport').value = 'PLAIN';

  ctx.updateRouteModalSummary();

  const summary = ctx.document.getElementById('route-modal-summary');
  assert.equal(summary.querySelector('.route-flow-id').textContent, 'orders-proxy');
  assert.equal(
    summary.querySelector('.route-flow-endpoints').textContent,
    '0.0.0.0:9001 (TLS) → api.internal.test:443'
  );
});

test('route modal summary hides endpoint chips until host and port are set', () => {
  const ctx = loadWebHelpers();
  ctx.document.getElementById('rm-id').value = 'orders-proxy';
  ctx.document.getElementById('rm-listener-host').value = '127.0.0.1';
  ctx.document.getElementById('rm-listener-port').value = '';
  ctx.document.getElementById('rm-target-host').value = 'api.internal.test';
  ctx.document.getElementById('rm-target-port').value = '';

  ctx.updateRouteModalSummary();
  const summary = ctx.document.getElementById('route-modal-summary');
  const endpoints = summary.querySelector('.route-flow-endpoints').textContent;
  assert.equal(endpoints, 'PLAIN → PLAIN');
  assert.equal(endpoints.includes('127.0.0.1'), false);
  assert.equal(endpoints.includes('api.internal.test'), false);

  ctx.document.getElementById('rm-listener-port').value = '9001';
  ctx.updateRouteModalSummary();
  assert.equal(summary.querySelector('.route-flow-endpoints').textContent, '127.0.0.1:9001 → PLAIN');
});

test('overview health pill explains its thresholds', () => {
  const ctx = loadWebHelpers();
  const viewModel = ctx.buildOverviewViewModel({
    windowMinutes: 60,
    totals: { requests: 5, errors: 2, noResponses: 1, clientErrors: 0 },
    routes: [{ routeId: 'payments-api', status: 'degraded', requests: 5, errors: 2, noResponses: 1, clientErrors: 0, sparkline: [] }],
    slowestPaths: []
  });

  const card = ctx.buildRouteHealthTable(viewModel);
  const pill = card.querySelector('.overview-status');
  assert.equal(pill.title, 'Degraded: 5% or more errors');
  assert.equal(ctx.overviewStatusTitle('failing'), 'Failing: 20% or more errors over at least 20 requests');
  const errorHeader = card.querySelectorAll('th').find(cell => cell.textContent === 'Error rate');
  assert.match(errorHeader.title, /requests that got no response/);
  assert.match(card.querySelector('.overview-table-note').textContent, /A route needs 20 requests before it can be marked Failing\./);
});

test('renderRequestActions keeps primary actions visible and secondary actions in menu', () => {
  const ctx = loadWebHelpers();

  const actions = ctx.renderRequestActions({ sessionId: 'session-1', routeId: 'route-a' }, 2);
  const visibleButtons = actions.children.filter(child => child.tagName === 'button');
  const menu = findFirst(actions, node => node.className === 'payload-actions-menu');

  assert.equal(visibleButtons.length, 3);
  assert.ok(menu);
  assert.equal(visibleButtons[0].textContent, 'Send via proxy');
  assert.equal(visibleButtons[1].textContent, 'Send to target');
  assert.equal(visibleButtons[2].textContent, 'Copy as cURL');
  assert.equal(visibleButtons[2].dataset.action, 'copy-curl-from-session');
  assert.equal(findFirst(menu, node => node.textContent === 'Copy as cURL'), null, 'Copy as cURL is no longer hidden in More');
  assert.ok(findFirst(menu, node => node.textContent === 'Edit & send'));
  assert.equal(findFirst(menu, node => node.textContent === 'Download JSON').dataset.format, 'json');
  assert.equal(findFirst(menu, node => node.textContent === 'Download XML').dataset.format, 'xml');
});

test('buildPayloadBodySection renders a body viewer for formatted json bodies', () => {
  const ctx = loadWebHelpers();

  const body = ctx.buildPayloadBodySection(
    '{\n  "ok": true\n}',
    true,
    true,
    false,
    'session-1',
    0,
    {
      isHttp: true,
      bodyText: '{"ok":true}',
      headers: [{ name: 'Content-Type', value: 'application/json' }]
    }
  );

  const viewer = findFirst(body, node => node.className === 'body-viewer');
  assert.ok(viewer);
  assert.equal(viewer.dataset.mode, 'json');
  assert.equal(findFirst(body, node => node.tagName === 'pre'), null);
  assert.equal(findFirst(body, node => node.className === 'body-viewer-code').textContent, '{  "ok": true}');
});

test('buildPayloadBodySection keeps body actions in toolbar while Copy headers lives in Headers section', () => {
  const ctx = loadWebHelpers();
  const decoded = {
    isHttp: true,
    bodyText: '{"ok":true}',
    headers: [{ name: 'Content-Type', value: 'application/json' }]
  };

  const body = ctx.buildPayloadBodySection(
    '{"ok":true}',
    true,
    true,
    false,
    'session-1',
    0,
    decoded,
    true
  );

  const toolbar = findFirst(body, node => node.className === 'payload-body-toolbar');
  assert.ok(toolbar);
  assert.equal(findFirst(toolbar, node => node.textContent === 'Copy headers'), null);
  assert.equal(findFirst(toolbar, node => node.textContent === 'Copy body').dataset.action, 'copy-current-body');
  assert.equal(findFirst(toolbar, node => node.textContent === 'Expand').dataset.action, 'expand-body-view');

  const headersDetails = ctx.buildPayloadHeadersDetails('Request', decoded.headers, decoded, true, { Request: true });
  assert.equal(findFirst(headersDetails, node => node.textContent === 'Copy headers').dataset.action, 'copy-current-headers');
});

test('body viewer folds and expands JSON object blocks', () => {
  const ctx = loadWebHelpers();

  const viewer = ctx.buildBodyViewer('{\n  "items": [\n    {\n      "id": 1\n    }\n  ]\n}', 'json');
  const code = findFirst(viewer, node => node.className === 'body-viewer-code');
  const toggle = findFirst(viewer, node => node.className === 'body-viewer-fold-toggle');

  assert.ok(toggle);
  assert.equal(code.textContent.includes('"id": 1'), true);

  toggle.listeners.click();

  assert.equal(toggle.textContent, '-');
  const collapsedCode = findFirst(viewer, node => node.className === 'body-viewer-code');
  assert.equal(collapsedCode.textContent.includes('"id": 1'), false);
  assert.equal(collapsedCode.textContent.includes('{ ... }'), true);

  const expandToggle = findFirst(viewer, node => node.className === 'body-viewer-fold-toggle');
  expandToggle.listeners.click();

  const expandedCode = findFirst(viewer, node => node.className === 'body-viewer-code');
  assert.equal(expandedCode.textContent.includes('"id": 1'), true);
});

test('body viewer folds XML element blocks', () => {
  const ctx = loadWebHelpers();

  const viewer = ctx.buildBodyViewer('<root>\n  <items>\n    <item>one</item>\n  </items>\n</root>', 'xml');
  const code = findFirst(viewer, node => node.className === 'body-viewer-code');
  const toggle = findFirst(viewer, node => node.className === 'body-viewer-fold-toggle');

  assert.ok(toggle);
  assert.equal(code.textContent.includes('<item>one</item>'), true);

  toggle.listeners.click();

  const collapsedCode = findFirst(viewer, node => node.className === 'body-viewer-code');
  assert.equal(collapsedCode.textContent.includes('<item>one</item>'), false);
  assert.equal(collapsedCode.textContent.includes('<root> ... </root>'), true);
});

test('body viewer load-full-body handler updates content using formatted payload text', async () => {
  const ctx = loadWebHelpers();
  ctx.fetchJson = async () => ({ bodyText: '<root><ok>true</ok></root>' });

  const body = ctx.buildPayloadBodySection(
    '<root/>',
    true,
    false,
    true,
    'session-1',
    2,
    {
      isHttp: true,
      bodyText: '<root/>',
      headers: [{ name: 'Content-Type', value: 'application/xml' }]
    }
  );

  const button = findFirst(body, node => node.tagName === 'button' && node.textContent === 'Load full body');
  await button.listeners.click();

  const viewerCode = findFirst(body, node => node.className === 'body-viewer-code');
  assert.equal(viewerCode.textContent, '<root>  <ok>true</ok></root>');
  assert.equal(findFirst(body, node => node.tagName === 'button' && node.textContent === 'Copy body').dataset.isRequest, 'false');
});

test('loadSessionDetails hydrates truncated request and response bodies before rendering', async () => {
  const ctx = loadWebHelpers();
  const requestedUrls = [];
  ctx.fetchJson = async url => {
    requestedUrls.push(url);
    if (url === '/api/sessions/session-1') {
      return {
        sessionId: 'session-1',
        routeId: 'route-a',
        exchanges: [{
          index: 0,
          request: {
            timestamp: '2026-04-23T12:00:00.000Z',
            size: 100,
            direction: 'CLIENT_TO_TARGET',
            decoded: {
              isHttp: true,
              bodyText: '{"preview":true}',
              bodyTruncated: true,
              startLine: 'POST /orders HTTP/1.1',
              headers: [{ name: 'Content-Type', value: 'application/json' }]
            }
          },
          response: {
            timestamp: '2026-04-23T12:00:00.125Z',
            size: 100,
            direction: 'TARGET_TO_CLIENT',
            decoded: {
              isHttp: true,
              bodyText: '{"preview":true}',
              bodyTruncated: true,
              startLine: 'HTTP/1.1 200 OK',
              headers: [{ name: 'Content-Type', value: 'application/json' }]
            }
          }
        }],
        events: []
      };
    }
    if (url.includes('direction=request')) {
      return { bodyText: '{"fullRequest":true}' };
    }
    if (url.includes('direction=response')) {
      return { bodyText: '{"fullResponse":true}' };
    }
    return {};
  };
  ctx.patchState({ activeSession: null, activeExchangeIndex: 0, inspectorTab: 'body' });

  await ctx.loadSessionDetails('session-1');

  const payloads = ctx.document.getElementById('payloads');
  assert.equal(requestedUrls.includes('/api/sessions/session-1'), true);
  assert.equal(requestedUrls.some(url => url.includes('direction=request')), true);
  assert.equal(requestedUrls.some(url => url.includes('direction=response')), true);
  assert.equal(payloads.textContent.includes('fullRequest'), true);
  assert.equal(payloads.textContent.includes('fullResponse'), true);
  assert.equal(payloads.textContent.includes('Load full body'), false);
});

test('the inspector summary steps through the exchanges of a reused connection', () => {
  const ctx = loadWebHelpers();
  const message = startLine => ({ decoded: { startLine, headers: [] } });
  const session = {
    sessionId: 's-1',
    exchanges: [1, 2, 3].map((n, index) => ({
      index, request: message(`GET /orders/${n} HTTP/1.1`), response: message(`HTTP/1.1 20${n} OK`)
    }))
  };
  const summaryFor = index => ctx.buildInspectorSummary(ctx.buildActiveSelectionViewModel(
    ctx.resolveActiveSessionSummary([{ sessionId: 's-1', requestMethod: 'GET', requestPath: '/orders/3', responseStatusCode: 203, durationMs: 9 }],
      [], 's-1', index, session), 's-1', session));

  const middle = summaryFor(1);
  assert.equal(middle.querySelector('.exchange-nav-position').textContent, '2 of 3 on this connection');
  assert.deepEqual(Array.from(middle.querySelectorAll('.exchange-nav button'), b => [b.dataset.action, b.dataset.exchangeIndex, b.disabled]),
    [['select-exchange', '0', false], ['select-exchange', '2', false]]);
  assert.equal(middle.querySelector('.exchange-header-path').textContent, '/orders/2', 'an unlisted exchange shows its own path');
  assert.equal(middle.querySelector('.status-badge').textContent, '202');
  assert.equal(middle.querySelector('.exchange-header-duration'), null, 'the duration of another exchange is not shown');

  assert.equal(summaryFor(0).querySelectorAll('.exchange-nav button')[0].disabled, true);
  assert.equal(summaryFor(2).querySelectorAll('.exchange-nav button')[1].disabled, true);
  assert.equal(ctx.exchangePositionOf({ sessionId: 's-1', exchanges: [{}] }, 's-1', 0), null, 'a single exchange needs no arrows');
  assert.equal(ctx.exchangePositionOf(session, 'other', 0), null, 'the loaded session must be the selected one');
});

test('buildRequestTableElement marks selectable request rows for keyboard and aria', () => {
  const ctx = loadWebHelpers();

  const table = ctx.buildRequestTableElement([
    {
      sessionId: 'session-1',
      exchangeIndex: 0,
      requestMethod: 'GET',
      requestPath: '/health',
      responseStatusCode: 200,
      durationMs: 12,
      responseSizeBytes: 20,
      clientAddress: '127.0.0.1:5000',
      startedAt: '2026-04-23T12:00:00.000Z'
    }
  ], 'session-1', 0);

  const row = findFirst(table, node => node.tagName === 'tr' && node.dataset.sessionId === 'session-1');
  assert.equal(table.className, 'request-table');
  assert.equal(row.tabIndex, 0);
  assert.equal(row.attributes['aria-current'], 'true');
  assert.equal(row.attributes['aria-selected'], undefined);
});

test('buildSelectedSessionLabel prefers loaded session details for active selection', () => {
  const ctx = loadWebHelpers();

  const activeSession = ctx.resolveActiveSessionSummary(
    [{ sessionId: 'session-1', requestMethod: '', requestPath: '', clientAddress: '' }],
    [],
    'session-1',
    0,
    {
      sessionId: 'session-1',
      clientAddress: '127.0.0.1:54321',
      latestRequest: {
        request: {
          method: 'POST',
          path: '/v1/messages',
          query: 'limit=10'
        }
      }
    }
  );

  const label = ctx.buildSelectedSessionLabel(
    activeSession,
    'session-1'
  );

  assert.equal(label, 'POST /v1/messages?limit=10');
  assert.equal(activeSession.clientAddress, '127.0.0.1:54321');
});

test('calculateAverageDuration ignores missing durations and rounds the average', () => {
  const ctx = loadWebHelpers();

  const avg = ctx.calculateAverageDuration([
    { durationMs: 100 },
    { durationMs: null },
    { durationMs: 301 }
  ]);

  assert.equal(avg, 201);
  assert.equal(ctx.calculateAverageDuration([{ durationMs: null }]), null);
});

test('buildRouteHeaderViewModel splits route health from active selection context', () => {
  const ctx = loadWebHelpers();

  const model = ctx.buildRouteHeaderViewModel(
    'route-a',
    [
      {
        sessionId: 's2',
        listenerAddress: '127.0.0.1:9000',
        targetAddress: 'api.example.com:443',
        clientAddress: '127.0.0.1:55000',
        durationMs: 150,
        pendingCount: 2,
        requestMethod: 'GET',
        requestPath: '/health',
        responseStatusCode: '200',
        startedAt: '2026-03-17T10:00:00.000Z',
        live: false
      },
      {
        sessionId: 's1',
        listenerAddress: '127.0.0.1:9000',
        targetAddress: 'api.example.com:443',
        clientAddress: '127.0.0.1:54000',
        durationMs: null,
        pendingCount: 1,
        requestMethod: 'POST',
        requestPath: '/v1/messages',
        responseStatusCode: '',
        startedAt: '2026-03-17T10:01:00.000Z',
        live: true
      }
    ],
    [
      {
        sessionId: 's1',
        routeId: 'route-a',
        exchangeIndex: 0,
        requestMethod: 'POST',
        requestPath: '/v1/messages',
        responseStatusCode: '',
        clientAddress: '127.0.0.1:54000',
        durationMs: null,
        startedAt: '2026-03-17T10:01:00.000Z'
      },
      {
        sessionId: 's2',
        routeId: 'route-a',
        exchangeIndex: 0,
        requestMethod: 'GET',
        requestPath: '/health',
        responseStatusCode: '200',
        clientAddress: '127.0.0.1:55000',
        durationMs: 150,
        startedAt: '2026-03-17T10:00:00.000Z'
      }
    ],
    's1',
    0,
    null
  );

  assert.equal(model.total, 2);
  assert.equal(model.liveCount, 1);
  assert.equal(model.pendingCount, 3);
  assert.equal(model.avgDurationMs, 150);
  assert.equal(model.activeSelection.clientAddress, '127.0.0.1:54000');
  assert.equal(model.activeSelection.statusCode, '');
  assert.equal(model.activeSelection.durationMs, null);
});

test('buildIcon returns an svg element with the requested name', () => {
  const ctx = loadWebHelpers();

  const svg = ctx.buildIcon('search');

  assert.equal(svg.tagName, 'svg');
  assert.equal(svg.attributes.class, 'icon');
  assert.equal(svg.attributes.viewBox, '0 0 24 24');
  assert.equal(svg.attributes['aria-hidden'], 'true');
  assert.ok(svg.innerHTML.includes('circle'));
});

test('buildIcon falls back to a generic glyph for an unknown name', () => {
  const ctx = loadWebHelpers();

  const unknown = ctx.buildIcon('definitely-not-an-icon');
  const fallback = ctx.buildIcon('file');

  assert.equal(unknown.innerHTML, fallback.innerHTML);
});

test('buildSkeleton renders the requested row count', () => {
  const ctx = loadWebHelpers();

  const skeleton = ctx.buildSkeleton('table', 5);

  assert.equal(skeleton.className, 'skeleton skeleton-table');
  assert.equal(skeleton.attributes['aria-hidden'], 'true');
  assert.equal(skeleton.children.length, 5);
  assert.ok(skeleton.children.every(row => row.className === 'skeleton-row'));
  assert.ok(skeleton.children[0].children.every(line => line.className.startsWith('skeleton-line')));

  const unknownVariant = ctx.buildSkeleton('nope', 0);
  assert.equal(unknownVariant.className, 'skeleton skeleton-table');
  assert.equal(unknownVariant.children.length, 1);
});

test('buildErrorState renders the message and wires the retry action', () => {
  const ctx = loadWebHelpers();
  let retries = 0;

  const state = ctx.buildErrorState('Could not load this data.', 'Retry', () => { retries += 1; });

  assert.equal(state.className, 'error-state');
  assert.equal(state.attributes.role, 'alert');
  const message = state.children.find(child => child.className === 'error-state-message');
  assert.equal(message.textContent, 'Could not load this data.');

  const retryButton = state.children.find(child => child.dataset.action === 'retry');
  assert.ok(retryButton, 'expected a retry button');
  retryButton.listeners.click();
  assert.equal(retries, 1);

  const withoutRetry = ctx.buildErrorState('Could not load this data.', 'Retry', null);
  assert.equal(withoutRetry.children.some(child => child.dataset.action === 'retry'), false);
});

test('hydrateStaticIcons wires every data-icon button', () => {
  const ctx = loadWebHelpers();

  const iconOnly = ctx.document.getElementById('add-route-btn');
  iconOnly.dataset.icon = 'plus';
  iconOnly.setAttribute('aria-label', 'Add route');

  const labelled = ctx.document.getElementById('body-view-modal-copy-body-btn');
  labelled.dataset.icon = 'copy';
  labelled.dataset.iconLabel = 'Copy body';

  const untouched = ctx.document.getElementById('route-search');

  const hydrated = ctx.hydrateStaticIcons(ctx.document);

  assert.equal(hydrated, 2);

  assert.equal(iconOnly.children.length, 1);
  assert.equal(iconOnly.children[0].tagName, 'svg');
  assert.equal(iconOnly.classList.contains('icon-only'), true);
  assert.equal(iconOnly.attributes['aria-label'], 'Add route');

  assert.equal(labelled.children.length, 2);
  assert.equal(labelled.children[0].tagName, 'svg');
  assert.equal(labelled.children[1].className, 'button-label');
  assert.equal(labelled.children[1].textContent, 'Copy body');
  assert.equal(labelled.classList.contains('icon-only'), false);

  assert.equal(untouched.children.length, 0);
});

test('buildOverviewViewModel computes the error rate per route', () => {
  const ctx = loadWebHelpers();

  const viewModel = ctx.buildOverviewViewModel({
    windowMinutes: 60,
    totals: { requests: 10, errors: 2, clientErrors: 1, p50Ms: 120, p95Ms: 900 },
    routes: [
      { routeId: 'route-a', listener: '127.0.0.1:9000', target: 'a.example.com:443',
        status: 'healthy', requests: 8, errors: 0, clientErrors: 1, sparkline: [1, 2, 5] },
      { routeId: 'route-b', listener: '127.0.0.1:9001', target: 'b.example.com:443',
        status: 'failing', requests: 2, errors: 2, clientErrors: 0, sparkline: [0, 2] }
    ],
    slowestPaths: [{ method: 'GET', path: '/slow', routeId: 'route-a', p95Ms: 900, count: 3 }]
  });

  assert.equal(viewModel.empty, false);
  assert.equal(viewModel.windowMinutes, 60);
  assert.equal(viewModel.totals.requests, 10);
  assert.equal(viewModel.totals.errorRate, 0.2);

  assert.equal(viewModel.routes[0].routeId, 'route-a');
  assert.equal(viewModel.routes[0].errorRate, 0);
  assert.equal(viewModel.routes[1].routeId, 'route-b');
  assert.equal(viewModel.routes[1].errorRate, 1);

  assert.equal(viewModel.slowestPaths.length, 1);
  assert.equal(viewModel.slowestPaths[0].path, '/slow');
  assert.equal(viewModel.slowestPaths[0].count, 3);
});

test('buildOverviewViewModel marks a route as degraded above the error threshold', () => {
  const ctx = loadWebHelpers();

  const viewModel = ctx.buildOverviewViewModel({
    windowMinutes: 15,
    totals: { requests: 3, errors: 1 },
    routes: [
      { routeId: 'healthy-route', status: 'healthy', requests: 1, errors: 0, sparkline: [] },
      { routeId: 'degraded-route', status: 'degraded', requests: 1, errors: 0, sparkline: [] },
      { routeId: 'failing-route', status: 'failing', requests: 1, errors: 1, sparkline: [] },
      { routeId: 'idle-route', status: 'idle', requests: 0, errors: 0, sparkline: [] }
    ],
    slowestPaths: []
  });

  const byId = Object.fromEntries(viewModel.routes.map(route => [route.routeId, route]));
  assert.equal(byId['healthy-route'].degraded, false);
  assert.equal(byId['degraded-route'].degraded, true);
  assert.equal(byId['failing-route'].degraded, true);
  assert.equal(byId['idle-route'].degraded, false);
  assert.equal(byId['idle-route'].errorRate, 0);
});

test('buildSparkline renders one point per bucket', () => {
  const ctx = loadWebHelpers();

  const sparkline = ctx.buildSparkline([0, 3, 1, 6], { width: 80, height: 20 });

  assert.equal(sparkline.tagName, 'svg');
  assert.equal(sparkline.attributes['aria-hidden'], 'true');
  assert.equal(sparkline.children.length, 4);
  assert.equal(sparkline.children[0].attributes.class, 'sparkline-bar sparkline-bar-empty');
  assert.equal(sparkline.children[3].attributes.class, 'sparkline-bar');
  // The tallest bucket fills the full height.
  assert.equal(sparkline.children[3].attributes.height, '20');
  assert.equal(sparkline.children[3].attributes.y, '0');

  assert.equal(ctx.buildSparkline([], {}).children.length, 0);
});

test('buildOverviewViewModel returns an empty state flag when there is no traffic', () => {
  const ctx = loadWebHelpers();

  const viewModel = ctx.buildOverviewViewModel({
    windowMinutes: 1440,
    totals: { requests: 0, errors: 0, p50Ms: null, p95Ms: null },
    routes: [{ routeId: 'route-a', status: 'idle', requests: 0, errors: 0, sparkline: [0, 0] }],
    slowestPaths: []
  });

  assert.equal(viewModel.empty, true);
  assert.equal(viewModel.totals.errorRate, 0);
  assert.equal(viewModel.routes[0].status, 'idle');

  const missingPayload = ctx.buildOverviewViewModel(null);
  assert.equal(missingPayload.empty, true);
  assert.equal(missingPayload.routes.length, 0);
  assert.equal(missingPayload.slowestPaths.length, 0);
});

function requestRow(overrides = {}) {
  return {
    sessionId: overrides.sessionId || 's-1',
    exchangeIndex: 0,
    routeId: 'route-a',
    requestMethod: 'GET',
    requestPath: '/one',
    responseStatusCode: '200',
    durationMs: 100,
    responseSizeBytes: 100,
    clientAddress: '127.0.0.1:1',
    startedAt: '2026-08-21T12:00:00Z',
    ...overrides
  };
}

test('sortRequestRows orders by duration in both directions', () => {
  const ctx = loadWebHelpers();
  const rows = [
    requestRow({ sessionId: 's-a', durationMs: 500 }),
    requestRow({ sessionId: 's-b', durationMs: 20 }),
    requestRow({ sessionId: 's-c', durationMs: 1500 })
  ];

  const descending = ctx.sortRequestRows(rows, 'duration', 'desc');
  assert.deepEqual(Array.from(descending, row => row.sessionId), ['s-c', 's-a', 's-b']);

  const ascending = ctx.sortRequestRows(rows, 'duration', 'asc');
  assert.deepEqual(Array.from(ascending, row => row.sessionId), ['s-b', 's-a', 's-c']);

  // An unknown key leaves the server order untouched.
  assert.deepEqual(
    Array.from(ctx.sortRequestRows(rows, 'nope', 'desc'), row => row.sessionId),
    ['s-a', 's-b', 's-c']
  );
  // The input array is not mutated.
  assert.deepEqual(Array.from(rows, row => row.sessionId), ['s-a', 's-b', 's-c']);
});

test('sortRequestRows keeps a stable order for equal keys', () => {
  const ctx = loadWebHelpers();
  const rows = [
    requestRow({ sessionId: 's-a', durationMs: 100 }),
    requestRow({ sessionId: 's-b', durationMs: 100 }),
    requestRow({ sessionId: 's-c', durationMs: 100 }),
    requestRow({ sessionId: 's-d', durationMs: 900 })
  ];

  assert.deepEqual(
    Array.from(ctx.sortRequestRows(rows, 'duration', 'desc'), row => row.sessionId),
    ['s-d', 's-a', 's-b', 's-c']
  );
  assert.deepEqual(
    Array.from(ctx.sortRequestRows(rows, 'duration', 'asc'), row => row.sessionId),
    ['s-a', 's-b', 's-c', 's-d']
  );
});

test('latencyToneForMs returns neutral, warn and danger at thresholds', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.latencyToneForMs(0), 'neutral');
  assert.equal(ctx.latencyToneForMs(499), 'neutral');
  assert.equal(ctx.latencyToneForMs(500), 'warn');
  assert.equal(ctx.latencyToneForMs(1999), 'warn');
  assert.equal(ctx.latencyToneForMs(2000), 'danger');
  assert.equal(ctx.latencyToneForMs(null), null);
  assert.equal(ctx.latencyToneForMs('oops'), null);

  assert.equal(ctx.latencyClass(50), 'latency-neutral');
  assert.equal(ctx.latencyClass(500), 'latency-warn');
  assert.equal(ctx.latencyClass(2000), 'latency-danger');
  assert.equal(ctx.latencyClass(null), 'muted');
  assert.equal(ctx.durationMetricClass(120), '');
  assert.equal(ctx.durationMetricClass(800), 'stat-warn');
  assert.equal(ctx.durationMetricClass(3000), 'stat-danger');
});

test('filtered empty state keeps the filter toolbar', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({
    requestRows: [],
    requestFacets: { totalRequests: 4, methods: ['GET'], statusCodes: ['200'] },
    requestSearchValue: 'nothing-matches',
    requestMethodFilterValue: '',
    requestStatusCodeFilterValue: '',
    searchAllRoutes: false,
    activeSession: 's-1',
    activeExchangeIndex: 0
  });

  ctx.renderRequestTable();
  const container = ctx.document.getElementById('request-table');
  const search = container.querySelector('#request-search');
  assert.ok(search, 'search input stays visible');
  assert.equal(search.value, 'nothing-matches');
  assert.ok(container.querySelector('#request-method-filter'));
  assert.match(container.textContent, /No requests match/);

  assert.equal(ctx.clearSelectionIfFilteredOut(), true);
  assert.equal(ctx.getState('activeSession'), null);
  assert.match(ctx.document.getElementById('payloads').textContent, /hidden by the current filters/);
  assert.doesNotMatch(ctx.document.getElementById('payloads').textContent, /Select a route/);
});

test('palette options expose role option and active descendant', () => {
  const ctx = loadWebHelpers();
  const input = ctx.document.getElementById('command-palette-input');
  input.value = '';

  ctx.renderPaletteResults();
  const options = ctx.document.getElementById('command-palette-list').querySelectorAll('.palette-item');
  assert.ok(options.length > 1);
  assert.equal(options[0].getAttribute('role'), 'option');
  assert.equal(options[0].getAttribute('aria-selected'), 'true');
  assert.equal(options[1].getAttribute('aria-selected'), 'false');
  assert.equal(input.getAttribute('aria-activedescendant'), options[0].id);

  ctx.movePaletteSelection(1);
  assert.equal(options[0].getAttribute('aria-selected'), 'false');
  assert.equal(options[1].getAttribute('aria-selected'), 'true');
  assert.equal(input.getAttribute('aria-activedescendant'), options[1].id);
});

test('livePendingEvents ignores payloads that were dropped or released', () => {
  const ctx = loadWebHelpers();
  const events = [
    { type: 'PAYLOAD', pendingId: 'p-1' },
    { type: 'PAYLOAD', pendingId: 'p-2' },
    { type: 'PENDING_DROPPED', details: { pendingId: 'p-1' } }
  ];

  assert.deepEqual(Array.from(ctx.livePendingEvents({ events, pendingPayloads: [] }), e => e.pendingId), []);
  assert.deepEqual(Array.from(ctx.livePendingEvents({ events, pendingPayloads: [{ pendingId: 'p-2' }] }), e => e.pendingId), ['p-2']);
  assert.deepEqual(Array.from(ctx.livePendingEvents({ events }), e => e.pendingId), ['p-2']);
});

test('intercept panel renders under the exchange header with Forward original as primary', () => {
  const ctx = loadWebHelpers();
  const data = {
    sessionId: 's-1',
    events: [{ type: 'PAYLOAD', pendingId: 'p-1', direction: 'CLIENT_TO_TARGET', decoded: { startLine: 'GET /held HTTP/1.1' } }],
    pendingPayloads: [{ pendingId: 'p-1' }]
  };

  ctx.renderInterceptPanel(data);
  const container = ctx.document.getElementById('exchange-intercept');
  const panel = container.querySelector('.intercept-panel');
  assert.ok(panel, 'panel is mounted in #exchange-intercept');
  assert.match(panel.textContent, /Held by the proxy\. The client is waiting\./);
  const forward = panel.querySelector('[data-action="release-pending"]');
  const edit = panel.querySelector('[data-action="show-edit-pending"]');
  assert.equal(forward.className, 'primary');
  assert.equal(edit.className, 'secondary');
  assert.equal(panel.querySelector('[data-action="drop-pending"]').className, 'danger');
  assert.ok(container.querySelector('#editor'), 'the edit form opens next to the panel');

  ctx.renderInterceptPanel({ ...data, pendingPayloads: [] });
  assert.equal(container.children.length, 0);
});

test('renderRequestActions hides replay while the request is held', () => {
  const ctx = loadWebHelpers();
  const held = {
    sessionId: 's-1',
    routeId: 'route-a',
    events: [{ type: 'PAYLOAD', pendingId: 'p-1' }],
    pendingPayloads: [{ pendingId: 'p-1' }]
  };

  const actions = ctx.renderRequestActions(held, 0);
  assert.equal(actions.querySelector('[data-action="replay-payload"]'), null);
  assert.match(actions.textContent, /Replay is available after this request is forwarded or dropped\./);

  const released = ctx.renderRequestActions({ ...held, pendingPayloads: [] }, 0);
  assert.equal(released.querySelectorAll('[data-action="replay-payload"]').length, 2);
});

test('findNewestPendingSession returns the most recent session with pending payloads', () => {
  const ctx = loadWebHelpers();
  const sessions = [
    { sessionId: 'old', startedAt: '2026-12-17T01:00:00Z', pendingCount: 1 },
    { sessionId: 'new', startedAt: '2026-12-17T01:05:00Z', pendingCount: 2 },
    { sessionId: 'newest-done', startedAt: '2026-12-17T01:09:00Z', pendingCount: 0 }
  ];

  assert.equal(ctx.findNewestPendingSession(sessions).sessionId, 'new');
  assert.equal(ctx.findNewestPendingSession([{ sessionId: 'x', pendingCount: 0 }]), null);
  assert.equal(ctx.findNewestPendingSession([]), null);
});

test('pending badge jumps to the newest pending request', async () => {
  const ctx = loadWebHelpers();
  const badge = ctx.buildRoutePendingBadge(2);
  assert.equal(badge.tagName, 'button');
  assert.equal(badge.dataset.action, 'jump-to-pending');
  assert.match(badge.getAttribute('aria-label'), /Go to pending request/);

  ctx.patchState({
    activeRoute: 'route-a',
    allSessions: [
      { sessionId: 's-old', routeId: 'route-a', startedAt: '2026-12-17T01:00:00Z', pendingCount: 1 },
      { sessionId: 's-new', routeId: 'route-a', startedAt: '2026-12-17T01:02:00Z', pendingCount: 1 },
      { sessionId: 's-other', routeId: 'route-b', startedAt: '2026-12-17T01:03:00Z', pendingCount: 1 }
    ]
  });
  const selected = [];
  ctx.selectSession = async (sessionId, exchangeIndex) => { selected.push([sessionId, exchangeIndex]); };
  await ctx.jumpToNewestPending();
  assert.deepEqual(selected, [['s-new', 0]]);
});

test('humanizeDirection maps CLIENT_TO_TARGET and TARGET_TO_CLIENT', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.humanizeDirection('CLIENT_TO_TARGET'), 'Client \u2192 Target');
  assert.equal(ctx.humanizeDirection('TARGET_TO_CLIENT'), 'Target \u2192 Client');
  assert.equal(ctx.humanizeDirection('OTHER'), 'OTHER');
});

test('pluralize chunk count', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.pluralizeChunks(1), '1 chunk');
  assert.equal(ctx.pluralizeChunks(3), '3 chunks');
  assert.equal(ctx.pluralizeChunks(0), '0 chunks');
});

test('error status persists until dismissed', () => {
  const ctx = loadWebHelpers();

  assert.equal(ctx.statusDismissDelay('error'), 0);
  assert.equal(ctx.statusDismissDelay('success'), 5000);

  let dismissed = 0;
  const banner = ctx.buildStatusBanner({ type: 'error', text: 'Route failed' }, () => { dismissed += 1; });
  assert.equal(banner.getAttribute('role'), 'alert');
  const button = banner.children[1];
  assert.equal(button.getAttribute('aria-label'), 'Dismiss notification');
  assert.match(button.textContent, /Dismiss/);
  button.listeners.click();
  assert.equal(dismissed, 1);

  const ok = ctx.buildStatusBanner({ type: 'success', text: 'Saved' }, null);
  assert.equal(ok.getAttribute('role'), 'status');
});

test('buildRequestTableElement applies the compact density class', () => {
  const ctx = loadWebHelpers();
  const rows = [requestRow()];

  const compact = ctx.buildRequestTableElement(rows, null, 0, false, { density: 'compact' });
  assert.equal(compact.className, 'request-table request-table-compact');
  assert.equal(compact.dataset.density, 'compact');

  const comfortable = ctx.buildRequestTableElement(rows, null, 0, false, { density: 'comfortable' });
  assert.equal(comfortable.className, 'request-table');
  assert.equal(comfortable.dataset.density, 'comfortable');

  // An unknown density falls back to comfortable.
  assert.equal(ctx.buildRequestTableElement(rows, null, 0, false, {}).dataset.density, 'comfortable');
});

test('buildRequestTableElement marks the active sort column', () => {
  const ctx = loadWebHelpers();
  const rows = [requestRow()];

  const table = ctx.buildRequestTableElement(rows, null, 0, false, {
    sortKey: 'duration',
    sortDirection: 'asc'
  });
  const headers = table.querySelectorAll('th');
  assert.equal(headers.length, 7);

  const durationHeader = headers.find(header => header.dataset.sortKey === 'duration');
  assert.equal(durationHeader.attributes['aria-sort'], 'ascending');
  assert.equal(durationHeader.classList.contains('is-sorted'), true);
  const durationBtn = durationHeader.querySelector('button.sort-header-btn');
  assert.ok(durationBtn);
  assert.equal(durationBtn.dataset.action, 'sort-requests');
  assert.equal(durationBtn.dataset.sortKey, 'duration');

  const pathHeader = headers.find(header => header.dataset.sortKey === 'path');
  assert.equal(pathHeader.attributes['aria-sort'], 'none');
  assert.equal(pathHeader.classList.contains('is-sorted'), false);

  // The route column only appears when the table shows every route.
  const withRoute = ctx.buildRequestTableElement(rows, null, 0, true, {});
  assert.equal(withRoute.querySelectorAll('th').length, 8);
});

test('buildPaletteCommands includes one command per route', () => {
  const ctx = loadWebHelpers();

  const withoutRoutes = ctx.buildPaletteCommands({});
  const routeCommands = withoutRoutes.filter(command => command.id.startsWith('open-route:'));
  assert.equal(routeCommands.length, 0);
  assert.ok(withoutRoutes.some(command => command.label === 'Go to Overview'));
  assert.ok(withoutRoutes.some(command => command.label === 'Clear filters'));
  assert.ok(withoutRoutes.some(command => command.label === 'Toggle theme'));

  const withRoutes = ctx.buildPaletteCommands({
    proxyConfig: { routes: [{ id: 'route-a' }, { id: 'route-b' }] }
  });
  const openCommands = withRoutes.filter(command => command.id.startsWith('open-route:'));
  assert.equal(openCommands.length, 2);
  assert.deepEqual(Array.from(openCommands, command => command.label),
    ['Open route: route-a', 'Open route: route-b']);
  assert.ok(openCommands.every(command => typeof command.run === 'function'));
});

test('filterPaletteCommands matches on the command label', () => {
  const ctx = loadWebHelpers();
  const commands = ctx.buildPaletteCommands({
    proxyConfig: { routes: [{ id: 'payments-api' }, { id: 'billing-api' }] }
  });

  assert.deepEqual(
    Array.from(ctx.filterPaletteCommands(commands, 'payments'), command => command.label),
    ['Open route: payments-api', 'Toggle intercept: payments-api']
  );
  // The match ignores case and surrounding blanks.
  assert.deepEqual(
    Array.from(ctx.filterPaletteCommands(commands, '  THEME  '), command => command.label),
    ['Toggle theme']
  );
  assert.equal(ctx.filterPaletteCommands(commands, '').length, commands.length);
  assert.equal(ctx.filterPaletteCommands(commands, 'no-such-command').length, 0);
  assert.equal(ctx.filterPaletteCommands(null, 'x').length, 0);
});

test('buildInterceptToggle reflects enabled state', () => {
  const ctx = loadWebHelpers();

  const off = ctx.buildInterceptToggle('route-a', false);
  assert.equal(off.dataset.action, 'toggle-route-intercept');
  assert.equal(off.dataset.routeId, 'route-a');
  assert.equal(off.dataset.enabled, 'false');
  assert.equal(off.attributes['aria-pressed'], 'false');
  assert.equal(off.querySelector('.button-label').textContent, 'Intercept');
  assert.ok(!String(off.className).includes('is-on'));

  const on = ctx.buildInterceptToggle('route-a', true);
  assert.equal(on.dataset.enabled, 'true');
  assert.equal(on.attributes['aria-pressed'], 'true');
  assert.equal(on.querySelector('.button-label').textContent, 'Intercepting');
  assert.ok(String(on.className).includes('is-on'));

  assert.equal(ctx.interceptToastText('route-a', true), 'Intercept on for route-a');
  assert.equal(ctx.interceptToastText('route-a', false), 'Intercept off for route-a');

  const config = { interceptMode: 'NONE', routes: [{ id: 'route-a', interceptEnabled: false }, { id: 'route-b' }] };
  const updated = ctx.replaceConfigRoute(config, { id: 'route-a', interceptEnabled: true });
  assert.equal(updated.routes[0].interceptEnabled, true);
  assert.equal(updated.routes[1].id, 'route-b');
  assert.equal(config.routes[0].interceptEnabled, false);
  assert.equal(ctx.isRouteInterceptEnabled('route-a', updated), true);
  assert.equal(ctx.isRouteInterceptEnabled('route-b', updated), false);
});

test('buildRouteListItem shows Intercepting badge when enabled', () => {
  const ctx = loadWebHelpers();
  const route = { routeId: 'route-a', sessions: [], status: 'closed', requestCount: 0 };

  ctx.patchState({ proxyConfig: { routes: [{ id: 'route-a', interceptEnabled: false }] } });
  assert.equal(ctx.buildRouteListItem(route, 'route-a').querySelector('.pill.intercepting'), null);

  ctx.patchState({ proxyConfig: { routes: [{ id: 'route-a', interceptEnabled: true }] } });
  const badge = ctx.buildRouteListItem(route, 'route-a').querySelector('.pill.intercepting');
  assert.ok(badge);
  assert.equal(badge.attributes['aria-label'], 'Intercepting');
  assert.ok(badge.querySelector('svg'));
});

test('palette includes Toggle intercept command per route', () => {
  const ctx = loadWebHelpers();
  const commands = ctx.buildPaletteCommands({
    proxyConfig: { routes: [{ id: 'route-a', interceptEnabled: true }, { id: 'route-b' }] }
  });
  const toggles = commands.filter(command => command.id.startsWith('toggle-intercept:'));
  assert.deepEqual(Array.from(toggles, command => command.label),
    ['Toggle intercept: route-a', 'Toggle intercept: route-b']);
  assert.deepEqual(Array.from(toggles, command => command.hint), ['Intercepting', 'Intercept']);
  assert.ok(toggles.every(command => typeof command.run === 'function'));
});

test('clampSplitRatio keeps ratio between 0.3 and 0.7', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.clampSplitRatio(0.5), 0.5);
  assert.equal(ctx.clampSplitRatio(0.1), 0.3);
  assert.equal(ctx.clampSplitRatio(0.95), 0.7);
  assert.equal(ctx.clampSplitRatio('0.6'), 0.6);
  assert.equal(ctx.clampSplitRatio(0.35000000000000003), 0.35);
  assert.equal(ctx.clampSplitRatio(null), 0.5);
  assert.equal(ctx.clampSplitRatio(''), 0.5);
  assert.equal(ctx.clampSplitRatio('not-a-number'), 0.5);
});

test('formatReplayOutcome includes destination, status and duration', () => {
  const ctx = loadWebHelpers();
  assert.equal(
    ctx.formatReplayOutcome({ destination: 'listener', responseStatusCode: 200, durationMillis: 23 }),
    'Sent via proxy \u2192 200 in 23 ms'
  );
  assert.equal(
    ctx.formatReplayOutcome({ destination: 'target', responseStatusCode: 503, durationMillis: 140 }),
    'Sent to target \u2192 503 in 140 ms'
  );
});

test('formatReplayOutcome handles null status code', () => {
  const ctx = loadWebHelpers();
  assert.equal(
    ctx.formatReplayOutcome({ destination: 'target', responseStatusCode: null, durationMillis: 5 }),
    'Sent to target \u2192 no HTTP status in 5 ms'
  );
});

test('buildReplayResponseView renders status, headers and body', () => {
  const ctx = loadWebHelpers();
  const raw = 'HTTP/1.1 201 Created\r\nContent-Type: application/json\r\n\r\n{"id":7}';
  const view = ctx.buildReplayResponseView({
    destination: 'listener',
    responseStatusCode: 201,
    durationMillis: 12,
    responseBase64: Buffer.from(raw, 'utf8').toString('base64'),
    responseTruncated: false
  });

  assert.equal(view.querySelector('.replay-response-title').textContent, 'Response');
  const badge = view.querySelector('.status-badge');
  assert.equal(badge.textContent, '201');
  assert.ok(String(badge.className).includes('status-2xx'));
  assert.equal(view.querySelector('.replay-response-head').textContent,
    'HTTP/1.1 201 Created\r\nContent-Type: application/json');
  assert.equal(view.querySelector('.replay-response-body').textContent, '{\n  "id": 7\n}');
  assert.equal(view.querySelector('.replay-response-note'), null);

  const truncated = ctx.buildReplayResponseView({
    destination: 'target', responseStatusCode: null, durationMillis: 1,
    responseBase64: Buffer.from('PONG', 'utf8').toString('base64'), responseTruncated: true
  });
  assert.equal(truncated.querySelector('.status-badge'), null);
  assert.equal(truncated.querySelector('.replay-response-body').textContent, 'PONG');
  assert.equal(truncated.querySelector('.replay-response-note').textContent, 'Response truncated at 1 MiB');

  const empty = ctx.buildReplayResponseView({ destination: 'target', responseStatusCode: null, durationMillis: 1, responseBase64: '' });
  assert.equal(empty.querySelector('.replay-response-empty').textContent, 'No response bytes received.');
});

test('exchange header shows method, path, status and duration in one line', () => {
  const ctx = loadWebHelpers();
  const selection = {
    empty: false,
    clientAddress: '127.0.0.1:5000',
    statusCode: '404',
    durationMs: 42,
    startedAt: '2026-12-17T01:00:00Z',
    requestMethod: 'GET',
    requestPath: '/orders/7',
    notes: 'flaky'
  };

  const closed = ctx.buildExchangeHeader(selection, false);
  assert.equal(closed.children.length, 1, 'the header has a single row');
  assert.equal(closed.querySelector('.exchange-header-path').textContent, '/orders/7');
  assert.equal(closed.querySelector('.method-badge').textContent, 'GET');
  assert.equal(closed.querySelector('.status-badge').textContent, '404');
  assert.equal(closed.querySelector('.exchange-header-duration').textContent, '42 ms');
  assert.doesNotMatch(closed.textContent, /127\.0\.0\.1:5000/);
  const toggle = closed.querySelector('[data-action="toggle-session-notes"]');
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  assert.ok(String(toggle.className).includes('has-note'));
  assert.equal(closed.querySelector('#session-notes-input'), null);

  const open = ctx.buildExchangeHeader(selection, true);
  assert.equal(open.querySelector('[data-action="toggle-session-notes"]').attributes['aria-expanded'], 'true');
  assert.equal(ctx.buildSessionNotesSection('flaky').querySelector('#session-notes-input').value, 'flaky');

  const pending = ctx.buildExchangeHeader({ ...selection, statusCode: '', durationMs: null }, false);
  assert.match(pending.querySelector('.exchange-header-status').textContent, /Waiting for response/);
  assert.equal(pending.querySelector('.exchange-header-duration'), null);

  const empty = ctx.buildExchangeHeader({ empty: true, clientAddress: 'Select a request above to inspect its payloads and timing.' });
  assert.equal(empty.querySelector('.exchange-header-empty').textContent, 'Select a request above to inspect its payloads and timing.');
});

test('inspector uses a horizontal split with the list on the left and remembers the width', () => {
  const ctx = loadWebHelpers();
  const store = new Map();
  ctx.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  };
  const workspace = ctx.document.getElementById('route-workspace');
  const splitVars = {};
  workspace.style = { setProperty: (name, value) => { splitVars[name] = value; } };

  assert.equal(ctx.getStoredSplitRatio(), 0.5, 'the list and the inspector share the width until the splitter is dragged');
  assert.equal(ctx.applySplitRatio(0.4), 0.4);
  assert.equal(splitVars['--split-list'], '0.4fr');
  assert.equal(splitVars['--split-detail'], '0.6000fr');
  assert.equal(store.get('tcpmon-split-ratio-h'), '0.4');
  assert.equal(ctx.getStoredSplitRatio(), 0.4);

  assert.equal(ctx.nextSplitRatioForKey(0.5, 'ArrowLeft'), 0.45);
  assert.equal(ctx.nextSplitRatioForKey(0.5, 'ArrowRight'), 0.55);
  assert.equal(ctx.nextSplitRatioForKey(0.5, 'Home'), 0.3);
  assert.equal(ctx.nextSplitRatioForKey(0.5, 'End'), 0.7);
  assert.equal(ctx.nextSplitRatioForKey(0.5, 'ArrowUp'), null, 'a vertical divider ignores up and down');

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /id="workspace-splitter"[^>]*aria-orientation="vertical"/);
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /grid-template-columns:\s*minmax\(0, var\(--split-list, 0\.5fr\)\)\s*12px\s*minmax\(0, var\(--split-detail, 0\.5fr\)\)/);
  assert.match(css, /cursor: col-resize/);
});

test('the workspace uses the full window: no width cap, and the list card fills its pane', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  const contentRules = [...css.matchAll(/^\s*\.content \{([^}]*)\}/gm)].map(match => match[1]);
  assert.ok(contentRules.length > 0);
  assert.ok(contentRules.every(rule => !/max-width/.test(rule)), 'the content column must not cap its width');
  assert.match(css, /\.workspace-list > \.table-card \{\s*display: flex;\s*flex-direction: column;\s*flex: 1 0 auto;/);
  assert.match(css, /\.layout:not\(\.body-focus\) \.workspace-list \.request-table-scroll \{\s*flex: 1 0 160px;\s*max-height: none;/);
});

test('inspector renders as a drawer at narrow widths and Esc returns focus to the selected row', () => {
  const ctx = loadWebHelpers();
  let narrow = false;
  ctx.matchMedia = () => ({ matches: narrow });
  const workspace = ctx.document.getElementById('route-workspace');
  const list = ctx.document.getElementById('request-table');
  const row = ctx.document.createElement('tr');
  row.className = 'session-entry active';
  list.appendChild(row);

  assert.equal(ctx.openInspectorDrawer(), false, 'wide screens always show the inspector');
  assert.equal(workspace.classList.contains('inspector-open'), false);

  narrow = true;
  assert.equal(ctx.openInspectorDrawer(), true);
  assert.equal(workspace.classList.contains('inspector-open'), true);
  assert.equal(ctx.document.getElementById('inspector-close-btn').focused, true);

  assert.equal(ctx.closeInspectorDrawer(), true);
  assert.equal(workspace.classList.contains('inspector-open'), false);
  assert.equal(row.focused, true);
  assert.equal(ctx.closeInspectorDrawer(), false, 'Esc falls through to other handlers when no drawer is open');

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /id="inspector-close-btn"[^>]*data-action="close-inspector"[^>]*data-icon-label="Back to requests"/);
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /\.route-workspace\.inspector-open \.workspace-detail \{\s*display: flex;\s*position: fixed;/);
});

test('arrow keys select the next request row', () => {
  const ctx = loadWebHelpers();
  const table = ctx.buildRequestTableElement([
    requestRow({ sessionId: 's-1', exchangeIndex: 0 }),
    requestRow({ sessionId: 's-2', exchangeIndex: 0 })
  ], 's-1', 0);
  ctx.document.getElementById('request-table').replaceChildren(table);
  const rows = ctx.document.querySelectorAll('tr.session-entry');
  let prevented = false;
  const selected = [];
  const event = { key: 'ArrowDown', target: rows[0], preventDefault: () => { prevented = true; } };

  const handled = ctx.moveListFocus(event, 'tr.session-entry', { select: true, onSelect: row => selected.push(row.dataset.sessionId) });

  assert.equal(handled, true);
  assert.equal(prevented, true);
  assert.deepEqual(selected, ['s-2']);
});

function renderRequestListForKeys(ctx, rows, activeSessionId) {
  ctx.patchState({ requestRows: rows, activeSession: activeSessionId, activeExchangeIndex: 0, activeRoute: 'route-a', searchAllRoutes: true });
  const table = ctx.buildRequestTableElement(rows, activeSessionId, 0);
  ctx.document.getElementById('request-table').replaceChildren(table);
  const selected = [];
  ctx.selectRequestRowAndKeepFocus = async row => { selected.push(row.dataset.sessionId); };
  const rowFor = sessionId => ctx.document.querySelector(`tr.session-entry[data-session-id="${sessionId}"]`);
  return { selected, rowFor };
}

function keyEvent(key, target, extra = {}) {
  const event = { key, target, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, prevented: false, ...extra };
  event.preventDefault = () => { event.prevented = true; };
  event.stopPropagation = () => { event.stopped = true; };
  return event;
}

test('j and k move the selected request row', () => {
  const ctx = loadWebHelpers();
  const { selected, rowFor } = renderRequestListForKeys(ctx, [
    requestRow({ sessionId: 's-1' }),
    requestRow({ sessionId: 's-2' }),
    requestRow({ sessionId: 's-3' })
  ], 's-2');
  const elsewhere = ctx.document.createElement('main');

  const down = keyEvent('j', elsewhere);
  assert.equal(ctx.handleRequestListKey(down), true, 'j works without focus on the list');
  assert.equal(down.prevented, true);
  assert.equal(ctx.handleRequestListKey(keyEvent('k', rowFor('s-2'))), true);
  assert.equal(ctx.handleRequestListKey(keyEvent('ArrowDown', rowFor('s-2'))), true, 'arrows keep working on a focused row');
  assert.deepEqual(selected, ['s-3', 's-1', 's-3'], 'j/k move from the selected row like the arrow keys');

  assert.equal(ctx.handleRequestListKey(keyEvent('j', ctx.document.createElement('input'))), false, 'typing j in a field is left alone');
  assert.equal(ctx.handleRequestListKey(keyEvent('ArrowDown', elsewhere)), false, 'arrows need a focused row');
  assert.equal(ctx.handleRequestListKey(keyEvent('j', elsewhere, { ctrlKey: true })), false);
  assert.deepEqual(selected, ['s-3', 's-1', 's-3']);
});

test('Enter focuses the inspector and Esc returns focus to the selected row', async () => {
  const ctx = loadWebHelpers();
  const { selected, rowFor } = renderRequestListForKeys(ctx, [requestRow({ sessionId: 's-1' }), requestRow({ sessionId: 's-2' })], 's-1');
  const session = { sessionId: 's-1', events: [], exchanges: [{ index: 0 }] };
  ctx.patchState({ lastLoadedSession: session, inspectorTab: 'timing' });
  const detail = ctx.document.createElement('div');
  detail.className = 'workspace-detail';
  const payloads = ctx.document.getElementById('payloads');
  detail.appendChild(payloads);
  ctx.renderPayloads({}, session);

  const enter = keyEvent('Enter', rowFor('s-1'));
  assert.equal(ctx.handleRequestListKey(enter), true);
  await new Promise(resolve => setTimeout(resolve, 0));
  const activeTab = payloads.querySelector('[role="tab"][aria-selected="true"]');
  assert.equal(activeTab.textContent, 'Timing');
  assert.equal(activeTab.focused, true, 'focus lands on the active inspector tab');
  assert.deepEqual(selected, [], 'Enter on the selected row does not reload it');

  rowFor('s-1').focused = false;
  assert.equal(ctx.handleRequestListKey(keyEvent('Escape', activeTab)), true);
  assert.equal(rowFor('s-1').focused, true);
  assert.equal(ctx.handleRequestListKey(keyEvent('Escape', ctx.document.createElement('main'))), false, 'Esc outside the inspector is not ours');
});

test('row context menu opens from keyboard and offers copy, replay, compare and filter actions', () => {
  const ctx = loadWebHelpers();
  const { rowFor } = renderRequestListForKeys(ctx, [
    requestRow({ sessionId: 's-1', targetAddress: 'api.example.com:443', responseStatusCode: '404', requestMethod: 'POST' }),
    requestRow({ sessionId: 's-2', exchangeIndex: null, requestMethod: '', responseStatusCode: '', failureReason: 'CONNECT' })
  ], 's-2');

  const event = keyEvent('F10', rowFor('s-1'), { shiftKey: true });
  assert.equal(ctx.handleRequestListKey(event), true);
  assert.equal(event.prevented, true);
  const menu = ctx.document.getElementById('row-context-menu-root').querySelector('[role="menu"]');
  assert.ok(menu);
  assert.equal(ctx.isRowContextMenuOpen(), true);
  const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
  assert.deepEqual(items.map(item => item.textContent), [
    'Copy as cURL',
    'Send via proxy',
    'Compare with selected',
    'Filter by host api.example.com',
    'Filter by status 404',
    'Filter by method POST'
  ]);
  assert.equal(items[0].focused, true, 'the first action takes focus');
  assert.equal(items[2].disabled, undefined, 'another row is selected, so compare is available');

  menu.listeners.keydown(keyEvent('ArrowDown', items[0]));
  assert.equal(items[1].focused, true);
  const escape = keyEvent('Escape', items[1]);
  menu.listeners.keydown(escape);
  assert.equal(escape.stopped, true, 'Esc closes the menu without reaching the inspector handler');
  assert.equal(ctx.isRowContextMenuOpen(), false);
  assert.equal(rowFor('s-1').focused, true, 'focus returns to the row');

  // A failed connection has no request to copy, replay or compare.
  ctx.handleRequestListKey(keyEvent('ContextMenu', rowFor('s-2')));
  const failedItems = Array.from(ctx.document.getElementById('row-context-menu-root').querySelectorAll('[role="menuitem"]'));
  assert.deepEqual(failedItems.filter(item => item.disabled).map(item => item.dataset.rowAction),
    ['copy-curl', 'replay', 'compare', 'filter-host', 'filter-status', 'filter-method']);
  ctx.closeRowContextMenu();
});

test('filter by status from the context menu applies the status filter', async () => {
  const ctx = loadWebHelpers();
  const { rowFor } = renderRequestListForKeys(ctx, [requestRow({ sessionId: 's-1', responseStatusCode: '502', targetAddress: '10.0.0.5:8080' })], 's-1');
  const loads = [];
  ctx.loadRequestsForRoute = async routeId => { loads.push(routeId); };
  ctx.renderRequestTable = () => {};

  ctx.openRowContextMenu(rowFor('s-1'));
  const menu = ctx.document.getElementById('row-context-menu-root').querySelector('[role="menu"]');
  await menu.querySelector('[data-row-action="filter-status"]').listeners.click();

  assert.equal(ctx.getState('requestStatusCodeFilterValue'), '502');
  assert.deepEqual(loads, [null], 'the list reloads across all routes with the new filter');
  assert.equal(ctx.isRowContextMenuOpen(), false);

  ctx.patchState({ requestSearchValue: '/orders host:old' });
  await ctx.applyRequestFilterFromRow('host', '10.0.0.5');
  assert.equal(ctx.getState('requestSearchValue'), '/orders host:10.0.0.5', 'filter by host writes a host: token');

  assert.equal(ctx.hostFromAddress('10.0.0.5:8080'), '10.0.0.5');
  assert.equal(ctx.hostFromAddress('[::1]:443'), '::1');
  assert.equal(ctx.hostFromAddress('payments.internal'), 'payments.internal');
});

test('parseFilterQuery extracts method, status, host and failed tokens and keeps free text', () => {
  const ctx = loadWebHelpers();
  const parsed = ctx.parseFilterQuery('  method:post /orders status:5XX host:api.internal failed:true  checkout ');
  assert.equal(parsed.method, 'POST');
  assert.equal(parsed.status, '5xx');
  assert.equal(parsed.host, 'api.internal');
  assert.equal(parsed.failed, true);
  assert.equal(parsed.q, '/orders checkout');
  assert.deepEqual(Array.from(parsed.tokens, token => token.key), ['method', 'status', 'host', 'failed']);

  const loose = ctx.parseFilterQuery('status:abc foo:bar method:GET method:PUT failed:no');
  assert.equal(loose.status, null, 'an invalid status stays as text');
  assert.equal(loose.method, 'PUT', 'the last token of a key wins');
  assert.equal(loose.failed, false);
  assert.equal(loose.q, 'status:abc foo:bar', 'unknown keys stay as free text');
  assert.deepEqual(Array.from(loose.tokens, token => token.key), ['method', 'failed']);

  assert.equal(ctx.parseFilterQuery('').q, '');
  assert.equal(ctx.setFilterToken('/orders host:old', 'host', 'new.internal'), '/orders host:new.internal');
  assert.equal(ctx.removeFilterToken('status:404 /orders status:abc', 'status'), '/orders status:abc');
});

test('status:5xx maps to a status class filter in the request query', async () => {
  const ctx = loadWebHelpers();
  const urls = [];
  ctx.fetchJson = async url => { urls.push(url); return url.startsWith('/api/requests?') ? { requests: [] } : {}; };
  ctx.patchState({
    requestSearchValue: 'status:5xx host:payments /charge',
    requestStatusCodeFilterValue: '200',
    requestMethodFilterValue: 'GET',
    requestFailedOnly: false
  });

  await ctx.loadRequestsForRoute('route-a');

  const requests = new URLSearchParams(urls.find(url => url.startsWith('/api/requests?')).split('?')[1]);
  assert.equal(requests.get('statusCode'), '5xx', 'the token wins over the status select');
  assert.equal(requests.get('method'), 'GET', 'toolbar filters without a token still apply');
  assert.equal(requests.get('host'), 'payments');
  assert.equal(requests.get('q'), '/charge');
  assert.equal(requests.get('failed'), null);
  const facets = new URLSearchParams(urls.find(url => url.startsWith('/api/request-facets?')).split('?')[1]);
  assert.equal(facets.get('statusCode'), null, 'facets keep counting the whole scope');
});

test('removing a filter chip updates the search text and reloads the list', async () => {
  const ctx = loadWebHelpers();
  ctx.patchState({ requestSearchValue: 'method:POST /orders status:404', activeRoute: 'route-a', searchAllRoutes: false });
  const toolbar = ctx.buildRequestToolbar(ctx.getState('requestSearchValue'), true);
  const chips = toolbar.querySelector('.filter-chips');
  assert.deepEqual(Array.from(chips.querySelectorAll('.filter-chip-label'), label => label.textContent), ['Method: POST', 'Status: 404']);
  const removeStatus = chips.querySelector('[data-filter-key="status"] .filter-chip-remove');
  assert.equal(removeStatus.dataset.action, 'remove-filter-chip');
  assert.equal(removeStatus.getAttribute('aria-label'), 'Remove status filter');

  const loads = [];
  ctx.loadRequestsForRoute = async routeId => { loads.push(routeId); };
  ctx.renderRequestTable = () => {};
  await ctx.removeFilterChip('status');

  assert.equal(ctx.getState('requestSearchValue'), 'method:POST /orders');
  assert.equal(ctx.document.getElementById('request-search').value, 'method:POST /orders');
  assert.deepEqual(loads, ['route-a']);
  assert.equal(ctx.buildFilterChips('/orders only text'), null, 'no chips without tokens');
});

test('platformModifierLabel returns ⌘ on macOS', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.platformModifierLabel('MacIntel'), '\u2318');
  assert.equal(ctx.platformModifierLabel('macOS'), '\u2318');
  assert.equal(ctx.platformModifierLabel('Win32'), 'Ctrl');
  assert.equal(ctx.platformModifierLabel(''), 'Ctrl');
});

test('palette includes request actions for the selected request', () => {
  const ctx = loadWebHelpers();
  const base = {
    activeRoute: 'route-a',
    activeSession: 's-1',
    activeExchangeIndex: 0,
    lastLoadedSession: { sessionId: 's-1', routeId: 'route-a' },
    allSessions: [{ sessionId: 's-1', routeId: 'route-a', startedAt: '2026-12-17T01:00:00Z', pendingCount: 1 }]
  };

  const held = ctx.buildPaletteCommands({ ...base, activePendingIds: ['p-1'] }).map(command => command.label);
  assert.ok(held.includes('Forward pending request'));
  assert.ok(held.includes('Drop pending request'));
  assert.ok(held.includes('Copy as cURL'));
  assert.ok(held.includes('Go to pending request'));
  assert.equal(held.includes('Send via proxy'), false);

  const done = ctx.buildPaletteCommands({
    ...base,
    activePendingIds: [],
    allSessions: [{ ...base.allSessions[0], pendingCount: 0 }]
  }).map(command => command.label);
  assert.ok(done.includes('Send via proxy'));
  assert.equal(done.includes('Forward pending request'), false);
  assert.equal(done.includes('Go to pending request'), false);

  const none = ctx.buildPaletteCommands({}).map(command => command.label);
  assert.equal(none.includes('Copy as cURL'), false);
  assert.equal(none.includes('Focus inspector'), false);

  const withRow = ctx.buildPaletteCommands({
    ...base,
    requestRows: [{ sessionId: 's-1', exchangeIndex: 0, targetAddress: 'api.example.com:443', responseStatusCode: '500', requestMethod: 'PUT' }]
  }).map(command => command.label);
  for (const label of ['Focus inspector', 'Next request', 'Previous request', 'Filter by host api.example.com', 'Filter by status 500', 'Filter by method PUT']) {
    assert.ok(withRow.includes(label), label);
  }
});

test('heldMsFromEvents measures release minus arrival', () => {
  const ctx = loadWebHelpers();
  const events = [
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', pendingId: 'p-1', timestamp: '2026-12-17T01:00:00.000Z' },
    { type: 'PENDING_RELEASED', details: { pendingId: 'p-1' }, timestamp: '2026-12-17T01:00:15.600Z' }
  ];
  assert.equal(ctx.heldMsFromEvents(events), 15600);
  assert.equal(ctx.heldMsFromEvents([
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-17T01:00:00.000Z' }
  ]), 0);
  assert.equal(ctx.heldMsFromEvents(null), 0);
});

test('calcTtfb excludes hold time', () => {
  const ctx = loadWebHelpers();
  const events = [
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', pendingId: 'p-1', timestamp: '2026-12-17T01:00:00.000Z' },
    { type: 'PENDING_RELEASED', details: { pendingId: 'p-1' }, timestamp: '2026-12-17T01:00:10.000Z' },
    { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-17T01:00:10.085Z' }
  ];
  assert.equal(ctx.calcTtfb(events), 85);
});

test('waterfall shows a held segment', () => {
  const ctx = loadWebHelpers();
  const html = ctx.renderWaterfall({
    startedAt: '2026-12-17T01:00:00.000Z',
    endedAt: '2026-12-17T01:00:10.120Z',
    events: [
      { type: 'CLIENT_CONNECTED', timestamp: '2026-12-17T01:00:00.000Z' },
      { type: 'TARGET_CONNECTED', timestamp: '2026-12-17T01:00:00.020Z' },
      { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', pendingId: 'p-1', timestamp: '2026-12-17T01:00:00.020Z' },
      { type: 'PENDING_RELEASED', details: { pendingId: 'p-1' }, timestamp: '2026-12-17T01:00:10.020Z' },
      { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-17T01:00:10.120Z' }
    ]
  });
  assert.match(html, /wf-bar-held/);
  assert.match(html, />Held<\/span>/);
  assert.match(html, />10\.0 s<\/span>/);
  assert.match(html, />100 ms<\/span>/);
  assert.match(html, /wf-row-total[\s\S]*>120 ms<\/span>/);
});

test('waterfall bars carry geometry as data attributes instead of inline styles', () => {
  const ctx = loadWebHelpers();
  const html = ctx.renderWaterfall({
    startedAt: '2026-12-17T01:00:00.000Z',
    endedAt: '2026-12-17T01:00:00.100Z',
    events: [
      { type: 'CLIENT_CONNECTED', timestamp: '2026-12-17T01:00:00.000Z' },
      { type: 'TARGET_CONNECTED', timestamp: '2026-12-17T01:00:00.020Z' },
      { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-17T01:00:00.020Z' },
      { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-17T01:00:00.100Z' }
    ]
  });
  assert.doesNotMatch(html, /style=/);
  assert.match(html, /class="wf-bar wf-bar-total" data-left="0" data-width="100"/);
});

test('applyWaterfallGeometry moves bar geometry into CSSOM styles', () => {
  const ctx = loadWebHelpers();
  const bar = { dataset: { left: '12.50', width: '40.00' }, style: {} };
  const fragment = { querySelectorAll: selector => (selector === '.wf-bar[data-left]' ? [bar] : []) };
  assert.equal(ctx.applyWaterfallGeometry(fragment), fragment);
  assert.equal(bar.style.left, '12.50%');
  assert.equal(bar.style.width, '40.00%');
});

test('applyInitialVisibility hides marked elements through the CSSOM', () => {
  const context = createBrowserLikeContext();
  const removed = [];
  const element = { style: {}, removeAttribute: name => removed.push(name) };
  context.document.querySelectorAll = selector => (selector === '[data-hidden-on-load]' ? [element] : []);
  loadScript(context, 'initial-visibility.js');
  assert.equal(element.style.display, 'none');
  assert.deepEqual(removed, ['data-hidden-on-load']);
});

test('index.html has no inline scripts or style attributes so the CSP can forbid them', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\sstyle="/);
  assert.match(html, /<script src="\/assets\/js\/theme-bootstrap\.js"><\/script>/);
  assert.match(html, /<script defer src="\/assets\/js\/initial-visibility\.js"><\/script>\s*<script defer src="\/assets\/js\/state\.js">/);
});

test('renders redacted header placeholder without a copy button', () => {
  const ctx = loadWebHelpers();
  const fragment = ctx.renderHeadersTable(
    [{ name: 'Authorization', value: '[redacted]' }, { name: 'Host', value: 'api' }],
    { isHttp: true },
    true
  );
  const rows = fragment.querySelectorAll('tr');
  const redacted = rows[0].querySelector('.header-value-redacted');
  assert.ok(redacted, 'expected redacted placeholder');
  assert.equal(redacted.textContent, '••• (redacted)');
  assert.equal(redacted.title, 'Hidden by ui.redactHeaders. Replay uses the original value.');
  assert.equal(rows[0].querySelector('.header-copy-btn'), null);
  assert.ok(rows[1].querySelector('.header-copy-btn'), 'non-redacted header keeps copy button');
});

test('status cell shows capture truncated badge with configured limit', () => {
  const ctx = loadWebHelpers();
  ctx.setState('proxyConfig', { routes: [], capture: { maxBytesPerSession: 10485760, maxBytesPerSessionLabel: '10 MB' } });
  const cell = ctx.buildStatusCell({ responseStatusCode: '200', captureTruncated: true });
  const badge = cell.querySelector('.status-truncated');
  assert.ok(badge, 'expected capture truncated badge');
  assert.equal(badge.textContent, 'Capture truncated');
  assert.equal(badge.title, 'Traffic beyond 10 MB was forwarded but not stored.');
  assert.equal(ctx.buildStatusCell({ responseStatusCode: '200' }).querySelector('.status-truncated'), null);
});

test('idle timeout closes are explained in the no-response text and timeline', () => {
  const ctx = loadWebHelpers();
  assert.equal(
    ctx.describeNoResponse({ events: [{ type: 'IDLE_TIMEOUT', details: { idleTimeoutMs: 300000 } }] }),
    'No response \u00b7 closed by idle timeout'
  );
  const config = ctx.timelineConfig({ type: 'IDLE_TIMEOUT', details: { idleTimeoutMs: 300000 } });
  assert.equal(config.label, 'Closed: idle timeout');
  assert.equal(config.detail, 'No traffic for 300.0 s');
});

test('duration cell marks held requests', () => {
  const ctx = loadWebHelpers();
  const heldCell = ctx.buildDurationCell(120, 15600);
  assert.equal(heldCell.querySelector('span').textContent, '120 ms');
  const marker = heldCell.querySelector('.held-marker');
  assert.ok(marker, 'expected pause marker for held request');
  assert.equal(marker.title, 'Held by the proxy for 15.6 s. Not included in the duration.');
  assert.ok(marker.querySelector('svg'), 'marker contains pause icon');

  const normalCell = ctx.buildDurationCell(120, null);
  assert.equal(normalCell.querySelector('.held-marker'), null);
});

test('intercept panel shows how long the request has been held', () => {
  const ctx = loadWebHelpers();
  let intervalCallback = null;
  let clearedId = null;
  ctx.setInterval = fn => {
    intervalCallback = fn;
    return 42;
  };
  ctx.clearInterval = id => {
    clearedId = id;
  };
  const tenSecondsAgo = new Date(Date.now() - 12_000).toISOString();
  ctx.renderInterceptPanel({
    events: [
      {
        type: 'PAYLOAD',
        direction: 'CLIENT_TO_TARGET',
        pendingId: 'p-live-1',
        timestamp: tenSecondsAgo,
        size: 64,
        decoded: { startLine: 'GET /held HTTP/1.1' }
      }
    ],
    pendingPayloads: [{ pendingId: 'p-live-1' }]
  });

  const container = ctx.document.getElementById('exchange-intercept');
  const timer = container.querySelector('.intercept-held-timer');
  assert.ok(timer, 'expected held timer in intercept panel');
  assert.match(timer.textContent, /^Held for 1[23] s$/);
  assert.ok(intervalCallback, 'expected live interval to be scheduled');

  // Unmounting clears the interval
  ctx.renderInterceptPanel({ events: [], pendingPayloads: [] });
  assert.equal(clearedId, 42);
});

test('formatDurationText uses ms below one second and seconds above', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.formatDurationText(null), '—');
  assert.equal(ctx.formatDurationText(0), '<1 ms');
  assert.equal(ctx.formatDurationText(0.4), '<1 ms');
  assert.equal(ctx.formatDurationText(42), '42 ms');
  assert.equal(ctx.formatDurationText(999), '999 ms');
  assert.equal(ctx.formatDurationText(1000), '1.0 s');
  assert.equal(ctx.formatDurationText(4250), '4.3 s');
  assert.equal(typeof ctx.formatMetricDuration, 'undefined');
});

test('exchange header hosts the replay actions', () => {
  const ctx = loadWebHelpers();
  const data = {
    sessionId: 's-1',
    routeId: 'route-a',
    events: []
  };
  const actionsEl = ctx.renderRequestActions(data, 0);
  const header = ctx.buildExchangeHeader({
    empty: false,
    requestMethod: 'POST',
    requestPath: '/orders',
    statusCode: '201',
    durationMs: 42,
    notes: ''
  }, false, actionsEl);

  const actionsContainer = header.querySelector('.exchange-header-actions');
  assert.ok(actionsContainer, 'expected actions group in exchange header');
  assert.equal(actionsContainer.querySelectorAll('[data-action="replay-payload"]').length, 2);
  assert.ok(actionsContainer.querySelector('[data-action="toggle-session-notes"]'));

  const requestCard = ctx.buildPayloadCard('Request', {
    direction: 'CLIENT_TO_TARGET',
    size: 16,
    decoded: { startLine: 'POST /orders HTTP/1.1', headers: [], bodyText: '' }
  }, 'CLIENT_TO_TARGET', data);
  assert.equal(requestCard.querySelector('.payload-actions'), null, 'Request card should no longer render replay actions');
});

test('describeNoResponse explains why there is no response', () => {
  const ctx = loadWebHelpers();
  assert.equal(
    ctx.describeNoResponse({ events: [{ type: 'PENDING_DROPPED', details: { pendingId: 'p-1' } }] }),
    'No response \u00b7 dropped by you'
  );
  assert.equal(
    ctx.describeNoResponse({ events: [{ type: 'TARGET_CONNECT_FAILED' }] }),
    'No response \u00b7 target connection failed'
  );
  assert.equal(
    ctx.describeNoResponse({ events: [{ type: 'TARGET_CONNECT_FAILED' }, { type: 'DROP', details: { reason: 'outbound channel unavailable' } }] }),
    'No response \u00b7 target connection failed',
    'the automatic DROP after a failed connect is not the user dropping it'
  );
  assert.equal(
    ctx.describeNoResponse({ events: [{ type: 'TLS_OUTBOUND_FAILED' }] }),
    'No response \u00b7 TLS handshake with the target failed'
  );
  assert.equal(
    ctx.describeNoResponse({
      startedAt: '2026-12-17T01:00:00.000Z',
      endedAt: '2026-12-17T01:00:04.000Z',
      status: 'CLOSED',
      events: []
    }),
    'No response \u00b7 connection closed after 4.0 s'
  );
  assert.equal(
    ctx.describeNoResponse({ status: 'OPEN', live: true, events: [] }),
    'Waiting for response'
  );
});

test('slowest paths color the method badges', () => {
  const ctx = loadWebHelpers();
  const table = ctx.buildSlowestPathsTable({
    slowestPaths: [
      { method: 'POST', path: '/orders', routeId: 'api', p95Ms: 1200, count: 5 },
      { method: 'DELETE', path: '/orders/1', routeId: 'api', p95Ms: 300, count: 2 }
    ]
  });
  const badges = table.querySelectorAll('.method-badge');
  assert.equal(badges.length, 2);
  assert.ok(badges[0].classList.contains('method-post'));
  assert.ok(badges[1].classList.contains('method-delete'));
});

test('request builder path defaults to /', () => {
  const ctx = loadWebHelpers();
  loadScript(ctx, 'request-builder-modal.js');
  ctx.setState('proxyConfig', {
    routes: [{
      id: 'api',
      listener: { host: '127.0.0.1', port: 9000 },
      target: { host: 'localhost', port: 8080 }
    }]
  });
  const select = ctx.document.getElementById('rb-route-select');
  Object.defineProperty(select, 'options', { get: () => select.children });
  const method = ctx.document.getElementById('rb-method');
  Object.defineProperty(method, 'options', { get: () => method.children });

  ctx.openRequestBuilderModal();
  assert.equal(ctx.document.getElementById('rb-path').value, '/');

  ctx.openRequestBuilderModal({ path: '/custom' });
  assert.equal(ctx.document.getElementById('rb-path').value, '/custom');

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /id="rb-path"[^>]*value="\/"/);
});

test('closing a dirty route modal asks for confirmation', () => {
  const ctx = loadWebHelpers();
  ctx.setState('proxyConfig', { routes: [] });
  ctx.openAddRouteModal();
  assert.equal(ctx.document.getElementById('route-modal').style.display, 'flex');

  // Unmodified modal closes immediately without confirmation
  ctx.requestCloseRouteModal();
  assert.equal(ctx.document.getElementById('route-modal').style.display, 'none');
  assert.notEqual(ctx.document.getElementById('confirm-modal').style.display, 'flex');

  // Dirty modal opens confirmation dialog
  ctx.openAddRouteModal();
  ctx.document.getElementById('rm-id').value = 'orders-api';
  ctx.requestCloseRouteModal();
  assert.equal(ctx.document.getElementById('route-modal').style.display, 'flex');
  assert.equal(ctx.document.getElementById('confirm-modal').style.display, 'flex');
  assert.equal(ctx.document.getElementById('confirm-modal-message').textContent, 'Discard changes to this route?');
  assert.equal(ctx.document.getElementById('confirm-modal-confirm-btn').textContent, 'Discard');
  assert.equal(ctx.document.getElementById('confirm-modal-cancel-btn').textContent, 'Keep editing');

  // Confirming discards and closes both modals
  ctx.runConfirmDialogAction();
  assert.equal(ctx.document.getElementById('confirm-modal').style.display, 'none');
  assert.equal(ctx.document.getElementById('route-modal').style.display, 'none');
});

test('pendingToastText names the request', () => {
  const ctx = loadWebHelpers();
  const session = {
    requestMethod: 'GET',
    requestPath: '/held',
    events: [
      {
        type: 'PAYLOAD',
        pendingId: 'p-1',
        decoded: { startLine: 'GET /held?foo=bar HTTP/1.1' }
      }
    ]
  };
  assert.equal(ctx.pendingToastText('forward', 'p-1', session), 'GET /held forwarded');
  assert.equal(ctx.pendingToastText('drop', 'p-1', session), 'GET /held dropped');
  assert.equal(ctx.pendingToastText('edit', 'p-1', session), 'GET /held forwarded with edits');
  assert.equal(ctx.pendingToastText('forward', 'p-99', null), 'p-99 forwarded');
});

test('request table uses a roving tabindex', () => {
  const ctx = loadWebHelpers();
  const rows = [
    requestRow({ sessionId: 's-1', exchangeIndex: 0 }),
    requestRow({ sessionId: 's-2', exchangeIndex: 0 }),
    requestRow({ sessionId: 's-3', exchangeIndex: 0 })
  ];

  // When second row is selected, only it has tabIndex 0
  const selectedTable = ctx.buildRequestTableElement(rows, 's-2', 0);
  const selectedEntries = selectedTable.querySelectorAll('tr.session-entry');
  assert.deepEqual(selectedEntries.map(r => r.tabIndex), [-1, 0, -1]);

  // When nothing is selected, only the first row has tabIndex 0
  const unselectedTable = ctx.buildRequestTableElement(rows, null, 0);
  const unselectedEntries = unselectedTable.querySelectorAll('tr.session-entry');
  assert.deepEqual(unselectedEntries.map(r => r.tabIndex), [0, -1, -1]);

  // Updating roving tabindex on focus change moves tabIndex 0 to the focused row
  ctx.updateRequestTableRovingTabIndex(unselectedEntries[2], unselectedTable);
  assert.deepEqual(unselectedEntries.map(r => r.tabIndex), [-1, -1, 0]);
});

test('overview renders a compact telemetry strip instead of hero cards', () => {
  const ctx = loadWebHelpers();
  ctx.setState('overviewData', {
    windowMinutes: 60,
    totals: { requests: 42, errors: 2, errorRate: 0.0476, p50Ms: 18, p95Ms: 1500 },
    routes: [
      {
        routeId: 'api',
        status: 'healthy',
        requests: 42,
        errorRate: 0.0476,
        p50Ms: 18,
        p95Ms: 1450,
        sparkline: [1, 2, 3]
      }
    ],
    slowestPaths: []
  });
  ctx.renderOverview();
  const overview = ctx.document.getElementById('overview');
  const strip = overview.querySelector('.overview-telemetry-strip');
  assert.ok(strip, 'expected compact telemetry strip');
  assert.equal(overview.querySelector('.metric-card'), null, 'generic hero metric cards should be removed');
  const items = strip.querySelectorAll('.overview-telemetry-item');
  assert.equal(items.length, 4);
  assert.match(strip.textContent, /42/);
  assert.match(strip.textContent, /18 ms/);
  assert.match(strip.textContent, /1\.5 s/);
});

test('overview strip shows the retention policy when config is loaded', () => {
  const ctx = loadWebHelpers();
  ctx.setState('proxyConfig', { routes: [], retention: { enabled: true, maxAge: '7d', maxSessions: 10000 } });
  ctx.setState('overviewData', {
    windowMinutes: 60,
    totals: { requests: 1, errors: 0, errorRate: 0, p50Ms: 5, p95Ms: 9 },
    routes: [],
    slowestPaths: []
  });
  ctx.renderOverview();
  const strip = ctx.document.getElementById('overview').querySelector('.overview-telemetry-strip');
  assert.equal(strip.querySelectorAll('.overview-telemetry-item').length, 5);
  assert.match(strip.textContent, /Retention7d · 10,000 sessions/);
});

test('formats retention policy labels', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.formatRetentionPolicy({ enabled: false }), 'off');
  assert.equal(ctx.formatRetentionPolicy({ enabled: true, maxAge: '12h', maxSessions: null }), '12h');
  assert.equal(ctx.formatRetentionPolicy({ enabled: true, maxAge: null, maxSessions: 500 }), '500 sessions');
});

test('slowest paths rows open the route filtered to that path', () => {
  const ctx = loadWebHelpers();
  const card = ctx.buildSlowestPathsTable({
    slowestPaths: [
      { method: 'GET', path: '/checkout/confirm', routeId: 'orders-api', p95Ms: 1800, count: 7 }
    ]
  });
  const row = card.querySelector('tbody tr');
  assert.ok(row.classList.contains('overview-row'));
  assert.equal(row.tabIndex, 0);
  assert.equal(row.dataset.action, 'open-slowest-path');
  assert.equal(row.dataset.routeId, 'orders-api');
  assert.equal(row.dataset.requestPath, '/checkout/confirm');
});

test('app.css has no side-tab inset shadows on request rows and stops pulse animations under reduced motion', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.doesNotMatch(css, /tr\.session-entry[^\n]*\n\s*box-shadow:\s*inset 2px 0 0/);
  assert.doesNotMatch(css, /\.tls-subsection\s*\{\s*border-left:/);
  assert.match(css, /::selection\s*\{/);
  assert.match(css, /caret-color:\s*var\(--accent\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.connection-dot\.live[\s\S]*\.pill\.pending-alarm[\s\S]*animation:\s*none/);
});

test('loadSessionDetails clears loading overlay and shows retry state on error', async () => {
  const ctx = loadWebHelpers();
  ctx.fetchJson = async () => {
    throw new Error('upstream timeout');
  };
  await ctx.loadSessionDetails('session-err');
  const payloads = ctx.document.getElementById('payloads');
  assert.equal(payloads.classList.contains('loading-overlay'), false);
  const errorState = payloads.querySelector('.error-state');
  assert.ok(errorState, 'expected error state in payloads pane');
  assert.match(errorState.textContent, /Could not load request details: upstream timeout/);
  assert.ok(errorState.querySelector('button'), 'expected Retry button');
});

test('route scope bar exposes edit, duplicate and delete actions for narrow viewports', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({ proxyConfig: { routes: [{ id: 'orders-api' }] } });
  const bar = ctx.buildRouteScopeBar({
    routeId: 'orders-api',
    listenerAddress: '127.0.0.1:9000',
    targetAddress: 'orders.internal:443',
    total: 3,
    liveCount: 0,
    pendingCount: 0,
    avgDurationMs: 120,
    pendingStatClass: ''
  });
  assert.equal(bar.className, 'route-card route-header-card route-scope-bar');
  assert.equal(bar.getAttribute('aria-label'), 'Route orders-api');
  assert.ok(bar.querySelector('[data-action="toggle-route-intercept"]'), 'intercept stays one click away');
  assert.ok(bar.querySelector('.route-stats'));
  const actions = bar.querySelector('.route-header-actions');
  const editBtn = actions.querySelector('[data-action="edit-route"]');
  const dupBtn = actions.querySelector('[data-action="duplicate-route"]');
  const delBtn = actions.querySelector('[data-action="delete-route"]');
  assert.ok(editBtn);
  assert.ok(dupBtn);
  assert.ok(delBtn);
  assert.equal(editBtn.dataset.routeId, 'orders-api');
  assert.equal(dupBtn.dataset.routeId, 'orders-api');
  assert.equal(delBtn.dataset.routeId, 'orders-api');
});

test('topbar exposes command palette and shortcuts triggers', () => {
  const ctx = loadWebHelpers();
  ctx.renderConfigButton();
  const topbar = ctx.document.getElementById('topbar-config');
  const paletteBtn = topbar.querySelector('[data-action="open-command-palette"]');
  const shortcutsBtn = topbar.querySelector('[data-action="open-shortcuts-dialog"]');
  assert.ok(paletteBtn, 'expected command palette trigger in topbar');
  assert.ok(shortcutsBtn, 'expected shortcuts trigger in topbar');
  assert.equal(shortcutsBtn.textContent, '?');
});

test('request table and overview error states include the failure reason', async () => {
  const ctx = loadWebHelpers();
  ctx.fetchJson = async () => {
    throw new Error('503 Service Unavailable');
  };

  await assert.rejects(() => ctx.loadRequestsPage('api', null, false));
  const tableError = ctx.document.getElementById('request-table').querySelector('.error-state');
  assert.ok(tableError);
  assert.match(tableError.textContent, /Could not load requests: 503 Service Unavailable/);

  await assert.rejects(() => ctx.loadOverview());
  const overviewError = ctx.document.getElementById('overview').querySelector('.error-state');
  assert.ok(overviewError);
  assert.match(overviewError.textContent, /Could not load overview: 503 Service Unavailable/);
});

test('openEditRouteModal focuses the first editable field instead of disabled id', () => {
  const ctx = loadWebHelpers();
  const scheduled = [];
  ctx.setTimeout = fn => {
    scheduled.push(fn);
    return 1;
  };
  ctx.setState('proxyConfig', {
    routes: [{
      id: 'orders-api',
      listener: { host: '127.0.0.1', port: 9000, transport: 'PLAIN' },
      target: { host: 'localhost', port: 8080, transport: 'PLAIN' }
    }]
  });

  ctx.openEditRouteModal('orders-api');
  for (const fn of scheduled) fn();
  assert.equal(ctx.document.getElementById('rm-id').disabled, true);
  assert.notEqual(ctx.document.getElementById('rm-id').focused, true);
  assert.equal(ctx.document.getElementById('rm-listener-host').focused, true);

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /id="route-modal"[^>]*aria-hidden="true"/);
});

test('pending payload editors include a Cancel button and accessible labels', () => {
  const ctx = loadWebHelpers();
  const httpCard = ctx.buildHttpEditorCard('p-1', { method: 'GET', path: '/test', query: '', version: 'HTTP/1.1' }, {
    headersText: 'Host: example.com',
    bodyText: '{}'
  });
  assert.ok(httpCard.querySelector('[data-action="cancel-edit-pending"]'));
  assert.equal(httpCard.querySelector('#http-method').getAttribute('aria-label'), 'Method');
  assert.equal(httpCard.querySelector('#http-headers').getAttribute('aria-label'), 'HTTP headers');
  assert.equal(httpCard.querySelector('#http-body').getAttribute('aria-label'), 'HTTP body');

  const rawCard = ctx.buildRawEditorCard('p-2', '%%%not-base64%%%');
  assert.ok(rawCard.querySelector('[data-action="cancel-edit-pending"]'));
  const rawTextarea = rawCard.querySelector('#payload-editor');
  assert.equal(rawTextarea.getAttribute('aria-label'), 'Raw payload content');
  assert.equal(rawTextarea.value, '%%%not-base64%%%');
});

test('header pair rows, mock rule fields, session notes and body viewer expose accessible labels', () => {
  const ctx = loadWebHelpers();
  const pair = ctx.buildHeaderPairRow('X-Test', '1');
  assert.equal(pair.querySelector('.header-pair-name').getAttribute('aria-label'), 'Header name');
  assert.equal(pair.querySelector('.header-pair-value').getAttribute('aria-label'), 'Header value');

  const ruleCard = ctx.createMockRuleCard({ statusCode: 200, method: 'GET', pathContains: '/ok' });
  const statusInput = ruleCard.querySelector('.mock-rule-status');
  const headersTextarea = ruleCard.querySelector('.mock-rule-headers');
  const bodyTextarea = ruleCard.querySelector('.mock-rule-body');
  assert.ok(statusInput.id);
  assert.ok(ruleCard.querySelector(`label[for="${statusInput.id}"]`));
  assert.ok(ruleCard.querySelector(`label[for="${headersTextarea.id}"]`));
  assert.ok(ruleCard.querySelector(`label[for="${bodyTextarea.id}"]`));

  const notes = ctx.buildSessionNotesSection('hello');
  const notesLabel = notes.querySelector('label[for="session-notes-input"]');
  assert.ok(notesLabel);

  const viewer = ctx.buildBodyViewer('{"a":1}', 'json');
  assert.equal(viewer.querySelector('.body-viewer-code').getAttribute('aria-label'), 'Payload body');
});

test('auth token modal resolves entered token and cancels cleanly', async () => {
  const ctx = loadWebHelpers();
  loadScript(ctx, 'api.js');

  const pendingToken = ctx.requestAuthTokenModal();
  const modal = ctx.document.getElementById('auth-token-modal');
  const input = ctx.document.getElementById('auth-token-input');
  assert.equal(modal.style.display, 'flex');
  assert.equal(modal.getAttribute('aria-hidden'), null);
  input.value = 'secret-token';
  ctx.submitAuthTokenModal();
  assert.equal(await pendingToken, 'secret-token');
  assert.equal(modal.style.display, 'none');
  assert.equal(modal.getAttribute('aria-hidden'), 'true');

  const cancelledToken = ctx.requestAuthTokenModal();
  ctx.cancelAuthTokenModal();
  assert.equal(await cancelledToken, null);
  assert.equal(modal.style.display, 'none');
});

test('showConfirmDialog preserves icon markup and applies requested button tone', () => {
  const ctx = loadWebHelpers();
  const confirmBtn = ctx.document.getElementById('confirm-modal-confirm-btn');

  ctx.showConfirmDialog({
    title: 'Delete route',
    message: 'Remove route api?',
    confirmLabel: 'Delete route',
    cancelLabel: 'Cancel',
    tone: 'danger',
    iconName: 'trash'
  });
  assert.equal(confirmBtn.classList.contains('danger'), true);
  assert.equal(confirmBtn.classList.contains('primary'), false);
  assert.ok(confirmBtn.querySelector('svg'));
  assert.equal(confirmBtn.textContent, 'Delete route');

  ctx.showConfirmDialog({
    title: 'Apply change',
    message: 'Proceed?',
    confirmLabel: 'Apply',
    cancelLabel: 'Cancel',
    tone: 'primary',
    iconName: ''
  });
  assert.equal(confirmBtn.classList.contains('primary'), true);
  assert.equal(confirmBtn.classList.contains('danger'), false);
  assert.equal(confirmBtn.querySelector('svg'), null);
  assert.equal(confirmBtn.textContent, 'Apply');
});

test('trapModalFocus includes details summary elements and ignores hidden descendants', () => {
  const ctx = loadWebHelpers();

  const modal = ctx.document.createElement('div');
  const firstBtn = ctx.document.createElement('button');
  const details = ctx.document.createElement('details');
  details.open = false;
  const summary = ctx.document.createElement('summary');
  const hiddenInput = ctx.document.createElement('input');
  details.append(summary, hiddenInput);
  modal.append(firstBtn, details);

  let focused = null;
  firstBtn.focus = () => { focused = firstBtn; };
  summary.focus = () => { focused = summary; };
  hiddenInput.focus = () => { focused = hiddenInput; };

  let prevented = false;
  ctx.document.activeElement = firstBtn;
  ctx.trapModalFocus({ shiftKey: true, preventDefault: () => { prevented = true; } }, modal);
  assert.equal(prevented, true);
  assert.equal(focused, summary);

  prevented = false;
  focused = null;
  ctx.document.activeElement = summary;
  ctx.trapModalFocus({ shiftKey: false, preventDefault: () => { prevented = true; } }, modal);
  assert.equal(prevented, true);
  assert.equal(focused, firstBtn);
});

test('setFieldInvalid and clearFieldInvalid preserve existing aria-describedby ids', () => {
  const ctx = loadWebHelpers();
  const group = ctx.document.createElement('div');
  group.className = 'form-group';
  const input = ctx.document.createElement('input');
  input.id = 'rm-id';
  input.setAttribute('aria-describedby', 'rm-id-help');
  group.appendChild(input);

  ctx.setFieldInvalid(input, 'Route ID is required.');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.equal(input.getAttribute('aria-describedby'), 'rm-id-help rm-id-error');

  ctx.setFieldInvalid(input, 'Route ID must be unique.');
  assert.equal(input.getAttribute('aria-describedby'), 'rm-id-help rm-id-error');
  assert.equal(group.querySelector('.field-error').textContent, 'Route ID must be unique.');

  ctx.clearFieldInvalid(input);
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(input.getAttribute('aria-describedby'), 'rm-id-help');
  assert.equal(group.querySelector('.field-error'), null);
});

test('modal stylesheets elevate status banner above modal overlays and pin modal scroll container', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles/app.css'), 'utf8');
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');

  const statusBannerMatch = css.match(/#status-banner\s*\{[^}]*z-index:\s*(\d+)/);
  const modalOverlayMatch = css.match(/\.modal-overlay\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(statusBannerMatch && modalOverlayMatch);
  assert.ok(Number(statusBannerMatch[1]) > Number(modalOverlayMatch[1]));

  const modalBoxMatch = css.match(/\.modal-box\s*\{([^}]*)\}/);
  assert.ok(modalBoxMatch);
  assert.match(modalBoxMatch[1], /display:\s*flex/);
  assert.match(modalBoxMatch[1], /flex-direction:\s*column/);
  assert.match(modalBoxMatch[1], /overflow:\s*hidden/);
  assert.match(modalBoxMatch[1], /box-shadow:\s*var\(--elevation-3\)/);

  for (const errorId of [
    'route-modal-error',
    'confirm-modal-error',
    'replay-edit-modal-error',
    'request-builder-modal-error',
    'auth-token-modal-error'
  ]) {
    assert.match(html, new RegExp(`id="${errorId}"[^>]*role="alert"`));
  }
  assert.match(html, /id="confirm-modal-confirm-btn"[^>]*data-action="confirm-dialog-action"/);
});

test('route modal uses 3 tabs Connection, TLS, Behavior and updates tab indicators accurately', () => {
  const ctx = loadWebHelpers();
  ctx.openAddRouteModal();

  assert.equal(ctx.document.getElementById('route-modal-tab-connection').hidden, false);
  assert.equal(ctx.document.getElementById('route-modal-tab-tls').hidden, true);
  assert.equal(ctx.document.getElementById('route-modal-tab-behavior').hidden, true);
  assert.equal(ctx.document.getElementById('route-modal-tab-tls-dot').classList.contains('visible'), false);
  assert.equal(ctx.document.getElementById('rm-tls-empty-notice').style.display, '');

  ctx.document.getElementById('rm-listener-transport').value = 'TLS';
  ctx.toggleListenerTls('TLS');
  assert.equal(ctx.document.getElementById('route-modal-tab-tls-dot').classList.contains('visible'), true);
  assert.equal(ctx.document.getElementById('rm-tls-empty-notice').style.display, 'none');

  ctx.switchRouteModalTab('tls');
  assert.equal(ctx.document.getElementById('route-modal-tab-tls').hidden, false);
  assert.equal(ctx.document.getElementById('route-modal-tab-btn-tls').getAttribute('aria-selected'), 'true');
  assert.equal(ctx.document.getElementById('route-modal-tab-connection').hidden, true);
});

test('setTlsCredentialMode switches between PEM and Keystore without conflict warnings', () => {
  const ctx = loadWebHelpers();
  ctx.openAddRouteModal();
  ctx.document.getElementById('rm-id').value = 'tls-api';
  ctx.document.getElementById('rm-listener-host').value = '127.0.0.1';
  ctx.document.getElementById('rm-listener-port').value = '9443';
  ctx.document.getElementById('rm-listener-transport').value = 'TLS';
  ctx.toggleListenerTls('TLS');
  ctx.document.getElementById('rm-target-host').value = 'localhost';
  ctx.document.getElementById('rm-target-port').value = '8080';
  ctx.document.getElementById('rm-listener-tls-cert').value = '/certs/server.pem';
  ctx.document.getElementById('rm-listener-tls-key').value = '/certs/server.key';
  ctx.document.getElementById('rm-listener-tls-keystore').value = '/certs/server.p12';

  ctx.setTlsCredentialMode('listener', 'keystore');
  assert.equal(ctx.document.getElementById('listener-tls-mode-pem').hidden, true);
  assert.equal(ctx.document.getElementById('listener-tls-mode-keystore').hidden, false);

  const payload = ctx.buildRoutePayload();
  assert.equal(payload.listener.tlsKeystore, '/certs/server.p12');
  assert.equal(payload.listener.tlsCert, undefined);
  assert.equal(payload.listener.tlsKey, undefined);
});

test('checking trust all certificates disables verify hostname and displays warning', () => {
  const ctx = loadWebHelpers();
  ctx.openAddRouteModal();

  const insecure = ctx.document.getElementById('rm-target-insecure');
  const verify = ctx.document.getElementById('rm-target-verify');
  const warning = ctx.document.getElementById('rm-target-insecure-warning');

  assert.equal(verify.disabled, false);
  assert.equal(warning.style.display, 'none');

  insecure.checked = true;
  ctx.syncTargetTrustFlags();
  assert.equal(verify.disabled, true);
  assert.equal(warning.style.display, 'block');

  insecure.checked = false;
  ctx.syncTargetTrustFlags();
  assert.equal(verify.disabled, false);
  assert.equal(warning.style.display, 'none');
});

test('route modal TLS protocol chips serialize and hydrate comma-separated protocols', () => {
  const ctx = loadWebHelpers();
  ctx.openAddRouteModal();

  ctx.toggleTlsProtocolChip('rm-listener-tls-protocols', 'TLSv1.3');
  assert.equal(ctx.document.getElementById('rm-listener-tls-protocols').value, 'TLSv1.3');

  ctx.toggleTlsProtocolChip('rm-listener-tls-protocols', 'TLSv1.2');
  assert.equal(ctx.document.getElementById('rm-listener-tls-protocols').value, 'TLSv1.3,TLSv1.2');

  ctx.toggleTlsProtocolChip('rm-listener-tls-protocols', 'TLSv1.3');
  assert.equal(ctx.document.getElementById('rm-listener-tls-protocols').value, 'TLSv1.2');
});

test('route modal form markup wraps fields in form novalidate and marks listener host required', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /<form id="route-modal-form"[^>]*novalidate/);
  assert.match(html, /id="route-modal-save-btn"[^>]*type="submit"|type="submit"[^>]*id="route-modal-save-btn"/);
  assert.match(html, /id="rm-listener-host"[^>]*required[^>]*aria-required="true"/);
  assert.match(html, /id="route-modal-tab-btn-tls"/);
  assert.equal(html.includes('- or keystore -'), false);
});

test('auth token modal stays open with inline error on blank or rejected token', async () => {
  const ctx = loadWebHelpers();
  loadScript(ctx, 'api.js');

  let attempts = 0;
  const pending = ctx.requestAuthTokenModal({
    onSubmit: async token => {
      attempts += 1;
      if (token !== 'valid-token') {
        throw new Error('Invalid API token');
      }
    }
  });

  const modal = ctx.document.getElementById('auth-token-modal');
  const input = ctx.document.getElementById('auth-token-input');
  const errorBox = ctx.document.getElementById('auth-token-modal-error');

  input.value = '   ';
  await ctx.submitAuthTokenModal();
  assert.equal(modal.style.display, 'flex');
  assert.equal(errorBox.textContent, 'Enter your control plane API token.');
  assert.equal(attempts, 0);

  input.value = 'wrong-token';
  await ctx.submitAuthTokenModal();
  assert.equal(modal.style.display, 'flex');
  assert.equal(errorBox.textContent, 'Invalid API token');
  assert.equal(attempts, 1);

  input.value = 'valid-token';
  await ctx.submitAuthTokenModal();
  assert.equal(await pending, 'valid-token');
  assert.equal(modal.style.display, 'none');
  assert.equal(attempts, 2);
});

test('closing a dirty replay edit or request builder modal asks for confirmation', async () => {
  const ctx = loadWebHelpers();
  loadScript(ctx, 'request-builder-modal.js');
  loadScript(ctx, 'replay-edit-modal.js');

  ctx.setState('proxyConfig', {
    routes: [{ id: 'api', listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN' }, target: { host: 'localhost', port: 8080, transport: 'PLAIN' } }]
  });
  const select = ctx.document.getElementById('rb-route-select');
  Object.defineProperty(select, 'options', { get: () => select.children });
  const method = ctx.document.getElementById('rb-method');
  Object.defineProperty(method, 'options', { get: () => method.children });

  ctx.openRequestBuilderModal();
  ctx.requestCloseRequestBuilderModal();
  assert.equal(ctx.document.getElementById('request-builder-modal').style.display, 'none');

  ctx.openRequestBuilderModal();
  ctx.document.getElementById('rb-body').value = '{"hello":"world"}';
  ctx.requestCloseRequestBuilderModal();
  assert.equal(ctx.document.getElementById('confirm-modal').style.display, 'flex');
  assert.equal(ctx.document.getElementById('confirm-modal-message').textContent, 'Discard unsaved request edits?');
  await ctx.runConfirmDialogAction();
  assert.equal(ctx.document.getElementById('confirm-modal').style.display, 'none');
  assert.equal(ctx.document.getElementById('request-builder-modal').style.display, 'none');
});

test('replay edit and request builder render validation and api errors inline inside modal', async () => {
  const ctx = loadWebHelpers();
  loadScript(ctx, 'request-builder-modal.js');
  loadScript(ctx, 'replay-edit-modal.js');

  ctx.setState('proxyConfig', {
    routes: [{ id: 'api', listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN' }, target: { host: 'localhost', port: 8080, transport: 'PLAIN' } }]
  });
  const select = ctx.document.getElementById('rb-route-select');
  Object.defineProperty(select, 'options', { get: () => select.children });
  const method = ctx.document.getElementById('rb-method');
  Object.defineProperty(method, 'options', { get: () => method.children });

  ctx.openRequestBuilderModal();
  ctx.document.getElementById('rb-path').value = '';
  await ctx.submitRequestBuilder('listener');
  assert.equal(
    ctx.document.getElementById('request-builder-modal-error').textContent,
    'Review the highlighted fields before sending.'
  );
  assert.equal(ctx.document.getElementById('rb-path').getAttribute('aria-invalid'), 'true');

  ctx.document.getElementById('rb-path').value = '/health';
  ctx.fetchJson = async () => { throw new Error('Connection refused'); };
  await ctx.submitRequestBuilder('target');
  assert.equal(ctx.document.getElementById('request-builder-modal-error').textContent, 'Connection refused');
});

test('formatBodyFieldInPlace reports inline feedback for valid json, invalid json, and plain text', () => {
  const ctx = loadWebHelpers();
  const textarea = ctx.document.getElementById('rb-body');
  const feedback = ctx.document.getElementById('rb-format-feedback');

  textarea.value = '{"a":1}';
  ctx.formatBodyFieldInPlace('rb-body', 'rb-format-feedback');
  assert.equal(textarea.value, '{\n  "a": 1\n}');
  assert.equal(feedback.textContent, 'Formatted JSON');
  assert.equal(feedback.classList.contains('is-ok'), true);

  textarea.value = '{"broken":';
  ctx.formatBodyFieldInPlace('rb-body', 'rb-format-feedback');
  assert.equal(feedback.textContent, 'Invalid JSON');
  assert.equal(feedback.classList.contains('is-error'), true);

  textarea.value = 'plain text payload';
  ctx.formatBodyFieldInPlace('rb-body', 'rb-format-feedback');
  assert.equal(feedback.textContent, 'Nothing to format');
});

test('buildHeaderPairRow uses svg close icon instead of unicode glyph', () => {
  const ctx = loadWebHelpers();
  const row = ctx.buildHeaderPairRow('Accept', 'application/json');
  const removeBtn = row.querySelector('.header-pair-remove');
  assert.ok(removeBtn.querySelector('svg'));
  assert.equal(removeBtn.textContent.includes('✕'), false);
  assert.equal(removeBtn.getAttribute('aria-label'), 'Remove header');
});

test('buildReplayResponseView includes copy response action', () => {
  const ctx = loadWebHelpers();
  const raw = 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"ok":true}';
  const view = ctx.buildReplayResponseView({
    destination: 'listener',
    responseStatusCode: 200,
    durationMillis: 12,
    responseBase64: Buffer.from(raw, 'utf8').toString('base64')
  });
  const copyBtn = view.querySelector('.replay-response-copy');
  assert.ok(copyBtn);
  assert.equal(copyBtn.textContent, 'Copy response');
});

test('index.html mounts #status-banner outside #app-layout so toasts stay visible in Overview mode', () => {
  const html = fs.readFileSync(path.resolve('src/main/resources/web/index.html'), 'utf8');
  const statusIdx = html.indexOf('id="status-banner"');
  const layoutIdx = html.indexOf('id="app-layout"');
  const mainIdx = html.indexOf('id="main-content"');
  assert.ok(statusIdx > 0, '#status-banner should exist in index.html');
  assert.ok(layoutIdx > 0, '#app-layout should exist in index.html');
  assert.ok(mainIdx > layoutIdx, '#main-content should remain inside #app-layout');
  assert.ok(statusIdx < layoutIdx, '#status-banner should mount before #app-layout so hiding #app-layout does not hide toasts');
});

test('app.css uses flex-column shell layout instead of hardcoded 100vh - 65px viewport math', () => {
  const css = fs.readFileSync(path.resolve('src/main/resources/web/styles/app.css'), 'utf8');
  assert.equal(css.includes('100vh - 65px'), false, 'app.css should not hardcode calc(100vh - 65px)');
  assert.match(css, /\.app\s*\{\s*height:\s*100vh;\s*overflow:\s*hidden;/);
  assert.match(css, /\.app:has\(#app-layout:not\(\[hidden\]\)\)\s+#status-banner\s*\{[^}]*left:\s*calc\(var\(--sidebar-width\)\s*\+\s*12px\)/);
});

test('renderRouteHeader hides the route bar when All routes is in scope and keeps the exchange header', () => {
  const ctx = loadWebHelpers();
  ctx.updateTopbarSubtitle = () => {};
  ctx.patchState({
    activeRoute: 'payments',
    searchAllRoutes: true,
    activeSession: 'sess-1',
    activeExchangeIndex: 0,
    requestFacets: { totalRequests: 12 },
    requestRows: [{
      sessionId: 'sess-1',
      exchangeIndex: 0,
      routeId: 'payments',
      requestMethod: 'POST',
      requestPath: '/v1/charges',
      responseStatusCode: 201,
      durationMs: 42
    }],
    allSessions: [{
      sessionId: 'sess-1',
      routeId: 'payments',
      clientAddress: '127.0.0.1:5000',
      responseStatusCode: 201,
      durationMs: 42
    }]
  });

  ctx.renderRouteHeader();

  const header = ctx.document.getElementById('route-header');
  assert.equal(header.children.length, 0, 'All routes needs no route bar: the toolbar scope select says what is shown');

  const exchangeHeader = ctx.document.getElementById('exchange-header');
  assert.ok(exchangeHeader.querySelector('.exchange-header'), 'should keep #exchange-header synced when a cross-route session is selected');
});

test('idle route and zero-route states avoid triple redundant empty-state boxes and expose actionable CTA', () => {
  const ctx = loadWebHelpers();
  ctx.updateTopbarSubtitle = () => {};

  // Zero routes configured
  ctx.patchState({
    proxyConfig: { routes: [] },
    activeRoute: null,
    activeSession: null,
    allSessions: [],
    requestRows: [],
    requestFacets: { totalRequests: 0 },
    searchAllRoutes: false
  });
  ctx.renderRouteHeader();
  ctx.renderRequestTable();
  ctx.renderDetailEmpty('');
  assert.equal(ctx.document.getElementById('route-header').children.length, 0);
  const zeroRouteBtn = ctx.document.getElementById('request-table').querySelector('[data-action="open-add-route"]');
  assert.ok(zeroRouteBtn, 'zero-route empty state should expose Add route CTA');
  assert.equal(ctx.document.getElementById('request-table').querySelector('#request-search-all-routes'), null);
  assert.equal(ctx.document.getElementById('payloads').children.length, 0, '#payloads should not render a duplicate empty state');

  // Active route configured with 0 sessions
  ctx.patchState({
    proxyConfig: {
      routes: [{
        id: 'api',
        listener: { host: '127.0.0.1', port: 9090 },
        target: { host: '127.0.0.1', port: 8080 }
      }]
    },
    activeRoute: 'api',
    activeSession: null,
    allSessions: [],
    requestRows: [],
    requestFacets: { totalRequests: 0 }
  });
  ctx.renderRouteHeader();
  ctx.renderRequestTable();
  ctx.renderDetailEmpty('');
  assert.equal(ctx.document.getElementById('route-header').querySelector('.route-header-empty-hint'), null);
  const newReqBtn = ctx.document.getElementById('request-table').querySelector('[data-action="open-request-builder"]');
  assert.ok(newReqBtn, 'idle route empty state should expose New request CTA');
  assert.match(ctx.document.getElementById('request-table').textContent, /127\.0\.0\.1:9090/);
  assert.equal(ctx.document.getElementById('payloads').children.length, 0, '#payloads should not render a third redundant empty state');
});

test('buildRequestToolbar renders labeled filters for Route, Method, Status and Time plus a Table options menu', () => {
  const ctx = loadWebHelpers();
  const toolbar = ctx.buildRequestToolbar('', false);
  const filters = toolbar.children.filter(child => child.tagName === 'label' && child.className === 'toolbar-field');
  const labels = filters.map(field => field.querySelector('.toolbar-field-label').textContent);
  assert.deepEqual(labels, ['Route', 'Method', 'Status', 'Time']);
  assert.equal(filters[0].getAttribute('for'), 'request-route-scope');
  assert.equal(filters[1].getAttribute('for'), 'request-method-filter');
  assert.equal(filters[2].getAttribute('for'), 'request-status-code-filter');
  assert.equal(filters[3].getAttribute('for'), 'request-time-range');
  const menu = toolbar.children[toolbar.children.length - 1];
  assert.equal(menu.className, 'payload-actions-menu table-options-menu');
  assert.match(menu.querySelector('summary').textContent, /Table options/);
});

test('buildRequestSortHeader renders semantic button inside th with aria-sort state', () => {
  const ctx = loadWebHelpers();
  const th = ctx.buildRequestSortHeader('duration', 'Duration', 'duration', 'desc');
  assert.equal(th.tagName, 'th');
  assert.equal(th.getAttribute('aria-sort'), 'descending');
  assert.equal(th.dataset.action, undefined);
  const btn = th.querySelector('button.sort-header-btn');
  assert.ok(btn);
  assert.equal(btn.type, 'button');
  assert.equal(btn.dataset.action, 'sort-requests');
  assert.equal(btn.dataset.sortKey, 'duration');
  assert.equal(btn.getAttribute('aria-label'), 'Sort by Duration');
  assert.ok(btn.querySelector('svg'), 'active sort button should display directional icon');
});

test('request table rows use valid aria-current selection semantics and route row avoids duplicate data-action', () => {
  const ctx = loadWebHelpers();
  const table = ctx.buildRequestTableElement([
    requestRow({ sessionId: 's-1', exchangeIndex: 0 }),
    requestRow({ sessionId: 's-2', exchangeIndex: 0 })
  ], 's-2', 0);
  const rows = table.querySelectorAll('tbody tr');
  assert.equal(rows[0].getAttribute('aria-current'), null);
  assert.equal(rows[0].getAttribute('aria-selected'), null);
  assert.equal(rows[1].getAttribute('aria-current'), 'true');
  assert.equal(rows[1].getAttribute('aria-selected'), null);

  const routeRow = ctx.buildRouteListItem({
    routeId: 'api',
    status: 'open',
    sessions: [],
    requestCount: 0
  }, 'api');
  assert.equal(routeRow.dataset.action, undefined);
  const selectBtn = routeRow.querySelector('button.route-row-select');
  assert.equal(selectBtn.dataset.action, 'select-route');
});

test('request table re-renders and intercept toggle preserve keyboard focus instead of dropping to body', async () => {
  const ctx = loadWebHelpers();
  ctx.updateTopbarSubtitle = () => {};
  ctx.patchState({
    searchAllRoutes: false,
    activeRoute: 'api',
    proxyConfig: {
      routes: [{
        id: 'api',
        interceptEnabled: false,
        listener: { host: '127.0.0.1', port: 9090 },
        target: { host: '127.0.0.1', port: 8080 }
      }]
    },
    requestRows: [requestRow({ sessionId: 's-1', exchangeIndex: 0 })],
    requestFacets: { totalRequests: 25, methods: ['GET', 'POST'], statusCodes: ['200'] },
    requestHasMore: true,
    requestCursorStack: ['prev-cursor']
  });

  ctx.renderRequestTable();

  // Sort header button focus preserved across toggleRequestSort
  const sortBtn = ctx.document.getElementById('request-table')
    .querySelectorAll('.sort-header-btn')
    .find(el => el.dataset.sortKey === 'duration');
  ctx.document.activeElement = sortBtn;
  ctx.toggleRequestSort('duration');
  const nextSortBtn = ctx.document.getElementById('request-table')
    .querySelectorAll('.sort-header-btn')
    .find(el => el.dataset.sortKey === 'duration');
  assert.notEqual(nextSortBtn, sortBtn);
  assert.equal(nextSortBtn.focused, true);

  // Filter select focus preserved across re-render
  const densitySelect = ctx.document.getElementById('request-table').querySelector('#request-density');
  ctx.document.activeElement = densitySelect;
  ctx.renderRequestTable();
  const nextDensitySelect = ctx.document.getElementById('request-table').querySelector('#request-density');
  assert.notEqual(nextDensitySelect, densitySelect);
  assert.equal(nextDensitySelect.focused, true);

  // Pager button falls back to sibling enabled pager button when disabled
  const nextBtn = ctx.document.getElementById('request-table')
    .querySelectorAll('[data-action="change-request-page"]')
    .find(el => String(el.dataset.delta) === '1');
  ctx.document.activeElement = nextBtn;
  ctx.setState('requestHasMore', false);
  ctx.renderRequestTable();
  const prevBtn = ctx.document.getElementById('request-table')
    .querySelectorAll('[data-action="change-request-page"]')
    .find(el => String(el.dataset.delta) === '-1');
  assert.equal(prevBtn.focused, true);

  // Intercept toggle restores focus to the new intercept button in #route-header
  ctx.setStatus = () => {};
  ctx.fetchJson = async () => ({
    id: 'api',
    interceptEnabled: true,
    listener: { host: '127.0.0.1', port: 9090 },
    target: { host: '127.0.0.1', port: 8080 }
  });
  ctx.renderApp = () => { ctx.renderRouteHeader(); };
  await ctx.toggleRouteIntercept('api', true);
  const interceptBtn = ctx.document.getElementById('route-header')
    .querySelector('[data-action="toggle-route-intercept"]');
  assert.equal(interceptBtn.focused, true);
});

test('buildBodyViewer sets distinct Request body and Response body aria-labels, uses role="region", and toggles aria-expanded on fold buttons', () => {
  const ctx = loadWebHelpers();
  const reqBody = '{\n  "items": [\n    {\n      "id": 1\n    }\n  ]\n}';
  const jsonDecoded = { isHttp: true, bodyText: reqBody, headers: [{ name: 'Content-Type', value: 'application/json' }] };
  const reqSection = ctx.buildPayloadBodySection(reqBody, true, true, false, 's-1', 0, jsonDecoded, true);
  const resSection = ctx.buildPayloadBodySection('{\n  "ok": true\n}', true, false, false, 's-1', 0, jsonDecoded, true);

  const reqCode = reqSection.querySelector('.body-viewer-code');
  const resCode = resSection.querySelector('.body-viewer-code');
  assert.equal(reqCode.getAttribute('role'), 'region');
  assert.equal(reqCode.getAttribute('aria-label'), 'Request body');
  assert.equal(resCode.getAttribute('role'), 'region');
  assert.equal(resCode.getAttribute('aria-label'), 'Response body');

  const foldBtn = reqSection.querySelector('.body-viewer-fold-toggle');
  assert.ok(foldBtn);
  assert.equal(foldBtn.getAttribute('aria-expanded'), 'true');
  foldBtn.listeners.click();
  const collapsedBtn = reqSection.querySelector('.body-viewer-fold-toggle');
  assert.equal(collapsedBtn.getAttribute('aria-expanded'), 'false');
});

test('buildStartLineSection and buildPayloadCard only render .payload-startline-spacer when Response TTFB is present', () => {
  const ctx = loadWebHelpers();
  const withoutTtfb = ctx.buildPayloadCard('Request', {
    direction: 'CLIENT_TO_TARGET',
    decoded: { startLine: 'GET /health HTTP/1.1', headers: [] }
  }, 'CLIENT_TO_TARGET', { sessionId: 's-1', events: [] });
  assert.equal(withoutTtfb.querySelector('.payload-startline-spacer'), null);

  const withTtfb = ctx.buildPayloadCard('Request', {
    direction: 'CLIENT_TO_TARGET',
    decoded: { startLine: 'GET /health HTTP/1.1', headers: [] }
  }, 'CLIENT_TO_TARGET', {
    sessionId: 's-1',
    events: [
      { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-17T10:00:00.000Z' },
      { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-17T10:00:00.045Z' }
    ]
  });
  assert.ok(withTtfb.querySelector('.payload-startline-spacer'));
});

test('buildExchangeHeader sets aria-controls="session-notes" only when notesOpen is true', () => {
  const ctx = loadWebHelpers();
  const selection = {
    empty: false,
    requestMethod: 'GET',
    requestPath: '/orders',
    statusCode: '200',
    durationMs: 18,
    notes: ''
  };
  const closedHeader = ctx.buildExchangeHeader(selection, false, null);
  const closedBtn = closedHeader.querySelector('[data-action="toggle-session-notes"]');
  assert.equal(closedBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(closedBtn.getAttribute('aria-controls'), null);

  const openHeader = ctx.buildExchangeHeader(selection, true, null);
  const openBtn = openHeader.querySelector('[data-action="toggle-session-notes"]');
  assert.equal(openBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(openBtn.getAttribute('aria-controls'), 'session-notes');
});

test('app.css defines 4-row .payload-card grid, >= 24px fold targets, 1-column .tls-section at <=760px, and color-mix() tokens', () => {
  const css = fs.readFileSync(path.resolve('src/main/resources/web/styles/app.css'), 'utf8');
  assert.match(css, /\.payload-card\s*\{[^}]*grid-template-rows:\s*auto auto auto 1fr;/);
  assert.match(css, /\.body-viewer-fold-toggle\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/);
  assert.match(css, /@media\s*\(max-width:\s*760px\)\s*\{[\s\S]*?\.tls-section\s*\{\s*grid-template-columns:\s*1fr;/);
  assert.match(css, /\.diff-row-changed\s*\{\s*background:\s*color-mix\(/);
  assert.match(css, /\.route-pending-badge\.high\s*\{\s*border-color:\s*color-mix\(/);
  assert.equal(css.includes('.route-selection-panel'), false);
  assert.equal(css.includes('.tl-item'), false);
});

test('Headers and Body tabs render the Side-by-side and Stacked layout switcher and apply the stacked class', () => {
  const ctx = loadWebHelpers();
  const exchange = {
    request: { direction: 'CLIENT_TO_TARGET', size: 12, decoded: { isHttp: true, startLine: 'GET / HTTP/1.1', headers: [], bodyText: '' } },
    response: { direction: 'TARGET_TO_CLIENT', size: 24, decoded: { isHttp: true, startLine: 'HTTP/1.1 200 OK', headers: [], bodyText: 'ok' } }
  };
  ctx.patchState({ payloadLayout: 'split', inspectorTab: 'headers' });
  ctx.renderPayloads(exchange, { sessionId: 's-1', events: [] });

  const payloads = ctx.document.getElementById('payloads');
  const buttons = payloads.querySelectorAll('.payload-layout-btn');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].textContent, 'Side-by-side');
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
  assert.equal(buttons[1].textContent, 'Stacked');
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'false');
  assert.equal(payloads.querySelector('.payload-grid').classList.contains('payload-grid-stacked'), false);

  assert.equal(payloads.querySelectorAll('.payload-details').length, 2, 'Headers tab shows both header sections');
  assert.equal(payloads.querySelectorAll('.body-viewer').length, 0, 'Headers tab leaves bodies to the Body tab');

  ctx.setPayloadLayout('stacked');
  assert.equal(ctx.getState('payloadLayout'), 'stacked');
  assert.equal(payloads.querySelector('.payload-grid').classList.contains('payload-grid-stacked'), true);
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'false');
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');

  ctx.setState('inspectorTab', 'body');
  ctx.renderPayloads(exchange, { sessionId: 's-1', events: [] });
  assert.equal(payloads.querySelectorAll('.payload-layout-btn').length, 2);
  assert.equal(payloads.querySelector('.payload-grid').classList.contains('payload-grid-stacked'), true);
  assert.equal(payloads.querySelectorAll('.payload-details').length, 0, 'Body tab leaves headers to the Headers tab');
  assert.match(payloads.textContent, /ok/);
});

test('buildPayloadCard renders compact empty-body state without line-number gutter when body is empty', () => {
  const ctx = loadWebHelpers();
  const card = ctx.buildPayloadCard('Response', {
    direction: 'TARGET_TO_CLIENT',
    size: 40,
    decoded: { isHttp: true, startLine: 'HTTP/1.1 204 No Content', headers: [], bodyText: '' }
  }, 'TARGET_TO_CLIENT', { sessionId: 's-1', events: [] });

  assert.equal(card.classList.contains('payload-card-compact'), true);
  assert.equal(card.querySelector('.body-viewer'), null);
  const emptyBody = card.querySelector('.payload-body-empty');
  assert.ok(emptyBody);
  assert.equal(emptyBody.textContent, 'No body captured');
});

test('buildPayloadCard omits HTTP Start line and Headers sections for non-HTTP TCP payloads', () => {
  const ctx = loadWebHelpers();
  const card = ctx.buildPayloadCard('Request', {
    direction: 'CLIENT_TO_TARGET',
    size: 16,
    decoded: { isHttp: false, bodyText: 'PING 1234' }
  }, 'CLIENT_TO_TARGET', { sessionId: 's-1', events: [] });

  assert.equal(card.classList.contains('payload-card-raw'), true);
  assert.equal(card.querySelector('.payload-details'), null);
  assert.equal(card.querySelector('pre'), null);
  assert.match(card.querySelector('.payload-header').textContent, /Raw TCP/);
  assert.ok(card.querySelector('.body-viewer'));
});

test('buildPayloadBodySection displays format and transfer/content encoding chips when headers indicate JSON or gzip', () => {
  const ctx = loadWebHelpers();
  const body = '{"ok":true}';
  const decoded = {
    isHttp: true,
    bodyText: body,
    headers: [
      { name: 'Content-Type', value: 'application/json' },
      { name: 'Content-Encoding', value: 'gzip' },
      { name: 'Transfer-Encoding', value: 'chunked' }
    ]
  };
  const section = ctx.buildPayloadBodySection(body, true, false, false, 's-1', 0, decoded, true);
  const chips = section.querySelectorAll('.payload-meta-chip').map(el => el.textContent);
  assert.deepEqual(chips, ['JSON', 'gzip \u00b7 chunked']);
});

test('buildPayloadHeadersDetails displays header count, Copy headers action, and inline filter when 6+ headers exist', () => {
  const ctx = loadWebHelpers();
  const sixHeaders = [
    { name: 'Host', value: 'api.example.com' },
    { name: 'Accept', value: 'application/json' },
    { name: 'Authorization', value: 'Bearer secret-token' },
    { name: 'X-Trace-Id', value: 'trace-123' },
    { name: 'Content-Type', value: 'application/json' },
    { name: 'User-Agent', value: 'curl/8.5' }
  ];
  const decoded = { isHttp: true, headers: sixHeaders };
  const details = ctx.buildPayloadHeadersDetails('Request', sixHeaders, decoded, true, { Request: true });

  assert.equal(details.querySelector('.payload-headers-title').textContent, 'Headers (6)');
  const copyHeadersBtn = details.querySelector('[data-action="copy-current-headers"]');
  assert.ok(copyHeadersBtn);
  assert.equal(copyHeadersBtn.dataset.isRequest, 'true');

  const filterInput = details.querySelector('.headers-filter-input');
  assert.ok(filterInput, 'should render inline filter input when >= 6 headers exist');
  filterInput.value = 'trace';
  filterInput.listeners.input();
  const rows = details.querySelectorAll('tr.header-row');
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /X-Trace-Id/);

  const twoHeaders = sixHeaders.slice(0, 2);
  const smallDetails = ctx.buildPayloadHeadersDetails('Response', twoHeaders, { isHttp: true, headers: twoHeaders }, false, { Response: true });
  assert.equal(smallDetails.querySelector('.payload-headers-title').textContent, 'Headers (2)');
  assert.equal(smallDetails.querySelector('.headers-filter-input'), null);
});

test('the Headers tab has no scroll area of its own and fills the inspector', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /\.inspector-tabpanel-headers \.payload-details-body \{\s*max-height: none;/);
  assert.match(css, /\.inspector-tabpanel-headers \.payload-grid \{\s*flex: 1 0 auto;/);
});

test('request actions keep their own width on phones and their menu floats', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /\.exchange-header \.payload-actions-menu-trigger \{\s*width: auto;/);
  assert.match(css, /\.exchange-header \.payload-actions > button \{\s*flex: none;/);
  assert.match(css, /\.exchange-header \.payload-actions-menu-items \{\s*position: absolute;/);
});

test('frames stack by the width of the inspector, not of the window', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /@container inspector \(max-width: 760px\) \{\s*\.ws-frames \{\s*grid-template-columns: 1fr;/);
});

test('the Frames tab fills the inspector instead of stopping at a share of the window', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /flex: 1 0 360px;\s*min-height: 0;/, 'without it the rows stretch the pane instead of scrolling');
  assert.doesNotMatch(/\.ws-frames-list \{([^}]*)\}/.exec(css)[1], /max-height/);
  assert.match(css, /\.ws-frame-preview \.body-viewer-scroll \{\s*position: absolute;\s*inset: 0;\s*max-height: none;/);
});

test('renderHeadersTable filters headers by name or value and exposes per-row copy button', () => {
  const ctx = loadWebHelpers();
  const headers = [
    { name: 'Authorization', value: 'Bearer abc123' },
    { name: 'Content-Type', value: 'application/json' }
  ];
  const filtered = ctx.renderHeadersTable(headers, { isHttp: true }, true, 'abc123');
  const rows = filtered.querySelectorAll('tr.header-row');
  assert.equal(rows.length, 1);
  const copyBtn = rows[0].querySelector('[data-action="copy-header-value"]');
  assert.ok(copyBtn);
  assert.equal(copyBtn.dataset.headerValue, 'Bearer abc123');
  assert.equal(copyBtn.getAttribute('aria-label'), 'Copy Authorization value');

  const empty = ctx.renderHeadersTable(headers, { isHttp: true }, true, 'nonexistent');
  assert.equal(empty.className.includes('headers-filter-empty'), true);
  assert.match(empty.textContent, /No headers match "nonexistent"/);
});

test('copyHeaderValue copies value and flashes inline Copied state on trigger button', () => {
  const ctx = loadWebHelpers();
  let copiedValue = null;
  ctx.copyText = text => { copiedValue = text; };
  const btn = ctx.document.createElement('button');
  btn.textContent = 'Copy value';

  ctx.copyHeaderValue('Bearer xyz', btn);
  assert.equal(copiedValue, 'Bearer xyz');
  assert.equal(btn.textContent, 'Copied');
  assert.equal(btn.classList.contains('is-copied'), true);
  if (btn._copiedTimer) clearTimeout(btn._copiedTimer);
});

test('buildPayloadBodySection switches between Pretty and Raw views for JSON payloads', () => {
  const ctx = loadWebHelpers();
  const raw = '{"user":"ana","active":true}';
  const formatted = '{\n  "user": "ana",\n  "active": true\n}';
  const decoded = {
    isHttp: true,
    bodyText: raw,
    headers: [{ name: 'Content-Type', value: 'application/json' }]
  };
  const section = ctx.buildPayloadBodySection(formatted, true, true, false, 's-1', 0, decoded, true);
  const viewer = section.querySelector('.body-viewer');
  const rawBtn = section.querySelector('[data-body-view="raw"]');
  const prettyBtn = section.querySelector('[data-body-view="pretty"]');
  assert.ok(rawBtn);
  assert.ok(prettyBtn);
  assert.equal(viewer.dataset.mode, 'json');

  rawBtn.listeners.click();
  assert.equal(viewer.dataset.mode, 'text');
  assert.equal(viewer.querySelector('.body-viewer-code').textContent, raw);
  assert.equal(rawBtn.getAttribute('aria-pressed'), 'true');

  prettyBtn.listeners.click();
  assert.equal(viewer.dataset.mode, 'json');
  assert.equal(prettyBtn.getAttribute('aria-pressed'), 'true');
});

test('body viewer applies wrap class and persists bodyWrap preference', () => {
  const ctx = loadWebHelpers();
  const viewer = ctx.buildBodyViewer('a very long line', 'text', 'Request body');
  ctx.document.getElementById('payloads').replaceChildren(viewer);
  assert.equal(viewer.classList.contains('is-wrapped'), false);

  ctx.setBodyWrap(true);
  assert.equal(ctx.getState('bodyWrap'), true);
  assert.equal(viewer.classList.contains('is-wrapped'), true);

  ctx.setBodyWrap(false);
  assert.equal(ctx.getState('bodyWrap'), false);
  assert.equal(viewer.classList.contains('is-wrapped'), false);
});

test('setAllBodyFolds collapses and expands all foldable JSON blocks', () => {
  const ctx = loadWebHelpers();
  const viewer = ctx.buildBodyViewer('{\n  "a": {\n    "b": 1\n  }\n}', 'json', 'Response body');
  const foldedCount = ctx.setAllBodyFolds(viewer, true);
  assert.ok(foldedCount >= 1);
  const toggles = viewer.querySelectorAll('.body-viewer-fold-toggle');
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'false');

  const expandedCount = ctx.setAllBodyFolds(viewer, false);
  assert.equal(expandedCount, 0);
  const expandedToggles = viewer.querySelectorAll('.body-viewer-fold-toggle');
  assert.equal(expandedToggles[0].getAttribute('aria-expanded'), 'true');
});

test('applyBodySearch highlights matching text and reports match count', () => {
  const ctx = loadWebHelpers();
  const viewer = ctx.buildBodyViewer('{\n  "token": "abc",\n  "refreshToken": "abc"\n}', 'json', 'Response body');
  const result = ctx.applyBodySearch(viewer, 'abc');
  assert.equal(result.matchCount, 2);
  const marks = viewer.querySelectorAll('mark.body-search-match');
  assert.equal(marks.length, 2);
  assert.equal(marks[0].textContent, 'abc');

  const cleared = ctx.applyBodySearch(viewer, '');
  assert.equal(cleared.matchCount, 0);
  assert.equal(viewer.querySelectorAll('mark.body-search-match').length, 0);
});

test('openBodyViewModal renders Pretty/Raw, Wrap, Fold all, and search controls', async () => {
  const ctx = loadWebHelpers();
  vm.runInContext(fs.readFileSync(path.join(jsRoot, 'body-modal.js'), 'utf8'), ctx);
  const jsonText = '{"items":[{"id":1}]}';
  ctx.setState('lastLoadedSession', {
    sessionId: 's-1',
    exchanges: [{
      index: 0,
      request: {
        decoded: {
          isHttp: true,
          bodyText: jsonText,
          headers: [{ name: 'Content-Type', value: 'application/json' }]
        }
      }
    }]
  });
  ctx.setState('activeExchangeIndex', 0);

  await ctx.openBodyViewModal(true);
  const controls = ctx.document.getElementById('body-view-modal-controls');
  const container = ctx.document.getElementById('body-view-modal-viewer-container');
  assert.ok(controls.querySelector('[data-body-view="pretty"]'));
  assert.ok(controls.querySelector('[data-body-view="raw"]'));
  assert.ok(controls.querySelector('.body-wrap-toggle'));
  assert.ok(controls.querySelector('.body-fold-all-btn'));
  assert.ok(container.querySelector('.body-search-input'));
  assert.ok(container.querySelector('.body-viewer'));
});

test('route modal manages multiple target profiles, active target selection, dirty tracking, and payload emission', () => {
  const ctx = loadWebHelpers();
  ctx.openAddRouteModal();
  ctx.document.getElementById('rm-id').value = 'orders-api';
  ctx.document.getElementById('rm-listener-host').value = '127.0.0.1';
  ctx.document.getElementById('rm-listener-port').value = '9001';
  ctx.document.getElementById('rm-target-name').value = 'Local';
  ctx.document.getElementById('rm-target-host').value = 'localhost';
  ctx.document.getElementById('rm-target-port').value = '8080';

  ctx.addRouteTarget();
  ctx.document.getElementById('rm-target-name').value = 'Staging';
  ctx.document.getElementById('rm-target-host').value = 'staging.internal';
  ctx.document.getElementById('rm-target-port').value = '8443';
  ctx.document.getElementById('rm-target-transport').value = 'TLS';
  ctx.toggleTargetTls('TLS');
  ctx.setActiveRouteTarget();

  const payload = ctx.buildRoutePayload();
  assert.equal(payload.targets.length, 2);
  assert.equal(payload.targets[0].name, 'Local');
  assert.equal(payload.targets[0].host, 'localhost');
  assert.equal(payload.targets[1].name, 'Staging');
  assert.equal(payload.targets[1].host, 'staging.internal');
  assert.equal(payload.targets[1].transport, 'TLS');
  assert.equal(payload.activeTargetId, payload.targets[1].id);
  assert.equal(payload.target.host, 'staging.internal');
  assert.equal(ctx.isRouteModalDirty(), true);

  // Removing a target updates the list and prevents removing the last remaining target
  ctx.removeRouteTarget(payload.targets[1].id);
  const afterRemove = ctx.buildRoutePayload();
  assert.equal(afterRemove.targets.length, 1);
  assert.equal(afterRemove.activeTargetId, afterRemove.targets[0].id);

  ctx.removeRouteTarget(afterRemove.targets[0].id);
  assert.match(ctx.document.getElementById('route-modal-error').textContent, /At least one target host is required/);
});

test('route modal populates multiple targets in edit and duplicate modes and validates duplicates and missing hosts', () => {
  const ctx = loadWebHelpers();
  ctx.setStatus = () => {};
  const route = {
    id: 'payments',
    listener: { host: '127.0.0.1', port: 9010, transport: 'PLAIN' },
    activeTargetId: 'prod',
    target: { id: 'prod', name: 'Prod', host: 'prod.pay.local', port: 443, transport: 'TLS', tlsKeystorePasswordConfigured: true },
    targets: [
      { id: 'dev', name: 'Dev', host: 'dev.pay.local', port: 8080, transport: 'PLAIN' },
      { id: 'prod', name: 'Prod', host: 'prod.pay.local', port: 443, transport: 'TLS', tlsKeystore: '/p.p12', tlsKeystorePasswordConfigured: true }
    ]
  };
  ctx.setState('proxyConfig', { routes: [route] });

  ctx.openEditRouteModal('payments');
  assert.equal(ctx.document.getElementById('rm-target-name').value, 'Prod');
  assert.equal(ctx.document.getElementById('rm-target-host').value, 'prod.pay.local');
  assert.equal(ctx.isRouteModalDirty(), false);

  const editPayload = ctx.buildRoutePayload();
  assert.equal(editPayload.targets.length, 2);
  assert.equal(editPayload.activeTargetId, 'prod');
  assert.equal(editPayload.targets[1].tlsKeystorePassword, '__PRESERVE_SECRET__');

  // Duplicate mode clears stored secret preservation and listener port
  ctx.openDuplicateRouteModal('payments');
  const dupPayload = ctx.buildRoutePayload();
  assert.equal(dupPayload.targets.length, 2);
  assert.equal(dupPayload.targets[1].tlsKeystorePassword, undefined);

  // Validation catches duplicate target names
  ctx.selectRouteTarget('dev');
  ctx.document.getElementById('rm-target-name').value = 'Prod';
  ctx.document.getElementById('rm-listener-port').value = '9011';
  const invalidPayload = ctx.buildRoutePayload();
  assert.equal(ctx.validateRouteForm(invalidPayload), false);
  assert.match(ctx.document.getElementById('route-modal-error').textContent, /Duplicate target name or ID/);
});

test('route header renders inline active-target switcher and sidebar shows multi-target badge', () => {
  const ctx = loadWebHelpers();
  const multiRoute = {
    id: 'orders',
    listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN', clientAuth: 'NONE' },
    activeTargetId: 'staging',
    target: { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' },
    targets: [
      { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
      { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' },
      { id: 'prod', name: 'Prod', host: 'prod.local', port: 443, transport: 'TLS' }
    ]
  };
  ctx.setState('proxyConfig', { interceptMode: 'NONE', routes: [multiRoute] });

  const identity = ctx.buildRouteHeaderIdentity('orders', '127.0.0.1:9001', 'staging.local:8443');
  const switcher = identity.querySelector('select.route-active-target-select');
  assert.ok(switcher);
  assert.equal(switcher.dataset.action, 'switch-route-target');
  assert.equal(switcher.dataset.routeId, 'orders');
  assert.equal(switcher.value, 'staging');
  assert.equal(switcher.children.length, 3);

  const row = ctx.buildRouteListItem({
    routeId: 'orders',
    listenerAddress: '127.0.0.1:9001',
    targetAddress: 'staging.local:8443',
    sessions: [],
    status: 'CLOSED',
    requestCount: 0,
    errorCount: 0
  }, 'orders');
  const badge = row.querySelector('.route-targets-badge');
  assert.ok(badge);
  assert.equal(badge.textContent, '+2 targets');
});

test('config drawer lists configured targets with active indicator and switch button and command palette adds target switch commands', () => {
  const ctx = loadWebHelpers();
  const multiRoute = {
    id: 'orders',
    listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN', clientAuth: 'NONE' },
    activeTargetId: 'dev',
    target: { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
    targets: [
      { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
      { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' }
    ]
  };
  const block = ctx.buildConfigRouteBlock(multiRoute);
  const items = block.querySelectorAll('.config-target-item');
  assert.equal(items.length, 2);
  assert.equal(items[0].querySelector('.config-target-active').textContent, 'Active');
  const useBtn = items[1].querySelector('button[data-action="switch-route-target-btn"]');
  assert.ok(useBtn);
  assert.equal(useBtn.textContent, 'Use');
  assert.equal(useBtn.dataset.targetId, 'staging');

  const commands = ctx.buildPaletteCommands({ proxyConfig: { routes: [multiRoute] } });
  const switchCmd = commands.find(c => c.id === 'switch-target:orders:staging');
  assert.ok(switchCmd);
  assert.equal(switchCmd.label, 'Switch target: orders -> Staging');
  assert.equal(commands.find(c => c.id === 'switch-target:orders:dev'), undefined);
});

test('replay edit modal populates target profile selector and sends selected targetId when replaying to target', async () => {
  const ctx = loadWebHelpers();
  vm.runInContext(fs.readFileSync(path.join(jsRoot, 'replay-edit-modal.js'), 'utf8'), ctx);
  const multiRoute = {
    id: 'orders',
    listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN' },
    activeTargetId: 'dev',
    target: { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
    targets: [
      { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
      { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' }
    ]
  };
  ctx.setState('proxyConfig', { routes: [multiRoute] });
  ctx.populateReplayEditTargets(multiRoute);

  const group = ctx.document.getElementById('replay-edit-target-group');
  const select = ctx.document.getElementById('replay-edit-target-select');
  assert.equal(group.hidden, false);
  assert.equal(select.children.length, 3);
  assert.equal(select.children[0].textContent, 'Active target (Dev)');
  assert.equal(select.children[2].value, 'staging');

  let sentBody = null;
  ctx.fetchJson = async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return { status: 'OK', destination: 'target', responseStatusCode: 200, durationMillis: 12 };
  };
  ctx.setStatus = () => {};
  ctx.document.getElementById('replay-edit-modal').dataset.routeId = 'orders';
  ctx.document.getElementById('replay-edit-method').value = 'GET';
  ctx.document.getElementById('replay-edit-path').value = '/health';
  select.value = 'staging';

  await ctx.submitReplayEdit('target');
  assert.equal(sentBody.targetId, 'staging');
  assert.equal(sentBody.destination, 'target');
});

test('request builder summary and overview route health reflect active target name and multi-target count', () => {
  const ctx = loadWebHelpers();
  vm.runInContext(fs.readFileSync(path.join(jsRoot, 'request-builder-modal.js'), 'utf8'), ctx);
  const multiRoute = {
    id: 'orders',
    listener: { host: '127.0.0.1', port: 9001, transport: 'PLAIN' },
    activeTargetId: 'staging',
    target: { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' },
    targets: [
      { id: 'dev', name: 'Dev', host: 'dev.local', port: 8080, transport: 'PLAIN' },
      { id: 'staging', name: 'Staging', host: 'staging.local', port: 8443, transport: 'TLS' }
    ]
  };
  ctx.setState('proxyConfig', { routes: [multiRoute] });
  ctx.populateRequestBuilderRoutes();
  ctx.document.getElementById('rb-route-select').value = 'orders';
  ctx.updateRequestBuilderSummary();
  const rbSummaryText = ctx.document.getElementById('rb-summary').textContent;
  assert.match(rbSummaryText, /Staging/);
  assert.match(rbSummaryText, /2 targets/);

  const viewModel = ctx.buildOverviewViewModel({
    windowMinutes: 60,
    totals: { requests: 1, errors: 0 },
    routes: [{
      routeId: 'orders',
      listener: '127.0.0.1:9001',
      target: 'staging.local:8443',
      targetCount: 2,
      activeTargetName: 'Staging',
      status: 'healthy',
      requests: 1,
      errors: 0,
      sparkline: []
    }]
  });
  const table = ctx.buildRouteHealthTable(viewModel);
  const flowEl = table.querySelector('.overview-flow');
  assert.equal(flowEl.textContent, '127.0.0.1:9001 → Staging (staging.local:8443) (+1)');
});

test('palette offers session export and import commands', () => {
  const ctx = loadWebHelpers();
  const commands = ctx.buildPaletteCommands({});
  const exportCommand = commands.find(command => command.id === 'export-sessions');
  const importCommand = commands.find(command => command.id === 'import-sessions');
  assert.equal(exportCommand?.label, 'Export sessions');
  assert.equal(importCommand?.label, 'Import sessions');
  assert.equal(typeof exportCommand.run, 'function');
  assert.equal(typeof importCommand.run, 'function');
});

test('session export url is scoped to the selected route', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.buildSessionExportUrl(null), '/api/export');
  assert.equal(ctx.buildSessionExportUrl('payments api'), '/api/export?routeId=payments%20api');
});

test('import result toast reports imported and skipped sessions', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.formatImportResult({ imported: 3, skipped: 1 }), 'Imported 3 sessions (1 skipped)');
  assert.equal(ctx.formatImportResult({ imported: 1, skipped: 0 }), 'Imported 1 session (0 skipped)');
  assert.equal(ctx.formatImportResult({}), 'Imported 0 sessions (0 skipped)');
});

test('imported sessions appear as a route group without route actions', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({
    proxyConfig: { routes: [{ id: 'route-a' }] },
    allSessions: [
      { sessionId: 's-1', routeId: 'route-a', status: 'CLOSED' },
      { sessionId: 's-2', routeId: 'imported', status: 'CLOSED' },
      { sessionId: 's-3', routeId: 'deleted-route', status: 'CLOSED' }
    ],
    routeStats: {}
  });

  assert.deepEqual(Array.from(ctx.groupedRoutes(), route => route.routeId).sort(), ['imported', 'route-a']);

  const imported = ctx.groupedRoutes().find(route => route.routeId === 'imported');
  const row = ctx.buildRouteListItem(imported, 'imported');
  assert.equal(row.querySelector('[data-action="edit-route"]'), null);
  assert.equal(row.querySelector('[data-action="delete-route"]'), null);

  const header = ctx.buildRouteHeaderActions('imported', 0, true);
  assert.equal(header.querySelector('[data-action="toggle-route-intercept"]'), null);
  assert.equal(header.querySelector('[data-action="delete-route"]'), null);
  assert.ok(header.querySelector('[data-action="export-har"]'));

  const configured = ctx.buildRouteListItem(ctx.groupedRoutes().find(route => route.routeId === 'route-a'), 'route-a');
  assert.ok(configured.querySelector('[data-action="edit-route"]'));
});

test('builds request query with time range', () => {
  const ctx = loadWebHelpers();
  const now = Date.parse('2026-12-18T12:00:00Z');

  assert.deepEqual(JSON.parse(JSON.stringify(ctx.resolveTimeRange({ preset: '15m' }, now))),
    { from: '2026-12-18T11:45:00.000Z', to: null });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.resolveTimeRange({ preset: 'all' }, now))), { from: null, to: null });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.resolveTimeRange({ preset: 'bogus' }, now))), { from: null, to: null });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.resolveTimeRange(
    { preset: 'custom', from: '2026-12-18T08:00:00Z', to: '2026-12-18T09:00:00Z' }, now))),
  { from: '2026-12-18T08:00:00.000Z', to: '2026-12-18T09:00:00.000Z' });

  const params = ctx.buildRequestQueryParams({
    routeId: 'api', limit: 25, cursor: 'c-1', method: 'GET', statusCode: '', q: '  orders ',
    range: ctx.resolveTimeRange({ preset: '1h' }, now)
  });
  assert.equal(params.toString(),
    'limit=25&routeId=api&cursor=c-1&method=GET&q=orders&from=2026-12-18T11%3A00%3A00.000Z');

  const facets = ctx.buildRequestQueryParams({ routeId: 'api', range: { from: null, to: '2026-12-18T09:00:00.000Z' } });
  assert.equal(facets.toString(), 'routeId=api&to=2026-12-18T09%3A00%3A00.000Z');
});

test('time range preset persists, shows custom fields and is reset by clear filters', () => {
  const ctx = loadWebHelpers();
  const store = new Map();
  ctx.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  };
  ctx.selectRequestTimeRangePreset('custom', Date.parse('2026-12-18T12:00:00Z'));
  const stored = JSON.parse(ctx.localStorage.getItem('tcpmon-request-time-range'));
  assert.equal(stored.preset, 'custom');
  assert.equal(stored.from, '2026-12-18T11:00:00.000Z');
  assert.equal(stored.to, '2026-12-18T12:00:00.000Z');

  const toolbar = ctx.buildRequestToolbar('', true);
  assert.ok(toolbar.querySelector('#request-time-from'));
  assert.ok(toolbar.querySelector('#request-time-to'));
  assert.ok(ctx.isTimeRangeActive());
  assert.match(ctx.activeFilterSummary(), /^time range .+ – .+$/);

  ctx.updateCustomTimeRange('2026-12-18T10:00', '2026-12-18T10:05');
  const edited = ctx.getState('requestTimeRange');
  assert.equal(Date.parse(edited.to) - Date.parse(new Date('2026-12-18T10:05').toISOString()), 59_999);
  assert.equal(edited.from, new Date('2026-12-18T10:00').toISOString());
  ctx.updateCustomTimeRange('2026-12-18T10:00', '');
  assert.equal(ctx.getState('requestTimeRange').to, null);

  ctx.selectRequestTimeRangePreset('24h');
  assert.equal(ctx.describeTimeRange(), 'last 24 h');
  assert.equal(ctx.buildRequestToolbar('', true).querySelector('#request-time-from'), null);

  ctx.patchState({ requestMethodFilterValue: 'GET' });
  ctx.resetRequestFilterState();
  assert.equal(ctx.getState('requestMethodFilterValue'), '');
  assert.equal(ctx.isTimeRangeActive(), false);
  assert.equal(JSON.parse(ctx.localStorage.getItem('tcpmon-request-time-range')).preset, 'all');
});

test('builds har from filtered rows only', () => {
  const ctx = loadWebHelpers();
  const exchange = (index, path, status) => ({
    index,
    request: { size: 30, decoded: { request: { method: 'GET', path, version: 'HTTP/1.1' }, headers: [{ name: 'Host', value: 'api' }], bodyText: '' } },
    response: { size: 12, decoded: { startLine: `HTTP/1.1 ${status} X`, headers: [], bodyText: 'preview' } }
  });
  const details = {
    's-1': { targetAddress: 'api.local:443', events: [], exchanges: [exchange(0, '/one', 200), exchange(1, '/two', 404)] },
    's-2': { targetAddress: 'api.local:443', events: [], exchanges: [exchange(0, '/three', 500)] }
  };
  // The filter matched exchange 1 of s-1 and exchange 0 of s-2, but not exchange 0 of s-1.
  const rows = [
    { sessionId: 's-1', exchangeIndex: 1, startedAt: '2026-12-18T10:00:01Z', durationMs: 40 },
    { sessionId: 's-2', exchangeIndex: 0, startedAt: '2026-12-18T10:00:02Z', durationMs: 25 },
    { sessionId: 's-gone', exchangeIndex: 0, startedAt: '2026-12-18T10:00:03Z', durationMs: 5 }
  ];

  const har = ctx.buildHarFromRows(rows, details, { 's-2:0': { request: '', response: 'full body' } });

  assert.equal(har.log.version, '1.2');
  assert.deepEqual(Array.from(har.log.entries, entry => entry.request.url),
    ['https://api.local:443/two', 'https://api.local:443/three']);
  assert.deepEqual(Array.from(har.log.entries, entry => entry.response.status), [404, 500]);
  assert.equal(har.log.entries[0].startedDateTime, '2026-12-18T10:00:01.000Z');
  assert.equal(har.log.entries[0].time, 40);
  assert.equal(har.log.entries[0].response.content.text, 'preview');
  assert.equal(har.log.entries[1].response.content.text, 'full body');
});

test('request toolbar offers filtered HAR export only when rows are shown', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.buildRequestToolbar('', false).querySelector('[data-action="export-filtered-har"]'), null);
  ctx.patchState({ requestRows: [{ sessionId: 's-1', exchangeIndex: 0 }] });
  const button = ctx.buildRequestToolbar('', false).querySelector('.table-options-panel [data-action="export-filtered-har"]');
  assert.ok(button);
  assert.match(button.textContent, /Export filtered as HAR/);
});

test('table options menu holds rows, density and filtered HAR export', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({ requestRows: [{ sessionId: 's-1', exchangeIndex: 0 }] });
  const menu = ctx.buildTableOptionsMenu();
  const panel = menu.querySelector('.table-options-panel');
  const fields = panel.querySelectorAll('label.toolbar-field');
  assert.deepEqual(fields.map(field => field.getAttribute('for')), ['request-page-size', 'request-density']);
  assert.deepEqual(fields.map(field => field.querySelector('.toolbar-field-label').textContent), ['Rows', 'Density']);
  assert.ok(panel.querySelector('[data-action="export-filtered-har"]'));
  assert.equal(menu.open, undefined, 'the menu starts closed');

  ctx.patchState({ tableOptionsOpen: true });
  assert.equal(ctx.buildTableOptionsMenu().open, true, 'a re-render keeps the menu open while a control inside it changes');
});

test('table density defaults to compact and page size defaults to 50 without stored preferences', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.window.uiState.requestPageSize, 50);
  assert.equal(ctx.window.uiState.tableDensity, 'compact');

  const store = new Map();
  ctx.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  };
  ctx.initializeTableDensity();
  assert.equal(ctx.window.uiState.tableDensity, 'compact');
  store.set('tcpmon-table-density', 'comfortable');
  ctx.initializeTableDensity();
  assert.equal(ctx.window.uiState.tableDensity, 'comfortable', 'a saved Comfortable choice still wins');

  const pageSizes = ctx.renderPageSizeOptions.call(null);
  ctx.window.uiState.requestPageSize = undefined;
  assert.equal(ctx.renderPageSizeOptions().find(option => option.selected)?.value, '50');
  assert.equal(pageSizes.length, 4);
});

test('formats hex dump rows with offset hex and ascii', () => {
  const ctx = loadWebHelpers();
  const bytes = new Uint8Array(Array.from('Hello, hex view!AB', ch => ch.charCodeAt(0)));
  const rows = ctx.formatHexDump(bytes).split('\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0], '00000000  48 65 6c 6c 6f 2c 20 68  65 78 20 76 69 65 77 21  |Hello, hex view!|');
  assert.equal(rows[1], '00000010  41 42                                             |AB|');
  assert.equal(ctx.formatHexDump(new Uint8Array([0x41]), 0x1000), '00001000  41                                                |A|');
  assert.equal(ctx.formatHexDump(new Uint8Array(0)), '');
});

test('replaces non printable bytes with dots', () => {
  const ctx = loadWebHelpers();
  const dump = ctx.formatHexDump(new Uint8Array([0x00, 0x0a, 0x1f, 0x20, 0x7e, 0x7f, 0x80, 0xff]));
  // 8 bytes: three control bytes, space, tilde, DEL and two non-ASCII bytes.
  assert.equal(dump, '00000000  00 0a 1f 20 7e 7f 80 ff                           |... ~...|');
});

test('detects binary payloads', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.isBinaryBody({ contentType: 'image/png' }), true);
  assert.equal(ctx.isBinaryBody({ contentType: 'application/octet-stream; charset=binary', text: 'abc' }), true);
  assert.equal(ctx.isBinaryBody({ contentType: 'application/json; charset=utf-8', text: '{}' }), false);
  assert.equal(ctx.isBinaryBody({ contentType: 'application/vnd.api+json', text: '{}' }), false);
  assert.equal(ctx.isBinaryBody({ contentType: 'text/plain' }), false);
  // Without a content type, invalid UTF-8 decides.
  assert.equal(ctx.isBinaryBody({ bytes: new Uint8Array([0xff, 0xfe, 0x00]) }), true);
  assert.equal(ctx.isBinaryBody({ bytes: new Uint8Array([0x68, 0x69]) }), false);
  assert.equal(ctx.isBinaryBody({ text: 'GIF89a\uFFFD\uFFFD' }), true);
  assert.equal(ctx.isBinaryBody({ text: 'plain text' }), false);
});

test('binary body opens in hex view with a 64 KiB limit and load all', async () => {
  const ctx = loadWebHelpers();
  const requested = [];
  const total = 70 * 1024;
  ctx.fetchJson = async url => {
    requested.push(url);
    const limited = url.includes('maxBytes=');
    const length = limited ? 64 * 1024 : total;
    return { bodyBase64: Buffer.alloc(length, 0x41).toString('base64'), bodyByteLength: total };
  };
  const decoded = {
    isHttp: true,
    bodyText: '\uFFFD\uFFFDPNG',
    headers: [{ name: 'Content-Type', value: 'image/png' }]
  };
  const section = ctx.buildPayloadBodySection('\uFFFD\uFFFDPNG', true, false, false, 's-9', 2, decoded, true);
  const viewer = section.querySelector('.body-viewer');
  const hexBtn = section.querySelector('[data-body-view="hex"]');
  assert.ok(hexBtn);
  assert.equal(hexBtn.getAttribute('aria-pressed'), 'true');
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(requested[0], '/api/sessions/s-9/exchanges/2/body?direction=response&maxBytes=65536');
  assert.equal(viewer.dataset.mode, 'hex');
  assert.match(viewer.querySelector('.body-viewer-code').textContent, /^00000000  41 41/);
  const notice = section.querySelector('.body-hex-notice');
  assert.notEqual(notice.style.display, 'none');
  assert.match(notice.textContent, /Showing first 64 KiB/);

  notice.querySelector('.body-hex-load-all').listeners.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(requested[1], '/api/sessions/s-9/exchanges/2/body?direction=response');
  assert.equal(notice.style.display, 'none');

  section.querySelector('[data-body-view="pretty"]').listeners.click();
  assert.equal(viewer.dataset.mode, 'text');
  assert.equal(section.querySelector('[data-body-view="pretty"]').textContent, 'Text');
});

test('diff lines marks added and removed lines', () => {
  const ctx = loadWebHelpers();
  const lines = ctx.diffLines('{\n  "a": 1,\n  "b": 2\n}', '{\n  "a": 1,\n  "b": 3,\n  "c": 4\n}');
  assert.deepEqual(JSON.parse(JSON.stringify(lines)), [
    { type: 'equal', text: '{' },
    { type: 'equal', text: '  "a": 1,' },
    { type: 'removed', text: '  "b": 2' },
    { type: 'added', text: '  "b": 3,' },
    { type: 'added', text: '  "c": 4' },
    { type: 'equal', text: '}' }
  ]);
});

test('diff lines keeps common lines between changes', () => {
  const ctx = loadWebHelpers();
  const types = Array.from(ctx.diffLines('x\nkeep\ny', 'keep\nz'), line => `${line.type}:${line.text}`);
  assert.deepEqual(types, ['removed:x', 'equal:keep', 'removed:y', 'added:z']);
});

test('diff headers reports changed values', () => {
  const ctx = loadWebHelpers();
  const rows = ctx.diffHeaders(
    [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Old', value: '1' }, { name: 'Accept', value: '*/*' }],
    [{ name: 'content-type', value: 'text/plain' }, { name: 'X-New', value: '2' }, { name: 'Accept', value: '*/*' }]
  );
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    { name: 'Accept', type: 'equal', a: '*/*', b: '*/*' },
    { name: 'Content-Type', type: 'changed', a: 'application/json', b: 'text/plain' },
    { name: 'X-New', type: 'added', a: null, b: '2' },
    { name: 'X-Old', type: 'removed', a: '1', b: null }
  ]);
});

test('diff headers joins repeated headers', () => {
  const ctx = loadWebHelpers();
  const rows = ctx.diffHeaders(
    [{ name: 'Set-Cookie', value: 'a=1' }, { name: 'Set-Cookie', value: 'b=2' }],
    [{ name: 'Set-Cookie', value: 'a=1, b=2' }]
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'equal');
});

test('diff of identical bodies has only equal lines', () => {
  const ctx = loadWebHelpers();
  const body = '{\n  "id": 7\n}';
  const lines = ctx.diffLines(body, body);
  assert.equal(lines.length, 3);
  assert.ok(lines.every(line => line.type === 'equal'));
});

test('compare selection keeps the last two rows and toggles a row off', () => {
  const ctx = loadWebHelpers();
  ctx.toggleCompareSelection({ sessionId: 's-1', exchangeIndex: 0 });
  ctx.toggleCompareSelection({ sessionId: 's-2', exchangeIndex: 0 });
  ctx.toggleCompareSelection({ sessionId: 's-3', exchangeIndex: 1 });
  assert.deepEqual(Array.from(ctx.getState('compareSelection'), item => item.sessionId), ['s-2', 's-3']);
  assert.equal(ctx.isInCompareSelection('s-3', 1), true);
  assert.equal(ctx.isInCompareSelection('s-1', 0), false);
  ctx.toggleCompareSelection({ sessionId: 's-2', exchangeIndex: 0 });
  assert.deepEqual(Array.from(ctx.getState('compareSelection'), item => item.sessionId), ['s-3']);
});

test('request toolbar shows compare button enabled only with two selected rows', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.buildRequestToolbar('', false).querySelector('[data-action="open-compare-modal"]'), null);
  ctx.toggleCompareSelection({ sessionId: 's-1', exchangeIndex: 0 });
  let button = ctx.buildRequestToolbar('', false).querySelector('[data-action="open-compare-modal"]');
  assert.equal(button.textContent, 'Compare (1)');
  assert.equal(button.disabled, true);
  ctx.toggleCompareSelection({ sessionId: 's-2', exchangeIndex: 0 });
  button = ctx.buildRequestToolbar('', false).querySelector('[data-action="open-compare-modal"]');
  assert.equal(button.textContent, 'Compare (2)');
  assert.equal(button.disabled, false);
});

test('palette offers compare selected exchanges command', () => {
  const ctx = loadWebHelpers();
  const command = ctx.buildPaletteCommands({}).find(item => item.id === 'compare-exchanges');
  assert.equal(command?.label, 'Compare selected exchanges');
  assert.equal(typeof command.run, 'function');
});

test('compare part shows header changes and a pretty printed body diff', () => {
  const ctx = loadWebHelpers();
  const side = (status, body) => ({
    payload: {
      decoded: {
        isHttp: true,
        startLine: `HTTP/1.1 ${status}`,
        headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Run', value: status }],
        bodyText: body
      }
    },
    bodyText: null
  });
  const section = ctx.buildComparePart('response', side('200 OK', '{"id":1,"ok":true}'), side('500 Error', '{"id":1,"ok":false}'));
  const changedHeaders = section.querySelectorAll('tr[data-diff-type="changed"]');
  assert.equal(changedHeaders.length, 1);
  const removed = section.querySelectorAll('.compare-line-removed').map(line => line.textContent);
  const added = section.querySelectorAll('.compare-line-added').map(line => line.textContent);
  assert.deepEqual(removed, ['- HTTP/1.1 200 OK', '-   "ok": true']);
  assert.deepEqual(added, ['+ HTTP/1.1 500 Error', '+   "ok": false']);
});

test('compare orders the selection with the earlier exchange first', () => {
  const ctx = loadWebHelpers();
  const later = { sessionId: 's-2', startedAt: '2026-12-18T10:00:05Z' };
  const earlier = { sessionId: 's-1', startedAt: '2026-12-18T10:00:01Z' };
  assert.deepEqual(Array.from(ctx.orderCompareSelection([later, earlier]), item => item.sessionId), ['s-1', 's-2']);
  assert.deepEqual(Array.from(ctx.orderCompareSelection([{ sessionId: 'x' }, { sessionId: 'y' }]), item => item.sessionId), ['x', 'y']);
});

const wsFrame = (seq, direction, opcode, text, extra = {}) => ({
  seq,
  direction,
  opcode,
  fin: true,
  length: Buffer.byteLength(text),
  storedBytes: Buffer.byteLength(text),
  payloadBase64: Buffer.from(text).toString('base64'),
  timestamp: '2026-12-18T10:00:00Z',
  ...extra
});

test('websocket frame labels name every frame type and direction', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 1 }), 'Text');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 2 }), 'Binary');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 0 }), 'Continuation');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 9 }), 'Ping');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 10 }), 'Pong');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 8, closeCode: 1000, closeReason: 'bye' }), 'Close 1000 bye');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 8, closeCode: null, closeReason: null }), 'Close');
  assert.equal(ctx.websocketFrameTypeLabel({ opcode: 3 }), 'Opcode 0x3');
  assert.equal(ctx.websocketDirectionLabel('CLIENT_TO_TARGET'), 'Client → Target');
  assert.equal(ctx.websocketDirectionLabel('TARGET_TO_CLIENT'), 'Target → Client');
  assert.equal(ctx.formatBytesText(1536), '1.5 KB');
});

test('frames table lists seq direction type size and time with the selected row marked', () => {
  const ctx = loadWebHelpers();
  const table = ctx.buildWebSocketFramesTable([
    wsFrame(1, 'CLIENT_TO_TARGET', 1, 'hi'),
    wsFrame(2, 'TARGET_TO_CLIENT', 2, 'abc')
  ], 2);
  assert.deepEqual(Array.from(table.querySelectorAll('th'), th => th.textContent), ['#', 'Direction', 'Type', 'Size', 'Time']);
  const rows = table.querySelectorAll('tr.ws-frame-row');
  assert.equal(rows.length, 2);
  assert.deepEqual(Array.from(rows[0].querySelectorAll('td'), td => td.textContent).slice(0, 4),
    ['1', 'Client → Target', 'Text', '2 B']);
  assert.equal(rows[1].dataset.action, 'select-ws-frame');
  assert.equal(rows[1].dataset.seq, '2');
  assert.ok(rows[1].className.includes('active'));
  assert.ok(!rows[0].className.includes('active'));
});

test('frame preview pretty prints json text frames', () => {
  const ctx = loadWebHelpers();
  const preview = ctx.buildWebSocketFramePreview(wsFrame(3, 'TARGET_TO_CLIENT', 1, '{"type":"tick","n":1}'));
  const viewer = preview.querySelector('.body-viewer');
  assert.equal(viewer.dataset.mode, 'json');
  assert.match(viewer.querySelector('.body-viewer-code').textContent, /"type": "tick"/);
  assert.ok(preview.querySelector('[data-body-view="hex"]'));
  assert.match(preview.querySelector('.payload-body-title').textContent, /Frame #3/);
});

test('frame preview opens binary frames in hex', async () => {
  const ctx = loadWebHelpers();
  const frame = { ...wsFrame(4, 'CLIENT_TO_TARGET', 2, ''), length: 3, storedBytes: 3, payloadBase64: Buffer.from([0, 1, 255]).toString('base64') };
  const preview = ctx.buildWebSocketFramePreview(frame);
  await new Promise(resolve => setTimeout(resolve, 0));
  const viewer = preview.querySelector('.body-viewer');
  assert.equal(viewer.dataset.mode, 'hex');
  assert.match(viewer.querySelector('.body-viewer-code').textContent, /^00000000  00 01 ff/);
});

test('inspector renders Body, Headers, Timing and TLS tabs in order and Frames only for websocket sessions', () => {
  const ctx = loadWebHelpers();
  const payloads = ctx.document.getElementById('payloads');
  const tabLabels = () => Array.from(payloads.querySelectorAll('[role="tab"]'), tab => tab.textContent);

  ctx.renderPayloads({}, { sessionId: 's-1', websocket: false, events: [] });
  assert.deepEqual(tabLabels(), ['Body', 'Headers', 'Timing', 'TLS']);
  assert.equal(payloads.querySelector('[role="tablist"]').getAttribute('aria-label'), 'Exchange details');
  assert.equal(payloads.querySelector('[role="tab"]').getAttribute('aria-selected'), 'true');
  assert.equal(payloads.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), 'inspector-tab-body');

  ctx.renderPayloads({}, { sessionId: 's-1', websocket: true, events: [] });
  assert.deepEqual(tabLabels(), ['Body', 'Headers', 'Timing', 'TLS', 'Frames']);

  ctx.setState('inspectorTab', 'frames');
  ctx.renderPayloads({}, { sessionId: 's-1', websocket: false, events: [] });
  assert.equal(payloads.querySelector('[aria-selected="true"]').textContent, 'Body', 'a stored Frames tab falls back on plain sessions');

  ctx.setState('inspectorTab', 'tls');
  ctx.renderPayloads({}, { sessionId: 's-1', events: [], inboundTls: { protocol: 'TLSv1.3', cipherSuite: 'TLS_AES_128_GCM_SHA256' } });
  assert.match(payloads.querySelector('[role="tabpanel"]').textContent, /TLS_AES_128_GCM_SHA256/);
  ctx.renderPayloads({}, { sessionId: 's-1', events: [] });
  assert.match(payloads.querySelector('[role="tabpanel"]').textContent, /did not use TLS/);

  ctx.setState('inspectorTab', 'timing');
  ctx.renderPayloads({}, { sessionId: 's-1', events: [], exchanges: [{ index: 0 }] });
  assert.ok(payloads.querySelector('.timing-panel'));
  assert.match(payloads.querySelector('.timing-panel-meta').textContent, /1 exchange/);
});

test('TLS tab renders certificate chain with expiry warning', () => {
  const ctx = loadWebHelpers();
  const now = Date.parse('2026-12-18T12:00:00Z');
  const panel = ctx.buildTlsPanel({
    inboundTls: { protocol: 'TLSv1.3', cipherSuite: 'TLS_AES_128_GCM_SHA256', sniHost: 'api.local', handshakeMs: 4, certificates: [] },
    outboundTls: {
      protocol: 'TLSv1.2',
      cipherSuite: 'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256',
      sniHost: 'api.example.com',
      handshakeMs: 38,
      peerVerified: false,
      certificates: [
        {
          subject: 'CN=api.example.com,O=Example',
          issuer: 'CN=Example CA,O=Example',
          notAfter: '2027-01-07T12:00:00Z',
          subjectAltNames: ['api.example.com', 'www.example.com'],
          sha256Fingerprint: 'AB:CD'
        },
        { subject: 'CN=Example CA,O=Example', issuer: 'CN=Example Root', notAfter: '2026-11-30T00:00:00Z', subjectAltNames: [] }
      ]
    }
  }, now);

  const [inbound, outbound] = Array.from(panel.querySelectorAll('.tls-col'));
  assert.match(inbound.textContent, /ALPN.*Not negotiated/);
  assert.match(inbound.textContent, /SNI.*api\.local/);
  assert.match(inbound.textContent, /The client sent no certificate/);

  assert.match(outbound.textContent, /Handshake.*38 ms/);
  assert.equal(outbound.querySelector('.tls-badge-warn').textContent, 'Not verified');
  const certificates = Array.from(outbound.querySelectorAll('.tls-cert'));
  assert.equal(certificates.length, 2);
  assert.equal(certificates[0].querySelector('.tls-cert-subject').textContent, 'api.example.com');
  assert.match(certificates[0].textContent, /Issued by Example CA/);
  assert.match(certificates[0].textContent, /api\.example\.com, www\.example\.com/);
  assert.match(certificates[0].textContent, /SHA-256 AB:CD/);
  const expiringSoon = certificates[0].querySelector('.tls-badge');
  assert.equal(expiringSoon.textContent, 'Expires in 20 days');
  assert.ok(expiringSoon.className.includes('tls-badge-warn'), 'expiry within 30 days is a warning');
  const expired = certificates[1].querySelector('.tls-badge');
  assert.equal(expired.textContent, 'Expired 2026-11-30');
  assert.ok(expired.className.includes('tls-badge-danger'));

  assert.equal(ctx.certificateExpiry('2027-06-01T00:00:00Z', now).tone, 'ok');
  assert.equal(ctx.certificateExpiry('2026-12-19T13:00:00Z', now).text, 'Expires in 1 day');

  const failed = ctx.buildTlsPanel({ outboundTls: { sniHost: 'api.example.com', error: 'PKIX path building failed', certificates: [] } }, now);
  const failedOutbound = Array.from(failed.querySelectorAll('.tls-col'))[1];
  assert.equal(failedOutbound.querySelector('.tls-handshake-error').textContent, 'Handshake failed: PKIX path building failed');
  assert.equal(failedOutbound.querySelector('.tls-chain'), null, 'a failed handshake has no chain to show');
  assert.match(Array.from(failed.querySelectorAll('.tls-col'))[0].textContent, /Plain TCP from the client/);
});

test('TLS tab renders legacy sessions without ALPN and certificates', () => {
  const ctx = loadWebHelpers();
  const panel = ctx.buildTlsPanel({
    inboundTls: { protocol: 'TLSv1.3', cipherSuite: 'TLS_AES_128_GCM_SHA256', peerCertificates: 0, handshake: 'SslHandshakeCompletionEvent(SUCCESS)' },
    outboundTls: {}
  });

  const inbound = panel.querySelector('.tls-col');
  assert.match(inbound.textContent, /TLS_AES_128_GCM_SHA256/);
  assert.match(inbound.textContent, /Peer certs/);
  assert.doesNotMatch(inbound.textContent, /ALPN|SNI|Not negotiated/, 'fields that were never recorded are not shown as missing');
  assert.equal(inbound.querySelector('.tls-chain'), null);
  assert.equal(ctx.buildTlsPanel({ inboundTls: {}, outboundTls: {} }), null);
});

test('timing tab renders the connection breakdown bar', () => {
  const ctx = loadWebHelpers();
  const section = ctx.buildConnectionBreakdown({
    connectionTiming: { dnsMs: 4, connectMs: 12, tlsHandshakeMs: 38 },
    events: [
      { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-18T12:00:00.000Z' },
      { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-18T12:00:00.120Z' },
      { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-18T12:00:00.150Z' }
    ]
  });

  const segments = Array.from(section.querySelectorAll('.connection-breakdown-segment'));
  assert.deepEqual(segments.map(segment => segment.dataset.phase), ['dns', 'connect', 'tls', 'wait', 'transfer']);
  assert.deepEqual(segments.map(segment => segment.style.flexGrow), ['4', '12', '38', '120', '30'], 'widths follow the time spent');
  assert.equal(section.querySelector('.connection-breakdown-bar').getAttribute('aria-label'),
    'DNS 4 ms, Connect 12 ms, TLS 38 ms, Wait 120 ms, Transfer 30 ms');
  const legend = Array.from(section.querySelectorAll('.connection-breakdown-legend li'), item => item.textContent);
  assert.deepEqual(legend, ['DNS4 ms', 'Connect12 ms', 'TLS38 ms', 'Wait120 ms', 'Transfer30 ms']);
});

test('waterfall connect row uses the measured connection timing when present', () => {
  const ctx = loadWebHelpers();
  const events = [
    { type: 'CLIENT_CONNECTED', timestamp: '2026-12-18T12:00:00.000Z' },
    { type: 'TARGET_CONNECTED', timestamp: '2026-12-18T12:00:00.020Z' },
    { type: 'TLS_OUTBOUND', timestamp: '2026-12-18T12:00:00.090Z' },
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-18T12:00:00.100Z' },
    { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-18T12:00:00.200Z' }
  ];
  const session = { startedAt: '2026-12-18T12:00:00.000Z', endedAt: '2026-12-18T12:00:00.300Z', events };

  const measured = ctx.renderWaterfall({ ...session, connectionTiming: { dnsMs: 4, connectMs: 12, tlsHandshakeMs: 38 } });
  assert.match(measured, /Connect \+ TLS<\/span>.*?<span class="wf-dur">54 ms<\/span>/, 'same total as the breakdown bar');

  const legacy = ctx.renderWaterfall(session);
  assert.match(legacy, /Connect \+ TLS<\/span>.*?<span class="wf-dur">90 ms<\/span>/, 'older sessions keep the event span');
  const instant = ctx.renderWaterfall({ ...session, connectionTiming: { connectMs: 0, tlsHandshakeMs: 0 } });
  assert.match(instant, /Connect \+ TLS<\/span>.*?<span class="wf-dur">&lt;1 ms<\/span>/, 'a sub-millisecond connect keeps its row');
  assert.equal(ctx.measuredUpstreamMs({ connectMs: 2 }), 2);
  assert.equal(ctx.measuredUpstreamMs({}), null);
});

test('timing tab hides missing phases for legacy sessions', () => {
  const ctx = loadWebHelpers();
  const events = [
    { type: 'PAYLOAD', direction: 'CLIENT_TO_TARGET', timestamp: '2026-12-18T12:00:00.000Z' },
    { type: 'PAYLOAD', direction: 'TARGET_TO_CLIENT', timestamp: '2026-12-18T12:00:00.080Z' }
  ];

  const legacy = ctx.computeConnectionBreakdown({ events });
  assert.deepEqual(Array.from(legacy, phase => phase.key), ['wait', 'transfer'], 'no connection timing before v20');

  const ipTarget = ctx.computeConnectionBreakdown({ connectionTiming: { connectMs: 2 }, events });
  assert.deepEqual(Array.from(ipTarget, phase => phase.key), ['connect', 'wait', 'transfer'], 'no DNS or TLS phases for a plain IP target');

  assert.equal(ctx.buildConnectionBreakdown({ connectionTiming: {}, events: [] }), null, 'nothing to show without any phase');
});

test('inspector opens on the Body tab when no preference is stored', () => {
  const ctx = loadWebHelpers();
  ctx.localStorage = { getItem: () => null, setItem: () => {} };
  const exchange = {
    request: { direction: 'CLIENT_TO_TARGET', size: 40, decoded: { isHttp: true, startLine: 'POST /login HTTP/1.1', headers: [], bodyText: '{"user":"ana"}' } },
    response: { direction: 'TARGET_TO_CLIENT', size: 50, decoded: { isHttp: true, startLine: 'HTTP/1.1 200 OK', headers: [], bodyText: '{"token":"abc"}' } }
  };
  assert.equal(ctx.getState('inspectorTab'), 'body', 'the state starts on Body before preferences load');
  ctx.initializeInspectorTab();
  ctx.renderPayloads(exchange, { sessionId: 's-1', events: [] });

  const payloads = ctx.document.getElementById('payloads');
  assert.equal(payloads.querySelector('[aria-selected="true"]').textContent, 'Body');
  assert.equal(payloads.querySelectorAll('.body-viewer').length, 2, 'both bodies are rendered without changing tab');
  ctx.selectInspectorTab('unknown');
  assert.equal(ctx.getState('inspectorTab'), 'body', 'an unknown tab falls back to Body');
});

test('inspector keeps a stored Headers tab preference', () => {
  const ctx = loadWebHelpers();
  ctx.localStorage = { getItem: key => (key === 'tcpmon-inspector-tab' ? 'headers' : null), setItem: () => {} };
  ctx.initializeInspectorTab();
  ctx.renderPayloads({}, { sessionId: 's-1', events: [] });
  assert.equal(ctx.document.getElementById('payloads').querySelector('[aria-selected="true"]').textContent, 'Headers');
});

test('app.css lets the inspector body viewer fill the pane without a viewport height cap', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  const rule = selector => {
    const start = css.indexOf(`\n${selector} {`);
    assert.notEqual(start, -1, `app.css should define ${selector}`);
    return css.slice(start, css.indexOf('}', start));
  };
  assert.match(rule('#payloads:has(> .inspector-tabpanel-body)'), /flex: 1 0 auto;/);
  assert.match(rule('.inspector-tabpanel-body .body-viewer'), /min-height: 240px;/);
  const scroll = rule('.inspector-tabpanel-body .body-viewer-scroll');
  assert.match(scroll, /position: absolute;/, 'a long body must not stretch the pane');
  assert.match(scroll, /max-height: none;/);
  assert.equal(css.match(/^\.body-viewer-scroll \{/gm).length, 1, 'one base rule owns the default height');
});

test('app.css hides secondary request columns before the path runs out of room', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  for (const [width, column] of [[600, 'started'], [480, 'duration']]) {
    assert.match(css, new RegExp(`@container request-list \\(max-width: ${width}px\\) \\{\\s*\\.request-table \\[data-column="${column}"\\] \\{\\s*display: none;`));
  }
});

function bodyExchange({ requestText = '{"user":"ana"}', responseText = '{"token":"abc","user":{"id":7}}', responseSize = 175 } = {}) {
  const headers = [{ name: 'Content-Type', value: 'application/json' }];
  return {
    request: { direction: 'CLIENT_TO_TARGET', timestamp: '2026-04-23T12:00:00.000Z', size: 190, chunkCount: 1, decoded: { isHttp: true, startLine: 'POST /login HTTP/1.1', headers, bodyText: requestText } },
    response: responseText === null ? undefined : { direction: 'TARGET_TO_CLIENT', timestamp: '2026-04-23T12:00:00.125Z', size: responseSize, chunkCount: 2, mocked: true, decoded: { isHttp: true, startLine: 'HTTP/1.1 200 OK', headers, bodyText: responseText } }
  };
}

test('Body tab renders payload metadata and body controls in a single compact row', () => {
  const ctx = loadWebHelpers();
  ctx.renderPayloads(bodyExchange(), { sessionId: 's-1', events: [] });
  const card = ctx.document.getElementById('payloads').querySelector('.payload-card[data-side="response"]');

  assert.equal(card.querySelector('.payload-header'), null, 'the Body tab has no separate card header');
  const head = card.querySelector('.payload-body-head');
  assert.equal(head.querySelector('h3').textContent, 'Response');
  assert.equal(head.querySelector('.payload-summary-size').textContent, '175 B');
  assert.match(head.textContent, /Mocked/);
  assert.match(head.textContent, /JSON/);
  assert.ok(head.querySelector('.payload-body-toolbar'), 'controls share the row');
  const summary = head.querySelector('.payload-summary');
  assert.match(summary.title, /175 bytes .* 2 chunks/);
  assert.match(summary.querySelector('.sr-only').textContent, /2 chunks/, 'the tooltip details reach assistive technology');
  for (const button of head.querySelectorAll('.utility')) {
    assert.ok(button.querySelector('.button-label'), 'controls keep a label when they collapse to icons');
    assert.ok(button.title, 'icon-only controls explain themselves on hover');
  }

  ctx.setState('inspectorTab', 'headers');
  ctx.renderPayloads(bodyExchange(), { sessionId: 's-1', events: [] });
  assert.ok(ctx.document.getElementById('payloads').querySelector('.payload-header'), 'the Headers tab keeps its card header');
});

test('narrow inspector shows the response body first and lets the user switch to the request', () => {
  const ctx = loadWebHelpers();
  const session = { sessionId: 's-1', events: [] };
  ctx.localStorage = { getItem: () => null, setItem: () => {} };
  ctx.patchState({ activeSession: 's-1', activeExchangeIndex: 0 });
  ctx.initializePayloadSide();
  ctx.renderPayloads(bodyExchange(), session);

  const payloads = ctx.document.getElementById('payloads');
  const group = payloads.querySelector('.payload-side-switch');
  assert.equal(group.getAttribute('aria-label'), 'Visible body');
  assert.equal(group.closest('[role="tablist"]'), null, 'the switch is not a tab');
  const [request, response] = group.querySelectorAll('button');
  assert.equal(request.textContent, 'Request \u00b7 190 B');
  assert.equal(response.textContent, 'Response \u00b7 175 B');
  assert.equal(response.getAttribute('aria-pressed'), 'true');
  assert.equal(payloads.querySelector('.payload-grid').dataset.activeSide, 'response');

  ctx.setPayloadSide('request');
  assert.equal(payloads.querySelector('.payload-grid').dataset.activeSide, 'request');
  assert.equal(request.getAttribute('aria-pressed'), 'true', 'the pressed button is updated in place, so it keeps focus');
  assert.equal(response.getAttribute('aria-pressed'), 'false');

  ctx.setState('inspectorTab', 'headers');
  ctx.renderPayloads(bodyExchange(), session);
  assert.equal(payloads.querySelector('.payload-side-switch'), null, 'only the Body tab has the switch');
});

test('payload side falls back to the request while there is no response without changing the stored preference', () => {
  const ctx = loadWebHelpers();
  const writes = [];
  ctx.localStorage = { getItem: () => null, setItem: (key, value) => writes.push([key, value]) };
  ctx.patchState({ activeSession: 's-1', activeExchangeIndex: 0 });
  ctx.initializePayloadSide();
  const pending = bodyExchange({ responseText: null });

  assert.equal(ctx.resolvePayloadSide(pending), 'request');
  assert.equal(ctx.getState('payloadSide'), 'response');
  assert.deepEqual(writes, []);
  assert.equal(ctx.resolvePayloadSide(bodyExchange()), 'response', 'the response takes over when it arrives');

  ctx.setPayloadSide('response');
  assert.equal(ctx.resolvePayloadSide(pending), 'response', 'an explicit choice shows why there is no response');
  ctx.setState('activeSession', 's-2');
  assert.equal(ctx.resolvePayloadSide(pending), 'request', 'the explicit choice only holds for that exchange');
});

test('payload side persists the last selected body', () => {
  const ctx = loadWebHelpers();
  const store = new Map();
  ctx.localStorage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, String(value)) };
  ctx.setPayloadSide('request');
  assert.equal(store.get('tcpmon-payload-side'), 'request');
  ctx.setState('payloadSide', 'response');
  ctx.initializePayloadSide();
  assert.equal(ctx.getState('payloadSide'), 'request');
  store.set('tcpmon-payload-side', 'bogus');
  ctx.initializePayloadSide();
  assert.equal(ctx.getState('payloadSide'), 'response');
});

test('app.css hides the inactive body only in a narrow inspector', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  const selector = '.payload-grid[data-active-side="response"] > .payload-card[data-side="request"]';
  assert.equal(css.split(selector).length - 1, 1, 'one rule hides the inactive body');
  const rule = css.indexOf(selector);
  assert.equal(css.lastIndexOf('@container inspector (max-width: 900px)', rule), css.lastIndexOf('@container', rule));
  assert.match(css.slice(rule, css.indexOf('}', rule)), /visibility: hidden;/, 'display: none would lose the scroll position');
});

test('live refresh keeps body search, folds and scroll for the same exchange and resets them for another one', async () => {
  const ctx = loadWebHelpers();
  let exchange = bodyExchange();
  ctx.fetchJson = async url => ({ sessionId: url.split('/').pop(), events: [], exchanges: [exchange] });
  ctx.renderRouteHeader = () => {};
  ctx.renderInterceptPanel = () => {};
  const payloads = ctx.document.getElementById('payloads');
  const card = () => payloads.querySelector('.payload-card[data-side="response"]');
  const viewer = () => card().querySelector('.body-viewer');

  ctx.patchState({ activeSession: 's-1', activeExchangeIndex: 0 });
  await ctx.loadSessionDetails('s-1');
  card().querySelector('.body-find-toggle').listeners.click();
  const input = card().querySelector('.body-search-input');
  input.value = 'token';
  input.listeners.input();
  viewer().querySelectorAll('.body-viewer-fold-toggle')[1].listeners.click();
  viewer().querySelector('.body-viewer-scroll').scrollTop = 120;
  viewer().querySelector('.body-viewer-scroll').scrollLeft = 8;
  ctx.document.activeElement = input;
  const before = viewer();

  exchange = bodyExchange();
  await ctx.loadSessionDetails('s-1');
  assert.equal(viewer(), before, 'an unchanged exchange is not redrawn');

  exchange = bodyExchange({ responseSize: 180 });
  await ctx.loadSessionDetails('s-1');
  assert.notEqual(viewer(), before, 'the refresh rebuilt the viewer');
  const nextInput = card().querySelector('.body-search-input');
  assert.equal(nextInput.value, 'token');
  assert.equal(card().querySelector('.body-search-bar').style.display, 'flex');
  assert.equal(card().querySelector('.body-search-count').textContent, '1 match');
  assert.deepEqual([...viewer()._bodyViewerCollapsed], [2]);
  assert.equal(viewer().querySelector('.body-viewer-scroll').scrollTop, 120);
  assert.equal(viewer().querySelector('.body-viewer-scroll').scrollLeft, 8);
  assert.equal(nextInput.focused, true, 'focus stays in the search field');

  exchange = bodyExchange({ responseText: '{"token":"new"}' });
  await ctx.loadSessionDetails('s-1');
  assert.equal(card().querySelector('.body-search-input').value, 'token', 'the search applies to the new text');
  assert.equal(viewer()._bodyViewerCollapsed.size, 0, 'folds of another text are dropped');

  ctx.setState('activeSession', 's-2');
  await ctx.loadSessionDetails('s-2');
  assert.equal(card().querySelector('.body-search-input').value || '', '');
  assert.equal(viewer().querySelector('.body-viewer-scroll').scrollTop || 0, 0);
});

function bodyFocusContext({ tab = 'headers', drawer = false } = {}) {
  const ctx = loadWebHelpers();
  const store = new Map([['tcpmon-inspector-tab', tab], ['tcpmon-split-ratio-h', '0.4'], ['tcpmon-payload-layout', 'stacked']]);
  ctx.localStorage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, String(value)) };
  ctx.matchMedia = () => ({ matches: drawer });
  ctx.closeOpenPayloadMenus = () => {};
  const session = { sessionId: 's-1', events: [], exchanges: [bodyExchange()] };
  ctx.patchState({ activeSession: 's-1', activeExchangeIndex: 0, lastLoadedSession: session, activeView: 'routes' });
  ctx.initializeInspectorTab();
  ctx.initializePayloadLayout();
  ctx.renderPayloads(session.exchanges[0], session);
  ctx.document.getElementById('exchange-header').replaceChildren(ctx.buildExchangeHeader({ requestMethod: 'POST', requestUrl: '/login' }));
  return { ctx, store, layout: ctx.document.getElementById('app-layout'), button: ctx.document.querySelector('.body-focus-toggle') };
}

test('f shortcut toggles body focus mode and is listed in the shortcuts modal', () => {
  const { ctx, layout, button } = bodyFocusContext();
  assert.equal(ctx.isBodyFocusShortcut({ key: 'f' }), true);
  assert.equal(ctx.isBodyFocusShortcut({ key: 'F' }), true);
  assert.equal(button.textContent, 'Focus bodies');
  assert.equal(button.dataset.action, 'toggle-body-focus');

  ctx.toggleBodyFocusMode();
  assert.equal(ctx.getState('bodyFocusMode'), true);
  assert.equal(layout.classList.contains('body-focus'), true);
  assert.equal(button.textContent, 'Exit focus', 'the button is updated in place, so an open note is not redrawn');
  ctx.toggleBodyFocusMode();
  assert.equal(ctx.getState('bodyFocusMode'), false);
  assert.equal(layout.classList.contains('body-focus'), false);
  assert.equal(button.textContent, 'Focus bodies');

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /<dt><kbd>F<\/kbd><\/dt><dd>Focus request and response bodies<\/dd>/);
});

test('f shortcut is ignored while typing, with modifiers, in a modal and in drawer mode', () => {
  const { ctx } = bodyFocusContext();
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
    assert.equal(ctx.isBodyFocusShortcut({ key: 'f', [modifier]: true }), false, `${modifier}+F belongs to the browser`);
  }
  assert.equal(ctx.isBodyFocusShortcut({ key: 'f', repeat: true }), false, 'holding the key does not flicker');
  for (const tag of ['input', 'textarea', 'select']) {
    assert.equal(ctx.isBodyFocusShortcut({ key: 'f', target: ctx.document.createElement(tag) }), false);
  }
  ctx.getOpenModal = () => ctx.document.createElement('div');
  assert.equal(ctx.isBodyFocusShortcut({ key: 'f' }), false);

  const narrow = bodyFocusContext({ drawer: true });
  narrow.ctx.toggleBodyFocusMode();
  assert.equal(narrow.ctx.getState('bodyFocusMode'), false, 'the drawer already gives the inspector the window');
  const empty = bodyFocusContext();
  empty.ctx.setState('activeSession', null);
  empty.ctx.toggleBodyFocusMode();
  assert.equal(empty.ctx.getState('bodyFocusMode'), false, 'there is nothing to focus without a request');
});

test('body focus mode opens the Body tab and restores the previous tab and split on exit', () => {
  const { ctx, store } = bodyFocusContext();
  const before = JSON.stringify([...store]);
  ctx.setBodyFocusMode(true);
  assert.equal(ctx.getState('inspectorTab'), 'body');
  ctx.setBodyFocusMode(false);
  assert.equal(ctx.getState('inspectorTab'), 'headers');
  assert.equal(JSON.stringify([...store]), before, 'the stored tab, layout and split are untouched');

  ctx.setBodyFocusMode(true);
  ctx.selectInspectorTab('timing');
  ctx.setBodyFocusMode(false);
  assert.equal(ctx.getState('inspectorTab'), 'timing', 'a tab chosen in focus mode is kept');

  ctx.setBodyFocusMode(true);
  ctx.setState('activeSession', null);
  ctx.renderDetailEmpty('Captured requests were cleared.');
  assert.equal(ctx.getState('bodyFocusMode'), false, 'clearing the selection leaves focus mode');
  assert.match(ctx.document.getElementById('payloads').textContent, /were cleared/, 'the old exchange is not drawn again');
});

test('Escape exits body focus mode after closing any open dialog or menu', () => {
  const { ctx, button } = bodyFocusContext();
  const escape = target => ({ key: 'Escape', target });
  const outside = ctx.document.createElement('div');
  assert.equal(ctx.handleBodyFocusEscape(escape(outside)), false, 'outside focus mode Esc keeps its meaning');

  ctx.setBodyFocusMode(true);
  const menu = ctx.document.createElement('details');
  menu.className = 'payload-actions-menu';
  menu.setAttribute('open', '');
  ctx.document.getElementById('exchange-header').appendChild(menu);
  ctx.closeOpenPayloadMenus = () => menu.removeAttribute('open');
  assert.equal(ctx.handleBodyFocusEscape(escape(outside)), true);
  assert.equal(ctx.getState('bodyFocusMode'), true, 'the first Esc only closes the menu');

  const note = ctx.document.createElement('textarea');
  note.value = 'draft';
  assert.equal(ctx.handleBodyFocusEscape(escape(note)), true);
  assert.equal(ctx.getState('bodyFocusMode'), true, 'Esc does not leave while there is text being typed');

  assert.equal(ctx.handleBodyFocusEscape(escape(outside)), true);
  assert.equal(ctx.getState('bodyFocusMode'), false);
  assert.equal(button.focused, true, 'focus returns to the button');

  const app = fs.readFileSync(path.join(jsRoot, 'app.js'), 'utf8');
  assert.match(app, /else if \(!handleBodyFocusEscape\(event\) && !closeInspectorDrawer\(\)/, 'dialogs come before focus mode');
});

test('palette offers Focus bodies or Exit focus for the selected request', () => {
  const ctx = loadWebHelpers();
  const label = state => ctx.buildPaletteCommands(state).find(command => command.id === 'toggle-body-focus')?.label;
  assert.equal(label({ activeSession: 's-1' }), 'Focus bodies');
  assert.equal(label({ activeSession: 's-1', bodyFocusMode: true }), 'Exit focus');
  assert.equal(label({}), undefined);
  assert.equal(label({ activeSession: 's-1', activeView: 'overview' }), undefined);
  ctx.matchMedia = () => ({ matches: true });
  assert.equal(label({ activeSession: 's-1' }), undefined, 'not offered in drawer mode');
});

test('inspector tabs support arrow-key navigation and persist the selected tab', () => {
  const ctx = loadWebHelpers();
  const store = new Map();
  ctx.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  };
  const session = { sessionId: 's-1', events: [], exchanges: [{ index: 0 }] };
  ctx.patchState({ lastLoadedSession: session, activeExchangeIndex: 0 });
  ctx.initializeInspectorTab();
  assert.equal(ctx.getState('inspectorTab'), 'body', 'Body is the default tab');

  const payloads = ctx.document.getElementById('payloads');
  ctx.renderPayloads({}, session);
  const pressKey = key => {
    let prevented = false;
    payloads.querySelector('[role="tablist"]').listeners.keydown({ key, preventDefault: () => { prevented = true; } });
    return prevented;
  };

  assert.equal(pressKey('ArrowRight'), true);
  assert.equal(ctx.getState('inspectorTab'), 'headers');
  const selected = payloads.querySelector('[aria-selected="true"]');
  assert.equal(selected.textContent, 'Headers');
  assert.equal(selected.tabIndex, 0);
  assert.equal(selected.focused, true, 'focus follows the selected tab');
  assert.equal(store.get('tcpmon-inspector-tab'), 'headers');

  pressKey('End');
  assert.equal(ctx.getState('inspectorTab'), 'tls');
  pressKey('ArrowRight');
  assert.equal(ctx.getState('inspectorTab'), 'body', 'ArrowRight wraps to the first tab');
  pressKey('ArrowLeft');
  assert.equal(ctx.getState('inspectorTab'), 'tls', 'ArrowLeft wraps to the last tab');
  pressKey('Home');
  assert.equal(ctx.getState('inspectorTab'), 'body');
  assert.equal(pressKey('a'), false, 'other keys are left alone');

  ctx.selectInspectorTab('timing');
  ctx.setState('inspectorTab', 'headers');
  ctx.initializeInspectorTab();
  assert.equal(ctx.getState('inspectorTab'), 'timing', 'the stored tab is restored');
});

test('inspector summary shows method, url, status, duration and size', () => {
  const ctx = loadWebHelpers();
  const session = {
    sessionId: 's-1',
    inboundTls: { protocol: 'TLSv1.3' },
    exchanges: [{
      index: 0,
      request: { decoded: { headers: [{ name: 'Host', value: 'api.example.test' }] } }
    }]
  };
  const selection = ctx.buildActiveSelectionViewModel({
    sessionId: 's-1',
    exchangeIndex: 0,
    requestMethod: 'POST',
    requestPath: '/orders?id=7',
    responseStatusCode: 201,
    durationMs: 42,
    responseSizeBytes: 2048
  }, 's-1', session);

  const summary = ctx.buildInspectorSummary(selection);
  assert.equal(summary.querySelector('.method-badge').textContent, 'POST');
  assert.equal(summary.querySelector('.exchange-header-path').textContent, 'https://api.example.test/orders?id=7');
  assert.equal(summary.querySelector('.status-badge').textContent, '201');
  assert.equal(summary.querySelector('.exchange-header-duration').textContent, '42 ms');
  assert.equal(summary.querySelector('.exchange-header-size').textContent, '2.0 KB');

  assert.equal(ctx.buildExchangeRequestUrl({ exchanges: [{ index: 0, request: { decoded: { headers: [] } } }] }, 0, '/plain'), '/plain',
    'without a Host header the summary keeps the path');
  assert.equal(ctx.buildExchangeRequestUrl({ exchanges: [{ index: 0, request: { decoded: { headers: [{ name: 'host', value: 'svc:8080' }] } } }] }, 0, '/x'),
    'http://svc:8080/x', 'plain connections use http');
});

test('frames tab loads frames and appends new ones after the last seq', async () => {
  const ctx = loadWebHelpers();
  const requested = [];
  ctx.fetchJson = async url => {
    requested.push(url);
    return url.includes('afterSeq=2')
      ? { frames: [wsFrame(3, 'TARGET_TO_CLIENT', 1, 'later')], hasMore: false }
      : { frames: [wsFrame(1, 'CLIENT_TO_TARGET', 1, 'hi'), wsFrame(2, 'TARGET_TO_CLIENT', 1, 'hello')], hasMore: false };
  };
  ctx.document.getElementById('ws-frames-panel');
  ctx.patchState({ activeSession: 's-ws', inspectorTab: 'frames' });

  ctx.showWebSocketFrames('s-ws');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(requested[0], '/api/sessions/s-ws/ws-frames?limit=500');
  assert.equal(ctx.getState('webSocketFrames').selectedSeq, 1);
  assert.equal(ctx.document.getElementById('ws-frames-panel').querySelectorAll('tr.ws-frame-row').length, 2);

  await ctx.loadWebSocketFrames('s-ws');
  assert.equal(requested[1], '/api/sessions/s-ws/ws-frames?limit=500&afterSeq=2');
  assert.deepEqual(Array.from(ctx.getState('webSocketFrames').frames, frame => frame.seq), [1, 2, 3]);

  ctx.selectWebSocketFrame('3');
  assert.match(ctx.document.getElementById('ws-frames-panel').querySelector('.payload-body-title').textContent, /Frame #3/);
});

test('request rows show a websocket badge for upgraded sessions', () => {
  const ctx = loadWebHelpers();
  const cell = ctx.buildStatusCell({ responseStatusCode: '101', websocket: true });
  assert.ok(Array.from(cell.querySelectorAll('.status-badge'), badge => badge.textContent).includes('WebSocket'));
});

test('frames panel keeps the preview while the same frame stays selected', () => {
  const ctx = loadWebHelpers();
  const panel = ctx.document.getElementById('ws-frames-panel');
  ctx.patchState({ webSocketFrames: { sessionId: 's', frames: [wsFrame(1, 'CLIENT_TO_TARGET', 1, 'a')], hasMore: false, selectedSeq: 1, loading: false, error: null } });
  ctx.renderWebSocketFramesPanel();
  const preview = panel.querySelector('.ws-frame-preview');

  ctx.patchState({ webSocketFrames: { ...ctx.getState('webSocketFrames'), frames: [wsFrame(1, 'CLIENT_TO_TARGET', 1, 'a'), wsFrame(2, 'TARGET_TO_CLIENT', 1, 'b')] } });
  ctx.renderWebSocketFramesPanel();
  assert.equal(panel.querySelector('.ws-frame-preview'), preview);
  assert.equal(panel.querySelectorAll('tr.ws-frame-row').length, 2);

  ctx.selectWebSocketFrame(2);
  assert.notEqual(panel.querySelector('.ws-frame-preview'), preview);
});

test('frame filter chips show all, data or control frames', () => {
  const ctx = loadWebHelpers();
  const frames = [
    wsFrame(1, 'CLIENT_TO_TARGET', 1, 'a'),
    wsFrame(2, 'TARGET_TO_CLIENT', 9, 'p'),
    wsFrame(3, 'TARGET_TO_CLIENT', 0, 'b'),
    wsFrame(4, 'TARGET_TO_CLIENT', 8, '', { closeCode: 1000, closeReason: 'done' })
  ];
  assert.deepEqual(Array.from(ctx.filterWebSocketFrames(frames, 'all'), frame => frame.seq), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(ctx.filterWebSocketFrames(frames, 'data'), frame => frame.seq), [1, 3]);
  assert.deepEqual(Array.from(ctx.filterWebSocketFrames(frames, 'control'), frame => frame.seq), [2, 4]);

  const panel = ctx.document.getElementById('ws-frames-panel');
  ctx.patchState({ webSocketFrames: { sessionId: 's', frames, hasMore: false, selectedSeq: 1, loading: false, error: null } });
  ctx.renderWebSocketFramesPanel();
  const chips = panel.querySelectorAll('[data-action="filter-ws-frames"]');
  assert.deepEqual(Array.from(chips, chip => chip.textContent), ['All', 'Data', 'Control']);
  assert.equal(chips[0].getAttribute('aria-pressed'), 'true');

  ctx.setWebSocketFrameFilter('control');
  assert.deepEqual(Array.from(panel.querySelectorAll('tr.ws-frame-row'), row => row.dataset.seq), ['2', '4']);
  assert.equal(panel.querySelectorAll('tr.ws-frame-row')[1].querySelectorAll('td')[2].textContent, 'Close 1000 done');
  assert.match(panel.querySelector('.payload-body-title').textContent, /Frame #2/, 'selection falls back to the first visible frame');
});

test('compressed frames get a compressed tag in the table and preview', () => {
  const ctx = loadWebHelpers();
  const frame = wsFrame(5, 'TARGET_TO_CLIENT', 1, '{"a":1}', { compressed: true, length: 6, payloadBytes: 7 });
  const table = ctx.buildWebSocketFramesTable([frame], 5);
  assert.equal(table.querySelector('.ws-frame-tag').textContent, 'compressed');
  const preview = ctx.buildWebSocketFramePreview(frame);
  assert.equal(preview.querySelector('.ws-frame-tag').textContent, 'compressed');
  assert.ok(!preview.querySelector('.payload-body-title').textContent.includes('stored'));
});

test('final fragment preview shows the reassembled message', () => {
  const ctx = loadWebHelpers();
  const frame = wsFrame(7, 'TARGET_TO_CLIENT', 0, '"}', {
    message: { opcode: 1, payloadBytes: 15, storedBytes: 15, payloadBase64: Buffer.from('{"greeting":"hi"}').toString('base64') }
  });
  const preview = ctx.buildWebSocketFramePreview(frame);
  assert.match(preview.querySelector('.payload-body-title').textContent, /Text message reassembled from fragments/);
  assert.equal(preview.querySelector('.body-viewer').dataset.mode, 'json');
  assert.match(preview.querySelector('.body-viewer-code').textContent, /"greeting": "hi"/);
});

test('pausing live capture buffers SSE refreshes and counts new requests', async () => {
  const ctx = loadWebHelpers();
  ctx.renderApp = async () => {};
  ctx.window.uiState.activeRoute = 'orders';
  ctx.window.uiState.searchAllRoutes = false;

  assert.equal(ctx.noteLiveCaptureEvent({ type: 'session-created', routeId: 'orders' }), false, 'a live list counts nothing');

  await ctx.toggleLiveCapture();
  assert.equal(ctx.window.uiState.liveCapturePaused, true);
  assert.equal(ctx.noteLiveCaptureEvent({ type: 'session-created', routeId: 'orders' }), true);
  assert.equal(ctx.noteLiveCaptureEvent({ type: 'session-created', routeId: 'billing' }), false, 'other routes are out of scope');
  assert.equal(ctx.noteLiveCaptureEvent({ type: 'session-updated', routeId: 'orders' }), false, 'only new connections are counted');
  assert.equal(ctx.window.uiState.bufferedNewRequestCount, 1);
  ctx.window.uiState.searchAllRoutes = true;
  assert.equal(ctx.noteLiveCaptureEvent({ type: 'session-created', routeId: 'billing' }), true, 'All routes counts every route');
  assert.equal(ctx.window.uiState.bufferedNewRequestCount, 2);
  ctx.window.uiState.searchAllRoutes = false;

  // A paused refresh keeps the rows on screen and still refreshes route stats.
  const urls = [];
  ctx.fetchJson = async url => {
    urls.push(url);
    return url.startsWith('/api/sessions')
      ? { sessions: [{ sessionId: 's1', routeId: 'orders' }], routeStats: {} }
      : { requests: [{ sessionId: 's1', exchangeIndex: 0 }] };
  };
  ctx.groupedRoutes = () => [{ routeId: 'orders' }];
  const frozenRows = [{ sessionId: 's0', exchangeIndex: 0 }];
  ctx.window.uiState.requestRows = frozenRows;
  ctx.window.uiState.activeSession = 's0';
  await ctx.refreshSessionsView(true, false, { keepRequestRows: true });
  assert.deepEqual(urls, ['/api/sessions']);
  assert.equal(ctx.window.uiState.requestRows, frozenRows);
});

test('a live refresh keeps an exchange the arrows reached outside the listed page', async () => {
  const ctx = loadWebHelpers();
  ctx.renderApp = async () => {};
  ctx.groupedRoutes = () => [{ routeId: 'orders' }];
  ctx.loadRequestsForRoute = async () => {};
  ctx.fetchJson = async () => ({ sessions: [{ sessionId: 's1', routeId: 'orders' }, { sessionId: 's2', routeId: 'orders' }], routeStats: {} });
  ctx.patchState({
    activeRoute: 'orders', searchAllRoutes: true, activeSession: 's1', activeExchangeIndex: 5,
    requestRows: [{ sessionId: 's2', exchangeIndex: 0 }, { sessionId: 's1', exchangeIndex: 5 }]
  });

  await ctx.selectExchange(4);
  await ctx.refreshSessionsView(true, false);
  assert.deepEqual([ctx.window.uiState.activeSession, ctx.window.uiState.activeExchangeIndex], ['s1', 4]);

  await ctx.selectSession('s1', 3);
  await ctx.refreshSessionsView(true, false);
  assert.equal(ctx.window.uiState.activeSession, 's2', 'any other unlisted selection still moves to the first row');
});

test('resuming live capture refreshes the list and clears the new requests pill', async () => {
  const ctx = loadWebHelpers();
  const refreshCalls = [];
  ctx.refreshSessionsView = async (...args) => { refreshCalls.push(args); };
  ctx.window.uiState.liveCapturePaused = true;
  ctx.window.uiState.bufferedNewRequestCount = 2;

  const pausedSlot = ctx.buildLiveCaptureSlot();
  assert.equal(pausedSlot.children.length, 1);
  assert.equal(pausedSlot.children[0].dataset.action, 'resume-live-capture');
  assert.match(pausedSlot.textContent, /2 new connections/);
  assert.match(pausedSlot.textContent, /Resume capture/);

  ctx.window.uiState.bufferedNewRequestCount = 0;
  assert.match(ctx.buildLiveCaptureSlot().textContent, /Capture paused/);
  ctx.window.uiState.bufferedNewRequestCount = 1;
  assert.match(ctx.buildLiveCaptureSlot().textContent, /1 new connection(?!s)/);

  await ctx.resumeLiveCapture();
  assert.equal(ctx.window.uiState.liveCapturePaused, false);
  assert.equal(ctx.window.uiState.bufferedNewRequestCount, 0);
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0][2], undefined, 'resume reloads the request rows');
  assert.equal(ctx.document.getElementById('live-capture-slot').children.length, 0);
  assert.equal(ctx.buildLiveCaptureSlot().children.length, 0);
});

test('follow newest selects the newest row after a session-created refresh', async () => {
  const ctx = loadWebHelpers();
  const selected = [];
  ctx.selectSession = async (sessionId, exchangeIndex) => { selected.push(`${sessionId}:${exchangeIndex}`); };
  Object.assign(ctx.window.uiState, {
    followNewest: true,
    activeSession: 'a',
    activeExchangeIndex: 0,
    requestCursorStack: [],
    requestRows: [
      { sessionId: 'a', exchangeIndex: 0, startedAt: '2026-12-18T10:00:00Z' },
      { sessionId: 'b', exchangeIndex: 1, startedAt: '2026-12-18T10:00:05Z' }
    ]
  });

  assert.equal(await ctx.applyFollowNewest(), true);
  assert.deepEqual(selected, ['b:1']);
  assert.equal(await ctx.applyFollowNewest(), false, 'a row is followed once');

  ctx.window.uiState.requestRows.push({ sessionId: 'c', exchangeIndex: 0, startedAt: '2026-12-18T10:00:09Z' });
  ctx.window.uiState.liveCapturePaused = true;
  assert.equal(await ctx.applyFollowNewest(), false, 'a paused list never moves the selection');
  ctx.window.uiState.liveCapturePaused = false;
  ctx.window.uiState.requestCursorStack = ['cursor-1'];
  assert.equal(await ctx.applyFollowNewest(), false, 'older pages are not followed');
  ctx.window.uiState.requestCursorStack = [];
  ctx.window.uiState.followNewest = false;
  assert.equal(await ctx.applyFollowNewest(), false);
  assert.deepEqual(selected, ['b:1']);
});

test('new rows get the highlight class and app.css disables it under reduced motion', () => {
  const ctx = loadWebHelpers();
  const first = [{ sessionId: 'a', exchangeIndex: 0 }];
  const second = [{ sessionId: 'b', exchangeIndex: 0 }, { sessionId: 'a', exchangeIndex: 0 }];

  assert.equal(ctx.takeNewRequestRowKeys(first, 'orders').size, 0, 'the first render has nothing new');
  const fresh = ctx.takeNewRequestRowKeys(second, 'orders');
  assert.deepEqual([...fresh], ['b:0']);
  assert.equal(ctx.takeNewRequestRowKeys(second, 'orders').size, 0, 'a re-render of the same rows has nothing new');
  assert.equal(ctx.takeNewRequestRowKeys(first.concat({ sessionId: 'z', exchangeIndex: 0 }), 'billing').size, 0,
    'another route or filter is a new list, not new rows');

  const table = ctx.buildRequestTableElement(second, null, 0, false, { newRowKeys: fresh });
  const rows = table.querySelectorAll('tr.session-entry');
  assert.equal(rows[0].classList.contains('is-new'), true);
  assert.equal(rows[1].classList.contains('is-new'), false);

  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /tr\.session-entry\.is-new > td \{\s*animation: row-arrive/);
  const reducedMotion = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reducedMotion.slice(0, reducedMotion.indexOf('/* Per-route interception */')),
    /tr\.session-entry\.is-new > td,?[^{]*\{\s*animation: none;/);
});

test('p shortcut toggles live capture and is listed in the shortcuts modal', () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.isLiveCaptureShortcut({ key: 'p' }), true);
  assert.equal(ctx.isLiveCaptureShortcut({ key: 'P' }), true);
  assert.equal(ctx.isLiveCaptureShortcut({ key: 'p', metaKey: true }), false, 'Cmd+P stays the browser print shortcut');
  assert.equal(ctx.isLiveCaptureShortcut({ key: 'p', ctrlKey: true }), false);
  assert.equal(ctx.isLiveCaptureShortcut({ key: 'o' }), false);

  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  assert.match(html, /<dt><kbd>P<\/kbd><\/dt><dd>Pause or resume live capture<\/dd>/);
  assert.match(html, /<script defer src="\/assets\/js\/live-capture\.js"><\/script>/);
  assert.match(html, /<div id="topbar-capture"><\/div>/);

  const live = ctx.buildCaptureStatePill({ liveCapturePaused: false, followNewest: false });
  const [toggle, follow] = live.children;
  assert.equal(toggle.dataset.action, 'toggle-live-capture');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.match(toggle.textContent, /Capturing/);
  assert.match(toggle.getAttribute('aria-label'), /^Capturing: pause capture \(P\)$/);
  assert.equal(follow.getAttribute('aria-pressed'), 'false');
  assert.equal(follow.textContent, 'Follow newest');

  const paused = ctx.buildCaptureStatePill({ liveCapturePaused: true, followNewest: true });
  assert.equal(paused.children[0].getAttribute('aria-pressed'), 'true');
  assert.match(paused.children[0].textContent, /Paused/);
  assert.equal(paused.children[1].getAttribute('aria-pressed'), 'true');

  const commands = ctx.buildPaletteCommands({ liveCapturePaused: true });
  assert.equal(commands.find(command => command.id === 'toggle-live-capture')?.label, 'Resume capture');
  assert.equal(ctx.buildPaletteCommands({}).find(command => command.id === 'toggle-live-capture')?.label, 'Pause capture');
});

test('request scope defaults to all routes and the toolbar scope select filters by route', async () => {
  const ctx = loadWebHelpers();
  assert.equal(ctx.window.uiState.searchAllRoutes, true);
  ctx.patchState({
    proxyConfig: { routes: [{ id: 'orders' }, { id: 'billing' }] },
    allSessions: [],
    routeOrder: []
  });

  const options = ctx.buildRouteScopeOptions([{ routeId: 'orders' }, { routeId: 'billing' }]);
  assert.deepEqual(Array.from(options, option => option.label), ['All routes', 'orders', 'billing']);
  assert.equal(options.find(option => option.selected).value, '');

  const loaded = [];
  ctx.loadRequestsForRoute = async routeId => { loaded.push(routeId); ctx.window.uiState.requestRows = []; };
  ctx.renderApp = async () => {};
  ctx.renderRouteSelectionState = async () => {};

  await ctx.setRequestScope('billing');
  assert.equal(ctx.window.uiState.searchAllRoutes, false);
  assert.equal(ctx.window.uiState.activeRoute, 'billing');
  assert.equal(ctx.buildRouteScopeOptions([{ routeId: 'orders' }, { routeId: 'billing' }]).find(option => option.selected).value, 'billing');

  await ctx.setRequestScope('');
  assert.equal(ctx.window.uiState.searchAllRoutes, true);
  assert.deepEqual(loaded, ['billing', null], 'All routes loads requests without a route filter');

  // With All routes in scope, opening a row from another route keeps the list wide.
  ctx.selectSession = async () => {};
  ctx.selectRoute = async () => { throw new Error('must not narrow the scope'); };
  await ctx.selectSessionRow('s-9', 0, 'orders');
  assert.equal(ctx.window.uiState.searchAllRoutes, true);
  assert.equal(ctx.window.uiState.activeRoute, 'orders', 'the row route becomes the context for route actions');
});

test('routes panel exposes Add route as the only primary action and the rest in More', () => {
  const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
  const header = html.slice(html.indexOf('<div class="sidebar-header">'), html.indexOf('route-search-section'));
  const primaries = header.match(/class="primary[^"]*"/g) || [];
  assert.equal(primaries.length, 1);
  assert.match(header, /id="add-route-btn" class="primary add-route-btn"/);
  const more = header.slice(header.indexOf('sidebar-more-menu'));
  for (const [id, label] of [
    ['new-request-btn', 'New request'],
    ['import-har-btn', 'Import HAR file'],
    ['export-sessions-btn', 'Export sessions archive'],
    ['import-sessions-btn', 'Import sessions archive']
  ]) {
    assert.match(more, new RegExp(`id="${id}" class="payload-menu-item"[^>]*data-icon-label="${label}"`));
  }
});

test('route rows show the full target address and move row actions to an overflow menu', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({
    proxyConfig: {
      routes: [{
        id: 'fakestore-api',
        listener: { host: '127.0.0.1', port: 9000 },
        target: { host: 'fakestoreapi.com', port: 443 }
      }]
    }
  });
  const row = ctx.buildRouteListItem({
    routeId: 'fakestore-api',
    sessions: [],
    status: 'closed',
    requestCount: 4,
    listenerAddress: '127.0.0.1:9000'
  }, 'fakestore-api');

  assert.equal(row.querySelector('.route-target-line').textContent, '→ fakestoreapi.com:443');
  assert.equal(row.querySelector('.route-flow').textContent, '127.0.0.1:9000');
  assert.equal(row.querySelector('.route-actions'), null, 'no inline icon cluster');

  const menu = row.querySelector('details.route-row-menu');
  assert.ok(menu);
  assert.equal(menu.querySelector('summary').getAttribute('aria-label'), 'Actions for route "fakestore-api"');
  const items = menu.querySelectorAll('.payload-menu-item');
  assert.deepEqual(Array.from(items, item => item.dataset.action), ['edit-route', 'duplicate-route', 'delete-route']);
  assert.ok(items.every(item => item.dataset.routeId === 'fakestore-api'));
  assert.match(items[2].textContent, /Delete route/);
});

test('routes panel collapsed state persists', () => {
  const ctx = loadWebHelpers();
  const store = new Map();
  ctx.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  };
  const layout = ctx.document.getElementById('app-layout');
  const toggle = ctx.document.getElementById('routes-panel-toggle');

  ctx.initializeRoutesPanel();
  assert.equal(ctx.window.uiState.routesPanelCollapsed, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');

  assert.equal(ctx.toggleRoutesPanel(), true);
  assert.ok(layout.classList.contains('routes-collapsed'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-label'), 'Show routes');
  assert.equal(store.get('tcpmon-routes-panel-collapsed'), 'true');

  const reloaded = loadWebHelpers();
  reloaded.localStorage = ctx.localStorage;
  reloaded.initializeRoutesPanel();
  assert.equal(reloaded.window.uiState.routesPanelCollapsed, true);
  assert.ok(reloaded.document.getElementById('app-layout').classList.contains('routes-collapsed'));

  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /@media \(min-width: 1181px\) \{\s*\.layout\.routes-collapsed \{\s*grid-template-columns: 52px minmax\(0, 1fr\);/);
});

test('latencyTone marks only page outliers as warn and keeps the rest neutral', () => {
  const ctx = loadWebHelpers();
  const rows = [120, 180, 240, 300, 650, 700, 720, 760, 800, 1500].map(durationMs => ({ durationMs }));
  const stats = ctx.computeLatencyPageStats(rows);
  assert.equal(stats.p90, 800);
  assert.equal(ctx.latencyTone({ durationMs: 1500 }, stats), 'warn', 'above p90 and above 500 ms');
  assert.equal(ctx.latencyTone({ durationMs: 760 }, stats), 'neutral', 'slow but not an outlier on this page');
  assert.equal(ctx.latencyTone({ durationMs: 120 }, stats), 'neutral');
  assert.equal(ctx.latencyTone({ durationMs: 2400 }, stats), 'danger', 'above LATENCY_DANGER_MS is always red');
  assert.equal(ctx.latencyTone({ durationMs: null }, stats), null);

  const fast = ctx.computeLatencyPageStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 400].map(durationMs => ({ durationMs })));
  assert.equal(ctx.latencyTone({ durationMs: 400 }, fast), 'neutral', 'outliers under 500 ms stay neutral');
  assert.deepEqual({ ...ctx.computeLatencyPageStats([{ durationMs: null }]) }, { p90: null });

  const table = ctx.buildRequestTableElement(rows.map((row, index) => ({
    sessionId: `s-${index}`, exchangeIndex: 0, requestMethod: 'GET', requestPath: '/', durationMs: row.durationMs
  })), null, 0);
  const durationClasses = table.querySelectorAll('td[data-column="duration"] span').map(span => span.className);
  assert.equal(durationClasses.filter(name => name === 'latency-warn').length, 1);
  assert.equal(durationClasses.filter(name => name === 'latency-danger').length, 0);
});

test('formatClockTime renders absolute time with milliseconds and the cell keeps the relative tooltip', () => {
  const ctx = loadWebHelpers();
  const now = new Date(2026, 11, 18, 10, 0, 0, 0);
  const sameDay = new Date(2026, 11, 18, 9, 5, 7, 42);
  assert.equal(ctx.formatClockTime(sameDay.toISOString(), now), '09:05:07.042');
  assert.match(ctx.formatClockTime(new Date(2026, 3, 25, 12, 48, 3, 5).toISOString(), now), / 12:48:03\.005$/, 'earlier days keep a date prefix');
  assert.equal(ctx.formatClockTime('', now), '');

  const startedAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const cell = ctx.buildStartedCell(startedAt);
  assert.match(cell.textContent, /^\d{2}:\d{2}:\d{2}\.\d{3}$/);
  assert.equal(cell.title, '5m ago');

  const table = ctx.buildRequestTableElement([
    { sessionId: 's-1', exchangeIndex: 0, requestMethod: 'GET', requestPath: '/', startedAt }
  ], null, 0);
  assert.equal(table.querySelector('td[data-column="started"]').title, '5m ago');
});

test('numeric request columns use tabular numbers and right alignment', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  assert.match(css, /\.request-table \[data-column="duration"\],\s*\.request-table \[data-column="size"\] \{\s*text-align: right;\s*font-variant-numeric: tabular-nums;/);
  assert.match(css, /\.request-table \.started-cell \{\s*font-variant-numeric: tabular-nums;/);
});

test('app.css type scale keeps at least a 1.25 ratio between heading steps', () => {
  const css = fs.readFileSync(path.join(webRoot, 'styles', 'app.css'), 'utf8');
  const token = name => Number(new RegExp(`--text-${name}: (\\d+)px;`).exec(css)[1]);
  assert.ok(token('lg') / token('base') >= 1.25, 'section heading vs body');
  assert.ok(token('xl') / token('lg') >= 1.25, 'page heading vs section heading');
  assert.match(css, /\.sidebar h2,\s*\.content h2 \{\s*margin: 0;\s*font-size: var\(--text-lg\);/);
  assert.match(css, /\.overview-toolbar h2 \{\s*margin: 0;\s*font-size: var\(--text-xl\);/);

  // Uppercase micro labels reach WCAG AA (4.5:1) on every surface in both themes.
  const luminance = hex => {
    const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const [light, dark] = [/:root \{([\s\S]*?)\n\}/, /:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/].map(pattern => pattern.exec(css)[1]);
  for (const block of [light, dark]) {
    const value = name => new RegExp(`--${name}: (#[0-9a-f]{6});`, 'i').exec(block)[1];
    for (const surface of ['canvas', 'surface', 'surface-2', 'surface-3']) {
      assert.ok(contrast(value('text-label'), value(surface)) >= 4.5, `--text-label on --${surface}`);
    }
  }
  const labelRules = css.match(/[^{}]+\{[^{}]*text-transform: uppercase;[^{}]*\}/g) || [];
  assert.ok(labelRules.length > 0);
  for (const rule of labelRules) {
    assert.doesNotMatch(rule, /color: var\(--text-muted\)/, `uppercase label keeps the muted tone: ${rule.split('{')[0].trim()}`);
  }
});

test('clear asks for confirmation and calls DELETE /api/sessions with the active scope', async () => {
  const ctx = loadWebHelpers();
  const dialogs = [];
  const requests = [];
  const statuses = [];
  ctx.showConfirmDialog = options => dialogs.push(options);
  ctx.closeConfirmModal = () => {};
  ctx.setStatus = (type, text) => statuses.push({ type, text });
  ctx.scheduleListRefresh = () => {};
  ctx.scheduleRequestTableRefresh = () => {};
  ctx.fetchJson = async (url, options) => {
    requests.push({ url, method: options && options.method });
    return { deletedCount: 3, keptCount: 1 };
  };

  const pill = ctx.buildCaptureStatePill(ctx.window.uiState);
  const clearButton = pill.querySelector('#clear-captured-btn');
  assert.equal(clearButton.dataset.action, 'clear-captured-requests');
  assert.equal(clearButton.title, 'Clear captured requests');

  ctx.patchState({ searchAllRoutes: false, activeRoute: 'orders', requestFacets: { totalRequests: 4 } });
  ctx.confirmClearCapturedRequests();
  assert.equal(requests.length, 0, 'nothing is deleted before confirming');
  assert.equal(dialogs[0].title, 'Clear captured requests');
  assert.match(dialogs[0].message, /^Delete 4 captured requests for route "orders"\? This cannot be undone\./);
  assert.equal(dialogs[0].tone, 'danger');

  await dialogs[0].onConfirm();
  assert.deepEqual(requests[0], { url: '/api/sessions?routeId=orders', method: 'DELETE' });
  assert.deepEqual(statuses[0], { type: 'success', text: 'Cleared 3 captured connections; kept 1 still open' });

  ctx.patchState({ searchAllRoutes: true, requestFacets: { totalRequests: 1 } });
  ctx.confirmClearCapturedRequests();
  assert.match(dialogs[1].message, /^Delete 1 captured request for all routes\?/);
  await dialogs[1].onConfirm();
  assert.deepEqual(requests[1], { url: '/api/sessions', method: 'DELETE' });
});

test('sessions-cleared event refreshes the list and clears the selection', () => {
  const ctx = loadWebHelpers();
  let listRefreshes = 0;
  let tableRefreshes = 0;
  ctx.scheduleListRefresh = () => { listRefreshes += 1; };
  ctx.scheduleRequestTableRefresh = () => { tableRefreshes += 1; };

  ctx.patchState({ activeSession: 's-1', activeRoute: 'orders', lastLoadedSession: { sessionId: 's-1', routeId: 'orders' } });
  ctx.applySessionsCleared({ type: 'sessions-cleared', routeId: 'billing' });
  assert.equal(ctx.getState('activeSession'), 's-1', 'clearing another route keeps the selection');
  assert.equal(listRefreshes, 1);
  assert.equal(tableRefreshes, 1);

  ctx.applySessionsCleared({ type: 'sessions-cleared', routeId: 'orders' });
  assert.equal(ctx.getState('activeSession'), null);
  assert.equal(ctx.getState('lastLoadedSession'), null);
  assert.match(ctx.document.getElementById('payloads').textContent, /Captured requests were cleared/);
  assert.equal(listRefreshes, 2);
  assert.equal(tableRefreshes, 2);

  ctx.patchState({ activeSession: 's-2', lastLoadedSession: { sessionId: 's-2', routeId: 'billing' } });
  ctx.applySessionsCleared({ type: 'sessions-cleared', routeId: null });
  assert.equal(ctx.getState('activeSession'), null, 'a clear of every route drops any selection');

  let fullReloads = 0;
  ctx.refreshSessionsView = async () => { fullReloads += 1; };
  ctx.patchState({ liveCapturePaused: true });
  ctx.applySessionsCleared({ type: 'sessions-cleared', routeId: null });
  assert.equal(fullReloads, 1, 'a paused list still drops the cleared rows');
  assert.equal(tableRefreshes, 3, 'the paused path does not schedule the live refresh');
});

test('refreshSessionsView keeps an emptied configured route in scope and drops stale rows when nothing is left', async () => {
  const ctx = loadWebHelpers();
  ctx.renderApp = async () => {};
  const otherSession = { sessionId: 'other-1', routeId: 'billing', status: 'CLOSED' };
  let sessions = [otherSession];
  ctx.fetchJson = async url => {
    if (url === '/api/sessions') return { sessions, routeStats: {} };
    if (url.startsWith('/api/requests?')) return { requests: [], hasMore: false };
    if (url.startsWith('/api/request-facets?')) return { totalRequests: 0 };
    return {};
  };
  ctx.patchState({
    proxyConfig: { routes: [{ id: 'orders' }, { id: 'billing' }] },
    activeRoute: 'orders',
    searchAllRoutes: false,
    activeSession: null,
    requestRows: [{ sessionId: 'gone', exchangeIndex: 0 }]
  });

  await ctx.refreshSessionsView(true, false);
  assert.equal(ctx.getState('activeRoute'), 'orders', 'the cleared route stays in scope instead of jumping to billing');
  assert.equal(ctx.getState('activeSession'), null);

  sessions = [];
  ctx.patchState({ requestRows: [{ sessionId: 'gone', exchangeIndex: 0 }], requestFacets: { totalRequests: 5 } });
  await ctx.refreshSessionsView(true, false);
  assert.equal(ctx.getState('requestRows').length, 0, 'no stale rows survive a clear of every route');
  assert.equal(ctx.getState('requestFacets').totalRequests, 0);
});

test('status cell shows failure badge for failed sessions', () => {
  const ctx = loadWebHelpers();
  const cases = [
    ['TLS_OUTBOUND', 'TLS failed', /handshake with the target/],
    ['TLS_INBOUND', 'TLS failed', /handshake with the client/],
    ['CONNECT', 'Connect failed', /could not connect/],
    ['TARGET_ERROR', 'Target error', /target failed/],
    ['CLIENT_ERROR', 'Client error', /client connection failed/]
  ];
  for (const [failureReason, label, description] of cases) {
    const badge = ctx.buildStatusCell({ sessionId: 's-1', exchangeIndex: null, responseStatusCode: '', failureReason }).querySelector('.status-badge');
    assert.equal(badge.textContent, label);
    assert.ok(badge.classList.contains('status-failed'));
    assert.match(badge.title, description);
  }
  const answered = ctx.buildStatusCell({ sessionId: 's-2', responseStatusCode: '200', failureReason: 'CLIENT_ERROR' });
  assert.equal(answered.querySelector('.status-badge').textContent, '200', 'a response status wins over a late connection error');
});

test('Failed quick filter sets failed=true and shows the facet count', async () => {
  const ctx = loadWebHelpers();
  const requested = [];
  ctx.fetchJson = async url => {
    requested.push(url);
    if (url.startsWith('/api/request-facets')) return { totalRequests: 9, failedCount: 3 };
    return { requests: [{ sessionId: 'f-1', exchangeIndex: null, routeId: 'orders', failureReason: 'CONNECT' }], hasMore: false };
  };
  ctx.patchState({ activeRoute: 'orders', searchAllRoutes: false, requestFacets: { failedCount: 0 } });
  assert.equal(ctx.buildRequestToolbar('', false).querySelector('#request-failed-filter'), null, 'hidden while the scope has no failures');

  ctx.patchState({ requestFacets: { failedCount: 3 } });
  const toggle = ctx.buildRequestToolbar('', false).querySelector('#request-failed-filter');
  assert.equal(toggle.dataset.action, 'toggle-failed-filter');
  assert.equal(toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(toggle.querySelector('.failed-filter-label').textContent, 'Failed');
  assert.equal(toggle.querySelector('.failed-filter-count').textContent, '3');

  await ctx.toggleFailedFilter();
  assert.equal(ctx.getState('requestFailedOnly'), true);
  const rowsUrl = requested.find(url => url.startsWith('/api/requests?'));
  const facetsUrl = requested.find(url => url.startsWith('/api/request-facets?'));
  assert.equal(new URLSearchParams(rowsUrl.split('?')[1]).get('failed'), 'true');
  assert.equal(new URLSearchParams(facetsUrl.split('?')[1]).get('failed'), null, 'the count covers the whole scope');
  const active = ctx.buildRequestToolbar('', true).querySelector('#request-failed-filter');
  assert.equal(active.getAttribute('aria-pressed'), 'true');
  assert.match(ctx.activeFilterSummary(), /failed connections only/);

  ctx.resetRequestFilterState();
  assert.equal(ctx.getState('requestFailedOnly'), false, 'Clear filters turns it off');
});

test('sidebar highlights a route only while the request list is scoped to it', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({ activeRoute: 'route-a', searchAllRoutes: true });
  assert.equal(ctx.sidebarSelectedRouteId(), null);
  ctx.patchState({ searchAllRoutes: false });
  assert.equal(ctx.sidebarSelectedRouteId(), 'route-a');
  ctx.patchState({ activeRoute: null });
  assert.equal(ctx.sidebarSelectedRouteId(), null);
});

test('status filter default option reads All statuses', () => {
  const ctx = loadWebHelpers();
  ctx.patchState({ requestStatusCodeFilterValue: '', requestFacets: { statusCodes: ['200', '404'] } });
  const options = ctx.renderStatusCodeOptions();
  assert.equal(options[0].label, 'All statuses');
  assert.equal(options[0].value, '');
  assert.deepEqual(Array.from(options.slice(1), option => option.label), ['200', '404']);
});
