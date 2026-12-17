# Conversation Record - Support Multiple Target Hosts per Route

- **Date:** 2026-12-17
- **Conversation ID:** `bc3dd5fa-631e-4677-926e-e1810f410872`
- **Plan:** [2026_12_17-support_multiple_target_hosts_per_route-plan.md](2026_12_17-support_multiple_target_hosts_per_route-plan.md)

## 1. Initial Request & Subagent Exploration

**User:**
> `/create-plan-subagents las rutas deberian de tener la posibilidad de contar con diversos target host configurados`

**Exploration:**
- Launched 2 `research` subagents (`flash` model) in parallel:
  1. **Core Routing Explorer:** Mapped Java 21 / Maven / Netty / SQLite / Jackson architecture, domain records (`RouteConfig`, `ListenerConfig`, `TargetConfig`, `TlsMaterial`, `MockRule`), `RouteRegistry`, `TcpMonProxy`, `FrontendHandler`, `TlsContextFactory`, `ReplayService`, and `SessionStore` (schema v14).
  2. **UI & Testing Explorer:** Documented `ControlPlaneServer` HTTP endpoints, zero-build vanilla HTML/CSS/JS frontend (`index.html`, `route-modal.js`, `routes.js`, `overview.js`, `command-palette.js`, `app.js`), Node `node:test` + fake DOM suite (`web-helpers.test.mjs`), JUnit 5 Surefire/Failsafe + JaCoCo verification commands, and `CHANGELOG.md` conventions.

**User Decisions on Plan Proposal:**
- **Behavior:** Active target selector (profiles/environments) — a route stores multiple targets and one is active at a time with instant switching without rebinding.
- **Per-target properties:** Full `TargetConfig` per target (name/label, host, port, transport, SNI, `rewriteHostHeader`, and full TLS configuration).
- **Phases:** Intermediate (3 vertical-slice phases).
- **Public Contracts & Scope:** Approved (`aprobado`).
- **Next Action:** Option 4 — Commit the plan file first, then implement Phase 1 only.

**Plan Created & Committed:**
- Commit `1ff1f5e`: `docs: add plan to support multiple target hosts per route`

---

## 2. Phase 1 - Multi-target Domain Model, SQLite v15 Persistence, Route API, and Route Modal Management

**User:** `opción 4` (commit plan and implement Phase 1)

**Implemented:**
- Updated `TargetConfig` (adding `id` and `name` with backward-compatible 10-arg constructor) and `RouteConfig` (replacing single `target` with `List<TargetConfig> targets` + `activeTargetId`, keeping `target()`, `findTargetById(...)`, `withActiveTargetId(...)`, and backward-compatible 9-arg constructor).
- Updated `TcpMonProxy` to pre-build per-target outbound `SslContext` instances per route in `bindRoute` and resolve the live active target from `RouteRegistry` on each accepted connection.
- Implemented SQLite schema migration v14 -> v15 in `SessionStore` (`route_targets` table with `ON DELETE CASCADE`, `routes.active_target_id`, automatic single-target migration preserving encrypted passwords, and transactional multi-target CRUD).
- Updated `ControlPlaneServer` (`GET /api/config`, `POST /api/routes`, `PUT /api/routes/{id}`) to serialize/parse `targets[]` + `activeTargetId` alongside backward-compatible `target` and per-`target.id` `__PRESERVE_SECRET__` credential merging.
- Updated Route Modal UI (`index.html`, `app.css`, `route-modal.js`, `app.js`) to add, select, rename, mark active, remove, and validate multiple target profiles with per-profile Connection + Target TLS fields and dirty-state tracking.
- Added unit tests in `SessionStoreTest`, `ControlPlaneServerTest`, and `web-helpers.test.mjs`.
- Verified: `npm run test:web` (130/130 pass), `mvn -o verify` (97 unit tests + 5 integration tests pass, JaCoCo checks met).

**Committed:**
- User: `commit con mensaje 1`
- Commit `abff1cf`: `feat: support multiple target host profiles per route`

---

## 3. Phase 2 - Instant Active-Target Switching Without Listener Rebind

**User:** `/implement-plan-phase`

**Implemented:**
- Added `SessionStore.updateRouteActiveTarget(String routeId, String activeTargetId)`, `RouteRegistry.switchActiveTarget(String routeId, String activeTargetId)`, and `PUT /api/routes/{id}/active-target` in `ControlPlaneServer` without unbinding/rebinding the listener socket.
- Added inline active-target switcher (`.route-active-target-select`) in `#route-header`, `+N targets` badge in the sidebar route list, `Configured targets` list with `Active` badge and `Use` quick-switch button in the Config drawer, and `Switch target: <routeId> -> <targetLabel>` entries in the Command Palette (`routes.js`, `actions.js`, `command-palette.js`, `app.js`, `app.css`).
- Added unit, integration (`TcpMonProxyIntegrationTest.switchesActiveTargetLiveWithoutRebindingListener` across plain -> TLS targets), and JS tests.
- Verified: `npm run test:web` (132/132 pass), `mvn -o verify` (100 unit tests + 6 integration tests pass, JaCoCo checks met).

**Committed:**
- User: `commit con mensaje 1`
- Commit `90177dd`: `feat: add instant active-target switching without listener rebind`

---

## 4. Phase 3 - Target-Aware Replay, Request Builder, Overview, and Changelog

**User:** `/implement-plan-phase`

**Implemented:**
- Extended `ReplayService` with `targetId`-aware `replay(...)` overloads (resolving any configured target on the route or defaulting to the active target) and wired optional `targetId` parsing/validation in `ControlPlaneServer`'s `POST /api/replay` endpoint.
- Enriched `OverviewAggregator.RouteOverview` with `targetCount` and `activeTargetName`.
- Updated Replay Edit Modal (`index.html`, `replay-edit-modal.js`) with a `Target profile` selector (`Active target (<label>)` + configured profiles), updated Request Builder summary (`request-builder-modal.js`) with active target name and target count badges, and updated Overview route health (`overview.js`) to display active target name and `(+N)` count.
- Hardened `openDuplicateRouteModal` timer in `route-modal.js` with a guard around `idField.select` and added an `[Unreleased]` feature entry in `CHANGELOG.md`.
- Added unit and JS tests in `ReplayServiceTest`, `ControlPlaneServerTest`, and `web-helpers.test.mjs`.
- Verified: `npm run test:web` (134/134 pass), `mvn -o verify` (105 unit tests + 6 integration tests pass, JaCoCo checks met).

**Committed:**
- User: `commit con mensaje 1`
- Commit `707dff5`: `feat: add target-aware replay, request builder summary, and multi-target overview`
