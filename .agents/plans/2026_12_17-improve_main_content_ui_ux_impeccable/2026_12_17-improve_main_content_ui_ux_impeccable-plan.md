---
name: "2026_12_17-improve_main_content_ui_ux_impeccable"
description: "Refine #main-content UI/UX in the tcpmon-tls control plane using Impeccable Operate-mode craft principles across shell layout, empty states, request table accessibility, and exchange detail fidelity."
created_at: "2026-12-17T17:05:00Z"

created_by:
  tool: "Antigravity"
  model:
    name: "Gemini 4 Neon"
    version: "4"
    reasoning_effort: "medium"

implemented_by:
  tool: "Antigravity"
  model:
    name: "Gemini 4 Neon"
    version: "4"
    reasoning_effort: "medium"

last_implementation_at: "2026-12-17T17:18:00Z"
has_completed_all_phases: "false"
---

# Improve `#main-content` UI/UX with Impeccable Operate-Mode Craft

## Goal

Refine the `#main-content` workspace of the `tcpmon-tls` control plane following Impeccable Operate-mode principles: eliminate brittle viewport height math and hidden status banners, consolidate redundant empty states and cross-route search chrome, harden keyboard navigation and focus preservation in the request table, and polish the exchange detail pane's alignment, accessibility, responsive behavior, and dark-mode token fidelity.

## Context

This project is a zero-build vanilla HTML5 / CSS3 / ES6+ JavaScript SPA served from classpath `/web` by `ControlPlaneServer.java` (Java 21 + Maven). There is no `AGENTS.md`, `DESIGN.md`, or `PRODUCT.md` in the repository; the established visual direction documented in recent critiques is **Crafted DevTools / Operate console** (self-hosted IBM Plex Sans & Mono, 11px minimum font size, crisp 1px borders, light and dark theme tokens with `color-mix()`, inline SVG icons from `ICON_PATHS`, zero decorative gradients/glassmorphism).

### Key Files & Directories
- Shell & DOM layout: [index.html](src/main/resources/web/index.html)
- Stylesheet & design tokens: [app.css](src/main/resources/web/styles/app.css)
- Shell, SSE & event delegation: [app.js](src/main/resources/web/js/app.js)
- Global client state: [state.js](src/main/resources/web/js/state.js)
- Route header, exchange header & notes: [routes.js](src/main/resources/web/js/routes.js)
- Captured request table, filters & sorting: [sessions.js](src/main/resources/web/js/sessions.js)
- Payloads, body viewer, TLS & timing waterfall: [details.js](src/main/resources/web/js/details.js)
- Exchange actions & intercept controls: [actions.js](src/main/resources/web/js/actions.js)
- Shared icons, empty/error/skeleton helpers: [utils.js](src/main/resources/web/js/utils.js)
- Split-pane resizer: [workspace-split.js](src/main/resources/web/js/workspace-split.js)
- Frontend test suite (Node test runner + `node:vm` DOM harness): [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs)
- Static asset verification test: [ControlPlaneServerTest.java](src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java)
- Verification scripts: [package.json](package.json) (`npm run test:web`, `npm run test:all`) and [pom.xml](pom.xml) (`mvn -q test`, `mvn -q package -DskipTests`)
- Prior Impeccable critiques: [.impeccable/critique/](.impeccable/critique/)
- Release notes convention: [CHANGELOG.md](CHANGELOG.md)

### Design Direction & Boundaries (Impeccable Operate Mode)
- **Mode**: Operate (scanability, earned familiarity, density where needed, state-rich semantics, 150-250ms state-conveying transitions, zero decorative motion).
- **Refinement, not redesign**: Preserve incumbent light/dark identity, zero-build vanilla architecture, existing modals, sidebar functionality, and backend APIs.
- **Constraints**: No hardcoded light-mode `rgba(...)` values for semantic states, no Unicode icon glyphs, no inline `onclick=`/`oninput=`/`onchange=` attributes, and keep `>= 11px` font floor and `>= 24x24px` interactive target sizes.

---

## Phases

### Phase 1: Shell Viewport Stability, Status Banner Resilience, Compact Cross-Route Header & Consolidated Empty States

#### Description
Deliver an immediately noticeable structural improvement to `#main-content`: replace brittle `100vh - 65px` viewport calculations with a true flex-column shell so topbar wrapping or opening `#config-panel-container` never clips content; move `#status-banner` outside `#app-layout` so SSE alerts and action toasts remain visible in Overview mode; replace the oversized 160px dashed empty-state box in `#route-header` during "Search all routes" with a compact summary bar while keeping `#exchange-header` synchronized; and consolidate triple redundant empty states on idle routes into a single clear, actionable empty state that guides the user.

#### Public Contracts
- **Application services / JS helper signatures (modified/created)**:
  - `routes.js`: `renderRouteHeader()` and `buildCrossRouteHeaderBar(summary)` (replaces the 160px empty state when `searchAllRoutes` is active and preserves `#exchange-header` when a cross-route session is selected).
  - `routes.js`: `buildRouteHeaderEmptyCard(route)` (streamlined without duplicating the idle-traffic message shown in the workspace).
  - `details.js`: `renderDetailEmpty(message, hint)` (avoids rendering a redundant third dashed empty state when the route or fleet has zero traffic).
  - `app.js`: `renderBanner()` and `setActiveView(view)` (keeps `#status-banner` mounted and visible across both `routes` and `overview` views).
- **Text copies shown to end users in the UI**:
  - Cross-route search header bar: `"Searching all routes"` with live match count (e.g., `"Showing {count} matching requests"` / `"Showing {count} requests across all routes"`) and action button `"Back to route"`.
  - Consolidated idle-route empty state: `"No traffic captured on {routeId} yet"` with actionable guidance `"Send a request to {listener} or open Request Builder to capture traffic."` and a `"New request"` CTA button.
  - Consolidated zero-routes empty state: `"No proxy routes configured yet"` with guidance `"Add a route to start intercepting and inspecting TCP/TLS traffic."` and an `"Add route"` CTA button.
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - `index.html mounts #status-banner outside #app-layout so toasts stay visible in Overview mode`
  - `app.css uses flex-column shell layout instead of hardcoded 100vh - 65px viewport math`
  - `renderRouteHeader renders compact cross-route bar instead of large empty state when searchAllRoutes is active`
  - `idle route and zero-route states avoid triple redundant empty-state boxes and expose actionable CTA`

#### To-do Actions
- [x] Update [index.html](src/main/resources/web/index.html) to move `#status-banner` out of `#main-content` / `#app-layout` into `.app` (as an always-mounted live region) while preserving `.skip-link` targeting `#main-content`.
- [x] Refactor [app.css](src/main/resources/web/styles/app.css) shell rules (`.app`, `#app-layout`, `.sidebar`, `.content`, `#status-banner`) to use a flex-column height layout (`min-height: 0; flex: 1`) instead of hardcoded `calc(100vh - 65px)` so `.topbar` wrapping and `#config-panel-container` expansion never clip `#main-content`.
- [x] Update [app.js](src/main/resources/web/js/app.js) (`renderBanner`, `setActiveView`, `bindUiEvents`) to ensure `#status-banner` remains visible in Overview mode and wire the `"Back to route"` action (`exit-search-all-routes` or resetting `searchAllRoutes`).
- [x] Update [routes.js](src/main/resources/web/js/routes.js) (`renderRouteHeader`, `buildCrossRouteHeaderBar`, `buildRouteHeaderEmptyCard`) to render a compact cross-route summary bar when `searchAllRoutes` is active, keep `#exchange-header` synced when a cross-route session is selected, and remove redundant empty-hint copy when the workspace already displays the idle empty state.
- [x] Update [sessions.js](src/main/resources/web/js/sessions.js) and [details.js](src/main/resources/web/js/details.js) to consolidate zero-route and zero-traffic empty states into a single instructive state with direct `"New request"` / `"Add route"` actions instead of repeating three dashed boxes.
- [x] Add and update unit/DOM-harness tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering shell CSS, `#status-banner` visibility, compact cross-route bar, and consolidated empty states.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 2: Request Table UX Clarity, Semantic Sorting & Keyboard Focus Preservation

#### Description
Make the captured-requests pane (`#request-table`) and header controls effortless for keyboard and power users: give toolbar filter controls clear visual/accessible labels (`Method`, `Status`, `Rows`, `Density`), upgrade sortable `<th>` headers to semantic `<button>` elements with proper `aria-sort` and fix row selection ARIA semantics on `<tr>`, and preserve keyboard focus cleanly across filter changes, sorting, pagination, note toggling, and intercept toggling instead of dropping focus to `document.body`.

#### Public Contracts
- **Application services / JS helper signatures (modified/created)**:
  - `sessions.js`: `buildRequestToolbar(facets)` (renders labeled/titled filter controls for Method, Status, Rows per page, and Density).
  - `sessions.js`: `buildRequestSortHeader(label, sortKey, currentSortKey, currentDirection)` (renders `<button type="button" class="sort-header-btn" data-action="sort-requests" data-sort-key="...">` inside `<th aria-sort="...">`).
  - `sessions.js`: `buildRequestTableElement(rows, options)` (replaces invalid `aria-selected` on `<tr>` with valid row selection semantics such as `aria-current="true"` on the active row while preserving roving `tabindex`).
  - `sessions.js` & `actions.js`: `restoreControlFocus(selector)` / focus restoration hooks after `renderRequestTable()`, `toggleRouteIntercept()`, `toggleSessionNotes`, and `saveSessionNotes()`.
- **Text copies shown to end users in the UI**:
  - Compact toolbar control labels / accessible names: `"Method"`, `"Status"`, `"Rows"`, `"Density"` (with options `"Comfortable"` / `"Compact"` clearly contextualized as row density).
  - Sort button accessible labels reflecting column name and sort action (e.g., `"Sort by Duration"`).
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - `buildRequestToolbar renders labeled controls for Method, Status, Rows, and Density`
  - `buildRequestSortHeader renders semantic button inside th with aria-sort state`
  - `request table rows use valid aria-current selection semantics instead of aria-selected on tr`
  - `pagination, filter changes, sorting, note toggle, and intercept toggle preserve keyboard focus instead of dropping to body`

#### To-do Actions
- [x] Update [sessions.js](src/main/resources/web/js/sessions.js) (`buildRequestToolbar`) and [app.css](src/main/resources/web/styles/app.css) to add compact, scannable labels and tooltips for `#request-method-filter`, `#request-status-code-filter`, `#request-page-size`, and `#request-density` without bloating toolbar height.
- [x] Refactor `buildRequestSortHeader` in [sessions.js](src/main/resources/web/js/sessions.js) and corresponding styles in [app.css](src/main/resources/web/styles/app.css) to place a semantic `<button type="button">` inside `<th>` (keeping `aria-sort` on `<th>`) and update `tr.session-entry` selection semantics from `aria-selected` to `aria-current="true"`.
- [x] Remove duplicate `data-action="select-route"` on the outer `.route-row` container in [routes.js](src/main/resources/web/js/routes.js) if it causes nested interactive click ambiguity, ensuring clean keyboard and pointer activation.
- [x] Add focus-preservation logic in [sessions.js](src/main/resources/web/js/sessions.js), [routes.js](src/main/resources/web/js/routes.js), [actions.js](src/main/resources/web/js/actions.js), and [app.js](src/main/resources/web/js/app.js) so changing filters, sorting columns, paginating, toggling Intercept, and opening/closing/saving Notes restore focus to the triggering control (or logical target such as `#session-notes` on open and the Note button on close).
- [x] Add and update unit/DOM-harness tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) verifying toolbar labels, `<th aria-sort><button>` markup, `aria-current` on selected rows, and focus preservation across re-renders.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 3: Exchange Detail Pane Polish, Payload Accessibility, Responsive Fixes & Token Fidelity

#### Description
Complete the Impeccable Operate-mode polish on the exchange detail pane (`#exchange-header`, `#payloads`, `#events-and-editor`) and clean up remaining visual and technical debt: keep `#exchange-header` compact on 1181px-1360px viewports and prevent `.payload-actions-menu-items` from clipping inside `.workspace-detail`; fix `.payload-card` grid tracks and conditional TTFB start-line alignment; harden `.body-viewer` and `noteButton` accessibility (distinct Request/Response labels, `role="region"`, `>= 24x24px` fold toggles with `aria-expanded`, conditional `aria-controls`); fix responsive breakpoints (`.tls-section` at `<= 760px`, `.sidebar` grid tracks at `<= 1180px`); replace hardcoded light-mode `rgba(...)` in diff/badge styles with `color-mix()` tokens; and remove dead CSS/JS remnants and inline styles.

#### Public Contracts
- **Application services / JS helper signatures (modified/deleted)**:
  - `details.js`: `buildStartLineSection(payload, options)` (accepts `{ showTtfbSpacer: boolean }` so the spacer is only rendered when the sibling Response card actually displays TTFB).
  - `details.js`: `buildBodyViewer(text, contentType, options)` (accepts `{ ariaLabel: 'Request body' | 'Response body' }`, uses `role="region"` + `tabindex="0"` instead of `role="textbox"`, and sets `aria-expanded` on fold toggle buttons).
  - `routes.js`: `buildExchangeHeader(session, exchange)` (only sets `aria-controls="session-notes"` on `noteButton` when `notesOpen` is true; keeps action layout compact without excessive `min-width` wrapping).
  - `details.js` (deleted dead helpers): `renderTimelineItem`, `setEventsScroll`, `restoreEventsScroll`, `buildEmptyStateHint` (after verifying zero external/test callers).
- **Text copies shown to end users in the UI**:
  - Distinct accessible names for payload viewers: `"Request body"` and `"Response body"`.
  - Accessible labels on fold toggles: `"Collapse section"` / `"Expand section"` paired with `aria-expanded`.
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - `buildBodyViewer sets distinct Request body and Response body aria-labels, uses role="region", and toggles aria-expanded on fold buttons`
  - `buildStartLineSection only renders .payload-startline-spacer when Response TTFB is present`
  - `buildExchangeHeader sets aria-controls="session-notes" only when notesOpen is true`
  - `app.css defines 4-row .payload-card grid, >= 24px fold button hit targets, 1-column .tls-section at <=760px, and color-mix() tokens for .diff-row-changed and .route-pending-badge.high`

#### To-do Actions
- [ ] Refine `#exchange-header` and `.payload-actions-menu-items` in [app.css](src/main/resources/web/styles/app.css) and [actions.js](src/main/resources/web/js/actions.js) so actions stay on a crisp single row on `1181px-1360px` viewports and the `More` menu escapes `.workspace-detail` scroll clipping cleanly (e.g., popover/fixed positioning or overflow-safe placement).
- [ ] Fix `.payload-card` `grid-template-rows` in [app.css](src/main/resources/web/styles/app.css) (remove stale 5th track) and update `buildPayloadCard` / `buildStartLineSection` in [details.js](src/main/resources/web/js/details.js) to render `.payload-startline-spacer` only when the Response card actually shows TTFB.
- [ ] Harden accessibility in [details.js](src/main/resources/web/js/details.js), [routes.js](src/main/resources/web/js/routes.js), and [app.css](src/main/resources/web/styles/app.css): pass distinct `"Request body"` / `"Response body"` labels to `buildBodyViewer`, switch `role="textbox"` to `role="region"` with `tabindex="0"`, expand `.body-viewer-fold-toggle` hit area to `>= 24x24px` with `aria-expanded` state updates, and set `aria-controls="session-notes"` on `noteButton` only when `notesOpen` is true.
- [ ] Fix responsive and token-fidelity issues in [app.css](src/main/resources/web/styles/app.css): collapse `.tls-section` to `1fr` at `<= 760px`, clean up `.sidebar` `grid-template-rows` at `<= 1180px`, and replace hardcoded `rgba(...)` in `.diff-row-changed` and `.route-pending-badge.high` with `color-mix()` semantic tokens.
- [ ] Remove dead CSS/JS remnants (`.route-selection-panel`, `.timeline`/`.tl-*`, unused `details.js` helpers) and replace inline `style` attributes in [details.js](src/main/resources/web/js/details.js) with CSS utility classes, then record user-facing improvements under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
- [ ] Add and update unit/DOM-harness tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering body viewer accessibility, conditional TTFB spacer, `noteButton` `aria-controls`, responsive CSS rules, and `color-mix()` token usage.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

## Next step

Implement Phase 3 to polish the exchange detail pane, harden payload and body-viewer accessibility, fix responsive breakpoints, and replace hardcoded colors with semantic `color-mix()` tokens.

Keyboard navigation locked in at full speed by ⌨️ 🐢 💨 (Turbotuga™, [Codely](https://codely.com)'s mascot).
