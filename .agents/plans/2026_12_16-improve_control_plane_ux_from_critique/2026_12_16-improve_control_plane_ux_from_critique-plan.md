---
name: "2026_12_16-improve_control_plane_ux_from_critique"
description: "Address the five priority issues from the Impeccable critique of the tcpmon-tls web control plane: per-route interception with drop, list/detail split pane with replay closure, and typography, focus, accessibility and broken-state fixes."
created_at: "2026-12-17T00:45:00Z"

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

last_implementation_at: "2026-12-17T01:25:00Z"
has_completed_all_phases: "false"
---

# Improve the control plane UX from the Impeccable critique

## 🎯 Goal

Raise the control plane's Impeccable critique score (22/40 on 2026-12-17) by fixing its five priority issues: make interception reachable per route (with a Drop action), move the route view to a resizable list/detail split pane with real feedback after replays, and fix typography, focus, accessibility and broken UI states.

## 👀 Context

No `AGENTS.md`, `CLAUDE.md` or `docs/` guides exist in the repository. Conventions come from the code, [README.md](../../../README.md) and [CHANGELOG.md](../../../CHANGELOG.md).

### Critique source

- [.impeccable/critique/2026-12-17T00-36-42Z__src-main-resources-web-index-html.md](../../../.impeccable/critique/2026-12-17T00-36-42Z__src-main-resources-web-index-html.md): full heuristic table, detector findings and priority issues this plan addresses.

### Frontend (vanilla JS, no bundler)

- [src/main/resources/web/index.html](../../../src/main/resources/web/index.html): static markup and modals. Scripts are classic `defer` scripts loaded in a fixed order (lines ~572-586), so functions are globals. No inline `on*` handlers are allowed.
- [src/main/resources/web/styles/app.css](../../../src/main/resources/web/styles/app.css): tokens in `:root` (lines 49-111), dark theme overrides (1561-1585), focus styles (243-247, 289-292, 1724, 1812-1818), breakpoints at 1180px and 760px.
  - The file has duplicated rules (for example `.modal-box` at 1587, 1936, 2168 and 2410, and `.layout` at 198, 1742 and 2354). Check the cascade before editing.
- [src/main/resources/web/js/](../../../src/main/resources/web/js/): the modules below.
  - [state.js](../../../src/main/resources/web/js/state.js): global `uiState`.
  - [api.js](../../../src/main/resources/web/js/api.js): `fetchJson`.
  - [app.js](../../../src/main/resources/web/js/app.js): `renderApp`, `data-action` click delegation, keyboard shortcuts and `setStatus` (677-690).
  - [routes.js](../../../src/main/resources/web/js/routes.js), [sessions.js](../../../src/main/resources/web/js/sessions.js) and [details.js](../../../src/main/resources/web/js/details.js): route list, request table and exchange detail.
  - [actions.js](../../../src/main/resources/web/js/actions.js): pending forward (~395-440) and replay (~464).
  - [request-builder-modal.js](../../../src/main/resources/web/js/request-builder-modal.js), [route-modal.js](../../../src/main/resources/web/js/route-modal.js) and [command-palette.js](../../../src/main/resources/web/js/command-palette.js).
  - [utils.js](../../../src/main/resources/web/js/utils.js): `buildEmptyState`, `buildErrorState`, `buildIcon`.

### Backend (Java 21, JUnit 5)

- [RouteConfig.java](../../../src/main/java/com/cafeina/tcpmon/RouteConfig.java): route record. It is built in three main-code places:
  - `ControlPlaneServer.parseRouteFromJson` (~733)
  - `ControlPlaneServer.mergeTlsSecrets` (~901)
  - `SessionStore.mapRoute` (~2040)
- [FrontendHandler.java](../../../src/main/java/com/cafeina/tcpmon/proxy/FrontendHandler.java): `shouldIntercept(RouteConfig, byte[])` at line 170. It returns `false` when the global `InterceptMode` does not intercept requests.
- [SessionStore.java](../../../src/main/java/com/cafeina/tcpmon/session/SessionStore.java):
  - `SCHEMA_VERSION = 12`, migrations via `migrateToVersionN` with `ALTER TABLE routes ADD COLUMN`
  - routes DDL (~875)
  - `insertRoute` / `updateRoute` / `setRouteParams` / `mapRoute` (~1851-2045)
  - `addPending` / `releasePending` (223-231)
- [PendingPayload.java](../../../src/main/java/com/cafeina/tcpmon/session/PendingPayload.java): pending intercepted payload. It has a forwarder but no drop or timeout, so an unreleased request hangs indefinitely.
- [ControlPlaneServer.java](../../../src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java):
  - `handlePending` (373): `POST /api/pending/{id}/forward`
  - `handleReplay` (404)
  - `handleUpdateRoute` (618): full replacement on PUT
  - `buildConfigPayload` (821)
  - SSE `GET /api/events` (343)
- [ReplayService.java](../../../src/main/java/com/cafeina/tcpmon/replay/ReplayService.java): `replay(...)` returns `status`, `bytesSent`, `bytesReceived`, `durationMillis`, `destination` and `target`. There is no HTTP status code and no response body.

### Tests and verification

- [src/test/js/web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs): `node --test` suite that loads `js/*.js` into a `vm` context and tests helper builders.
- [ControlPlaneServerTest.java](../../../src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java):
  - asserts that specific frontend function names exist (for example `function renderApp(` and `function renderRouteList()`), so do not rename them
  - asserts that there are no inline `on*` handlers
- [SessionStoreTest.java](../../../src/test/java/com/cafeina/tcpmon/session/SessionStoreTest.java): `migratesLegacySchemaAndSetsUserVersion` is the model for migration tests.
- [ReplayServiceTest.java](../../../src/test/java/com/cafeina/tcpmon/replay/ReplayServiceTest.java) and [TcpMonProxyIntegrationTest.java](../../../src/test/java/com/cafeina/tcpmon/proxy/TcpMonProxyIntegrationTest.java): replay and real-socket proxy tests.
- Verification command: `npm run test:all` (`node --test` web helpers, then `mvn -q test`), the same as CI in `.github/workflows/build-jar.yml`.
- Web assets are served from the classpath. Run `mvn -q package -DskipTests` and restart the jar to see UI changes.
- CHANGELOG convention: sections `### Features`, `### UI improvements`, `### Bug fixes`. Each bullet is a bold lead-in followed by one or two user-facing sentences.

## 🪜 Phases

### Phase 1: Per-route interception with Drop

Make interception usable from the UI. A route can be switched to intercept at runtime, independently of the global `--intercept-mode`. Paused requests can be forwarded or dropped. The route list shows which routes are intercepting.

#### Public contracts

- **Domain record**
  - `RouteConfig`: add the component `boolean interceptEnabled`. Update the three main-code construction sites and the test fixtures.
- **Interception rule**
  - A request pauses when the global mode intercepts `CLIENT_TO_TARGET` **or** `route.interceptEnabled()` is true.
  - The existing `interceptMethod` / `interceptPathContains` filters then apply as before.
- **Database schema** (SQLite `routes` table, `SCHEMA_VERSION` 12 → 13)
  - `migrateToVersion13`: `ALTER TABLE routes ADD COLUMN intercept_enabled INTEGER NOT NULL DEFAULT 0`.
  - Include the column in insert, update and `mapRoute`.
- **Application services**
  - `SessionStore.dropPending(String pendingId): boolean`
    - Removes the pending payload, invokes its drop callback (which closes the client connection) and records `PENDING_DROPPED`.
    - Returns `false` for unknown ids.
  - `PendingPayload`: add a `Runnable onDrop` component, wired in `FrontendHandler` to close the inbound channel.
- **HTTP API**
  - `PUT /api/routes/{id}/intercept`
    - Body: `{"enabled": boolean}`.
    - 200: the serialized route. 404: unknown route. 400: missing or non-boolean `enabled`.
    - Applies without rebinding the listener.
  - `POST /api/pending/{pendingId}/drop`: 200 `{"status":"dropped","pendingId":"..."}`, or 404 for an unknown id.
  - The route serializer (`buildConfigPayload`) includes `interceptEnabled`.
- **Test suites**
  - `SessionStoreTest`:
    - `migratesToVersion13AddingInterceptEnabled`
    - `persistsRouteInterceptEnabledAcrossRestart`
    - `dropsPendingPayloadAndInvokesDropCallback`
    - `dropPendingReturnsFalseForUnknownId`
  - `ControlPlaneServerTest`:
    - `togglesRouteInterceptWithoutRebind`
    - `interceptToggleReturns404ForUnknownRoute`
    - `interceptToggleRejectsMissingEnabledField`
    - `dropsPendingPayload`
    - `dropReturns404ForUnknownPending`
  - `TcpMonProxyIntegrationTest`:
    - `pausesRequestWhenRouteInterceptEnabledAndGlobalModeNone`
    - `routeInterceptRespectsMethodAndPathFilter`
    - `droppedRequestClosesClientConnection`
  - `web-helpers.test.mjs`:
    - `buildInterceptToggle reflects enabled state`
    - `buildRouteListItem shows Intercepting badge when enabled`
    - `palette includes Toggle intercept command per route`
- **UI copy**
  - Toggle in the route header: "Intercept" (off) / "Intercepting" (on, with a persistent warn-toned indicator).
  - Route list badge: "Intercepting".
  - Pending panel action: "Drop", next to "Forward" and "Edit & forward".
  - Palette command: "Toggle intercept: {routeId}".
  - Toasts: "Intercept on for {routeId}", "Intercept off for {routeId}", "Request dropped".
  - Conditional Interception note (`index.html:357`): "Only requests matching this filter pause while Intercept is on for this route. Leave blank to pause every request."

#### To-do

- [x] Add `interceptEnabled` to `RouteConfig` and update every construction site (main and test code).
- [x] Add `migrateToVersion13`, bump `SCHEMA_VERSION` to 13, and include `intercept_enabled` in `insertRoute`, `updateRoute`, `setRouteParams` and `mapRoute`, with the `SessionStoreTest` migration and persistence tests.
- [x] Update `FrontendHandler.shouldIntercept` to honor `route.interceptEnabled()` with the existing filters, with the integration tests.
- [x] Add `onDrop` to `PendingPayload`, wire it in `FrontendHandler`, and add `SessionStore.dropPending` with its tests.
- [x] Add `PUT /api/routes/{id}/intercept` and `POST /api/pending/{id}/drop` to `ControlPlaneServer`, serialize `interceptEnabled` in route payloads, and add the `ControlPlaneServerTest` cases.
- [x] Parse and keep `interceptEnabled` in `parseRouteFromJson`, so the full `PUT /api/routes/{id}` from the route modal does not reset it.
- [x] Add the Intercept toggle to the route header, the "Intercepting" badge to route list items, the Drop action to the pending panel ([actions.js](../../../src/main/resources/web/js/actions.js)) and the "Toggle intercept" palette command, with `web-helpers.test.mjs` tests.
- [x] Rewrite the Conditional Interception note in [index.html](../../../src/main/resources/web/index.html) and add the toast copy.
- [x] Add a `### Features` entry to [CHANGELOG.md](../../../CHANGELOG.md) and document per-route interception and Drop in the [README.md](../../../README.md) interception section.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: List/detail split pane and replay closure

Keep the selected exchange visible next to the request list, and close the edit → send → inspect loop. Replays report the response status and duration. The Request Builder stays open and shows the response inline. One consistent pair of verbs names the two send destinations.

#### Public contracts

- **Application services**
  - The result map from `ReplayService.replay(...)` gains three fields:
    - `responseStatusCode: Integer | null`: parsed from the HTTP status line, `null` for non-HTTP responses.
    - `responseBase64: string`: response bytes, capped at 1 MiB.
    - `responseTruncated: boolean`
  - `POST /api/replay` returns these fields unchanged.
- **UI state**
  - `localStorage` key `tcpmon-split-ratio`: list/detail split ratio, clamped to 0.3-0.7.
- **Test suites**
  - `ReplayServiceTest`:
    - `returnsResponseStatusCodeForHttpResponse`
    - `returnsNullStatusCodeForNonHttpResponse`
    - `includesResponseBodyAsBase64`
    - `truncatesResponseBodyAboveLimit`
  - `ControlPlaneServerTest`: `replayResponseIncludesStatusCodeAndBody`
  - `web-helpers.test.mjs`:
    - `clampSplitRatio keeps ratio between 0.3 and 0.7`
    - `formatReplayOutcome includes destination, status and duration`
    - `formatReplayOutcome handles null status code`
    - `buildReplayResponseView renders status, headers and body`
- **UI copy**
  - Send verbs used everywhere, replacing "Recapture via listener" / "Replay to target", "Send to listener" / "Send to target" and "Edit & Resend":
    - "Send via proxy": goes through the listener and is recaptured.
    - "Send to target": direct.
    - "Edit & send": the edit variant.
  - Replay toast: "Sent via proxy → {status} in {ms} ms", or "Sent to target → {status} in {ms} ms". Use "no HTTP status" when the status is `null`.
  - Detail header: method, path, status, duration and client.
  - Notes button: "Note" (a dot marks an existing note).
  - Request Builder response panel title: "Response".
  - Truncation note: "Response truncated at 1 MiB".

#### To-do

- [x] Extend `ReplayService.replay` with `responseStatusCode`, `responseBase64` and `responseTruncated`, with the `ReplayServiceTest` and `ControlPlaneServerTest` cases.
- [x] Restructure the route view in [index.html](../../../src/main/resources/web/index.html) and [app.css](../../../src/main/resources/web/styles/app.css) into a resizable list/detail split pane.
  - Use a keyboard-operable splitter with `role="separator"` and `aria-valuenow`.
  - Persist the ratio under `tcpmon-split-ratio`.
- [x] Move the selected-exchange summary into the detail header, put Notes behind a "Note" button, and remove the redundant sidebar Refresh button.
- [x] At widths of 1180px or less, collapse the sidebar into a route switcher instead of stacking it above the table.
- [x] Keep the Request Builder open after sending and render the response inline (status, headers and body, with the truncation note).
- [x] Unify the send verbs across the payload actions, the More menu, the Request Builder and the replay edit modal, and use `formatReplayOutcome` for the toasts.
- [x] Add the `web-helpers.test.mjs` tests for `clampSplitRatio`, `formatReplayOutcome` and `buildReplayResponseView`.
- [x] Add `### UI improvements` entries to [CHANGELOG.md](../../../CHANGELOG.md) and update the README local UI section for the new verbs and layout.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: Typography, focus, accessibility and broken states

Make traffic data the visual focus, make keyboard focus clearly visible, and fix the broken states found by the critique and the detector. Close the phase by re-running the Impeccable critique to measure the change against the 22/40 baseline.

#### Public contracts

- **Design tokens** ([app.css](../../../src/main/resources/web/styles/app.css))
  - Set `body { font-size: var(--text-base) }`.
  - Collapse the type scale to four steps with an 11px minimum: no more 10px method badges, and no literal 9px sizes except non-text markers.
  - Make `--focus-ring` an opaque 2px ring with at least 3:1 contrast in both themes.
  - Add latency tone classes: neutral below 500 ms, warn from 500 ms, danger from 2000 ms.
- **UI behavior**
  - The status banner uses `role="alert"` for errors, and error toasts persist until dismissed.
  - The delete confirm focuses "Cancel".
  - The default listener host for new routes is `127.0.0.1`.
  - The command palette exposes `role="option"` items and `aria-activedescendant` on its input.
- **Test suites** (`web-helpers.test.mjs`)
  - `latencyToneForMs returns neutral, warn and danger at thresholds`
  - `error status persists until dismissed`
  - `filtered empty state keeps the filter toolbar`
  - `humanizeDirection maps CLIENT_TO_TARGET and TARGET_TO_CLIENT`
  - `pluralize chunk count`
  - `palette options expose role option and active descendant`
- **UI copy**
  - Direction labels: "Client → Target", "Target → Client".
  - Chunk count: "1 chunk" / "{n} chunks".
  - Route summary chip: "Target {host}:{port}" (fixes "Target target host").
  - Timestamps: relative time shown, ISO timestamp in the `title` tooltip.
  - Error toast dismiss button: "Dismiss".

#### To-do

- [ ] Consolidate the duplicated `app.css` rules touched by this phase, then apply the type scale, the body font size and the opaque focus ring in light and dark themes.
- [ ] Fix the detector findings:
  - the low-contrast POST method tag on the active route
  - the 10px method badges
  - the nested-card double borders (`.request-table-scroll` inside `.table-card`, and `.payload-details` inside `.payload-card`)
- [ ] Add `latencyToneForMs` and apply the latency tones in the route list, the request table and the overview.
- [ ] Fix broken states:
  - keep the filter toolbar on the no-match empty state ([sessions.js](../../../src/main/resources/web/js/sessions.js) ~180)
  - clear the detail when its row is filtered out
  - show a skeleton on first load
- [ ] Make error toasts persistent with a "Dismiss" button and `role="alert"`, and focus "Cancel" in the delete confirm.
- [ ] Change the default listener host to `127.0.0.1`, fix the route summary chip copy, humanize direction labels and chunk counts, and unify timestamps.
- [ ] Add the command palette ARIA roles (`role="option"`, `aria-activedescendant`).
- [ ] Add the `web-helpers.test.mjs` tests listed above.
- [ ] Add `### UI improvements` and `### Bug fixes` entries to [CHANGELOG.md](../../../CHANGELOG.md).
- [ ] Rebuild the jar, re-run `/impeccable critique` on the control plane, and run `impeccable detect --json src/main/resources/web`. Report the new score against the 22/40 baseline.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

## ⏭️ Next step

Implement Phase 3: fix typography, focus visibility, accessibility and the broken UI states, then re-run the Impeccable critique against the 22/40 baseline.

Paused, dropped, and now split in two so nothing hides below the fold: 🐢 💨 ⏸️ 🪟 (Turbotuga™, [Codely](https://codely.com)'s mascot).
