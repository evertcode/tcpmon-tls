---
name: tcpmon-tls
description: Local TLS-aware TCP/HTTP proxy with a live traffic inspector.
colors:
  canvas: "#f4f5f7"
  surface: "#ffffff"
  surface-raised: "#f8fafc"
  surface-sunken: "#eef2f7"
  ink: "#18212f"
  ink-muted: "#5f6b7a"
  ink-label: "#4a5563"
  hairline: "rgba(24, 33, 47, 0.12)"
  hairline-strong: "rgba(24, 33, 47, 0.2)"
  signal-blue: "#0f6cbd"
  signal-blue-deep: "#0a5aa0"
  route-teal: "#106c5a"
  ok-green: "#0f6b50"
  warn-amber: "#8a4e05"
  danger-red: "#b42318"
  night-canvas: "#0d1117"
  night-surface: "#161b22"
  night-ink: "#e6edf3"
  night-signal-blue: "#388bfd"
  night-ok-green: "#3fb950"
  night-warn-amber: "#d29922"
  night-danger-red: "#ff7b72"
typography:
  headline:
    fontFamily: "IBM Plex Sans, Aptos, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "23px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "IBM Plex Sans, Aptos, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "IBM Plex Sans, Aptos, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "-0.01em"
  label:
    fontFamily: "IBM Plex Sans, Aptos, Segoe UI, Helvetica Neue, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.2
  data:
    fontFamily: "IBM Plex Mono, SFMono-Regular, Cascadia Mono, JetBrains Mono, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  badge:
    fontFamily: "IBM Plex Mono, SFMono-Regular, Cascadia Mono, JetBrains Mono, Consolas, monospace"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.03em"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "7": "32px"
  "8": "40px"
components:
  button-primary:
    backgroundColor: "{colors.signal-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.signal-blue-deep}"
  button-secondary:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-sunken}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "9px 10px"
  filter-chip:
    textColor: "{colors.ink}"
    typography: "{typography.data}"
    rounded: "{rounded.pill}"
    padding: "1px 2px 1px 8px"
  method-badge:
    typography: "{typography.badge}"
    rounded: "{rounded.xs}"
    padding: "2px 6px"
  status-badge:
    typography: "{typography.badge}"
    rounded: "{rounded.sm}"
    padding: "2px 6px"
  inspector-tab:
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    padding: "6px 2px"
    height: "34px"
  context-menu:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "6px"
---

# Design System: tcpmon-tls

## Overview

**Creative North Star: "The Wire Log"**

tcpmon-tls is an Operate-mode tool: a developer points a client at a local listener and watches exchanges arrive. The interface behaves like a well-kept capture log. The request list is the entry point and updates live; the request and response bodies of the selected exchange get the rest of the attention, so the inspector opens on them at full height. Everything else (routes sidebar, capture controls, exchange metadata) exists to filter, pause or explain what the list and the bodies show. Density is high and calm: rows are compact, numbers are tabular, and colour is spent only on meaning (method, status class, failure, live/paused state).

The system is built from neutral, cool-grey surfaces and a single blue signal colour, with semantic green / amber / red reserved for outcomes. It ships a light theme (default) and a dark theme (`data-theme="dark"`) that swap the same token names; components never hard-code a theme.

**Key Characteristics:**
- List-first workspace; the inspector opens beside the list (≥1181px) or as a drawer below it.
- One accent (signal blue) for selection, focus and primary actions; semantic colours only for traffic outcomes.
- Monospace for wire data (methods, status codes, hosts, headers, bodies, filter tokens); sans for chrome.
- Flat, hairline-bordered surfaces; shadows only for things that float.
- Every action reachable by keyboard (j/k, Enter/Esc, ⌘K palette, Shift+F10 row menu).

## Colors

Cool neutral greys carrying a single signal blue, with a three-step semantic outcome scale.

### Primary
- **Signal Blue** (light `#0f6cbd`, dark `#388bfd`): selection, focus ring, primary buttons, active inspector tab underline, filter-chip tint, follow-mode on, 3xx and pending status badges.
- **Signal Blue Deep** (light `#0a5aa0`): primary hover and the POST method text (keeps ≥4.5:1 on the tinted badge in both themes).

### Secondary
- **Route Teal** (`#106c5a`): route identity in the sidebar and the PATCH method badge.

### Semantic outcome scale
- **OK Green** (`#0f6b50`): 2xx status, GET method, live-capture dot, WebSocket upgrades, transfer segment of the connection breakdown.
- **Warn Amber** (`#8a4e05`): 4xx status, PUT method, paused capture, slow-latency cells, truncated bodies, certificates near expiry.
- **Danger Red** (`#b42318`): 5xx, failed / no-response exchanges, DELETE method, TLS handshake failures, expired certificates.

### Neutral
- **Canvas** (`#f4f5f7`): page background behind cards.
- **Surface / Raised / Sunken** (`#ffffff` / `#f8fafc` / `#eef2f7`): cards and table body / secondary buttons and code viewers / hover and pressed states.
- **Ink / Muted / Label** (`#18212f` / `#5f6b7a` / `#4a5563`): primary text / secondary metadata and placeholders / field labels.
- **Hairline / Hairline Strong** (12% and 20% ink): borders and dividers; strong for secondary-button outlines.

### Named Rules
**The Tint-Not-Fill Rule.** Badges and state toggles use the semantic colour as text plus an 8–14% `color-mix` tint and a 20–35% border, never a solid fill. Solid fill is reserved for the primary button.

**The Outcome-Only Rule.** Green, amber and red describe what happened on the wire. They are never decorative and never used for navigation.

## Typography

**UI Font:** IBM Plex Sans (with Aptos, Segoe UI, Helvetica Neue, Arial)
**Data Font:** IBM Plex Mono (with SF Mono, Cascadia Mono, JetBrains Mono, Consolas)

**Character:** A technical, even-tempered pairing from one family: Plex Sans for chrome and labels, Plex Mono for anything that came off the wire.

### Hierarchy
- **Headline** (600, 23px, 1.2): panel headings such as the route header.
- **Title** (600, 18px, 1.2, -0.02em): the top-bar product name and modal titles.
- **Body** (400, 14px, 1.5, -0.01em): default UI text.
- **Label** (600, 12px): inspector tabs, field labels, toolbar captions.
- **Data** (400, 12px mono, tabular numerals): URLs, hosts, headers, bodies, filter chips, durations and sizes.
- **Badge** (600, 11px mono, uppercase for methods, 0.03em): method and status badges.

### Named Rules
**The Wire-Is-Mono Rule.** If the user could have typed it into curl or read it in a packet capture, it is set in Plex Mono. Durations and sizes are right-aligned with `tabular-nums`.

## Layout

A top bar over a two-column grid: a 300px routes sidebar and the content column. The content column is list-first: toolbar (search, method, status, Failed toggle, capture cluster), filter chips, then the request table (sticky header, scrolls inside its card). The content column has no maximum width. At ≥1181px the list card fills the height of its pane, with the footer at the bottom; below that the table is capped at `min(60vh, 640px)`. At ≥1181px the inspector sits to the right of the list in a resizable split that starts at 50/50; below 1180px the sidebar stacks on top (content aligned to start, no stretched empty panels) and the inspector becomes a drawer under the list. Container queries (`request-list`, `inspector`) hide secondary columns and collapse inspector action labels to icons at 900 / 760 / 680 / 620 / 600 / 480px. In the list, the path is the last column to lose room.

Spacing follows a 4px base scale (4, 8, 12, 16, 20, 24, 32, 40). Toolbars use 8px gaps; cards use 12–16px internal padding.

## Elevation & Depth

Flat by default with tonal layering (canvas → surface → raised → sunken). Hairline borders separate regions. Shadows appear only on things that float above the list.

### Shadow Vocabulary
- **Elevation 1** (`0 1px 2px rgba(24,33,47,0.04)`): secondary buttons, resting cards.
- **Elevation 2** (`0 1px 2px rgba(24,33,47,0.08), 0 6px 14px rgba(24,33,47,0.04)`): primary buttons.
- **Elevation 3** (`0 12px 32px rgba(24,33,47,0.16)`): modals, the command palette.
- **Floating menu** (`var(--shadow)`): the row context menu and dropdown menus.

Dark theme keeps the same names with black-based, stronger shadows.

### Named Rules
**The Float-Earns-Shadow Rule.** A surface gets a shadow only if it overlaps other content (menu, modal, palette, drawer). Table cards are explicitly `box-shadow: none`.

## Shapes

Gently rounded rectangles: 8px for buttons, inputs, cards and menus; 6px for status badges and segmented controls; 4px for method badges; 12px for modals; full pills for filter chips and counters. Borders are 1px hairlines; the selected inspector tab uses a 2px underline instead of a box.

## Components

### Buttons
- **Shape:** 8px radius, min-height 34px, 600 weight, 15px stroke icons.
- **Primary:** signal-blue fill, white text, elevation 2; hover to signal-blue-deep.
- **Secondary:** raised surface, strong hairline, elevation 1; hover to sunken.
- **Ghost:** translucent surface, hairline border, muted text (toolbar and inspector secondary actions).
- **Hover / Focus:** 1px lift on hover, none on active; 2px signal-blue focus outline with 2px offset. Disabled at 45% opacity.

### Capture controls
- **Pause/Resume** shows a green live dot while capturing; when paused it turns amber-tinted with an amber border.
- **Follow** is signal-blue-tinted while on. **Clear** is a ghost button.
- **Failed** toggle carries a red pill counter and tints only while it is filtering.

### Chips
- **Filter chips:** pill, mono 12px, signal-blue 8% tint with 30% border; a 20px round × removes the token from the query (`method:`, `status:`, `host:`, `failed:`).

### Badges
- **Method:** mono uppercase, 4px radius, tinted per method (GET green, POST blue, PUT amber, DELETE red, PATCH teal, others neutral).
- **Status:** mono, 6px radius, tinted by class (2xx green, 3xx blue, 4xx amber, 5xx red); **Failed** uses a stronger red tint and border.

### Inputs / Fields
- **Style:** surface background, hairline border, 8px radius, 9px × 10px padding, signal-blue caret.
- **Focus:** 2px signal-blue outline (1px offset) and border shift to the same blue.

### Request table (signature)
Compact rows with sticky headers; method and status badges, mono URL/host cells truncated with ellipsis, right-aligned tabular duration and size. The selected row is accent-tinted; failed rows carry a red marker. j/k moves the selection, Enter opens the inspector, and a right click or Shift+F10 opens the row context menu.

### Inspector tabs
Text tabs (Body, Headers, Timing, TLS, and Frames for WebSocket) in 12px label weight with a 2px signal-blue underline on the selected tab; no boxes, no fills. Body is the default tab.

### Body viewer
When a connection carried several exchanges, the summary line ends with quiet previous / next arrows and the position (`4 of 5 on this connection`, shortened to `4 of 5` at 760px of inspector or less). They never take a row of their own; comparing two exchanges belongs to the request list.

On the Headers tab each table shows all its rows and only the inspector scrolls: never give a header table its own scroll area. The cards reach the bottom of the pane.

On the Frames tab the frame list and the selected frame fill the height left side by side, and each scrolls inside itself so the selection stays in view. At 760px of inspector or less they stack and share the height.

On the Body tab the viewer fills the height left in the inspector and scrolls inside itself, with a 240px minimum. Never cap it with a viewport unit; cards without a body stay compact instead of stretching. A single row sits above it: title, size, TTFB and format on the left, controls on the right. When the card narrows, control labels collapse to icons with a tooltip, then the chips and the size give way; the row must not wrap at supported widths. At 900px of inspector or less, a segmented Request/Response switch on the tab row picks the visible body; the hidden one keeps its scroll position. Live updates never redraw an exchange that did not change.

### Focus mode
At 1181px and up, focus mode hides the routes, the route header and the list chrome, turns the list into a 220px rail (method and status on one line, path below) and gives both bodies equal halves of the rest. It changes instantly, without motion, lasts only for the page and never overwrites the stored tab, layout or split.

### Row context menu
8px radius surface with floating shadow, 6px padding, min-width 220px; items get a raised-surface background and inset focus outline.

### Timing and TLS panels
- **Timing:** a stacked connection breakdown bar (DNS, connect, TLS, wait, transfer) with a legend, above a waterfall whose connect row matches the measured connection timing.
- **TLS:** handshake details in a two-column grid, and a certificate chain where expiry is coloured with the outcome scale.

## Do's and Don'ts

### Do:
- **Do** reference tokens (`var(--accent)`, `var(--space-3)`, `var(--radius-md)`) and let `data-theme="dark"` swap them; never hard-code theme colours.
- **Do** tint semantic states with `color-mix(in srgb, <token> 8–14%, transparent)` and colour the text with the token.
- **Do** set wire data in IBM Plex Mono with tabular numerals.
- **Do** give every new action a keyboard path and a visible 2px focus ring.
- **Do** keep styling in `app.css`; the CSP forbids inline `style` attributes and inline scripts.

### Don't:
- **Don't** introduce a second accent hue; route teal is the only secondary and stays tied to routes.
- **Don't** fill badges or chips with solid semantic colour.
- **Don't** add shadows to the request list or table cards.
- **Don't** use red, amber or green for anything other than traffic outcomes.
- **Don't** let empty panels stretch in stacked layouts; collapse empty headers with `:empty`.
- **Don't** set outcome words (`Connect failed`, `No response`, `Pending`) in mono; they are prose, only codes and wire values are mono.
