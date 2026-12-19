package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.ClientAuthMode;
import com.cafeina.tcpmon.Direction;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import com.cafeina.tcpmon.ListenerConfig;
import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.UiConfig;
import com.cafeina.tcpmon.session.SessionEvent;
import com.cafeina.tcpmon.session.SessionStore;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TlsMaterial;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.proxy.RouteRegistry;
import com.cafeina.tcpmon.proxy.TcpMonProxy;
import com.cafeina.tcpmon.replay.ReplayService;
import com.cafeina.tcpmon.util.JsonSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ControlPlaneServerTest {
    @Test
    void replayIsAllowedOnlyForClientToTargetPayloads() {
        SessionEvent requestPayload = new SessionEvent(
                "e-1", "PAYLOAD", Instant.now(), Direction.CLIENT_TO_TARGET, 10, null, null, null, null, Map.of("base64", "AQ=="));
        SessionEvent responsePayload = new SessionEvent(
                "e-2", "PAYLOAD", Instant.now(), Direction.TARGET_TO_CLIENT, 10, null, null, null, null, Map.of("base64", "AQ=="));
        SessionEvent lifecycle = new SessionEvent(
                "e-3", "TARGET_CONNECTED", Instant.now(), null, 0, null, null, null, null, Map.of());

        assertTrue(ControlPlaneServer.isReplayable(requestPayload));
        assertFalse(ControlPlaneServer.isReplayable(responsePayload));
        assertFalse(ControlPlaneServer.isReplayable(lifecycle));
    }

    @Test
    void readsNamedCookieValue() {
        assertEquals("secret", ControlPlaneServer.readCookie("a=1; tcpmon_auth=secret; b=2", "tcpmon_auth"));
        assertNull(ControlPlaneServer.readCookie("a=1; b=2", "tcpmon_auth"));
    }

    @Test
    void buildsSecureAuthCookieHeader() {
        String cookieHeader = ControlPlaneServer.buildAuthCookieHeader("secret-token", true);

        assertTrue(cookieHeader.contains("tcpmon_auth=secret-token"));
        assertTrue(cookieHeader.contains("HttpOnly"));
        assertTrue(cookieHeader.contains("SameSite=Strict"));
        assertTrue(cookieHeader.contains("Secure"));
    }

    @Test
    void sanitizesExceptionMessages() {
        assertEquals("boom", ControlPlaneServer.sanitizeExceptionMessage(new IllegalStateException("boom")));
        assertEquals("IllegalStateException", ControlPlaneServer.sanitizeExceptionMessage(new IllegalStateException()));
    }

    @Test
    void mergesTlsSecretsUsingPreserveSentinel() {
        TlsMaterial original = new TlsMaterial(
                Path.of("/tmp/listener.crt"),
                Path.of("/tmp/listener.key"),
                Path.of("/tmp/listener.p12"),
                "stored-key-password",
                Path.of("/tmp/trust.p12"),
                "stored-trust-password",
                "PKCS12",
                "PKCS12");
        TlsMaterial updated = new TlsMaterial(
                Path.of("/tmp/listener.crt"),
                Path.of("/tmp/listener.key"),
                Path.of("/tmp/listener.p12"),
                ControlPlaneServer.PRESERVE_SECRET,
                Path.of("/tmp/trust.p12"),
                ControlPlaneServer.PRESERVE_SECRET,
                "PKCS12",
                "PKCS12");

        TlsMaterial merged = ControlPlaneServer.mergeTlsMaterial(original, updated);

        assertEquals("stored-key-password", merged.keyStorePassword());
        assertEquals("stored-trust-password", merged.trustStorePassword());
    }

    @Test
    void mergesRouteTlsSecretsOnUpdate() {
        RouteConfig original = new RouteConfig(
                "route-a",
                new ListenerConfig(
                        "127.0.0.1",
                        9000,
                        TransportMode.TLS,
                        ClientAuthMode.NONE,
                        new TlsMaterial(null, null, Path.of("/tmp/listener.p12"), "listener-secret", null, null, "PKCS12", "PKCS12"),
                        List.of(), List.of(), null),
                new TargetConfig(
                        "backend",
                        443,
                        TransportMode.TLS,
                        null,
                        false,
                        true,
                        false,
                        new TlsMaterial(null, null, Path.of("/tmp/target.p12"), "target-secret", null, null, "PKCS12", "PKCS12"),
                        List.of(), List.of()),
                0, 0, null, null, List.of(), false);
        RouteConfig updated = new RouteConfig(
                "route-a",
                new ListenerConfig(
                        "127.0.0.1",
                        9000,
                        TransportMode.TLS,
                        ClientAuthMode.NONE,
                        new TlsMaterial(null, null, Path.of("/tmp/listener.p12"), ControlPlaneServer.PRESERVE_SECRET, null, null, "PKCS12", "PKCS12"),
                        List.of(), List.of(), null),
                new TargetConfig(
                        "backend",
                        443,
                        TransportMode.TLS,
                        null,
                        false,
                        true,
                        false,
                        new TlsMaterial(null, null, Path.of("/tmp/target.p12"), "new-target-secret", null, null, "PKCS12", "PKCS12"),
                        List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        RouteConfig merged = ControlPlaneServer.mergeTlsSecrets(original, updated);

        assertEquals("listener-secret", merged.listener().tlsMaterial().keyStorePassword());
        assertEquals("new-target-secret", merged.target().tlsMaterial().keyStorePassword());
    }

    @Test
    void buildsRuntimePayload(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.REQUEST,
                java.util.List.of("TLSv1.3"),
                java.util.List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            store.openSession("route-a", "client", "listener", "target");
            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(java.util.List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(java.util.List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("buildRuntimePayload");
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            Map<String, Object> payload = (Map<String, Object>) method.invoke(server);

            assertEquals("UP", payload.get("status"));
            assertEquals(1, payload.get("routeCount"));
            assertEquals(1, payload.get("sessionCount"));
            assertEquals(0, payload.get("liveUpdateClients"));
        }
    }

    @Test
    void summarizesCompletedKeepAliveExchangeAsNotLiveAndWithDuration(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, "GET /health HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes(), null, Map.of());

            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("summarizeSession", Map.class);
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            Map<String, Object> payload = (Map<String, Object>) method.invoke(server, store.listSessions().getFirst());

            assertEquals("GET", payload.get("requestMethod"));
            assertEquals("/health", payload.get("requestPath"));
            assertEquals("200", payload.get("responseStatusCode"));
            assertEquals(Boolean.FALSE, payload.get("live"));
            assertTrue(payload.get("durationMs") instanceof Long);
        }
    }

    @Test
    void summarizesKeepAliveConnectionAsMultipleRequestRows(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, (
                    "GET /one HTTP/1.1\r\nHost: example.com\r\n\r\n" +
                    "GET /two HTTP/1.1\r\nHost: example.com\r\n\r\n"
            ).getBytes(), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, (
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK" +
                    "HTTP/1.1 201 Created\r\nContent-Length: 3\r\n\r\nYES"
            ).getBytes(), null, Map.of());

            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("summarizeRequests");
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) method.invoke(server);

            assertEquals(2, rows.size());
            assertEquals("/one", rows.get(0).get("requestPath"));
            assertEquals("200", rows.get(0).get("responseStatusCode"));
            assertEquals(0, rows.get(0).get("exchangeIndex"));
            assertEquals("/two", rows.get(1).get("requestPath"));
            assertEquals("201", rows.get(1).get("responseStatusCode"));
            assertEquals(1, rows.get(1).get("exchangeIndex"));
        }
    }

    @Test
    void requestSummariesDoNotSerializeLargePayloadBodies(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            String largeBody = "large-response-marker-" + "x".repeat(1024 * 1024);
            byte[] response = ("HTTP/1.1 200 OK\r\nContent-Length: " + largeBody.length() + "\r\n\r\n" + largeBody).getBytes();
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, "GET /large HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, response, null, Map.of());

            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("summarizeRequests");
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) method.invoke(server);
            String json = JsonSupport.objectMapper().writeValueAsString(rows);

            assertEquals(1, rows.size());
            assertEquals("/large", rows.getFirst().get("requestPath"));
            assertEquals("200", rows.getFirst().get("responseStatusCode"));
            assertEquals((long) response.length, rows.getFirst().get("responseSizeBytes"));
            assertFalse(json.contains("large-response-marker"));
            assertFalse(json.contains("base64"));
            assertTrue(json.length() < 4096);
        }
    }

    @Test
    void loadsStaticWebAssetsFromClasspath() {
        String index = ControlPlaneServer.readWebText("/index.html");
        String favicon = ControlPlaneServer.readWebText("/favicon.svg");
        String stateJs = ControlPlaneServer.readWebText("/js/state.js");
        String js = ControlPlaneServer.readWebText("/js/app.js");
        String css = ControlPlaneServer.readWebText("/styles/app.css");
        String routesJs = ControlPlaneServer.readWebText("/js/routes.js");
        String sessionsJs = ControlPlaneServer.readWebText("/js/sessions.js");
        String detailsJs = ControlPlaneServer.readWebText("/js/details.js");
        String actionsJs = ControlPlaneServer.readWebText("/js/actions.js");

        assertTrue(index.contains("/assets/favicon.svg"));
        assertTrue(favicon.contains("<svg"));
        assertTrue(index.contains("/assets/styles/app.css"));
        assertTrue(index.contains("/assets/js/state.js"));
        assertTrue(index.contains("/assets/js/utils.js"));
        assertTrue(index.contains("/assets/js/api.js"));
        assertTrue(index.contains("/assets/js/routes.js"));
        assertTrue(index.contains("/assets/js/sessions.js"));
        assertTrue(index.contains("/assets/js/details.js"));
        assertTrue(index.contains("/assets/js/actions.js"));
        assertTrue(index.contains("/assets/js/app.js"));
        assertTrue(stateJs.contains("window.uiState"));
        assertTrue(stateJs.contains("function setState("));
        assertTrue(stateJs.contains("function patchState("));
        assertFalse(stateJs.contains("Object.defineProperty(window"));
        assertFalse(index.contains("onclick="));
        assertFalse(index.contains("oninput="));
        assertFalse(index.contains("onchange="));
        assertTrue(js.contains("initApp()"));
        assertTrue(js.contains("function renderApp("));
        assertTrue(js.contains("function renderListSection()"));
        assertTrue(js.contains("function renderSelectedSessionDetail()"));
        assertTrue(css.contains(".topbar"));
        assertTrue(routesJs.contains("function renderRouteList()"));
        assertTrue(routesJs.contains("function buildRouteListItem("));
        assertTrue(routesJs.contains("select.dataset.action = 'select-route'"));
        assertTrue(sessionsJs.contains("function renderRequestTable()"));
        assertTrue(sessionsJs.contains("function buildRequestTableElement("));
        assertTrue(sessionsJs.contains("row.dataset.action = 'select-session'"));
        assertTrue(detailsJs.contains("function renderPayloads("));
        assertTrue(detailsJs.contains("getState('lastLoadedSession')"));
        assertTrue(detailsJs.contains("function buildPayloadHeadersDetails("));
        assertTrue(detailsJs.contains("details.dataset.action = 'toggle-payload-headers'"));
        assertTrue(actionsJs.contains("async function exportHar()"));
        assertTrue(actionsJs.contains("getState('lastLoadedSession')"));
        assertTrue(actionsJs.contains("function buildPayloadActionButton("));
    }

    @Test
    void sessionDetailResponseStripsBase64FromExchangePayloads(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET /check HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes(), null, Map.of());

            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("enrichSession", Map.class);
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            Map<String, Object> enriched = (Map<String, Object>) method.invoke(server, store.sessionDetails(sessionId));
            String json = JsonSupport.objectMapper().writeValueAsString(enriched);

            assertTrue(enriched.containsKey("sessionId"), "sessionId must be present for frontend replay");
            assertFalse(json.contains("\"base64\""), "base64 must not appear in enriched session response");
        }
    }

    @Test
    void sessionDetailTruncatesLargeBodyAndSetsTruncatedFlag(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, "token", null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
        RouteConfig route = new RouteConfig(
                "route-a",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            String largeBody = "B".repeat(PayloadInspector.BODY_PREVIEW_LIMIT + 1000);
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET /big HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                    ("HTTP/1.1 200 OK\r\nContent-Length: " + largeBody.length() + "\r\n\r\n" + largeBody).getBytes(),
                    null, Map.of());

            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));

            var method = ControlPlaneServer.class.getDeclaredMethod("enrichSession", Map.class);
            method.setAccessible(true);
            @SuppressWarnings("unchecked")
            Map<String, Object> enriched = (Map<String, Object>) method.invoke(server, store.sessionDetails(sessionId));

            @SuppressWarnings("unchecked")
            List<Map<String, Object>> exchanges = (List<Map<String, Object>>) enriched.get("exchanges");
            @SuppressWarnings("unchecked")
            Map<String, Object> response = (Map<String, Object>) exchanges.getFirst().get("response");
            @SuppressWarnings("unchecked")
            Map<String, Object> decoded = (Map<String, Object>) response.get("decoded");

            assertEquals(Boolean.TRUE, decoded.get("bodyTruncated"));
            String bodyText = (String) decoded.get("bodyText");
            assertEquals(PayloadInspector.BODY_PREVIEW_LIMIT, bodyText.length());
        }
    }

    @Test
    void resolvesAssetContentTypes() {
        assertEquals("text/css; charset=utf-8", ControlPlaneServer.assetContentType("app.css"));
        assertEquals("text/javascript; charset=utf-8", ControlPlaneServer.assetContentType("app.js"));
        assertEquals("text/html; charset=utf-8", ControlPlaneServer.assetContentType("index.html"));
        assertEquals("image/svg+xml", ControlPlaneServer.assetContentType("favicon.svg"));
        assertEquals("font/woff2", ControlPlaneServer.assetContentType("ibm-plex-sans-400.woff2"));
        assertEquals("font/woff", ControlPlaneServer.assetContentType("ibm-plex-mono-400.woff"));
        assertEquals("font/ttf", ControlPlaneServer.assetContentType("ibm-plex-sans-500.ttf"));
        assertEquals("font/otf", ControlPlaneServer.assetContentType("ibm-plex-sans-600.otf"));
        assertEquals("application/octet-stream", ControlPlaneServer.assetContentType("binary.bin"));
    }

    @Test
    void overviewEndpointReturnsTotalsAndPerRouteRows(@TempDir Path tempDir) throws Exception {
        ProxyConfig config = overviewConfig(tempDir, 8080, "token");
        RouteConfig healthy = overviewRoute("route-ok", 9000, "ok.example.com");
        RouteConfig broken = overviewRoute("route-bad", 9001, "bad.example.com");

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            recordExchange(store, "route-ok", "GET /health", "200 OK");
            recordExchange(store, "route-ok", "GET /health", "200 OK");
            recordExchange(store, "route-bad", "POST /charge", "500 Internal Server Error");
            recordExchange(store, "route-bad", "GET /missing", "404 Not Found");

            OverviewAggregator.OverviewReport report = new OverviewAggregator(store).aggregate(60);

            assertEquals(60, report.windowMinutes());
            assertEquals(4, report.totals().requests());
            assertEquals(1, report.totals().errors());
            assertEquals(0, report.totals().noResponses());
            assertEquals(1, report.totals().clientErrors());
            assertEquals(0.25, report.totals().errorRate());

            Map<String, OverviewAggregator.RouteOverview> byId = new java.util.LinkedHashMap<>();
            for (OverviewAggregator.RouteOverview route : report.routes()) {
                byId.put(route.routeId(), route);
            }
            assertEquals(List.of("route-bad", "route-ok"), List.copyOf(byId.keySet()));

            OverviewAggregator.RouteOverview okRoute = byId.get("route-ok");
            assertEquals(2, okRoute.requests());
            assertEquals(0, okRoute.errors());
            assertEquals("healthy", okRoute.status());
            assertEquals(OverviewAggregator.SPARKLINE_BUCKETS, okRoute.sparkline().size());

            OverviewAggregator.RouteOverview badRoute = byId.get("route-bad");
            assertEquals(1, badRoute.errors());
            assertEquals(1, badRoute.clientErrors());
            assertEquals(0.5, badRoute.errorRate());
            assertEquals(0, badRoute.noResponses());
            // Two requests are too few to call the route failing.
            assertEquals("degraded", badRoute.status());

            assertFalse(report.slowestPaths().isEmpty());
            assertTrue(report.slowestPaths().size() <= OverviewAggregator.SLOWEST_PATH_LIMIT);

            // A configured route without traffic still appears, marked idle.
            OverviewAggregator.OverviewReport withIdle = OverviewAggregator.summarize(
                    List.of(), List.of(healthy, broken), 60, Instant.now());
            assertEquals(2, withIdle.routes().size());
            assertEquals("idle", withIdle.routes().get(0).status());
            assertEquals("127.0.0.1:9000", withIdle.routes().stream()
                    .filter(route -> route.routeId().equals("route-ok"))
                    .findFirst().orElseThrow().listener());
        }
    }

    @Test
    void overviewEndpointHonoursTheWindowParameter() {
        Instant now = Instant.parse("2026-08-21T12:00:00Z");
        List<com.cafeina.tcpmon.session.OverviewExchange> rows = List.of(
                new com.cafeina.tcpmon.session.OverviewExchange(
                        "route-a", now.minusSeconds(60), 100, "200", "GET", "/recent", true),
                new com.cafeina.tcpmon.session.OverviewExchange(
                        "route-a", now.minusSeconds(300), 900, "200", "GET", "/older", true));

        OverviewAggregator.OverviewReport wide = OverviewAggregator.summarize(rows, List.of(), 60, now);
        assertEquals(2, wide.totals().requests());
        assertEquals(100, wide.totals().p50Ms());
        assertEquals(900, wide.totals().p95Ms());

        // The 15 minute window keeps both rows, but the sparkline places them in different buckets.
        OverviewAggregator.OverviewReport narrow = OverviewAggregator.summarize(rows, List.of(), 15, now);
        List<Long> sparkline = narrow.routes().get(0).sparkline();
        assertEquals(OverviewAggregator.SPARKLINE_BUCKETS, sparkline.size());
        assertEquals(2, sparkline.stream().mapToLong(Long::longValue).sum());
        assertEquals(1, sparkline.get(sparkline.size() - 1));
    }

    @Test
    void overviewEndpointRejectsAnInvalidWindow(@TempDir Path tempDir) throws Exception {
        assertTrue(OverviewAggregator.isValidWindow(15));
        assertTrue(OverviewAggregator.isValidWindow(60));
        assertTrue(OverviewAggregator.isValidWindow(1440));
        assertFalse(OverviewAggregator.isValidWindow(7));
        assertFalse(OverviewAggregator.isValidWindow(0));
        assertFalse(OverviewAggregator.isValidWindow(-60));

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            OverviewAggregator aggregator = new OverviewAggregator(store);
            org.junit.jupiter.api.Assertions.assertThrows(
                    IllegalArgumentException.class, () -> aggregator.aggregate(7));
        }
    }

    @Test
    void overviewEndpointRequiresAuthentication(@TempDir Path tempDir) throws Exception {
        int port;
        try (java.net.ServerSocket probe = new java.net.ServerSocket(0)) {
            port = probe.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, port, "secret-token");
        RouteConfig route = overviewRoute("route-a", 9000, "example.com");

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            recordExchange(store, "route-a", "GET /health", "200 OK");
            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));
            server.start();
            try {
                java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();
                java.net.URI uri = java.net.URI.create(
                        "http://127.0.0.1:" + port + "/api/overview?windowMinutes=60");

                java.net.http.HttpResponse<String> anonymous = client.send(
                        java.net.http.HttpRequest.newBuilder(uri).GET().build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(401, anonymous.statusCode());

                java.net.http.HttpResponse<String> authorized = client.send(
                        java.net.http.HttpRequest.newBuilder(uri)
                                .header("Authorization", "Bearer secret-token")
                                .GET().build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(200, authorized.statusCode());
                assertTrue(authorized.body().contains("\"windowMinutes\":60"));
                assertTrue(authorized.body().contains("\"routeId\":\"route-a\""));

                java.net.http.HttpResponse<String> badWindow = client.send(
                        java.net.http.HttpRequest.newBuilder(
                                        java.net.URI.create("http://127.0.0.1:" + port + "/api/overview?windowMinutes=7"))
                                .header("Authorization", "Bearer secret-token")
                                .GET().build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(400, badWindow.statusCode());
            } finally {
                server.close();
            }
        }
    }

    @Test
    void comparesTokensOnlyWhenEqual() {
        assertTrue(ControlPlaneServer.tokensMatch("secret-token", "secret-token"));
        assertFalse(ControlPlaneServer.tokensMatch("secret-token", "secret-tokeX"));
        assertFalse(ControlPlaneServer.tokensMatch("secret-token", "secret"));
        assertFalse(ControlPlaneServer.tokensMatch("secret-token", null));
    }

    @Test
    void rejectsApiRequestWithWrongTokenOfSameLength(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> response = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/config"))
                            .header("Authorization", "Bearer secret-tokeX")
                            .GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(401, response.statusCode());
        });
    }

    @Test
    void acceptsCookieTokenAfterAuthSession(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> login = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/auth/session"))
                            .header("Content-Type", "application/json")
                            .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{\"token\":\"secret-token\"}"))
                            .build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, login.statusCode());
            String cookie = login.headers().firstValue("Set-Cookie").orElseThrow().split(";", 2)[0];

            java.net.http.HttpResponse<String> withCookie = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/config"))
                            .header("Cookie", cookie)
                            .GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, withCookie.statusCode());

            java.net.http.HttpResponse<String> wrongLogin = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/auth/session"))
                            .header("Content-Type", "application/json")
                            .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{\"token\":\"secret-tokeX\"}"))
                            .build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(401, wrongLogin.statusCode());
        });
    }

    @Test
    void detectsCrossOriginMutations() {
        assertTrue(ControlPlaneServer.isCrossOriginMutation("POST", "https://evil.example", "127.0.0.1:8080", false));
        assertTrue(ControlPlaneServer.isCrossOriginMutation("DELETE", "null", "127.0.0.1:8080", false));
        assertTrue(ControlPlaneServer.isCrossOriginMutation("PUT", "http://127.0.0.1:8080", "127.0.0.1:8080", true));
        assertFalse(ControlPlaneServer.isCrossOriginMutation("PATCH", "http://127.0.0.1:8080", "127.0.0.1:8080", false));
        assertFalse(ControlPlaneServer.isCrossOriginMutation("POST", null, "127.0.0.1:8080", false));
        assertFalse(ControlPlaneServer.isCrossOriginMutation("GET", "https://evil.example", "127.0.0.1:8080", false));
    }

    @Test
    void rejectsMutatingRequestWithForeignOrigin(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> response = client.send(
                    loginRequest(base, "https://evil.example"), java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(403, response.statusCode());
            assertTrue(response.body().contains("Cross-origin request rejected"));
            assertTrue(response.headers().firstValue("Set-Cookie").isEmpty());
        });
    }

    @Test
    void acceptsMutatingRequestWithSameOrigin(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> response = client.send(
                    loginRequest(base, base), java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode());
        });
    }

    @Test
    void acceptsMutatingRequestWithoutOriginHeader(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> response = client.send(
                    loginRequest(base, null), java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode());
        });
    }

    @Test
    void servesIndexWithContentSecurityPolicyHeader(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> response = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/")).GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode());
            String policy = response.headers().firstValue("Content-Security-Policy").orElseThrow();
            assertEquals(ControlPlaneServer.CONTENT_SECURITY_POLICY, policy);
            assertFalse(policy.contains("unsafe-inline"));
            assertTrue(policy.contains("frame-ancestors 'none'"));
        });
    }

    private static java.net.http.HttpRequest loginRequest(String base, String origin) {
        java.net.http.HttpRequest.Builder builder = java.net.http.HttpRequest
                .newBuilder(java.net.URI.create(base + "/api/auth/session"))
                .header("Content-Type", "application/json")
                .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{\"token\":\"secret-token\"}"));
        if (origin != null) {
            builder.header("Origin", origin);
        }
        return builder.build();
    }

    @Test
    void sessionDetailsRedactSensitiveHeaders(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET / HTTP/1.1\r\nHost: api\r\nAuthorization: Bearer top-secret\r\n\r\n".getBytes(), "p-x", Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nSet-Cookie: sid=cookie-secret\r\nContent-Length: 0\r\n\r\n".getBytes(), null, Map.of());

            java.net.http.HttpResponse<String> response = api.get("/api/sessions/" + sessionId);

            assertEquals(200, response.statusCode());
            String body = response.body();
            assertFalse(body.contains("top-secret"));
            assertFalse(body.contains("cookie-secret"));
            assertFalse(body.contains(java.util.Base64.getEncoder().encodeToString("Bearer top-secret".getBytes())));
            assertTrue(body.contains("\"name\":\"Authorization\",\"value\":\"[redacted]\"")
                    || body.contains("\"value\":\"[redacted]\",\"name\":\"Authorization\""));
            var json = JsonSupport.objectMapper().readTree(body);
            for (var event : json.path("events")) {
                String base64 = event.path("details").path("base64").asText("");
                if (!base64.isEmpty()) {
                    assertFalse(new String(java.util.Base64.getDecoder().decode(base64)).contains("top-secret"));
                }
            }
        });
    }

    @Test
    void forwardingEditedPendingRestoresRedactedHeaders(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            byte[] original = "GET /a HTTP/1.1\r\nAuthorization: Bearer top-secret\r\n\r\n".getBytes();
            java.util.concurrent.atomic.AtomicReference<byte[]> forwarded = new java.util.concurrent.atomic.AtomicReference<>();
            var pending = store.addPending(sessionId, Direction.CLIENT_TO_TARGET, original, forwarded::set);

            java.net.http.HttpResponse<String> response = api.post("/api/pending/" + pending.pendingId() + "/forward",
                    "{\"encoding\":\"utf8\",\"content\":\"GET /b HTTP/1.1\\r\\nAuthorization: [redacted]\\r\\n\\r\\n\"}");

            assertEquals(200, response.statusCode());
            assertEquals("GET /b HTTP/1.1\r\nAuthorization: Bearer top-secret\r\n\r\n", new String(forwarded.get()));
        });
    }

    @Test
    void editedReplayWithSourceRestoresRedactedHeaders(@TempDir Path tempDir) throws Exception {
        try (java.net.ServerSocket backend = new java.net.ServerSocket(0)) {
            java.util.concurrent.CompletableFuture<String> received = new java.util.concurrent.CompletableFuture<>();
            Thread.ofVirtual().start(() -> {
                try (java.net.Socket socket = backend.accept()) {
                    java.io.InputStream in = socket.getInputStream();
                    StringBuilder head = new StringBuilder();
                    while (!head.toString().endsWith("\r\n\r\n")) {
                        int next = in.read();
                        if (next < 0) break;
                        head.append((char) next);
                    }
                    received.complete(head.toString());
                    socket.getOutputStream().write("HTTP/1.1 204 No Content\r\n\r\n".getBytes());
                    socket.getOutputStream().flush();
                } catch (Exception exception) {
                    received.completeExceptionally(exception);
                }
            });
            RouteConfig route = new RouteConfig(
                    "route-a",
                    new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", backend.getLocalPort(), TransportMode.PLAIN, null, false, false, false, null, List.of(), List.of()),
                    0, 0, null, null, List.of(), false);

            withControlPlane(tempDir, route, (api, registry, store) -> {
                String sessionId = store.openSession("route-a", "client", "listener", "target");
                store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                        "GET / HTTP/1.1\r\nAuthorization: Bearer top-secret\r\n\r\n".getBytes(), null, Map.of());

                java.net.http.HttpResponse<String> replay = api.post("/api/replay", """
                        {"routeId":"route-a","destination":"target",
                         "source":{"sessionId":"%s","exchangeIndex":0},
                         "http":{"method":"GET","path":"/edited","query":"","version":"HTTP/1.1",
                                 "headersText":"Authorization: [redacted]","bodyText":""}}
                        """.formatted(sessionId));

                assertEquals(200, replay.statusCode(), replay.body());
                String head = received.get(5, java.util.concurrent.TimeUnit.SECONDS);
                assertTrue(head.startsWith("GET /edited HTTP/1.1\r\n"), head);
                assertTrue(head.contains("Authorization: Bearer top-secret\r\n"), head);
            });
        }
    }

    @Test
    void healthEndpointRespondsWithoutToken(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> health = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/health")).GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, health.statusCode());
            assertEquals("UP", JsonSupport.objectMapper().readTree(health.body()).path("status").asText());

            java.net.http.HttpResponse<String> protectedApi = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/runtime")).GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(401, protectedApi.statusCode());

            java.net.http.HttpResponse<String> post = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/health"))
                            .POST(java.net.http.HttpRequest.BodyPublishers.noBody()).build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(405, post.statusCode());
        });
    }

    @Test
    void metricsEndpointRequiresTokenWhenConfigured(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> anonymous = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/metrics")).GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(401, anonymous.statusCode());

            java.net.http.HttpResponse<String> authorized = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/metrics"))
                            .header("Authorization", "Bearer secret-token")
                            .GET().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, authorized.statusCode());
            assertEquals(MetricsRenderer.CONTENT_TYPE, authorized.headers().firstValue("Content-Type").orElseThrow());
            assertTrue(authorized.body().contains("tcpmon_connections_active{route=\"route-a\"} 0\n"), authorized.body());
            assertTrue(authorized.body().contains("tcpmon_sessions_stored 0\n"), authorized.body());
        });
    }

    @Test
    void exportEndpointFiltersByRouteAndTimeRange(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String early = store.openSession("route-a", "client", "listener", "target");
            store.closeSession(early, "CLOSED");
            Thread.sleep(20);
            java.time.Instant boundary = java.time.Instant.now();
            Thread.sleep(20);
            String late = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(late, Direction.CLIENT_TO_TARGET,
                    "GET / HTTP/1.1\r\nAuthorization: Bearer top-secret\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.closeSession(late, "CLOSED");
            String otherRoute = store.openSession("route-b", "client", "listener", "target");
            store.closeSession(otherRoute, "CLOSED");

            var response = api.get("/api/export?routeId=route-a&from=" + boundary);
            assertEquals(200, response.statusCode());
            assertTrue(response.headers().firstValue("Content-Disposition").orElseThrow()
                    .matches("attachment; filename=\"tcpmon-export-\\d{4}-\\d{2}-\\d{2}\\.json\""));
            var bundle = JsonSupport.objectMapper().readValue(response.body(), com.cafeina.tcpmon.session.ExportBundle.class);
            assertEquals("tcpmon-export/v1", bundle.format());
            assertEquals(List.of(late), bundle.sessions().stream().map(session -> session.session().sessionId()).toList());
            String exportedRequest = new String(Base64.getDecoder().decode(
                    bundle.sessions().getFirst().events().stream()
                            .filter(event -> event.payloadBase64() != null).findFirst().orElseThrow().payloadBase64()),
                    StandardCharsets.ISO_8859_1);
            assertTrue(exportedRequest.contains("Authorization: [redacted]\r\n"), exportedRequest);

            var untilBoundary = JsonSupport.objectMapper().readValue(
                    api.get("/api/export?to=" + boundary).body(), com.cafeina.tcpmon.session.ExportBundle.class);
            assertEquals(List.of(early), untilBoundary.sessions().stream().map(session -> session.session().sessionId()).toList());

            var withSecrets = api.get("/api/export?routeId=route-a&from=" + boundary + "&includeSecrets=true");
            assertTrue(new String(Base64.getDecoder().decode(JsonSupport.objectMapper().readTree(withSecrets.body())
                    .at("/sessions/0/events").findValue("payloadBase64").asText()), StandardCharsets.ISO_8859_1)
                    .contains("Authorization: Bearer top-secret\r\n"));

            assertEquals(400, api.get("/api/export?from=yesterday").statusCode());
        });
    }

    @Test
    void requestEndpointsAcceptTimeRange(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET /ranged HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            java.time.Instant past = java.time.Instant.now().minusSeconds(3600);
            java.time.Instant future = java.time.Instant.now().plusSeconds(3600);

            var mapper = JsonSupport.objectMapper();
            assertEquals(1, mapper.readTree(api.get("/api/requests?routeId=route-a&from=" + past).body()).path("requests").size());
            assertEquals(0, mapper.readTree(api.get("/api/requests?routeId=route-a&from=" + future).body()).path("requests").size());
            assertEquals(0, mapper.readTree(api.get("/api/requests?routeId=route-a&to=" + past).body()).path("requests").size());
            assertEquals(1, mapper.readTree(api.get("/api/request-facets?routeId=route-a&from=" + past + "&to=" + future).body())
                    .path("totalRequests").asInt());
            assertEquals(0, mapper.readTree(api.get("/api/request-facets?routeId=route-a&from=" + future).body())
                    .path("totalRequests").asInt());

            assertEquals(400, api.get("/api/requests?from=not-a-time").statusCode());
            assertEquals(400, api.get("/api/request-facets?to=not-a-time").statusCode());
        });
    }

    @Test
    void bodyEndpointReturnsBodyBytesForHexView(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            byte[] body = new byte[300];
            for (int index = 0; index < body.length; index++) {
                body[index] = (byte) index;
            }
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET /img HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            java.io.ByteArrayOutputStream response = new java.io.ByteArrayOutputStream();
            response.write(("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: " + body.length
                    + "\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
            response.write(body);
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, response.toByteArray(), null, Map.of());

            var mapper = JsonSupport.objectMapper();
            var full = mapper.readTree(api.get("/api/sessions/" + sessionId + "/exchanges/0/body?direction=response").body());
            assertEquals(300, full.path("bodyByteLength").asInt());
            assertTrue(java.util.Arrays.equals(body, Base64.getDecoder().decode(full.path("bodyBase64").asText())));

            var limited = mapper.readTree(api.get("/api/sessions/" + sessionId + "/exchanges/0/body?direction=response&maxBytes=16").body());
            assertEquals(300, limited.path("bodyByteLength").asInt());
            assertTrue(java.util.Arrays.equals(java.util.Arrays.copyOf(body, 16),
                    Base64.getDecoder().decode(limited.path("bodyBase64").asText())));
            assertFalse(limited.path("bodyText").asText().isEmpty());
        });
    }

    @Test
    void webSocketFramesEndpointPagesFramesAfterSeq(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            java.time.Instant now = java.time.Instant.parse("2026-12-18T10:00:00Z");
            for (String text : List.of("one", "two", "three")) {
                store.recordWebSocketFrame(sessionId, new com.cafeina.tcpmon.WebSocketFrame(Direction.CLIENT_TO_TARGET,
                        com.cafeina.tcpmon.WebSocketFrame.OPCODE_TEXT, true, text.length(),
                        text.getBytes(StandardCharsets.UTF_8), now));
            }

            var mapper = JsonSupport.objectMapper();
            var page = mapper.readTree(api.get("/api/sessions/" + sessionId + "/ws-frames?limit=2").body());
            assertEquals(2, page.path("frames").size());
            assertTrue(page.path("hasMore").asBoolean());
            var first = page.path("frames").get(0);
            assertEquals(1, first.path("seq").asLong());
            assertEquals("CLIENT_TO_TARGET", first.path("direction").asText());
            assertEquals(1, first.path("opcode").asInt());
            assertTrue(first.path("fin").asBoolean());
            assertEquals(3, first.path("length").asLong());
            assertEquals(3, first.path("storedBytes").asInt());
            assertEquals("one", new String(Base64.getDecoder().decode(first.path("payloadBase64").asText()), StandardCharsets.UTF_8));
            assertEquals("2026-12-18T10:00:00Z", first.path("timestamp").asText());

            var rest = mapper.readTree(api.get("/api/sessions/" + sessionId + "/ws-frames?afterSeq=2").body());
            assertEquals(1, rest.path("frames").size());
            assertEquals(3, rest.path("frames").get(0).path("seq").asLong());
            assertFalse(rest.path("hasMore").asBoolean());

            store.recordWebSocketFrame(sessionId, new com.cafeina.tcpmon.WebSocketFrame(Direction.TARGET_TO_CLIENT,
                    com.cafeina.tcpmon.WebSocketFrame.OPCODE_CLOSE, true, 5, new byte[]{0x03, (byte) 0xE9, 'b', 'y', 'e'}, now));
            store.recordWebSocketFrame(sessionId, new com.cafeina.tcpmon.WebSocketFrame(Direction.TARGET_TO_CLIENT,
                    com.cafeina.tcpmon.WebSocketFrame.OPCODE_CONTINUATION, true, 2, new byte[]{'l', 'o'}, now, true,
                    new com.cafeina.tcpmon.WebSocketFrame.WebSocketMessage(1, "hello".getBytes(StandardCharsets.UTF_8))));
            var later = mapper.readTree(api.get("/api/sessions/" + sessionId + "/ws-frames?afterSeq=3").body()).path("frames");
            assertEquals(1001, later.get(0).path("closeCode").asInt());
            assertEquals("bye", later.get(0).path("closeReason").asText());
            assertTrue(later.get(0).path("message").isNull());
            assertTrue(later.get(1).path("compressed").asBoolean());
            assertEquals(1, later.get(1).path("message").path("opcode").asInt());
            assertEquals(5, later.get(1).path("message").path("payloadBytes").asInt());
            assertEquals("hello", new String(Base64.getDecoder().decode(
                    later.get(1).path("message").path("payloadBase64").asText()), StandardCharsets.UTF_8));
            assertTrue(later.get(1).path("closeCode").isNull());

            assertEquals(400, api.get("/api/sessions/" + sessionId + "/ws-frames?afterSeq=x").statusCode());
            assertEquals(404, api.get("/api/sessions/missing/ws-frames").statusCode());
        });
    }

    @Test
    void importEndpointRejectsOversizedBody(@TempDir Path tempDir) throws Exception {
        int port;
        try (java.net.ServerSocket probe = new java.net.ServerSocket(0)) {
            port = probe.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, port, null);
        RouteConfig route = overviewRoute("route-a", 9000, "example.com");
        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            ControlPlaneServer server = new ControlPlaneServer(config, new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null, store, new ReplayService(config, new RouteRegistry(List.of(route), null)));
            assertEquals(50 * 1024 * 1024, ControlPlaneServer.MAX_IMPORT_BODY_BYTES);
            server.maxImportBodyBytes(64);
            server.start();
            try {
                java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();
                String small = "{\"format\":\"tcpmon-export/v1\",\"sessions\":[]}";
                String large = "{\"format\":\"tcpmon-export/v1\",\"sessions\":[],\"padding\":\"" + "x".repeat(128) + "\"}";

                var accepted = client.send(java.net.http.HttpRequest.newBuilder(
                                java.net.URI.create("http://127.0.0.1:" + port + "/api/import"))
                        .header("Content-Type", "application/json")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString(small)).build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(200, accepted.statusCode());
                assertEquals(0, JsonSupport.objectMapper().readTree(accepted.body()).path("imported").asInt(-1));

                var rejected = client.send(java.net.http.HttpRequest.newBuilder(
                                java.net.URI.create("http://127.0.0.1:" + port + "/api/import"))
                        .header("Content-Type", "application/json")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString(large)).build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(413, rejected.statusCode());

                var wrongFormat = client.send(java.net.http.HttpRequest.newBuilder(
                                java.net.URI.create("http://127.0.0.1:" + port + "/api/import"))
                        .header("Content-Type", "application/json")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString("{\"format\":\"other\"}")).build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());
                assertEquals(400, wrongFormat.statusCode());
            } finally {
                server.close();
            }
        }
    }

    @Test
    void healthEndpointReportsVersionAndUptime(@TempDir Path tempDir) throws Exception {
        int port;
        try (java.net.ServerSocket probe = new java.net.ServerSocket(0)) {
            port = probe.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, port, null);
        RouteConfig route = overviewRoute("route-a", 9000, "example.com");
        Instant start = Instant.parse("2026-12-17T10:00:00Z");
        java.util.concurrent.atomic.AtomicReference<Instant> now = new java.util.concurrent.atomic.AtomicReference<>(start);
        java.time.Clock clock = new java.time.Clock() {
            @Override
            public java.time.ZoneId getZone() {
                return java.time.ZoneOffset.UTC;
            }

            @Override
            public java.time.Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public Instant instant() {
                return now.get();
            }
        };
        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            ControlPlaneServer server = new ControlPlaneServer(
                    config, new RouteRegistry(List.of(route), store), (TcpMonProxy) null, store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)), clock);
            server.start();
            try {
                now.set(start.plusSeconds(123));
                java.net.http.HttpResponse<String> health = java.net.http.HttpClient.newHttpClient().send(
                        java.net.http.HttpRequest.newBuilder(java.net.URI.create("http://127.0.0.1:" + port + "/api/health"))
                                .GET().build(),
                        java.net.http.HttpResponse.BodyHandlers.ofString());

                var json = JsonSupport.objectMapper().readTree(health.body());
                assertEquals(123, json.path("uptimeSeconds").asLong());
                assertEquals(ControlPlaneServer.applicationVersion(), json.path("version").asText());
                assertEquals("dev", ControlPlaneServer.applicationVersion());
            } finally {
                server.close();
            }
        }
    }

    private interface AuthenticatedScenario {
        void run(java.net.http.HttpClient client, String base) throws Exception;
    }

    private static void withAuthenticatedControlPlane(Path tempDir, AuthenticatedScenario scenario) throws Exception {
        int port;
        try (java.net.ServerSocket probe = new java.net.ServerSocket(0)) {
            port = probe.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, port, "secret-token");
        RouteConfig route = overviewRoute("route-a", 9000, "example.com");
        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            ControlPlaneServer server = new ControlPlaneServer(
                    config,
                    new RouteRegistry(List.of(route), store),
                    (TcpMonProxy) null,
                    store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));
            server.start();
            try {
                scenario.run(java.net.http.HttpClient.newHttpClient(), "http://127.0.0.1:" + port);
            } finally {
                server.close();
            }
        }
    }

    @Test
    void deleteSessionsReturnsDeletedCount(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String first = closedSession(store, "route-a");
            String second = closedSession(store, "route-a");
            String other = closedSession(store, "route-b");

            java.net.http.HttpResponse<String> scoped = api.delete("/api/sessions?routeId=route-a");
            assertEquals(200, scoped.statusCode());
            var body = JsonSupport.objectMapper().readTree(scoped.body());
            assertEquals(2, body.path("deletedCount").asInt());
            assertEquals(0, body.path("keptCount").asInt());
            assertEquals("route-a", body.path("routeId").asText());
            assertNull(store.sessionDetails(first));
            assertNull(store.sessionDetails(second));
            assertNotNull(store.sessionDetails(other));

            java.net.http.HttpResponse<String> all = api.delete("/api/sessions");
            assertEquals(200, all.statusCode());
            assertEquals(1, JsonSupport.objectMapper().readTree(all.body()).path("deletedCount").asInt());
            assertNull(store.sessionDetails(other));
        });
    }

    @Test
    void deleteSessionsRequiresAuthWhenTokenConfigured(@TempDir Path tempDir) throws Exception {
        withAuthenticatedControlPlane(tempDir, (client, base) -> {
            java.net.http.HttpResponse<String> anonymous = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/sessions")).DELETE().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(401, anonymous.statusCode());

            java.net.http.HttpResponse<String> authorized = client.send(
                    java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/sessions"))
                            .header("Authorization", "Bearer secret-token")
                            .DELETE().build(),
                    java.net.http.HttpResponse.BodyHandlers.ofString());
            assertEquals(200, authorized.statusCode());
            assertEquals(0, JsonSupport.objectMapper().readTree(authorized.body()).path("deletedCount").asInt());
        });
    }

    private static String closedSession(SessionStore store, String routeId) {
        String sessionId = store.openSession(routeId, "client", "listener", "target");
        store.recordPayload(sessionId, com.cafeina.tcpmon.Direction.CLIENT_TO_TARGET,
                "GET / HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1), null, Map.of());
        store.closeSession(sessionId, "CLOSED");
        return sessionId;
    }

    @Test
    void requestsEndpointAcceptsFailedFilter(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            closedSession(store, "route-a");
            String failed = store.openSession("route-a", "client", "listener", "target");
            store.recordLifecycle(failed, "TARGET_CONNECT_FAILED", Map.of("error", "refused"));
            store.closeSession(failed, "CLOSED");

            var all = JsonSupport.objectMapper().readTree(api.get("/api/requests?routeId=route-a").body());
            assertEquals(2, all.path("requests").size());

            java.net.http.HttpResponse<String> response = api.get("/api/requests?routeId=route-a&failed=true");
            assertEquals(200, response.statusCode());
            var rows = JsonSupport.objectMapper().readTree(response.body()).path("requests");
            assertEquals(1, rows.size());
            assertEquals(failed, rows.get(0).path("sessionId").asText());
            assertEquals("CONNECT", rows.get(0).path("failureReason").asText());
            assertTrue(rows.get(0).path("exchangeIndex").isNull());

            var facets = JsonSupport.objectMapper().readTree(api.get("/api/request-facets?routeId=route-a").body());
            assertEquals(1, facets.path("failedCount").asInt());
        });
    }

    @Test
    void requestsEndpointAcceptsHostAndStatusClass(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String matching = store.openSession("route-a", "client", "listener", "payments.internal:443");
            store.recordPayload(matching, com.cafeina.tcpmon.Direction.CLIENT_TO_TARGET,
                    "GET /charge HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(matching, com.cafeina.tcpmon.Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1), null, Map.of());
            store.closeSession(matching, "CLOSED");
            closedSession(store, "route-a");

            java.net.http.HttpResponse<String> response = api.get("/api/requests?routeId=route-a&host=payments&statusCode=5xx");
            assertEquals(200, response.statusCode());
            var rows = JsonSupport.objectMapper().readTree(response.body()).path("requests");
            assertEquals(1, rows.size());
            assertEquals(matching, rows.get(0).path("sessionId").asText());
        });
    }

    @Test
    void togglesRouteInterceptWithoutRebind(@TempDir Path tempDir) throws Exception {
        // The proxy is null: any attempt to unbind or rebind the listener would fail the request.
        withControlPlane(tempDir, (api, registry, store) -> {
            java.net.http.HttpResponse<String> enabled = api.put("/api/routes/route-a/intercept", "{\"enabled\":true}");
            assertEquals(200, enabled.statusCode());
            assertTrue(enabled.body().contains("\"id\":\"route-a\""));
            assertTrue(enabled.body().contains("\"interceptEnabled\":true"));
            assertTrue(registry.findById("route-a").orElseThrow().interceptEnabled());
            assertTrue(store.loadRoutes().getFirst().interceptEnabled());

            java.net.http.HttpResponse<String> disabled = api.put("/api/routes/route-a/intercept", "{\"enabled\":false}");
            assertEquals(200, disabled.statusCode());
            assertFalse(registry.findById("route-a").orElseThrow().interceptEnabled());
        });
    }

    @Test
    void interceptToggleReturns404ForUnknownRoute(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) ->
                assertEquals(404, api.put("/api/routes/missing/intercept", "{\"enabled\":true}").statusCode()));
    }

    @Test
    void interceptToggleRejectsMissingEnabledField(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            assertEquals(400, api.put("/api/routes/route-a/intercept", "{}").statusCode());
            assertEquals(400, api.put("/api/routes/route-a/intercept", "{\"enabled\":\"yes\"}").statusCode());
            assertFalse(registry.findById("route-a").orElseThrow().interceptEnabled());
        });
    }

    @Test
    void dropsPendingPayload(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String sessionId = store.openSession("route-a", "client", "listener", "target");
            java.util.concurrent.atomic.AtomicBoolean dropped = new java.util.concurrent.atomic.AtomicBoolean();
            var pending = store.addPending(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET / HTTP/1.1\r\n\r\n".getBytes(), bytes -> { }, () -> dropped.set(true));

            java.net.http.HttpResponse<String> response = api.post("/api/pending/" + pending.pendingId() + "/drop", "");
            assertEquals(200, response.statusCode());
            assertTrue(response.body().contains("\"status\":\"dropped\""));
            assertTrue(response.body().contains(pending.pendingId()));
            assertTrue(dropped.get());
        });
    }

    @Test
    void dropReturns404ForUnknownPending(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) ->
                assertEquals(404, api.post("/api/pending/p-unknown/drop", "").statusCode()));
    }

    @Test
    void replayResponseIncludesStatusCodeAndBody(@TempDir Path tempDir) throws Exception {
        byte[] response = "HTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\nok".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
        try (java.net.ServerSocket backend = new java.net.ServerSocket(0)) {
            Thread.ofVirtual().start(() -> {
                try (java.net.Socket socket = backend.accept()) {
                    socket.getInputStream().readNBytes(18);
                    socket.getOutputStream().write(response);
                    socket.getOutputStream().flush();
                } catch (Exception ignored) {
                }
            });
            RouteConfig route = new RouteConfig(
                    "route-a",
                    new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", backend.getLocalPort(), TransportMode.PLAIN, null, false, false, false, null, List.of(), List.of()),
                    0, 0, null, null, List.of(), false);

            withControlPlane(tempDir, route, (api, registry, store) -> {
                String request = java.util.Base64.getEncoder().encodeToString("GET / HTTP/1.1\r\n\r\n".getBytes());
                java.net.http.HttpResponse<String> replay = api.post("/api/replay",
                        "{\"routeId\":\"route-a\",\"destination\":\"target\",\"base64\":\"" + request + "\"}");

                assertEquals(200, replay.statusCode());
                assertTrue(replay.body().contains("\"responseStatusCode\":201"));
                assertTrue(replay.body().contains("\"responseBase64\":\"" + java.util.Base64.getEncoder().encodeToString(response) + "\""));
                assertTrue(replay.body().contains("\"responseTruncated\":false"));
            });
        }
    }

    @Test
    void requestRowsExposeHeldMs(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            String heldSession = store.openSession("route-a", "client", "listener", "target");
            byte[] req = "GET /held HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes();
            byte[] res = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes();
            var pending = store.addPending(heldSession, Direction.CLIENT_TO_TARGET, req, ignored -> { });
            store.recordPayload(heldSession, Direction.CLIENT_TO_TARGET, req, pending.pendingId(), Map.of());
            Thread.sleep(25);
            store.releasePending(pending.pendingId(), null);
            long deadline = System.currentTimeMillis() + 2000;
            while (System.currentTimeMillis() < deadline) {
                var rows = store.listRequestRows();
                if (!rows.isEmpty() && rows.getFirst().get("heldMs") != null) {
                    break;
                }
                Thread.sleep(10);
            }
            store.recordPayload(heldSession, Direction.TARGET_TO_CLIENT, res, null, Map.of());
            store.closeSession(heldSession, "CLOSED");

            recordExchange(store, "route-a", "GET /plain", "200 OK");

            var response = api.get("/api/requests?routeId=route-a");
            assertEquals(200, response.statusCode());
            Map<String, Object> body = JsonSupport.objectMapper().readValue(
                    response.body(), new com.fasterxml.jackson.core.type.TypeReference<>() { });
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> requests = (List<Map<String, Object>>) body.get("requests");
            Map<String, Object> heldRow = requests.stream()
                    .filter(r -> "/held".equals(r.get("requestPath")))
                    .findFirst().orElseThrow();
            Map<String, Object> plainRow = requests.stream()
                    .filter(r -> "/plain".equals(r.get("requestPath")))
                    .findFirst().orElseThrow();

            org.junit.jupiter.api.Assertions.assertNotNull(heldRow.get("heldMs"));
            assertTrue(((Number) heldRow.get("heldMs")).longValue() >= 20L);
            assertTrue(plainRow.containsKey("heldMs"));
            assertNull(plainRow.get("heldMs"));

            var sessionsResponse = api.get("/api/sessions");
            assertEquals(200, sessionsResponse.statusCode());
            Map<String, Object> sessionsBody = JsonSupport.objectMapper().readValue(
                    sessionsResponse.body(), new com.fasterxml.jackson.core.type.TypeReference<>() { });
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> sessions = (List<Map<String, Object>>) sessionsBody.get("sessions");
            Map<String, Object> heldSessionSummary = sessions.stream()
                    .filter(s -> heldSession.equals(s.get("sessionId")))
                    .findFirst().orElseThrow();
            org.junit.jupiter.api.Assertions.assertNotNull(heldSessionSummary.get("heldMs"));
            assertTrue(((Number) heldSessionSummary.get("heldMs")).longValue() >= 20L);
        });
    }

    private interface ApiClient {
        java.net.http.HttpResponse<String> get(String path) throws Exception;

        java.net.http.HttpResponse<String> put(String path, String body) throws Exception;

        java.net.http.HttpResponse<String> post(String path, String body) throws Exception;

        java.net.http.HttpResponse<String> delete(String path) throws Exception;
    }

    private interface ControlPlaneScenario {
        void run(ApiClient api, RouteRegistry registry, SessionStore store) throws Exception;
    }

    private static void withControlPlane(Path tempDir, ControlPlaneScenario scenario) throws Exception {
        withControlPlane(tempDir, overviewRoute("route-a", 9000, "example.com"), scenario);
    }

    private static void withControlPlane(Path tempDir, RouteConfig route, ControlPlaneScenario scenario) throws Exception {
        int port;
        try (java.net.ServerSocket probe = new java.net.ServerSocket(0)) {
            port = probe.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, port, null);

        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            store.insertRoute(route);
            RouteRegistry registry = new RouteRegistry(List.of(route), store);
            ControlPlaneServer server = new ControlPlaneServer(
                    config, registry, (TcpMonProxy) null, store,
                    new ReplayService(config, new RouteRegistry(List.of(route), null)));
            server.start();
            try {
                java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();
                String base = "http://127.0.0.1:" + port;
                ApiClient api = new ApiClient() {
                    @Override
                    public java.net.http.HttpResponse<String> get(String path) throws Exception {
                        return client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + path))
                                        .GET().build(),
                                java.net.http.HttpResponse.BodyHandlers.ofString());
                    }

                    @Override
                    public java.net.http.HttpResponse<String> put(String path, String body) throws Exception {
                        return client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + path))
                                        .header("Content-Type", "application/json")
                                        .PUT(java.net.http.HttpRequest.BodyPublishers.ofString(body)).build(),
                                java.net.http.HttpResponse.BodyHandlers.ofString());
                    }

                    @Override
                    public java.net.http.HttpResponse<String> post(String path, String body) throws Exception {
                        return client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + path))
                                        .header("Content-Type", "application/json")
                                        .POST(java.net.http.HttpRequest.BodyPublishers.ofString(body)).build(),
                                java.net.http.HttpResponse.BodyHandlers.ofString());
                    }

                    @Override
                    public java.net.http.HttpResponse<String> delete(String path) throws Exception {
                        return client.send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + path))
                                        .DELETE().build(),
                                java.net.http.HttpResponse.BodyHandlers.ofString());
                    }
                };
                scenario.run(api, registry, store);
            } finally {
                server.close();
            }
        }
    }

    private static ProxyConfig overviewConfig(Path tempDir, int port, String token) {
        return new ProxyConfig(
                new UiConfig("127.0.0.1", port, true, token, null),
                tempDir,
                com.cafeina.tcpmon.InterceptMode.NONE,
                List.of("TLSv1.3"),
                List.of());
    }

    private static RouteConfig overviewRoute(String id, int listenerPort, String targetHost) {
        return new RouteConfig(
                id,
                new ListenerConfig("127.0.0.1", listenerPort, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig(targetHost, 443, TransportMode.TLS, targetHost, false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), false);
    }

    private static void recordExchange(SessionStore store, String routeId, String requestLine, String statusLine) {
        String sessionId = store.openSession(routeId, "client", "listener", "target");
        store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                (requestLine + " HTTP/1.1\r\nHost: example.com\r\n\r\n").getBytes(), null, Map.of());
        store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                ("HTTP/1.1 " + statusLine + "\r\nContent-Length: 2\r\n\r\nOK").getBytes(), null, Map.of());
    }

    @Test
    void createsAndUpdatesRouteWithMultipleTargets(@TempDir Path tempDir) throws Exception {
        int uiPort;
        int listenerPort;
        try (java.net.ServerSocket p1 = new java.net.ServerSocket(0);
             java.net.ServerSocket p2 = new java.net.ServerSocket(0)) {
            uiPort = p1.getLocalPort();
            listenerPort = p2.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, uiPort, null);
        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            RouteRegistry registry = new RouteRegistry(List.of(), store);
            try (TcpMonProxy proxy = new TcpMonProxy(config, registry, store)) {
                ControlPlaneServer server = new ControlPlaneServer(
                        config, registry, proxy, store, new ReplayService(config, registry));
                server.start();
                try {
                    java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();
                    String base = "http://127.0.0.1:" + uiPort;
                    String createBody = """
                            {
                              "id": "multi-api",
                              "listener": {"host": "127.0.0.1", "port": %d, "transport": "PLAIN"},
                              "activeTargetId": "staging",
                              "targets": [
                                {"id": "dev", "name": "Dev", "host": "dev.local", "port": 8080, "transport": "PLAIN"},
                                {"id": "staging", "name": "Staging", "host": "staging.local", "port": 8443, "transport": "TLS", "insecureTrustAll": true}
                              ]
                            }
                            """.formatted(listenerPort);
                    var created = client.send(
                            java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/routes"))
                                    .header("Content-Type", "application/json")
                                    .POST(java.net.http.HttpRequest.BodyPublishers.ofString(createBody)).build(),
                            java.net.http.HttpResponse.BodyHandlers.ofString());
                    assertEquals(201, created.statusCode());
                    var createdJson = JsonSupport.objectMapper().readTree(created.body());
                    var routeNode = createdJson.path("routes").get(0);
                    assertEquals("staging", routeNode.path("activeTargetId").asText());
                    assertEquals("staging.local", routeNode.path("target").path("host").asText());
                    assertEquals(2, routeNode.path("targets").size());
                    assertEquals("Dev", routeNode.path("targets").get(0).path("name").asText());

                    String updateBody = """
                            {
                              "listener": {"host": "127.0.0.1", "port": %d, "transport": "PLAIN"},
                              "activeTargetId": "dev",
                              "targets": [
                                {"id": "dev", "name": "Dev Updated", "host": "dev2.local", "port": 9090, "transport": "PLAIN"}
                              ]
                            }
                            """.formatted(listenerPort);
                    var updated = client.send(
                            java.net.http.HttpRequest.newBuilder(java.net.URI.create(base + "/api/routes/multi-api"))
                                    .header("Content-Type", "application/json")
                                    .PUT(java.net.http.HttpRequest.BodyPublishers.ofString(updateBody)).build(),
                            java.net.http.HttpResponse.BodyHandlers.ofString());
                    assertEquals(200, updated.statusCode());
                    var updatedRoute = registry.findById("multi-api").orElseThrow();
                    assertEquals("dev", updatedRoute.activeTargetId());
                    assertEquals("dev2.local", updatedRoute.target().host());
                    assertEquals(1, updatedRoute.targets().size());
                } finally {
                    server.close();
                }
            }
        }
    }

    @Test
    void acceptsLegacySingleTargetPayloadForBackwardCompatibility(@TempDir Path tempDir) throws Exception {
        int uiPort;
        int listenerPort;
        try (java.net.ServerSocket p1 = new java.net.ServerSocket(0);
             java.net.ServerSocket p2 = new java.net.ServerSocket(0)) {
            uiPort = p1.getLocalPort();
            listenerPort = p2.getLocalPort();
        }
        ProxyConfig config = overviewConfig(tempDir, uiPort, null);
        try (SessionStore store = new SessionStore(tempDir.resolve("sessions"), JsonSupport.objectMapper())) {
            RouteRegistry registry = new RouteRegistry(List.of(), store);
            try (TcpMonProxy proxy = new TcpMonProxy(config, registry, store)) {
                ControlPlaneServer server = new ControlPlaneServer(
                        config, registry, proxy, store, new ReplayService(config, registry));
                server.start();
                try {
                    java.net.http.HttpClient client = java.net.http.HttpClient.newHttpClient();
                    String legacyBody = """
                            {
                              "id": "legacy-api",
                              "listener": {"host": "127.0.0.1", "port": %d, "transport": "PLAIN"},
                              "target": {"host": "legacy.local", "port": 8080, "transport": "PLAIN"}
                            }
                            """.formatted(listenerPort);
                    var created = client.send(
                            java.net.http.HttpRequest.newBuilder(java.net.URI.create("http://127.0.0.1:" + uiPort + "/api/routes"))
                                    .header("Content-Type", "application/json")
                                    .POST(java.net.http.HttpRequest.BodyPublishers.ofString(legacyBody)).build(),
                            java.net.http.HttpResponse.BodyHandlers.ofString());
                    assertEquals(201, created.statusCode());
                    RouteConfig stored = registry.findById("legacy-api").orElseThrow();
                    assertEquals("default", stored.activeTargetId());
                    assertEquals(1, stored.targets().size());
                    assertEquals("legacy.local", stored.target().host());
                } finally {
                    server.close();
                }
            }
        }
    }

    @Test
    void preservesTargetTlsSecretsByTargetIdOnUpdate() {
        ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE,
                null, List.of(), List.of(), null);
        TargetConfig origT1 = new TargetConfig("t1", "One", "one.local", 443, TransportMode.TLS, null,
                false, true, false, new TlsMaterial(null, null, Path.of("/a.p12"), "pass-1", Path.of("/ta.p12"), "trust-1", "PKCS12", "PKCS12"),
                List.of(), List.of());
        TargetConfig origT2 = new TargetConfig("t2", "Two", "two.local", 443, TransportMode.TLS, null,
                false, true, false, new TlsMaterial(null, null, Path.of("/b.p12"), "pass-2", null, null, "PKCS12", "PKCS12"),
                List.of(), List.of());
        RouteConfig original = new RouteConfig("r1", listener, List.of(origT1, origT2), "t1", 0, 0, null, null, List.of(), false);

        TargetConfig updT1 = new TargetConfig("t1", "One", "one.local", 443, TransportMode.TLS, null,
                false, true, false, new TlsMaterial(null, null, Path.of("/a.p12"), ControlPlaneServer.PRESERVE_SECRET,
                        Path.of("/ta.p12"), ControlPlaneServer.PRESERVE_SECRET, "PKCS12", "PKCS12"),
                List.of(), List.of());
        TargetConfig updT2 = new TargetConfig("t2", "Two", "two.local", 443, TransportMode.TLS, null,
                false, true, false, new TlsMaterial(null, null, Path.of("/b.p12"), ControlPlaneServer.PRESERVE_SECRET,
                        null, null, "PKCS12", "PKCS12"),
                List.of(), List.of());
        RouteConfig updated = new RouteConfig("r1", listener, List.of(updT1, updT2), "t2", 0, 0, null, null, List.of(), false);

        RouteConfig merged = ControlPlaneServer.mergeTlsSecrets(original, updated);
        assertEquals("pass-1", merged.findTargetById("t1").orElseThrow().tlsMaterial().keyStorePassword());
        assertEquals("trust-1", merged.findTargetById("t1").orElseThrow().tlsMaterial().trustStorePassword());
        assertEquals("pass-2", merged.findTargetById("t2").orElseThrow().tlsMaterial().keyStorePassword());
        assertEquals("t2", merged.activeTargetId());
    }

    @Test
    void rejectsInvalidMultiTargetPayloads(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            var emptyTargets = api.post("/api/routes", """
                    {"id":"bad-1","listener":{"host":"127.0.0.1","port":9111,"transport":"PLAIN"},"targets":[]}
                    """);
            assertEquals(400, emptyTargets.statusCode());

            var unknownActive = api.post("/api/routes", """
                    {"id":"bad-2","listener":{"host":"127.0.0.1","port":9112,"transport":"PLAIN"},
                     "activeTargetId":"missing",
                     "targets":[{"id":"t1","host":"a.local","port":8080,"transport":"PLAIN"}]}
                    """);
            assertEquals(400, unknownActive.statusCode());

            var duplicateId = api.post("/api/routes", """
                    {"id":"bad-3","listener":{"host":"127.0.0.1","port":9113,"transport":"PLAIN"},
                     "targets":[
                       {"id":"dup","host":"a.local","port":8080,"transport":"PLAIN"},
                       {"id":"dup","host":"b.local","port":8081,"transport":"PLAIN"}
                     ]}
                    """);
            assertEquals(400, duplicateId.statusCode());

            var invalidPort = api.post("/api/routes", """
                    {"id":"bad-4","listener":{"host":"127.0.0.1","port":9114,"transport":"PLAIN"},
                     "targets":[{"id":"t1","host":"a.local","port":70000,"transport":"PLAIN"}]}
                    """);
            assertEquals(400, invalidPort.statusCode());
        });
    }

    @Test
    void switchesActiveTargetWithoutRebinding(@TempDir Path tempDir) throws Exception {
        RouteConfig multiTargetRoute = new RouteConfig(
                "route-multi",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                List.of(
                        new TargetConfig("dev", "Dev", "dev.example.com", 8080, TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of()),
                        new TargetConfig("staging", "Staging", "staging.example.com", 8443, TransportMode.TLS, null, true, false, false, null, List.of(), List.of())
                ),
                "dev", 0, 0, null, null, List.of(), false);
        // Proxy is null: any attempt to unbind or rebind would throw.
        withControlPlane(tempDir, multiTargetRoute, (api, registry, store) -> {
            var response = api.put("/api/routes/route-multi/active-target", "{\"targetId\":\"staging\"}");
            assertEquals(200, response.statusCode());
            var json = JsonSupport.objectMapper().readTree(response.body());
            assertEquals("staging", json.path("activeTargetId").asText());
            assertEquals("staging.example.com", json.path("target").path("host").asText());
            assertEquals("staging", registry.findById("route-multi").orElseThrow().activeTargetId());
            assertEquals("staging", store.loadRoutes().getFirst().activeTargetId());
        });
    }

    @Test
    void returnsNotFoundWhenSwitchingTargetOfUnknownRoute(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            var response = api.put("/api/routes/missing-route/active-target", "{\"targetId\":\"default\"}");
            assertEquals(404, response.statusCode());
        });
    }

    @Test
    void returnsBadRequestWhenSwitchingToUnknownOrMissingTargetId(@TempDir Path tempDir) throws Exception {
        withControlPlane(tempDir, (api, registry, store) -> {
            var missing = api.put("/api/routes/route-a/active-target", "{}");
            assertEquals(400, missing.statusCode());

            var unknown = api.put("/api/routes/route-a/active-target", "{\"targetId\":\"does-not-exist\"}");
            assertEquals(400, unknown.statusCode());
        });
    }

    @Test
    void replaysPayloadToSpecificTargetId(@TempDir Path tempDir) throws Exception {
        try (java.net.ServerSocket target2 = new java.net.ServerSocket(0)) {
            Thread server = Thread.ofVirtual().start(() -> {
                try (java.net.Socket s = target2.accept();
                     java.io.InputStream in = s.getInputStream();
                     java.io.OutputStream out = s.getOutputStream()) {
                    in.readNBytes(18);
                    out.write("HTTP/1.1 201 Created\r\nContent-Length: 2\r\n\r\nok".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
                    out.flush();
                } catch (Exception ignored) {
                }
            });

            RouteConfig route = new RouteConfig(
                    "route-replay-multi",
                    new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                    List.of(
                            new TargetConfig("t1", "Primary", "127.0.0.1", 65500, TransportMode.PLAIN, null, false, false, false, null, List.of(), List.of()),
                            new TargetConfig("t2", "Secondary", "127.0.0.1", target2.getLocalPort(), TransportMode.PLAIN, null, false, false, false, null, List.of(), List.of())
                    ),
                    "t1", 0, 0, null, null, List.of(), false);

            withControlPlane(tempDir, route, (api, registry, store) -> {
                String b64 = java.util.Base64.getEncoder().encodeToString("GET / HTTP/1.1\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
                var ok = api.post("/api/replay", """
                        {"routeId":"route-replay-multi","destination":"target","targetId":"t2","base64":"%s"}
                        """.formatted(b64));
                assertEquals(200, ok.statusCode());
                var json = JsonSupport.objectMapper().readTree(ok.body());
                assertEquals(201, json.path("responseStatusCode").asInt());
                assertEquals("t2", json.path("targetId").asText());

                var bad = api.post("/api/replay", """
                        {"routeId":"route-replay-multi","destination":"target","targetId":"missing","base64":"%s"}
                        """.formatted(b64));
                assertEquals(400, bad.statusCode());
            });
            server.join(1_000);
        }
    }

    @Test
    void includesTargetCountAndActiveTargetNameInOverviewPayload(@TempDir Path tempDir) throws Exception {
        RouteConfig route = new RouteConfig(
                "route-ov-multi",
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                List.of(
                        new TargetConfig("dev", "Dev", "dev.local", 8080, TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of()),
                        new TargetConfig("prod", "Production", "prod.local", 443, TransportMode.TLS, null, false, true, false, null, List.of(), List.of())
                ),
                "prod", 0, 0, null, null, List.of(), false);
        withControlPlane(tempDir, route, (api, registry, store) -> {
            var res = api.get("/api/overview?windowMinutes=60");
            assertEquals(200, res.statusCode());
            var json = JsonSupport.objectMapper().readTree(res.body());
            var routeNode = json.path("routes").get(0);
            assertEquals("route-ov-multi", routeNode.path("routeId").asText());
            assertEquals(2, routeNode.path("targetCount").asInt());
            assertEquals("Production", routeNode.path("activeTargetName").asText());
        });
    }
}
