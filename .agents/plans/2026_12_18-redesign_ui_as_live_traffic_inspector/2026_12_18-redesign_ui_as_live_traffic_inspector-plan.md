---
name: "2026_12_18-redesign_ui_as_live_traffic_inspector"
description: "Turn the tcpmon-tls web UI from a route-centric control panel into a list-first live traffic inspector, based on the Impeccable critique of 2026-12-18 (27/40), including the backend data the inspector needs (failures, TLS handshake details, connection timing)."
created_at: "2026-12-18T18:00:00Z"

created_by:
  tool: "Claude Code"
  model:
    name: "Claude Opus"
    version: "5.5"
    reasoning_effort: "low"

implemented_by:
  tool: "Claude Code"
  model:
    name: "Claude Opus"
    version: "5.5"
    reasoning_effort: "low"

last_implementation_at: "2026-12-19T02:45:00Z"
has_completed_all_phases: "true"
---

# Redesign the web UI as a live traffic inspector

## 🎯 Goal

Make the captured request list the hero of the UI: dense, live (pause/follow/new-rows), filterable with a query syntax and keyboard-driven, with a tabbed inspector that surfaces headers, body, timing and TLS first. Back it with the missing backend data (clear sessions, failure reasons, TLS handshake details, connection timing) so the tool matches what developers expect from Charles, mitmproxy or DevTools Network.

## 👀 Context

### Critique input

- Latest Impeccable critique: [`.impeccable/critique/2026-12-18T17-55-30Z__src-main-resources-web-index-html.md`](../../../.impeccable/critique/2026-12-18T17-55-30Z__src-main-resources-web-index-html.md) (27/40, 0 P0, 2 P1).
  - P1: session list starved of space and density (about 330px of chrome above the list, 5 rows visible at 1440x900, 10 rows per page, Comfortable density by default).
  - P1: no live capture state or controls (no pause/resume, follow, "N new" indicator, clear).
  - P2: detail panel leads with the TLS strip and start line; Copy as cURL and replay hidden behind "More".
  - P2: color without meaning (`LATENCY_WARN_MS = 500` paints most rows amber), mixed relative/absolute time column.
  - P2: sidebar action cluster with 5 equal buttons and ambiguous "Import" vs "Import sessions".
  - Detector: `flat-type-hierarchy`; stylesheet not resolved by the detector (`/assets/styles/app.css`); browser overlay blocked by CSP `script-src 'self'`.
- Prior UI plans (all completed) in [`.agents/plans/`](../): control plane critique fixes, main content, request/response panels, modal forms, multi-target routes. Do not undo their decisions (CSP without inline scripts/styles, roving tabindex, focus restoration, dirty-state confirms).
- No `AGENTS.md`, `PRODUCT.md` or `DESIGN.md` exist. Conventions come from the code and the tests.

### Frontend (vanilla JS, global functions, `window.uiState`)

- [`src/main/resources/web/index.html`](../../../src/main/resources/web/index.html): `nav.sidebar` (route actions `#new-request-btn`, `#import-har-btn`, `#add-route-btn`, `#export-sessions-btn`, `#import-sessions-btn`), `main#main-content` with `#route-header`, `#route-workspace` (`#request-table`, `#workspace-splitter`, detail pane `#exchange-header`, `#exchange-intercept`, `#exchange-notes`, `#payloads`, `#events-and-editor`).
- [`js/state.js`](../../../src/main/resources/web/js/state.js): `requestPageSize = 10`, density default, cursor stack.
- [`js/sessions.js`](../../../src/main/resources/web/js/sessions.js): `buildRequestToolbar` (335), `renderRequestTable` (461), `REQUEST_TABLE_COLUMNS` (740), `buildRequestTableElement` (798), `buildStatusCell` (141), `buildDurationCell` (181), `buildAllRoutesToggleRow` (160), `setTableDensity` (647), `changeRequestPage` (708).
- [`js/app.js`](../../../src/main/resources/web/js/app.js): SSE listeners (1030-1036), `handleSessionChange` (1046), `scheduleListRefresh` (1151, 800 ms debounce), global keydown handlers (811-900).
- [`js/routes.js`](../../../src/main/resources/web/js/routes.js): `buildRouteListItem` (583), `renderRouteHeader` (270), `buildRouteStats` (1083), `buildExchangeHeader` (1119).
- [`js/details.js`](../../../src/main/resources/web/js/details.js): `renderPayloads` (147), `buildTlsPanel` (461), `buildPayloadsLayoutBar` (122), `buildPayloadCard` (1516), `renderEventsAndEditor` (1660), `renderWaterfall` (1565).
- [`js/actions.js`](../../../src/main/resources/web/js/actions.js): `buildRequestActions`, `buildPayloadActionsMenu` (32).
- [`js/workspace-split.js`](../../../src/main/resources/web/js/workspace-split.js): vertical split, `tcpmon-split-ratio`.
- [`js/utils.js`](../../../src/main/resources/web/js/utils.js): `latencyClass` (311), `LATENCY_WARN_MS`/`LATENCY_DANGER_MS` (293-294), `formatTime` (278), `showConfirmDialog`, `buildEmptyState`.
- [`js/command-palette.js`](../../../src/main/resources/web/js/command-palette.js): palette commands and shortcuts modal.
- [`styles/app.css`](../../../src/main/resources/web/styles/app.css): tokens in `:root` (49), dark theme (1677), type scale `--text-*` (85-91), table (2723, 3543), toolbar (1052), status pills (548-555), breakpoint 1180px (3918).

### Backend (Java 21, Netty, SQLite, JUnit 5)

- [`proxy/FrontendHandler.java`](../../../src/main/java/com/cafeina/tcpmon/proxy/FrontendHandler.java) and [`proxy/BackendHandler.java`](../../../src/main/java/com/cafeina/tcpmon/proxy/BackendHandler.java): TLS handshake completion (`sslDetails`), lifecycle events `TLS_INBOUND_FAILED`, `TLS_OUTBOUND_FAILED`, `TARGET_CONNECT_FAILED`, `TARGET_ERROR`, `CLIENT_ERROR`.
- [`tls/TlsContextFactory.java`](../../../src/main/java/com/cafeina/tcpmon/tls/TlsContextFactory.java): outbound SNI host selection.
- [`session/SessionStore.java`](../../../src/main/java/com/cafeina/tcpmon/session/SessionStore.java): schema and migrations through `user_version` (v1 to v18), `recordTls`, `listRequestRowsPaginated` (598), `mapRequestRow` (2057), `requestFacets` (781), `pruneSessions` (2599), `publishChange` events.
- [`web/ControlPlaneServer.java`](../../../src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java): `handleSessions` (GET/PATCH only), `handleRequests` (343), `handleRequestFacets` (379), SSE `broadcastSessionChange` (1601).

### Tests and verification

- [`src/test/js/web-helpers.test.mjs`](../../../src/test/js/web-helpers.test.mjs): 176 tests in a Node `vm` sandbox.
- Java: [`SessionStoreTest`](../../../src/test/java/com/cafeina/tcpmon/session/SessionStoreTest.java), [`ControlPlaneServerTest`](../../../src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java), [`TlsContextFactoryTest`](../../../src/test/java/com/cafeina/tcpmon/tls/TlsContextFactoryTest.java), [`TcpMonProxyIntegrationTest`](../../../src/test/java/com/cafeina/tcpmon/proxy/TcpMonProxyIntegrationTest.java).
- Verification command (same as CI): `npm run test:web && mvn -q verify`.
- UI copy is English, sentence case. Use custom types (Java records) for new data structures.

## 🪜 Phases

### Phase 1: Live capture controls

Give the list a visible live state: capturing or paused, follow newest, and a "N new connections" pill. UI only, driven by the existing SSE events.

- [x] Add state fields `liveCapturePaused`, `bufferedNewRequestCount`, `followNewest` (plus `lastFollowedRowKey`, `knownRequestRowScope`, `knownRequestRowKeys`) to `js/state.js`; persist `followNewest` in `localStorage` key `tcpmon-follow-newest`. Logic lives in the new module `js/live-capture.js`.
- [x] Add `toggleLiveCapture()`: while paused, `noteLiveCaptureEvent` counts in-scope `session-created` events into `bufferedNewRequestCount`, and SSE refreshes keep the request rows frozen (`refreshSessionsView(..., { keepRequestRows })`, request table refresh skipped) while route stats, pending badges and the selected exchange stay live, so a held request is never hidden. Resuming refreshes the list and resets the count.
- [x] Add `buildCaptureStatePill(state)` in a new `#topbar-capture` slot ("Capturing" / "Paused" toggle plus "Follow newest"). The SSE connection dot keeps its existing aria-label/title.
- [x] Add `buildNewRequestsPill(count)` above the list, shown while paused; clicking it resumes capture. (Changed from "shown when scrolled away from the top": the list is paginated, so the paused notice is the useful trigger.)
- [x] Follow newest: when enabled and not paused, list and request-table refreshes select the newest row once (`applyFollowNewest`), only on the first page and never while typing.
- [x] Highlight new rows with a short CSS animation (`tr.session-entry.is-new`), disabled under `prefers-reduced-motion`.
- [x] Keyboard shortcut `p` toggles pause (not with Ctrl/Cmd/Alt); added to the shortcuts modal and the command palette ("Pause capture" / "Resume capture", "Follow newest request").
- [x] UI copy: "Capturing", "Paused", "Resume capture", "Pause capture", "Capture paused", "{n} new connections" (counts connections, because the SSE stream announces connections, not individual requests), "Follow newest".
- [x] Tests in `web-helpers.test.mjs`:
  - [x] "pausing live capture buffers SSE refreshes and counts new requests"
  - [x] "resuming live capture refreshes the list and clears the new requests pill"
  - [x] "follow newest selects the newest row after a session-created refresh"
  - [x] "new rows get the highlight class and app.css disables it under reduced motion"
  - [x] "p shortcut toggles live capture and is listed in the shortcuts modal"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: List-first workspace layout

Make the list the dominant region: list on the left, inspector on the right, dense by default, one-line toolbar.

- [x] Change `js/workspace-split.js` to a horizontal split (list left, inspector right) with a new `localStorage` key `tcpmon-split-ratio-h` (default 0.5, the old "fit to rows" auto mode is gone); keep keyboard resizing (Left/Right, Home/End via `nextSplitRatioForKey`) and `aria-orientation="vertical"` on the separator.
- [x] At `<= 1180px` render the inspector as an overlay drawer over the list (`openInspectorDrawer` on row click/Enter, not on arrow keys), placed below the sticky topbar, closable with `Esc` and a "Back to requests" button (`#inspector-close-btn`) that restores focus to the selected row (`closeInspectorDrawer`).
- [x] Default density `compact` and default page size 50 in `js/state.js` (a stored Comfortable density still wins; page size was never persisted).
- [x] Collapse `buildRequestToolbar` into one line: search, Method, Status, Time; move Rows, Density and "Export filtered as HAR" into a new `buildTableOptionsMenu()` ("Table options"), kept open across re-renders through `tableOptionsOpen`.
- [x] Update CSS for the horizontal split, the drawer and the single-line toolbar. Both panes are size containers: the list hides field labels visually below 760px and drops Client (below 760px) and Size (below 560px) columns, using `data-column` markers on cells and a fixed table layout where the path takes the remaining width; the inspector stacks Request and Response below 900px.
- [x] Tests:
  - [x] Update "buildRequestToolbar renders labeled controls for Method, Status, Time, Rows, and Density" to the new toolbar plus options menu ("buildRequestToolbar renders labeled filters for Method, Status and Time plus a Table options menu").
  - [x] Replace "split pane fits the list to its rows until the splitter is dragged" with "inspector uses a horizontal split with the list on the left and remembers the width"; "clampSplitRatio keeps ratio between 0.3 and 0.7" still holds unchanged.
  - [x] "table density defaults to compact and page size defaults to 50 without stored preferences"
  - [x] "table options menu holds rows, density and filtered HAR export"
  - [x] "inspector renders as a drawer at narrow widths and Esc returns focus to the selected row"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: Route as a filter and a quieter routes panel

The route stops owning the page: the default scope is all routes, the route becomes a toolbar filter, and route management moves to a collapsible panel with one primary action.

- [x] Default `searchAllRoutes` to `true` (in memory only, not persisted across reloads); replace `buildAllRoutesToggleRow` with a route scope select in the toolbar (`#request-route-scope`, "All routes" plus each route, via `buildRouteScopeOptions` and `setRequestScope`). Clicking a row in All routes scope only sets the route context, it does not narrow the scope; selecting a route in the sidebar narrows it. The `exit-search-all-routes` action is gone.
- [x] Replace the large route header with `buildRouteScopeBar(route)`: one ~40px bar with route identity, intercept toggle, active target and compact stats; hidden when scope is "All routes" (the cross-route bar is removed). It stays on one row from 1280px, where the endpoints truncate first, and wraps below.
- [x] Make the routes sidebar collapsible (persisted in `tcpmon-routes-panel-collapsed`, `#routes-panel-toggle`, desktop only: at `<= 1180px` the sidebar is already stacked, so the toggle is hidden); keep "Add route" as the only primary button and move Request, Import HAR, Export sessions and Import sessions into a "More" menu.
- [x] Show the full target address in route rows (second line `→ host:port`, full flow in the tooltip) and move edit/duplicate/delete into a row overflow menu (`buildRouteRowMenu`).
- [x] UI copy: "All routes", "Import HAR file", "Import sessions archive", "Export sessions archive", "New request".
- [x] Deviation: the default split ratio moves from 0.5 to 0.6 and the fixed column widths shrink slightly, so the Path column keeps its width when the All routes scope adds the Route column; Size now hides below 680px.
- [x] Tests:
  - [x] Update "renderRouteHeader renders compact cross-route bar instead of large empty state when searchAllRoutes is active" ("renderRouteHeader hides the route bar when All routes is in scope and keeps the exchange header") and "route header exposes edit, duplicate and delete actions for narrow viewports" ("route scope bar exposes edit, duplicate and delete actions for narrow viewports").
  - [x] "request scope defaults to all routes and the toolbar scope select filters by route"
  - [x] "routes panel exposes Add route as the only primary action and the rest in More"
  - [x] "route rows show the full target address and move row actions to an overflow menu"
  - [x] "routes panel collapsed state persists"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 4: Tabbed inspector

Put what developers look for first: a sticky summary and tabs, with the main actions visible.

- [x] Add `buildInspectorSummary(selection)` (takes the selection view model the exchange header already uses, not the raw exchange): sticky header with method, full URL (`buildExchangeRequestUrl`: scheme from inbound TLS, host from the `Host` header, path fallback; the host truncates before the path), status, duration and response size.
- [x] Add `buildInspectorTabs(data)`: Headers | Body | Timing | TLS (plus Frames for WebSocket sessions), with arrow-key tablist behaviour (Left/Right wrap, Home/End, focus follows selection) and the selected tab persisted in `tcpmon-inspector-tab` (default Headers; a stored Frames tab falls back to Headers on plain sessions). Replaces the old Exchange/Frames switch (`detailTab`, `select-detail-tab`).
- [x] Move request/response headers into the Headers tab, the body viewer (Pretty/Raw/Hex) into the Body tab, the existing waterfall into Timing (`buildTimingPanel`) and `buildTlsPanel` into TLS (now a plain section, with an empty state when neither side used TLS). The exchange switcher and Compare for keep-alive sessions moved above the tabs so every tab reaches them; the collapsible Timing card (`eventsExpanded`) is gone.
- [x] Show Copy as cURL, Send via proxy and Replay (Send to target) as visible actions; keep Download JSON/XML and Edit & send in "More". Below a 620px inspector the secondary actions, More and Note become icon-only with tooltips so the summary stays at two rows.
- [x] Tests:
  - [x] Update "renderRequestActions keeps primary actions visible and secondary actions in menu" (Copy as cURL now visible).
  - [x] Update "renderPayloads renders Side-by-side and Stacked layout switcher and applies stacked class" for the Headers/Body tabs ("Headers and Body tabs render the Side-by-side and Stacked layout switcher and apply the stacked class"); "loadSessionDetails hydrates truncated request and response bodies before rendering" now opens the Body tab, and "websocket sessions show exchange and frames tabs" is replaced by the tabs test below.
  - [x] "inspector renders Headers, Body, Timing and TLS tabs in order and Frames only for websocket sessions"
  - [x] "inspector tabs support arrow-key navigation and persist the selected tab"
  - [x] "inspector summary shows method, url, status, duration and size"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 5: Meaningful color, numbers and typography

Spend color only where it carries meaning and make the list readable as a timeline.

- [x] Replace the fixed `latencyClass` thresholds in the list with `latencyTone(row, pageStats)` (`computeLatencyPageStats` gives the page p90): amber only for outliers of the visible rows (above the page p90 and above 500 ms), red above `LATENCY_DANGER_MS`. The route stats, inspector summary and TTFB keep the fixed thresholds.
- [x] Right-align numeric columns (duration, size) with `font-variant-numeric: tabular-nums`.
- [x] Change the started column to absolute `HH:MM:SS.mmm` (`formatClockTime`, `buildStartedCell`), with the relative time in the `title` tooltip. Deviation: rows from an earlier day get a short date prefix (`Apr 25 12:48:03.005`), so the column widens to 140px and Response to 88px, Duration to 80px.
- [x] Fix the type scale so adjacent heading steps keep at least a 1.25 ratio (`--text-lg` 16 → 18px for section headings, `--text-xl` 23px for the Overview page heading; the topbar title uses `--text-lg`); raise contrast of uppercase field labels to WCAG AA in both themes with a new `--text-label` token (6.7:1 or more on every surface). The Impeccable detector still reports `flat-type-hierarchy` because it cannot resolve the `/assets/` stylesheet path and measures browser defaults; the new test checks the real tokens.
- [x] Tests:
  - [x] "latencyTone marks only page outliers as warn and keeps the rest neutral"
  - [x] "formatClockTime renders absolute time with milliseconds and the cell keeps the relative tooltip"
  - [x] "numeric request columns use tabular numbers and right alignment"
  - [x] "app.css type scale keeps at least a 1.25 ratio between heading steps" (also checks `--text-label` contrast and that no uppercase label uses `--text-muted`)
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 6: Clear captured requests

Let the user start from a clean list, per route or globally.

- [x] Add `SessionStore.deleteSessions(Optional<String> routeId)` deleting sessions, events, exchanges and WebSocket frames (through `on delete cascade`); publish a `sessions-cleared` change event with `routeId` and the deleted count. Deviations: it returns a new record `SessionsCleared(routeId, deletedCount, keptCount)` instead of a bare `int`, and the event reuses `SessionChangeEvent` (type `SessionsCleared.EVENT_TYPE`, count in `reason`, like `sessions-pruned`) instead of a separate `SessionsClearedEvent`. Payloads live in SQLite, so there are no payload files to delete. Open connections and sessions holding an intercepted payload are kept (as retention does), because the proxy is still writing to them.
- [x] Add `DELETE /api/sessions?routeId=` to `ControlPlaneServer.handleSessions` returning `{ "deletedCount": n, "keptCount": m, "routeId": … }`, behind the existing control-plane auth and cross-origin check.
- [x] Forward `sessions-cleared` through SSE and handle it in `app.js` (`applySessionsCleared`: refresh list and overview, clear the selection when its route was in the cleared scope; a paused list reloads its rows anyway). Fixed along the way: `refreshSessionsView` no longer jumps to another route when the route in scope is configured but has no sessions left, and drops stale rows when no session is left at all.
- [x] Add a "Clear" action next to the capture pill (`#clear-captured-btn`, `confirmClearCapturedRequests`) using `showConfirmDialog`; the scope follows the list scope (the route in scope, or all routes).
- [x] UI copy: "Clear captured requests", "Delete {n} captured requests for {scope}? This cannot be undone." (plus a note that open connections are kept). Deviation: the result toast reads "Cleared {n} captured connections" (and "; kept {m} still open"), because the backend counts connections, which can hold several requests.
- [x] Tests:
  - [x] `SessionStoreTest`: `deletesSessionsForRoute`, `deletesAllSessionsWithoutRoute`, `deletesPayloadsWithTheSession` (renamed from `deletesPayloadFiles`), `publishesSessionsClearedEvent`.
  - [x] `ControlPlaneServerTest`: `deleteSessionsReturnsDeletedCount`, `deleteSessionsRequiresAuthWhenTokenConfigured`.
  - [x] JS: "clear asks for confirmation and calls DELETE /api/sessions with the active scope"
  - [x] JS: "sessions-cleared event refreshes the list and clears the selection"
  - [x] JS: "refreshSessionsView keeps an emptied configured route in scope and drops stale rows when nothing is left"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 7: Failure markers and the Failed filter

Failed connections must be visible and filterable in the list.

- [x] Migration v19: add `sessions.failure_reason` (text, nullable), set when the lifecycle events `TLS_INBOUND_FAILED`, `TLS_OUTBOUND_FAILED`, `TARGET_CONNECT_FAILED`, `TARGET_ERROR` or `CLIENT_ERROR` are recorded (the first failure of a session wins); backfill from existing events. Add enum `FailureReason` (`TLS_INBOUND`, `TLS_OUTBOUND`, `CONNECT`, `TARGET_ERROR`, `CLIENT_ERROR`), which also carries its event type.
- [x] Include failed sessions without exchanges in `listRequestRowsPaginated` as rows with `exchangeIndex = null` (the query is now a union over exchanges and those sessions, paginated through a `sort_index`); add `failureReason` to `mapRequestRow`.
- [x] Support `GET /api/requests?failed=true` and add `failedCount` to `/api/request-facets`. A row counts as failed when its session has a failure reason and the row got no response, so a connection reset after a full response does not mark that request as failed. Deviation: `totalRequests` now counts the failed rows without an exchange too, so the footer matches the list.
- [x] UI: failure badge in the status cell ("TLS failed", "Connect failed", "Target error", "Client error", with a tooltip saying which side failed) and a "Failed" quick filter with its count (shown once the scope has failures or while it is on; Clear filters turns it off). Fixed along the way: the inspector said "No response · dropped by you" for a refused connection, because the proxy records an automatic DROP; failure events now take precedence. The toolbar may wrap when the Failed toggle or Clear filters is present, and the Response column widens to 108px so "Connect failed" fits.
- [x] Tests:
  - [x] `SessionStoreTest`: `migratesToV19AndBackfillsFailureReason`, `recordsFailureReasonOnOutboundTlsFailure`, `listsFailedSessionsWithoutExchanges`, `filtersRequestsByFailed`, `countsFailedInFacets` (and `migratesSchemaToVersion18` became `migratesSchemaToVersion19`).
  - [x] `ControlPlaneServerTest`: `requestsEndpointAcceptsFailedFilter`.
  - [x] `TcpMonProxyIntegrationTest`: `failedTargetConnectionAppearsAsFailedRequestRow`.
  - [x] JS: "status cell shows failure badge for failed sessions", "Failed quick filter sets failed=true and shows the facet count" (plus the updated "describeNoResponse explains why there is no response").
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 8: TLS handshake details

Answer "why does the TLS integration fail?" from the TLS tab.

- [x] Add records `TlsHandshakeDetails` (`protocol`, `cipherSuite`, `alpn`, `sniHost`, `handshakeMs`, `certificates`, `error`) and `CertificateSummary` (`subject`, `issuer`, `notBefore`, `notAfter`, `subjectAltNames`, `sha256Fingerprint`).
- [x] Build them in `FrontendHandler.sslDetails` and `BackendHandler.sslDetails` (ALPN from the `SslHandler`, SNI from the requested server names or the outbound `sniHost`, handshake time from channel active to handshake completion, peer chain summaries); store them in the existing `inbound_tls_json` / `outbound_tls_json` columns (no schema change).
- [x] Keep reading the old JSON shape for sessions captured before this phase.
- [x] UI TLS tab: inbound/outbound columns with protocol, cipher, ALPN, SNI, handshake time, certificate chain and expiry state.
- [x] UI copy: "Expires in {n} days", "Expired {date}", "Not verified", "Handshake failed: {error}".
- [x] Tests:
  - [x] `TlsHandshakeDetailsTest`: `summarizesCertificateChain`, `computesSha256Fingerprint`, `serializesToJsonAndBack`.
  - [x] `SessionStoreTest`: `readsLegacyTlsJsonWithoutNewFields`.
  - [x] `TcpMonProxyIntegrationTest`: `recordsOutboundAlpnSniAndCertificateChain`.
  - [x] JS: "TLS tab renders certificate chain with expiry warning", "TLS tab renders legacy sessions without ALPN and certificates".
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

> Deviations:
> - The records live in `com.cafeina.tcpmon.tls` with `toMap()` / `fromMap()` (Instants as ISO strings, absent fields omitted) instead of relying on Jackson record serialization; `SessionStore.recordTls(String, boolean, TlsHandshakeDetails)` is a new overload next to the legacy map one.
> - Added `peerVerified` (outbound only, from the new `TlsContextFactory.verifiesPeer`): false when the target uses `insecureTrustAll` without a trust store, which drives the "Not verified" badge.
> - Failed handshakes are stored as details too (`error`, `sniHost`, `handshakeMs`) and recorded through the same method, which emits `TLS_INBOUND_FAILED` / `TLS_OUTBOUND_FAILED` and keeps the Phase 7 failure marking. The error text is the handshake exception message instead of `Throwable.toString()`.
> - ALPN: the proxy offers no ALPN protocols to the target (offering h2 could break HTTP/1.1 capture), so outbound ALPN is normally absent and the UI shows "Not negotiated"; the integration test asserts that absence alongside SNI and the chain.
> - Inbound certificates are the client's chain (mTLS); without one the TLS tab says "The client sent no certificate."
> - Extra tests: `SessionStoreTest.marksFailureWhenTlsHandshakeDetailsCarryAnError` and `TlsHandshakeDetailsTest.keepsTheHandshakeExceptionMessageAsTheError`.

### Phase 9: Connection timing breakdown

Show where the time goes: DNS, connect, TLS, wait and transfer.

- [x] Add record `ConnectionTiming` (`dnsMs`, `connectMs`, `tlsHandshakeMs`); measure DNS by resolving the target before connecting (null when the target is an IP literal), connect from connect start to channel active, TLS from Phase 8 handshake time.
- [x] Migration v20: add `sessions.connection_timing_json`; expose `connectionTiming` in `/api/sessions/{id}`.
- [x] UI Timing tab: stacked bar DNS / Connect / TLS / Wait / Transfer above the existing waterfall, with values in ms and a legend.
- [x] Tests:
  - [x] `SessionStoreTest`: `migratesToV20`, `storesAndReadsConnectionTiming`.
  - [x] `TcpMonProxyIntegrationTest`: `recordsConnectionTimingForTlsTarget`, `skipsDnsTimingForIpTargets`.
  - [x] JS: "timing tab renders the connection breakdown bar", "timing tab hides missing phases for legacy sessions".
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

> Deviations:
> - `ConnectionTiming` lives in `com.cafeina.tcpmon.session` with `toMap()` / `fromMap()` and `merge()`: the connect step (`dnsMs`, `connectMs`) and the outbound TLS step (`tlsHandshakeMs`) are written separately through `SessionStore.recordConnectionTiming`, which merges into `connection_timing_json`. The TLS phase is recorded for failed handshakes too.
> - DNS is resolved in `FrontendHandler.resolveTarget` on the event loop, the same blocking lookup Netty's default resolver already did inside `connect`; an unknown host stays unresolved and still fails as `TARGET_CONNECT_FAILED`.
> - Wait (first request byte to first response byte, minus held time, the existing `calcTtfb`) and Transfer (first to last response byte) are computed per session from the payload events in the UI, not stored.
> - The existing waterfall's "TLS outbound" row measures from session start to the TLS event (so it includes DNS and connect) and can disagree with the bar's TLS value; reconciling both is left for the Phase 12 polish.

### Phase 10: Keyboard navigation and row context menu

Make the power-user path fast.

- [x] Add `j`/`k` row navigation (same behaviour as the arrow keys), `Enter` focuses the inspector, `Esc` returns focus to the list.
- [x] Add `buildRowContextMenu(row)` on right-click and `Shift+F10`/context-menu key: Copy as cURL, Replay, Compare with selected, Filter by host, Filter by status, Filter by method.
- [x] Add the new commands to the command palette and the shortcuts modal.
- [x] Tests:
  - [x] "j and k move the selected request row"
  - [x] "Enter focuses the inspector and Esc returns focus to the selected row"
  - [x] "row context menu opens from keyboard and offers copy, replay, compare and filter actions"
  - [x] "filter by status from the context menu applies the status filter"
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

> Deviations:
> - The keys and the menu live in a new `request-list-keys.js` (`handleRequestListKey`, `moveRequestRowSelection`, `focusInspector`, `buildRowContextMenu`, `openRowContextMenu`, `closeRowContextMenu`, `applyRequestFilterFromRow`), rendered into a new `#row-context-menu-root`. `app.js` only routes keydown, `contextmenu`, outside mousedown, resize and scroll to it.
> - `j`/`k` also work when focus is outside the list (but not inside text fields or selects), starting from the selected row; ↑/↓ still need a focused row. Enter on a row selects it if needed and focuses the active inspector tab.
> - The menu's replay entry reuses the existing "Send via proxy" label. Copy and replay select the row first, because both act on the loaded exchange. Compare is disabled on the selected row itself and on failed rows without an exchange.
> - "Filter by host" uses the row's target host, and the request search (`q`) now also matches `target_address`, so the search box's existing "Filter path, host, …" placeholder holds for hosts (new `SessionStoreTest.searchMatchesTargetHost`). Filters from the menu go through a new `reloadRequestList()` extracted from `resetRequestPageAndRender()`, which reloads from state instead of reading the toolbar DOM.
> - Command palette: Focus inspector, Next request, Previous request and Filter by host/status/method for the selected request (palette test extended). Shortcuts modal: J/K, Enter, Esc (merged into the existing Esc line) and Shift+F10.

### Phase 11: Filter query syntax and chips

Let the search box speak the tool's language.

- [x] Add `parseFilterQuery(text)` returning `{ method, status, host, failed, q }` for tokens `method:POST`, `status:5xx` / `status:404`, `host:api`, `failed:true`; free text stays in `q`.
- [x] Map parsed tokens to the existing `/api/requests` params (status classes become the matching code filter; extend `statusCode` to accept `5xx` in `SessionStore` if needed).
- [x] Add `buildFilterChips()` under the search field; removing a chip removes the token and reloads the list; "Clear filters" clears chips.
- [x] Tests:
  - [x] "parseFilterQuery extracts method, status, host and failed tokens and keeps free text"
  - [x] "status:5xx maps to a status class filter in the request query"
  - [x] "removing a filter chip updates the search text and reloads the list"
  - [x] `SessionStoreTest`: `filtersRequestsByStatusClass` (only if the backend change is needed).
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

> Deviations:
> - `parseFilterQuery` also returns the recognised `tokens` (used for the chips); the last token of a key wins, invalid values (`status:abc`) and unknown keys stay as free text, and `failed:` accepts true/false (yes/no, 1/0). Helpers `removeFilterToken`, `setFilterToken` and `activeRequestFilters` live next to it in `sessions.js`.
> - Search tokens win over the toolbar's method/status selects and the Failed toggle; one `activeRequestFilters()` feeds the list, pagination and the filtered HAR export.
> - Backend: `/api/requests` gains a `host` param (matches the target address) and `statusCode` accepts a class (`5xx`, case-insensitive) through a new `listRequestRowsPaginated` overload; covered by `SessionStoreTest.filtersRequestsByStatusClass` and the extra `ControlPlaneServerTest.requestsEndpointAcceptsHostAndStatusClass`.
> - The chips are a row inside the request toolbar, under its controls. "Filter by host" from the row context menu (Phase 10) now writes a `host:` token instead of plain text. The search placeholder and title describe the syntax ("header, or client" was dropped: the search never matched them).

### Phase 12: Polish, DESIGN.md and re-critique

Close the loop and record the resulting design system.

- [x] Make the Impeccable detector evaluate the stylesheet (run it against a served copy or a path that resolves `/assets/styles/app.css`) and fix real findings.
- [x] Run `/impeccable polish` over the changed surfaces (light and dark, 1440px and 1100px).
- [x] Run `/impeccable document` to write `DESIGN.md` from the shipped UI.
- [x] Update `README.md` screenshots/sections for the list-first layout, live capture, clear, failed filter and filter syntax.
- [x] Re-run `/impeccable critique` on `src/main/resources/web/index.html`; target 32/40 or higher with no P0/P1.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:web && mvn -q verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

> Deviations:
> - Detector: URL scans of the app timed out on the SSE stream (`/api/events`), so the scan ran through a throwaway local proxy that answers `/api/events` with `204` and forwards everything else to a throwaway instance (port 8090, data under `/tmp`). Findings fixed: the POST method badge text now uses `--accent-strong` (dark theme was 4.0:1). The exchange header's masking `box-shadow` (hides rows scrolling under the sticky header) is intentional and marked `data-impeccable-ignore="hard-offset-shadow"`. Final scans: 0 findings at 1440×900 and 1100×800.
> - Polish: the Timing waterfall's connect row now uses the measured connection timing when the session has it (`measuredUpstreamMs`), labelled `Connect + TLS` with outbound TLS, so it agrees with the breakdown bar (deferred from Phase 9). In the stacked layout (≤1180px) the sidebar and content align to the start and an empty `#route-header` is hidden, removing about 170px of blank space above the list. The search placeholder is shorter (`Filter, e.g. status:5xx`) and the search field keeps a 210px minimum so the selects wrap first instead of truncating it.
> - `DESIGN.md` documents tokens, components and rules from `app.css`; the qualitative language (North Star "The Wire Log") was chosen without the interview round. The `.impeccable/design.json` sidecar was not written because `.impeccable/` is gitignored.
> - README: the Local UI section describes the list-first split, the inspector tabs (TLS, Timing) and failed rows, and gains "Live capture", "Filtering requests" and "Keyboard and row actions" subsections plus a Highlights bullet. No new screenshots were added.
> - Critique ran single-context (degraded, no sub-agents): 32/40 (from 27/40), 0 P0, 0 P1. Remaining P2/P3: route scope select vs highlighted sidebar route can disagree, "All responses" label, wide "Connect failed" badge.

## ⏭️ Next step

All phases are complete. Open a pull request for the redesign, and consider following up on the P2/P3 items from the final critique.

Live traffic, inspected at turtle-defying speed by 🐢 💨 (Turbotuga™, [Codely](https://codely.com)'s mascot), who now hits pause ⏸️ only to catch the packets in flight, then spreads them across a wide-screen table 🖥️ folds every route into a single filter 🧭, files each exchange into tidy tabs 🗂️, and only reaches for the amber highlighter 🖍️ when a request truly lags, then sweeps the slate clean 🧹 for the next capture, and plants a red flag 🚩 on every connection that never made it, then holds each certificate up to a magnifying glass 🔍 to read who signed it and when it expires, and finally clocks every hop with a stopwatch ⏱️ from DNS to the last byte, before learning to fly through the list on the keys alone ⌨️ without ever reaching for the mouse, and now pins every search to a row of tidy labels 🏷️ it can peel off one by one, and at last frames the whole journey in a blueprint 📐 so the next turtle builds on the same lines.
