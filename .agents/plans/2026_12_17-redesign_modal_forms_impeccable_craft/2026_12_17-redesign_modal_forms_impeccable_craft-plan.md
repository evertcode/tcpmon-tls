---
name: "redesign_modal_forms_impeccable_craft"
description: "Overhaul all four control-plane modal forms and the confirmation dialog based on the Impeccable critique to eliminate AI-generated boilerplate, fix P0 error visibility and auth flows, and deliver domain-authentic Operate-mode craft."
created_at: "2026-12-17T16:15:00Z"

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

last_implementation_at: "2026-12-17T16:46:35Z"
has_completed_all_phases: false
---

# Redesign Modal Forms for Operate-Mode Craft

## Goal

Overhaul the four control-plane modal forms (`#route-modal`, `#replay-edit-modal`, `#request-builder-modal`, `#auth-token-modal`) and `#confirm-modal` to eliminate AI-generated CRUD boilerplate, fix P0 error visibility and authentication lifecycle bugs, and establish domain-authentic network-inspector ergonomics. Every modal will use fixed chrome (header, tabs, footer), semantic `<form>` keyboard flows, protocol-shaped grids, clear figure-ground contrast, and reliable inline error feedback.

## Context

This plan is driven by an isolated dual-agent Impeccable critique (`16/40`, Poor; 25 findings: `F1`-`F25`) targeting the modal forms of the zero-build vanilla HTML/CSS/JS control plane. No `AGENTS.md`, `PRODUCT.md`, or `DESIGN.md` exists in the repository; project architecture and conventions are documented in:

- [README.md](README.md): Project overview, CLI/env auth configuration, web UI capabilities, and verification commands.
- [CHANGELOG.md](CHANGELOG.md): User-facing changelog maintained under `## [Unreleased]`.
- [.impeccable/critique/2026-12-17T16-00-00Z__src-main-resources-web-index-html.md](.impeccable/critique/2026-12-17T16-00-00Z__src-main-resources-web-index-html.md): Prior control-plane critique baseline and established design-system rules (no Unicode glyph icons, no hardcoded light-mode `rgba(...)`, 11px minimum type floor, `tabular-nums`, `font-variant-ligatures: none`, `prefers-reduced-motion`).

Key source and test files to consider:

- [src/main/resources/web/index.html](src/main/resources/web/index.html): Static markup for all modals (`#route-modal`, `#confirm-modal`, `#replay-edit-modal`, `#request-builder-modal`, `#auth-token-modal`) and classic `defer` script loading order.
- [src/main/resources/web/styles/app.css](src/main/resources/web/styles/app.css): Light/dark CSS tokens (`:root` and `:root[data-theme="dark"]`), `--elevation-3`, modal layout, tabs, form fields, buttons, validation states, and `@media (max-width: 760px)` rules.
- [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): Shared modal/form helpers (`setFieldInvalid`, `clearFieldInvalid`, `markStoredSecret`, `buildHeaderPairRow`, `formatBodyFieldInPlace`, `buildComposerSummaryPills`, `buildReplayResponseView`, `setButtonContent`, `buildIcon`).
- [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js): Route Add/Edit/Duplicate form controller, dynamic mock rule cards, and `showConfirmDialog`.
- [src/main/resources/web/js/replay-edit-modal.js](src/main/resources/web/js/replay-edit-modal.js): Edit & Send HTTP request modal controller.
- [src/main/resources/web/js/request-builder-modal.js](src/main/resources/web/js/request-builder-modal.js): New Request composer and inline response viewer controller.
- [src/main/resources/web/js/api.js](src/main/resources/web/js/api.js): `ensureAuthSession`, `requestAuthTokenModal`, `submitAuthTokenModal`, and `POST /api/auth/session`.
- [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js): Global event binding (`bindUiEvents`), modal backdrop/Escape dismissal, and `trapModalFocus`.
- [src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs): Node `node:test` + `node:vm` frontend test suite (`npm run test:web`; combined verification `npm run test:all`).

## Phases

### Phase 1: Shared Modal Chrome, Craft Floor & Error Infrastructure

Establish a single, cohesive visual and accessibility foundation shared by all modal forms and `#confirm-modal`: fix the P0 z-index occlusion bug, pin modal headers/tabs/footers with `.modal-body` as the sole scroll container, eliminate uniform 11px uppercase micro-caps and figure-ground flatness, consolidate fragmented modal CSS, and harden focus trapping and confirmation dialogs.

**Public contracts modified/created in this phase:**

- **Frontend JS & DOM contracts:**
  - `showConfirmDialog({ title, message, confirmLabel, cancelLabel, tone, iconName, onConfirm })` in [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js): add optional `tone` (`'danger' | 'primary'`, defaulting to `'danger'`) and `iconName`, use `setButtonContent()` so SVG icons are preserved, and wire generic `data-action="confirm-dialog-action"` in [src/main/resources/web/index.html](src/main/resources/web/index.html) and [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js).
  - `trapModalFocus(event, modal)` in [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js): include `summary` and `a[href]` in focusable element discovery and skip elements inside closed `<details>` containers.
  - Inline `.modal-error` (`role="alert"`) containers added to `#confirm-modal`, `#replay-edit-modal`, `#request-builder-modal`, and `#auth-token-modal` in [src/main/resources/web/index.html](src/main/resources/web/index.html), paired with `#status-banner` raised to `z-index: 1200` in [src/main/resources/web/styles/app.css](src/main/resources/web/styles/app.css).
  - `clearFieldInvalid(field)` / `setFieldInvalid(field, message)` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): preserve static `aria-describedby` references (help/warning/hint IDs) when toggling dynamic `-error` descriptions instead of wiping the attribute.
- **UI text copies:**
  - Keep existing `#confirm-modal` copy (`"Confirm action"`, `"Cancel"`, `"Delete route"`, `"Discard changes"`, `"Discard"`, `"Keep editing"`) while allowing `#confirm-modal` to display inline failure errors if deletion fails.
- **Test suites ([src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs)):**
  - `showConfirmDialog preserves icon markup and applies requested button tone`
  - `trapModalFocus includes details summary elements and ignores hidden descendants`
  - `setFieldInvalid and clearFieldInvalid preserve existing aria-describedby ids`
  - `modal stylesheets elevate status banner above modal overlays and pin modal scroll container`

**To-do actions:**

- [x] Raise `#status-banner` to `z-index: 1200` in [src/main/resources/web/styles/app.css](src/main/resources/web/styles/app.css) and add inline `.modal-error` (`role="alert"`, `hidden`) containers to `#confirm-modal`, `#replay-edit-modal`, `#request-builder-modal`, and `#auth-token-modal` in [src/main/resources/web/index.html](src/main/resources/web/index.html) (`F1`).
- [x] Consolidate fragmented `.modal-overlay`, `.modal-box`, `.modal-hdr`, `.modal-tabs`, `.modal-body`, `.modal-actions`, and `.tls-subsection` rules into one canonical modal section in [src/main/resources/web/styles/app.css](src/main/resources/web/styles/app.css), replacing hardcoded light-mode `rgba(...)` values (`button.secondary`, `.modal-error`, `[aria-invalid="true"]`, `.modal-overlay`) with CSS tokens and `color-mix()` (`F23`).
- [x] Convert `.modal-box` to a flex column (`display: flex; flex-direction: column; overflow: hidden; max-height: 90vh`) with `box-shadow: var(--elevation-3)`, pinned `.modal-hdr` / `.modal-tabs` at top, `.modal-body` as the sole `overflow-y: auto` scroll region, pinned `.modal-actions` footer with a top border, and remove `position: sticky` from `.form-section-hdr` (`F7`, `F8`).
- [x] Replace uniform 11px uppercase micro-caps on modal labels and section headings: style `.form-group label` and `.field-group-label` in sentence-case `12px` (`font-weight: 500`, `color: var(--text)`), style `.form-section-hdr` as `13px` semibold `var(--text)` without the `::after` hairline, unify modal title font size without inline `style="..."`, and give `.modal-close-btn` a minimum `32x32px` hit target (`F5`, `F6`, `F23`, `F25`).
- [x] Unify modal form controls (`input`, `select`, `textarea`) so all code/protocol fields share `IBM Plex Mono`, consistent padding/radius, crisp `--surface` background against `--surface-2` panels (fixing dark-mode `.tls-subsection` contrast), explicit `:disabled` styling, and reset `transform: none; border-radius: 0` on `.modal-tab:hover` (`F6`, `F7`, `F14`, `F23`).
- [x] Fix `<760px` responsive modal rules so `.confirm-modal-box` stretches cleanly with full-bleed consistency, `.header-pair-row` stacks cleanly, and `.modal-actions` wraps cleanly without horizontal overflow (`F25`).
- [x] Update `showConfirmDialog()` in [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js) and its wiring in [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js) to accept `tone` and `iconName`, render via `setButtonContent()`, use `data-action="confirm-dialog-action"`, and surface deletion errors inline inside `#confirm-modal` (`F1`, `F21`).
- [x] Update `trapModalFocus()` in [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js) to include `summary` and `a[href]`, and update `setFieldInvalid()` / `clearFieldInvalid()` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js) to preserve static `aria-describedby` token lists (`F20`).
- [x] Add unit tests in [src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering `showConfirmDialog`, `trapModalFocus`, `aria-describedby` preservation, and modal error/z-index markup contracts.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 2: Route Modal Redesign (Topology, Semantic Grids & TLS Ergonomics)

Transform `#route-modal` from a 41-field CRUD wall into a focused network-route inspector: wrap it in `<form novalidate>` with Enter submission, replace pill-soup with a compact route-flow topology header, adopt 3 stable tabs (`Connection | TLS | Behavior`) with segmented `PEM files | Keystore` toggles, apply protocol-shaped grids, enforce `Verify hostname` vs `Trust all certificates` mutual exclusion, and align validation and copy.

**Public contracts modified/created in this phase:**

- **Frontend JS & DOM contracts:**
  - Wrap `#route-modal` fields and footer in `<form id="route-modal-form" novalidate>` with explicit `type="submit"` on `#route-modal-save-btn` and `type="button"` on all non-submit buttons in [src/main/resources/web/index.html](src/main/resources/web/index.html).
  - `buildRouteFlowSummary(containerId, { routeId, listenerAddr, targetAddr, listenerTransport, targetTransport, badges })` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): replaces multi-pill `.pill.route` soup with a compact monospace topology line (`127.0.0.1:9001 TLS -> localhost:8080 TLS`) and subtle inline metadata badges.
  - `switchRouteModalTab('connection' | 'tls' | 'behavior')` in [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js): replaces the 2-tab layout and removes `.connection-grid.stacked` mid-edit column collapse; adds tab activity indicators for both `TLS` (enabled/configured) and `Behavior` (delays, intercept, mocks).
  - `setTlsCredentialMode(section, mode)` in [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js): manages segmented credential mode (`'pem' | 'keystore'` for required Listener Server Certificate; `'none' | 'pem' | 'keystore'` for optional Target Client Certificate and Recapture Client Identity), clearing inactive mode inputs only on payload build so switching tabs/modes preserves draft state cleanly without false conflicts.
  - Password visibility toggle helper (e.g. `togglePasswordVisibility(button)`) in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js) wired via `data-action="toggle-password"` for TLS keystore/truststore password fields.
  - Mutual-exclusion sync helper for `#rm-target-insecure` and `#rm-target-verify` in [src/main/resources/web/js/route-modal.js](src/main/resources/web/js/route-modal.js).
- **UI text copies:**
  - Route modal tabs: `"Connection"`, `"TLS"`, `"Behavior"`.
  - TLS credential segmented toggle options: `"PEM files"`, `"Keystore"`, and `"None"` (for optional client/recapture identities).
  - TLS trust warning (`#rm-target-insecure-warning`): `"Certificate and hostname checks are disabled while this option is enabled."`
  - TLS empty notice when both transports are `PLAIN`: `"Enable TLS on Listener or Target in the Connection tab to configure certificates, protocols, and ciphers."`
  - Trim self-evident `.section-note` prose (remove `"What tcpmon binds to on the local side."` and `"Where traffic is forwarded after capture."`; keep behavioral caveats on Simulation, Conditional Interception, and Mock Response) and tighten mock empty state to `"No mock rules configured."`.
- **Test suites ([src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs)):**
  - Update `updateRouteModalSummary renders route draft context` and `route modal summary hides endpoint chips until host and port are set` for the new route-flow topology format.
  - `route modal uses 3 tabs Connection, TLS, Behavior and updates tab indicators accurately`
  - `setTlsCredentialMode switches between PEM and Keystore without conflict warnings`
  - `checking trust all certificates disables verify hostname and displays warning`
  - `route modal TLS protocol chips serialize and hydrate comma-separated protocols`
  - `route modal submits on form submit event and validates listener host required`

**To-do actions:**

- [x] Wrap `#route-modal` body and footer in `<form id="route-modal-form" novalidate>`, set explicit `type="submit"` / `type="button"` attributes, add `inputmode="numeric"` and `spellcheck="false"` on technical/numeric inputs, link static `.field-help` / `.stored-secret-hint` via `aria-describedby`, and add `required` / `aria-required="true"` + visual marker on `#rm-listener-host` (`F4`, `F19`, `F25`).
- [x] Replace `#route-modal-summary` pill-soup with `buildRouteFlowSummary()` rendering a compact monospace topology line in `.modal-hdr-main` (`F13`).
- [x] Reorganize `#route-modal` into 3 tabs (`Connection | TLS | Behavior`), removing `.connection-grid.stacked` so Listener and Target stay in a stable 2-column grid on Connection, and co-locating Listener TLS (Server Cert, Truststore, Client Auth, Protocols/Ciphers, Recapture Identity) and Target TLS (SNI, Verify/Insecure flags, Client Cert, Truststore, Protocols/Ciphers) under the `TLS` tab with a clear empty state when both transports are `PLAIN` (`F12`, `F15`).
- [x] Replace `- or keystore -` blocks with accessible segmented controls (`PEM files | Keystore` and `None | PEM files | Keystore`) backed by `setTlsCredentialMode()`, hydrating the active mode from existing route config on edit/duplicate and emitting only the selected mode in `buildRoutePayload()` (`F9`).
- [x] Apply semantic grid templates in [src/main/resources/web/styles/app.css](src/main/resources/web/styles/app.css) and [src/main/resources/web/index.html](src/main/resources/web/index.html): `Host + Port` (`minmax(0, 1fr) 110px`), full-width file path inputs above `Password + Type` (`minmax(0, 1fr) 120px`), and remove all 9 inline `style="..."` overrides (`F10`, `F23`).
- [x] Add mutual exclusion between `#rm-target-insecure` and `#rm-target-verify` with inline `--warn` note `#rm-target-insecure-warning`, add `TLSv1.2` / `TLSv1.3` toggle chips (with optional custom override input) for protocol selection, and add show/hide password toggles (`data-action="toggle-password"`) on TLS password inputs (`F11`, `F18`, `F23`).
- [x] Standardize HTTP Method inputs in Conditional Interception (`#rm-intercept-method`) and Mock Rules (`.mock-rule-method`) using a consistent `<select>` (with `"Any method"` empty option) or shared `<datalist>`, ensure TLS/mock validation errors clear on `input`, and trim verbose `.section-note` and mock empty-state copy (`F17`, `F19`, `F24`).
- [x] Update existing route modal tests and add new tests in [src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering the 3-tab structure, route-flow summary, segmented TLS credential modes, trust-all mutual exclusion, TLS protocol chips, and `<form>` submission.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 3: Request Composers & Auth Token Modal Hardening

Complete the modal overhaul across `#replay-edit-modal`, `#request-builder-modal`, and `#auth-token-modal`: fix the P0 auth modal lifecycle so authentication resolves in-place with inline errors, add `<form novalidate>` and `Cmd/Ctrl+Enter` send shortcuts, protect unsaved composer edits with dirty-state confirmation, shape request lines like real HTTP messages, and add inline `Format` feedback, `Sending...` button states, and `#rb-response` copy support.

**Public contracts modified/created in this phase:**

- **Frontend JS & DOM contracts:**
  - Wrap `#replay-edit-modal`, `#request-builder-modal`, and `#auth-token-modal` in `<form novalidate>` (`#replay-edit-form`, `#request-builder-form`, `#auth-token-form`) with explicit `type` attributes and `Cmd/Ctrl+Enter` shortcut triggering primary send (`Send via proxy`).
  - `requestAuthTokenModal()` / `submitAuthTokenModal()` in [src/main/resources/web/js/api.js](src/main/resources/web/js/api.js): keep `#auth-token-modal` open while validating non-empty input and awaiting `POST /api/auth/session`, display server/network errors in `#auth-token-modal-error`, disable controls with `"Signing in..."` while in flight, and only close on HTTP 200 or explicit Cancel/Escape.
  - `requestCloseReplayEditModal()` / `isReplayEditDirty()` in [src/main/resources/web/js/replay-edit-modal.js](src/main/resources/web/js/replay-edit-modal.js) and `requestCloseRequestBuilderModal()` / `isRequestBuilderDirty()` in [src/main/resources/web/js/request-builder-modal.js](src/main/resources/web/js/request-builder-modal.js): snapshot initial form state on open and prompt via `showConfirmDialog` before discarding unsaved edits on Cancel, Close, Escape, or backdrop click.
  - `formatBodyFieldInPlace(textareaId, feedbackElId)` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): render inline format outcome (`Formatted JSON`, `Invalid JSON: ...`, or `Plain text: nothing to format`) into the target feedback element instead of calling `#status-banner`.
  - `buildHeaderPairRow(name, value)` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): replace raw Unicode `✕` remove button content with `buildIcon('close')`.
  - `buildReplayResponseView(result)` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js): add a `Copy response` action button wired to clipboard copy with brief confirmation feedback.
- **UI text copies:**
  - `#auth-token-modal`: `"Signing in..."`, `"Enter your control plane API token."`, `"Configured via --web-auth-token or TCPMON_WEB_AUTH_TOKEN."`, `"Show token"` / `"Hide token"`.
  - `#request-builder-modal`: visible `<label for="rb-route-select">Route</label>`, `"Copy response"`.
  - Composers (`#replay-edit-modal`, `#request-builder-modal`): `"Sending..."`, `"Discard changes"`, `"Discard unsaved request edits?"`, `"Discard"`, `"Keep editing"`, inline `Format` feedback (`"Formatted JSON"`, `"Invalid JSON"`, `"Nothing to format"`).
- **Test suites ([src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs)):**
  - Update `auth token modal resolves entered token and cancels cleanly` and add `auth token modal stays open with inline error on blank or rejected token`
  - `closing a dirty replay edit or request builder modal asks for confirmation`
  - `replay edit and request builder render validation and api errors inline inside modal`
  - `formatBodyFieldInPlace reports inline feedback for valid json, invalid json, and plain text`
  - `buildHeaderPairRow uses svg close icon instead of unicode glyph`
  - `buildReplayResponseView includes copy response action`

**To-do actions:**

- [ ] Refactor `#auth-token-modal` in [src/main/resources/web/index.html](src/main/resources/web/index.html) and [src/main/resources/web/js/api.js](src/main/resources/web/js/api.js) into `<form id="auth-token-form" novalidate>` with inline `#auth-token-modal-error`, `.field-help` (`aria-describedby`), password reveal toggle, `"Signing in..."` loading state, and in-modal retry on blank or rejected tokens (`F2`, `F4`, `F23`).
- [ ] Wrap `#replay-edit-modal` and `#request-builder-modal` in `<form novalidate>`, move their route-flow summaries (`buildRouteFlowSummary()`) into `.modal-hdr-main`, wrap `#rb-route-select` in a labeled `.form-group` (`<label for="rb-route-select">Route</label>`), add `spellcheck="false"` and `autocomplete="off"` to technical fields, and wire `Cmd/Ctrl+Enter` to submit (`F4`, `F6`, `F13`).
- [ ] Apply HTTP request-line semantic grids (`116px minmax(0, 1fr)` for `Method + Path`, `minmax(0, 1fr) 116px` for `Query + Version`), replace raw Unicode `✕` in `buildHeaderPairRow()` with `buildIcon('close')`, and group header rows cleanly with `.field-group-label` (`F6`, `F10`, `F17`).
- [ ] Route validation and API errors in [src/main/resources/web/js/replay-edit-modal.js](src/main/resources/web/js/replay-edit-modal.js) and [src/main/resources/web/js/request-builder-modal.js](src/main/resources/web/js/request-builder-modal.js) to their inline `.modal-error` containers, focus the first invalid field, clear `aria-invalid` on `input`, show `"Sending..."` (`aria-busy="true"`) on the active Send button, and open `#replay-edit-modal` immediately with a body-loading state when hydrating truncated bodies (`F1`, `F16`, `F19`).
- [ ] Add dirty-state snapshots (`requestCloseReplayEditModal`, `requestCloseRequestBuilderModal`) wired to Cancel/Close/Escape/backdrop in [src/main/resources/web/js/app.js](src/main/resources/web/js/app.js) (`F3`).
- [ ] Update `formatBodyFieldInPlace()` in [src/main/resources/web/js/utils.js](src/main/resources/web/js/utils.js) to emit inline status near the body toolbar, and add a `Copy response` button to `buildReplayResponseView()` (`F22`, `F24`).
- [ ] Update [CHANGELOG.md](CHANGELOG.md) under `## [Unreleased]` summarizing the modal forms redesign and UX/accessibility fixes.
- [ ] Add and update unit tests in [src/test/js/web-helpers.test.mjs](src/test/js/web-helpers.test.mjs) covering auth modal retry/loading, composer dirty-state protection, inline errors, `formatBodyFieldInPlace` inline feedback, SVG header-row icon, and response copy action.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

## Next step

Implement Phase 3 (`Request Composers & Auth Token Modal Hardening`) to wrap `#replay-edit-modal`, `#request-builder-modal`, and `#auth-token-modal` in `<form novalidate>`, fix the in-modal auth lifecycle, add dirty-state protection, apply HTTP request-line grids, and add inline format feedback and response copy.

Route TLS ergonomics locked in with [Codely](https://codely.com) precision. 🔐 < 🧱 < 🐢 💨
