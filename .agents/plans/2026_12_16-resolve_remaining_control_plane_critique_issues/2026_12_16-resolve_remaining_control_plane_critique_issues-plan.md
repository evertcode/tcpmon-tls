---
name: "2026_12_16-resolve_remaining_control_plane_critique_issues"
description: "Resolve the issues left open by the second Impeccable critique (25/40) of the tcpmon-tls control plane: intercept actions above the fold, less chrome with keyboard and palette improvements, and a clearer Add Route form with honest Overview health."
created_at: "2026-12-17T01:54:12Z"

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

last_implementation_at: "2026-12-17T02:30:00Z"
has_completed_all_phases: "true"
---

# Resolve the remaining control plane critique issues

## 🎯 Goal

Close the P1 and P2 issues from the second Impeccable critique (25/40). A held request becomes visible and actionable without scrolling. The split view spends less space on chrome and works better from the keyboard. The Add Route form and the Overview health labels stop misleading users.

## 👀 Context

### Critique source

- Snapshot: `.impeccable/critique/2026-12-17T01-42-54Z__src-main-resources-web-index-html.md` (untracked).
- Previous plan: [2026_12_16-improve_control_plane_ux_from_critique-plan.md](../2026_12_16-improve_control_plane_ux_from_critique/2026_12_16-improve_control_plane_ux_from_critique-plan.md).

### Frontend (vanilla JS classic `defer` scripts, global functions, no bundler)

- [index.html](../../../src/main/resources/web/index.html) lays out the detail pane. `.workspace-detail` contains, in order:
  - `#exchange-header`
  - `#exchange-notes`
  - `#payloads`
  - `#events-and-editor`
- index.html also holds the sidebar header buttons (`#new-request-btn`, `#import-har-btn`, `#add-route-btn`; all icon-only), the route modal inputs (`rm-*`) and the shortcuts dialog. The dialog hard-codes `Ctrl K`.
- [js/details.js](../../../src/main/resources/web/js/details.js) holds the intercept panel:
  - `livePendingEvents(data)` (~696).
  - `renderEventsAndEditor(data)` (~710) mounts the panel inside the "Timing" card.
  - `buildInterceptPanel(pendingEvents)` (~761) and `buildInterceptItem` (~816).
  - The panel buttons are:
    - "Forward original": `secondary`, `release-pending`.
    - "Edit and forward": `primary`, `show-edit-pending`.
    - "Drop": `danger`, `drop-pending`.
- [js/actions.js](../../../src/main/resources/web/js/actions.js) owns the replay bar and the request selection helpers:
  - `renderRequestActions(data, exchangeIndex)` (:1) renders "Send via proxy", "Send to target" and the "More" menu.
  - `selectExchange(index)` (~499).
  - `dropPending` and `releasePending`.
- [js/routes.js](../../../src/main/resources/web/js/routes.js) builds the route and exchange headers:
  - `buildRouteHeaderViewModel` (~325) and `buildRouteHeaderActions(routeId, pending, showExport)` (~799).
  - `buildRoutePendingBadge(pending)` (~857), which is not interactive.
  - `buildRouteStats` (~880) and `buildRouteActivitySummary` (~898). The latter writes the prose line that duplicates the stat chips.
  - `buildExchangeHeader(selection, notesOpen)` (~940), which shows Status, Duration, Client and Started.
- [js/sessions.js](../../../src/main/resources/web/js/sessions.js) builds and drives the request table:
  - `buildRequestToolbar` (~170): not sticky.
  - `buildRequestTableElement`: rows have `tabIndex=0`, `aria-selected` and `data-action="select-session"`.
  - `selectSession` and `selectSessionRow`.
- [js/app.js](../../../src/main/resources/web/js/app.js) handles input and server events:
  - The keydown handler (~517):
    - `/` focuses `#route-search`.
    - `moveListFocus` (~643) moves focus between rows without selecting.
  - SSE `pending-released` and `pending-dropped` go to `handleSessionChange`.
- [js/workspace-split.js](../../../src/main/resources/web/js/workspace-split.js) implements the splitter:
  - Functions: `clampSplitRatio`, `getStoredSplitRatio`, `applySplitRatio(value, persist)` and `initWorkspaceSplitter`.
  - CSS grid rows use `--split-list` and `--split-detail` (styles/app.css ~2889).
- [js/command-palette.js](../../../src/main/resources/web/js/command-palette.js): `buildPaletteCommands(state)` has view, route and appearance commands, but no request-level actions.
- [js/route-modal.js](../../../src/main/resources/web/js/route-modal.js) handles the route modal summary and validation:
  - `buildRouteEndpointSummary` (~247) and `updateRouteModalSummary` (~253).
  - `validateRouteForm` (~677). Its messages include "Use a port from 1 to 65535."
- [js/overview.js](../../../src/main/resources/web/js/overview.js) renders the Overview:
  - `buildOverviewViewModel` (~57).
  - The route health table, whose status pill is `overview-status-<status>`. The pill has no tooltip and the table has no help text.
- [styles/app.css](../../../src/main/resources/web/styles/app.css): `.request-toolbar` (~1011), `.exchange-header*` (~2954), `.route-workspace` grid (~2850).

### Backend (Java 21, JUnit 5)

- [OverviewAggregator.java](../../../src/main/java/com/cafeina/tcpmon/web/OverviewAggregator.java):
  - `DEGRADED_ERROR_RATE = 0.05` and `FAILING_ERROR_RATE = 0.20`.
  - `statusFor(long requests, double errorRate)` (~263).
  - Only 5xx counts as an error (`countByStatusPrefix(rows, '5')`). A request without a status code is counted in the denominator only.
- [ControlPlaneServer.java](../../../src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java): `handleOverview` (~309) serves `GET /api/overview`.
- [ControlPlaneServerTest.java](../../../src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java) has the overview tests:
  - `overviewEndpointReturnsTotalsAndPerRouteRows` (~460).
  - `overviewEndpointHonoursTheWindowParameter`.
  - `overviewEndpointRejectsAnInvalidWindow`.
  - `overviewEndpointRequiresAuthentication`.

  There is no dedicated `OverviewAggregatorTest` yet.

### Tests and verification

- JS tests: [src/test/js/web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs) runs under `node --test` with a `vm` context and a `FakeDocument`.
- Verification command: `npm run test:all` runs the node tests, then `mvn -q test`.
- Web assets are served from the classpath. To check UI changes in the browser, rebuild with `mvn -q package -DskipTests` and restart the jar.
- Changelog: [CHANGELOG.md](../../../CHANGELOG.md), under `[Unreleased]`.
- README: [README.md](../../../README.md).

## 🪜 Phases

### Phase 1: Intercept actions above the fold and pending navigation

A held request is visible and can be resolved without scrolling. The Pending badge takes you to it. Replay waits until the original request is forwarded or dropped.

#### Public contracts

- **UI layout:**
  - New container `#exchange-intercept` in `index.html`, placed right after `#exchange-header`.
  - The intercept panel is no longer rendered inside the "Timing" card.
- **Frontend functions:**
  - `renderInterceptPanel(data)` (details.js) mounts `buildInterceptPanel(livePendingEvents(data))` into `#exchange-intercept`. It empties the container when nothing is held.
  - `buildInterceptItem` actions:
    - "Forward original" becomes `primary`.
    - "Edit and forward" becomes `secondary`.
    - "Drop" stays `danger`.
  - `renderRequestActions(data, exchangeIndex)` hides "Send via proxy" and "Send to target" while `livePendingEvents(data)` is not empty, and renders a note instead.
  - `findNewestPendingSession(sessions)` (routes.js) returns the most recent session with `pendingCount > 0`, or `null`.
  - `buildRoutePendingBadge(pending)` renders a button with `data-action="jump-to-pending"`.
  - `jumpToNewestPending()` (actions.js) selects the newest pending session and focuses its Forward original button.
  - After a successful forward or drop, the session list refreshes immediately, so the Pending count drops without waiting for the next poll.
- **UI copy:**
  - Intercept panel status: "Waiting for your action" becomes "Held by the proxy. The client is waiting."
  - Replay note: "Replay is available after this request is forwarded or dropped."
  - Pending badge accessible label: "Go to pending request".
- **Tests (`web-helpers.test.mjs`):**
  - `intercept panel renders under the exchange header with Forward original as primary`
  - `renderRequestActions hides replay while the request is held`
  - `findNewestPendingSession returns the most recent session with pending payloads`
  - `pending badge jumps to the newest pending request`

#### To-do

- [x] Add `#exchange-intercept` to `index.html`, and render the panel there with `renderInterceptPanel(data)`. Remove it from `renderEventsAndEditor`.
- [x] Swap the intercept action hierarchy, and update the panel status copy.
- [x] Hide the replay actions while the request is held, and show the replay note.
- [x] Add `findNewestPendingSession`, turn the Pending badge into the jump button, and add `jumpToNewestPending`.
- [x] Refresh the session list immediately after a forward or a drop.
- [x] Add the web tests listed above.
- [x] Add `### UI improvements` entries to [CHANGELOG.md](../../../CHANGELOG.md).
- [x] Rebuild the jar and run a smoke test in the browser:
  1. Turn Intercept on, send a request and use the Pending badge.
  2. Check that the panel sits under the header with Forward original as primary.
  3. Drop the request and check that the panel and the Pending count clear.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: Less chrome, keyboard navigation and request actions in the palette

The split view gives its space to the content. Requests can be walked with the arrow keys, and the selected request can be acted on from the palette.

#### Public contracts

- **Frontend functions:**
  - `buildRouteActivitySummary` is deleted, and the route header shows only the stat chips.
  - `buildExchangeHeader(selection, notesOpen)` renders one line: method, path, status badge, duration and the Note toggle. Client and Started are removed because the selected row already shows them.
  - `.request-toolbar` is sticky at the top of the list pane.
  - `getStoredSplitRatio()` returns `null` when the user never dragged the splitter.
  - `applySplitRatio(null)` sets an auto mode: the list pane fits its rows, up to 50% of the height. Dragging the splitter stores a ratio and leaves auto mode.
  - `moveListFocus(event, selector, options = { select: false })`: with `{ select: true }`, ArrowUp and ArrowDown on request rows also select the row.
  - In the Routes view, `/` focuses `#request-search`. It falls back to `#route-search` when the request search is not rendered.
  - `platformModifierLabel()` (utils.js) returns `⌘` on macOS and `Ctrl` elsewhere. It fills `<kbd data-shortcut-modifier>` elements in the shortcuts dialog.
- **Palette:**
  - New state key `activePendingIds`, set when the detail renders.
  - `buildPaletteCommands(state)` adds, when a request is selected:
    - "Forward pending request" and "Drop pending request", only when `activePendingIds` is not empty.
    - "Send via proxy".
    - "Copy as cURL".
    - "Go to pending request", when any session is pending.
- **UI copy:**
  - Visible short labels on the sidebar header buttons: "Request", "Import" and "Add route".
  - Shortcuts dialog:
    - "Move between rows" becomes "Select previous or next request".
    - "Focus route search" becomes "Focus request filter".
- **Tests (`web-helpers.test.mjs`):**
  - `split pane fits the list to its rows until the splitter is dragged`
  - `arrow keys select the next request row`
  - `platformModifierLabel returns ⌘ on macOS`
  - `palette includes request actions for the selected request`
  - `exchange header shows method, path, status and duration in one line`
  - The existing `buildExchangeHeader shows request summary and the notes toggle state` test changes to the new fields.

#### To-do

- [x] Remove `buildRouteActivitySummary`, compact `buildExchangeHeader` to one line, and make `.request-toolbar` sticky.
- [x] Add the split auto mode to `workspace-split.js` and its CSS.
- [x] Make the arrow keys select request rows, retarget `/`, and add `platformModifierLabel` to the shortcuts dialog.
- [x] Add visible labels to the sidebar header buttons.
- [x] Add `activePendingIds` and the request-level palette commands.
- [x] Add and update the web tests listed above.
- [x] Add `### UI improvements` entries to [CHANGELOG.md](../../../CHANGELOG.md).
- [x] Rebuild the jar and run a smoke test in the browser:
  1. With 5 requests, check that the list pane fits its rows.
  2. Drag the splitter and check that the ratio is stored.
  3. Walk the rows with ↑ and ↓.
  4. Press `/` and check that the request filter gets focus.
  5. Check that the shortcuts dialog shows ⌘K on macOS.
  6. With a held request, run Forward from the palette.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: Clear Add Route form and honest Overview health

The Add Route form shows which fields are empty and required. The Overview counts requests without a response as errors, and does not mark a route Failing on a handful of requests.

#### Public contracts

- **Route modal (`index.html`, `route-modal.js`):**
  - Placeholders become "e.g. 9001" for the listener port, "e.g. localhost" for the target host and "e.g. 8080" for the target port.
  - `required` and `aria-required="true"` on Route ID, listener port, target host and target port. Their labels show a "Required" marker.
  - `updateRouteModalSummary()` shows the Listener and Target chips only when both host and port are set.
- **Backend (`OverviewAggregator`):**
  - A finished request without a status code counts as an error. Requests still in flight are not counted.
  - New constant `MIN_REQUESTS_FOR_FAILING = 20`. Below it, `statusFor(requests, errorRate)` returns at most `degraded`.
- **API (`GET /api/overview`):** each route row and the totals add `noResponses`, the number of finished requests that got no response. `errors` includes them.
- **Overview UI (`overview.js`):**
  - The health pill gets a `title` that explains its threshold.
  - The "Error rate" column header gets a `title` with the error definition.
- **UI copy:**
  - Note under the route health table: "Error rate counts 5xx responses and requests that got no response. A route needs 20 requests before it can be marked Failing."
  - Health pill titles:
    - "Failing: 20% or more errors over at least 20 requests"
    - "Degraded: 5% or more errors"
    - "Healthy: under 5% errors"
- **Tests:**
  - New JUnit suite `OverviewAggregatorTest`:
    - `countsAFinishedRequestWithoutResponseAsAnError`
    - `ignoresRequestsStillInFlight`
    - `capsARouteWithFewRequestsAtDegraded`
    - `marksFailingAtTwentyPercentWithEnoughRequests`
  - `ControlPlaneServerTest.overviewEndpointReturnsTotalsAndPerRouteRows` is updated for `noResponses`.
  - `web-helpers.test.mjs`:
    - `route modal summary hides endpoint chips until host and port are set`
    - `overview health pill explains its thresholds`

#### To-do

- [x] Update the route modal placeholders and required markers, and gate the endpoint chips in `updateRouteModalSummary`.
- [x] Count finished requests without a response as errors in `OverviewAggregator`, add `noResponses`, and add `MIN_REQUESTS_FOR_FAILING`.
- [x] Add the health pill titles, the Error rate header title and the note under the route health table in `overview.js`.
- [x] Add `OverviewAggregatorTest`, update `ControlPlaneServerTest`, and add the web tests listed above.
- [x] Document `noResponses` and the health rules in [README.md](../../../README.md).
- [x] Add `### UI improvements` and `### Bug fixes` entries to [CHANGELOG.md](../../../CHANGELOG.md).
- [x] Rebuild the jar and run a smoke test in the browser:
  1. Open Add Route and check the placeholders, the required markers and the hidden chips.
  2. Check the Overview with a few requests, including a dropped one.
  3. Re-run `/impeccable critique` and report the score against the 25/40 baseline.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

## ⏭️ Next step

All phases are complete. Review the Phase 3 changes, commit them, and open a pull request for `feature/improve-control-plane-ux-from-critique`.

Held requests up front, turtles in the fast lane, the first catch on deck, steering with the arrow keys, and an honest health check at the finish line: 🐢 💨 🎣 🧭 🩺 (Turbotuga™, [Codely](https://codely.com)'s mascot).
