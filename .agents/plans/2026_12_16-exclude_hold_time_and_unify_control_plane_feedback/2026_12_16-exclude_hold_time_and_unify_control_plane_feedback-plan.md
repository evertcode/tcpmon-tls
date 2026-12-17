---
name: "2026_12_16-exclude_hold_time_and_unify_control_plane_feedback"
description: "Resolve the issues left open by the third Impeccable critique (27/40) of the tcpmon-tls control plane: exclude intercept hold time from latency metrics and show it separately, move replay into the exchange header with consistent duration and no-response wording, and add error prevention and keyboard fixes."
created_at: "2026-12-17T02:39:57Z"

created_by:
  tool: "Claude Code"
  model:
    name: "Claude Opus"
    version: "5.5"
    reasoning_effort: "low"

implemented_by:
  tool: "Antigravity"
  model:
    name: "Gemini"
    version: "4"
    reasoning_effort: "medium"

last_implementation_at: "2026-12-17T02:48:25Z"
has_completed_all_phases: "false"
---

# Exclude hold time and unify control plane feedback

## 🎯 Goal

Close the issues from the third Impeccable critique (27/40).

- Time a request spends held by the interceptor stops inflating durations, TTFB, route averages and Overview percentiles. It is stored and shown on its own.
- Replay actions live in the exchange header. Durations and "no response" states read the same everywhere, and the sidebar counts errors the same way as the Overview.
- Closing a dirty route form asks before discarding, toasts name the request instead of an internal id, and the request table is a single Tab stop with arrow navigation.

## 👀 Context

### Critique source

- Snapshot: `.impeccable/critique/2026-12-17T02-28-00Z__src-main-resources-web-index-html.md` (untracked).
- Previous plans:
  - [2026_12_16-improve_control_plane_ux_from_critique-plan.md](../2026_12_16-improve_control_plane_ux_from_critique/2026_12_16-improve_control_plane_ux_from_critique-plan.md)
  - [2026_12_16-resolve_remaining_control_plane_critique_issues-plan.md](../2026_12_16-resolve_remaining_control_plane_critique_issues/2026_12_16-resolve_remaining_control_plane_critique_issues-plan.md)

### Backend (Java 21, SQLite via `SessionStore`)

- [SessionStore.java](../../../src/main/java/com/cafeina/tcpmon/session/SessionStore.java):
  - `SCHEMA_VERSION = 13`, with migrations applied through `pragma user_version` (latest is `migrateToVersion13`).
  - `rebuildExchangeSummaries(sessionId)` rebuilds `session_exchanges` rows from events, using `summarizePayloadMessages`.
  - `requestDuration(request, response)` is the response timestamp minus the request timestamp, so a hold is counted as latency today.
  - `listRouteStats` and `requestFacets` count errors as 5xx only and average every `duration_ms`.
  - `overviewExchanges` feeds [OverviewAggregator.java](../../../src/main/java/com/cafeina/tcpmon/web/OverviewAggregator.java), which already counts finished requests without a response as errors.
- A held request records its arrival in the request `PAYLOAD` event. The hold ends with a `PENDING_RELEASED` or `PENDING_DROPPED` event whose `details.pendingId` identifies it.
- [ControlPlaneServer.java](../../../src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java): `summarizeSession` computes the `durationMs` shown in the request list.
- Tests: [SessionStoreTest.java](../../../src/test/java/com/cafeina/tcpmon/session/SessionStoreTest.java), [ControlPlaneServerTest.java](../../../src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java), [OverviewAggregatorTest.java](../../../src/test/java/com/cafeina/tcpmon/web/OverviewAggregatorTest.java).

### Frontend (vanilla JS classic `defer` scripts, global functions, no bundler)

- [details.js](../../../src/main/resources/web/js/details.js):
  - `calcTtfb(events)`, `renderWaterfall(data)`, `fmtMs`, `responseEmptyMessage(data)`.
  - `buildPayloadCard` appends `renderRequestActions` at the end of the Request card.
  - `renderInterceptPanel(data)` mounts the held request panel in `#exchange-intercept`.
- [routes.js](../../../src/main/resources/web/js/routes.js): `buildExchangeHeader(selection, notesOpen)`, `formatMetricDuration`, `buildRoutePerfLine`.
- [sessions.js](../../../src/main/resources/web/js/sessions.js): `buildDurationCell`, the "No response" status badge, and rows with `tabIndex = 0`.
- [utils.js](../../../src/main/resources/web/js/utils.js): `formatDuration(ms)` (returns HTML), `latencyClass`, `moveListFocus`.
- [overview.js](../../../src/main/resources/web/js/overview.js): metric cards (`p50Ms + ' ms'`) and the "Slowest paths" table, whose method badge lacks `methodBadgeClass`.
- [actions.js](../../../src/main/resources/web/js/actions.js): `renderRequestActions`, `formatReplayOutcome`, and `releasePending`/`dropPending` toasts that print the pending id.
- [route-modal.js](../../../src/main/resources/web/js/route-modal.js): `closeRouteModal` (wired in [app.js](../../../src/main/resources/web/js/app.js) to the backdrop, close button, Cancel and Esc) and `confirmDeleteRoute`, the only confirm dialog (`#confirm-modal*` in [index.html](../../../src/main/resources/web/index.html)).
- [request-builder-modal.js](../../../src/main/resources/web/js/request-builder-modal.js): `rb-path` uses `placeholder="/"` and fails with "Path is required." when left empty.
- Styles: [app.css](../../../src/main/resources/web/assets/styles/app.css).
- Tests: [web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs) under `node --test`.

### Conventions

- Verification: `npm run test:all` (node tests, then `mvn -q test`).
- UI edits follow the Impeccable craft floor: no nested cards, no side-stripe borders, no unicode glyphs as icons.
- Every phase adds an entry under `[Unreleased]` in [CHANGELOG.md](../../../CHANGELOG.md).

## 🧩 Phases

### Phase 1: Hold time excluded from metrics and shown on its own

**Public contracts**

- Database: `migrateToVersion14` adds `session_exchanges.held_ms` (nullable integer), sets `SCHEMA_VERSION = 14`, and rebuilds every exchange summary so held requests captured earlier are corrected.
- `SessionStore.holdDurations(List<SessionEvent> events)`: `Map<String, Long>` keyed by `pendingId`, holding the `PENDING_RELEASED`/`PENDING_DROPPED` timestamp minus the request `PAYLOAD` arrival.
- `SessionStore.rebuildExchangeSummaries` stores `held_ms`. `requestDuration(request, response, heldMs)` subtracts the hold, so route averages, facets and Overview percentiles are corrected.
- API: request rows and session list items expose `heldMs` (null when the request was not held). `ControlPlaneServer.summarizeSession` subtracts the hold from `durationMs`.
- `heldMsFromEvents(events)` (details.js): the hold in milliseconds, or 0.
- `calcTtfb(events)` and `renderWaterfall(data)` exclude the hold. The waterfall adds a neutral "Held" row.
- `buildDurationCell` adds a pause icon with the title "Held by the proxy for 15.6 s. Not included in the duration." when `heldMs > 0`.
- The intercept panel shows a live "Held for 12 s" counter.

**To-do**

- [x] Add `migrateToVersion14` and the `held_ms` column, rebuilding existing exchange summaries.
- [x] Implement `holdDurations` and store `held_ms` in `rebuildExchangeSummaries`.
- [x] Change `requestDuration` to subtract the hold.
- [x] Expose `heldMs` in request rows and session list items, and subtract it in `summarizeSession`.
- [x] Add `heldMsFromEvents` and make `calcTtfb` and `renderWaterfall` exclude the hold, with a "Held" waterfall row.
- [x] Mark held requests in `buildDurationCell` with the pause icon and its title.
- [x] Add the live "Held for N s" counter to the intercept panel, cleared when the panel unmounts.
- [x] Add SessionStoreTest cases `excludesHoldTimeFromExchangeDuration`, `recordsHeldMsForAReleasedRequest` and `migratesToVersion14AddingHeldMs`.
- [x] Add ControlPlaneServerTest case `requestRowsExposeHeldMs`.
- [x] Add web tests `heldMsFromEvents measures release minus arrival`, `calcTtfb excludes hold time`, `waterfall shows a held segment`, `duration cell marks held requests` and `intercept panel shows how long the request has been held`.
- [x] Document `heldMs` in the README and add a CHANGELOG entry.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and wait for approval before continuing with the next phase.

### Phase 2: Replay in the exchange header and consistent wording

**Public contracts**

- `buildExchangeHeader(selection, notesOpen, actionsEl)` places the replay actions from `renderRequestActions` next to Note. `buildPayloadCard` no longer appends them.
- `formatDurationText(ms)` (utils.js): "<1 ms", "N ms" below one second and "N.N s" from one second. Used by the table, header, sidebar, TTFB, waterfall, Overview cards and `formatReplayOutcome`. `formatMetricDuration` is deleted.
- `describeNoResponse(data)` (details.js): "No response · dropped by you", "No response · target connection failed", "No response · connection closed after 4.0 s" or "Waiting for response". Used by the header and the Response card. In the table, the cause goes in the badge title.
- `SessionStore.listRouteStats` and `requestFacets` count errors as 5xx plus finished requests without a response, matching the Overview.
- Overview "Slowest paths" method badges use `methodBadgeClass`.

**To-do**

- [ ] Move the replay actions into the exchange header and remove them from the Request card.
- [ ] Add `formatDurationText`, replace every duration formatter with it and delete `formatMetricDuration`.
- [ ] Add `describeNoResponse` and use it in the header, the Response card and the table badge title.
- [ ] Count requests without a response as errors in `listRouteStats` and `requestFacets`.
- [ ] Color the "Slowest paths" method badges with `methodBadgeClass`.
- [ ] Add web tests `formatDurationText uses ms below one second and seconds above`, `exchange header hosts the replay actions`, `describeNoResponse explains why there is no response` and `slowest paths color the method badges`.
- [ ] Add SessionStoreTest case `routeStatsCountRequestsWithoutResponseAsErrors`.
- [ ] Add a CHANGELOG entry.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and wait for approval before continuing with the next phase.

### Phase 3: Error prevention and keyboard

**Public contracts**

- Request Builder: `rb-path` starts with the value "/" instead of a placeholder.
- `showConfirmDialog({ title, message, confirmLabel, cancelLabel, onConfirm })` (route-modal.js) reuses `#confirm-modal`. `confirmDeleteRoute` is refactored onto it.
- `requestCloseRouteModal()` compares the form with `routeModalSnapshot`, taken when the modal opens. When dirty, it asks "Discard changes to this route?" with "Discard" and "Keep editing". Esc, Cancel, the close button and the backdrop call it instead of `closeRouteModal`.
- `pendingToastText(action, pendingId, session)` (actions.js): "GET /held forwarded", "GET /held dropped" or "GET /held forwarded with edits", falling back to the pending id when the session is unknown.
- Roving tabindex: only the selected row (or the first row when none is selected) has `tabIndex = 0`. The rest have `-1`.

**To-do**

- [ ] Prefill `rb-path` with "/".
- [ ] Add `showConfirmDialog` and refactor `confirmDeleteRoute` onto it.
- [ ] Add `routeModalSnapshot` and `requestCloseRouteModal`, and wire Esc, Cancel, the close button and the backdrop to it.
- [ ] Add `pendingToastText` and use it in the forward, edit-and-forward and drop toasts.
- [ ] Apply the roving tabindex to the request table, updating it when the selection or the focus changes.
- [ ] Add web tests `request builder path defaults to /`, `closing a dirty route modal asks for confirmation`, `pendingToastText names the request` and `request table uses a roving tabindex` (rewriting the existing `tabIndex === 0` assertion).
- [ ] Add a CHANGELOG entry.
- [ ] Run an Impeccable re-critique and compare the score with 27/40.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and wait for approval before continuing with the next phase.

## ⏭️ Next step

Implement Phase 2: Replay in the exchange header and consistent wording.

Hold time clocked and tamed thanks to [Codely](https://codely.com) AI tooling. ⏱️ 🐢 💨
