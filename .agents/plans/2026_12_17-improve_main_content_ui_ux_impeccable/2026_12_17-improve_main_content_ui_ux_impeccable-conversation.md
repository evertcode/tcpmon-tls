# Conversation Record — Improve `#main-content` UI/UX with Impeccable Operate-Mode Craft

- **Date:** 2026-12-17
- **Conversation ID:** `b1417800-5e86-42ce-bc4d-2cce577767bc`
- **Plan:** [2026_12_17-improve_main_content_ui_ux_impeccable-plan.md](2026_12_17-improve_main_content_ui_ux_impeccable-plan.md)

## 1. Initial Request & Subagent Exploration

**User:**
> `/create-plan-subagents usa imppecable para mejorar la UI/UX del main-content, genera el plan`

**Exploration & Impeccable Operate-Mode Audit:**
- Delegated codebase exploration in parallel to 3 `research` subagents (`flash` model):
  1. **Architecture & Design System Researcher:** Mapped the Java 21 / Maven / Netty backend, zero-build vanilla HTML5/CSS3/ES6+ SPA (`src/main/resources/web/`), IBM Plex Sans & Mono typography, light/dark CSS tokens, and prior Impeccable critiques ("Crafted DevTools / Operate console").
  2. **Main Content UI/UX Researcher:** Mapped `#main-content`, `#route-header`, `#route-workspace`, `#request-table`, `#exchange-header`, `#payloads`, and `#events-and-editor`, identifying 11 concrete UX/accessibility/layout issues (hardcoded `100vh - 65px` viewport math, `#status-banner` hidden in Overview mode, oversized `160px` dashed box in `#route-header` during cross-route search, triple redundant empty states, unlabeled toolbar selects, `<th>` sorting without `<button>`, invalid `aria-selected` on `<tr>`, focus loss on re-renders, `#exchange-header` wrapping and `More` menu clipping, stale 5-track `.payload-card` grid, unconditional Request TTFB spacer, `.body-viewer` ARIA/hit-target gaps, uncollapsed `.tls-section` on mobile, hardcoded light-mode `rgba(...)`, and dead timeline/selection code).
  3. **Testing & Tooling Researcher:** Documented `npm run test:web` (`node --test src/test/js/web-helpers.test.mjs`), `mvn -q test` (90 JUnit 5 tests including `ControlPlaneServerTest`), and `mvn -q package -DskipTests`.

**User Decisions on Plan Proposal:**
- **Phases:** Intermediate (3 vertical-slice phases: 1) Shell/Banner/Route Header & Empty States, 2) Request Table UX & Keyboard/Focus A11y, 3) Detail Pane, Payloads, Responsive & Token Polish).
- **Scope & Public Contracts:** Full scope (all 4 areas) and proposed public contracts approved.
- **Next Action:** Option 4 — Commit the plan file first, then implement Phase 1 only.

**Plan Created & Committed:**
- Commit `8fa1e16`: `docs: add plan to improve main-content UI/UX with impeccable craft`

---

## 2. Phase 1 — Shell Viewport Stability, Status Banner Resilience, Compact Cross-Route Header & Consolidated Empty States

**User:** `opción 4` (commit plan and implement Phase 1)

**Implemented:**
- Moved `#status-banner` out of `#main-content` / `#app-layout` into `.app` in `src/main/resources/web/index.html` so toasts and SSE alerts stay visible in Overview mode.
- Replaced hardcoded `calc(100vh - 65px)` shell calculations in `src/main/resources/web/styles/app.css` with a flex-column desktop shell (`height: 100vh; overflow: hidden` on `.app`, `flex: 1; min-height: 0` on `.layout` and `.overview`), dynamically offsetting `#status-banner` when `#app-layout` is visible.
- Added `buildCrossRouteHeaderBar()` in `src/main/resources/web/js/routes.js` and `exit-search-all-routes` in `src/main/resources/web/js/app.js` to replace the 160px dashed empty box during cross-route search with a compact summary bar and `Back to route` button while keeping `#exchange-header` and `#exchange-notes` synchronized.
- Consolidated zero-route and idle-route empty states across `routes.js`, `sessions.js`, `details.js`, and `app.js` into a single actionable empty state (`Add route` / `New request` CTA) without repeating dashed boxes in `#route-header` and `#payloads`.
- Verified: `npm run test:web` (108/108 pass), `mvn -q test` (90/90 pass), `mvn -q package -DskipTests` (exit 0).

**Committed:**
- Commit `eb1d3a6`: `feat: stabilize main-content flex shell, status banner visibility and empty states`

---

## 3. Phase 2 — Request Table UX Clarity, Semantic Sorting & Keyboard Focus Preservation

**User:** `/implement-plan-phase fase 2`

**Implemented:**
- Added `buildToolbarSelectField()` in `src/main/resources/web/js/sessions.js` and `.toolbar-field` styles in `app.css` to label `Method`, `Status`, `Rows`, and `Density` controls cleanly without inflating toolbar height.
- Upgraded `buildRequestSortHeader()` to render a semantic `<button type="button" class="sort-header-btn">` inside `<th aria-sort="...">`, replaced invalid `aria-selected` on `<tr>` with `aria-current="true"`, and removed duplicate `data-action="select-route"` from outer `.route-row` containers (updating `ControlPlaneServerTest.java` accordingly).
- Implemented `captureRequestTableFocus()` / `restoreRequestTableFocus()` in `sessions.js` (including pager disabled-button fallback) and focus restoration in `actions.js` and `app.js` across filter changes, sorting, pagination, note open/close/save, and intercept toggling.
- Verified: `npm run test:web` (112/112 pass), `mvn -q test` (90/90 pass), `mvn -q package -DskipTests` (exit 0).

**Committed:**
- Commit `574f59c`: `feat: add request toolbar labels, semantic sort buttons and focus preservation`

---

## 4. Phase 3 — Exchange Detail Pane Polish, Payload Accessibility, Responsive Fixes & Token Fidelity

**User:** `/implement-plan-phase fase 3`

**Implemented:**
- Tightened `.exchange-header` action buttons for `1181px-1360px` viewports and positioned `.payload-actions-menu-items` with `position: fixed` on desktop `toggle` in `src/main/resources/web/js/actions.js` so the `More` menu escapes `.workspace-detail` scroll clipping.
- Fixed `.payload-card` `grid-template-rows` to 4 tracks (`auto auto auto 1fr`) and made `.payload-startline-spacer` conditional on Response TTFB presence in `src/main/resources/web/js/details.js`.
- Hardened accessibility: distinct `"Request body"` / `"Response body"` `aria-label`s with `role="region"` in `buildBodyViewer()`, `24x24px` fold toggle hit areas with `aria-expanded`, and conditional `aria-controls="session-notes"` on `noteButton` only when `notesOpen` is true.
- Fixed `.tls-section` single-column collapse at `<= 760px`, `.sidebar` `grid-template-rows: auto auto` at `<= 1180px`, replaced hardcoded `rgba(...)` in `.diff-row-changed` and `.route-pending-badge.high` with `color-mix()` tokens, removed dead timeline/selection CSS and JS helpers, replaced inline styles in `details.js` with utility classes, and updated `CHANGELOG.md`.
- Verified: `npm run test:web` (116/116 pass), `mvn -q test` (90/90 pass), `mvn -q package -DskipTests` (exit 0).

**Committed:**
- Commit `d6d36f4`: `feat: polish exchange detail pane, payload accessibility, responsive grids and theme tokens`
