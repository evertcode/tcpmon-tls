window.uiState = {
  allSessions: [],
  routeStats: {},
  requestRows: [],
  requestCurrentCursor: null,
  requestNextCursor: null,
  requestHasMore: false,
  requestCursorStack: [],
  requestFacets: null,
  requestPageSize: 50,
  activeRoute: null,
  searchAllRoutes: true,
  routesPanelCollapsed: false,
  lastLoadedSession: null,
  proxyConfig: null,
  routeOrder: [],
  themePreference: 'system',
  activeSession: null,
  notesOpen: false,
  activeExchangeIndex: 0,
  unlistedExchangeKey: '',
  activePendingIds: [],
  requestSearchValue: '',
  requestMethodFilterValue: '',
  requestStatusCodeFilterValue: '',
  requestFailedOnly: false,
  requestTimeRange: { preset: 'all', from: null, to: null },
  requestResolvedRange: { from: null, to: null },
  compareSelection: [],
  inspectorTab: 'body',
  webSocketFrameFilter: 'all',
  webSocketFramesRefreshTimer: null,
  webSocketFrames: { sessionId: null, frames: [], hasMore: false, selectedSeq: null, loading: false, error: null },
  requestSearchDebounceTimer: null,
  statusMessage: null,
  streamMessage: { type: 'info', text: 'Connecting live updates...' },
  eventsScrollTop: 0,
  eventSource: null,
  scheduledDetailRefreshTimer: null,
  scheduledListRefreshTimer: null,
  pendingDetailRefresh: false,
  pendingListRefresh: false,
  detailRefreshInFlight: false,
  listRefreshInFlight: false,
  pendingRequestTableRefresh: false,
  scheduledRequestTableRefreshTimer: null,
  requestTableRefreshInFlight: false,
  authPromptInFlight: null,
  configPanelOpen: false,
  activeView: 'routes',
  overviewData: null,
  overviewWindowMinutes: 60,
  overviewRefreshInFlight: false,
  scheduledOverviewRefreshTimer: null,
  requestSortKey: null,
  requestSortDirection: 'desc',
  tableDensity: 'compact',
  tableOptionsOpen: false,
  liveCapturePaused: false,
  bufferedNewRequestCount: 0,
  followNewest: false,
  lastFollowedRowKey: null,
  knownRequestRowScope: null,
  knownRequestRowKeys: null,
  payloadLayout: 'split',
  payloadSide: 'response',
  bodyFocusMode: false,
  bodyFocusReturnTab: null,
  payloadSideChosenFor: null,
  bodyWrap: false,
  payloadBodyViewMode: {
    Request: 'pretty',
    Response: 'pretty'
  },
  paletteOpen: false,
  payloadHeadersExpanded: {
    Request: true,
    Response: true
  }
};

function getState(key) {
  return window.uiState[key];
}

function setState(key, value) {
  window.uiState[key] = value;
  return value;
}

function patchState(patch) {
  Object.assign(window.uiState, patch);
  return window.uiState;
}
