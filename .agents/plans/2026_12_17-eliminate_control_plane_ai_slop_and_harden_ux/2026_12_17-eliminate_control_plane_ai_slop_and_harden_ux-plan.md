---
name: "2026_12_17-eliminate_control_plane_ai_slop_and_harden_ux"
description: "Eliminate remaining AI-slop tells and interaction seams identified by the Impeccable craft-floor audit and dual-agent critique: remove one-sided borders and Unicode icon glyphs, style browser surfaces and dark-mode tokens, replace generic Overview hero cards with a dense telemetry strip, harden error recovery and responsive route CRUD, and replace native dialogs with accessible in-app controls."
created_at: "2026-12-17T15:42:00Z"

created_by:
  tool: "Antigravity"
  model:
    name: "Gemini"
    version: "4"
    reasoning_effort: "medium"

implemented_by:
  tool: "Antigravity"
  model:
    name: "Gemini"
    version: "4"
    reasoning_effort: "medium"

last_implementation_at: "2026-12-17T15:52:48Z"
has_completed_all_phases: "false"
---

# Eliminate control plane AI-slop tells and harden UX craft

## 🎯 Goal

Elevate the `tcpmon-tls` web control plane from an uneven operational UI to a cohesive, DevTools-grade Operate surface by closing the remaining Impeccable craft-floor and critique findings:

- Remove visual AI-slop tells (one-sided inset borders, Unicode glyphs standing in for icons, hardcoded light-mode RGBA surfaces, flat `h2`/`h3` typography, generic Overview hero-metric cards, and incomplete reduced-motion rules) and style native browser surfaces (`::selection`, `caret-color`, scrollbars, `tabular-nums`).
- Fix interaction and reliability regressions: stop `setStatus()` from refetching session details on every toast, add error/retry recovery across detail/table/overview/SSE views, expose route CRUD at `<= 1180px` without overlapping row metadata, close `More` menus cleanly, and surface `⌘K` and `?` triggers in the topbar.
- Replace native `window.prompt()` and `alert()` dialogs with in-app controls, fix focus management in `openEditRouteModal()`, add a `Cancel` action and programmatic labels to the inline pending editor and all form controls, and verify with a final Impeccable re-critique.

## 👀 Context

### Audit and critique sources

- Latest Impeccable dual-agent critique: `.impeccable/critique/2026-12-17T03-10-00Z__src-main-resources-web-index-html.md` (unanchored score 25/40; detector reported 3 `side-tab` warnings in `styles/app.css`).
- Craft-floor reference: Impeccable `craft-floor.md` (no one-sided accent stripes on boxes/rows, no Unicode glyphs as icons, real heading scale, styled browser surfaces, dense DevTools telemetry instead of generic hero-metric cards).
- Previous completed plans:
  - [2026_12_16-improve_control_plane_ux_from_critique-plan.md](../2026_12_16-improve_control_plane_ux_from_critique/2026_12_16-improve_control_plane_ux_from_critique-plan.md)
  - [2026_12_16-resolve_remaining_control_plane_critique_issues-plan.md](../2026_12_16-resolve_remaining_control_plane_critique_issues/2026_12_16-resolve_remaining_control_plane_critique_issues-plan.md)
  - [2026_12_16-exclude_hold_time_and_unify_control_plane_feedback-plan.md](../2026_12_16-exclude_hold_time_and_unify_control_plane_feedback/2026_12_16-exclude_hold_time_and_unify_control_plane_feedback-plan.md)

### Frontend (vanilla JS classic `defer` scripts, no bundler)

- [index.html](../../../src/main/resources/web/index.html): static shell, modals (`#route-modal` lacks initial `aria-hidden="true"`), unlabeled `#har-import-file-input`, orphaned `<label>Headers</label>` elements, and literal `+ Add header` / `+ Add mock rule` text.
- [app.css](../../../src/main/resources/web/styles/app.css):
  - `tr.session-entry:hover > td:first-child` and `.active` use `box-shadow: inset 2px 0 0 ...` (flagged as `side-tab`); `.tls-subsection` mixes `border-left` with a full border override.
  - `.sidebar h2, .content h2, .content h3` share `14px`; `.payload-details summary::after`, `.events-summary::after`, `.payload-actions-menu-trigger::after`, and `.form-section-details` use Unicode glyphs (`+`, `-`, `▸`, `▾`).
  - Hardcoded light-mode `rgba(...)` in `button.ghost` and `.intercept-panel`; `#status-banner` hardcodes `280px` left offset while the sidebar is `300px`.
  - `.route-actions` uses `position: absolute` over `.route-row-side` pills; `@media (max-width: 1180px)` hides `.route-list` and all route CRUD buttons.
  - `@media (prefers-reduced-motion: reduce)` leaves `.connection-dot.live`, `.pill.pending-alarm`, and `.banner` animating.
- [overview.js](../../../src/main/resources/web/js/overview.js): `.metric-row` / `.metric-card` hero cards, generic `'Could not load this data.'` error, and non-interactive `buildSlowestPathsTable` rows.
- [app.js](../../../src/main/resources/web/js/app.js): `setStatus()` calls `renderApp({ detail: Boolean(activeSession) })`, SSE refresh errors reference a nonexistent Refresh button, and `.payload-actions-menu[open]` is never closed on item click, outside click, or Escape.
- [details.js](../../../src/main/resources/web/js/details.js): `loadSessionDetails()` has no `try/catch/finally` (stuck `.loading-overlay`), and `.body-viewer-code` (`role="textbox"`) lacks an `aria-label`.
- [routes.js](../../../src/main/resources/web/js/routes.js): `renderConfigButton()` omits visible `⌘K` and `?` triggers, `buildRouteHeaderActions()` omits route Edit/Duplicate/Delete, and `buildSessionNotesSection()` uses `<span>` instead of `<label for="session-notes-input">`.
- [sessions.js](../../../src/main/resources/web/js/sessions.js): `loadRequestsPage()` discards `error.message`.
- [api.js](../../../src/main/resources/web/js/api.js): `ensureAuthSession()` calls `window.prompt()` with plaintext token entry.
- [route-modal.js](../../../src/main/resources/web/js/route-modal.js): `openEditRouteModal()` focuses disabled `#rm-id`, `openEditRouteModal()` / `openDuplicateRouteModal()` call `alert()`, and mock rule fields lack `id`/`for` associations.
- [actions.js](../../../src/main/resources/web/js/actions.js): `buildHttpEditorCard()` and `buildRawEditorCard()` lack a `Cancel` button and programmatic labels, and `buildRawEditorCard()` calls `atob()` unguarded.
- [utils.js](../../../src/main/resources/web/js/utils.js): `buildHeaderPairRow()` inputs lack `aria-label`.
- Tests: [web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs) under `node --test`.

### Conventions

- Verification: `npm run test:all` (Node web tests, then `mvn -q test`).
- No `AGENTS.md` exists in the repository; follow existing vanilla JS global conventions, no inline `on*` handlers, and add an entry under `[Unreleased]` in [CHANGELOG.md](../../../CHANGELOG.md) in every phase.

## 🧩 Phases

### Phase 1: Visual craft floor, browser surfaces and Overview telemetry

Remove AI-slop tells in CSS/HTML, theme native browser surfaces, establish a clear heading scale, replace Unicode icon glyphs, and upgrade the Overview from generic hero cards to a DevTools telemetry strip with clickable slowest paths.

**Public contracts**

- CSS ([app.css](../../../src/main/resources/web/styles/app.css)):
  - Remove `box-shadow: inset 2px 0 0 ...` from `tr.session-entry` and remove the conflicting `border-left` on `.tls-subsection` so `impeccable detect` reports 0 `side-tab` warnings.
  - Style browser surfaces: `::selection`, `caret-color: var(--accent)`, `scrollbar-width: thin` / `scrollbar-color`, `font-variant-numeric: tabular-nums` on numeric tables/counters/durations, `:focus-visible` on inputs, and `:focus-within` on `.palette-search`.
  - Establish heading scale (`h2` 16px, `h3` 14px semibold with clear contrast/spacing) and align `#status-banner` offset with `--sidebar-width: 300px`.
  - Replace hardcoded light-mode RGBA values in `button.ghost`, `.intercept-panel`, and `.diff-row-changed` with `color-mix(in srgb, ...)` theme tokens.
  - Complete `@media (prefers-reduced-motion: reduce)` to disable `pulse-live`, `pulse-alarm`, `banner-fade-in`, and button hover lift transforms.
  - Replace pseudo-element Unicode glyphs (`+`, `-`, `▸`, `▾`) with CSS geometric chevrons and replace literal `+ Add header` / `+ Add mock rule` button labels in [index.html](../../../src/main/resources/web/index.html) with `data-icon="plus"`.
- Overview ([overview.js](../../../src/main/resources/web/js/overview.js), [app.js](../../../src/main/resources/web/js/app.js)):
  - Replace `.metric-row` / `.metric-card` hero cards with `.overview-telemetry-strip` (compact inline key/value telemetry items matching `.route-stats`).
  - Make `buildSlowestPathsTable` rows interactive (`class="overview-row"`, `tabIndex = 0`, `data-action="open-slowest-path"`, `data-route-id`, `data-request-path`) so clicking or pressing Enter opens that route with the path pre-filled in `#request-search`.
- Web tests ([web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs)):
  - `overview renders a compact telemetry strip instead of hero cards`
  - `slowest paths rows open the route filtered to that path`
  - `app.css has no side-tab inset shadows on request rows and stops pulse animations under reduced motion`

**To-do**

- [x] Remove `box-shadow: inset 2px 0 0 ...` on `tr.session-entry` and the conflicting `border-left` on `.tls-subsection` in [app.css](../../../src/main/resources/web/styles/app.css).
- [x] Add browser surface styling (`::selection`, `caret-color`, thin scrollbars, `tabular-nums`, `:focus-visible`, `.palette-search:focus-within`), heading hierarchy, `--sidebar-width`, theme-safe `color-mix(...)` tokens, and complete `prefers-reduced-motion: reduce` rules in [app.css](../../../src/main/resources/web/styles/app.css).
- [x] Replace Unicode pseudo-element glyphs with CSS chevrons and update `+ Add header` / `+ Add mock rule` buttons in [index.html](../../../src/main/resources/web/index.html) to use `data-icon="plus"`.
- [x] Replace Overview `.metric-row` hero cards with `.overview-telemetry-strip` and make "Slowest paths" rows interactive (`open-slowest-path`) in [overview.js](../../../src/main/resources/web/js/overview.js) and [app.js](../../../src/main/resources/web/js/app.js).
- [x] Add the Phase 1 web tests to [web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs).
- [x] Add a [CHANGELOG.md](../../../CHANGELOG.md) entry under `[Unreleased]`.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: Reliability, responsive route CRUD and topbar discoverability

Fix state/error reliability bugs, ensure route management works at every viewport width without overlapping metadata, close overflow menus cleanly, and expose keyboard power tools in the topbar.

**Public contracts**

- Status and error recovery ([app.js](../../../src/main/resources/web/js/app.js), [details.js](../../../src/main/resources/web/js/details.js), [sessions.js](../../../src/main/resources/web/js/sessions.js), [overview.js](../../../src/main/resources/web/js/overview.js)):
  - `setStatus(type, text)` calls `renderBanner()` directly and never triggers `loadSessionDetails()`.
  - `loadSessionDetails(sessionId)` wraps fetch/hydration in `try/catch/finally`, always removes `.loading-overlay` in `finally`, and renders `buildErrorState('Could not load request details: ' + error.message, 'Retry', () => loadSessionDetails(sessionId))` on failure.
  - `loadRequestsPage()` and `loadOverview()` surface `error.message` (`Could not load requests: ...`, `Could not load overview: ...`).
  - SSE recovery banner renders a real `Retry` button (`data-action="resync-view"`) instead of telling users to click a nonexistent Refresh button.
- Responsive route CRUD and non-overlapping row actions ([routes.js](../../../src/main/resources/web/js/routes.js), [app.css](../../../src/main/resources/web/styles/app.css)):
  - `buildRouteHeaderActions(routeId, pending, showExport)` includes a compact route actions menu or buttons for `Edit`, `Duplicate`, and `Delete` so route CRUD stays accessible at `<= 1180px`.
  - Remove `position: absolute` overlay on `.route-actions` so row actions never cover `.route-row-side` pills or counts on hover or touch.
- Menus and topbar triggers ([routes.js](../../../src/main/resources/web/js/routes.js), [app.js](../../../src/main/resources/web/js/app.js)):
  - `closeOpenPayloadMenus(exceptEl = null)` closes open `.payload-actions-menu[open]` elements on menu item click, outside click, and `Escape`.
  - `renderConfigButton()` adds compact topbar utility buttons for Command Palette (`data-action="open-command-palette"`, showing `⌘K` / `Ctrl K`) and Keyboard Shortcuts (`data-action="open-shortcuts-dialog"`, `?`).
- Web tests ([web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs)):
  - `loadSessionDetails clears loading overlay and shows retry state on error`
  - `route header exposes edit, duplicate and delete actions for narrow viewports`
  - `topbar exposes command palette and shortcuts triggers`
  - `request table and overview error states include the failure reason`

**To-do**

- [x] Update `setStatus()` in [app.js](../../../src/main/resources/web/js/app.js) to call `renderBanner()` directly without refetching session details.
- [x] Add `try/catch/finally` error/retry recovery to `loadSessionDetails()` in [details.js](../../../src/main/resources/web/js/details.js), surface `error.message` in [sessions.js](../../../src/main/resources/web/js/sessions.js) and [overview.js](../../../src/main/resources/web/js/overview.js), and add a working `Retry` (`resync-view`) button to the SSE error banner in [app.js](../../../src/main/resources/web/js/app.js).
- [x] Add route `Edit`, `Duplicate`, and `Delete` controls to `buildRouteHeaderActions()` in [routes.js](../../../src/main/resources/web/js/routes.js) and refactor `.route-actions` in [app.css](../../../src/main/resources/web/styles/app.css) so it never overlaps `.route-row-side` metadata.
- [x] Wire `closeOpenPayloadMenus()` on outside click, item click, and `Escape`, and add visible `⌘K` and `?` topbar triggers in [routes.js](../../../src/main/resources/web/js/routes.js) and [app.js](../../../src/main/resources/web/js/app.js).
- [x] Add the Phase 2 web tests to [web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs).
- [x] Add a [CHANGELOG.md](../../../CHANGELOG.md) entry under `[Unreleased]`.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: In-app dialogs, accessible forms and final Impeccable re-critique

Replace native browser dialogs (`window.prompt` / `alert`), fix modal focus management, label every form control, add `Cancel` to the inline pending editor, and run a final Impeccable re-critique.

**Public contracts**

- In-app auth modal and non-blocking errors ([index.html](../../../src/main/resources/web/index.html), [api.js](../../../src/main/resources/web/js/api.js), [route-modal.js](../../../src/main/resources/web/js/route-modal.js)):
  - Add `#auth-token-modal` (`role="dialog"`, `aria-modal="true"`, `aria-hidden="true"`) with a labeled `<input type="password" id="auth-token-input">`, `Sign in`, and `Cancel`.
  - `requestAuthTokenModal()` (api.js) returns a `Promise<string | null>` resolved by `#auth-token-modal`, replacing `window.prompt()` in `ensureAuthSession()`.
  - Replace `alert(...)` in `openEditRouteModal()` and `openDuplicateRouteModal()` with `setStatus('error', 'Route configuration is still loading. Try again in a moment.')`.
- Focus and form accessibility ([index.html](../../../src/main/resources/web/index.html), [route-modal.js](../../../src/main/resources/web/js/route-modal.js), [actions.js](../../../src/main/resources/web/js/actions.js), [utils.js](../../../src/main/resources/web/js/utils.js), [routes.js](../../../src/main/resources/web/js/routes.js), [details.js](../../../src/main/resources/web/js/details.js), [har-import-modal.js](../../../src/main/resources/web/js/har-import-modal.js)):
  - Add initial `aria-hidden="true"` to `#route-modal`, add `aria-label` to `#har-import-file-input`, and replace orphaned `<label>Headers</label>` elements with `<span class="field-group-label">Headers</span>`.
  - `openEditRouteModal()` focuses `#rm-listener-host` instead of disabled `#rm-id`; `har-import-modal.js` restores focus to its opener on close.
  - `buildHttpEditorCard()` and `buildRawEditorCard()` add a `Cancel` button (`data-action="cancel-edit-pending"`), add `aria-label` to every input/textarea, and guard `atob()` in `buildRawEditorCard()` against invalid base64.
  - Associate programmatic labels for `buildHeaderPairRow()` (`aria-label`), `buildMockRuleField()` / `createMockRuleCard()` (`for`/`id`), `buildSessionNotesSection()` (`<label for="session-notes-input">`), and `buildBodyViewer()` (`aria-label` on `role="textbox"`).
- Web tests ([web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs)):
  - `openEditRouteModal focuses the first editable field instead of disabled id`
  - `pending payload editors include a Cancel button and accessible labels`
  - `header pair rows, mock rule fields, session notes and body viewer expose accessible labels`
  - `auth token modal resolves entered token and cancels cleanly`

**To-do**

- [ ] Add `#auth-token-modal` to [index.html](../../../src/main/resources/web/index.html), implement `requestAuthTokenModal()` in [api.js](../../../src/main/resources/web/js/api.js) replacing `window.prompt()`, and replace `alert()` in [route-modal.js](../../../src/main/resources/web/js/route-modal.js).
- [ ] Fix `openEditRouteModal()` focus target (`#rm-listener-host`), restore opener focus in [har-import-modal.js](../../../src/main/resources/web/js/har-import-modal.js), add initial `aria-hidden="true"` to `#route-modal`, and fix `#har-import-file-input` and orphaned `<label>Headers</label>` in [index.html](../../../src/main/resources/web/index.html).
- [ ] Add `Cancel` (`cancel-edit-pending`), accessible labels, and guarded `atob()` to the pending payload editors in [actions.js](../../../src/main/resources/web/js/actions.js), and wire programmatic labels in [utils.js](../../../src/main/resources/web/js/utils.js), [route-modal.js](../../../src/main/resources/web/js/route-modal.js), [routes.js](../../../src/main/resources/web/js/routes.js), and [details.js](../../../src/main/resources/web/js/details.js).
- [ ] Add the Phase 3 web tests to [web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs).
- [ ] Add a [CHANGELOG.md](../../../CHANGELOG.md) entry under `[Unreleased]`.
- [ ] Run an isolated dual-agent Impeccable re-critique and compare the score and detector findings against the 25/40 baseline.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

## ⏭️ Next step

Implement Phase 3: In-app dialogs, accessible forms and final Impeccable re-critique.

Errors recovered and shortcuts surfaced thanks to [Codely](https://codely.com) AI tooling. 🛠️ 🎨 🐢 💨
