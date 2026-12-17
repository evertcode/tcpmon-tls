---
name: "support_multiple_target_hosts_per_route"
description: "Allow each route to configure multiple full target host profiles with instant active-target switching, SQLite persistence, and target-aware replay and overview."
created_at: "2026-12-17T18:23:04Z"

created_by:
  tool: "Antigravity"
  model:
    name: "Gemini"
    version: "4 Neon"
    reasoning_effort: "medium"

implemented_by:
  tool: "Antigravity"
  model:
    name: "Gemini"
    version: "4 Neon"
    reasoning_effort: "medium"

last_implementation_at: "2026-12-17T22:42:28Z"
has_completed_all_phases: false
---

# Support Multiple Target Hosts per Route

## Goal

Enable each proxy route to store multiple full target host profiles (each with its own name, host, port, transport, SNI, `rewriteHostHeader`, and TLS configuration) with one active target at a time. Users will be able to manage target profiles in the Route Modal, switch the active target instantaneously without rebinding the listener, and choose specific targets during replay while preserving full backward compatibility with existing single-target routes.

## Context

This repository has no `AGENTS.md` file; project conventions and architecture are documented in [README.md](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/README.md) and [CHANGELOG.md](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/CHANGELOG.md).

Key conventions to follow:
- Java 21 immutable `record` models for route/target configuration, Netty 4 for TCP/TLS proxying, SQLite (`SessionStore`) with AES-256-GCM encrypted passwords via `PasswordEncryptor`, and JDK `HttpServer` for the Control Plane API.
- Zero-build vanilla HTML/CSS/JS frontend in `src/main/resources/web/` using classic `<script defer>` scripts, event delegation via `data-action` attributes (no inline `on*` handlers), SVG icons via `buildIcon()`, and CSS custom properties for light/dark themes.
- Verification commands: `npm run test:all` (runs `npm run test:web` and `mvn -q test`) and `mvn verify` (runs unit tests, `*IntegrationTest.java` suites, and JaCoCo coverage checks).

Relevant files and folders:
- Domain models:
  - [RouteConfig.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/RouteConfig.java)
  - [TargetConfig.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/TargetConfig.java)
  - [TlsMaterial.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/TlsMaterial.java)
- Proxy and TLS:
  - [TcpMonProxy.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/proxy/TcpMonProxy.java)
  - [FrontendHandler.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/proxy/FrontendHandler.java)
  - [RouteRegistry.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/proxy/RouteRegistry.java)
  - [TlsContextFactory.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/tls/TlsContextFactory.java)
- Persistence, Replay, and Control Plane API:
  - [SessionStore.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/session/SessionStore.java)
  - [ReplayService.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/replay/ReplayService.java)
  - [ControlPlaneServer.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/web/ControlPlaneServer.java)
  - [OverviewAggregator.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/java/com/cafeina/tcpmon/web/OverviewAggregator.java)
- Web UI:
  - [index.html](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/index.html)
  - [app.css](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/styles/app.css)
  - [route-modal.js](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/js/route-modal.js)
  - [routes.js](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/js/routes.js)
  - [overview.js](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/js/overview.js)
  - [command-palette.js](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/js/command-palette.js)
  - [app.js](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/main/resources/web/js/app.js)
- Tests:
  - [SessionStoreTest.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/test/java/com/cafeina/tcpmon/session/SessionStoreTest.java)
  - [ControlPlaneServerTest.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/test/java/com/cafeina/tcpmon/web/ControlPlaneServerTest.java)
  - [TcpMonProxyIntegrationTest.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/test/java/com/cafeina/tcpmon/proxy/TcpMonProxyIntegrationTest.java)
  - [ReplayServiceTest.java](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/test/java/com/cafeina/tcpmon/replay/ReplayServiceTest.java)
  - [web-helpers.test.mjs](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/src/test/js/web-helpers.test.mjs)

## Phases

### Phase 1: Multi-target domain model, SQLite v15 persistence, Route API, and Route Modal management

#### Description
Deliver end-to-end support for configuring multiple full target host profiles on a route: update the domain records, migrate SQLite to schema v15 (`route_targets` table + `routes.active_target_id`), pre-build per-target outbound TLS contexts in `TcpMonProxy`, extend the Route CRUD HTTP API with backward compatibility, and allow adding, editing, duplicating, removing, and selecting the active target inside the Route Modal.

#### Public contracts

- **Application services & domain contracts (modified):**
  - `TargetConfig`: add `String id` and `String name` components (`TargetConfig(String id, String name, String host, int port, TransportMode transportMode, String sniHost, boolean insecureTrustAll, boolean verifyHostname, boolean rewriteHostHeader, TlsMaterial tlsMaterial, List<String> enabledProtocols, List<String> enabledCiphers)`), plus a backward-compatible 10-argument constructor defaulting `id = "default"` and `name = ""`.
  - `RouteConfig`: replace `TargetConfig target` with `List<TargetConfig> targets` and `String activeTargetId`; expose `public TargetConfig target()` returning the active `TargetConfig` (falling back to the first target), `public RouteConfig withActiveTargetId(String activeTargetId)`, and a backward-compatible 9-argument constructor wrapping a single `TargetConfig`.
  - `TlsContextFactory`: add overloads `buildClientContext(ProxyConfig config, TargetConfig target)` and `newClientHandler(TargetConfig target, SslContext context, ByteBufAllocator allocator)`.
  - `TcpMonProxy`: maintain a per-route map of outbound `SslContext` instances keyed by `targetId` in `bindRoute(RouteConfig)` and resolve the live active target from `RouteRegistry` on each accepted connection in `FrontendHandler`.
  - `ControlPlaneServer`:
    - `GET /api/config`, `POST /api/routes`, `PUT /api/routes/{id}`: include `targets` (array), `activeTargetId`, and `target` (active target object for backward compatibility) in route JSON payloads; accept both `targets` + `activeTargetId` and legacy single-`target` payloads; merge `__PRESERVE_SECRET__` TLS credentials per `target.id`.
- **Database schema (`SessionStore`, schema migration v14 -> v15):**
  - New table `route_targets`: `(route_id TEXT NOT NULL, target_id TEXT NOT NULL, position INTEGER NOT NULL, name TEXT, host TEXT NOT NULL, port INTEGER NOT NULL, transport TEXT NOT NULL, sni_host TEXT, insecure_trust_all INTEGER NOT NULL, verify_hostname INTEGER NOT NULL, rewrite_host_header INTEGER NOT NULL, tls_cert TEXT, tls_key TEXT, tls_keystore TEXT, tls_keystore_password TEXT, tls_keystore_type TEXT, tls_truststore TEXT, tls_truststore_password TEXT, tls_truststore_type TEXT, tls_protocols TEXT, tls_ciphers TEXT, PRIMARY KEY (route_id, target_id), FOREIGN KEY (route_id) REFERENCES routes(id) ON DELETE CASCADE)`.
  - New column on `routes`: `active_target_id TEXT`.
  - Migration v14 -> v15: creates `route_targets`, adds `routes.active_target_id`, migrates existing `routes` target columns into `route_targets` with `target_id = 'default'` preserving encrypted passwords, and sets `active_target_id = 'default'`.
- **UI text copies (Route Modal):**
  - `"Target hosts"`, `"Add target"`, `"Remove target"`, `"Set as active"`, `"Active"`, `"Target name"`, `"At least one target host is required"`, `"Target host is required"`, `"Duplicate target name or ID"`.
- **Test suites and test cases:**
  - `SessionStoreTest`:
    - `migratesV14SingleTargetRouteToV15RouteTargetsPreservingEncryptedSecrets`
    - `insertsUpdatesAndLoadsRouteWithMultipleTargetsInOrder`
    - `deletesRouteTargetsWhenRouteIsDeleted`
  - `ControlPlaneServerTest`:
    - `createsAndUpdatesRouteWithMultipleTargets`
    - `acceptsLegacySingleTargetPayloadForBackwardCompatibility`
    - `preservesTargetTlsSecretsByTargetIdOnUpdate`
    - `rejectsInvalidMultiTargetPayloads` (empty targets, invalid `activeTargetId`, invalid host/port)
  - `web-helpers.test.mjs`:
    - Opening Route Modal in add, edit, and duplicate modes with multiple targets
    - Adding, editing, renaming, removing, and marking a target active inside the modal
    - Validating target fields and tracking dirty-form snapshots across target profiles
    - Building route payloads with `targets` and `activeTargetId`

#### To-do actions
- [x] Update `TargetConfig` and `RouteConfig` records with multi-target fields, `target()` active-target resolver, `withActiveTargetId(...)`, and backward-compatible constructors.
- [x] Add `TargetConfig`-based overloads in `TlsContextFactory` and update `TcpMonProxy` and `FrontendHandler` to pre-build per-target outbound `SslContext`s and resolve the live active target per connection.
- [x] Implement SQLite schema migration v14 -> v15 (`route_targets` table + `routes.active_target_id`) and update `SessionStore` route CRUD methods (`loadRoutes`, `insertRoute`, `updateRoute`, `deleteRoute`) with per-target encrypted TLS secrets.
- [x] Update `ControlPlaneServer` route serialization, parsing, validation, and per-target `__PRESERVE_SECRET__` merging for `GET /api/config`, `POST /api/routes`, and `PUT /api/routes/{id}`.
- [x] Update Route Modal markup, styles, and JS (`index.html`, `app.css`, `route-modal.js`, `app.js`) to manage multiple target profiles (Connection + Target TLS fields per selected profile, active target selection, add/remove profile, validation, and dirty-state tracking).
- [x] Add unit tests in `SessionStoreTest`, `ControlPlaneServerTest`, and `web-helpers.test.mjs` covering all Phase 1 test cases.
- [x] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn verify`). Fix issues if any.
- [x] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 2: Instant active-target switching without listener rebind (API, Route Header, Sidebar, and Command Palette)

#### Description
Allow users to switch the active target of a route in one click from the Route Header, Config drawer, or Command Palette without opening the Route Modal or rebinding the listener socket. New incoming connections immediately route to the newly selected target and its TLS configuration.

#### Public contracts

- **Application services & HTTP API contracts (created/modified):**
  - `SessionStore`: `public void updateRouteActiveTarget(String routeId, String activeTargetId)`.
  - `RouteRegistry`: `public RouteConfig switchActiveTarget(String routeId, String activeTargetId)` (validates route and target existence, persists via `SessionStore`, updates in-memory list).
  - `ControlPlaneServer`: new endpoint `PUT /api/routes/{id}/active-target` accepting `{"targetId": "<id>"}` and returning `200` with `buildRoutePayload(updated)` (`404` if route does not exist, `400` if `targetId` is missing or not found on the route), without calling `unbindRoute` or `bindRoute`.
- **UI text copies:**
  - Route Header switcher: `"Active target"`, `"Switch active target"`, status feedback `"Active target switched to <targetLabel>"`.
  - Sidebar route item badge: `"+N targets"` (shown when a route has more than one target).
  - Config drawer: `"Configured targets"`, `"Active"`, `"Use"`.
  - Command Palette: `"Switch target: <routeId> -> <targetLabel>"`.
- **Test suites and test cases:**
  - `ControlPlaneServerTest`:
    - `switchesActiveTargetWithoutRebinding` (`200`)
    - `returnsNotFoundWhenSwitchingTargetOfUnknownRoute` (`404`)
    - `returnsBadRequestWhenSwitchingToUnknownOrMissingTargetId` (`400`)
  - `TcpMonProxyIntegrationTest`:
    - `switchesActiveTargetLiveWithoutRebindingListener` (verifying plain and TLS traffic routes to target B immediately after switching active target)
  - `web-helpers.test.mjs`:
    - Rendering inline active-target switcher in `#route-header` when a route has multiple targets
    - Rendering multi-target count badge in sidebar route list items
    - Rendering all configured targets with active indicator and switch button in the Config drawer
    - Generating Command Palette entries for switching route targets

#### To-do actions
- [ ] Add `SessionStore.updateRouteActiveTarget(String routeId, String activeTargetId)` and `RouteRegistry.switchActiveTarget(String routeId, String activeTargetId)`.
- [ ] Implement `PUT /api/routes/{id}/active-target` in `ControlPlaneServer` without rebinding the listener.
- [ ] Add the inline active-target switcher in `#route-header`, multi-target badge in the sidebar route list, configured targets list with quick-switch action in the Config drawer, and Command Palette switch commands (`routes.js`, `command-palette.js`, `app.js`, `app.css`).
- [ ] Add unit, integration, and frontend tests in `ControlPlaneServerTest`, `TcpMonProxyIntegrationTest`, and `web-helpers.test.mjs`.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn verify`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

---

### Phase 3: Target-aware Replay, Request Builder, Overview, and Changelog

#### Description
Make Replay, Request Builder, and Fleet Overview aware of multiple targets: allow replaying a request directly to any configured target profile on a route (defaulting to the active target), surface active target names and target counts in Overview and modal summaries, and document the feature in `CHANGELOG.md`.

#### Public contracts

- **Application services & HTTP API contracts (modified):**
  - `ReplayService`: add overload `replay(RouteConfig route, ReplayDestination destination, String targetId, byte[] payload)` (when `destination == TARGET` and `targetId` is provided, resolves that target profile from `route.targets()` and throws `IllegalArgumentException` if unknown; defaults to `route.target()` when `targetId` is null/blank).
  - `ControlPlaneServer`: `POST /api/replay` accepts optional `targetId` when `destination` is `"target"` and returns `400` if `targetId` does not exist on the route.
  - `OverviewAggregator`: include `targetCount` and `activeTargetName` alongside `targetAddress` in each route summary returned by `GET /api/overview`.
- **UI text copies:**
  - Replay Edit Modal: `"Target profile"`, `"Active target (<targetLabel>)"`.
  - Overview route health table: active target label and `"(+N)"` indicator when `targetCount > 1`.
- **Test suites and test cases:**
  - `ReplayServiceTest`:
    - `replaysToSpecificNonActiveTargetId`
    - `replaysToActiveTargetWhenTargetIdOmitted`
    - `throwsWhenTargetIdDoesNotExistOnRoute`
  - `ControlPlaneServerTest`:
    - `replaysPayloadToSpecificTargetId` (`200`) and rejects unknown `targetId` (`400`)
    - `includesTargetCountAndActiveTargetNameInOverviewPayload`
  - `web-helpers.test.mjs`:
    - Target profile selector in Replay Edit Modal when destination is `target`
    - Updated topology summary in Request Builder showing active target label
    - Overview route health rendering with `targetCount` and `activeTargetName`

#### To-do actions
- [ ] Extend `ReplayService` with `targetId` support and wire optional `targetId` parsing/validation in `ControlPlaneServer`'s `POST /api/replay` handler.
- [ ] Enrich `OverviewAggregator` route summaries with `targetCount` and `activeTargetName`.
- [ ] Update Replay Edit Modal, Request Builder summary, and Overview table (`index.html`, `overview.js`, `app.js`, and replay/request-builder scripts) to display target profile info and allow selecting a target profile during direct target replay.
- [ ] Add unit and frontend tests in `ReplayServiceTest`, `ControlPlaneServerTest`, and `web-helpers.test.mjs`.
- [ ] Add an entry under `## [Unreleased]` in [CHANGELOG.md](file:///Users/evertcode/workspace/projects/cafeina-ps/tcpmon-tls/CHANGELOG.md) documenting multi-target route support.
- [ ] Verify the changes in terms of typechecking, linting and tests using the project's verification command (`npm run test:all` and `mvn verify`). Fix issues if any.
- [ ] STOP. Present the changes to the user for review and suggest commit messages (or pull request titles, when the phases are implemented through pull requests). Do NOT proceed to the next phase until the user explicitly asks.

## Next step

Complete Phase 2 to add instant active-target switching without listener rebind via API, Route Header, Sidebar, Config drawer, and Command Palette.

Phase 1 routed across multiple targets with [Codely](https://codely.com) precision. 🎯 < 🐢 💨
