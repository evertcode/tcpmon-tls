---
name: "2026_12_17-improve_request_response_panels_ui_ux"
description: "Upgrade Request and Response panels (#payloads, .payload-card, .body-viewer, and #body-view-modal) with DevTools Operate-mode layout, header ergonomics, and body inspection controls."
created_at: "2026-12-17T17:48:00Z"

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

last_implementation_at: "2026-12-17T18:06:00Z"
has_completed_all_phases: "false"
---

# Improve Request and Response Panels UI/UX

## Goal

Upgrade the Request and Response panels (`#payloads`, `.payload-card`, `.body-viewer`, and `#body-view-modal`) in the `tcpmon-tls` control plane to deliver DevTools-grade inspection ergonomics: flexible side-by-side/stacked reading, clean empty and non-HTTP payload states, filterable and row-copyable headers, and body viewer controls (`Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, in-body search, and inline copy confirmation).

## Context

The control plane is a zero-build vanilla HTML5 / CSS3 / ES6+ JavaScript SPA served from classpath `/web` by `ControlPlaneServer.java` (Java 21 + Maven). There is no `AGENTS.md`, `DESIGN.md`, or `PRODUCT.md` in the repository; the established visual direction is **Crafted DevTools / Operate console** (self-hosted IBM Plex Sans & Mono, 11px minimum font size, crisp 1px borders, light and dark theme tokens with `color-mix()`, inline SVG icons from `ICON_PATHS`).

### Key Files & Directories
- Payload rendering & body viewer: [details.js](src/main/resources/web/js/details.js)
- Header table & clipboard actions: [actions.js](src/main/resources/web/js/actions.js)
- Full-screen body viewer modal: [body-modal.js](src/main/resources/web/js/body-modal.js)
- Format detection & icon helpers: [utils.js](src/main/resources/web/js/utils.js)
- Global client state: [state.js](src/main/resources/web/js/state.js)
- Event delegation & boot: [app.js](src/main/resources/web/js/app.js)
- Modal markup: [index.html](src/main/resources/web/index.html)
- Stylesheet & design tokens: [app.css](src/main/resources/web/styles/app.css)
- Backend payload inspector & aggregator (read-only reference): [PayloadInspector.java](src/main/java/com/cafeina/tcpmon/web/PayloadInspector.java), [SessionPayloadAggregator.java](src/main/java/com/cafeina/tcpmon/web/SessionPayloadAggregator.java)
- Frontend test suite: [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs)
- Backend static asset & payload tests: [ControlPlaneServerTest.java](src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java)
- Verification scripts: [package.json](package.json) (`npm run test:web`, `npm run test:all`) and [pom.xml](pom.xml) (`mvn -q test`, `mvn -q package -DskipTests`)
- Release notes: [CHANGELOG.md](CHANGELOG.md)

### Design Boundaries (Impeccable Operate Mode)
- Preserve zero-build vanilla JS/CSS/HTML architecture, `ControlPlaneServerTest` static asset invariants (`buildPayloadHeadersDetails`, `toggle-payload-headers`, no inline `onclick=`/`oninput=`/`onchange=`), and existing light/dark tokens.
- Keep `>= 11px` type floor, `>= 24x24px` interactive targets, `role="region"` + distinct `Request body` / `Response body` labels, and `color-mix()` semantic styling.

---

## Phases

### Phase 1: Card Layout Toggle, Adaptive Empty Height, Non-HTTP Clarity & Format Metadata

#### Description
Improve the macro reading experience of `#payloads` right away: add a persisted `Side-by-side` / `Stacked` layout switcher above `.payload-grid` so users can read wide JSON/XML payloads without horizontal cramping on medium desktop screens; remove the forced 420px minimum height on empty or bodyless cards; render a clean empty-body state instead of a 1-line gutter viewer; omit HTTP-only `Start line` and `Headers` blocks on non-HTTP raw TCP payloads; display compact format/encoding chips (e.g., `JSON`, `XML`, `gzip`, `br`, `chunked`) in the body header; and prevent `.payload-body-toolbar` buttons from stretching to full width on `<= 760px` screens.

#### Public Contracts
- **Application services / JS helper signatures (created/modified)**:
  - `state.js`: add `payloadLayout` (`'split' | 'stacked'`, persisted in `localStorage['tcpmon-payload-layout']`).
  - `details.js`: `initializePayloadLayout()`, `setPayloadLayout(layout)`, `buildPayloadsLayoutBar(activeLayout)`, `detectBodyMetadata(decoded)` (returns `{ formatLabel, encodingLabel }`), and updated `renderPayloads(activeExchange, data)` & `buildPayloadCard(title, payload, expectedDirection, data)`.
  - `app.js`: wire `data-action="set-payload-layout"` in `bindUiEvents()` and initialize layout preference on boot.
- **Text copies shown to end users in the UI**:
  - Layout toggle buttons: `"Side-by-side"` and `"Stacked"`.
  - Empty body placeholder (without line gutter): `"No body captured"`.
  - Format & encoding badges in body header: `"JSON"`, `"XML"`, `"Text"`, plus `"gzip"`, `"br"`, `"deflate"`, or `"chunked"` when present in headers.
  - Non-HTTP payload header badge: `"Raw TCP"`.
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - `renderPayloads renders Side-by-side and Stacked layout switcher and applies stacked class`
  - `buildPayloadCard renders compact empty-body state without line-number gutter when body is empty`
  - `buildPayloadCard omits HTTP Start line and Headers sections for non-HTTP TCP payloads`
  - `buildPayloadBodySection displays format and transfer/content encoding chips when headers indicate JSON or gzip`

#### To-do Actions
- [x] Add `payloadLayout: 'split'` to `window.uiState` in [state.js](src/main/resources/web/js/state.js) and add `initializePayloadLayout()` / `setPayloadLayout(layout)` backed by `localStorage['tcpmon-payload-layout']` in [details.js](src/main/resources/web/js/details.js), wired in [app.js](src/main/resources/web/js/app.js).
- [x] Add a compact `buildPayloadsLayoutBar()` (`Side-by-side` | `Stacked` segmented toggle with `aria-pressed`) in [details.js](src/main/resources/web/js/details.js) rendered above `.payload-grid`, and apply `.payload-grid-stacked` (`grid-template-columns: 1fr`) in [app.css](src/main/resources/web/styles/app.css).
- [x] Update `.payload-card` and `.body-viewer-scroll` in [app.css](src/main/resources/web/styles/app.css) so empty/bodyless cards (`.payload-card-compact`) do not force `min-height: 420px`, and fix `@media (max-width: 760px)` so `.payload-body-toolbar button` wraps horizontally instead of stacking at `width: 100%`.
- [x] Update `buildPayloadCard()` and `buildPayloadBodySection()` in [details.js](src/main/resources/web/js/details.js) to: render a clean `.payload-body-empty` state when `!hasBody` (instead of a 1-line `.body-viewer`), omit `Start line` and `Headers` sections when `decoded.isHttp === false` (marking the card with a `Raw TCP` pill), and show format/encoding chips (`detectBodyMetadata(decoded)`).
- [x] Add unit tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering layout toggle, empty-body state, non-HTTP payload rendering, and format/encoding chips.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 2: Headers Ergonomics (Count, Scoped Copy, Inline Filter & Per-Row Copy)

#### Description
Make inspecting HTTP headers fast and readable on both small and header-heavy exchanges: show the header count in the collapsible summary (`Headers (N)`), move `Copy headers` out of the Body toolbar into the Headers section header so it is immediately discoverable even when collapsed, add an inline header filter input when a payload has 6 or more headers, improve header-name wrapping so names like `Authorization` and `Content-Security-Policy` stay readable, and add a subtle per-row copy button with inline `Copied` confirmation.

#### Public Contracts
- **Application services / JS helper signatures (created/modified)**:
  - `details.js`: `buildPayloadHeadersDetails(title, headers, decoded, isRequest, payloadHeadersExpanded)` (renders `Headers (N)` count, header-scoped `Copy headers` button, and optional inline filter bar when `headers.length >= 6`).
  - `actions.js`: `renderHeadersTable(headers, decoded, isRequest, filterQuery = '')` (filters rows by name/value case-insensitively and renders per-row copy value button with `data-action="copy-header-value"`).
  - `actions.js`: `copyHeaderValue(value, triggerBtn)` and `flashButtonCopied(button)` (temporary inline `Copied` + check icon feedback).
  - `app.js`: wire `data-action="copy-header-value"` in `bindUiEvents()`.
- **Text copies shown to end users in the UI**:
  - Collapsible summary: `"Headers (N)"` (or `"Headers"` when 0).
  - Header filter placeholder and empty match state: `"Filter headers..."` and `"No headers match \"{query}\""`.
  - Scoped actions: `"Copy headers"`, per-row `"Copy value"` (`aria-label="Copy {headerName} value"`), and transient `"Copied"` feedback.
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - Update `buildPayloadBodySection groups body and header copy actions in toolbar` to verify `Copy body` / `Expand` live in `.payload-body-toolbar` while `Copy headers` lives in `buildPayloadHeadersDetails`.
  - `buildPayloadHeadersDetails displays header count, Copy headers action, and inline filter when 6+ headers exist`
  - `renderHeadersTable filters headers by name or value and exposes per-row copy button`
  - `copyHeaderValue copies value and flashes inline Copied state on trigger button`

#### To-do Actions
- [x] Update `buildPayloadHeadersDetails()` in [details.js](src/main/resources/web/js/details.js) to display `Headers (N)` count, place the `Copy headers` button (`data-action="copy-current-headers"`) in the Headers section header (keeping `details.dataset.action = 'toggle-payload-headers'` intact for `ControlPlaneServerTest`), and remove `Copy headers` from `buildPayloadBodySection()` toolbar.
- [x] Update `renderHeadersTable()` in [actions.js](src/main/resources/web/js/actions.js) to support case-insensitive filtering by header name or value, display `"No headers match ..."` when filtered empty, and add a per-row copy button (`data-action="copy-header-value"`) that flashes inline `Copied` feedback via `flashButtonCopied()`.
- [x] Add an inline filter input inside `.payload-details-body` when `headers.length >= 6` in [details.js](src/main/resources/web/js/details.js) that live-filters the headers table without re-rendering the whole card.
- [x] Update [app.css](src/main/resources/web/styles/app.css) to style `.payload-headers-summary`, `.headers-filter-input`, readable header names (`overflow-wrap: anywhere; word-break: normal` instead of `break-all`), and hover/focus-visible `.header-copy-btn` controls (`>= 24x24px`).
- [x] Wire `copy-header-value` in [app.js](src/main/resources/web/js/app.js) and update/add unit tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs).
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 3: DevTools Body Viewer Controls, In-Body Search, Inline Copy Feedback & Modal Parity

#### Description
Bring full DevTools inspection controls to both inline `.body-viewer` instances and `#body-view-modal`: add `Pretty` / `Raw` toggle for JSON/XML payloads, a persisted `Wrap` toggle for long lines, `Fold all` / `Expand all` for foldable JSON/XML blocks, an in-body find bar with highlighted matches and match counter, inline `Copied` feedback on `Copy body` and `Copy headers`, and full control parity inside `#body-view-modal`, then update `CHANGELOG.md`.

#### Public Contracts
- **Application services / JS helper signatures (created/modified)**:
  - `state.js`: add `bodyWrap: false` (persisted in `localStorage['tcpmon-body-wrap']`) and `payloadBodyViewMode: { Request: 'pretty', Response: 'pretty' }`.
  - `details.js`: `initializeBodyWrap()`, `setBodyWrap(enabled)`, `setAllBodyFolds(root, collapsed)`, `applyBodySearch(root, query)` (returns `{ matchCount }`), and updated `buildBodyViewer(text, mode, label)` / `buildPayloadBodySection(...)` exposing `Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, and `Find` controls.
  - `actions.js`: update `copyCurrentBody(isRequest, triggerBtn)` and `copyCurrentHeaders(isRequest, triggerBtn)` to flash inline `Copied` confirmation on the triggering button.
  - `body-modal.js`: update `openBodyViewModal(isRequest)` and `renderBodyViewModalViewer(...)` so `#body-view-modal` supports `Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, and in-body search.
- **Text copies shown to end users in the UI**:
  - Body controls: `"Pretty"`, `"Raw"`, `"Wrap"`, `"Fold all"`, `"Expand all"`, `"Find"`.
  - In-body find bar: placeholder `"Find in body..."`, match counter `"{count} matches"` / `"1 match"` / `"No matches"`.
  - Inline copy feedback: `"Copied"`.
- **Test suites and test cases (`src/test/js/web-helpers.test.mjs`)**:
  - `buildPayloadBodySection switches between Pretty and Raw views for JSON payloads`
  - `body viewer applies wrap class and persists bodyWrap preference`
  - `setAllBodyFolds collapses and expands all foldable JSON blocks`
  - `applyBodySearch highlights matching text and reports match count`
  - `openBodyViewModal renders Pretty/Raw, Wrap, Fold all, and search controls`

#### To-do Actions
- [ ] Add `bodyWrap` and `payloadBodyViewMode` to [state.js](src/main/resources/web/js/state.js), and implement `initializeBodyWrap()` / `setBodyWrap(enabled)` persisted in `localStorage['tcpmon-body-wrap']` in [details.js](src/main/resources/web/js/details.js) and [app.js](src/main/resources/web/js/app.js).
- [ ] Enhance `buildBodyViewer()` and `renderBodyViewer()` in [details.js](src/main/resources/web/js/details.js) with `.is-wrapped` line-wrap support, `setAllBodyFolds(root, collapsed)`, and `applyBodySearch(root, query)` highlighting `<mark class="body-search-match">` and returning match counts.
- [ ] Add compact `Pretty`/`Raw` (when JSON/XML), `Wrap`, `Fold all`/`Expand all` (when foldable), and `Find` toggle/input controls to `buildPayloadBodySection()` in [details.js](src/main/resources/web/js/details.js) and style them in [app.css](src/main/resources/web/styles/app.css).
- [ ] Update `copyCurrentBody()` and `copyCurrentHeaders()` in [actions.js](src/main/resources/web/js/actions.js) and `bindUiEvents()` in [app.js](src/main/resources/web/js/app.js) to pass the triggering button and flash inline `Copied` confirmation.
- [ ] Bring control parity (`Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, and in-body find bar) to `#body-view-modal` in [index.html](src/main/resources/web/index.html) and [body-modal.js](src/main/resources/web/js/body-modal.js).
- [ ] Add unit tests in [web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering `Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, in-body search highlighting/counts, and `#body-view-modal` parity, and document the improvements under `## [Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn -q package -DskipTests`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

## Next step

Implement Phase 3 to add `Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all`, in-body search with match count, inline `Copied` feedback on `Copy body`/`Copy headers`, and full control parity in `#body-view-modal`.

Headers filtered and copied at lightning speed by 🔎 🧩 🐢 💨 (Turbotuga™, [Codely](https://codely.com)'s mascot).
