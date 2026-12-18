---
name: "Next version (0.7.0): hardening, operability, inspection and WebSocket"
description: "Secure-by-default control plane, bounded storage and proxy resources, health/metrics/export endpoints, richer UI inspection (time range, hex, diff) and WebSocket frame capture for tcpmon-tls 0.7.0."
created_at: "2026-12-17T00:00:00Z"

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

last_implementation_at: "2026-12-18T17:05:00Z"
has_completed_all_phases: "true"
---

# Next version (0.7.0): hardening, operability, inspection and WebSocket

## 🎯 Goal

Ship tcpmon-tls 0.7.0. The control plane should be secure by default and storage and proxy resources should be bounded. The release also adds health, metrics and export/import endpoints, new UI inspection tools (time range filter, hex view, exchange diff) and WebSocket frame capture.

## 👀 Context

No `AGENTS.md` exists. Conventions come from the existing code and [README.md](../../../README.md) ("Development" and "Current limitations" sections).

- **Verification command**: `npm run test:all` (runs `npm run test:web` and `mvn -q test`). Build: `mvn -q package -DskipTests`.
- **CLI and config**: [TcpMonTlsCommand.java](../../../src/main/java/com/cafeina/tcpmon/TcpMonTlsCommand.java) (picocli flags), [ProxyConfig.java](../../../src/main/java/com/cafeina/tcpmon/ProxyConfig.java), [UiConfig.java](../../../src/main/java/com/cafeina/tcpmon/UiConfig.java) (`host`, `port`, `enabled`, `apiToken`, `tlsMaterial`), [config/ConfigLoader.java](../../../src/main/java/com/cafeina/tcpmon/config/ConfigLoader.java).
- **Control plane**: [web/ControlPlaneServer.java](../../../src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java). It uses the JDK HttpServer with manual routing. `requireAuth()` compares the token with `String.equals`, and SSE runs on `/api/events`. [web/PayloadInspector.java](../../../src/main/java/com/cafeina/tcpmon/web/PayloadInspector.java) handles header and body parsing for the API.
- **Proxy**: [proxy/TcpMonProxy.java](../../../src/main/java/com/cafeina/tcpmon/proxy/TcpMonProxy.java), [proxy/FrontendHandler.java](../../../src/main/java/com/cafeina/tcpmon/proxy/FrontendHandler.java) and [proxy/BackendHandler.java](../../../src/main/java/com/cafeina/tcpmon/proxy/BackendHandler.java). Today they have no timeouts, no connection limit and no capture cap.
- **Persistence**: [session/SessionStore.java](../../../src/main/java/com/cafeina/tcpmon/session/SessionStore.java) is SQLite with `SCHEMA_VERSION = 15` and `migrateToVersionN` methods. Its tables are `sessions`, `session_events`, `routes`, `route_targets` and `session_exchanges`. There is no retention policy.
- **Replay**: [replay/ReplayService.java](../../../src/main/java/com/cafeina/tcpmon/replay/ReplayService.java).
- **Web UI** (vanilla JS, no build step): [src/main/resources/web/](../../../src/main/resources/web/). The main files are `index.html`, `styles/app.css`, `js/app.js` (SSE, keyboard), `js/sessions.js` (request table, filters), `js/details.js` (payload panels), `js/actions.js` (HAR export, cURL), `js/utils.js` (formatters) and `js/command-palette.js`.
- **Tests**: [src/test/java/com/cafeina/tcpmon/](../../../src/test/java/com/cafeina/tcpmon/) (JUnit 5) and [src/test/js/web-helpers.test.mjs](../../../src/test/js/web-helpers.test.mjs) (Node test runner).
- **Container**: [Dockerfile](../../../Dockerfile) currently runs `--ui-host 0.0.0.0` as root with no HEALTHCHECK, and [docker-compose.yml](../../../docker-compose.yml) publishes port 8080.
- **Release**: [CHANGELOG.md](../../../CHANGELOG.md), version in [pom.xml](../../../pom.xml). Pushing a tag triggers the GitHub release workflow.

## 🪜 Phases

### Phase 1: Mandatory API token on non-loopback hosts

Close the open admin API exposed by the Docker image. When the control plane binds to a non-loopback host without a token, the app generates a random token and logs it once. The token can also come from an environment variable, and token comparison becomes constant-time.

**Public contracts**

- CLI / config: `TCPMON_UI_TOKEN` environment variable, used when `--ui-token` and the config value are absent.
- `UiConfig`: new field `boolean apiTokenGenerated`.
- `ControlPlaneServer.requireAuth(HttpExchange)`: uses `MessageDigest.isEqual`.
- Log copy: `Control plane exposed on {host}:{port}; generated API token: {token}`.
- Tests `TcpMonTlsCommandTest`:
  - `reads ui token from TCPMON_UI_TOKEN when flag is absent`
  - `cli flag token overrides environment token`
  - `generates token when ui host is not loopback and no token is set`
  - `does not generate token for loopback host`
- Tests `ControlPlaneServerTest`:
  - `rejects api request with wrong token of same length`
  - `accepts cookie token after auth session`

**To-do**

- [x] Add the environment variable fallback and token generation (`SecureRandom`, 32 bytes, base64url) in `TcpMonTlsCommand.toConfig`.
- [x] Switch `requireAuth` to constant-time comparison.
- [x] Log the generated token once at startup.
- [x] Update the README security section and the `docker-compose.yml` comment explaining `TCPMON_UI_TOKEN`.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 2: Origin check for mutating requests and CSP

Block cross-site requests against mutating endpoints and add a Content Security Policy to the UI.

**Public contracts**

- `ControlPlaneServer`: `POST`, `PUT`, `PATCH` and `DELETE` on `/api/*` return `403 {"error":"Cross-origin request rejected"}` when the `Origin` header is present and differs from the control plane origin.
- Response header on `GET /`: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` (`ControlPlaneServer.CONTENT_SECURITY_POLICY`). `'unsafe-inline'` is no longer allowed. The inline theme bootstrap moves to `js/theme-bootstrap.js`. Inline `style="display:none"` attributes become `data-hidden-on-load`, which `js/initial-visibility.js` converts to CSSOM styles. Waterfall bars carry geometry in `data-left` and `data-width`, which `applyWaterfallGeometry` applies.
- Tests `ControlPlaneServerTest`:
  - `rejects mutating request with foreign origin`
  - `accepts mutating request with same origin`
  - `accepts mutating request without origin header`
  - `serves index with content security policy header`

**To-do**

- [x] Implement the origin check helper and apply it to mutating handlers.
- [x] Add the CSP header and make the inline bootstrap script compliant.
- [x] Manually check in the browser that the UI loads with no CSP violations.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 3: Sensitive header redaction

Mask credentials in API responses and in the UI. Raw bytes stay in storage so replay keeps working.

**Public contracts**

- Config `ui.redactHeaders` (list). Default: `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie` (`UiConfig.DEFAULT_REDACT_HEADERS`). CLI flag `--ui-redact-headers` (comma separated; an empty value disables redaction).
- `UiConfig`: new field `List<String> redactHeaders`. `ConfigFile.UiSection`: new field `List<String> redactHeaders`.
- New class `web/HeaderRedactor` (replaces the originally planned `PayloadInspector.redact`). It works on raw bytes because the API also exposes raw base64 payloads (intercept editor) and previews.
  - `byte[] redact(byte[] payload)`
  - `byte[] restore(byte[] edited, byte[] original)`
  - `SessionEvent redact(SessionEvent event)`
  - `Map<String, Object> redactMessage(Map<String, Object> message, boolean fullBody)`
  - `List<Map<String, Object>> redactMessages(List<Map<String, Object>> messages, boolean fullBody)`
  - Wire placeholder: `[redacted]` (ASCII, because header blocks are decoded as ISO-8859-1).
- `ControlPlaneServer` applies redaction to session details (events, requests, responses, exchanges) and the exchange body endpoint. It restores the original values in `POST /api/pending/{id}/forward` and in `POST /api/replay` with `http` plus a new optional `source: { sessionId, exchangeIndex }`. The Edit & send modal sends `source`.
- `SessionStore.findPending(String pendingId): Optional<PendingPayload>`.
- UI copy: redacted header value shown as `••• (redacted)`, with tooltip `Hidden by ui.redactHeaders. Replay uses the original value.` Redacted rows have no copy button.
- Tests `HeaderRedactorTest` (new):
  - `redacts configured headers case insensitively`
  - `keeps non sensitive headers and body untouched`
  - `does not redact when list is empty`
  - `redacts every response header occurrence`
  - `redacts pipelined messages`
  - `leaves non http payloads untouched`
  - `restores placeholders from original message`
  - `keeps placeholder when original has no such header`
  - `redacts stored event and drops previews`
- Tests `ControlPlaneServerTest`:
  - `session details redact sensitive headers`
  - `forwarding edited pending restores redacted headers`
  - `edited replay with source restores redacted headers`
- Tests `TcpMonTlsCommandTest`:
  - `redacts default sensitive headers`
  - `cli flag overrides redact headers`
  - `empty redact headers flag disables redaction`
- Tests `web-helpers.test.mjs`:
  - `renders redacted header placeholder without a copy button`

**To-do**

- [x] Add the config, CLI flag and defaults.
- [x] Apply redaction in the `ControlPlaneServer` response paths.
- [x] Render the redacted placeholder in `renderHeadersTable` (`actions.js`). Generated cURL keeps the placeholder.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 4: Health endpoint and container hardening

Add an unauthenticated liveness endpoint and run the container as non-root with a HEALTHCHECK.

**Public contracts**

- `GET /api/health` (no auth, GET only): `200 {"status":"UP","version":"0.6.16","uptimeSeconds":123}`. The version comes from the jar manifest `Implementation-Version` (added to the shade `ManifestResourceTransformer` in `pom.xml`), or `dev` when running from classes.
- `ControlPlaneServer`: package-private constructor that accepts a `java.time.Clock` (the public constructor uses `Clock.systemUTC()`) and `static String applicationVersion()`.
- `Dockerfile`: non-root `USER tcpmon` (UID/GID `10001`) that owns `/app`, plus `HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1`.
- README: Docker user and healthcheck, migration command for root-owned volumes from earlier images, and the health endpoint.
- Tests `ControlPlaneServerTest`:
  - `health endpoint responds without token` (also checks protected APIs still return 401 and POST returns 405)
  - `health endpoint reports version and uptime`

**To-do**

- [x] Implement the health handler, exempt from `requireAuth`.
- [x] Update the Dockerfile (non-root user, HEALTHCHECK) and document it in the README.
- [ ] Build the image locally and confirm the container reports `healthy` and runs as UID 10001. Pending: the Docker daemon was not running during implementation, and the user chose to verify it later.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 5: Session retention policy

Bound `sessions.db` growth by age and session count.

**Public contracts**

- CLI / config: `--retention-max-age` (`45s`, `30m`, `12h`, `7d` or ISO-8601; disabled by default) and `--retention-max-sessions` (int; disabled by default). Config file section `retention: { maxAge, maxSessions }` (`ConfigFile.RetentionSection`).
- New record `RetentionConfig(Duration maxAge, Integer maxSessions)` with `disabled()`, `enabled()`, `parseDuration(String)` and `formatDuration(Duration)`. New `ProxyConfig.retention` field; existing constructors default to `RetentionConfig.disabled()`.
- `SessionStore.pruneSessions(Instant olderThan, Integer maxSessions): int` removes closed sessions (events and exchanges go through cascading foreign keys). It skips open sessions and sessions with pending intercepts.
- `SessionStore.lastPrune(): Optional<PruneResult>`. New record `PruneResult(Instant prunedAt, int count)`.
- New class `session/RetentionScheduler` (daemon thread `session-retention`, runs every minute, starts only when the policy is enabled). `TcpMonApplication` starts and closes it.
- SSE event `sessions-pruned`, a `SessionChangeEvent` whose `reason` carries the removed count. The UI refreshes the session list and request table when it arrives.
- `GET /api/runtime` and `GET /api/config` add `retention: { enabled, maxAge, maxSessions, lastPrunedAt, lastPrunedCount }`.
- UI copy in the Overview strip: item `Retention` with the value `7d · 10,000 sessions` or `off`. It appears once the config is loaded.
- Tests `SessionStoreTest`:
  - `prunes closed sessions older than max age`
  - `keeps sessions newer than max age`
  - `prunes oldest sessions beyond max count`
  - `does not prune sessions with pending intercepts`
  - `prune removes events and exchanges in cascade` (also checks the `sessions-pruned` event)
- Tests `RetentionSchedulerTest` (new):
  - `run once prunes sessions older than max age relative to clock`
  - `disabled policy does not start thread`
- Tests `TcpMonTlsCommandTest`:
  - `retention is disabled by default`
  - `parses retention flags`
  - `parses retention durations`
  - `reads retention from config file`
- Tests `web-helpers.test.mjs`:
  - `overview strip shows the retention policy when config is loaded`
  - `formats retention policy labels`

**To-do**

- [x] Add the config, CLI flags and duration parsing.
- [x] Implement `pruneSessions` and `RetentionScheduler`, and wire them in `TcpMonApplication`.
- [x] Emit the SSE event. The UI refreshes the list and overview when it arrives.
- [x] Show the retention policy in the Overview strip.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 6: Per-session capture cap

Keep forwarding traffic, but stop persisting it once a session exceeds a byte budget.

**Public contracts**

- CLI / config: `--capture-max-bytes` (per session, both directions; bytes or `KB`, `MB`, `GB`, such as `10MB`; unlimited by default). Config file section `capture: { maxBytesPerSession }` (`ConfigFile.CaptureSection`).
- New record `CaptureConfig(Long maxBytesPerSession)` with `unlimited()`, `parseSize(String)` and `formatSize(Long)`. New `ProxyConfig.capture` field; existing constructors default to `CaptureConfig.unlimited()`.
- Database schema v16: `sessions.capture_truncated INTEGER NOT NULL DEFAULT 0` (`migrateToVersion16`).
- The limit is enforced centrally in `SessionStore` instead of in the proxy handlers, so it covers both directions, mocks and replays in one place.
  - `SessionStore.configureCaptureLimit(Long maxBytesPerSession)`, called by `TcpMonApplication`.
  - `SessionStore.recordPayload(...)` stores the crossing payload up to the limit (event detail `truncatedFromBytes`), skips later payloads (returns `null`), and always stores intercepted payloads in full.
  - `SessionStore.markCaptureTruncated(String sessionId)` records the lifecycle event `CAPTURE_TRUNCATED` once (`{ "capturedBytes": n, "limitBytes": m }`). The event type is uppercase to match the existing lifecycle types.
- API: session list, session details and request rows expose `captureTruncated: boolean`. `GET /api/config` and `GET /api/runtime` add `capture: { maxBytesPerSession, maxBytesPerSessionLabel }`.
- UI copy: badge `Capture truncated` in the request table status cell and in the exchange header, with tooltip `Traffic beyond {limit} was forwarded but not stored.`
- Tests `SessionStoreTest`:
  - `migrates schema to version 16`, plus the existing legacy migration tests now expect user_version 16
  - `marks session capture as truncated`
  - `stores intercepted payloads in full beyond capture limit`
  - `stores everything when capture is unlimited`
- Tests `TcpMonProxyIntegrationTest`:
  - `forwards full payload but stores only up to capture limit`
- Tests `TcpMonTlsCommandTest`:
  - `parses capture max bytes`
  - `capture is unlimited by default`
  - `parses and formats capture sizes`
- Tests `web-helpers.test.mjs`:
  - `status cell shows capture truncated badge with configured limit`

**To-do**

- [x] Add the flag and size parsing.
- [x] Track captured bytes per session and stop storing beyond the cap. Done in `SessionStore.recordPayload` instead of the handlers.
- [x] Add the migration, the API field and the UI badge.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 7: Proxy timeouts and connection limit

Protect the proxy against stuck and runaway connections.

**Public contracts**

- CLI / config:
  - `--proxy-idle-timeout` (default `5m`; `0` disables it)
  - `--proxy-connect-timeout` (default `10s`)
  - `--proxy-max-connections` (default unlimited)
  - Config file section `proxy: { idleTimeout, connectTimeout, maxConnections }` (`ConfigFile.ProxySection`).
- New record `ProxyLimitsConfig(Duration idleTimeout, Duration connectTimeout, Integer maxConnections)` with `defaults()`. New `ProxyConfig.limits` field; existing constructors default to `ProxyLimitsConfig.defaults()`.
- `TcpMonProxy` adds an `IdleStateHandler` (all-idle) to each accepted channel, enforces `maxConnections` with a global counter, and exposes `activeConnections()` and `rejectedConnections()`. `FrontendHandler` sets `CONNECT_TIMEOUT_MILLIS` on the upstream bootstrap.
- Idle close records the lifecycle event `IDLE_TIMEOUT` (`{ "idleTimeoutMs": n }`) and closes the session with status `IDLE_TIMEOUT`. Sessions with a pending intercepted payload are exempt, so a held request is not closed while the user decides.
- Connections rejected by `maxConnections` do not create sessions (this replaces the originally planned `connection-rejected` lifecycle event). A session per rejection would let a connection flood fill the store. They are logged and counted instead.
- `GET /api/runtime` adds `proxyLimits: { idleTimeout, connectTimeout, maxConnections, activeConnections, rejectedConnections }`.
- UI copy: timeline entry `Closed: idle timeout` with detail `No traffic for {duration}`, and no-response text `No response · closed by idle timeout`.
- Tests `TcpMonProxyIntegrationTest` (run by failsafe with `mvn -q verify`):
  - `closes idle connection after idle timeout`
  - `keeps idle connection open while payload is intercepted`
  - `fails session when upstream connect times out`
  - `rejects connections beyond max connections` (also checks that no session is created and that capacity frees up after close)
- Tests `TcpMonTlsCommandTest`:
  - `proxy limits default to five minute idle and ten second connect`
  - `parses proxy limit flags`
  - `zero idle timeout disables it`
- Tests `web-helpers.test.mjs`:
  - `idle timeout closes are explained in the no-response text and timeline`

**To-do**

- [x] Add `IdleStateHandler` and the active-connection counter in `TcpMonProxy`, and `CONNECT_TIMEOUT_MILLIS` in `FrontendHandler`.
- [x] Record the `IDLE_TIMEOUT` lifecycle event and render it in the UI. Rejected connections are logged and counted, not stored.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`), plus `mvn -q verify` for the proxy integration tests. Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

### Phase 8: Prometheus metrics endpoint

Expose proxy metrics for scraping.

**Public contracts**

- `GET /api/metrics` (requires the token when configured): `text/plain; version=0.0.4` with
  - `tcpmon_connections_active{route}`
  - `tcpmon_connections_total{route}`
  - `tcpmon_bytes_total{route,direction}`
  - `tcpmon_exchanges_total{route,status_class}`
  - `tcpmon_pending_intercepts`
  - `tcpmon_sessions_stored`
- New class `web/MetricsRenderer` with `String render(MetricsSnapshot snapshot)`. New `MetricsSnapshot` record.
- Tests `MetricsRendererTest`:
  - `renders gauges and counters in prometheus text format`
  - `escapes label values`
  - `renders zero values when no traffic`
- Tests `ControlPlaneServerTest`:
  - `metrics endpoint requires token when configured`

**To-do**

- [x] Collect counters in the proxy handlers. Keep them lock-free with `LongAdder`.
- [x] Implement `MetricsRenderer` and the endpoint.
- [x] Document a sample Prometheus scrape config in the README.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - Counters live in `proxy/ProxyMetrics`, owned by `TcpMonProxy` (`metrics()`), with `LongAdder` counters and an `AtomicLong` per route for the active gauge.
> - `tcpmon_exchanges_total` counts target chunks that start with an HTTP status line, plus mock responses. Counters are in memory: they reset on restart and ignore retention.
> - `SessionStore` gained `countSessions()` and `pendingCount()` for the two gauges.
> - Extra tests: `ProxyMetricsTest` and the integration test `countsConnectionsBytesAndExchangesInMetrics` (`mvn -q verify`).

### Phase 9: Server-side session export and import

Move captured sessions (including raw TCP) between tcpmon instances without loss.

**Public contracts**

- `GET /api/export?routeId=&from=&to=`: `application/json` attachment `tcpmon-export-{date}.json` with format `{ "format": "tcpmon-export/v1", "exportedAt", "sessions": [ { session, events: [ { ..., payloadBase64 } ] } ] }`.
- `POST /api/import` (bundle body, up to 50 MB): `{ "imported": n, "skipped": m }`. Imported sessions get new ids and keep their original `routeId` when that route exists, otherwise `imported`.
- `SessionStore.exportSessions(String routeId, Instant from, Instant to): ExportBundle` and `SessionStore.importSessions(ExportBundle bundle): ImportResult`. New records `ExportBundle` and `ImportResult`.
- UI: palette commands and sidebar actions `Export sessions` and `Import sessions`. Toast `Imported {n} sessions ({m} skipped)`.
- Tests `SessionStoreTest`:
  - `export then import round trips payload bytes`
  - `import assigns new session ids`
  - `import rejects unknown format version`
- Tests `ControlPlaneServerTest`:
  - `export endpoint filters by route and time range`
  - `import endpoint rejects oversized body`

**To-do**

- [x] Implement the store methods, the endpoints and the per-endpoint body cap.
- [x] Add the UI actions and file picker.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - Export redacts the configured headers by default, consistent with Phase 3; `includeSecrets=true` returns the original bytes. The plan did not include this parameter.
> - The bundle has nested records (`ExportedSession`, `SessionInfo`, `ExportedEvent`). Exchange rows are not exported: import rebuilds them from the payloads. Previews are recomputed on import.
> - Sessions open at export time are imported as `CLOSED`. `from`/`to` are inclusive and compare against the session start. Import publishes a `sessions-imported` SSE event.
> - UI: the sidebar shows the `imported` group even though it is not a configured route, without edit/duplicate/delete/intercept actions. `refreshSessionsView` no longer crashes when every session belongs to an unconfigured route (bug present before this phase).
> - Fixed a Phase 7 race found by `mvn -q verify`: after a held payload was released, the next idle check could close the client connection before the upstream response arrived. `FrontendHandler` now skips the first idle check after a hold.

### Phase 10: Time range filter and export of the filtered view

Narrow the request table to a time window and export exactly what is shown.

**Public contracts**

- `GET /api/requests` and `GET /api/request-facets` accept `from` and `to` (ISO 8601). `SessionStore.listRequestRowsPaginated(...)` and `requestFacets(...)` gain `Instant from, Instant to` parameters.
- UI copy: toolbar time selector with the options `Last 15 min`, `Last hour`, `Last 24 h`, `All time` and `Custom…`, and the button `Export filtered as HAR`. The selection persists in localStorage, and `Clear filters` resets it.
- Tests `SessionStoreTest`:
  - `filters request rows by time range`
  - `facets respect time range`
- Tests `web-helpers.test.mjs`:
  - `builds request query with time range`
  - `builds har from filtered rows only`

**To-do**

- [x] Add the query parameters and SQL predicates on `session_exchanges.started_at`.
- [x] Add the toolbar control in `sessions.js` and `index.html` and the filtered HAR export in `actions.js`.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - The range compares with `julianday()` rather than text, because stored timestamps have mixed fractional precision. The existing ordering and cursor still compare text, which only misorders exchanges started in the same second with different precision (rare: `Instant.now()` drops the fraction only on whole seconds). This phase leaves that behavior unchanged.
> - The old 6-argument `listRequestRowsPaginated` and 1-argument `requestFacets` remain as overloads. Invalid `from`/`to` return `400`.
> - The UI has no `index.html` change: the toolbar is built in `sessions.js`. `Custom…` shows inline `From`/`To` `datetime-local` fields; `To` includes its whole minute. Relative presets are resolved once per load so pages share the same window.
> - `Export filtered as HAR` fetches every matching row across pages (capped at 1,000) and uses each row's start time and duration. The existing `Export HAR` now shares the `buildHarEntry` builder.
> - Extra tests: `ControlPlaneServerTest.requestEndpointsAcceptTimeRange` and JS tests for the time range state and the toolbar export button. The existing toolbar test now expects the `Time` field.
> - Known layout limit: with `Custom…` open, the taller toolbar leaves little room for rows on short viewports until the splitter is dragged.

### Phase 11: Hex view for bodies

Inspect binary and non-HTTP payloads byte by byte.

**Public contracts**

- `utils.js`: `formatHexDump(bytes: Uint8Array, startOffset = 0): string`, rendering 16 bytes per row as offset, hex and ASCII.
- UI copy: the payload view toggle becomes `Pretty | Raw | Hex`. Binary bodies (non-text content type or invalid UTF-8) open in `Hex` by default. Bodies above 64 KiB show `Showing first 64 KiB` with a `Load all` action.
- Tests `web-helpers.test.mjs`:
  - `formats hex dump rows with offset hex and ascii`
  - `replaces non printable bytes with dots`
  - `detects binary payloads`

**To-do**

- [x] Implement `formatHexDump` and binary detection.
- [x] Add the Hex mode in `details.js` and the body modal, with monospace styling in `app.css`.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - The UI only had the UTF-8-decoded `bodyText`, so the original bytes were lost. The plan did not include a server change, but one was needed: the body endpoint now returns `bodyBase64` and `bodyByteLength` (after chunked/content decoding via `PayloadInspector.bodyBytes`) and accepts `maxBytes`. Bytes load on demand when Hex opens, so session details do not grow.
> - Binary detection is `isBinaryBody({ contentType, bytes, text })`: a non-text content type, or invalid UTF-8 (exact with bytes; with text it relies on the server's U+FFFD replacement characters).
> - Bodies that are neither JSON nor XML show `Text | Hex` (no separate Pretty/Raw, which were identical). Choosing Hex is not persisted; Pretty/Raw persistence is unchanged.
> - Extra tests: `PayloadInspectorTest.returnsDecodedBodyBytesForHttpAndWholePayloadOtherwise`, `ControlPlaneServerTest.bodyEndpointReturnsBodyBytesForHexView` and a JS test for the default Hex view, the 64 KiB notice and `Load all`.
> - Unchanged, noticed while testing: the body format chip still says `Text` for binary bodies, and `closeBodyViewModal` sets `aria-hidden` before moving focus (browser warning).

### Phase 12: Compare two exchanges

Show what changed between two requests (for example, original vs replay).

**Public contracts**

- `utils.js`: `diffLines(a: string, b: string): Array<{ type: 'equal' | 'added' | 'removed', text: string }>` (LCS based) and `diffHeaders(a, b)`.
- UI copy: the request table supports multi-select of 2 rows (Cmd/Ctrl+click) and an action `Compare (2)`. The modal title is `Compare exchanges`, with tabs `Request` and `Response`. It uses headers diff plus body diff on pretty-printed JSON or XML. Palette command `Compare selected exchanges`.
- Tests `web-helpers.test.mjs`:
  - `diff lines marks added and removed lines`
  - `diff headers reports changed values`
  - `diff of identical bodies has only equal lines`

**To-do**

- [x] Implement the diff helpers.
- [x] Add multi-select in `sessions.js` and a compare modal that reuses the shared modal chrome.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - `diffLines` matches the common prefix and suffix first, then runs an LCS on the middle lines. Above 4 000 000 cells it reports the middle as removed then added, so the browser stays responsive. `diffHeaders` matches names ignoring case, joins repeated headers with `, `, and returns `equal`, `changed`, `added` (only in B) or `removed` (only in A).
> - New `js/compare-modal.js`: selection state `compareSelection` (max 2, a third row drops the oldest, clicking a selected row removes it), the `Compare (N)` toolbar button (disabled below 2), and the modal. The modal loads both sessions, fetches full bodies when the preview was truncated, and orders the sides so `A` is the exchange that started first. Each tab shows the start line, the header table (reusing the `.diff-*` styles) and the body line diff on `formatBody` output.
> - Cmd/Ctrl+click on a row toggles the selection instead of opening it. Escape, the backdrop and the close button close the modal; focus returns to the opener before `aria-hidden` is set.
> - Verified: JS 165, Java 173, integration 12 (`mvn -q verify`). Playwright with the jar: Cmd+click on two rows, `Compare (2)` and the palette command open the dialog. The response tab showed the `200`/`500` start lines, `Content-Length`/`Date`/`X-Attempt` as changed, and only the `attempt` and `ok` lines changed in the JSON body. Escape closed it. No console warnings.

### Phase 13: WebSocket frame capture (happy path)

Detect WebSocket upgrades and capture complete text and binary frames end to end.

**Public contracts**

- New class `proxy/WebSocketFrameParser` with `List<WebSocketFrame> feed(Direction direction, ByteBuf data)`. New record `WebSocketFrame(Direction direction, int opcode, boolean fin, long length, byte[] payload, Instant timestamp)`. Client payloads are unmasked.
- Database schema v17: table `websocket_frames(id, session_id, seq, direction, opcode, fin, length, payload, ts)` with an index on `(session_id, seq)`.
- `SessionStore.recordWebSocketFrame(String sessionId, WebSocketFrame frame)` and `SessionStore.listWebSocketFrames(String sessionId, int limit, Long afterSeq)`.
- `GET /api/sessions/{id}/ws-frames?afterSeq=&limit=`. SSE event `ws-frame`.
- UI copy: detail tab `Frames`, with columns `#`, `Direction`, `Type`, `Size` and `Time`, and a preview pane for the selected frame that uses Pretty, Raw or Hex. Session badge `WebSocket`.
- Tests `WebSocketFrameParserTest`:
  - `parses unmasked server text frame`
  - `unmasks client text frame`
  - `parses binary frame with 16 bit length`
  - `parses frame with 64 bit length`
- Tests `SessionStoreTest`:
  - `migrates schema to version 17`
- Tests `TcpMonProxyIntegrationTest`:
  - `captures websocket frames after 101 upgrade`

**To-do**

- [x] Detect `101 Switching Protocols` with `Upgrade: websocket` and switch the session to frame parsing.
- [x] Implement the parser, the persistence, the endpoint and the SSE event.
- [x] Add the Frames tab in `details.js`.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - `WebSocketFrame` lives in the root package next to `Direction`, so `session` does not depend on `proxy`. `SessionStore` returns `StoredWebSocketFrame(seq, frame)`, and the endpoint answers with `WebSocketFramesPage(frames, hasMore)` of `WebSocketFrameView` (`storedBytes` < `length` when the capture limit cut a payload).
> - `proxy/WebSocketCapture` (one per connection, shared by both handlers on the same event loop) detects the `101` + `Upgrade: websocket` response. It stores only the `101` head as the HTTP payload and feeds the bytes after it (and every later read in both directions) to the parser. After the upgrade, mock rules, interception, Host rewriting and status metrics are skipped; route delays still apply.
> - The parser keeps a buffer per direction, so frames split across TCP reads are already returned whole (the jar smoke test had 70 KB frames). Phase 14 still owns its test, fragmentation reassembly, control-frame details and `permessage-deflate`. Today a frame with RSV bits set (compression) or larger than 16 MiB stops capture for that direction and records `WEBSOCKET_CAPTURE_STOPPED`; forwarding is unaffected.
> - The session `websocket` flag comes from the `WEBSOCKET_UPGRADED` lifecycle event (no extra column). Frames are deleted with their session through the foreign key cascade. `/api/export` does not include frames yet.
> - UI: the `WebSocket` badge sits in the request row and the exchange header. The `Exchange`/`Frames` tabs appear only for WebSocket sessions. The Frames tab loads 500 frames per page with `Load more frames`, appends live frames from the `ws-frame` SSE event (debounced 250 ms), and keeps the list scroll and the preview's Pretty/Raw/Hex choice across updates.
> - Verified: JS 173, Java 183, integration 13 (`mvn -q verify`, includes `captures websocket frames after 101 upgrade`). With the jar, a Node 24 `WebSocket` client went through the proxy to a raw echo server: 9 frames captured in order (text, binary, two 70 KB frames, close frames), one HTTP exchange `GET /chat` → `101`. Playwright: badge, tabs, JSON preview, binary frame in Hex, and live append (19 → 25 frames) with Hex kept. No console warnings.

### Phase 14: WebSocket edge cases

Make frame capture correct for real-world traffic.

**Public contracts**

- `WebSocketFrameParser` handles:
  - frames split across TCP reads
  - fragmented messages (continuation frames, reassembled into a message view)
  - control frames (`ping`, `pong`, `close` with code and reason)
  - `permessage-deflate` when negotiated in the handshake
- UI copy: frame types `Text`, `Binary`, `Continuation`, `Ping`, `Pong`, `Close {code} {reason}`. Filter chips `All`, `Data` and `Control`. A `compressed` tag appears on frames that were inflated.
- Tests `WebSocketFrameParserTest`:
  - `buffers frame split across reads`
  - `reassembles fragmented text message`
  - `parses close frame code and reason`
  - `parses ping and pong control frames`
  - `inflates permessage deflate frames`
  - `rejects control frame longer than 125 bytes as protocol error`

**To-do**

- [x] Extend the parser state machine and the handshake extension detection.
- [x] Add the frame type rendering and filter chips in the UI.
- [x] Add the tests listed above.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed to the next phase until the user explicitly asks.

> Implementation notes:
> - Parser rewritten as a per-direction state machine: buffer, fragmented message in progress, and inflater. `parseUpgradeResponse` replaces `upgradeResponseHeadLength` and returns `UpgradeResponse(headLength, PermessageDeflate)`, read from `Sec-WebSocket-Extensions` including `server_/client_no_context_takeover`. `WEBSOCKET_UPGRADED` now records `permessageDeflate`.
> - `WebSocketFrame` gained `compressed`, `message` (`WebSocketMessage(opcode, payload)`, set on the final fragment only) and `closeCode()`/`closeReason()`. A 6-argument constructor keeps uncompressed frames short. Compressed whole messages store the inflated payload; fragments of a compressed message keep their raw bytes, and the final fragment carries the inflated message.
> - Protocol errors stop capture for that direction with a reason recorded in `WEBSOCKET_CAPTURE_STOPPED`. They include control frames over 125 bytes or fragmented, RSV2/RSV3, RSV1 without negotiated deflate or on continuation/control frames, an unknown opcode, a continuation without a first fragment, a new data frame inside a fragmented message, sizes over 16 MiB (frame, message or inflated output) and inflate errors. Inflaters are released when the client connection closes.
> - Deviation: schema v18 (not in the contract) adds `compressed`, `payload_length`, `message_opcode`, `message` and `message_length` to `websocket_frames`. v17 could already exist in local databases, so it was not edited. `SessionStoreTest.migratesSchemaToVersion17` became `migratesSchemaToVersion18`. The API frame view adds `payloadBytes`, `compressed`, `closeCode`, `closeReason` and `message`.
> - UI: `websocketFrameTypeLabel(frame)` gives `Text`/`Binary`/`Continuation`/`Ping`/`Pong`/`Close {code} {reason}`. Filter chips `All`/`Data`/`Control` (state `webSocketFrameFilter`); the selection falls back to the first visible frame. A `compressed` tag shows in the table and preview, and the final fragment previews the reassembled message.
> - Verified: JS 176, Java 194, integration 13 (`mvn -q verify`). Jar smoke test with a Node 24 `WebSocket` client that negotiated `permessage-deflate` (no context takeover) against a raw server: compressed server messages inflated (42 B wire → 535 B), a fragmented message with an interleaved ping reassembled, client auto-pong, and both close frames with code/reason (`Close 4000 client done`, `Close 1000 server says bye`). Playwright checked labels, tags, the reassembled JSON preview and the `Control` filter. Context takeover is covered by the parser unit test only (the smoke server used no context takeover).

### Phase 15: Release 0.7.0

Document and version the release.

**To-do**

- [x] Bump `pom.xml` to `0.7.0` (and any version string shown in the UI or health endpoint).
- [x] Add a `0.7.0` entry to `CHANGELOG.md` with Features and Fixes for phases 1 to 14.
- [x] Update `README.md`:
  - new CLI flags and environment variables
  - security defaults
  - Docker usage with `TCPMON_UI_TOKEN`
  - retention, limits, metrics and export/import
  - "Current limitations" (WebSocket is now supported; HTTP/2 and incremental streaming remain)
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages. Do NOT proceed until the user explicitly asks. Tagging (`v0.7.0`) triggers the release workflow.

> Implementation notes:
> - Version `0.7.0` in `pom.xml` and every README reference. `GET /api/health` reports `0.7.0`, read from the jar manifest (checked against the built jar).
> - `CHANGELOG.md` `[0.7.0]` has Upgrade notes (token on exposed hosts, 5m idle timeout, redaction, non-root Docker, schema v15 → v18), Features and Bug fixes for phases 1 to 14.
> - README: new Highlights; a "Security defaults" summary (token, cross-origin writes, CSP, redaction, non-root image); "Current limitations" names HTTP/2 and incremental streaming. Docker with `TCPMON_UI_TOKEN`, flags, retention, limits, metrics and export/import were already documented in their phases.
> - Decisions agreed with the user before this phase:
>   - CI: `build-jar.yml` and `release-jar.yml` now run `npm run test:web` + `mvn -q verify` instead of `npm run test:all`, so the proxy integration tests run without repeating the unit tests.
>   - The README no longer claims `/api/events?token=`; it documents the session cookie for the browser and the `Authorization` header for scripts. The query parameter was deliberately not implemented, to keep tokens out of URLs.
> - Found while checking real headers with curl: the README listed an `X-XSS-Protection` header that is not sent and omitted CSP, `Referrer-Policy` and `Permissions-Policy`. The table now matches the responses (pages/API vs assets/SSE).
> - Still open: the Phase 4 Docker check (`healthy`, UID 10001) could not be run because there is no Docker on this machine.
> - Verified: JS 176, Java 194, integration 13 (`mvn -q verify`); workflow YAML parsed; jar `tcpmon-tls-0.7.0.jar` built and smoke-tested (`/api/health`, security headers).

## ⏭️ Next step

All phases are implemented and 0.7.0 is released:

- [x] Merged in [PR #4](https://github.com/evertcode/tcpmon-tls/pull/4) (`35363f8`). The PR also fixed a narrow-screen layout defect from 0.6.16 (`20d37e4`). CI on `main` passed with the integration tests.
- [x] Tagged `v0.7.0`. The release workflow published `tcpmon-tls-0.7.0.jar`, and the release notes come from the `[0.7.0]` CHANGELOG section.

Remaining:

1. Verify the Phase 4 Docker image (`healthy`, UID 10001) on a machine with Docker.

Intruders bounced, secrets masked, a steady heartbeat, old sessions swept away, oversized captures trimmed, sleepy connections sent to bed, every byte tallied on the scoreboard, whole sessions boxed up for the trip, the clock dialed to just the right window and every last byte read under the magnifying glass and twin requests laid side by side to spot the difference, a two-way radio tuned in to catch every frame, the scrambled, chopped-up messages pieced back together like a puzzle, the whole bundle stamped 0.7.0, and finally launched into orbit with its flag planted by [Codely](https://codely.com)'s Turbotuga™. 🧱 🛡️ 🔑 💓 🧹 ✂️ 😴 📊 📦 ⏱️ 🔍 👯 📻 🧩 🚀 🏁 🐢 💨
