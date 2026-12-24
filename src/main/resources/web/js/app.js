function clearBannerTimer() {
  const timer = getState('statusMessageDismissTimer');
  if (timer) {
    clearTimeout(timer);
    setState('statusMessageDismissTimer', null);
  }
}

function renderBanner() {
  const el = document.getElementById('status-banner');
  const streamMessage = getState('streamMessage');
  const statusMessage = getState('statusMessage');
  const fragments = [];
  if (streamMessage) {
    const banner = document.createElement('div');
    banner.className = `banner ${streamMessage.type}`;
    const textEl = document.createElement('span');
    textEl.className = 'banner-text';
    textEl.textContent = streamMessage.text;
    banner.appendChild(textEl);
    if (streamMessage.retryAction) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'utility';
      retryBtn.dataset.action = 'resync-view';
      retryBtn.textContent = 'Retry';
      banner.appendChild(retryBtn);
    }
    fragments.push(banner);
  }
  if (statusMessage) {
    fragments.push(buildStatusBanner(statusMessage, () => {
      clearBannerTimer();
      setState('statusMessage', null);
      renderBanner();
    }));
  }
  if (!fragments.length) {
    el.replaceChildren();
    return;
  }
  el.replaceChildren(...fragments);
}

function closeOpenPayloadMenus(exceptEl = null) {
  document.querySelectorAll('details.payload-actions-menu[open]').forEach(menu => {
    if (menu !== exceptEl) {
      menu.removeAttribute('open');
      menu.open = false;
    }
  });
}

async function resyncCurrentView() {
  setState('streamMessage', null);
  renderBanner();
  if (getState('activeView') === 'overview') {
    await loadOverview();
    return;
  }
  await refreshSessionsView(false, true);
}

function applyActiveView() {
  const view = getState('activeView');
  const overview = document.getElementById('overview');
  const layout = document.getElementById('app-layout');
  if (overview) overview.hidden = view !== 'overview';
  if (layout) layout.hidden = view === 'overview';
}

function setActiveView(view) {
  const next = view === 'overview' ? 'overview' : 'routes';
  if (getState('activeView') === next) return Promise.resolve();
  setState('activeView', next);
  syncBodyFocusMode();
  applyActiveView();
  renderConfigButton();
  updateTopbarSubtitle();
  if (next === 'overview') {
    return loadOverview();
  }
  return renderApp();
}

function renderApp(options = {}) {
  const activeSession = getState('activeSession');
  const settings = {
    banner: true,
    list: true,
    subtitle: true,
    detail: true,
    detailEmptyMessage: 'No requests for the selected route.',
    ...options
  };
  applyActiveView();
  if (settings.banner) {
    renderBanner();
  }
  if (getState('activeView') === 'overview') {
    return Promise.resolve();
  }
  if (settings.list) {
    renderRouteList();
    renderRouteHeader();
    renderRequestTable();
  }
  if (settings.subtitle) {
    updateTopbarSubtitle();
  }
  if (!settings.detail) {
    return Promise.resolve();
  }
  if (activeSession) {
    return loadSessionDetails(activeSession);
  }
  const hasFilters = Boolean(
    getState('requestSearchValue') ||
    getState('requestMethodFilterValue') ||
    getState('requestStatusCodeFilterValue') ||
    getState('requestFailedOnly') ||
    isTimeRangeActive()
  );
  const workspaceShowsEmptyState = !requestRowsForActiveRoute().length && !hasFilters;
  renderDetailEmpty(workspaceShowsEmptyState ? '' : settings.detailEmptyMessage);
  return Promise.resolve();
}

function renderListSection() {
  return renderApp({ detail: false });
}

function renderSelectedSessionDetail() {
  return renderApp({
    banner: false,
    list: false,
    subtitle: false,
    detail: true
  });
}

function renderRouteSelectionState() {
  return renderApp();
}

function parseBooleanAttr(value) {
  return String(value) === 'true';
}

function initializeStaticButtonIcons() {
  return hydrateStaticIcons(document);
}

const THEME_STORAGE_KEY = 'tcpmon-theme-preference';

function getStoredThemePreference() {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
  } catch (error) {
    return 'system';
  }
}

function getSystemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getEffectiveTheme(preference) {
  return preference === 'system' ? getSystemTheme() : preference;
}

function applyThemePreference(preference) {
  const safePreference = preference === 'light' || preference === 'dark' ? preference : 'system';
  document.documentElement.dataset.theme = getEffectiveTheme(safePreference);
  document.documentElement.dataset.themePreference = safePreference;
  setState('themePreference', safePreference);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safePreference);
  } catch (error) {
    // Ignore storage failures and keep using the in-memory value.
  }
}

function initializeTheme() {
  applyThemePreference(getStoredThemePreference());
  renderConfigButton();
  if (!window.matchMedia) return;
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const handleChange = () => {
    if (getState('themePreference') === 'system') {
      applyThemePreference('system');
      renderConfigButton();
    }
  };
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', handleChange);
  } else if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(handleChange);
  }
}

function bindUiEvents() {
  const addRouteBtn = document.getElementById('add-route-btn');
  if (addRouteBtn) addRouteBtn.addEventListener('click', () => openAddRouteModal());

  const newRequestBtn = document.getElementById('new-request-btn');
  if (newRequestBtn) newRequestBtn.addEventListener('click', () => openRequestBuilderModal());

  const routeSearch = document.getElementById('route-search');
  if (routeSearch) routeSearch.addEventListener('input', () => renderRouteList());

  const routesContainer = document.getElementById('routes');
  if (routesContainer) {
    routesContainer.addEventListener('dragstart', handleRouteDragStart);
    routesContainer.addEventListener('dragover', handleRouteDragOver);
    routesContainer.addEventListener('drop', handleRouteDrop);
    routesContainer.addEventListener('dragend', handleRouteDragEnd);
  }

  const commandPalette = document.getElementById('command-palette');
  if (commandPalette) {
    commandPalette.addEventListener('click', event => {
      if (event.target === commandPalette) closeCommandPalette();
    });
  }

  const shortcutsModal = document.getElementById('shortcuts-modal');
  if (shortcutsModal) {
    shortcutsModal.addEventListener('click', event => {
      if (event.target === shortcutsModal) closeShortcutsDialog();
    });
  }

  const shortcutsCloseBtn = document.getElementById('shortcuts-modal-close-btn');
  if (shortcutsCloseBtn) shortcutsCloseBtn.addEventListener('click', () => closeShortcutsDialog());

  const routeSwitcher = document.getElementById('route-switcher');
  if (routeSwitcher) {
    routeSwitcher.addEventListener('change', () => {
      if (routeSwitcher.value) selectRoute(routeSwitcher.value);
    });
  }

  const routeModal = document.getElementById('route-modal');
  if (routeModal) {
    routeModal.addEventListener('click', event => {
      if (event.target === routeModal) {
        requestCloseRouteModal();
      }
    });
  }

  const routeModalCloseBtn = document.getElementById('route-modal-close-btn');
  if (routeModalCloseBtn) routeModalCloseBtn.addEventListener('click', () => requestCloseRouteModal());

  const routeModalCancelBtn = document.getElementById('route-modal-cancel-btn');
  if (routeModalCancelBtn) routeModalCancelBtn.addEventListener('click', () => requestCloseRouteModal());

  const routeModalForm = document.getElementById('route-modal-form');
  if (routeModalForm) {
    routeModalForm.addEventListener('submit', event => {
      event.preventDefault();
      submitRouteForm();
    });
  }

  const confirmModal = document.getElementById('confirm-modal');
  if (confirmModal) {
    confirmModal.addEventListener('click', event => {
      if (event.target === confirmModal) {
        closeConfirmModal();
      }
    });
  }

  const requestTable = document.getElementById('request-table');
  if (requestTable) {
    requestTable.addEventListener('focusin', event => {
      const row = event.target?.closest?.('tr.session-entry');
      if (row && typeof updateRequestTableRovingTabIndex === 'function') {
        updateRequestTableRovingTabIndex(row, requestTable);
      }
    });
  }

  const confirmModalCloseBtn = document.getElementById('confirm-modal-close-btn');
  if (confirmModalCloseBtn) confirmModalCloseBtn.addEventListener('click', () => closeConfirmModal());

  const confirmModalCancelBtn = document.getElementById('confirm-modal-cancel-btn');
  if (confirmModalCancelBtn) confirmModalCancelBtn.addEventListener('click', () => closeConfirmModal());

  const authTokenModal = document.getElementById('auth-token-modal');
  if (authTokenModal) {
    authTokenModal.addEventListener('click', event => {
      if (event.target === authTokenModal) {
        cancelAuthTokenModal();
      }
    });
  }
  const authTokenCloseBtn = document.getElementById('auth-token-close-btn');
  if (authTokenCloseBtn) authTokenCloseBtn.addEventListener('click', () => cancelAuthTokenModal());
  const authTokenCancelBtn = document.getElementById('auth-token-cancel-btn');
  if (authTokenCancelBtn) authTokenCancelBtn.addEventListener('click', () => cancelAuthTokenModal());
  const authTokenForm = document.getElementById('auth-token-form');
  if (authTokenForm) {
    authTokenForm.addEventListener('submit', event => {
      event.preventDefault();
      submitAuthTokenModal();
    });
  }
  const authTokenInput = document.getElementById('auth-token-input');
  if (authTokenInput) {
    authTokenInput.addEventListener('input', () => {
      if (authTokenInput.getAttribute('aria-invalid') === 'true') {
        clearFieldInvalid(authTokenInput);
      }
      if (typeof showAuthTokenModalError === 'function') showAuthTokenModalError('');
    });
  }

  const bodyViewModal = document.getElementById('body-view-modal');
  if (bodyViewModal) {
    bodyViewModal.addEventListener('click', event => {
      if (event.target === bodyViewModal) {
        closeBodyViewModal();
      }
    });
  }

  const bodyViewModalCloseBtn = document.getElementById('body-view-modal-close-btn');
  if (bodyViewModalCloseBtn) bodyViewModalCloseBtn.addEventListener('click', () => closeBodyViewModal());

  const compareModal = document.getElementById('compare-modal');
  if (compareModal) {
    compareModal.addEventListener('click', event => {
      if (event.target === compareModal) {
        closeCompareModal();
      }
    });
  }
  document.getElementById('compare-modal-close-btn')?.addEventListener('click', () => closeCompareModal());

  const replayEditModal = document.getElementById('replay-edit-modal');
  if (replayEditModal) {
    replayEditModal.addEventListener('click', event => {
      if (event.target === replayEditModal) {
        requestCloseReplayEditModal();
      }
    });
    replayEditModal.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        submitReplayEdit('listener');
      }
    });
  }

  const replayEditForm = document.getElementById('replay-edit-form');
  if (replayEditForm) {
    replayEditForm.addEventListener('submit', event => {
      event.preventDefault();
      submitReplayEdit('listener');
    });
  }

  const replayEditModalCloseBtn = document.getElementById('replay-edit-modal-close-btn');
  if (replayEditModalCloseBtn) replayEditModalCloseBtn.addEventListener('click', () => requestCloseReplayEditModal());

  const replayEditCancelBtn = document.getElementById('replay-edit-cancel-btn');
  if (replayEditCancelBtn) replayEditCancelBtn.addEventListener('click', () => requestCloseReplayEditModal());

  const requestBuilderModal = document.getElementById('request-builder-modal');
  if (requestBuilderModal) {
    requestBuilderModal.addEventListener('click', event => {
      if (event.target === requestBuilderModal) {
        requestCloseRequestBuilderModal();
      }
    });
    requestBuilderModal.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        submitRequestBuilder('listener');
      }
    });
  }

  const requestBuilderForm = document.getElementById('request-builder-form');
  if (requestBuilderForm) {
    requestBuilderForm.addEventListener('submit', event => {
      event.preventDefault();
      submitRequestBuilder('listener');
    });
  }

  const requestBuilderModalCloseBtn = document.getElementById('request-builder-modal-close-btn');
  if (requestBuilderModalCloseBtn) requestBuilderModalCloseBtn.addEventListener('click', () => requestCloseRequestBuilderModal());

  const requestBuilderCancelBtn = document.getElementById('request-builder-cancel-btn');
  if (requestBuilderCancelBtn) requestBuilderCancelBtn.addEventListener('click', () => requestCloseRequestBuilderModal());

  for (const fieldId of ['replay-edit-method', 'replay-edit-path', 'rb-method', 'rb-path']) {
    const field = document.getElementById(fieldId);
    if (field) {
      field.addEventListener('input', () => {
        if (field.getAttribute('aria-invalid') === 'true') {
          clearFieldInvalid(field);
        }
      });
    }
  }

  const importHarBtn = document.getElementById('import-har-btn');
  if (importHarBtn) importHarBtn.addEventListener('click', () => openHarImportPicker());

  const exportSessionsBtn = document.getElementById('export-sessions-btn');
  if (exportSessionsBtn) exportSessionsBtn.addEventListener('click', () => exportSessions());

  const importSessionsBtn = document.getElementById('import-sessions-btn');
  if (importSessionsBtn) importSessionsBtn.addEventListener('click', () => openSessionImportPicker());

  const sessionImportFileInput = document.getElementById('session-import-file-input');
  if (sessionImportFileInput) sessionImportFileInput.addEventListener('change', event => handleSessionImportFileSelected(event));

  const harImportFileInput = document.getElementById('har-import-file-input');
  if (harImportFileInput) harImportFileInput.addEventListener('change', event => handleHarFileSelected(event));

  const harImportModal = document.getElementById('har-import-modal');
  if (harImportModal) {
    harImportModal.addEventListener('click', event => {
      if (event.target === harImportModal) {
        closeHarImportModal();
      }
    });
  }

  const harImportModalCloseBtn = document.getElementById('har-import-modal-close-btn');
  if (harImportModalCloseBtn) harImportModalCloseBtn.addEventListener('click', () => closeHarImportModal());

  const harImportCancelBtn = document.getElementById('har-import-cancel-btn');
  if (harImportCancelBtn) harImportCancelBtn.addEventListener('click', () => closeHarImportModal());

  const listenerTransport = document.getElementById('rm-listener-transport');
  if (listenerTransport) listenerTransport.addEventListener('change', event => toggleListenerTls(event.target.value));

  const targetTransport = document.getElementById('rm-target-transport');
  if (targetTransport) targetTransport.addEventListener('change', event => toggleTargetTls(event.target.value));

  const addMockRuleBtn = document.getElementById('rm-mock-add-rule-btn');
  if (addMockRuleBtn) addMockRuleBtn.addEventListener('click', () => addMockRule());

  const routeModalTabs = document.getElementById('route-modal') && document.getElementById('route-modal').querySelectorAll('.modal-tab');
  if (routeModalTabs) {
    routeModalTabs.forEach((tabBtn, index) => {
      tabBtn.addEventListener('click', () => switchRouteModalTab(ROUTE_MODAL_TABS[index]));
      tabBtn.addEventListener('keydown', event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const delta = event.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = (index + delta + ROUTE_MODAL_TABS.length) % ROUTE_MODAL_TABS.length;
        switchRouteModalTab(ROUTE_MODAL_TABS[nextIndex]);
        document.getElementById(`route-modal-tab-btn-${ROUTE_MODAL_TABS[nextIndex]}`).focus();
      });
    });
  }

  for (const fieldId of [
    'rm-listener-tls-cert', 'rm-listener-tls-key', 'rm-listener-tls-keystore',
    'rm-listener-replay-tls-cert', 'rm-listener-replay-tls-key', 'rm-listener-replay-tls-keystore',
    'rm-target-tls-cert', 'rm-target-tls-key', 'rm-target-tls-keystore'
  ]) {
    const field = document.getElementById(fieldId);
    if (field) {
      field.addEventListener('input', () => {
        if (field.getAttribute('aria-invalid') === 'true') {
          clearFieldInvalid(field);
        }
      });
    }
  }

  const targetInsecure = document.getElementById('rm-target-insecure');
  if (targetInsecure) targetInsecure.addEventListener('change', syncTargetTrustFlags);

  for (const protocolFieldId of ['rm-listener-tls-protocols', 'rm-target-tls-protocols']) {
    const protocolField = document.getElementById(protocolFieldId);
    if (protocolField) {
      protocolField.addEventListener('input', () => syncTlsProtocolChips(protocolFieldId));
    }
  }

  for (const fieldId of ['rm-id', 'rm-listener-host', 'rm-listener-port', 'rm-target-host', 'rm-target-port']) {
    const field = document.getElementById(fieldId);
    if (!field) continue;
    field.addEventListener('blur', () => validateRouteModalFieldOnBlur(fieldId));
    field.addEventListener('input', () => {
      if (field.getAttribute('aria-invalid') === 'true') {
        validateRouteModalFieldOnBlur(fieldId);
      }
    });
  }

  document.addEventListener('change', event => {
    if (event.target && event.target.id === 'theme-select') {
      applyThemePreference(event.target.value);
      renderConfigButton();
    }
    if (event.target && event.target.id === 'overview-window') {
      setOverviewWindow(event.target.value);
    }
  });

  for (const fieldId of [
    'rm-id',
    'rm-listener-host',
    'rm-listener-port',
    'rm-listener-transport',
    'rm-target-name',
    'rm-target-host',
    'rm-target-port',
    'rm-target-transport',
    'rm-intercept-method',
    'rm-intercept-path',
    'rm-request-delay',
    'rm-response-delay'
  ]) {
    const field = document.getElementById(fieldId);
    if (field && typeof updateRouteModalSummary === 'function') {
      field.addEventListener('input', () => {
        if (fieldId === 'rm-target-name' || fieldId === 'rm-target-host' || fieldId === 'rm-target-port' || fieldId === 'rm-target-transport') {
          if (typeof syncRouteModalTargetUi === 'function') syncRouteModalTargetUi();
        }
        updateRouteModalSummary();
      });
      field.addEventListener('change', () => {
        if (fieldId === 'rm-target-name' || fieldId === 'rm-target-host' || fieldId === 'rm-target-port' || fieldId === 'rm-target-transport') {
          if (typeof syncRouteModalTargetUi === 'function') syncRouteModalTargetUi();
        }
        updateRouteModalSummary();
      });
    }
  }

  document.addEventListener('click', async event => {
    const insideMenu = event.target.closest('details.payload-actions-menu');
    const clickedMenuItem = event.target.closest('.payload-menu-item');
    if (clickedMenuItem) {
      closeOpenPayloadMenus();
    } else if (!insideMenu) {
      closeOpenPayloadMenus();
    } else {
      closeOpenPayloadMenus(insideMenu);
    }
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const { action } = actionEl.dataset;
    switch (action) {
      case 'resync-view':
        await resyncCurrentView();
        break;
      case 'open-command-palette':
        openCommandPalette();
        break;
      case 'toggle-live-capture':
        await toggleLiveCapture();
        break;
      case 'resume-live-capture':
        await resumeLiveCapture();
        break;
      case 'clear-captured-requests':
        confirmClearCapturedRequests();
        break;
      case 'toggle-follow-newest':
        await setFollowNewest(!getState('followNewest'));
        break;
      case 'open-shortcuts-dialog':
        openShortcutsDialog();
        break;
      case 'cancel-edit-pending': {
        const editor = document.getElementById('editor');
        if (editor) {
          delete editor.dataset.pendingId;
          editor.replaceChildren();
        }
        break;
      }
      case 'show-view':
        setActiveView(actionEl.dataset.view);
        break;
      case 'sort-requests':
        toggleRequestSort(actionEl.dataset.sortKey);
        break;
      case 'run-palette-command':
        runPaletteCommand(actionEl.dataset.commandId);
        break;
      case 'refresh-overview':
        setState('overviewData', null);
        loadOverview();
        break;
      case 'open-route':
        await setActiveView('routes');
        selectRoute(actionEl.dataset.routeId);
        break;
      case 'open-slowest-path': {
        const targetRoute = actionEl.dataset.routeId;
        const targetPath = actionEl.dataset.requestPath || '';
        await setActiveView('routes');
        await selectRoute(targetRoute);
        if (targetPath) {
          setState('requestSearchValue', targetPath);
          const searchInput = document.getElementById('request-search');
          if (searchInput) searchInput.value = targetPath;
          await loadRequestsForRoute(targetRoute);
        }
        break;
      }
      case 'select-route':
        selectRoute(actionEl.dataset.routeId);
        break;
      case 'edit-route':
        event.stopPropagation();
        openEditRouteModal(actionEl.dataset.routeId);
        break;
      case 'duplicate-route':
        event.stopPropagation();
        openDuplicateRouteModal(actionEl.dataset.routeId);
        break;
      case 'delete-route':
        event.stopPropagation();
        await confirmDeleteRoute(actionEl.dataset.routeId);
        break;
      case 'confirm-dialog-action':
      case 'confirm-delete-route':
        event.stopPropagation();
        await runConfirmDialogAction();
        break;
      case 'export-har':
        await exportHar();
        break;
      case 'toggle-config-panel':
        toggleConfigPanel();
        break;
      case 'set-theme-light':
        applyThemePreference('light');
        renderConfigButton();
        break;
      case 'set-theme-system':
        applyThemePreference('system');
        renderConfigButton();
        break;
      case 'set-theme-dark':
        applyThemePreference('dark');
        renderConfigButton();
        break;
      case 'select-session':
        if (event.metaKey || event.ctrlKey) {
          toggleCompareSelection(compareItemFromRowElement(actionEl));
          renderRequestTable();
          break;
        }
        await selectRequestRowAndKeepFocus(actionEl);
        openInspectorDrawer();
        break;
      case 'close-inspector':
        closeInspectorDrawer();
        break;
      case 'select-inspector-tab':
        selectInspectorTab(actionEl.dataset.inspectorTab);
        break;
      case 'select-ws-frame':
        selectWebSocketFrame(actionEl.dataset.seq);
        break;
      case 'filter-ws-frames':
        setWebSocketFrameFilter(actionEl.dataset.filter);
        break;
      case 'load-more-ws-frames':
        await loadWebSocketFrames(getState('webSocketFrames').sessionId);
        break;
      case 'open-compare-modal':
        await openCompareModal();
        break;
      case 'compare-tab':
        selectCompareTab(actionEl.dataset.compareTab);
        break;
      case 'change-request-page':
        await changeRequestPage(Number(actionEl.dataset.delta || 0));
        break;
      case 'copy-current-body':
        await copyCurrentBody(parseBooleanAttr(actionEl.dataset.isRequest), actionEl);
        break;
      case 'expand-body-view':
        await openBodyViewModal(parseBooleanAttr(actionEl.dataset.isRequest));
        break;
      case 'edit-and-resend':
        await openReplayEditModal();
        break;
      case 'submit-replay-edit':
        if (actionEl.type === 'submit') break;
        await submitReplayEdit(actionEl.dataset.destination);
        break;
      case 'submit-request-builder':
        if (actionEl.type === 'submit') break;
        await submitRequestBuilder(actionEl.dataset.destination);
        break;
      case 'select-har-entry':
        selectHarEntry(Number(actionEl.dataset.entryIndex));
        break;
      case 'save-session-notes':
        await saveSessionNotes();
        break;
      case 'toggle-body-focus':
        toggleBodyFocusMode();
        break;
      case 'toggle-session-notes':
        setState('notesOpen', !getState('notesOpen'));
        renderRouteHeader();
        if (getState('notesOpen')) {
          document.getElementById('session-notes-input')?.focus();
        } else {
          document.querySelector('#exchange-header [data-action="toggle-session-notes"]')?.focus();
        }
        break;
      case 'release-pending':
        await releasePending(actionEl.dataset.pendingId);
        break;
      case 'drop-pending':
        await dropPending(actionEl.dataset.pendingId);
        break;
      case 'toggle-route-intercept':
        await toggleRouteIntercept(actionEl.dataset.routeId, actionEl.dataset.enabled !== 'true');
        break;
      case 'jump-to-pending':
        await jumpToNewestPending();
        break;
      case 'show-edit-pending':
        showEdit(
          actionEl.dataset.pendingId,
          JSON.parse(actionEl.dataset.decodedPayload || 'null'),
          actionEl.dataset.base64Value || ''
        );
        break;
      case 'toggle-diff-mode':
        toggleDiffMode();
        break;
      case 'select-exchange':
        await selectExchange(Number(actionEl.dataset.exchangeIndex || 0));
        break;
      case 'replay-payload':
        await replayPayload(
          actionEl.dataset.routeId,
          actionEl.dataset.sessionId || '',
          Number(actionEl.dataset.exchangeIndex || 0),
          actionEl.dataset.destination || 'listener'
        );
        break;
      case 'copy-curl-from-session':
        await copyCurlFromSession();
        break;
      case 'download-exchange':
        await downloadExchange(actionEl.dataset.format || 'json');
        break;
      case 'toggle-failed-filter':
        await toggleFailedFilter();
        break;
      case 'remove-filter-chip':
        await removeFilterChip(actionEl.dataset.filterKey);
        break;
      case 'clear-request-filters':
        await clearRequestFilters();
        break;
      case 'export-filtered-har':
        await exportFilteredHar();
        break;
      case 'toggle-routes-panel':
        toggleRoutesPanel();
        break;
      case 'open-add-route':
        openAddRouteModal();
        break;
      case 'open-request-builder':
        openRequestBuilderModal();
        break;
      case 'copy-current-headers':
        event.preventDefault();
        event.stopPropagation();
        copyCurrentHeaders(parseBooleanAttr(actionEl.dataset.isRequest), actionEl);
        break;
      case 'copy-header-value':
        copyHeaderValue(actionEl.dataset.headerValue || '', actionEl);
        break;
      case 'set-payload-layout':
        setPayloadLayout(actionEl.dataset.layout);
        break;
      case 'set-payload-side':
        setPayloadSide(actionEl.dataset.side);
        break;
      case 'submit-structured-http':
        await submitStructuredHttp(actionEl.dataset.pendingId);
        break;
      case 'submit-edited':
        await submitEdited(actionEl.dataset.pendingId);
        break;
      case 'add-header-row':
        addHeaderPairRow(actionEl.dataset.target);
        break;
      case 'format-body-field':
        formatBodyFieldInPlace(actionEl.dataset.target, actionEl.dataset.feedback || '');
        break;
      case 'set-tls-mode':
        setTlsCredentialMode(actionEl.dataset.tlsSection, actionEl.dataset.tlsMode);
        break;
      case 'toggle-tls-protocol':
        toggleTlsProtocolChip(actionEl.dataset.protocolTarget, actionEl.dataset.protocol);
        break;
      case 'add-route-target':
        addRouteTarget();
        break;
      case 'select-route-target':
        selectRouteTarget(actionEl.dataset.targetId);
        break;
      case 'set-active-route-target':
        setActiveRouteTarget(actionEl.dataset.targetId);
        break;
      case 'remove-route-target':
        removeRouteTarget(actionEl.dataset.targetId);
        break;
      case 'switch-route-target-btn':
        await switchRouteActiveTarget(actionEl.dataset.routeId, actionEl.dataset.targetId);
        break;
      case 'toggle-password':
        togglePasswordVisibility(actionEl);
        break;
      default:
        break;
    }
  });

  document.addEventListener('keydown', event => {
    const modal = getOpenModal();

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (getState('paletteOpen')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
      return;
    }

    if (getState('paletteOpen')) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        movePaletteSelection(1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        movePaletteSelection(-1);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        runActivePaletteCommand();
        return;
      }
    }

    if (isRowContextMenuOpen() && event.key === 'Escape') {
      event.preventDefault();
      closeRowContextMenu({ restoreFocus: true });
      return;
    }

    if (!modal && !getState('paletteOpen') && event.key !== 'Escape' && handleRequestListKey(event)) {
      return;
    }

    if (!modal && !isTextEntryTarget(event.target)) {
      if (event.key === '?') {
        event.preventDefault();
        openShortcutsDialog();
        return;
      }
      if (isLiveCaptureShortcut(event) && getState('activeView') !== 'overview') {
        event.preventDefault();
        toggleLiveCapture();
        return;
      }
      if (isBodyFocusShortcut(event) && getState('activeView') !== 'overview') {
        event.preventDefault();
        toggleBodyFocusMode();
        return;
      }
      if (event.key === '/') {
        const search = requestFilterShortcutTarget();
        if (search) {
          event.preventDefault();
          search.focus();
          return;
        }
      }
    }

    if (event.key === 'Escape') {
      if (modal) {
        if (modal.id === 'route-modal') {
          requestCloseRouteModal();
        } else if (modal.id === 'confirm-modal') {
          closeConfirmModal();
        } else if (modal.id === 'body-view-modal') {
          closeBodyViewModal();
        } else if (modal.id === 'compare-modal') {
          closeCompareModal();
        } else if (modal.id === 'replay-edit-modal') {
          requestCloseReplayEditModal();
        } else if (modal.id === 'request-builder-modal') {
          requestCloseRequestBuilderModal();
        } else if (modal.id === 'har-import-modal') {
          closeHarImportModal();
        } else if (modal.id === 'command-palette') {
          closeCommandPalette();
        } else if (modal.id === 'shortcuts-modal') {
          closeShortcutsDialog();
        } else if (modal.id === 'auth-token-modal') {
          cancelAuthTokenModal();
        }
      } else if (!handleBodyFocusEscape(event) && !closeInspectorDrawer() && !handleRequestListKey(event)) {
        closeOpenPayloadMenus();
      }
    }
    if (event.key === 'Tab' && modal) {
      trapModalFocus(event, modal);
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const el = event.target.closest('[data-action]:not(button):not(a)');
      if (el) {
        event.preventDefault();
        el.click();
      }
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !modal) {
      if (event.altKey) {
        const row = event.target.closest('.route-row');
        if (row) {
          event.preventDefault();
          moveRouteOrderByKeyboard(row.dataset.routeId, event.key === 'ArrowDown');
        }
      } else {
        moveListFocus(event, '.route-row-select');
      }
    }
  });

  document.addEventListener('contextmenu', event => {
    const row = event.target && event.target.closest ? event.target.closest('tr.session-entry') : null;
    if (!row) return;
    event.preventDefault();
    openRowContextMenu(row, { x: event.clientX, y: event.clientY });
  });
  document.addEventListener('mousedown', event => {
    if (isRowContextMenuOpen() && !event.target.closest('.row-context-menu')) closeRowContextMenu();
  });
  window.addEventListener('resize', () => closeRowContextMenu());
  // The menu is placed in the viewport, so any scroll would leave it pointing at the wrong row.
  document.addEventListener('scroll', event => {
    if (isRowContextMenuOpen() && !(event.target && event.target.closest && event.target.closest('.row-context-menu'))) {
      closeRowContextMenu();
    }
  }, true);

  document.addEventListener('input', event => {
    if (event.target.id === 'request-search') {
      debounceRequestSearch();
    }
    if (event.target.id === 'command-palette-input') {
      renderPaletteResults();
    }
  });

  document.addEventListener('change', event => {
    if (event.target && event.target.dataset && event.target.dataset.action === 'switch-route-target') {
      switchRouteActiveTarget(event.target.dataset.routeId, event.target.value);
      return;
    }
    if (event.target.id === 'request-route-scope') {
      setRequestScope(event.target.value);
      return;
    }
    if (event.target.id === 'request-density') {
      setTableDensity(event.target.value);
      return;
    }
    if (event.target.id === 'request-time-range') {
      selectRequestTimeRangePreset(event.target.value);
      resetRequestPageAndRender();
      return;
    }
    if (event.target.id === 'request-time-from' || event.target.id === 'request-time-to') {
      updateCustomTimeRange(
        document.getElementById('request-time-from')?.value,
        document.getElementById('request-time-to')?.value
      );
      resetRequestPageAndRender();
      return;
    }
    if (event.target.id === 'request-method-filter' || event.target.id === 'request-status-code-filter' || event.target.id === 'request-page-size') {
      resetRequestPageAndRender();
    }
  });

  document.addEventListener('toggle', event => {
    const detailsEl = event.target;
    if (!(detailsEl instanceof HTMLDetailsElement)) return;
    const action = detailsEl.dataset.action;
    if (detailsEl.classList.contains('table-options-menu')) {
      setState('tableOptionsOpen', detailsEl.open);
      return;
    }
    if (action === 'toggle-payload-headers') {
      setPayloadHeadersExpanded(detailsEl.dataset.title || '', detailsEl.open);
    }
  }, true);
}

/** The request filter is used far more often than the route search, so `/` goes there first. */
function requestFilterShortcutTarget() {
  const requestSearch = document.getElementById('request-search');
  if (requestSearch && getState('activeView') !== 'overview' && requestSearch.offsetParent !== null) {
    return requestSearch;
  }
  return document.getElementById('route-search');
}

function isTextEntryTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = String(target.tagName).toLowerCase();
  return tag === 'input' || tag === 'textarea' || target.isContentEditable === true;
}

function getOpenModal() {
  const open = [...document.querySelectorAll('.modal-overlay')]
    .filter(modal => modal.style.display !== 'none');
  return open.length ? open[open.length - 1] : null;
}

function setStatus(type, text) {
  clearBannerTimer();
  setState('statusMessage', { type, text });
  renderBanner();
  const delay = statusDismissDelay(type);
  if (delay > 0) {
    setState('statusMessageDismissTimer', setTimeout(() => {
      setState('statusMessageDismissTimer', null);
      setState('statusMessage', null);
      renderBanner();
    }, delay));
  }
}

function setConnectionStatus(status) {
  const dot = document.getElementById('connection-status');
  if (!dot) return;
  dot.className = `connection-dot${status ? ' ' + status : ''}`;
  const labels = { live: 'Connected — live updates active', offline: 'Disconnected — retrying…' };
  const label = labels[status] || 'Connecting…';
  dot.setAttribute('aria-label', label);
  dot.title = label;
}

async function connectEventStream() {
  const currentEventSource = getState('eventSource');
  if (currentEventSource) {
    currentEventSource.close();
  }
  setConnectionStatus('');
  try {
    await fetchJson('/api/config');
  } catch (error) {
    setConnectionStatus('offline');
    setState('streamMessage', { type: 'error', text: error.message });
    renderApp({ list: false, subtitle: false, detail: false });
    return;
  }
  const nextEventSource = new EventSource('/api/events');
  setState('eventSource', nextEventSource);
  nextEventSource.addEventListener('open', () => {
    setConnectionStatus('live');
    setState('streamMessage', null);
    renderApp({ list: false, subtitle: false, detail: false });
  });
  nextEventSource.addEventListener('error', () => {
    setConnectionStatus('offline');
    setState('streamMessage', { type: 'info', text: 'Live updates disconnected. Trying to reconnect...' });
    renderApp({ list: false, subtitle: false, detail: false });
    setTimeout(() => connectEventStream(), 1500);
  });
  nextEventSource.addEventListener('session-created', handleSessionChange);
  nextEventSource.addEventListener('session-updated', handleSessionChange);
  nextEventSource.addEventListener('session-closed', handleSessionChange);
  nextEventSource.addEventListener('pending-released', handleSessionChange);
  nextEventSource.addEventListener('pending-dropped', handleSessionChange);
  nextEventSource.addEventListener('sessions-pruned', handleSessionChange);
  nextEventSource.addEventListener('sessions-cleared', handleSessionChange);
  nextEventSource.addEventListener('sessions-imported', handleSessionChange);
  nextEventSource.addEventListener('ws-frame', event => {
    try {
      handleWebSocketFrameEvent(JSON.parse(event.data || '{}').sessionId);
    } catch (_) {
      // Ignore malformed events; the next frame or a manual refresh catches up.
    }
  });
}

async function handleSessionChange(event) {
  let payload;
  try {
    payload = JSON.parse(event.data || '{}');
  } catch (error) {
    return;
  }
  if (payload.type === 'sessions-cleared') {
    if (getState('activeView') === 'overview') scheduleOverviewRefresh();
    applySessionsCleared(payload);
    return;
  }
  if (getState('activeView') === 'overview') {
    scheduleOverviewRefresh();
    return;
  }
  noteLiveCaptureEvent(payload);
  if (payload.type === 'sessions-pruned' || payload.type === 'sessions-imported') {
    // Retention removed old sessions or an import added new ones: refresh lists.
    // The active session is never pruned while open.
    scheduleListRefresh();
    scheduleRequestTableRefresh();
    return;
  }
  const activeSession = getState('activeSession');
  const activeRoute = getState('activeRoute');
  const affectsActiveSession = Boolean(activeSession && payload.sessionId === activeSession);
  // With All routes in scope, every route's traffic belongs to the visible list.
  const affectsActiveRoute = Boolean(getState('searchAllRoutes') || (activeRoute && payload.routeId === activeRoute));
  if (payload.type === 'session-created' || payload.type === 'session-closed') {
    scheduleListRefresh();
    if (affectsActiveSession) {
      scheduleDetailRefresh();
    }
    return;
  }
  if (payload.type === 'pending-released' || payload.type === 'pending-dropped') {
    scheduleListRefresh();
    if (affectsActiveSession) {
      scheduleDetailRefresh();
    }
    return;
  }
  if (payload.reason === 'PAYLOAD') {
    if (affectsActiveSession) {
      scheduleDetailRefresh();
      scheduleRequestTableRefresh();
      return;
    }
    if (affectsActiveRoute) {
      scheduleRequestTableRefresh();
    }
    return;
  }
  if (affectsActiveSession) {
    scheduleDetailRefresh();
    scheduleListRefresh();
    return;
  }
  if (affectsActiveRoute) {
    scheduleListRefresh();
  }
}

function scheduleOverviewRefresh() {
  if (getState('scheduledOverviewRefreshTimer')) return;
  setState('scheduledOverviewRefreshTimer', setTimeout(() => {
    setState('scheduledOverviewRefreshTimer', null);
    if (getState('activeView') !== 'overview') return;
    loadOverview().catch(() => {
      // The error state is already rendered by loadOverview.
    });
  }, 2000));
}

function scheduleDetailRefresh() {
  setState('pendingDetailRefresh', true);
  if (getState('scheduledDetailRefreshTimer')) {
    return;
  }
  setState('scheduledDetailRefreshTimer', setTimeout(async () => {
    setState('scheduledDetailRefreshTimer', null);
    if (getState('detailRefreshInFlight')) {
      scheduleDetailRefresh();
      return;
    }
    const activeSession = getState('activeSession');
    if (!getState('pendingDetailRefresh') || !activeSession) {
      setState('pendingDetailRefresh', false);
      return;
    }
    patchState({
      pendingDetailRefresh: false,
      detailRefreshInFlight: true
    });
    try {
      await loadSessionDetails(activeSession);
    } catch (error) {
      setState('streamMessage', { type: 'error', text: 'Live update received, but refresh failed.', retryAction: true });
      renderBanner();
    } finally {
      setState('detailRefreshInFlight', false);
    }
    if (!getState('streamMessage')) {
      renderApp({ list: false, subtitle: false, detail: false });
    }
    if (getState('pendingDetailRefresh')) {
      scheduleDetailRefresh();
    }
  }, 150));
}

function scheduleListRefresh() {
  setState('pendingListRefresh', true);
  if (getState('scheduledListRefreshTimer')) {
    return;
  }
  setState('scheduledListRefreshTimer', setTimeout(async () => {
    setState('scheduledListRefreshTimer', null);
    if (getState('listRefreshInFlight')) {
      scheduleListRefresh();
      return;
    }
    if (!getState('pendingListRefresh')) {
      return;
    }
    patchState({
      pendingListRefresh: false,
      listRefreshInFlight: true
    });
    try {
      await refreshSessionsView(true, false, { keepRequestRows: isLiveCapturePaused() });
      await applyFollowNewest();
    } catch (error) {
      setState('streamMessage', { type: 'error', text: 'Live update received, but refresh failed.', retryAction: true });
      renderBanner();
    } finally {
      setState('listRefreshInFlight', false);
    }
    if (!getState('streamMessage')) {
      renderApp({ list: false, subtitle: false, detail: false });
    }
    if (getState('pendingListRefresh')) {
      scheduleListRefresh();
    }
  }, 800));
}

function scheduleRequestTableRefresh() {
  setState('pendingRequestTableRefresh', true);
  if (getState('scheduledRequestTableRefreshTimer')) {
    return;
  }
  setState('scheduledRequestTableRefreshTimer', setTimeout(async () => {
    setState('scheduledRequestTableRefreshTimer', null);
    if (getState('requestTableRefreshInFlight')) {
      scheduleRequestTableRefresh();
      return;
    }
    if (!getState('pendingRequestTableRefresh')) {
      return;
    }
    patchState({
      pendingRequestTableRefresh: false,
      requestTableRefreshInFlight: true
    });
    try {
      const activeRoute = getState('activeRoute');
      const searchAllRoutes = getState('searchAllRoutes');
      // A paused list keeps its rows; resuming reloads them.
      if ((activeRoute || searchAllRoutes) && !isLiveCapturePaused()) {
        await loadRequestsForRoute(searchAllRoutes ? null : activeRoute);
        renderRequestTable();
        await applyFollowNewest();
      }
    } catch (error) {
      setState('streamMessage', { type: 'error', text: 'Live update received, but refresh failed.', retryAction: true });
      renderBanner();
    } finally {
      setState('requestTableRefreshInFlight', false);
    }
    if (!getState('streamMessage')) {
      renderApp({ list: false, subtitle: true, detail: false });
    }
    if (getState('pendingRequestTableRefresh')) {
      scheduleRequestTableRefresh();
    }
  }, 800));
}

function updateTopbarSubtitle() {
  const el = document.getElementById('topbar-subtitle');
  if (!el) return;
  if (getState('activeView') === 'overview') {
    el.textContent = 'Fleet health across every route. Select a row to inspect that route.';
    return;
  }
  if (getState('searchAllRoutes')) {
    const facets = getState('requestFacets') || {};
    const total = Number(facets.totalRequests || getState('requestRows').length || 0);
    el.textContent = 'All routes — ' + total + ' request' + (total !== 1 ? 's' : '');
    return;
  }
  const activeRoute = getState('activeRoute');
  if (!activeRoute) {
    el.textContent = 'Select route, inspect recorded requests, open one to view request and response.';
    return;
  }
  const sessions = sessionsForActiveRoute();
  const facets = getState('requestFacets') || {};
  const pending = sessions.reduce((sum, s) => sum + Number(s.pendingCount || 0), 0);
  if (pending > 0) {
    el.textContent = activeRoute + ' — ' + pending + ' pending';
  } else {
    const count = Number(facets.totalRequests || 0);
    el.textContent = activeRoute + ' — ' + count + ' request' + (count !== 1 ? 's' : '');
  }
}

function showInitialLoadingState() {
  document.getElementById('route-header')?.replaceChildren(buildSkeleton('payload', 2));
  showRequestTableSkeleton();
  document.getElementById('payloads')?.replaceChildren(buildSkeleton('payload', 3));
}

async function initApp() {
  try {
    await refreshSessions(false);
    await loadConfig();
  } catch (error) {
    setStatus('error', error.message);
  }
  await connectEventStream();
}

async function clearRequestFilters() {
  resetRequestFilterState();
  const activeRoute = getState('activeRoute');
  const searchAllRoutes = getState('searchAllRoutes');
  if (!activeRoute && !searchAllRoutes) return;
  await loadRequestsForRoute(searchAllRoutes ? null : activeRoute);
  renderRequestTable();
  if (!getState('activeSession')) {
    // The filters that hid the selection are gone, so the old explanation no longer applies.
    renderDetailEmpty('No request selected.', 'Select a request in the list to inspect it.');
  }
}

bindUiEvents();
initializeTheme();
initializeRouteOrder();
initializeOverviewWindow();
initializeTableDensity();
initializeFollowNewest();
initializeRoutesPanel();
renderCaptureControls();
initializeRequestTimeRange();
initializePayloadLayout();
initializePayloadSide();
initializeInspectorTab();
initializeBodyWrap();
initializeStaticButtonIcons();
applyPlatformShortcutLabels();
initWorkspaceSplitter();
applyActiveView();
showInitialLoadingState();
initApp();
