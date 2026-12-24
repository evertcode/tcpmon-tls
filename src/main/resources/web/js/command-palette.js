let commandPaletteOpenerEl = null;
let shortcutsOpenerEl = null;

/**
 * Builds every command the palette can run for the given state.
 * The state is passed in so the list can be tested without a live page.
 */
function buildPaletteCommands(state = {}) {
  const routes = Array.isArray(state?.proxyConfig?.routes) ? state.proxyConfig.routes : [];
  const commands = [
    {
      id: 'go-overview',
      label: 'Go to Overview',
      hint: 'View',
      run: () => setActiveView('overview')
    },
    {
      id: 'go-routes',
      label: 'Go to Routes',
      hint: 'View',
      run: () => setActiveView('routes')
    },
    {
      id: 'add-route',
      label: 'Add route',
      hint: 'Route',
      run: () => openAddRouteModal()
    },
    {
      id: 'new-request',
      label: 'New request',
      hint: 'Request',
      run: () => openRequestBuilderModal()
    },
    {
      id: 'import-har',
      label: 'Import HAR',
      hint: 'Request',
      run: () => document.getElementById('har-import-file-input')?.click()
    },
    {
      id: 'export-sessions',
      label: 'Export sessions',
      hint: 'Sessions',
      run: () => exportSessions()
    },
    {
      id: 'import-sessions',
      label: 'Import sessions',
      hint: 'Sessions',
      run: () => openSessionImportPicker()
    },
    {
      id: 'toggle-live-capture',
      label: state.liveCapturePaused ? 'Resume capture' : 'Pause capture',
      hint: 'Capture',
      run: () => toggleLiveCapture()
    },
    {
      id: 'toggle-follow-newest',
      label: state.followNewest ? 'Stop following newest request' : 'Follow newest request',
      hint: 'Capture',
      run: () => setFollowNewest(!state.followNewest)
    },
    {
      id: 'compare-exchanges',
      label: 'Compare selected exchanges',
      hint: 'Request',
      run: () => openCompareModal()
    },
    {
      id: 'clear-filters',
      label: 'Clear filters',
      hint: 'Request',
      run: () => clearRequestFilters()
    },
    {
      id: 'toggle-theme',
      label: 'Toggle theme',
      hint: 'Appearance',
      run: () => {
        applyThemePreference(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
        renderConfigButton();
      }
    }
  ];
  commands.push(...buildRequestPaletteCommands(state));
  for (const route of routes) {
    commands.push({
      id: 'open-route:' + route.id,
      label: 'Open route: ' + route.id,
      hint: 'Route',
      run: async () => {
        await setActiveView('routes');
        selectRoute(route.id);
      }
    });
  }
  for (const route of routes) {
    commands.push({
      id: 'toggle-intercept:' + route.id,
      label: 'Toggle intercept: ' + route.id,
      hint: route.interceptEnabled ? 'Intercepting' : 'Intercept',
      run: () => toggleRouteIntercept(route.id, !route.interceptEnabled)
    });
  }
  for (const route of routes) {
    if (!Array.isArray(route.targets) || route.targets.length <= 1) continue;
    const activeTargetId = route.activeTargetId || route.target?.id || route.targets[0].id;
    for (const target of route.targets) {
      if (target.id === activeTargetId) continue;
      const targetLabel = typeof routeTargetShortLabel === 'function'
        ? routeTargetShortLabel(target)
        : (target.name || `${target.host}:${target.port}`);
      commands.push({
        id: 'switch-target:' + route.id + ':' + target.id,
        label: `Switch target: ${route.id} -> ${targetLabel}`,
        hint: 'Target',
        run: () => switchRouteActiveTarget(route.id, target.id)
      });
    }
  }
  return commands;
}

/** Actions on the selected request, and a shortcut to the request the proxy is holding. */
function buildRequestPaletteCommands(state = {}) {
  const commands = [];
  const pendingIds = Array.isArray(state.activePendingIds) ? state.activePendingIds : [];
  const sessions = Array.isArray(state.allSessions) ? state.allSessions : [];
  const routeSessions = sessions.filter(session => (session.routeId || 'default') === state.activeRoute);
  if (state.activeSession) {
    if (pendingIds.length) {
      const pendingId = pendingIds[0];
      commands.push(
        { id: 'forward-pending', label: 'Forward pending request', hint: 'Pending', run: () => releasePending(pendingId) },
        { id: 'drop-pending', label: 'Drop pending request', hint: 'Pending', run: () => dropPending(pendingId) }
      );
    } else {
      const session = state.lastLoadedSession || {};
      commands.push({
        id: 'replay-via-proxy',
        label: 'Send via proxy',
        hint: 'Request',
        run: () => replayPayload(session.routeId, session.sessionId, Number(state.activeExchangeIndex || 0), 'listener')
      });
    }
    if (canFocusBodies(state)) {
      commands.push({
        id: 'toggle-body-focus',
        label: state.bodyFocusMode ? 'Exit focus' : 'Focus bodies',
        hint: 'F',
        run: () => toggleBodyFocusMode()
      });
    }
    commands.push({ id: 'copy-curl', label: 'Copy as cURL', hint: 'Request', run: () => copyCurlFromSession() });
    commands.push(...buildSelectedRowPaletteCommands(state));
  }
  if (findNewestPendingSession(routeSessions)) {
    commands.push({ id: 'go-to-pending', label: 'Go to pending request', hint: 'Pending', run: () => jumpToNewestPending() });
  }
  return commands;
}

/** Filters and focus moves for the selected row, mirroring its context menu (Shift+F10). */
function buildSelectedRowPaletteCommands(state = {}) {
  const rows = Array.isArray(state.requestRows) ? state.requestRows : [];
  const activeIndex = Number(state.activeExchangeIndex || 0);
  const row = rows.find(request =>
    request.sessionId === state.activeSession && Number(request.exchangeIndex || 0) === activeIndex);
  const commands = [
    { id: 'focus-inspector', label: 'Focus inspector', hint: 'Enter', run: () => focusInspector() },
    { id: 'next-request', label: 'Next request', hint: 'J', run: () => moveRequestRowSelection(1) },
    { id: 'previous-request', label: 'Previous request', hint: 'K', run: () => moveRequestRowSelection(-1) }
  ];
  if (!row) return commands;
  const host = hostFromAddress(row.targetAddress);
  const status = String(row.responseStatusCode || '');
  const method = String(row.requestMethod || '');
  if (host) commands.push({ id: 'filter-host', label: `Filter by host ${host}`, hint: 'Filter', run: () => applyRequestFilterFromRow('host', host) });
  if (status) commands.push({ id: 'filter-status', label: `Filter by status ${status}`, hint: 'Filter', run: () => applyRequestFilterFromRow('status', status) });
  if (method) commands.push({ id: 'filter-method', label: `Filter by method ${method}`, hint: 'Filter', run: () => applyRequestFilterFromRow('method', method) });
  return commands;
}

function filterPaletteCommands(commands, query) {
  const list = Array.isArray(commands) ? commands : [];
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return list;
  return list.filter(command => String(command.label || '').toLowerCase().includes(needle));
}

function renderPaletteResults() {
  const list = document.getElementById('command-palette-list');
  const input = document.getElementById('command-palette-input');
  if (!list) return;
  const commands = filterPaletteCommands(buildPaletteCommands(window.uiState), input ? input.value : '');
  if (!commands.length) {
    list.replaceChildren(buildEmptyState('No matching command'));
    setPaletteActiveDescendant(input, null);
    return;
  }
  const items = commands.map((command, index) => {
    const item = document.createElement('button');
    item.className = 'palette-item' + (index === 0 ? ' is-active' : '');
    item.type = 'button';
    item.id = `palette-option-${index}`;
    item.tabIndex = -1;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === 0));
    item.dataset.action = 'run-palette-command';
    item.dataset.commandId = command.id;

    const label = document.createElement('span');
    label.className = 'palette-item-label';
    label.textContent = command.label;
    item.appendChild(label);

    if (command.hint) {
      const hint = document.createElement('span');
      hint.className = 'palette-item-hint';
      hint.textContent = command.hint;
      item.appendChild(hint);
    }
    return item;
  });
  list.replaceChildren(...items);
  setPaletteActiveDescendant(input, items[0].id);
}

/** Focus stays in the search input; the active option is announced through aria-activedescendant. */
function setPaletteActiveDescendant(input, optionId) {
  if (!input) return;
  if (optionId) {
    input.setAttribute('aria-activedescendant', optionId);
  } else if (typeof input.removeAttribute === 'function') {
    input.removeAttribute('aria-activedescendant');
  } else {
    input.setAttribute('aria-activedescendant', '');
  }
}

function runPaletteCommand(commandId) {
  const command = buildPaletteCommands(window.uiState).find(entry => entry.id === commandId);
  closeCommandPalette();
  if (command) command.run();
}

function openCommandPalette() {
  const modal = document.getElementById('command-palette');
  if (!modal) return;
  commandPaletteOpenerEl = document.activeElement;
  setState('paletteOpen', true);
  modal.style.display = 'flex';
  modal.setAttribute('aria-hidden', 'false');
  const input = document.getElementById('command-palette-input');
  if (input) {
    input.value = '';
    input.focus();
  }
  renderPaletteResults();
}

function closeCommandPalette() {
  const modal = document.getElementById('command-palette');
  if (!modal) return;
  setState('paletteOpen', false);
  const opener = commandPaletteOpenerEl;
  commandPaletteOpenerEl = null;
  // Move the focus out before the dialog becomes aria-hidden. A focused element
  // inside an aria-hidden ancestor is hidden from assistive technology.
  restoreFocusOutOf(modal, opener);
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
}

function restoreFocusOutOf(modal, opener) {
  const active = document.activeElement;
  if (active && modal.contains(active) && typeof active.blur === 'function') {
    active.blur();
  }
  if (opener && opener !== document.body && typeof opener.focus === 'function') {
    opener.focus();
  }
}

function movePaletteSelection(step) {
  const list = document.getElementById('command-palette-list');
  if (!list) return;
  const items = [...list.querySelectorAll('.palette-item')];
  if (!items.length) return;
  const currentIndex = items.findIndex(item => item.classList.contains('is-active'));
  const nextIndex = (currentIndex + step + items.length) % items.length;
  items.forEach(item => {
    item.classList.remove('is-active');
    item.setAttribute('aria-selected', 'false');
  });
  items[nextIndex].classList.add('is-active');
  items[nextIndex].setAttribute('aria-selected', 'true');
  setPaletteActiveDescendant(document.getElementById('command-palette-input'), items[nextIndex].id);
  if (typeof items[nextIndex].scrollIntoView === 'function') {
    items[nextIndex].scrollIntoView({ block: 'nearest' });
  }
}

function runActivePaletteCommand() {
  const active = document.querySelector('#command-palette-list .palette-item.is-active');
  if (active) runPaletteCommand(active.dataset.commandId);
}

function openShortcutsDialog() {
  const modal = document.getElementById('shortcuts-modal');
  if (!modal) return;
  shortcutsOpenerEl = document.activeElement;
  modal.style.display = 'flex';
  modal.setAttribute('aria-hidden', 'false');
  document.getElementById('shortcuts-modal-close-btn')?.focus();
}

function closeShortcutsDialog() {
  const modal = document.getElementById('shortcuts-modal');
  if (!modal) return;
  const opener = shortcutsOpenerEl;
  shortcutsOpenerEl = null;
  restoreFocusOutOf(modal, opener);
  modal.style.display = 'none';
  modal.setAttribute('aria-hidden', 'true');
}
