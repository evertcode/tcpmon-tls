let routeModalMode = 'add';
let routeModalEditId = null;
let routeModalOpenerEl = null;
let routeModalSnapshot = null;
let routeModalTargets = [];
let routeModalSelectedTargetId = 'default';
let routeModalActiveTargetId = 'default';
let routeModalTargetSeq = 0;
let confirmModalOpenerEl = null;
let confirmModalAction = null;
let pendingDeleteRouteId = null;

const tlsCredentialModes = {
  listener: 'pem',
  'listener-replay': 'none',
  target: 'none'
};

const TLS_MODE_OPTIONS = {
  listener: ['pem', 'keystore'],
  'listener-replay': ['none', 'pem', 'keystore'],
  target: ['none', 'pem', 'keystore']
};

const HTTP_METHOD_OPTIONS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const ROUTE_MODAL_FIELD_IDS = [
  'rm-id',
  'rm-listener-host',
  'rm-listener-port',
  'rm-listener-transport',
  'rm-listener-client-auth',
  'rm-listener-tls-cert',
  'rm-listener-tls-key',
  'rm-listener-tls-keystore',
  'rm-listener-tls-keystore-pwd',
  'rm-listener-tls-keystore-type',
  'rm-listener-tls-truststore',
  'rm-listener-tls-truststore-pwd',
  'rm-listener-tls-truststore-type',
  'rm-listener-tls-protocols',
  'rm-listener-tls-ciphers',
  'rm-listener-replay-tls-cert',
  'rm-listener-replay-tls-key',
  'rm-listener-replay-tls-keystore',
  'rm-listener-replay-tls-keystore-pwd',
  'rm-listener-replay-tls-keystore-type',
  'rm-target-name',
  'rm-target-host',
  'rm-target-port',
  'rm-target-transport',
  'rm-target-sni',
  'rm-target-insecure',
  'rm-target-verify',
  'rm-target-rewrite',
  'rm-target-tls-cert',
  'rm-target-tls-key',
  'rm-target-tls-keystore',
  'rm-target-tls-keystore-pwd',
  'rm-target-tls-keystore-type',
  'rm-target-tls-truststore',
  'rm-target-tls-truststore-pwd',
  'rm-target-tls-truststore-type',
  'rm-target-tls-protocols',
  'rm-target-tls-ciphers',
  'rm-request-delay',
  'rm-response-delay',
  'rm-intercept-method',
  'rm-intercept-path'
];

function createEmptyTargetDraft(id = 'default', name = '') {
  return {
    id,
    name,
    host: '',
    port: '',
    transport: 'PLAIN',
    sniHost: '',
    insecureTrustAll: false,
    verifyHostname: true,
    rewriteHostHeader: false,
    tlsMode: 'none',
    tlsCert: '',
    tlsKey: '',
    tlsKeystore: '',
    tlsKeystorePassword: '',
    tlsKeystorePasswordConfigured: false,
    tlsKeystoreType: 'PKCS12',
    tlsTruststore: '',
    tlsTruststorePassword: '',
    tlsTruststorePasswordConfigured: false,
    tlsTruststoreType: 'PKCS12',
    tlsProtocols: '',
    tlsCiphers: ''
  };
}

function targetDraftFromApi(target, index, preserveSecrets) {
  const t = target || {};
  const id = String(t.id || (index === 0 ? 'default' : `target-${index + 1}`)).trim();
  return {
    id,
    name: String(t.name || ''),
    host: String(t.host || ''),
    port: t.port ? String(t.port) : '',
    transport: t.transport || 'PLAIN',
    sniHost: String(t.sniHost || ''),
    insecureTrustAll: Boolean(t.insecureTrustAll),
    verifyHostname: t.verifyHostname !== false,
    rewriteHostHeader: Boolean(t.rewriteHostHeader),
    tlsMode: detectTlsCredentialMode('target', t.tlsCert, t.tlsKey, t.tlsKeystore),
    tlsCert: String(t.tlsCert || ''),
    tlsKey: String(t.tlsKey || ''),
    tlsKeystore: String(t.tlsKeystore || ''),
    tlsKeystorePassword: '',
    tlsKeystorePasswordConfigured: Boolean(preserveSecrets && t.tlsKeystorePasswordConfigured),
    tlsKeystoreType: t.tlsKeystoreType || 'PKCS12',
    tlsTruststore: String(t.tlsTruststore || ''),
    tlsTruststorePassword: '',
    tlsTruststorePasswordConfigured: Boolean(preserveSecrets && t.tlsTruststorePasswordConfigured),
    tlsTruststoreType: t.tlsTruststoreType || 'PKCS12',
    tlsProtocols: (t.tlsProtocols || []).join(','),
    tlsCiphers: (t.tlsCiphers || []).join(',')
  };
}

function ensureRouteModalTargets() {
  if (!routeModalTargets.length) {
    routeModalTargets = [createEmptyTargetDraft('default', '')];
    routeModalSelectedTargetId = 'default';
    routeModalActiveTargetId = 'default';
  }
}

function findSelectedTargetDraft() {
  ensureRouteModalTargets();
  return routeModalTargets.find(t => t.id === routeModalSelectedTargetId) || routeModalTargets[0];
}

function findActiveTargetDraft() {
  ensureRouteModalTargets();
  return routeModalTargets.find(t => t.id === routeModalActiveTargetId) || routeModalTargets[0];
}

function formatTargetProfileLabel(target, index) {
  const name = String(target.name || '').trim();
  if (name) return name;
  const host = String(target.host || '').trim();
  const port = String(target.port || '').trim();
  if (host && port) return `${host}:${port}`;
  if (host) return host;
  return `Target ${index + 1}`;
}

function syncSelectedTargetFromDom() {
  const draft = findSelectedTargetDraft();
  if (!draft) return;
  const readVal = (id, fallback = '') => {
    const el = document.getElementById(id);
    return el ? String(el.value ?? '') : fallback;
  };
  const readChecked = (id, fallback = false) => {
    const el = document.getElementById(id);
    return el ? Boolean(el.checked) : fallback;
  };
  if (document.getElementById('rm-target-name')) {
    draft.name = readVal('rm-target-name', draft.name);
  }
  draft.host = readVal('rm-target-host', draft.host);
  draft.port = readVal('rm-target-port', draft.port);
  draft.transport = readVal('rm-target-transport', draft.transport || 'PLAIN') || 'PLAIN';
  draft.sniHost = readVal('rm-target-sni', draft.sniHost);
  draft.insecureTrustAll = readChecked('rm-target-insecure', draft.insecureTrustAll);
  draft.verifyHostname = readChecked('rm-target-verify', draft.verifyHostname);
  draft.rewriteHostHeader = readChecked('rm-target-rewrite', draft.rewriteHostHeader);
  draft.tlsMode = tlsCredentialModes.target || 'none';
  draft.tlsCert = readVal('rm-target-tls-cert', draft.tlsCert);
  draft.tlsKey = readVal('rm-target-tls-key', draft.tlsKey);
  draft.tlsKeystore = readVal('rm-target-tls-keystore', draft.tlsKeystore);
  draft.tlsKeystorePassword = readVal('rm-target-tls-keystore-pwd', draft.tlsKeystorePassword);
  draft.tlsKeystoreType = readVal('rm-target-tls-keystore-type', draft.tlsKeystoreType || 'PKCS12') || 'PKCS12';
  draft.tlsTruststore = readVal('rm-target-tls-truststore', draft.tlsTruststore);
  draft.tlsTruststorePassword = readVal('rm-target-tls-truststore-pwd', draft.tlsTruststorePassword);
  draft.tlsTruststoreType = readVal('rm-target-tls-truststore-type', draft.tlsTruststoreType || 'PKCS12') || 'PKCS12';
  draft.tlsProtocols = readVal('rm-target-tls-protocols', draft.tlsProtocols);
  draft.tlsCiphers = readVal('rm-target-tls-ciphers', draft.tlsCiphers);
}

function loadTargetIntoDom(draft) {
  if (!draft) return;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  const setChecked = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(val);
  };
  setVal('rm-target-name', draft.name || '');
  setVal('rm-target-host', draft.host || '');
  setVal('rm-target-port', draft.port || '');
  const targetTransport = draft.transport || 'PLAIN';
  setVal('rm-target-transport', targetTransport);
  toggleTargetTls(targetTransport);
  setVal('rm-target-tls-cert', draft.tlsCert || '');
  setVal('rm-target-tls-key', draft.tlsKey || '');
  setVal('rm-target-tls-keystore', draft.tlsKeystore || '');
  setVal('rm-target-tls-keystore-pwd', draft.tlsKeystorePassword || '');
  markStoredSecret('rm-target-tls-keystore-pwd-hint', Boolean(draft.tlsKeystorePasswordConfigured));
  setVal('rm-target-tls-keystore-type', draft.tlsKeystoreType || 'PKCS12');
  setVal('rm-target-tls-truststore', draft.tlsTruststore || '');
  setVal('rm-target-tls-truststore-pwd', draft.tlsTruststorePassword || '');
  markStoredSecret('rm-target-tls-truststore-pwd-hint', Boolean(draft.tlsTruststorePasswordConfigured));
  setVal('rm-target-tls-truststore-type', draft.tlsTruststoreType || 'PKCS12');
  setVal('rm-target-tls-protocols', draft.tlsProtocols || '');
  setVal('rm-target-tls-ciphers', draft.tlsCiphers || '');
  setVal('rm-target-sni', draft.sniHost || '');
  setChecked('rm-target-insecure', draft.insecureTrustAll);
  setChecked('rm-target-verify', draft.verifyHostname !== false);
  setChecked('rm-target-rewrite', draft.rewriteHostHeader);
  setTlsCredentialMode('target', draft.tlsMode || detectTlsCredentialMode('target', draft.tlsCert, draft.tlsKey, draft.tlsKeystore));
  syncTargetTrustFlags();
  syncTlsProtocolChips('rm-target-tls-protocols');
  const advancedEl = document.getElementById('rm-target-tls-advanced');
  if (advancedEl) {
    advancedEl.open = targetTransport === 'TLS' && Boolean(parseCsvList(draft.tlsProtocols).length || parseCsvList(draft.tlsCiphers).length);
  }
  const tlsLabelEl = document.getElementById('rm-target-tls-profile-label');
  if (tlsLabelEl) {
    const idx = routeModalTargets.findIndex(t => t.id === draft.id);
    tlsLabelEl.textContent = routeModalTargets.length > 1
      ? `(${formatTargetProfileLabel(draft, idx >= 0 ? idx : 0)})`
      : '';
  }
}

function renderTargetProfileList() {
  const listEl = document.getElementById('rm-target-list');
  if (listEl) {
    listEl.replaceChildren();
    routeModalTargets.forEach((target, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'target-profile-chip';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', target.id === routeModalSelectedTargetId ? 'true' : 'false');
      btn.dataset.action = 'select-route-target';
      btn.dataset.targetId = target.id;
      const labelSpan = document.createElement('span');
      labelSpan.textContent = formatTargetProfileLabel(target, index);
      btn.appendChild(labelSpan);
      if (target.id === routeModalActiveTargetId) {
        const badge = document.createElement('span');
        badge.className = 'target-active-badge';
        badge.textContent = 'Active';
        btn.appendChild(badge);
      }
      listEl.appendChild(btn);
    });
  }
  const setActiveBtn = document.getElementById('rm-target-set-active-btn');
  if (setActiveBtn) {
    const isActive = routeModalSelectedTargetId === routeModalActiveTargetId;
    setActiveBtn.disabled = isActive;
    setActiveBtn.textContent = isActive ? 'Active' : 'Set as active';
  }
  const removeBtn = document.getElementById('rm-target-remove-btn');
  if (removeBtn) {
    removeBtn.disabled = routeModalTargets.length <= 1;
  }
}

function syncRouteModalTargetUi() {
  syncSelectedTargetFromDom();
  renderTargetProfileList();
  const tlsLabelEl = document.getElementById('rm-target-tls-profile-label');
  if (tlsLabelEl) {
    const draft = findSelectedTargetDraft();
    const idx = routeModalTargets.findIndex(t => t.id === draft.id);
    tlsLabelEl.textContent = routeModalTargets.length > 1
      ? `(${formatTargetProfileLabel(draft, idx >= 0 ? idx : 0)})`
      : '';
  }
}

function nextRouteTargetId() {
  const existing = new Set(routeModalTargets.map(t => t.id));
  let candidate = `target-${++routeModalTargetSeq + 1}`;
  while (existing.has(candidate)) {
    candidate = `target-${++routeModalTargetSeq + 1}`;
  }
  return candidate;
}

function addRouteTarget() {
  syncSelectedTargetFromDom();
  const id = nextRouteTargetId();
  const draft = createEmptyTargetDraft(id, '');
  routeModalTargets.push(draft);
  routeModalSelectedTargetId = id;
  loadTargetIntoDom(draft);
  renderTargetProfileList();
  updateRouteModalSummary();
  const focusEl = document.getElementById('rm-target-name') || document.getElementById('rm-target-host');
  if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
}

function selectRouteTarget(targetId) {
  if (!targetId || targetId === routeModalSelectedTargetId) return;
  syncSelectedTargetFromDom();
  const next = routeModalTargets.find(t => t.id === targetId);
  if (!next) return;
  routeModalSelectedTargetId = next.id;
  loadTargetIntoDom(next);
  renderTargetProfileList();
  updateRouteModalSummary();
}

function setActiveRouteTarget(targetId) {
  const resolvedId = targetId || routeModalSelectedTargetId;
  if (!routeModalTargets.some(t => t.id === resolvedId)) return;
  syncSelectedTargetFromDom();
  routeModalActiveTargetId = resolvedId;
  renderTargetProfileList();
  updateRouteModalSummary();
}

function removeRouteTarget(targetId) {
  const resolvedId = targetId || routeModalSelectedTargetId;
  if (routeModalTargets.length <= 1) {
    showRouteModalError('At least one target host is required');
    return;
  }
  syncSelectedTargetFromDom();
  const index = routeModalTargets.findIndex(t => t.id === resolvedId);
  if (index < 0) return;
  routeModalTargets.splice(index, 1);
  if (routeModalActiveTargetId === resolvedId) {
    routeModalActiveTargetId = routeModalTargets[0].id;
  }
  if (routeModalSelectedTargetId === resolvedId) {
    const nextDraft = routeModalTargets[Math.min(index, routeModalTargets.length - 1)];
    routeModalSelectedTargetId = nextDraft.id;
    loadTargetIntoDom(nextDraft);
  }
  renderTargetProfileList();
  updateRouteModalSummary();
}

function captureRouteModalSnapshot() {
  syncSelectedTargetFromDom();
  const values = {};
  for (const id of ROUTE_MODAL_FIELD_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    values[id] = el.type === 'checkbox' ? Boolean(el.checked) : String(el.value ?? '');
  }
  values.tlsCredentialModes = { ...tlsCredentialModes };
  values.activeTargetId = routeModalActiveTargetId;
  values.targets = routeModalTargets.map(t => ({ ...t }));
  const rulesList = document.getElementById('rm-mock-rules-list');
  if (rulesList && typeof collectMockRules === 'function') {
    values.mockRules = collectMockRules();
  }
  return JSON.stringify(values);
}

function isRouteModalDirty() {
  if (routeModalSnapshot === null) return false;
  return captureRouteModalSnapshot() !== routeModalSnapshot;
}

function updateTlsTabIndicator() {
  const listenerTls = routeModalFieldValue('rm-listener-transport', 'PLAIN') === 'TLS';
  const currentTargetTls = routeModalFieldValue('rm-target-transport', 'PLAIN') === 'TLS';
  const anyDraftTargetTls = routeModalTargets.some(t => t.transport === 'TLS');
  const anyTls = listenerTls || currentTargetTls || anyDraftTargetTls;
  const dot = document.getElementById('route-modal-tab-tls-dot');
  if (dot) dot.classList.toggle('visible', anyTls);
  const emptyNotice = document.getElementById('rm-tls-empty-notice');
  if (emptyNotice) emptyNotice.style.display = anyTls ? 'none' : '';
}

function toggleListenerTls(val) {
  const fields = document.getElementById('listener-tls-fields');
  if (fields) fields.style.display = val === 'TLS' ? '' : 'none';
  updateTlsTabIndicator();
}

function toggleTargetTls(val) {
  const fields = document.getElementById('target-tls-fields');
  if (fields) fields.style.display = val === 'TLS' ? '' : 'none';
  updateTlsTabIndicator();
}

function setTlsCredentialMode(section, mode) {
  const allowed = TLS_MODE_OPTIONS[section];
  if (!allowed || !allowed.includes(mode)) return;
  tlsCredentialModes[section] = mode;

  const pemPanel = document.getElementById(`${section}-tls-mode-pem`);
  const ksPanel = document.getElementById(`${section}-tls-mode-keystore`);
  if (pemPanel) pemPanel.hidden = mode !== 'pem';
  if (ksPanel) ksPanel.hidden = mode !== 'keystore';

  document.querySelectorAll(`[data-action="set-tls-mode"][data-tls-section="${section}"]`).forEach(btn => {
    btn.setAttribute('aria-pressed', btn.dataset.tlsMode === mode ? 'true' : 'false');
  });

  if (mode !== 'pem') {
    clearFieldInvalid(document.getElementById(`rm-${section}-tls-cert`));
    clearFieldInvalid(document.getElementById(`rm-${section}-tls-key`));
  }
  if (mode !== 'keystore') {
    clearFieldInvalid(document.getElementById(`rm-${section}-tls-keystore`));
  }
}

function detectTlsCredentialMode(section, cert, key, keystore) {
  const hasPem = Boolean(String(cert || '').trim() || String(key || '').trim());
  const hasKeystore = Boolean(String(keystore || '').trim());
  if (hasPem) return 'pem';
  if (hasKeystore) return 'keystore';
  return section === 'listener' ? 'pem' : 'none';
}

function syncTargetTrustFlags() {
  const insecureEl = document.getElementById('rm-target-insecure');
  const verifyEl = document.getElementById('rm-target-verify');
  const warningEl = document.getElementById('rm-target-insecure-warning');
  const insecure = Boolean(insecureEl && insecureEl.checked);
  if (verifyEl) {
    verifyEl.disabled = insecure;
    const row = verifyEl.closest ? verifyEl.closest('.form-check') : null;
    if (row) row.classList.toggle('is-muted', insecure);
  }
  if (warningEl) {
    warningEl.style.display = insecure ? 'block' : 'none';
  }
}

function syncTlsProtocolChips(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const active = new Set(parseCsvList(input.value));
  document.querySelectorAll(`[data-action="toggle-tls-protocol"][data-protocol-target="${inputId}"]`).forEach(btn => {
    btn.setAttribute('aria-pressed', active.has(btn.dataset.protocol) ? 'true' : 'false');
  });
}

function toggleTlsProtocolChip(inputId, protocol) {
  const input = document.getElementById(inputId);
  if (!input || !protocol) return;
  const list = parseCsvList(input.value);
  const idx = list.indexOf(protocol);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(protocol);
  }
  input.value = list.join(',');
  syncTlsProtocolChips(inputId);
}

const ROUTE_MODAL_TABS = ['connection', 'tls', 'behavior'];

function switchRouteModalTab(tab) {
  if (!ROUTE_MODAL_TABS.includes(tab)) return;
  for (const t of ROUTE_MODAL_TABS) {
    const panel = document.getElementById(`route-modal-tab-${t}`);
    const btn = document.getElementById(`route-modal-tab-btn-${t}`);
    const active = t === tab;
    if (panel) panel.hidden = !active;
    if (btn) {
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    }
  }
  const body = document.querySelector('#route-modal .modal-body');
  if (body) body.scrollTop = 0;
}

function revealFieldTab(field) {
  const panel = field && field.closest ? field.closest('[role="tabpanel"]') : null;
  if (!panel) return;
  switchRouteModalTab(panel.id.replace('route-modal-tab-', ''));
}

function updateBehaviorTabIndicator() {
  const dot = document.getElementById('route-modal-tab-behavior-dot');
  if (!dot) return;
  const hasBehaviorContent = document.querySelectorAll('#rm-mock-rules-list .mock-rule-card').length > 0
    || !!routeModalFieldValue('rm-intercept-method')
    || !!routeModalFieldValue('rm-intercept-path')
    || (parseInt(routeModalFieldValue('rm-request-delay', '0'), 10) || 0) > 0
    || (parseInt(routeModalFieldValue('rm-response-delay', '0'), 10) || 0) > 0;
  dot.classList.toggle('visible', hasBehaviorContent);
}

let mockRuleSeq = 0;

function buildMockRuleField(type, className, labelText, placeholder, value, fieldId = '') {
  const group = document.createElement('div');
  group.className = 'form-group';
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement('input');
  input.type = type;
  input.className = className;
  if (fieldId) {
    input.id = fieldId;
    label.setAttribute('for', fieldId);
  }
  if (placeholder) input.placeholder = placeholder;
  if (type === 'number') {
    input.min = '100';
    input.max = '599';
    input.setAttribute('inputmode', 'numeric');
    input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') === 'true') {
        clearFieldInvalid(input);
      }
    });
  } else {
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('autocomplete', 'off');
  }
  if (value !== undefined && value !== null && value !== '') {
    input.value = value;
  }
  group.append(label, input);
  return group;
}

function buildMockRuleMethodSelect(value, fieldId) {
  const group = document.createElement('div');
  group.className = 'form-group';
  const label = document.createElement('label');
  label.textContent = 'Method';
  label.setAttribute('for', fieldId);
  const select = document.createElement('select');
  select.id = fieldId;
  select.className = 'mock-rule-method';
  const anyOption = document.createElement('option');
  anyOption.value = '';
  anyOption.textContent = 'Any method';
  select.appendChild(anyOption);
  const normalized = String(value || '').trim().toUpperCase();
  const options = HTTP_METHOD_OPTIONS.slice();
  if (normalized && !options.includes(normalized)) {
    options.push(normalized);
  }
  for (const method of options) {
    const opt = document.createElement('option');
    opt.value = method;
    opt.textContent = method;
    select.appendChild(opt);
  }
  select.value = normalized;
  group.append(label, select);
  return group;
}

function createMockRuleCard(rule = {}) {
  const ruleId = ++mockRuleSeq;
  const card = document.createElement('div');
  card.className = 'route-card mock-rule-card';
  card.dataset.ruleId = String(ruleId);

  const hdr = document.createElement('div');
  hdr.className = 'mock-rule-hdr';
  const title = document.createElement('strong');
  title.className = 'mock-rule-title';
  title.textContent = 'Rule';
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'utility icon-only';
  setButtonContent(removeBtn, '', 'trash', { title: 'Remove this rule', ariaLabel: 'Remove mock rule' });
  removeBtn.addEventListener('click', () => {
    card.remove();
    updateMockRulesChrome();
  });
  hdr.append(title, removeBtn);

  const row = document.createElement('div');
  row.className = 'form-row-mock-rule';
  row.append(
    buildMockRuleField('number', 'mock-rule-status', 'Status code', '200', rule.statusCode || '', `rm-mock-rule-status-${ruleId}`),
    buildMockRuleMethodSelect(rule.method || '', `rm-mock-rule-method-${ruleId}`),
    buildMockRuleField('text', 'mock-rule-path', 'Path contains', 'any path', rule.pathContains || '', `rm-mock-rule-path-${ruleId}`)
  );

  const headersGroup = document.createElement('div');
  headersGroup.className = 'form-group';
  const headersLabel = document.createElement('label');
  headersLabel.textContent = 'Headers (Name: Value per line)';
  headersLabel.setAttribute('for', `rm-mock-rule-headers-${ruleId}`);
  const headersTextarea = document.createElement('textarea');
  headersTextarea.id = `rm-mock-rule-headers-${ruleId}`;
  headersTextarea.className = 'mock-rule-headers';
  headersTextarea.rows = 3;
  headersTextarea.placeholder = 'Content-Type: application/json';
  headersTextarea.setAttribute('spellcheck', 'false');
  headersTextarea.value = rule.headers || '';
  headersGroup.append(headersLabel, headersTextarea);

  const bodyGroup = document.createElement('div');
  bodyGroup.className = 'form-group';
  const bodyHdr = document.createElement('div');
  bodyHdr.className = 'body-field-hdr';
  const bodyLabel = document.createElement('label');
  bodyLabel.textContent = 'Body';
  bodyLabel.setAttribute('for', `rm-mock-rule-body-${ruleId}`);
  const bodyTextarea = document.createElement('textarea');
  bodyTextarea.id = `rm-mock-rule-body-${ruleId}`;
  bodyTextarea.className = 'mock-rule-body';
  bodyTextarea.rows = 4;
  bodyTextarea.setAttribute('spellcheck', 'false');
  bodyTextarea.value = rule.body || '';
  const formatBtn = document.createElement('button');
  formatBtn.type = 'button';
  formatBtn.className = 'utility';
  formatBtn.textContent = 'Format';
  formatBtn.dataset.action = 'format-body-field';
  formatBtn.dataset.target = bodyTextarea.id;
  bodyHdr.append(bodyLabel, formatBtn);
  bodyGroup.append(bodyHdr, bodyTextarea);

  card.append(hdr, row, headersGroup, bodyGroup);
  return card;
}

function addMockRule(rule = {}) {
  document.getElementById('rm-mock-rules-list').appendChild(createMockRuleCard(rule));
  updateMockRulesChrome();
}

function updateMockRulesChrome() {
  const list = document.getElementById('rm-mock-rules-list');
  const cards = list.querySelectorAll('.mock-rule-card');
  cards.forEach((card, index) => {
    card.querySelector('.mock-rule-title').textContent = `Rule ${index + 1}`;
  });
  let empty = list.querySelector('.mock-rules-empty');
  if (cards.length === 0) {
    if (!empty) {
      empty = document.createElement('div');
      empty.className = 'muted mock-rules-empty';
      empty.textContent = 'No mock rules configured.';
      list.appendChild(empty);
    }
  } else if (empty) {
    empty.remove();
  }
  updateRouteModalSummary();
}

function populateMockRules(rules) {
  const list = document.getElementById('rm-mock-rules-list');
  list.replaceChildren();
  for (const rule of rules || []) {
    list.appendChild(createMockRuleCard(rule));
  }
  updateMockRulesChrome();
}

function collectMockRules() {
  const cards = document.querySelectorAll('#rm-mock-rules-list .mock-rule-card');
  const rules = [];
  cards.forEach(card => {
    const statusField = card.querySelector('.mock-rule-status');
    rules.push({
      method: card.querySelector('.mock-rule-method').value.trim().toUpperCase() || null,
      pathContains: card.querySelector('.mock-rule-path').value.trim() || null,
      statusCode: Math.max(0, parseInt(statusField.value, 10) || 0),
      headers: card.querySelector('.mock-rule-headers').value.trim() || null,
      body: card.querySelector('.mock-rule-body').value || null
    });
  });
  return rules;
}

function validateMockRuleCards() {
  const invalidFields = [];
  document.querySelectorAll('#rm-mock-rules-list .mock-rule-card').forEach(card => {
    const statusField = card.querySelector('.mock-rule-status');
    const value = Number(statusField.value);
    if (!Number.isInteger(value) || value < 100 || value > 599) {
      setFieldInvalid(statusField, 'Use a status code from 100 to 599.');
      invalidFields.push(statusField);
    } else {
      clearFieldInvalid(statusField);
    }
  });
  return invalidFields;
}

function updateMockHitCount(routeId) {
  const el = document.getElementById('rm-mock-hit-count');
  if (!el) return;
  const stats = routeId ? (getState('routeStats') || {})[routeId] : null;
  const count = stats ? Number(stats.mockedCount || 0) : 0;
  el.textContent = count > 0 ? `Served ${count} time${count === 1 ? '' : 's'}` : '';
}

function routeModalFieldValue(id, fallback = '') {
  const field = document.getElementById(id);
  if (!field) return fallback;
  return String(field.value || '').trim() || fallback;
}

/** An endpoint only appears once both parts are filled in, so it never shows a guess. */
function buildRouteEndpointSummary(hostId, portId) {
  const host = routeModalFieldValue(hostId);
  const port = routeModalFieldValue(portId);
  return host && port ? `${host}:${port}` : '';
}

function updateRouteModalSummary() {
  const summary = document.getElementById('route-modal-summary');
  if (!summary) return;
  syncSelectedTargetFromDom();

  const routeId = routeModalFieldValue('rm-id');
  const listenerAddr = buildRouteEndpointSummary('rm-listener-host', 'rm-listener-port');
  const activeTarget = findActiveTargetDraft();
  const activeHost = String(activeTarget?.host || '').trim();
  const activePort = String(activeTarget?.port || '').trim();
  const targetAddr = activeHost && activePort ? `${activeHost}:${activePort}` : '';
  const listenerTransport = routeModalFieldValue('rm-listener-transport', 'PLAIN');
  const targetTransport = activeTarget?.transport || 'PLAIN';

  const badges = [];
  if (routeModalTargets.length > 1) {
    badges.push(`${routeModalTargets.length} targets`);
  }
  const mockRuleCount = document.querySelectorAll('#rm-mock-rules-list .mock-rule-card').length;
  if (mockRuleCount > 0) {
    badges.push(mockRuleCount === 1 ? 'Mock 1 rule' : `Mock ${mockRuleCount} rules`);
  }
  const interceptMethod = routeModalFieldValue('rm-intercept-method');
  const interceptPath = routeModalFieldValue('rm-intercept-path');
  if (interceptMethod || interceptPath) {
    badges.push(`Intercept ${[interceptMethod, interceptPath].filter(Boolean).join(' ')}`);
  }
  const requestDelay = parseInt(routeModalFieldValue('rm-request-delay', '0'), 10) || 0;
  const responseDelay = parseInt(routeModalFieldValue('rm-response-delay', '0'), 10) || 0;
  if (requestDelay > 0 || responseDelay > 0) {
    badges.push(`Delay ${requestDelay}/${responseDelay}ms`);
  }

  buildRouteFlowSummary('route-modal-summary', {
    routeId,
    listenerAddr,
    targetAddr,
    listenerTransport,
    targetTransport,
    badges
  });
  updateTlsTabIndicator();
  updateBehaviorTabIndicator();
}

function openAddRouteModal() {
  routeModalMode = 'add';
  routeModalEditId = null;
  document.getElementById('route-modal-title').textContent = 'Add Route';
  document.getElementById('rm-id').value = '';
  document.getElementById('rm-id').disabled = false;
  document.getElementById('rm-listener-host').value = '127.0.0.1';
  document.getElementById('rm-listener-port').value = '';
  document.getElementById('rm-listener-transport').value = 'PLAIN';
  toggleListenerTls('PLAIN');
  document.getElementById('rm-listener-tls-cert').value = '';
  document.getElementById('rm-listener-tls-key').value = '';
  document.getElementById('rm-listener-tls-keystore').value = '';
  document.getElementById('rm-listener-tls-keystore-pwd').value = '';
  markStoredSecret('rm-listener-tls-keystore-pwd-hint', false);
  document.getElementById('rm-listener-tls-keystore-type').value = 'PKCS12';
  document.getElementById('rm-listener-tls-truststore').value = '';
  document.getElementById('rm-listener-tls-truststore-pwd').value = '';
  markStoredSecret('rm-listener-tls-truststore-pwd-hint', false);
  document.getElementById('rm-listener-tls-truststore-type').value = 'PKCS12';
  document.getElementById('rm-listener-client-auth').value = 'NONE';
  document.getElementById('rm-listener-tls-protocols').value = '';
  document.getElementById('rm-listener-tls-ciphers').value = '';
  document.getElementById('rm-listener-replay-tls-cert').value = '';
  document.getElementById('rm-listener-replay-tls-key').value = '';
  document.getElementById('rm-listener-replay-tls-keystore').value = '';
  document.getElementById('rm-listener-replay-tls-keystore-pwd').value = '';
  markStoredSecret('rm-listener-replay-tls-keystore-pwd-hint', false);
  document.getElementById('rm-listener-replay-tls-keystore-type').value = 'PKCS12';
  routeModalTargetSeq = 0;
  routeModalTargets = [createEmptyTargetDraft('default', '')];
  routeModalSelectedTargetId = 'default';
  routeModalActiveTargetId = 'default';
  loadTargetIntoDom(routeModalTargets[0]);
  renderTargetProfileList();
  document.getElementById('rm-request-delay').value = '';
  document.getElementById('rm-response-delay').value = '';
  document.getElementById('rm-intercept-method').value = '';
  document.getElementById('rm-intercept-path').value = '';
  populateMockRules([]);
  updateMockHitCount(null);
  document.getElementById('rm-listener-tls-advanced').open = false;
  document.getElementById('rm-target-tls-advanced').open = false;
  document.getElementById('rm-simulation-details').open = false;
  document.getElementById('rm-intercept-details').open = false;
  setTlsCredentialMode('listener', 'pem');
  setTlsCredentialMode('listener-replay', 'none');
  syncTlsProtocolChips('rm-listener-tls-protocols');
  switchRouteModalTab('connection');
  clearRouteModalErrors();
  updateRouteModalSummary();
  routeModalOpenerEl = document.activeElement;
  showRouteModal();
  setTimeout(() => document.getElementById('rm-id').focus(), 50);
}

function populateRouteForm(route, options = {}) {
  const preserveSecrets = options.preserveSecrets !== false;
  document.getElementById('rm-listener-host').value = route.listener.host || '127.0.0.1';
  document.getElementById('rm-listener-port').value = options.clearListenerPort ? '' : (route.listener.port || '');
  const listenerTransport = route.listener.transport || 'PLAIN';
  document.getElementById('rm-listener-transport').value = listenerTransport;
  toggleListenerTls(listenerTransport);
  document.getElementById('rm-listener-tls-cert').value = route.listener.tlsCert || '';
  document.getElementById('rm-listener-tls-key').value = route.listener.tlsKey || '';
  document.getElementById('rm-listener-tls-keystore').value = route.listener.tlsKeystore || '';
  document.getElementById('rm-listener-tls-keystore-pwd').value = '';
  markStoredSecret('rm-listener-tls-keystore-pwd-hint', preserveSecrets && route.listener.tlsKeystorePasswordConfigured);
  document.getElementById('rm-listener-tls-keystore-type').value = route.listener.tlsKeystoreType || 'PKCS12';
  document.getElementById('rm-listener-tls-truststore').value = route.listener.tlsTruststore || '';
  document.getElementById('rm-listener-tls-truststore-pwd').value = '';
  markStoredSecret('rm-listener-tls-truststore-pwd-hint', preserveSecrets && route.listener.tlsTruststorePasswordConfigured);
  document.getElementById('rm-listener-tls-truststore-type').value = route.listener.tlsTruststoreType || 'PKCS12';
  document.getElementById('rm-listener-client-auth').value = route.listener.clientAuth || 'NONE';
  document.getElementById('rm-listener-tls-protocols').value = (route.listener.tlsProtocols || []).join(',');
  document.getElementById('rm-listener-tls-ciphers').value = (route.listener.tlsCiphers || []).join(',');
  const replayIdentity = route.listener.replayIdentity || {};
  document.getElementById('rm-listener-replay-tls-cert').value = replayIdentity.tlsCert || '';
  document.getElementById('rm-listener-replay-tls-key').value = replayIdentity.tlsKey || '';
  document.getElementById('rm-listener-replay-tls-keystore').value = replayIdentity.tlsKeystore || '';
  document.getElementById('rm-listener-replay-tls-keystore-pwd').value = '';
  markStoredSecret('rm-listener-replay-tls-keystore-pwd-hint', preserveSecrets && replayIdentity.tlsKeystorePasswordConfigured);
  document.getElementById('rm-listener-replay-tls-keystore-type').value = replayIdentity.tlsKeystoreType || 'PKCS12';
  const rawTargets = Array.isArray(route.targets) && route.targets.length
    ? route.targets
    : [route.target || {}];
  routeModalTargetSeq = rawTargets.length;
  routeModalTargets = rawTargets.map((t, idx) => targetDraftFromApi(t, idx, preserveSecrets));
  const preferredActiveId = route.activeTargetId || routeModalTargets[0].id;
  routeModalActiveTargetId = routeModalTargets.some(t => t.id === preferredActiveId)
    ? preferredActiveId
    : routeModalTargets[0].id;
  routeModalSelectedTargetId = routeModalActiveTargetId;
  loadTargetIntoDom(findSelectedTargetDraft());
  renderTargetProfileList();
  document.getElementById('rm-request-delay').value = route.requestDelayMs || '';
  document.getElementById('rm-response-delay').value = route.responseDelayMs || '';
  document.getElementById('rm-intercept-method').value = String(route.interceptMethod || '').trim().toUpperCase();
  document.getElementById('rm-intercept-path').value = route.interceptPathContains || '';
  populateMockRules(route.mockRules || []);
  setTlsCredentialMode('listener', detectTlsCredentialMode('listener', route.listener.tlsCert, route.listener.tlsKey, route.listener.tlsKeystore));
  setTlsCredentialMode('listener-replay', detectTlsCredentialMode('listener-replay', replayIdentity.tlsCert, replayIdentity.tlsKey, replayIdentity.tlsKeystore));
  syncTlsProtocolChips('rm-listener-tls-protocols');
  document.getElementById('rm-listener-tls-advanced').open =
    listenerTransport === 'TLS' && !!((route.listener.tlsProtocols || []).length || (route.listener.tlsCiphers || []).length
      || replayIdentity.tlsCert || replayIdentity.tlsKey || replayIdentity.tlsKeystore);
  document.getElementById('rm-simulation-details').open = !!(route.requestDelayMs || route.responseDelayMs);
  document.getElementById('rm-intercept-details').open = !!(route.interceptMethod || route.interceptPathContains);

  const anyTargetStoredSecret = rawTargets.some(t => t && (t.tlsKeystorePasswordConfigured || t.tlsTruststorePasswordConfigured));
  return !!(route.listener.tlsKeystorePasswordConfigured || route.listener.tlsTruststorePasswordConfigured
    || replayIdentity.tlsKeystorePasswordConfigured
    || anyTargetStoredSecret);
}

function openEditRouteModal(routeId) {
  const proxyConfig = getState('proxyConfig');
  const route = proxyConfig && (proxyConfig.routes || []).find(r => r.id === routeId);
  if (!route) {
    setStatus('error', 'Route configuration is still loading. Try again in a moment.');
    return;
  }
  routeModalMode = 'edit';
  routeModalEditId = routeId;
  document.getElementById('route-modal-title').textContent = 'Edit Route';
  document.getElementById('rm-id').value = route.id;
  document.getElementById('rm-id').disabled = true;
  populateRouteForm(route, { preserveSecrets: true, clearListenerPort: false });
  updateMockHitCount(routeId);
  switchRouteModalTab('connection');
  clearRouteModalErrors();
  updateRouteModalSummary();
  routeModalOpenerEl = document.activeElement;
  showRouteModal();
  setTimeout(() => document.getElementById('rm-listener-host')?.focus(), 50);
}

function openDuplicateRouteModal(routeId) {
  const proxyConfig = getState('proxyConfig');
  const route = proxyConfig && (proxyConfig.routes || []).find(r => r.id === routeId);
  if (!route) {
    setStatus('error', 'Route configuration is still loading. Try again in a moment.');
    return;
  }
  routeModalMode = 'add';
  routeModalEditId = null;
  document.getElementById('route-modal-title').textContent = 'Duplicate Route';
  const existingIds = new Set((proxyConfig.routes || []).map(r => r.id));
  let candidateId = `${route.id}-copy`;
  let suffix = 2;
  while (existingIds.has(candidateId)) {
    candidateId = `${route.id}-copy-${suffix}`;
    suffix += 1;
  }
  document.getElementById('rm-id').value = candidateId;
  document.getElementById('rm-id').disabled = false;
  const hasStoredSecrets = populateRouteForm(route, { preserveSecrets: false, clearListenerPort: true });
  updateMockHitCount(null);
  switchRouteModalTab('connection');
  clearRouteModalErrors();
  updateRouteModalSummary();
  routeModalOpenerEl = document.activeElement;
  showRouteModal();
  setTimeout(() => {
    const idField = document.getElementById('rm-id');
    if (idField && typeof idField.focus === 'function') idField.focus();
    if (idField && typeof idField.select === 'function') idField.select();
  }, 50);
  if (hasStoredSecrets) {
    setStatus('info', 'Duplicated route: stored TLS keystore/truststore passwords are not copied — re-enter them if this route needs them.');
  }
}

function showRouteModal() {
  const modal = document.getElementById('route-modal');
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  routeModalSnapshot = captureRouteModalSnapshot();
}

function requestCloseRouteModal() {
  if (!isRouteModalDirty()) {
    closeRouteModal();
    return;
  }
  showConfirmDialog({
    title: 'Discard changes',
    message: 'Discard changes to this route?',
    confirmLabel: 'Discard',
    cancelLabel: 'Keep editing',
    tone: 'danger',
    iconName: '',
    onConfirm: () => {
      closeConfirmModal();
      closeRouteModal();
    }
  });
}

function closeRouteModal() {
  const modal = document.getElementById('route-modal');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  routeModalSnapshot = null;
  if (routeModalOpenerEl && typeof routeModalOpenerEl.focus === 'function') {
    routeModalOpenerEl.focus();
    routeModalOpenerEl = null;
  }
}

function clearRouteModalErrors() {
  const error = document.getElementById('route-modal-error');
  error.textContent = '';
  error.style.display = 'none';
  for (const id of [
    'rm-id',
    'rm-listener-host',
    'rm-listener-port',
    'rm-target-name',
  'rm-target-host',
    'rm-target-port',
    'rm-listener-tls-cert',
    'rm-listener-tls-key',
    'rm-listener-tls-keystore',
    'rm-listener-replay-tls-cert',
    'rm-listener-replay-tls-key',
    'rm-listener-replay-tls-keystore',
    'rm-target-tls-cert',
    'rm-target-tls-key',
    'rm-target-tls-keystore'
  ]) {
    clearFieldInvalid(document.getElementById(id));
  }
}

function tlsFieldVal(id) {
  const v = document.getElementById(id).value.trim();
  return v || undefined;
}

function parseCsvList(value) {
  return String(value || '').split(',').map(s => s.trim()).filter(Boolean);
}

function secretFieldVal(id, preserveExisting) {
  const field = document.getElementById(id);
  const value = field.value.trim();
  if (value) {
    return value;
  }
  if (routeModalMode === 'edit' && preserveExisting) {
    return '__PRESERVE_SECRET__';
  }
  return undefined;
}

function buildTargetPayloadFromDraft(draft) {
  const targetTransport = draft.transport || 'PLAIN';
  const targetPayload = {
    id: draft.id,
    name: String(draft.name || '').trim(),
    host: String(draft.host || '').trim(),
    port: parseInt(draft.port, 10),
    transport: targetTransport,
    sniHost: String(draft.sniHost || '').trim() || null,
    insecureTrustAll: Boolean(draft.insecureTrustAll),
    verifyHostname: draft.verifyHostname !== false,
    rewriteHostHeader: Boolean(draft.rewriteHostHeader)
  };
  if (targetTransport === 'TLS') {
    if (draft.tlsMode === 'pem') {
      const cert = String(draft.tlsCert || '').trim();
      const key = String(draft.tlsKey || '').trim();
      if (cert) targetPayload.tlsCert = cert;
      if (key) targetPayload.tlsKey = key;
    } else if (draft.tlsMode === 'keystore') {
      const ks = String(draft.tlsKeystore || '').trim();
      const rawPwd = String(draft.tlsKeystorePassword || '').trim();
      const ksPwd = rawPwd || (routeModalMode === 'edit' && draft.tlsKeystorePasswordConfigured ? '__PRESERVE_SECRET__' : undefined);
      const ksType = String(draft.tlsKeystoreType || '').trim();
      if (ks) targetPayload.tlsKeystore = ks;
      if (ksPwd) targetPayload.tlsKeystorePassword = ksPwd;
      if (ksType) targetPayload.tlsKeystoreType = ksType;
    }
    const ts = String(draft.tlsTruststore || '').trim();
    const rawTsPwd = String(draft.tlsTruststorePassword || '').trim();
    const tsPwd = rawTsPwd || (routeModalMode === 'edit' && draft.tlsTruststorePasswordConfigured ? '__PRESERVE_SECRET__' : undefined);
    const tsType = String(draft.tlsTruststoreType || '').trim();
    if (ts) targetPayload.tlsTruststore = ts;
    if (tsPwd) targetPayload.tlsTruststorePassword = tsPwd;
    if (tsType) targetPayload.tlsTruststoreType = tsType;
    const targetProtocols = parseCsvList(draft.tlsProtocols);
    if (targetProtocols.length) targetPayload.tlsProtocols = targetProtocols;
    const targetCiphers = parseCsvList(draft.tlsCiphers);
    if (targetCiphers.length) targetPayload.tlsCiphers = targetCiphers;
  }
  return targetPayload;
}

function buildRoutePayload() {
  syncSelectedTargetFromDom();
  const proxyConfig = getState('proxyConfig');
  const listenerTransport = document.getElementById('rm-listener-transport').value;
  const targetsPayload = routeModalTargets.map(buildTargetPayloadFromDraft);
  const activeTargetPayload = targetsPayload.find(t => t.id === routeModalActiveTargetId) || targetsPayload[0];
  const payload = {
    id: document.getElementById('rm-id').value.trim(),
    listener: {
      host: document.getElementById('rm-listener-host').value.trim() || '127.0.0.1',
      port: parseInt(document.getElementById('rm-listener-port').value, 10),
      transport: listenerTransport
    },
    activeTargetId: activeTargetPayload.id,
    target: activeTargetPayload,
    targets: targetsPayload,
    requestDelayMs: Math.max(0, parseInt(document.getElementById('rm-request-delay').value, 10) || 0),
    responseDelayMs: Math.max(0, parseInt(document.getElementById('rm-response-delay').value, 10) || 0),
    interceptMethod: document.getElementById('rm-intercept-method').value.trim().toUpperCase() || null,
    interceptPathContains: document.getElementById('rm-intercept-path').value.trim() || null,
    mockRules: collectMockRules()
  };
  if (listenerTransport === 'TLS') {
    if (tlsCredentialModes.listener === 'pem') {
      const cert = tlsFieldVal('rm-listener-tls-cert');
      const key = tlsFieldVal('rm-listener-tls-key');
      if (cert) payload.listener.tlsCert = cert;
      if (key) payload.listener.tlsKey = key;
    } else if (tlsCredentialModes.listener === 'keystore') {
      const ks = tlsFieldVal('rm-listener-tls-keystore');
      const ksPwd = secretFieldVal('rm-listener-tls-keystore-pwd', !!(proxyConfig && (proxyConfig.routes || []).find(r => r.id === routeModalEditId)?.listener?.tlsKeystorePasswordConfigured));
      const ksType = tlsFieldVal('rm-listener-tls-keystore-type');
      if (ks) payload.listener.tlsKeystore = ks;
      if (ksPwd) payload.listener.tlsKeystorePassword = ksPwd;
      if (ksType) payload.listener.tlsKeystoreType = ksType;
    }
    const ts = tlsFieldVal('rm-listener-tls-truststore');
    const tsPwd = secretFieldVal('rm-listener-tls-truststore-pwd', !!(proxyConfig && (proxyConfig.routes || []).find(r => r.id === routeModalEditId)?.listener?.tlsTruststorePasswordConfigured));
    const tsType = tlsFieldVal('rm-listener-tls-truststore-type');
    if (ts) payload.listener.tlsTruststore = ts;
    if (tsPwd) payload.listener.tlsTruststorePassword = tsPwd;
    if (tsType) payload.listener.tlsTruststoreType = tsType;
    payload.listener.clientAuth = document.getElementById('rm-listener-client-auth').value;
    const listenerProtocols = parseCsvList(document.getElementById('rm-listener-tls-protocols').value);
    if (listenerProtocols.length) payload.listener.tlsProtocols = listenerProtocols;
    const listenerCiphers = parseCsvList(document.getElementById('rm-listener-tls-ciphers').value);
    if (listenerCiphers.length) payload.listener.tlsCiphers = listenerCiphers;
    if (tlsCredentialModes['listener-replay'] === 'pem') {
      const replayCert = tlsFieldVal('rm-listener-replay-tls-cert');
      const replayKey = tlsFieldVal('rm-listener-replay-tls-key');
      if (replayCert || replayKey) {
        const replayIdentity = {};
        if (replayCert) replayIdentity.tlsCert = replayCert;
        if (replayKey) replayIdentity.tlsKey = replayKey;
        payload.listener.replayIdentity = replayIdentity;
      }
    } else if (tlsCredentialModes['listener-replay'] === 'keystore') {
      const replayKs = tlsFieldVal('rm-listener-replay-tls-keystore');
      const replayKsPwd = secretFieldVal('rm-listener-replay-tls-keystore-pwd',
          !!(proxyConfig && (proxyConfig.routes || []).find(r => r.id === routeModalEditId)?.listener?.replayIdentity?.tlsKeystorePasswordConfigured));
      const replayKsType = tlsFieldVal('rm-listener-replay-tls-keystore-type');
      if (replayKs || replayKsPwd) {
        const replayIdentity = {};
        if (replayKs) replayIdentity.tlsKeystore = replayKs;
        if (replayKsPwd) replayIdentity.tlsKeystorePassword = replayKsPwd;
        if (replayKsType) replayIdentity.tlsKeystoreType = replayKsType;
        payload.listener.replayIdentity = replayIdentity;
      }
    }
  }
  return payload;
}

function showRouteModalError(msg) {
  const el = document.getElementById('route-modal-error');
  el.textContent = msg;
  el.style.display = 'block';
}

const ROUTE_MODAL_REQUIRED_TEXT_FIELDS = {
  'rm-id': 'Route ID is required.',
  'rm-listener-host': 'Listener host is required.',
  'rm-target-host': 'Target host is required.'
};
const ROUTE_MODAL_PORT_FIELDS = new Set(['rm-listener-port', 'rm-target-port']);

function validateRouteModalFieldOnBlur(id) {
  const field = document.getElementById(id);
  if (!field) return;
  if (ROUTE_MODAL_PORT_FIELDS.has(id)) {
    const value = Number(field.value);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      setFieldInvalid(field, 'Use a port from 1 to 65535.');
    } else {
      clearFieldInvalid(field);
    }
    return;
  }
  const message = ROUTE_MODAL_REQUIRED_TEXT_FIELDS[id];
  if (!message) return;
  if (!String(field.value || '').trim()) {
    setFieldInvalid(field, message);
  } else {
    clearFieldInvalid(field);
  }
}

function validateRouteForm(payload) {
  clearRouteModalErrors();
  const errors = [];
  function requireField(id, message) {
    const field = document.getElementById(id);
    if (!String(field.value || '').trim()) {
      setFieldInvalid(field, message);
      errors.push(field);
    }
  }
  function requirePort(id, message) {
    const field = document.getElementById(id);
    const value = Number(field.value);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      setFieldInvalid(field, message);
      errors.push(field);
    }
  }

  requireField('rm-id', 'Route ID is required.');
  requireField('rm-listener-host', 'Listener host is required.');
  requirePort('rm-listener-port', 'Use a port from 1 to 65535.');

  const targetsToValidate = Array.isArray(payload.targets) && payload.targets.length
    ? payload.targets
    : (payload.target ? [payload.target] : []);
  if (!targetsToValidate.length) {
    showRouteModalError('At least one target host is required');
    return false;
  }

  const seenIds = new Set();
  const seenNames = new Set();
  let duplicateTargetError = null;
  for (const target of targetsToValidate) {
    const idKey = String(target.id || '').trim();
    const nameKey = String(target.name || '').trim().toLowerCase();
    if (seenIds.has(idKey) || (nameKey && seenNames.has(nameKey))) {
      duplicateTargetError = target.id;
      break;
    }
    seenIds.add(idKey);
    if (nameKey) seenNames.add(nameKey);
  }
  if (duplicateTargetError) {
    selectRouteTarget(duplicateTargetError);
    const nameField = document.getElementById('rm-target-name');
    if (nameField) {
      setFieldInvalid(nameField, 'Duplicate target name or ID');
      revealFieldTab(nameField);
      nameField.focus();
    }
    showRouteModalError('Duplicate target name or ID');
    return false;
  }

  for (const target of targetsToValidate) {
    const hostMissing = !String(target.host || '').trim();
    const portValue = Number(target.port);
    const portInvalid = !Number.isInteger(portValue) || portValue < 1 || portValue > 65535;
    const tlsPemMismatch = target.transport === 'TLS'
      && ((target.tlsCert && !target.tlsKey) || (!target.tlsCert && target.tlsKey));
    if (hostMissing || portInvalid || tlsPemMismatch) {
      if (target.id && target.id !== routeModalSelectedTargetId) {
        selectRouteTarget(target.id);
      }
      if (hostMissing) {
        const hostEl = document.getElementById('rm-target-host');
        setFieldInvalid(hostEl, 'Target host is required');
        errors.push(hostEl);
      }
      if (portInvalid) {
        const portEl = document.getElementById('rm-target-port');
        setFieldInvalid(portEl, 'Use a port from 1 to 65535.');
        errors.push(portEl);
      }
      if (tlsPemMismatch) {
        const missing = document.getElementById(target.tlsCert ? 'rm-target-tls-key' : 'rm-target-tls-cert');
        setFieldInvalid(missing, 'Certificate and private key must be provided together.');
        errors.push(missing);
      }
      break;
    }
  }

  if (payload.listener.transport === 'TLS') {
    if (tlsCredentialModes.listener === 'pem') {
      if (!payload.listener.tlsCert && !payload.listener.tlsKey) {
        setFieldInvalid(document.getElementById('rm-listener-tls-cert'), 'Provide certificate and private key files.');
        errors.push(document.getElementById('rm-listener-tls-cert'));
      } else if (!payload.listener.tlsCert || !payload.listener.tlsKey) {
        const missing = document.getElementById(payload.listener.tlsCert ? 'rm-listener-tls-key' : 'rm-listener-tls-cert');
        setFieldInvalid(missing, 'Certificate and private key must be provided together.');
        errors.push(missing);
      }
    } else if (tlsCredentialModes.listener === 'keystore' && !payload.listener.tlsKeystore) {
      setFieldInvalid(document.getElementById('rm-listener-tls-keystore'), 'Provide a keystore file.');
      errors.push(document.getElementById('rm-listener-tls-keystore'));
    }
    const replayCert = payload.listener.replayIdentity?.tlsCert;
    const replayKey = payload.listener.replayIdentity?.tlsKey;
    if ((replayCert && !replayKey) || (!replayCert && replayKey)) {
      const missing = document.getElementById(replayCert ? 'rm-listener-replay-tls-key' : 'rm-listener-replay-tls-cert');
      setFieldInvalid(missing, 'Certificate and private key must be provided together.');
      errors.push(missing);
    }
  }

  errors.push(...validateMockRuleCards());

  if (errors.length) {
    showRouteModalError('Review the highlighted fields before saving.');
    revealFieldTab(errors[0]);
    errors[0].focus();
    return false;
  }
  return true;
}

async function submitRouteForm() {
  clearRouteModalErrors();
  const payload = buildRoutePayload();
  if (!validateRouteForm(payload)) return;
  const saveBtn = document.getElementById('route-modal-save-btn');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving...';
  try {
    if (routeModalMode === 'add') {
      await fetchJson('/api/routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } else {
      await fetchJson('/api/routes/' + encodeURIComponent(routeModalEditId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    }
    closeRouteModal();
    await loadConfig();
    const activeSession = getState('activeSession');
    await renderApp({
      detail: Boolean(activeSession)
    });
    setStatus('success', routeModalMode === 'add' ? 'Route created.' : 'Route updated.');
  } catch (err) {
    showRouteModalError(err.message || 'Error saving route.');
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save';
  }
}

function showConfirmModalError(message) {
  const el = document.getElementById('confirm-modal-error');
  if (!el) return;
  el.textContent = message || '';
  el.style.display = message ? 'block' : 'none';
}

function showConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  iconName = '',
  onConfirm
} = {}) {
  confirmModalOpenerEl = document.activeElement;
  confirmModalAction = typeof onConfirm === 'function' ? onConfirm : null;
  showConfirmModalError('');
  document.getElementById('confirm-modal-title').textContent = title || 'Confirm action';
  document.getElementById('confirm-modal-message').textContent = message || '';
  const cancelBtn = document.getElementById('confirm-modal-cancel-btn');
  if (cancelBtn) cancelBtn.textContent = cancelLabel;
  const confirmBtn = document.getElementById('confirm-modal-confirm-btn');
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.classList.remove('danger', 'primary', 'secondary');
    const resolvedTone = tone === 'primary' ? 'primary' : tone === 'secondary' ? 'secondary' : 'danger';
    confirmBtn.classList.add(resolvedTone);
    if (typeof setButtonContent === 'function') {
      setButtonContent(confirmBtn, confirmLabel, iconName);
    } else {
      confirmBtn.textContent = confirmLabel;
    }
  }
  const modal = document.getElementById('confirm-modal');
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  setTimeout(() => cancelBtn?.focus(), 50);
}

async function runConfirmDialogAction() {
  const action = confirmModalAction;
  if (!action) {
    closeConfirmModal();
    return;
  }
  await action();
}

async function confirmDeleteRoute(routeId) {
  pendingDeleteRouteId = routeId;
  showConfirmDialog({
    title: 'Delete route',
    message: `Delete route "${routeId}"? This stops the listener immediately. Captured sessions remain available.`,
    confirmLabel: 'Delete route',
    cancelLabel: 'Cancel',
    tone: 'danger',
    iconName: 'trash',
    onConfirm: deleteConfirmedRoute
  });
}

function closeConfirmModal() {
  const modal = document.getElementById('confirm-modal');
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
  showConfirmModalError('');
  pendingDeleteRouteId = null;
  confirmModalAction = null;
  if (confirmModalOpenerEl && typeof confirmModalOpenerEl.focus === 'function') {
    confirmModalOpenerEl.focus();
    confirmModalOpenerEl = null;
  }
}

async function deleteConfirmedRoute() {
  const routeId = pendingDeleteRouteId;
  if (!routeId) return;
  showConfirmModalError('');
  const confirmBtn = document.getElementById('confirm-modal-confirm-btn');
  confirmBtn.disabled = true;
  if (typeof setButtonContent === 'function') {
    setButtonContent(confirmBtn, 'Deleting...', 'trash');
  } else {
    confirmBtn.textContent = 'Deleting...';
  }
  try {
    await fetchJson('/api/routes/' + encodeURIComponent(routeId), { method: 'DELETE' });
    closeConfirmModal();
    await loadConfig();
    const activeRoute = getState('activeRoute');
    if (activeRoute === routeId) {
      patchState({
        activeRoute: null,
        activeSession: null
      });
    }
    if (getState('activeRoute')) {
      await renderRouteSelectionState();
    } else {
      await renderApp({
        detail: true,
        detailEmptyMessage: 'Route deleted.'
      });
    }
    setStatus('success', 'Route "' + routeId + '" deleted.');
  } catch (err) {
    confirmBtn.disabled = false;
    if (typeof setButtonContent === 'function') {
      setButtonContent(confirmBtn, 'Delete route', 'trash');
    } else {
      confirmBtn.textContent = 'Delete route';
    }
    showConfirmModalError(err.message || 'Failed to delete route.');
  }
}
