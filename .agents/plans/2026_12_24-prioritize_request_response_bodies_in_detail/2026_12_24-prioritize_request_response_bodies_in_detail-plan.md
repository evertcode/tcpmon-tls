---
name: "Prioritize request and response bodies in the exchange detail"
description: "Make the body the default, full-height content of the inspector, compact the chrome above it, and add a focus mode that shows both bodies side by side."
created_at: "2026-12-24T16:05:30Z"

created_by:
  tool: "Claude Code"
  model:
    name: "Claude Opus"
    version: "5.6"
    reasoning_effort: "low"

implemented_by:
  tool: "Claude Code"
  model:
    name: "Claude Opus"
    version: "5.6"
    reasoning_effort: "low"

last_implementation_at: "2026-12-24T16:39:45Z"
has_completed_all_phases: "true"
---

# Prioritize request and response bodies in the exchange detail

## 🎯 Goal

Selecting a request shows its body immediately, using all the height the inspector has. Users who need to read both sides together can switch to a focus mode with the request and response bodies side by side.

## 👀 Context

### Current problems

- The inspector opens on `Headers`, so bodies are hidden until the user changes tab.
- `.body-viewer-scroll` is capped at `clamp(240px, 35vh, 460px)`, even when the pane has free space.
- The exchange summary and actions, tabs, layout switch, card header and body toolbar all stack above the viewer. The route header card takes height above the whole workspace.
- The list takes 60% of the workspace by default. When the inspector container is 900px or narrower, the cards stack and the response falls below the request.
- Live updates rebuild `#payloads` with `replaceChildren`, which discards the body search, folds and scroll position.

### Selected direction

- **Normal view (option A):** same list and inspector topology, with the body first and at full height. Narrow inspectors show one body at a time, starting with the response.
- **Focus mode (option B):** the list becomes a rail and both bodies use the remaining width.
- **Discarded (option C):** a bottom panel. It takes height from both the list and the bodies, and requires reworking the splitter.

### Important files

- [`details.js`](../../../src/main/resources/web/js/details.js): inspector tabs, `renderPayloads`, `buildPayloadCard`, `buildPayloadHeader`, `buildPayloadBodySection`, body viewer and its controls.
- [`workspace-split.js`](../../../src/main/resources/web/js/workspace-split.js): split ratio and the inspector drawer.
- [`state.js`](../../../src/main/resources/web/js/state.js): shared UI state.
- [`app.js`](../../../src/main/resources/web/js/app.js): initialization, `data-action` handling, global shortcuts and `scheduleDetailRefresh`.
- [`request-list-keys.js`](../../../src/main/resources/web/js/request-list-keys.js): list keys and `Esc` handling.
- [`routes.js`](../../../src/main/resources/web/js/routes.js): route header and `buildExchangeHeader`.
- [`actions.js`](../../../src/main/resources/web/js/actions.js): exchange actions row.
- [`command-palette.js`](../../../src/main/resources/web/js/command-palette.js): `buildPaletteCommands`.
- [`index.html`](../../../src/main/resources/web/index.html): workspace markup and the shortcuts dialog.
- [`app.css`](../../../src/main/resources/web/styles/app.css): workspace, inspector and body viewer styles.
- [`web-helpers.test.mjs`](../../../src/test/js/web-helpers.test.mjs): frontend test suite.

### Conventions and constraints

- There is no `AGENTS.md`. [`DESIGN.md`](../../../DESIGN.md) defines the design rules and [`README.md`](../../../README.md) documents the UI.
- The UI is vanilla JavaScript with ordered `defer` scripts and no build step.
- The CSP forbids inline scripts and `style` attributes. Keep styles in `app.css` and use its tokens.
- Every action needs a keyboard path and a visible focus ring. Check both light and dark themes.
- `app.css` has later rules that override earlier ones. Edit the effective rule instead of adding another override.
- The API and the database do not change. Truncated bodies are already completed through the `/body` endpoint.
- `payload.size` appears to be the size of the whole HTTP message, not of its body. Never label it as body size.

## 🪜 Phases

### Phase 1: Body first, at full height

Selecting a request opens its bodies directly, and the viewer fills the inspector. Stored tab and split preferences keep working.

**Contracts**

- Modified `INSPECTOR_TABS`: order becomes `body`, `headers`, `timing`, `tls`, `frames`.
- Modified `initializeInspectorTab()`, `resolveInspectorTab(data)` and `selectInspectorTab(tab, options)`: the fallback becomes `body`.
- Modified `SPLIT_RATIO_DEFAULT`: from `0.6` to `0.5`.
- Tests created in `web-helpers.test.mjs`:
  - `inspector opens on the Body tab when no preference is stored`
  - `inspector keeps a stored Headers tab preference`
  - `app.css lets the inspector body viewer fill the pane without a viewport height cap`
- Tests modified in `web-helpers.test.mjs`:
  - `inspector renders Headers, Body, Timing and TLS tabs in order and Frames only for websocket sessions`: rename to match the new order.
  - `clampSplitRatio keeps ratio between 0.3 and 0.7`: new default.
  - `inspector uses a horizontal split with the list on the left and remembers the width`: new default.

**To-do**

- [x] Work on the `feature/body-first-inspector` branch, which already contains this plan.
- [x] Update the tests above and confirm they fail for the expected reason.
- [x] Reorder the tabs and change the fallback to `body`. Review `inspector tabs support arrow-key navigation and persist the selected tab` for order assumptions.
- [x] Change the default split ratio, leaving stored ratios untouched.
- [x] On the Body tab, make the inspector, `#payloads`, tab panel, grid, card and viewer a continuous flexible height chain, with the viewer as the scroll container.
- [x] Remove the `35vh` cap and keep a 240px minimum viewer height, so the pane scrolls when notes, a held request or the exchange strip need space.
- [x] Apply the same behavior to the drawer at 1180px and below. Check that the expanded body modal and the Headers, Timing, TLS and Frames tabs are unaffected.
- [x] Keep empty bodies compact, without an empty stretched viewer.
- [x] Update the tab order and layout description in `DESIGN.md` and `README.md`, and add an entry to `CHANGELOG.md`.
- [x] Run the app and check JSON, XML, hex, empty, truncated and raw TCP bodies at 1440x900, 1181px, 1024px and 390px wide, in both themes.
- [x] Added during implementation: keep the path column readable now that the list is narrower. Hide `started` at 600px and `duration` at 480px, and wrap the filters. Covered by `app.css hides secondary request columns before the path runs out of room`.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`; the project has no separate frontend lint or typecheck command). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: Compact headers, Request/Response switch and stable reading

The Body tab spends one row on each card's metadata and controls. Narrow inspectors show one side at a time, and live updates no longer interrupt reading.

**Contracts**

- Modified `buildPayloadHeader(...)` and `buildPayloadBodySection(...)`: on the Body tab, title, size, format, encoding and controls share one row. Time and chunk count move to a tooltip that is also available to assistive technology. TTFB, `Mocked` and `Raw TCP` remain visible.
- Created `initializePayloadSide(): void`
- Created `resolvePayloadSide(exchange): 'request' | 'response'`
- Created `setPayloadSide(side): void`
- Created `buildPayloadSideSwitch(exchange, side): HTMLElement`
- Created `captureBodyViewState(): BodyViewState | null`
- Created `restoreBodyViewState(state: BodyViewState | null): void`
- Created JSDoc type `BodyViewState`: `sessionId`, `exchangeIndex` and `sides`, where each side has `view`, `searchQuery`, `searchOpen`, `foldedLines`, `scrollTop` and `scrollLeft`.
- Created UI state `payloadSide` and `localStorage` key `tcpmon-payload-side`: `request` or `response`, `response` by default.
- UI copy: `Request · {size}` and `Response · {size}` in the switch, with the accessible group label `Visible body`.
- Tests created in `web-helpers.test.mjs`:
  - `Body tab renders payload metadata and body controls in a single compact row`
  - `narrow inspector shows the response body first and lets the user switch to the request`
  - `payload side falls back to the request while there is no response without changing the stored preference`
  - `payload side persists the last selected body`
  - `app.css hides the inactive body only in a narrow inspector`
  - `live refresh keeps body search, folds and scroll for the same exchange and resets them for another one`

**To-do**

- [x] Add the tests above and confirm they fail for the expected reason.
- [x] Build the compact row for the Body tab. Leave the Headers tab layout as it is.
- [x] When space runs out, collapse secondary controls to labelled icons instead of wrapping to a second row.
- [x] Render both cards and use the `inspector` container query to show the active side at 900px and below. Do not measure width in JavaScript.
- [x] Show the Request/Response switch only at those widths, and the Side-by-side/Stacked switch only above them. Put either one on the tabs row so it adds no height.
- [x] Use `aria-pressed` on the switch, following the existing segmented controls, and keep focus on the pressed button.
- [x] Capture the viewer state before a live refresh and restore it only for the same session and exchange. Preserve keyboard focus when it was inside the viewer or its search field.
- [x] Discard folds and clamp scroll when the refreshed body no longer matches the previous text.
- [x] Added during implementation: skip the redraw when the exchange on screen did not change, because rebuilding on every live update swallowed clicks. Ignore `chunkCount` in that check: the API returns the total for the connection.
- [x] Document the switch in `README.md` and `DESIGN.md`, and update `CHANGELOG.md`.
- [x] Run the app and check a pending response, a failed connection, a mocked response, a raw TCP session and live traffic arriving while a body is being searched.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`; the project has no separate frontend lint or typecheck command). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: Focus mode

One button or key gives both bodies the full workspace width, while the request list stays usable as a rail.

**Contracts**

- Created `setBodyFocusMode(enabled): void`
- Created `toggleBodyFocusMode(): void`
- Created `isBodyFocusShortcut(event): boolean`
- Created UI state `bodyFocusMode`: `false` by default and not persisted.
- Modified `buildPaletteCommands(state)`: adds the `toggle-body-focus` command.
- UI copy:
  - Button and palette command: `Focus bodies` and `Exit focus`.
  - Shortcuts dialog, key `F`: `Focus request and response bodies`.
- Tests created in `web-helpers.test.mjs`:
  - `f shortcut toggles body focus mode and is listed in the shortcuts modal`
  - `f shortcut is ignored while typing, with modifiers, in a modal and in drawer mode`
  - `body focus mode opens the Body tab and restores the previous tab and split on exit`
  - `Escape exits body focus mode after closing any open dialog or menu`
  - `palette offers Focus bodies or Exit focus for the selected request`

**To-do**

- [x] Add the tests above and confirm they fail for the expected reason.
- [x] Add the focus button to the exchange header, available only from 1181px and with a selected request.
- [x] In focus mode, hide the routes sidebar, route header, request toolbar and splitter. Show the list as a rail of about 220px with method, path and status.
- [x] Show both bodies side by side without overwriting the stored tab, layout or split preferences.
- [x] Keep `j`/`k`, the arrow keys, row selection and Follow working from the rail.
- [x] Keep other inspector tabs reachable in focus mode. If the user changes tab there, keep that tab on exit.
- [x] Give `Esc` this order: dialog or menu, focus mode, then the existing return to the list. Return focus to the button on exit, or to the selected row if the button is gone.
- [x] Exit focus mode when the window drops to 1180px or below, the selection is cleared, or the user opens Overview.
- [x] Keep held requests visible, with Forward and Drop reachable.
- [x] Respect `prefers-reduced-motion` in any layout transition.
- [x] Added during implementation: `syncBodyFocusMode()` ends focus mode when the request, the wide layout or the routes view goes away, and `handleBodyFocusEscape(event)` keeps text being typed.
- [x] Document focus mode and its shortcut in `README.md` and `DESIGN.md`, and update `CHANGELOG.md`.
- [x] Run the app and check focus mode at 1181px, 1440px and 1920px, by keyboard only and in both themes. Then run the Impeccable detector once over the changed UI files.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`; the project has no separate frontend lint or typecheck command). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

## ⏭️ Next step

All phases are complete: review the branch and open the pull request.

Turbotuga™ put on its reading glasses and closed the plan with [Codely](https://codely.com). 👓 < 🔖 < 📜 < 🐢 💨
