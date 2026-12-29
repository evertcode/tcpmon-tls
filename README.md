# tcpmon-tls

`tcpmon`-style proxy for modern HTTP/TLS debugging.

`tcpmon-tls` is a Java tool for debugging local and remote integrations over TCP, TLS, and HTTP/HTTPS.

Current release: `0.10.0`

![tcpmon-tls control plane](docs/images/tcpmon-tls.png) It lets you inspect `request/response` traffic, intercept payloads, edit HTTP requests, resend them to the target, recapture them through the local listener, and run multiple routes in a single process.

## Highlights

- routes created and managed from the web UI, persisted in SQLite
- multiple listeners and targets per process
- HTTP `request/response` inspection from a local web UI
- route-centric control plane with operational route health and active request context
- interception, structured editing, and forwarding of requests
- per-route interception toggle — switch a single route to intercept from the UI at runtime, without restarting
- conditional interception per route — only pause requests matching a method/path filter, everything else forwards automatically
- mock/stub responses per route — reply with a canned status, headers, and body without ever reaching the target, even if it's unreachable
- per-route latency simulation — inject a fixed delay on the request and/or response leg to reproduce slow-network conditions
- replay to the target and recapture through the local listener, including recapture into `mTLS`-required listeners via a dedicated replay identity certificate
- a Request Builder to compose and send arbitrary requests to a route, including from an imported HAR entry
- cross-route search across all captured traffic, and free-text notes per session
- `TLS` and `mTLS` support for inbound and outbound connections, with per-route protocol and cipher suite overrides
- secure-by-default control plane — Bearer token required on any non-loopback host, cross-origin writes rejected, a strict Content Security Policy, and credentials masked in API responses
- optional HTTPS for the control plane
- WebSocket frame capture — text, binary, fragmented, control and `permessage-deflate` frames, live in a `Frames` tab
- live traffic inspector UI — list-first layout, pause/follow/clear live capture, failed-connection markers, `method:`/`status:`/`host:`/`failed:` filter chips, keyboard navigation with a row context menu, and `TLS` and `Timing` tabs with the certificate chain and a DNS/connect/TLS breakdown
- inspection tools — `Hex` view for binary bodies, side-by-side comparison of two exchanges, and a time range filter with filtered HAR export
- operations — `GET /api/health` for probes, Prometheus metrics at `/api/metrics`, session retention, a per-session capture limit, proxy timeouts and a connection limit
- session export and import between `tcpmon-tls` instances, including raw TCP sessions
- `JSON` or `YAML` config file for application-level settings only

## Typical use cases

- debug `local HTTP -> remote HTTPS`
- inspect requests and responses without changing the client
- reproduce integration failures from captured traffic
- validate `TLS/mTLS` connectivity to remote backends
- run several local routes against different targets

The most useful and tested flows today are:

- `local HTTP -> remote HTTPS`
- `local HTTP -> remote HTTP`
- `local TLS -> remote TLS`
- request recapture from the local UI

## What it does

- exposes local TCP or TLS listeners defined via the UI
- forwards traffic to TCP or TLS targets
- supports inbound and outbound `mTLS`
- persists routes and session history in SQLite
- exposes a local web UI for inspection and route management
- separates HTTP `request` and `response` messages when possible
- supports multiple HTTP exchanges within a single keep-alive session
- can resend a request:
  - to the local listener for recapture
  - directly to the configured target

## Requirements

- Java 21
- Maven 3.9+ to build

## Docker

The easiest way to run `tcpmon-tls` is with Docker:

```bash
docker compose up --build
```

Open the UI:

```text
http://localhost:8080/
```

Session data is persisted in a named Docker volume (`sessions_data`). Routes survive container restarts.

The container binds the control plane to `0.0.0.0`, so the API always requires a token. Set your own with `TCPMON_UI_TOKEN`:

```bash
TCPMON_UI_TOKEN=your-secret-token docker compose up --build
```

If `TCPMON_UI_TOKEN` is not set, a random token is generated at startup and printed once in the container logs (`docker compose logs tcpmon | grep "generated API token"`).

The image runs as the unprivileged user `tcpmon` (UID/GID `10001`) and declares a `HEALTHCHECK` against `GET /api/health`, so `docker ps` reports `healthy` once the control plane is up. The check uses plain HTTP on port 8080: adjust it if you change `--ui-port` or enable `--ui-tls-keystore`.

Upgrading from an image older than 0.7.0: files in an existing `sessions_data` volume are owned by root. Hand them over to the new user once:

```bash
docker compose run --rm --user root --entrypoint chown tcpmon -R 10001:10001 /app/sessions
```

### Health endpoint

`GET /api/health` needs no token and returns no traffic data:

```json
{"status":"UP","version":"0.10.0","uptimeSeconds":42}
```

To pass additional CLI flags:

```bash
docker compose run --rm tcpmon --intercept-mode REQUEST
```

## Build

```bash
mvn -q package -DskipTests
```

Resulting jar:

```text
target/tcpmon-tls-0.10.0.jar
```

## Quick start

Start the proxy:

```bash
java -jar target/tcpmon-tls-0.10.0.jar
```

Open the UI and create routes from there:

```text
http://127.0.0.1:8080/
```

The app starts with no routes. Use the `+` button in the sidebar to add one. Routes persist across restarts — no config file needed.

## Routes

Routes are the core concept. Each route defines:

- a **listener** — local address and port where clients connect
- a **target** — remote host, port, and transport mode

Routes are created, edited, and deleted from the web UI. They are stored in the SQLite database and reloaded automatically on restart.

### Adding a route

Click `+` in the sidebar. Fill in:

| Field | Description |
|---|---|
| Route ID | Unique identifier for the route |
| Listener Host | Local bind address (`0.0.0.0` or `127.0.0.1`) |
| Listener Port | Local port clients connect to |
| Listener Transport | `PLAIN` or `TLS` |
| Target Host | Remote hostname or IP |
| Target Port | Remote port |
| Target Transport | `PLAIN` or `TLS` |
| Rewrite Host header | Rewrite `Host` to match target (recommended for HTTP->HTTPS) |

When **Target Transport** is `TLS`, additional fields appear:

| Field | Description |
|---|---|
| SNI Host | Hostname announced in the TLS handshake (defaults to target host) |
| Verify hostname | Enable hostname verification |
| Trust all certificates | Disable certificate validation (local testing only) |
| Client Certificate / Keystore | Outbound mTLS material |
| Truststore | Trust material for validating the remote certificate |
| TLS protocols / Cipher suites | Override the global `tlsProtocols`/`tlsCiphers` config for this target only; leave blank to use the global default |

When **Listener Transport** is `TLS`, additional fields appear:

| Field | Description |
|---|---|
| Certificate file / Keystore | Server certificate for the local TLS listener |
| Truststore | Trust material for validating inbound client certificates |
| Client Authentication | `None`, `Optional`, or `Require` (for inbound mTLS) |
| TLS protocols / Cipher suites | Override the global `tlsProtocols`/`tlsCiphers` config for this listener only; leave blank to use the global default |
| Recapture client identity | A client certificate/keystore presented when recapturing a request through this listener. Required if Client Authentication is `Require` — see [Recapture into an mTLS-required listener](#recapture-into-an-mtls-required-listener) |

### Simulating a slow network

Each route has an optional **Simulation** section with two fields:

| Field | Description |
|---|---|
| Request delay (ms) | Delay applied before forwarding the client's request to the target |
| Response delay (ms) | Delay applied before forwarding the target's response to the client |

Both default to `0` (no delay, current behavior). The delay only applies to traffic that is forwarded immediately — it does not add to the time a payload spends held for manual interception.

### Conditional interception

Requests pause on a route when `--intercept-mode` intercepts requests globally, or when the route's **Intercept** toggle is on (see [Interception](#interception)). Each route can narrow that down with an optional method/path filter in the **Conditional Interception** section:

| Field | Description |
|---|---|
| Method | Only pause requests with this HTTP method (case-insensitive). Blank matches any method |
| Path contains | Only pause requests whose path contains this substring. Blank matches any path |

If both are blank (the default), the route intercepts unconditionally. The filter only applies to the request direction — response interception under `RESPONSE`/`BOTH` mode is unaffected.

### Mock responses

Each route can serve a canned response for matching requests instead of reaching the target, via the **Mock Response** section:

| Field | Description |
|---|---|
| Status code | HTTP status code to return. `0` disables mocking (default) |
| Method | Only mock requests with this HTTP method. Blank matches any method |
| Path contains | Only mock requests whose path contains this substring. Blank matches any path |
| Headers | Response headers, one `Name: Value` per line |
| Body | Response body |

Mocking works even if the target is unreachable — a request that doesn't match the mock filter still proxies normally to the target (or fails the same way an unmocked route would if the target is down).

### Typical route: local HTTP → remote HTTPS

| Field | Value |
|---|---|
| Listener Host | `127.0.0.1` |
| Listener Port | `9000` |
| Listener Transport | `PLAIN` |
| Target Host | `jsonplaceholder.typicode.com` |
| Target Port | `443` |
| Target Transport | `TLS` |
| Rewrite Host header | ✓ |
| Trust all certificates | ✓ (or provide a truststore) |

Test:

```bash
curl -v http://127.0.0.1:9000/posts/1
```

## Configuration file

The config file manages **application-level settings only**. Routes are stored in the database, not in the config file.

Generate an example:

```bash
java -jar target/tcpmon-tls-0.10.0.jar --init-config tcpmon.json
# or
java -jar target/tcpmon-tls-0.10.0.jar --init-config tcpmon.yaml
```

Start with a config file:

```bash
java -jar target/tcpmon-tls-0.10.0.jar --config tcpmon.json
```

### Config file fields

```json
{
  "ui": {
    "host": "127.0.0.1",
    "port": 8080,
    "enabled": true,
    "apiToken": "your-secret-token",
    "tlsKeystore": "./ui-keystore.p12",
    "tlsKeystorePassword": "changeit",
    "tlsKeystoreType": "PKCS12",
    "redactHeaders": ["Authorization", "Proxy-Authorization", "Cookie", "Set-Cookie"]
  },
  "sessionsDir": "./sessions",
  "interceptMode": "NONE",
  "tlsProtocols": ["TLSv1.3", "TLSv1.2"],
  "tlsCiphers": [],
  "logging": {
    "level": "INFO",
    "format": "text",
    "accessLog": false,
    "metricsLog": false
  },
  "retention": {
    "maxAge": "7d",
    "maxSessions": 10000
  },
  "capture": {
    "maxBytesPerSession": "10MB"
  },
  "proxy": {
    "idleTimeout": "5m",
    "connectTimeout": "10s",
    "maxConnections": 200
  }
}
```

`apiToken`, `tlsKeystore`, `tlsKeystorePassword`, and `tlsKeystoreType` are optional. Omit them to run without authentication or HTTPS.

The same in `YAML`:

```yaml
ui:
  host: 127.0.0.1
  port: 8080
  enabled: true
  apiToken: your-secret-token
  redactHeaders: [Authorization, Proxy-Authorization, Cookie, Set-Cookie]
sessionsDir: ./sessions
interceptMode: NONE
tlsProtocols:
  - TLSv1.3
  - TLSv1.2
logging:
  level: INFO
  format: text
  accessLog: false
  metricsLog: false
retention:
  maxAge: 7d
  maxSessions: 10000
capture:
  maxBytesPerSession: 10MB
proxy:
  idleTimeout: 5m
  connectTimeout: 10s
  maxConnections: 200
```

### CLI flags

```bash
java -jar target/tcpmon-tls-0.10.0.jar \
  --ui-host 127.0.0.1 \
  --ui-port 8080 \
  --ui-enabled=true \
  --ui-token your-secret-token \
  --sessions-dir ./sessions \
  --intercept-mode NONE \
  --log-level INFO \
  --log-format text \
  --config tcpmon.json
```

| Flag | Description |
|---|---|
| `--config <path>` | Load settings from a JSON or YAML file |
| `--init-config <path>` | Write an example config to the given path |
| `--ui-host` | Bind address for the web UI |
| `--ui-port` | Port for the web UI |
| `--ui-enabled` | Enable or disable the web UI |
| `--ui-token` | Bearer token required on all `/api/*` requests. Falls back to `TCPMON_UI_TOKEN`. When omitted, auth is disabled on loopback hosts and a token is generated on any other host |
| `--ui-redact-headers` | Comma-separated header names masked in API responses (default `Authorization,Proxy-Authorization,Cookie,Set-Cookie`); `--ui-redact-headers=` disables redaction |
| `--ui-tls-keystore` | Keystore path to enable HTTPS for the control plane |
| `--ui-tls-keystore-password` | Password for the UI TLS keystore |
| `--ui-tls-keystore-type` | Keystore type (`PKCS12` by default) |
| `--sessions-dir` | Directory for the SQLite session database |
| `--intercept-mode` | `NONE`, `REQUEST`, `RESPONSE`, or `BOTH` |
| `--proxy-idle-timeout` | Close proxied connections with no traffic for this long (default `5m`; `0` disables). Connections holding an intercepted payload are never closed for idleness |
| `--proxy-connect-timeout` | Timeout to open the upstream connection (default `10s`) |
| `--proxy-max-connections` | Maximum concurrent client connections across all listeners (unlimited by default) |
| `--capture-max-bytes` | Store at most this many payload bytes per session (`1048576`, `512KB`, `10MB`, `1GB`); traffic beyond it is still forwarded. Unlimited by default |
| `--retention-max-age` | Remove closed sessions older than this (`45s`, `30m`, `12h`, `7d` or ISO-8601 `PT12H`); disabled by default |
| `--retention-max-sessions` | Keep at most this many sessions, removing the oldest closed ones first; disabled by default |
| `--log-level` | Logging level: `TRACE`, `DEBUG`, `INFO`, `WARN`, or `ERROR` |
| `--log-format` | Console log format: `text` or `json` |
| `--access-log` | Enable control plane access logs |
| `--metrics-log` | Enable lightweight metrics logs for selected API queries |

### Logging

By default, `tcpmon-tls` logs operational events at `INFO`: startup, shutdown, bound routes, control plane state, route changes, replay completion, and warnings/errors. Use `DEBUG` when diagnosing route connectivity, TLS handshakes, replay behavior, or connection lifecycle. Use `TRACE` only for short local investigations.

Logs intentionally do not include payload bodies, base64 payloads, API tokens, keystore passwords, private keys, or full certificates. Captured traffic remains in the SQLite session store and the web UI; logs are for runtime diagnosis, not traffic history.

## Certificates and TLS

TLS material can be provided as:

- `PEM` certificate + private key files
- `JKS` or `PKCS12` keystore

Both are supported for listener (server) and target (client) sides.

### When to use SNI Host

Controls the hostname sent in the TLS handshake to the remote target. Useful when:

- connecting by IP but the certificate is issued for a hostname
- the remote server uses TLS virtual hosting
- you want to decouple the target host from the SNI announcement

### `Trust all certificates`

Disables remote certificate validation for outbound TLS. Intended for local testing or environments with internal certificates. Should not be used in production.

### `Rewrite Host header`

Rewrites the HTTP `Host` header before sending the request to the remote target. Needed in flows like `curl http://127.0.0.1:9000/...` where the backend expects `Host: api.example.com`. Without this, many backends return `403`, `421`, or incorrect responses.

### Recapture into an mTLS-required listener

Recapturing a request resends it through the route's own local listener so it gets captured as a new session. If the listener's **Client Authentication** is `Require`, that handshake needs a client certificate — but the proxy never holds the real client's private key, so it can't impersonate the original caller. Configure a **Recapture client identity** (a certificate/keystore dedicated to this purpose) in the listener's TLS section; the proxy presents it only when recapturing into that listener. Without one, recapture into a `Require`-mode listener fails with an explicit error instead of a generic connection failure.

## Local UI

The route view shows the captured request list and, next to it, an inspector that opens on the request and response bodies of the selected request. Each side has its own scroll, and the body viewers fill the height of the inspector. Drag the divider (or focus it and use the arrow keys, `Home` and `End`) to resize the split; the size is remembered in the browser. The selected request's method, path, status, duration and client stay pinned at the top of the inspector. On narrow windows (1180px or less) the routes panel stacks above the list and the inspector opens as a drawer below it. The design tokens and component rules behind the UI are documented in [DESIGN.md](DESIGN.md).

The UI shows:

- route list with Add, Edit, and Delete actions
- request list with method, path, response status, duration, and response size per request; failed connections (refused, reset, timed out, TLS handshake failures) are marked `Failed` with the reason on hover
- performance summary per route (average duration, error count)
- an inspector with `Body`, `Headers`, `Timing` and `TLS` tabs (plus `Frames` for WebSocket sessions); the selected tab is remembered
- a `Request` / `Response` switch on the `Body` tab when the inspector is too narrow for both bodies; it starts on the response, or on the request while there is none, and remembers your choice
- a focus mode (`Focus bodies`, or `F`) on windows wider than 1180px: the routes are hidden, the list becomes a rail and both bodies sit side by side; `j` / `k` still move between requests
- `TLS` tab: inbound and outbound handshake details (protocol, cipher suite, SNI, ALPN, handshake time, whether the peer was verified) and the certificate chain with subject, issuer, SANs and days until expiry
- `Timing` tab: a connection breakdown bar (DNS, connect, TLS, wait, transfer) and the session waterfall
- previous / next arrows in the request header (`4 of 5 on this connection`) to step through the exchanges of a keep-alive session
- a free-text note per session, opened with the `Note` button in the selected request header
- a `Search all routes` toggle in the request table to search across every route instead of just the active one

### Live capture

The capture controls sit above the request list:

- `Capturing` / `Paused` (`P`) — pausing freezes the list so rows stop moving while you read; new requests are still recorded and the button counts them. Resuming loads them.
- `Follow newest` — selects each new request as it arrives.
- `Clear` — deletes the captured requests of the route, after a confirmation.

### Filtering requests

The search field accepts free text (matched against the request path and the target host) and filter tokens:

| Token | Example | Matches |
|---|---|---|
| `method:` | `method:POST` | the request method |
| `status:` | `status:404`, `status:5xx` | an exact status or a status class |
| `host:` | `host:api.example.com` | the target host (substring) |
| `failed:` | `failed:true` | only failed connections |

Each token is shown as a chip under the toolbar; its `×` removes it. The `Failed` toggle in the toolbar does the same as `failed:true` and shows how many failed requests the route has. `GET /api/requests` accepts the same filters as `method`, `status` (`404` or `5xx`), `host` and `failed=true`.

### Keyboard and row actions

- `j` / `k` (or the arrow keys) move the selection in the request list; `Enter` moves focus to the inspector and `Esc` returns it to the selected row. `F` toggles the focus mode and `Esc` leaves it.
- `/` focuses the search field, `Cmd+K` (`Ctrl+K`) opens the command palette and `?` lists every shortcut.
- Right-click a row, or press `Shift+F10` / the context menu key, for `Copy as cURL`, `Send via proxy`, `Compare with selected` and `Filter by host`, `status` or `method`.

### Available actions

For `CLIENT_TO_TARGET` payloads:

- `Send via proxy` — resends the request through the local listener, so it is captured again as a new session
- `Send to target` — resends the request directly to the configured target
- `Edit & send` — edits the request before sending it via the proxy or to the target
- `Copy as cURL` — copies the request as a ready-to-run `curl` command

After a send, the notification shows where it went, the response status and the duration, for example `Sent via proxy → 200 in 23 ms`.

For intercepted payloads:

- `Forward original`
- `Edit and forward`
- `Drop` — discards the request without forwarding it and closes the client connection

### Hex view

Request and response bodies, and raw TCP payloads, have a `Hex` view next to `Pretty`/`Raw` (`Text` for bodies that are not JSON or XML). It shows 16 bytes per row as offset, hex and ASCII, in the `hexdump -C` layout, with non-printable bytes shown as dots. The bytes are the body after chunked and `Content-Encoding` decoding; a non-HTTP payload is shown whole.

Bodies with a non-text `Content-Type` (for example `image/png` or `application/octet-stream`) or that are not valid UTF-8 open in `Hex` by default. The view loads the first 64 KiB and shows `Showing first 64 KiB` with `Load all` for larger bodies.

The bytes come from `GET /api/sessions/{id}/exchanges/{index}/body?direction=request|response`, which returns `bodyBase64` and `bodyByteLength` next to `bodyText`. Add `maxBytes=N` to limit `bodyBase64` to the first N bytes.

### Compare exchanges

To compare two requests, for example an original call and its replay, Cmd+click (Ctrl+click on Linux and Windows) both rows in the request table. Selected rows get a marker on the left, and the toolbar shows `Compare (N)`; picking a third row drops the oldest one, and clicking a selected row again removes it. `Compare (2)`, or the `Compare selected exchanges` palette command, opens the `Compare exchanges` dialog.

`A` is always the exchange that started first. The `Request` and `Response` tabs each show the start line, a header table (matched by name, ignoring case, with changed, added and removed headers highlighted) and a line diff of the body. JSON and XML bodies are pretty-printed before the diff, so a changed field shows up as its own line. Bodies cut off by the capture preview are loaded in full first.

### WebSocket frames

When the target answers a request with `101 Switching Protocols` and `Upgrade: websocket`, the connection is treated as WebSocket from then on. The upgrade request and the `101` response stay in the request table as one exchange with a `WebSocket` badge; every frame after it is stored separately, with client frames unmasked. Mock rules, interception and Host rewriting only apply to the HTTP part.

For those sessions the detail panel shows `Exchange` and `Frames` tabs. `Frames` lists each frame with `#`, `Direction`, `Type`, `Size` and `Time`, and adds new frames live while the connection is open. The type is `Text`, `Binary`, `Continuation`, `Ping`, `Pong` or `Close {code} {reason}`, and the `All`, `Data` and `Control` chips filter the list. Selecting a frame shows its payload with the same `Pretty`/`Raw`/`Hex` viewer as HTTP bodies; binary and control frames open in `Hex`.

- **Fragmented messages:** every fragment is listed, and the final one shows the whole message reassembled from its fragments.
- **Compression:** when the handshake negotiates `permessage-deflate`, compressed messages are inflated (with or without context takeover) and tagged `compressed`; `Size` stays the size on the wire.
- **Frames split across TCP reads** are joined before they are stored.

Frame payloads count towards the [capture limit](#capture-limit). A protocol error (for example a control frame longer than 125 bytes or a continuation without a first fragment), a frame or message larger than 16 MiB, or a payload that does not inflate stops frame capture for that direction and records a `WEBSOCKET_CAPTURE_STOPPED` event with the reason; the traffic is still forwarded.

The frames are also available from `GET /api/sessions/{id}/ws-frames?afterSeq=N&limit=N` (`limit` defaults to 200, up to 1000). Each frame has `seq`, `direction`, `opcode`, `fin`, `length` (wire size), `payloadBytes`, `storedBytes`, `payloadBase64`, `compressed`, `closeCode`, `closeReason`, `message` (`opcode`, `payloadBytes`, `storedBytes`, `payloadBase64` on the final fragment of a fragmented message) and `timestamp`, and `hasMore` tells whether more frames follow. The SSE stream sends a `ws-frame` event for each stored frame. Session export and import (`/api/export`) does not include frames yet.

### Request Builder

The `New request` button in the sidebar opens a Request Builder modal: pick a route, then compose a method, path, query, HTTP version, headers, and body from scratch, and send it with `Send to target` or `Send via proxy`. The builder stays open after sending and shows the response status, headers and body below the form, so you can tweak the request and send it again. Bodies larger than 1 MiB are truncated in this view. Imported HAR entries prefill the same modal.

`POST /api/replay` returns `responseStatusCode` (or `null` when the response is not HTTP), `responseBase64` (the response bytes, capped at 1 MiB) and `responseTruncated`, in addition to the byte counts and duration.

### HAR export and import

- `Export HAR` — exports all sessions in the active route as a HAR 1.2 file, importable in Chrome DevTools or Postman
- `Export filtered as HAR` (request table toolbar) — exports only the requests that match the current filters (search, method, status and time range), across all pages, up to 1,000 requests
- `Import HAR` — the sidebar's import button loads a HAR file and opens the Request Builder prefilled with a chosen entry (method, path, query, headers, body); if the file has multiple entries, a picker lets you choose which one to load

### Time range filter

The request table toolbar has a `Time` selector: `Last 15 min`, `Last hour`, `Last 24 h`, `All time` and `Custom…`. `Custom…` shows `From` and `To` fields in local time; `To` includes its whole minute. The selection is kept in the browser (localStorage) and `Clear filters` resets it to `All time`. Relative ranges are computed when the table loads, so paging through results keeps the same window.

`GET /api/requests` and `GET /api/request-facets` accept the same range as `from` and `to` ISO-8601 instants (for example `2026-12-18T10:00:00Z`), compared with the start of each request. Both bounds are inclusive and optional. An invalid value returns `400`.

### Session export and import

A HAR file only keeps HTTP requests. To move captured sessions between tcpmon instances, including raw TCP traffic, use a session export. In the UI, use the sidebar buttons `Export sessions` and `Import sessions`, or the command palette entries with the same names. `Export sessions` exports the selected route, or every route when none is selected.

- `GET /api/export?routeId=&from=&to=` downloads `tcpmon-export-{date}.json` in the `tcpmon-export/v1` format. Every session comes with its events and the payload bytes in base64. `from` and `to` are ISO-8601 instants (`2026-12-17T10:00:00Z`) compared with the session start, and both bounds are inclusive. All parameters are optional.
- By default the headers listed in `ui.redactHeaders` are replaced with `[redacted]` in the exported payloads, like in every other control plane response. Add `includeSecrets=true` to export the original bytes. The file then contains credentials, so treat it as a secret.
- `POST /api/import` takes the exported file (up to 50 MB) and returns `{"imported": n, "skipped": m}`:
  - imported sessions get new ids, so importing the same file twice stores the sessions twice;
  - a session keeps its route when a route with that id exists, otherwise it appears under the `imported` group;
  - sessions that were still open at export time are stored as `CLOSED`;
  - malformed sessions are skipped;
  - a file with another format version is rejected with `400`.

### Overview and route health

The `Overview` view shows every route at once for the last 15 minutes, hour or 24 hours. It reads from `GET /api/overview?windowMinutes=60`.

- **Error rate** counts 5xx responses and finished requests that got no response, such as a dropped request or a target that never answered. A request that is still in flight is not counted as an error. 4xx responses are reported apart as `clientErrors`.
- **Health:**
  - `healthy`: under 5% errors.
  - `degraded`: 5% or more errors.
  - `failing`: 20% or more errors, over at least 20 requests. With fewer requests, a route is at most `degraded`, so one bad request does not mark it as failing.
  - `idle`: no requests in the window.
- Each route row and the totals include `requests`, `errors`, `noResponses` (already included in `errors`), `clientErrors`, `errorRate`, `p50Ms` and `p95Ms`.

### Prometheus metrics

`GET /api/metrics` returns the Prometheus text format (`text/plain; version=0.0.4`). When a token is configured it requires the token, like the rest of `/api/*`.

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `tcpmon_connections_active` | gauge | `route` | Client connections open right now |
| `tcpmon_connections_total` | counter | `route` | Client connections accepted since start (rejected ones are not counted) |
| `tcpmon_bytes_total` | counter | `route`, `direction` (`client_to_target`, `target_to_client`) | Bytes forwarded, including mock responses and bytes beyond the capture limit |
| `tcpmon_exchanges_total` | counter | `route`, `status_class` (`1xx` to `5xx`) | HTTP responses seen, counted when a chunk from the target starts with a status line |
| `tcpmon_pending_intercepts` | gauge | none | Payloads held for interception |
| `tcpmon_sessions_stored` | gauge | none | Sessions in the session database |

The counters are kept in memory. They reset when the process restarts and are not affected by retention. Every configured route is listed, with zero values when it has no traffic.

Sample scrape config:

```yaml
scrape_configs:
  - job_name: tcpmon
    metrics_path: /api/metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/tcpmon-token
    static_configs:
      - targets: ["tcpmon:8080"]
```

### Configuration panel

The topbar exposes a `Config` button that shows the active proxy configuration: routes, listener and target addresses, transport modes, and intercept mode. This reads from `GET /api/config`.

## Security

Defaults since 0.7.0:

- **Token on exposed hosts** — on a loopback host the API is open; on any other host (for example `0.0.0.0` in Docker) a token is always required, and one is generated when none is set. See [Authentication](#authentication).
- **No cross-site writes** — `POST`, `PUT`, `PATCH` and `DELETE` requests whose `Origin` header does not match the control plane are rejected with `403`. Clients that send no `Origin` (curl, scripts) are not affected.
- **Strict Content Security Policy** — the UI loads scripts and styles only from its own origin, with no inline code.
- **Credentials masked** — `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` values are redacted in API responses and exports. See [Sensitive header redaction](#sensitive-header-redaction).
- **Unprivileged container** — the Docker image runs as UID `10001`.

### Authentication

The token is resolved in this order: `--ui-token`, the `TCPMON_UI_TOKEN` environment variable, then `ui.apiToken` in the config file. Prefer the environment variable over the flag so the token does not show up in `ps` output.

When a token is set, every `/api/*` request must include:

```
Authorization: Bearer your-secret-token
```

The web UI asks for the token once and stores it in an `HttpOnly` session cookie, which the browser also sends on the live updates stream (`/api/events`). Scripts and other clients send the `Authorization` header, including on the SSE stream:

```bash
curl -N -H "Authorization: Bearer your-secret-token" http://127.0.0.1:8080/api/events
```

The token is never accepted as a URL query parameter, because URLs end up in logs, browser history and `Referer` headers.

When no token is configured:

- on a loopback host (`127.0.0.1`, `localhost`, `::1`), the API is open (default for local use);
- on any other host (for example `0.0.0.0`), a random token is generated at startup and logged once as `Control plane exposed on <host>:<port>; generated API token: <token>`. The token changes on every restart, so set your own for stable access.

Tokens are compared in constant time.

### Sensitive header redaction

Values of `Authorization`, `Proxy-Authorization`, `Cookie` and `Set-Cookie` are masked in every API response: parsed headers, raw payloads used by the intercept editor, and exchange bodies. The UI shows them as `••• (redacted)`. Change the list with `ui.redactHeaders` or `--ui-redact-headers`; an empty list disables redaction.

Captured traffic is stored unmodified, so:

- replaying a captured request sends the original values;
- editing an intercepted request or using **Edit & send** keeps the original value for any header still showing the placeholder (`[redacted]`), while values you type are sent as typed;
- **Copy as cURL**, HAR export and JSON/XML downloads contain the placeholder, not the secret.

Redaction applies to HTTP header blocks only; raw TCP payloads and HTTP bodies are shown as captured.

### HTTPS for the control plane

Provide a PKCS12 or JKS keystore to serve the UI over HTTPS:

```bash
java -jar target/tcpmon-tls-0.10.0.jar \
  --ui-tls-keystore ./ui.p12 \
  --ui-tls-keystore-password changeit
```

The control plane is then available at `https://127.0.0.1:8080/`.

### Encrypted passwords at rest

Keystore and truststore passwords stored in the SQLite database are encrypted with **AES-256-GCM**. A 256-bit key is generated automatically on first run and written to `sessions/db.key`. On POSIX systems the file is created with `600` permissions. Existing databases with plaintext passwords are migrated transparently on first read.

Do not delete or move `db.key` while routes with TLS passwords exist in the database — it is required to decrypt them.

### HTTP security headers

The UI page and API responses include:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `geolocation=(), microphone=(), camera=()` |
| `Cache-Control` | `no-store` |

Static assets (`/assets/*`) and the live updates stream (`/api/events`) send `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Cache-Control: no-cache`.

## Persistence

Session history and routes are stored under the directory configured in `sessionsDir`.

```text
sessions/
├── sessions.db   # SQLite database (routes, sessions, events)
└── db.key        # AES-256-GCM encryption key for stored passwords
```

### What is stored

- routes (listener, target, transport, TLS material paths)
- session open/close metadata
- lifecycle events and errors
- TLS metadata
- request/response payloads
- event details used by the local UI

`pending payloads` remain in memory only and are not restored after restart.

### Retention

By default every session is kept and `sessions.db` grows without limit. Set a retention policy to bound it:

```bash
java -jar target/tcpmon-tls-0.10.0.jar --retention-max-age 7d --retention-max-sessions 10000
```

- A background job runs every minute and removes closed sessions, with their events and exchanges.
- `--retention-max-age` removes sessions that started before `now - maxAge`.
- `--retention-max-sessions` removes the oldest closed sessions until the total is within the limit.
- Open sessions and sessions with a pending intercept are never removed, so the total can briefly exceed the limit.
- The policy and the last run appear in `GET /api/runtime` (`retention`) and in the Overview strip (`Retention`).

SQLite reuses the freed pages for new traffic but does not shrink the file. Run `sqlite3 sessions/sessions.db 'VACUUM'` while tcpmon-tls is stopped to reclaim disk space.

### Connection limits

- **Idle timeout** (`--proxy-idle-timeout`, default `5m`): a connection with no reads or writes for this long is closed. The session ends with status `IDLE_TIMEOUT` and shows `Closed: idle timeout` in its timeline. Connections holding an intercepted payload stay open while you decide. Raise it or pass `0` for long-polling, SSE or WebSocket clients that stay quiet for longer.
- **Connect timeout** (`--proxy-connect-timeout`, default `10s`): an upstream that does not accept the connection in time fails the session with `TARGET_CONNECT_FAILED`.
- **Max connections** (`--proxy-max-connections`): extra connections are closed right away. They are logged and counted in `GET /api/runtime` (`proxyLimits.rejectedConnections`) but do not create sessions, so a connection flood cannot fill the session store.

### Capture limit

Long-lived connections (downloads, streaming, large uploads) can store a lot of data. `--capture-max-bytes 10MB` caps the payload bytes stored per session, counting both directions:

- the proxy keeps forwarding all traffic; only storage stops;
- the payload that crosses the limit is stored up to the limit, and later payloads are skipped;
- the session gets a `CAPTURE_TRUNCATED` event and a `Capture truncated` badge in the request table and the exchange header;
- intercepted (held) payloads are always stored in full, because the UI needs them to forward or edit the message.

## Interception

`--intercept-mode` supports:

- `NONE`
- `REQUEST`
- `RESPONSE`
- `BOTH`

When a direction is intercepted:

- the payload is not forwarded immediately
- it stays pending in memory
- you can forward it as-is, edit it, or drop it from the UI

`--intercept-mode` is a global switch across all routes. Each route can further narrow it down with a **Conditional Interception** method/path filter (see [Conditional interception](#conditional-interception)) so only requests matching that filter actually pause — everything else on the route forwards automatically.

### Per-route interception

Each route has an **Intercept** toggle in its header. Turning it on pauses requests on that route even when `--intercept-mode` is `NONE`; the route shows an **Intercepting** badge in the sidebar while it is on. The toggle is also available from the command palette (`Toggle intercept: <route>`) and through the API:

```bash
curl -X PUT http://127.0.0.1:8080/api/routes/orders-api/intercept \
  -H 'Content-Type: application/json' \
  -d '{"enabled": true}'
```

The setting is stored with the route and survives restarts. It applies immediately, without rebinding the listener, and only covers the request direction.

A paused request can be dropped with `POST /api/pending/{pendingId}/drop`, which discards it and closes the client connection.

Time a request spends held by the interceptor is recorded separately as `heldMs` (in `GET /api/requests` and `GET /api/sessions`, `null` when not held) and subtracted from `durationMs`, TTFB, route averages, and Overview percentiles. In the UI, held requests show a live elapsed counter in the intercept panel, a pause marker in the duration column, and a dedicated **Held** segment in the timing waterfall.

## Current limitations

- the UI HTTP parser supports `Content-Length`, `Transfer-Encoding: chunked`, `gzip`, `deflate`, and `br`
- it does not interpret HTTP/2 or incremental HTTP streaming
- WebSocket capture decodes `permessage-deflate` but no other extension; a connection using another one stops
  frame capture after the upgrade (the traffic is still forwarded)
- the tool is optimized for local debugging, not high throughput
- the UI is focused on HTTP; generic TCP traffic falls back to raw view

## Development

Run tests:

```bash
npm run test:all
mvn -q test
npm run test:web
```

`npm run test:all` runs both suites. `mvn -q test` covers the Java backend and control plane. Proxy integration tests (`*IntegrationTest`) are excluded from `mvn test` and run with `mvn -q verify`. `npm run test:web` runs the lightweight frontend helper suite with Node's built-in test runner, without extra dependencies.

## License

Apache-2.0. See [LICENSE](LICENSE).

## Project structure

```text
src/main/java/com/cafeina/tcpmon/
├── config/     # JSON/YAML config loading
├── proxy/      # listeners, bridges, and HTTP rewriting
├── replay/     # resend to listener or target
├── security/   # AES-256-GCM password encryption (PasswordEncryptor)
├── session/    # session model and persistence
├── tls/        # TLS context construction
├── util/       # helpers
└── web/        # local API and UI
```
