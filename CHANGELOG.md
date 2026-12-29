# Changelog

## [0.10.0] - 2026-12-29

### Upgrade notes

- **No database migration** — `sessions.db` stays at schema v20 and the API does not change, so going back to 0.9.0 needs no extra step
- **The `Compare` button of keep-alive sessions is gone** — to compare two exchanges, use Cmd+click (Ctrl+click on Linux and Windows) on both rows of the request list

### Features

- **Exchange arrows in the request header** — `4 of 5 on this connection` replaces the row of numbered buttons for keep-alive sessions. The selected row in the list follows, and an exchange outside the listed page shows its own method, path and status. The `Compare` button of that row is gone, because it always compared the first two exchanges: use Cmd/Ctrl+click on two rows

### Bug fixes

- **The workspace uses the whole window** — above 1980 px the request list and the inspector stopped growing and left an empty band on the right
- **The request list reaches the bottom of its pane** — it stopped at 640 px. Rows scroll inside the card and the pager stays at the bottom, on windows wider than 1180 px
- **Headers use the full height** — each header table was limited to 240 px with its own scroll. Now all headers are listed and only the inspector scrolls
- **Frames use the full height** — the frame list and the selected frame reach the bottom of the inspector, and the list keeps its scroll position when you select a frame
- **The selected frame is readable in a narrow inspector** — the list and the frame stack when the inspector has 760 px or less, instead of leaving about 200 px for the frame
- **Request actions fit on phones** — `Send via proxy` was cut, because every button of the row was stretched to the same width, and the `More` menu opened partly outside the screen

## [0.9.0] - 2026-12-24

### Upgrade notes

- **No database migration** — `sessions.db` stays at schema v20, so going back to 0.8.0 needs no extra step
- **`chunkCount` changes in the API** — `/api/sessions/{id}` returns lower values for messages on a reused connection, because it no longer counts the chunks of the other messages

### Features

- **Bodies come first in the inspector** — selecting a request opens the `Body` tab, and the body viewers fill the height of the inspector instead of stopping at a third of the window. The list and the inspector now start with the same width. A tab or split size already remembered by the browser is kept
- **Narrow request lists keep the path readable** — when the list has 600 px or less, the start time and then the duration columns are hidden, and the filters wrap to a second line
- **One row above each body** — size, time to first byte, format and controls share a single line, and labels collapse to icons when it is tight. Time and chunk count are in the tooltip
- **Request/Response switch** — an inspector too narrow for both bodies shows one at full height, starting with the response, and remembers the choice. Until a response arrives it shows the request
- **Focus mode** — `Focus bodies` (`F`) hides the routes, turns the list into a rail and shows both bodies side by side across the window. `Esc` leaves it. Available above 1180 px, also in the command palette

### Bug fixes

- **Live traffic no longer resets the body you are reading** — new exchanges on the same connection rebuilt the viewer, which lost the search, folds and scroll and could swallow clicks
- **Chunk count per message** — on a reused connection, `chunkCount` in the API and in the inspector tooltips reported the chunks of the whole connection for every message. It now counts only the chunks that carry each message, also for exchanges already captured

## [0.8.0] - 2026-12-23

### Upgrade notes

- **Automatic database migration** — `sessions.db` moves from schema v18 to v20 on first start (failure reason and connection timing per session). Failure reasons are filled in for sessions captured before the upgrade. To go back to 0.7.0, stop the process and run `sqlite3 <sessionsDir>/sessions.db 'PRAGMA user_version = 18;'` first: 0.7.0 refuses a v20 database, and it ignores the two new columns, so no data is lost
- **New default layout** — the request list is the main pane and shows every route by default. Pick a route in the sidebar or in the `Route` select to narrow the list

### Features

- **List-first live traffic inspector** — the request list takes most of the screen with the inspector beside it (below it at 1180 px or narrower), in a resizable split. The routes panel can collapse to a narrow rail. See [DESIGN.md](DESIGN.md) for the design tokens and component rules
- **Live capture controls** — `Capturing`/`Paused` (`P`) freezes the list while new requests are still recorded and counted, `Follow newest` selects each request as it arrives, and new rows flash briefly
- **Clear captured requests** — `Clear` deletes the captured requests of the route in scope, or of every route, after a confirmation. Open connections and held intercepts are kept. Also available as `DELETE /api/sessions?routeId=`, which returns `deletedCount` and `keptCount`
- **Failed connections** — refused, reset or timed-out connections and TLS handshake failures are marked `Connect failed`, `TLS failed`, `Target error` or `Client error`, with the reason on hover. A `Failed` toggle with a count filters them, also as `failed=true` on `/api/requests`
- **Tabbed inspector** — `Headers`, `Body`, `Timing` and `TLS` tabs (plus `Frames` for WebSocket) under a sticky summary of the selected request; the last tab is remembered
- **TLS details** — inbound and outbound protocol, cipher suite, SNI, ALPN, handshake time and peer verification, plus the certificate chain with subject, issuer, SANs and days until expiry
- **Connection timing** — a breakdown bar of DNS, connect, TLS, wait and transfer for each session; the waterfall's connect row uses the same measurement
- **Filter syntax** — the search field accepts `method:POST`, `status:404` or `status:5xx`, `host:api` and `failed:true`, shown as removable chips. `/api/requests` accepts `host` and status classes in `statusCode`
- **Keyboard and row actions** — `j`/`k` move the selection, `Enter` opens the inspector and `Esc` returns to the list. A right click, `Shift+F10` or the context menu key opens `Copy as cURL`, `Send via proxy`, `Compare with selected` and `Filter by host`/`status`/`method`
- **Calmer request list** — only latency outliers are highlighted, capture times are absolute, and outcome badges use one colour scale (green, amber, red) for traffic results only

### Bug fixes

- **Failed connections no longer read "dropped by you"** — a connection the proxy could not open showed the message meant for a dropped intercept
- **The top bar fits on phones** — the capture controls and tools wrap instead of running off the right edge
- **The request search keeps its placeholder readable** — the search field no longer shrinks below its hint when the toolbar wraps

## [0.7.0] - 2026-12-18

### Upgrade notes

- **A token is required on exposed hosts** — when the control plane binds to a non-loopback address (for example `0.0.0.0` in Docker) and no token is set, a random token is generated at startup and logged once. Set `TCPMON_UI_TOKEN` (or `--ui-token`) for a stable token. Loopback hosts stay open by default
- **Idle connections close after 5 minutes** — proxied connections with no traffic are closed after `--proxy-idle-timeout` (default `5m`; `0` restores the old behavior). Connections holding an intercepted payload are never closed for idleness
- **API responses mask credentials** — `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` values are redacted in API responses and exports. Pass `--ui-redact-headers=` to turn redaction off, or `includeSecrets=true` on `/api/export`
- **Docker runs as a non-root user** — the image runs as UID/GID `10001`. An existing `sessions_data` volume needs a one-time `chown`, described in the README
- **Automatic database migration** — `sessions.db` moves from schema v15 to v18 on first start (capture truncation flag, WebSocket frames)

### Features

- **Secure-by-default control plane** — tokens are read from `TCPMON_UI_TOKEN` so they stay out of `ps` output and are compared in constant time. Cross-origin `POST`/`PUT`/`PATCH`/`DELETE` requests are rejected with `403`, and a strict Content Security Policy without `unsafe-inline` applies to the UI
- **Sensitive header redaction** — credentials and cookies are masked in session details, request rows, HAR exports and session exports, configurable with `--ui-redact-headers`. Captured bytes stay intact, so replays and edited forwards keep sending the original values
- **Health endpoint** — `GET /api/health` returns `{"status":"UP","version":…,"uptimeSeconds":…}` without a token and without traffic data. The Docker image declares a `HEALTHCHECK` against it
- **Session retention** — `--retention-max-age` and `--retention-max-sessions` remove closed sessions in the background, oldest first, never touching open sessions or held intercepts
- **Capture limit** — `--capture-max-bytes` stops storing a session's payloads beyond a size while all traffic is still forwarded. Truncated sessions show a `Capture truncated` badge
- **Proxy timeouts and connection limit** — `--proxy-idle-timeout`, `--proxy-connect-timeout` (default `10s`) and `--proxy-max-connections`, which rejects extra connections without creating sessions
- **Prometheus metrics** — `GET /api/metrics` exposes per-route connection, byte and HTTP status class counters, plus pending intercept and stored session gauges
- **Session export and import** — move sessions, including raw TCP traffic, between instances as a versioned bundle with `GET /api/export` and `POST /api/import` or from the sidebar and command palette. Sessions whose route does not exist appear under an `imported` group
- **Time range filter** — the request table filters by `Last 15 min`, `Last hour`, `Last 24 h` or a custom range, remembered between visits and backed by `from`/`to` on `/api/requests` and `/api/request-facets`. `Export filtered as HAR` writes exactly the rows that match the current filters
- **Hex view** — request, response and raw TCP bodies have a `Hex` view (offset, hex and ASCII in the `hexdump -C` layout). Binary content types and invalid UTF-8 open in `Hex`, showing the first 64 KiB with `Load all`
- **Compare two exchanges** — Cmd/Ctrl+click two requests and choose `Compare (2)` or `Compare selected exchanges` to see their start lines, headers and pretty-printed bodies diffed side by side, with the earlier exchange as `A`
- **WebSocket frames** — after a `101 Switching Protocols` upgrade, frames are stored one by one and shown live in a `Frames` tab with `Text`, `Binary`, `Continuation`, `Ping`, `Pong` and `Close {code} {reason}` types, `All`/`Data`/`Control` filters and a `Pretty`/`Raw`/`Hex` preview. Fragmented messages are reassembled, `permessage-deflate` messages are inflated and tagged `compressed`, and frames are available from `GET /api/sessions/{id}/ws-frames` and the `ws-frame` live event. Upgraded sessions get a `WebSocket` badge

### Bug fixes

- **Released intercepts no longer race the idle timeout** — forwarding a held payload could let the next idle check close the client connection before the upstream response arrived
- **The routes view shows again on screens 1180 px wide or narrower** — since 0.6.16 a misplaced CSS selector hid the whole route list, request table and exchange detail on tablets and phones
- **WebSocket traffic is no longer parsed as HTTP** — bytes after the upgrade used to be stored as payloads of the `101` exchange
- **Documentation matches the server** — the README no longer promises a `?token=` query parameter on `/api/events` (use the session cookie or the `Authorization` header) or an `X-XSS-Protection` header, and now lists the security headers actually sent
- **CI runs the proxy integration tests** — the build and release workflows run `mvn verify`, so the tests that drive a real proxy over sockets (TLS, interception, timeouts, WebSocket) gate every change

## [0.6.16] - 2026-12-17

### Features

- **Multiple target hosts per route** — a route can store several target profiles, each with its own name, host, port, transport, SNI, `rewriteHostHeader` and TLS settings (credentials, truststore, protocols, ciphers). Switch the active target without rebinding the listener from the route header, the Config drawer, the command palette or `PUT /api/routes/{id}/active-target`. Profiles are stored in a new `route_targets` table (schema v15, migrated automatically from v14)
- **Target-aware replay** — `Send to target` can pick a specific target profile, in the edit dialog or with `targetId` in `POST /api/replay`. The Overview shows the active target's name and how many other targets the route has, and the Request Builder summary shows the same
- **Per-route interception toggle** — each route has an Intercept toggle in its header, in the command palette and at `PUT /api/routes/{id}/intercept`. It pauses that route's requests even when `--intercept-mode` is `NONE`, and an Intercepting badge marks the route in the sidebar. The setting is stored with the route and survives restarts
- **Drop an intercepted request** — a paused request can be discarded with the new Drop action or `POST /api/pending/{id}/drop`. Before, a paused request could only be forwarded, so the client hung until someone did
- **Replays report their outcome** — sending a request reports the response status and duration, for example `Sent via proxy → 200 in 23 ms`, instead of byte counts. `POST /api/replay` returns `responseStatusCode`, `responseBase64` and `responseTruncated`
- **Request Builder keeps the draft** — the builder stays open after sending and shows the response inline, with a `Copy response` action, so you can adjust and resend

### UI improvements

- **Request list and detail on one screen** — the route view is a resizable split with the request list on top and the selected request below. The list takes only the height of its rows, up to half the screen, until you drag the divider; the size is remembered and the divider works with the keyboard. At 1180px or less the route list becomes a route picker
- **Pinned request header** — the selected request's method, path, status, duration and client stay visible while you scroll its payloads. `Send via proxy`, `Send to target`, `More` and `Note` live in this header; the note shows a dot when the request has one
- **Request and Response panels** — a `Side-by-side` / `Stacked` layout switch, format chips (`JSON`, `XML`, `gzip`, `br`, `chunked`), and a `No body captured` state instead of an empty viewer. Raw TCP payloads are marked `Raw TCP` and skip the HTTP-only sections. Headers show their count, can be filtered when there are 6 or more, and each value can be copied. Bodies get `Pretty`/`Raw`, `Wrap`, `Fold all`/`Expand all` and an in-body `Find` with match count
- **Held requests come first** — the intercept panel sits right under the request header, `Forward original` is the main action, and a live `Held for N s` counter shows how long the client has waited. Clicking `Pending` in the route header jumps to the newest held request, and the count drops as soon as you forward or drop one. `Send via proxy` and `Send to target` are hidden while a request is held, so it is not sent twice
- **Redesigned dialogs** — the route, replay, Request Builder, authentication and confirmation dialogs keep their header and buttons in place while the content scrolls, and show errors inline. The route dialog is split into `Connection`, `TLS` and `Behavior` tabs, with a `PEM files | Keystore` switch, TLS protocol chips, password reveal and mutually exclusive `Verify hostname` / `Trust all certificates`. `Enter` / `⌘ Enter` submits, and closing a form with unsaved changes asks before discarding
- **No more browser pop-ups** — the token prompt is a masked in-app dialog that stays open on a failed attempt, and route actions report through the status banner instead of `alert()`
- **Keyboard navigation** — ↑ and ↓ in the request table open the previous or next request, as in browser DevTools; Tab enters the table once; `/` focuses the request filter. The topbar shows the `⌘K` / `Ctrl K` and `?` shortcuts, and with a request selected the command palette offers `Forward pending request`, `Drop pending request`, `Send via proxy`, `Copy as cURL` and `Go to pending request`
- **One name per send action** — `Send via proxy` and `Send to target` replace "Recapture via listener", "Replay to target", "Send to listener" and "Edit & Resend". Toasts name the request, for example `GET /held forwarded`, instead of an internal ID
- **Consistent wording** — every duration uses one format (`<1 ms`, `N ms`, `N.N s`); no-response states give the same cause everywhere (`dropped by you`, `target connection failed`, `connection closed after …`, `Waiting for response`); directions read `Client → Target` and `Target → Client`
- **Latency is colored only when it matters** — durations are neutral below 500 ms, amber from 500 ms and red from 2 s, the same on every screen. Before, four screens used three different thresholds and painted every fast request green
- **Overview** — a compact telemetry strip replaces the metric cards, each health pill explains what triggers it, and "Slowest paths" rows filter to their route when clicked
- **Route management** — `Edit`, `Duplicate` and `Delete` are in the route header at every width. Add Route marks the required fields and uses example placeholders so an empty field no longer looks filled in. The sidebar buttons read `Request`, `Import` and `Add route`
- **Labelled toolbar** — the request toolbar labels `Method`, `Status`, `Rows` and `Density`, sort headers are real buttons, and focus stays where it was after filtering, sorting or paging
- **Readable type and visible focus** — text follows a four-step scale with an 11px floor, headings have a clear hierarchy, and the focus ring is opaque in both themes. Scrollbars, text selection and numbers follow the theme
- **Error notifications stay until dismissed** — an error toast has a `Dismiss` button, is announced to screen readers, and stays visible over dialogs and in the Overview. Failed loads show the actual reason with a `Retry` button, including the live-updates banner
- **Accessibility** — every form field has a label, the command palette is announced as a list and follows the arrow keys, body viewers are named regions, and pulsing indicators respect `prefers-reduced-motion`
- **Safer defaults** — a new route listens on `127.0.0.1` instead of `0.0.0.0`, the delete confirmation focuses `Cancel`, and the Request Builder path defaults to `/`
- **Less visual noise** — no more cards inside cards or colored side stripes; a route's connection state is a status dot next to its name. The sidebar Refresh button is gone, since live updates keep the list current

### Bug fixes

- **Intercept hold time no longer inflates latency** — time a request spends paused is stored separately (`held_ms`, schema v14) and exposed as `heldMs`. Durations, TTFB, route averages and Overview percentiles exclude it; the timing waterfall draws a separate `Held` segment and the request table marks held durations
- **Requests that never got a response count as errors** — a dropped request or a target that never answered used to lower the error rate. `GET /api/overview` reports them as `noResponses`, per route and in the totals, and includes them in `errors`. Requests still in flight are not counted
- **The Overview no longer marks a route Failing over a handful of requests** — a route needs at least 20 requests in the window to be `failing`; with fewer it is at most `degraded`. Before, one 500 out of two requests turned the route red
- **A dropped or forwarded request no longer looks paused** — the intercept panel only offers Forward and Drop for payloads the proxy still holds, and the timeline records `Payload dropped`
- **Status messages no longer reset the detail** — showing a toast refetched the selected request and unfolded its JSON
- **Filters stay visible when nothing matches** — the filter bar no longer disappears, the search box keeps focus while the list refreshes, the detail clears when a filter hides the selected request, and clearing the filters clears their message
- **Arrow keys work right after clicking a request** — a click moved focus to the page instead of the row
- **First load shows placeholders** — the route view no longer renders blank until the first API response
- **Menus close properly** — `More` menus close on item click, outside click or `Escape`, and are no longer clipped
- **Edit Route focuses the first editable field** instead of the disabled Route ID, and closing the HAR import dialog returns focus to the button that opened it
- **Contrast fixes** — darker success and warning colors in the light theme, a 4.5:1 primary button and error text in the dark theme, a stronger POST label on the selected route, muted-color placeholders, and no more opacity-faded labels

## [0.6.15] - 2026-08-21

### Features

- **Fleet overview screen** — a new `GET /api/overview` endpoint and screen show the health of every route at once, instead of one route at a time. 4xx responses are counted apart from 5xx, because this project treats 5xx as the error rate; a route that answers only 404s would otherwise look healthy
- **Command palette and keyboard shortcuts** — an expert user can run the common tasks from the keyboard. A shortcuts dialog lists the available keys
- **Sortable columns and a row density switch** — the sort applies to the current page only, because the server paginates the list

### UI improvements

- **Extended design token set** — spacing, typography, radius, elevation and focus scales are tokens now, so a component no longer invents its own values. The focus rings were hardcoded blue and stayed unreadable in the dark theme
- **Skeleton, empty and error states** — an area that loads or fails now says so, instead of rendering blank
- **Button icon names moved into the markup** as `data-icon`, so the button list is no longer duplicated between `index.html` and the boot code

## [0.6.14] - 2026-08-19

### Bug fixes

- **Route sidebar cards no longer truncate the route ID and listener→target address** — Edit/Duplicate/Delete were only visible on hover but still reserved space in the row's layout at all times, squeezing the readable content down to a sliver (e.g. "api-users-se…", "127.0.0.…"). The action buttons now overlay the row on hover instead of reserving permanent space, the address gets its own full-width line, and the sidebar is slightly wider

## [0.6.13] - 2026-08-19

### Features

- **Multiple mock rules per route** — a route can now define a list of mock rules (method/path filter, status, headers, body), evaluated in order with first-match-wins, instead of a single stub. This is the only way to mock several endpoints on one route without binding a separate listener per endpoint. Existing single-mock routes are migrated automatically on upgrade
- **Duplicate route** — a "Duplicate" action next to Edit/Delete opens the Add Route modal pre-filled from an existing route, with a unique suggested ID and the listener port cleared to avoid a port conflict
- **Mocked responses now honor the configured response delay** — previously a mock always answered instantly, ignoring the route's "Simulation" response delay

### UI improvements

- **Redesigned Add/Edit Route modal** — split into Connection and Behavior tabs, TLS/Simulation/Intercept sections collapse by default and auto-expand only when a route already has values there, Listener and Target lay out side by side when neither uses TLS, and the header shows live summary pills (mock/intercept/delay) so route state is visible without opening a section
- **"Mocked" badge** — requests served by a mock rule are now marked in both the request table and the response detail panel, and the route modal shows how many times a route's mock has been served
- **Format button and inline validation for mock rules** — each mock rule's body gets the same JSON/XML Format button as other request editors, and blank/invalid fields are flagged as you edit instead of only on save
- **Explicit stored-password indicator** — TLS keystore/truststore password fields now show a lock icon and text when a saved password will be kept, instead of relying on a placeholder that disappeared once focused

### Bug fixes

- **Requests to an unreachable target no longer disappear** — when the target connection was refused, timed out, or dropped mid-session, the client's request was never read from the socket and so was never recorded; the session vanished from the request list with no trace. The request now shows up with the existing "No response" badge, and the response panel shows the actual connection error (e.g. "Connection refused")

## [0.6.12] - 2026-08-18

### UI improvements

- **Redesigned the Edit & Resend and New Request modals** — labeled fields replace unlabeled inputs, a route/listener/target summary row shows where the request is going, headers are now an editable list of Name/Value rows instead of a raw textarea, a Format button pretty-prints JSON/XML bodies, required-field validation highlights empty Method/Path before sending, and Method is now a dropdown of standard HTTP verbs (still accepts a captured request's original method even if non-standard). HAR import now feeds headers directly into the structured editor instead of a flattened block

### Bug fixes

- **Headers no longer show the HTTP start line as part of the header list** — `PayloadInspector`'s `headersText` incorrectly included the request/response start line as if it were a header; it's now built from the already-parsed header list, fixing this everywhere headers are copied or edited

## [0.6.11] - 2026-08-18

### Bug fixes

- **Request table no longer shows a silent blank row when a request never gets a response** — the "Response" column now shows a `Pending` badge while a session is still open and waiting, or a `No response` badge once it's closed without ever receiving one (e.g. recapturing into a route whose target didn't answer in time). Previously the row just showed empty status/duration/size with no indication of what happened. Rows where a real (non-HTTP) response did arrive still show duration/size as before, without a misleading "No response" label.

## [0.6.10] - 2026-08-18

### Features

- **Request Builder** — a new "New request" button in the sidebar opens a modal with a route picker plus editable method/path/query/version/headers/body fields, letting you send traffic through a route without needing a previously captured exchange first
- **Edit & Resend** — an "Edit & Resend" option on captured requests opens the method/path/query/version, headers, and body in an editable modal before replaying, reusing the same HTTP builder as the pending-intercept editor
- **HAR import** — an "Import HAR" button parses a `.har` file client-side and opens the Request Builder pre-filled with a chosen entry (a picker appears when the file has more than one entry); import isn't persisted as a fake historical session, it just feeds the request composer
- **Session notes** — annotate a captured session with free-text notes from the request-context panel, persisted via a new `PATCH /api/sessions/{id}` endpoint
- **Cross-route search** — a "Search all routes" toggle searches captured requests across every route instead of just the active one, with a Route column in results
- **Per-route TLS protocol/cipher override** — pin a specific TLS protocol/cipher-suite list per listener or target, falling back to the global default when unset
- **mTLS recapture into `Require`-mode listeners** — recapture previously failed outright when a route's own listener required client auth, since the replay connection never presented a certificate. Configure a dedicated "replay identity" certificate on the listener to fix this
- **Latency simulation** — per-route request/response delay (ms) to simulate a slow network, applied only to the immediate-forward path
- **Conditional interception** — an optional per-route method/path filter so intercept mode only pauses matching requests, letting everything else auto-forward
- **Mock/stub responses** — an optional per-route stub (status, method/path filter, headers, body) that responds directly from the proxy instead of reaching the target, working even when the target is unreachable
- **Drag-and-drop route reordering** — reorder routes by dragging a handle on each row; the order persists in `localStorage` and reconciles against the current config on every render. Alt+Up/Down provides a keyboard fallback
- **Body view modal** — an "Expand" button next to Copy body opens the current request/response body in a larger modal, reusing the existing body viewer and syntax highlighter

### UI improvements

- **Redesigned route list** — route rows are now a focusable select button plus a side actions column, with keyboard arrow navigation across routes and sessions, a listener→target flow summary, and color-coded HTTP method badges in both the route preview and session table

### Bug fixes

- **Deleted routes no longer reappear in the sidebar** — the route list was built from session history alone with no check against the current config, so a deleted route's past sessions kept it visible after deletion; it's now dropped once its route ID is no longer in the config
- **Response no longer silently dropped under latency simulation** — if the target closed its connection right after responding, the client channel could close before a pending delayed write fired; the write is now guaranteed to happen first
- **Proxy listener releases its port faster on restart** — enabled `SO_REUSEADDR` on route listeners, avoiding `Address already in use` errors when restarting shortly after a previous run

## [0.6.9] - 2026-04-25

### UI improvements

- **Product-oriented control plane polish** — refined route, request, and payload surfaces to feel more like a focused debugging tool: reduced decorative card treatment, simplified the active route header, tightened route metrics, and replaced generic copy with route/listener/target-aware messages
- **Responsive and visual validation pass** — fixed mobile horizontal overflow, improved table containment, corrected form checkbox sizing, and validated the main UI, route modal, payload inspector, and dark mode across desktop/mobile scenarios
- **Route modal context summary** — added a live route draft summary showing route ID, listener, target, and transport while adding or editing routes, with contextual helper text for route, listener, and target fields
- **Payload action toolbar refinements** — grouped secondary payload actions under a `More` menu, added copy/download/body toolbar actions, and fixed menu stacking so contextual actions render above neighboring payload cards and the route sidebar
- **Inline SVG control icons** — added a shared inline SVG icon helper and applied icons to route, refresh, config, export, replay, copy, download, close, edit, delete, and menu controls without adding a frontend icon dependency
- **Less generic theme control** — replaced the segmented `Light / Auto / Dark` pill control with a compact native theme selector that is quieter and better aligned with the operational UI
- **Notification behavior polish** — moved notifications out of the layout flow to prevent section jumps, increased banner opacity/readability, and softened transitions between notification messages

### Bug fixes

- **Route names stay visible in the sidebar** — route edit/delete controls now render as icon-only actions so route names retain enough horizontal space in narrow sidebars
- **Route modal initialization order** — fixed a startup `ReferenceError` by loading route modal helpers before app initialization and guarding route modal summary bindings
- **Duplicate route status removed from detail header** — route status is now shown in the route list only; the detail header keeps only actionable pending state when present

## [0.6.8] - 2026-04-24

### Features

- **Configurable operational logging** — added SLF4J/Logback based runtime logging with `--log-level`, `--log-format`, `--access-log`, and `--metrics-log` options. Logs now cover startup, route binding, route changes, replay completion, TLS warnings, control plane metrics, and recoverable proxy errors without logging payloads or secrets
- **Body viewer code folding** — JSON and XML payload viewers now support folding blocks from the line gutter. JSON objects/arrays and XML nodes can be collapsed and expanded without modifying the underlying body content
- **Full body hydration on detail load** — opening a request detail now automatically fetches complete request/response bodies when the API response contains a truncated preview, avoiding the normal need to click `Load full body`
- **Structured JSON exchange exports** — JSON downloads now embed valid JSON request/response bodies as real JSON values instead of escaped strings, while XML/text bodies remain readable strings. XML downloads continue using CDATA for body readability

### UI improvements

- **Request filter toolbar alignment** — the request search field and method/status/page-size selectors now stay aligned on desktop, with more width reserved for the search field and compact widths for the selects
- **Payload action menu** — request replay actions remain visible while secondary actions (`Copy as cURL`, `Download JSON`, `Download XML`) moved into a compact `More` menu to reduce visual noise
- **Request/response detail alignment** — request cards now reserve equivalent spacing after the `Start line` label so headers and body sections align visually with response cards that show TTFB

## [0.6.7] - 2026-04-23

### Features

- **Request and response body viewer** — the payload detail panel now renders captured bodies in a dedicated code-style viewer instead of a plain `<pre>`, with line numbers, basic JSON/XML highlighting, and in-place expansion when a body is truncated and the full content is loaded on demand

## [0.6.6] - 2026-04-22

### Features

- **JSON and XML exchange download** — two new buttons in the request action bar let the user download the active exchange as a structured file. Both formats include metadata (exportedAt, sessionId, targetAddress, startedAt, durationMs), the request (method, path, query, body) and the response (body). Bodies are fetched from the server when truncated so the download always contains the complete content
- **Self-hosted IBM Plex typography** — the control plane now ships local `IBM Plex Sans` and `IBM Plex Mono` webfonts, improving technical readability and giving the UI a more deliberate product identity without relying on third-party font CDNs
- **Persistent theme selector in the topbar** — the web UI now exposes explicit `Light`, `Auto`, and `Dark` theme controls in the topbar, persists the choice in local storage, and applies it on first paint to avoid theme flicker during page load

### Bug fixes

- **Pagination footer shows range instead of row count** — the footer now displays "Showing 11–20 of 300 requests" reflecting the actual position in the result set, derived from the cursor stack depth and page size
- **Theme changes transition smoothly** — switching between light and dark themes now animates key surfaces with a short transition while respecting `prefers-reduced-motion`

## [0.6.5] - 2026-04-22

### Features

- **Page size selector in request table** — a dropdown in the request toolbar lets users choose between 10, 25, 50, and 100 rows per page. Defaults to 10. Changing the value resets to the first page and reloads, consistent with the method and status code filters

### Bug fixes

- **Request table total and average duration fall back to request rows** — `buildRouteHeaderViewModel` now uses `requestRows.length` and `calculateAverageDuration(requestRows)` when server facets have not loaded yet, preventing the total from showing 0 on first render
- **GitHub Actions opt into Node.js 24** — added `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24=true` to both workflows ahead of the mandatory Node.js 24 migration on June 2nd 2026

## [0.6.4] - 2026-04-21

### Performance

- **Server-driven paginated request table** — the request list is now fetched from `/api/requests` using keyset cursor pagination instead of being derived client-side from all loaded sessions. Requests are filtered by method, status code, and full-text search on the server, and route-level aggregate stats (request count, average duration, error rate) are served from `/api/route-stats` without loading raw events
- **`session_exchanges` summary table** — a new SQLite table tracks per-exchange method, path, status code, size, and timing in real time as payload events arrive. `listSessions()` now returns this data directly without loading or decoding raw events. A one-time backfill rebuilds summaries from existing events on first use, and the backfill guard runs at most once per store lifetime
- **Lazy full-body loading** — response and request bodies are truncated to 16 KB in all API responses. The full content is fetched on demand from `/api/sessions/{id}/exchanges/{index}/body`, which queries only PAYLOAD events for the requested direction instead of loading the full session graph
- **Raw payload bytes stripped from API responses** — `exchange.base64` is no longer included in `/api/sessions/{id}` responses. Non-pending PAYLOAD events also have their `details.base64` field removed before serialisation, since the decoded body is available through exchange aggregation
- **Gzip compression for API responses** — JSON responses larger than 512 bytes are gzip-compressed when the client sends `Accept-Encoding: gzip`
- **HTTP message split check optimized** — `HttpMessageParser` now uses a lightweight start-line check to detect HTTP messages instead of invoking the full `PayloadInspector.inspectBytes()` pipeline per chunk

### Features

- **Server-side replay by session and exchange index** — `POST /api/replay` now accepts `{routeId, sessionId, exchangeIndex, destination}` and fetches the payload from the database, removing the need to pass raw base64 through the UI
- **Full-body copy and HAR export** — copying request/response bodies and exporting HAR files now transparently fetches the complete body from the server when `bodyTruncated` is set, so exports are never cut off at the preview limit

### Bug fixes

- **PAYLOAD SSE events no longer trigger a full session list refresh** — a new `scheduleRequestTableRefresh` path reloads only the active route's request rows when a PAYLOAD event arrives, avoiding unnecessary list redraws for unrelated routes
- **Copy-to-clipboard and copy-as-cURL respect body truncation** — both actions now call `resolveFullBody` before writing to the clipboard, fetching the complete body when the cached preview is truncated
- **`exchangeIndex` used before declaration in `buildPayloadCard`** — fixed a `ReferenceError` caused by referencing a `const` binding before its declaration in the same block

## [0.6.3] - 2026-03-17

### Bug fixes

- **Detail panel loads after auto-selection** — when the active session was null and the list refresh auto-selected the first request row, the detail panel now loads immediately instead of remaining empty until the next manual interaction
- **Per-exchange timestamps on keep-alive connections** — each HTTP exchange in a reused TCP connection is now stamped with the timestamp of the payload event that delivered it, so Exchange 0 and Exchange 1 carry distinct `startedAt` values rather than both sharing the timestamp of the last received chunk

## [0.6.2] - 2026-03-17

### Bug fixes

- **Request table updates live** — the request table now refreshes when the active session receives new data, so new HTTP exchanges appear without waiting for the session to close
- **Topbar request count** — the subtitle now shows the HTTP request count instead of the TCP session count, which previously understated traffic on keep-alive connections

### Performance

- **Halved DB reads on `/api/sessions`** — session details are now loaded once per session and shared between the session summary and request row aggregation, eliminating a full extra pass through the store on every list refresh
- **Eliminated per-event `routeIdForSession` queries** — the route ID is now cached in memory when a session opens, removing a synchronised `SELECT` from every payload and lifecycle event recorded during the session lifetime

## [0.6.1] - 2026-03-17

### Control plane fixes

- **Keep-alive request rows restored** — the request table now shows one row per HTTP exchange inside a reused connection instead of appearing to overwrite the previous request with the latest exchange
- **Request selection tracks exchange index** — selecting a row in the table now opens the correct exchange in the detail view, including keep-alive sessions with multiple requests on the same TCP connection
- **Route summaries stay route-based** — route health, live state, and pending counts still derive from connection/session summaries while the request table derives from expanded per-exchange rows

### Tests

- **Regression coverage for keep-alive summaries** — backend and frontend tests now cover per-exchange request rows for reused HTTP connections

## [0.6.0] - 2026-03-17

### Control plane UI

- **Static web assets and modular frontend** — the control plane UI is now served from classpath assets instead of a single embedded Java string, with JavaScript split by domain (`state`, `api`, `routes`, `sessions`, `details`, `actions`, `route-modal`)
- **Centralized frontend state** — the UI now uses an explicit store (`uiState`, `getState`, `setState`, `patchState`) instead of ad hoc globals, making refresh, SSE updates, and selection flows more predictable
- **Safer DOM rendering** — major route, session, and detail panels no longer depend on large `innerHTML` blocks or inline event handlers; UI events are delegated through `data-action`
- **Route header redesign** — the selected route card now emphasizes operational context with route health metrics and active request context instead of a flat metadata row
- **Favicon and asset cleanup** — the web UI now ships a dedicated `favicon.svg`, and static assets are organized under `/assets/js` and `/assets/styles`

### Reliability and tests

- **Frontend helper test suite** — added `node --test` coverage for core web helpers and route-header derivation logic
- **Combined project validation** — `npm run test:all` runs frontend helper tests and Maven tests together, and CI workflows use that command before packaging
- **Live/request context fixes** — the route header now refreshes selected request and client context from the active session instead of staying pinned to the first route summary
- **Direction parsing fix** — client-to-target and target-to-client detection no longer rely on ambiguous substring matching, fixing TTFB and related UI calculations

## [0.5.0] - 2026-03-17

### Security

- **UI auth session for browser clients** — the control plane now supports `POST /api/auth/session` and stores UI authentication in an `HttpOnly` cookie; browser SSE no longer relies on `?token=` in the URL
- **Stronger control plane headers** — responses now include `Content-Security-Policy`, `Referrer-Policy`, and `Permissions-Policy`; the older `X-XSS-Protection` header was removed
- **Request and replay limits** — JSON request bodies and replay payloads are capped to reduce accidental or abusive oversized submissions
- **TLS secret preservation on route update** — editing a TLS route from the UI no longer clears stored keystore/truststore passwords when the password fields are left blank

### Reliability

- **Async session persistence off the Netty event loop** — payload and lifecycle writes are serialized through a dedicated writer so proxy traffic is less exposed to SQLite latency
- **Safer session store shutdown** — async writes are drained cleanly before SQLite closes, avoiding connection-closed races during tests and application shutdown
- **Bounded control plane executor** — the embedded HTTP server now uses a fixed-size executor with a bounded queue instead of an unbounded cached thread pool
- **Replay resource reuse** — replay requests now reuse a shared Netty event loop group instead of creating one per replay
- **Explicit SQLite schema versioning** — the database now uses `PRAGMA user_version` with deterministic migrations and legacy schema detection

### Operations

- **Runtime status endpoint** — `GET /api/runtime` exposes local operational state such as route count, session count, SSE clients, intercept mode, UI TLS status, and token configuration
- **Separated unit and integration test phases** — `mvn test` runs only unit tests while `mvn verify` runs `*IntegrationTest` via Failsafe
- **Coverage gate in verify** — JaCoCo now generates reports during `verify` and enforces an initial minimum coverage threshold for the bundle

## [0.4.0] - 2026-03-17

### Security

- **Bearer token authentication** — all `/api/*` endpoints reject requests without a valid `Authorization: Bearer <token>` header when `--ui-token` is set; the SSE endpoint also accepts `?token=` as a query parameter for browser `EventSource` clients that cannot set custom headers. When the flag is omitted, authentication is disabled (backward-compatible default)
- **HTTPS for the control plane** — `--ui-tls-keystore` (plus `--ui-tls-keystore-password` and `--ui-tls-keystore-type`) enables HTTPS on the web UI using the JDK `HttpsServer`; plain HTTP remains the default when the flag is absent
- **Encrypted passwords at rest** — keystore and truststore passwords stored in the SQLite `routes` table are now encrypted with AES-256-GCM; a 256-bit key is auto-generated on first run and written to `sessions/db.key` (POSIX permissions: `600`); existing plaintext values in older databases are read transparently (no migration needed)
- **Password masking in API** — `GET /api/config` no longer includes keystore or truststore passwords in its response payload
- **HTTP security headers** — every HTTP response now includes `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `X-XSS-Protection: 1; mode=block`, and `Cache-Control: no-store`
- **Route input validation** — listener host, target host, and SNI host are validated against a safe character allowlist; values containing shell injection characters (`; | & \` $ < > " '`) are rejected with `HTTP 400`

---

## [0.3.0] - 2026-03-16

### Route management from the UI

- Routes are now created, edited, and deleted entirely from the web UI
- Routes persist in SQLite and reload automatically on restart — no config file needed
- The app starts with zero routes if the database is empty; this is not an error
- Add/Edit route modal redesigned:
  - TLS sections for listener and target, shown only when transport is `TLS`
  - SNI Host, Verify hostname, and Trust all certificates moved inside the target TLS section so they are hidden for `PLAIN` transport
  - Client Authentication field for listener TLS (`None`, `Optional`, `Require`)
  - Keystore type merged into a single row with file and password fields
  - `— or keystore —` separator between cert+key and keystore options to communicate they are alternatives
  - Subsection labels inside TLS panels (Server Certificate, Truststore, Client Certificate)
  - Section headers redesigned as styled dividers with a horizontal rule
  - Modal header border separating title from form content
  - Modal widened to 620px max

### Config file

- Config file now manages application-level settings only: `ui`, `sessionsDir`, `interceptMode`, `tlsProtocols`, `tlsCiphers`
- `listener`, `target`, and `routes[]` fields removed from the config file schema
- All `--listen-*` and `--target-*` CLI flags removed

### Backend

- `routes` table extended with 16 nullable TLS material columns via idempotent `ALTER TABLE` migration (safe against existing databases)
- `SessionStore` persists and reloads full TLS material (cert, key, keystore, truststore paths and passwords) for each route
- `ControlPlaneServer` accepts and returns TLS material in route create/update payloads
- `TlsContextFactory.buildClientContext` handles null `TlsMaterial` to support target TLS with `insecureTrustAll` and no client certificate

### Bug fixes

- Route header showed only `→ target:port` before any requests were made; it now always shows `listener:port → target:port`
- SNI Host was not pre-filled when opening the Edit modal
- `Ctrl+C` sometimes failed to terminate the process: replaced `syncUninterruptibly()` with `await(timeout)` in `TcpMonProxy.close` so the shutdown hook returns even if Netty worker threads crash during buffer pool cleanup

---

## [0.2.0] - 2026-03-14

### Control plane — UI redesign

- Replaced request UUID column with Method + Path columns in the request table
- Color-coded HTTP status badges (2xx green, 3xx blue, 4xx amber, 5xx red)
- Route sidebar cards now show status border accent and latest request preview
- Route overview redesigned with stat blocks (Total, Open, Pending)
- Intercept panel surfaces pending payloads prominently above the timeline
- Headers section and timeline expanded by default
- Payload card: headers reordered above body
- Loading overlay during session detail fetch
- Relative timestamps (just now, 4m ago, 2h ago)
- Pending count visual alarm (amber pill / pulsing red pill at ≥3)
- Dark mode via `prefers-color-scheme`
- Empty state with onboarding hint

### Control plane — actionable insights

**Export & sharing**
- HAR export (HAR 1.2) for all sessions in the active route
- Copy as cURL for any captured request

**TLS visibility**
- TLS panel per session showing inbound and outbound protocol, cipher suite, and SNI

**Performance metrics**
- TTFB calculated from event timestamps, shown in the response card header (color-coded: green / amber / red)
- Duration and response size columns in the request table
- Average duration and error count summary in sidebar route cards
- Session timing waterfall replacing the raw event list: TLS inbound, TLS outbound, wait (TTFB), download, and total

**Multi-exchange**
- Exchange diff: side-by-side comparison of status codes and differing headers between exchanges

**Configuration visibility**
- `GET /api/config` endpoint exposing proxy routes, transport modes, and intercept mode (no credentials)
- Config panel accessible from the topbar

### Backend

- `GET /api/config` endpoint added to `ControlPlaneServer`
- Session summaries now include `durationMs` and `responseSizeBytes`
- `ControlPlaneServer` constructor receives `ProxyConfig` instead of `UiConfig` directly

### Bug fixes

- Copy body and Copy headers buttons broke when payload content contained single quotes — resolved by reading from session state instead of embedding data in HTML `onclick` attributes

---

## [0.1.0] - 2026-02-28

Initial release.

- TLS and mTLS proxy with configurable listener and target
- HTTP/1.1 payload parsing (chunked, gzip, brotli, deflate)
- Intercept mode: hold payloads for inspection and forwarding with optional editing
- Replay: resend captured requests to listener or target directly
- Session persistence in SQLite
- Multi-route support
- Live session updates over SSE
- Web control plane with request table, payload viewer, and session timeline
- YAML configuration file support
