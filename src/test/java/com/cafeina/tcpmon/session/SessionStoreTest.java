package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.ClientAuthMode;
import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.ListenerConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.WebSocketFrame;
import com.cafeina.tcpmon.tls.TlsHandshakeDetails;
import com.cafeina.tcpmon.util.JsonSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SessionStoreTest {
    @TempDir
    Path tempDir;

    @Test
    void prunesClosedSessionsOlderThanMaxAge() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String closed = closedSession(store);
            String open = store.openSession("default", "client", "listener", "target");

            int removed = store.pruneSessions(java.time.Instant.now().plusSeconds(1), null);

            assertEquals(1, removed);
            assertNull(store.sessionDetails(closed));
            assertNotNull(store.sessionDetails(open));
            assertEquals(1, store.lastPrune().orElseThrow().count());
        }
    }

    @Test
    void keepsSessionsNewerThanMaxAge() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String closed = closedSession(store);

            assertEquals(0, store.pruneSessions(java.time.Instant.now().minusSeconds(3600), null));
            assertNotNull(store.sessionDetails(closed));
        }
    }

    @Test
    void prunesOldestSessionsBeyondMaxCount() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String oldest = closedSession(store);
            Thread.sleep(5);
            String middle = closedSession(store);
            Thread.sleep(5);
            String newest = closedSession(store);

            int removed = store.pruneSessions(null, 1);

            assertEquals(2, removed);
            assertNull(store.sessionDetails(oldest));
            assertNull(store.sessionDetails(middle));
            assertNotNull(store.sessionDetails(newest));
        }
    }

    @Test
    void doesNotPruneSessionsWithPendingIntercepts() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String held = closedSession(store);
            store.addPending(held, Direction.CLIENT_TO_TARGET, "GET / HTTP/1.1\r\n\r\n".getBytes(), bytes -> { });

            assertEquals(0, store.pruneSessions(java.time.Instant.now().plusSeconds(1), 1));
            assertNotNull(store.sessionDetails(held));
        }
    }

    @Test
    void pruneRemovesEventsAndExchangesInCascade() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = closedSession(store);
            store.recordWebSocketFrame(sessionId, new WebSocketFrame(Direction.CLIENT_TO_TARGET,
                    WebSocketFrame.OPCODE_TEXT, true, 1, new byte[]{'x'}, java.time.Instant.now()));
            CopyOnWriteArrayList<SessionChangeEvent> changes = new CopyOnWriteArrayList<>();
            store.addChangeListener(changes::add);

            store.pruneSessions(java.time.Instant.now().plusSeconds(1), null);

            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
                 Statement statement = connection.createStatement()) {
                for (String table : List.of("session_events", "session_exchanges", "websocket_frames")) {
                    try (ResultSet rows = statement.executeQuery(
                            "select count(*) from " + table + " where session_id = '" + sessionId + "'")) {
                        assertEquals(0, rows.getInt(1), table);
                    }
                }
            }
            SessionChangeEvent pruned = changes.stream()
                    .filter(change -> "sessions-pruned".equals(change.type())).findFirst().orElseThrow();
            assertEquals("1", pruned.reason());
        }
    }

    @Test
    void deletesSessionsForRoute() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String first = closedSession(store, "orders");
            String second = closedSession(store, "orders");
            String other = closedSession(store, "billing");

            SessionsCleared cleared = store.deleteSessions(java.util.Optional.of("orders"));

            assertEquals(2, cleared.deletedCount());
            assertEquals(0, cleared.keptCount());
            assertEquals(java.util.Optional.of("orders"), cleared.routeId());
            assertNull(store.sessionDetails(first));
            assertNull(store.sessionDetails(second));
            assertNotNull(store.sessionDetails(other));
        }
    }

    @Test
    void deletesAllSessionsWithoutRoute() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String first = closedSession(store, "orders");
            String second = closedSession(store, "billing");
            String open = store.openSession("orders", "client", "listener", "target");
            String held = closedSession(store, "billing");
            store.addPending(held, Direction.CLIENT_TO_TARGET, "GET / HTTP/1.1\r\n\r\n".getBytes(), bytes -> { });

            SessionsCleared cleared = store.deleteSessions(java.util.Optional.empty());

            assertEquals(2, cleared.deletedCount());
            assertEquals(2, cleared.keptCount(), "open connections and held requests stay");
            assertTrue(cleared.routeId().isEmpty());
            assertNull(store.sessionDetails(first));
            assertNull(store.sessionDetails(second));
            assertNotNull(store.sessionDetails(open));
            assertNotNull(store.sessionDetails(held));
        }
    }

    @Test
    void deletesPayloadsWithTheSession() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = closedSession(store, "orders");
            store.recordWebSocketFrame(sessionId, new WebSocketFrame(Direction.CLIENT_TO_TARGET,
                    WebSocketFrame.OPCODE_TEXT, true, 1, new byte[]{'x'}, java.time.Instant.now()));

            store.deleteSessions(java.util.Optional.of("orders"));

            // Payload bytes live in these tables, there are no payload files on disk.
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
                 Statement statement = connection.createStatement()) {
                for (String table : List.of("session_events", "session_exchanges", "websocket_frames")) {
                    try (ResultSet rows = statement.executeQuery(
                            "select count(*) from " + table + " where session_id = '" + sessionId + "'")) {
                        assertEquals(0, rows.getInt(1), table);
                    }
                }
            }
            assertTrue(store.payloadChunks(sessionId).isEmpty());
        }
    }

    @Test
    void publishesSessionsClearedEvent() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            closedSession(store, "orders");
            CopyOnWriteArrayList<SessionChangeEvent> changes = new CopyOnWriteArrayList<>();
            store.addChangeListener(changes::add);

            store.deleteSessions(java.util.Optional.of("orders"));
            store.deleteSessions(java.util.Optional.of("orders"));

            List<SessionChangeEvent> cleared = changes.stream()
                    .filter(change -> SessionsCleared.EVENT_TYPE.equals(change.type())).toList();
            assertEquals(1, cleared.size(), "an empty clear publishes nothing");
            assertEquals("orders", cleared.get(0).routeId());
            assertEquals("1", cleared.get(0).reason());
        }
    }

    @Test
    void migratesToV19AndBackfillsFailureReason() throws Exception {
        String failed;
        String healthy;
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            failed = store.openSession("orders", "client", "listener", "target");
            store.recordLifecycle(failed, "TARGET_CONNECT_FAILED", Map.of("error", "refused"));
            store.recordLifecycle(failed, "CLIENT_ERROR", Map.of("error", "reset"));
            store.closeSession(failed, "CLOSED");
            healthy = closedSession(store, "orders");
        }
        // Pretend the database predates v19: the column exists but was never filled.
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
             Statement statement = connection.createStatement()) {
            statement.execute("update sessions set failure_reason = null");
            statement.execute("pragma user_version = 18");
        }
        try (SessionStore ignored = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            // opening the store runs migration v19
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
             Statement statement = connection.createStatement()) {
            try (ResultSet version = statement.executeQuery("pragma user_version")) {
                assertEquals(20, version.getInt(1));
            }
            try (ResultSet rows = statement.executeQuery(
                    "select session_id, failure_reason from sessions order by session_id")) {
                Map<String, String> reasons = new java.util.HashMap<>();
                while (rows.next()) {
                    reasons.put(rows.getString(1), rows.getString(2));
                }
                assertEquals("CONNECT", reasons.get(failed), "the first failure event wins");
                assertNull(reasons.get(healthy));
            }
        }
    }

    @Test
    void recordsFailureReasonOnOutboundTlsFailure() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("orders", "client", "listener", "target");
            store.recordLifecycle(sessionId, "TLS_OUTBOUND_FAILED", Map.of("error", "handshake"));
            store.recordLifecycle(sessionId, "TARGET_ERROR", Map.of("error", "closed"));
            store.closeSession(sessionId, "CLOSED");

            Map<String, Object> row = failedRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, null, null, null, null, false)).getFirst();
            assertEquals(sessionId, row.get("sessionId"));
            assertEquals(FailureReason.TLS_OUTBOUND.name(), row.get("failureReason"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void marksFailureWhenTlsHandshakeDetailsCarryAnError() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("orders", "client", "listener", "target");
            store.recordTls(sessionId, false, TlsHandshakeDetails.failed(
                    "api.example.com", 12L, new javax.net.ssl.SSLHandshakeException("PKIX path building failed")));
            store.closeSession(sessionId, "CLOSED");

            Map<String, Object> outbound = (Map<String, Object>) store.sessionDetails(sessionId).get("outboundTls");
            assertEquals("PKIX path building failed", outbound.get("error"));
            assertEquals("api.example.com", outbound.get("sniHost"));
            Map<String, Object> row = failedRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, null, null, null, null, false)).getFirst();
            assertEquals(FailureReason.TLS_OUTBOUND.name(), row.get("failureReason"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void readsLegacyTlsJsonWithoutNewFields() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("orders", "client", "listener", "target");
            // The shape stored before handshake details existed.
            store.recordTls(sessionId, true, Map.of(
                    "protocol", "TLSv1.3",
                    "cipherSuite", "TLS_AES_128_GCM_SHA256",
                    "peerCertificates", 0,
                    "handshake", "SslHandshakeCompletionEvent(SUCCESS)"));

            Map<String, Object> stored = (Map<String, Object>) store.sessionDetails(sessionId).get("inboundTls");
            TlsHandshakeDetails details = TlsHandshakeDetails.fromMap(stored);
            assertEquals("TLSv1.3", details.protocol());
            assertEquals("TLS_AES_128_GCM_SHA256", details.cipherSuite());
            assertNull(details.alpn());
            assertNull(details.sniHost());
            assertNull(details.handshakeMs());
            assertNull(details.peerVerified());
            assertTrue(details.certificates().isEmpty());
            assertFalse(details.failed());
        }
    }

    @Test
    void listsFailedSessionsWithoutExchanges() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String healthy = closedSession(store, "orders");
            String failed = store.openSession("orders", "client", "listener", "target");
            store.recordLifecycle(failed, "TARGET_CONNECT_FAILED", Map.of("error", "refused"));
            store.closeSession(failed, "CLOSED");
            String quiet = store.openSession("orders", "client", "listener", "target");
            store.closeSession(quiet, "CLOSED");

            List<Map<String, Object>> rows = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, null, null, null, null, false));

            assertEquals(2, rows.size(), "a closed connection without traffic or failure stays out of the list");
            Map<String, Object> failedRow = rows.stream().filter(row -> failed.equals(row.get("sessionId"))).findFirst().orElseThrow();
            assertNull(failedRow.get("exchangeIndex"));
            assertEquals("CONNECT", failedRow.get("failureReason"));
            assertNotNull(failedRow.get("durationMs"));
            Map<String, Object> healthyRow = rows.stream().filter(row -> healthy.equals(row.get("sessionId"))).findFirst().orElseThrow();
            assertEquals(0, healthyRow.get("exchangeIndex"));
            assertNull(healthyRow.get("failureReason"));
        }
    }

    @Test
    void filtersRequestsByFailed() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            closedSession(store, "orders");
            String resetAfterResponse = closedSession(store, "orders");
            store.recordLifecycle(resetAfterResponse, "CLIENT_ERROR", Map.of("error", "reset"));
            String failed = store.openSession("orders", "client", "listener", "target");
            store.recordLifecycle(failed, "TARGET_CONNECT_FAILED", Map.of("error", "refused"));
            store.closeSession(failed, "CLOSED");

            List<Map<String, Object>> rows = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, null, null, null, null, true));

            assertEquals(1, rows.size(), "a reset after a full response is not a failed request");
            assertEquals(failed, rows.getFirst().get("sessionId"));
        }
    }

    @Test
    void searchMatchesTargetHost() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String payments = store.openSession("orders", "client", "listener", "payments.internal:443");
            store.recordPayload(payments, Direction.CLIENT_TO_TARGET,
                    "GET /charge HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.closeSession(payments, "CLOSED");
            closedSession(store, "orders");

            List<Map<String, Object>> rows = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, null, "payments.internal"));

            assertEquals(1, rows.size());
            assertEquals(payments, rows.getFirst().get("sessionId"));
        }
    }

    @Test
    void filtersRequestsByStatusClass() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String ok = sessionWithResponse(store, "api.internal:443", "200 OK");
            String badGateway = sessionWithResponse(store, "api.internal:443", "502 Bad Gateway");
            String unavailable = sessionWithResponse(store, "cdn.internal:443", "503 Service Unavailable");

            List<String> serverErrors = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, "5xx", null, null, null, null, false))
                    .stream().map(row -> row.get("sessionId").toString()).toList();
            assertEquals(java.util.Set.of(badGateway, unavailable), java.util.Set.copyOf(serverErrors));

            List<Map<String, Object>> exact = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, "200", null, null, null, null, false));
            assertEquals(List.of(ok), exact.stream().map(row -> row.get("sessionId")).toList());

            List<Map<String, Object>> apiServerErrors = requestRows(store.listRequestRowsPaginated(
                    "orders", 50, null, null, "5XX", "api.internal", null, null, null, false));
            assertEquals(List.of(badGateway), apiServerErrors.stream().map(row -> row.get("sessionId")).toList(),
                    "the host filter narrows by target address and the class is case-insensitive");
        }
    }

    private static String sessionWithResponse(SessionStore store, String target, String statusLine) {
        String sessionId = store.openSession("orders", "client", "listener", target);
        store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                "GET / HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                ("HTTP/1.1 " + statusLine + "\r\nContent-Length: 0\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        store.closeSession(sessionId, "CLOSED");
        return sessionId;
    }

    @Test
    void countsFailedInFacets() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            closedSession(store, "orders");
            String failed = store.openSession("orders", "client", "listener", "target");
            store.recordLifecycle(failed, "TLS_INBOUND_FAILED", Map.of("error", "bad cert"));
            store.closeSession(failed, "CLOSED");
            String elsewhere = store.openSession("billing", "client", "listener", "target");
            store.recordLifecycle(elsewhere, "TARGET_CONNECT_FAILED", Map.of("error", "refused"));

            Map<String, Object> facets = store.requestFacets("orders");
            assertEquals(1L, facets.get("failedCount"));
            assertEquals(2L, facets.get("totalRequests"), "failed connections count as rows");
            assertEquals(2L, store.requestFacets(null).get("failedCount"));
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> requestRows(Map<String, Object> page) {
        return (List<Map<String, Object>>) page.get("requests");
    }

    private static List<Map<String, Object>> failedRows(Map<String, Object> page) {
        return requestRows(page).stream().filter(row -> row.get("failureReason") != null).toList();
    }

    @Test
    @SuppressWarnings("unchecked")
    void migratesToV20() throws Exception {
        String sessionId;
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            sessionId = closedSession(store);
        }
        // Pretend the database predates v20: no connection timing column yet.
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
             Statement statement = connection.createStatement()) {
            statement.execute("alter table sessions drop column connection_timing_json");
            statement.execute("pragma user_version = 19");
        }
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            Map<String, Object> timing = (Map<String, Object>) store.sessionDetails(sessionId).get("connectionTiming");
            assertTrue(timing.isEmpty(), "sessions captured before v20 have no timing");
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
             Statement statement = connection.createStatement();
             ResultSet version = statement.executeQuery("pragma user_version")) {
            assertEquals(20, version.getInt(1));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void storesAndReadsConnectionTiming() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("orders", "client", "listener", "target");
            store.recordConnectionTiming(sessionId, ConnectionTiming.connected(3L, 12L));
            store.recordConnectionTiming(sessionId, ConnectionTiming.tlsHandshake(40L));

            Map<String, Object> stored = (Map<String, Object>) store.sessionDetails(sessionId).get("connectionTiming");
            assertEquals(new ConnectionTiming(3L, 12L, 40L), ConnectionTiming.fromMap(stored));

            String ipTarget = store.openSession("orders", "client", "listener", "target");
            store.recordConnectionTiming(ipTarget, ConnectionTiming.connected(null, 5L));
            Map<String, Object> ipTiming = (Map<String, Object>) store.sessionDetails(ipTarget).get("connectionTiming");
            assertEquals(Map.of("connectMs", 5), ipTiming, "phases that did not happen are left out");
        }
    }

    @Test
    void migratesSchemaToVersion20() throws Exception {
        try (SessionStore ignored = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            // opening the store runs the migrations
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + tempDir.resolve("sessions.db"));
             Statement statement = connection.createStatement()) {
            try (ResultSet version = statement.executeQuery("pragma user_version")) {
                assertEquals(20, version.getInt(1));
            }
            boolean hasColumn = false;
            try (ResultSet columns = statement.executeQuery("pragma table_info(sessions)")) {
                while (columns.next()) {
                    hasColumn |= "capture_truncated".equals(columns.getString("name"));
                }
            }
            assertTrue(hasColumn, "sessions.capture_truncated column");
            try (ResultSet table = statement.executeQuery(
                    "select count(*) from sqlite_master where type = 'table' and name = 'websocket_frames'")) {
                assertEquals(1, table.getInt(1), "websocket_frames table");
            }
            try (ResultSet index = statement.executeQuery(
                    "select count(*) from sqlite_master where type = 'index' and name = 'idx_websocket_frames_session_seq'")) {
                assertEquals(1, index.getInt(1), "websocket_frames (session_id, seq) index");
            }
            java.util.Set<String> frameColumns = new java.util.HashSet<>();
            try (ResultSet columns = statement.executeQuery("pragma table_info(websocket_frames)")) {
                while (columns.next()) {
                    frameColumns.add(columns.getString("name"));
                }
            }
            assertTrue(frameColumns.containsAll(List.of("compressed", "payload_length", "message_opcode", "message", "message_length")),
                    frameColumns.toString());
        }
    }

    @Test
    void storesAndListsWebSocketFramesInOrder() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            CopyOnWriteArrayList<SessionChangeEvent> changes = new CopyOnWriteArrayList<>();
            store.addChangeListener(changes::add);
            java.time.Instant now = java.time.Instant.parse("2026-12-18T10:00:00Z");

            StoredWebSocketFrame first = store.recordWebSocketFrame(sessionId, new WebSocketFrame(
                    Direction.CLIENT_TO_TARGET, WebSocketFrame.OPCODE_TEXT, true, 5, "hello".getBytes(StandardCharsets.UTF_8), now));
            store.recordWebSocketFrame(sessionId, new WebSocketFrame(
                    Direction.TARGET_TO_CLIENT, WebSocketFrame.OPCODE_BINARY, true, 2, new byte[]{1, 2}, now.plusMillis(5)));

            assertEquals(1, first.seq());
            List<StoredWebSocketFrame> frames = store.listWebSocketFrames(sessionId, 10, null);
            assertEquals(List.of(1L, 2L), frames.stream().map(StoredWebSocketFrame::seq).toList());
            assertEquals("hello", new String(frames.get(0).frame().payload(), StandardCharsets.UTF_8));
            assertEquals(Direction.TARGET_TO_CLIENT, frames.get(1).frame().direction());
            assertEquals(now.plusMillis(5), frames.get(1).frame().timestamp());
            assertEquals(List.of(2L), store.listWebSocketFrames(sessionId, 10, 1L).stream().map(StoredWebSocketFrame::seq).toList());
            assertEquals(1, store.listWebSocketFrames(sessionId, 1, null).size());
            assertEquals(List.of("1", "2"), changes.stream()
                    .filter(change -> "ws-frame".equals(change.type())).map(SessionChangeEvent::reason).toList());
        }
    }

    @Test
    void storesCompressedFlagReassembledMessageAndOriginalSizes() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            store.configureCaptureLimit(8L);
            String sessionId = store.openSession("default", "client", "listener", "target");
            store.recordWebSocketFrame(sessionId, new WebSocketFrame(Direction.TARGET_TO_CLIENT, WebSocketFrame.OPCODE_CONTINUATION,
                    true, 3, "def".getBytes(StandardCharsets.UTF_8), java.time.Instant.now(), true,
                    new WebSocketFrame.WebSocketMessage(WebSocketFrame.OPCODE_TEXT, "abcdefghij".getBytes(StandardCharsets.UTF_8))));

            StoredWebSocketFrame stored = store.listWebSocketFrames(sessionId, 10, null).get(0);
            assertTrue(stored.frame().compressed());
            assertEquals(3, stored.payloadBytes());
            assertEquals(WebSocketFrame.OPCODE_TEXT, stored.frame().message().opcode());
            assertEquals("abcde", new String(stored.frame().message().payload(), StandardCharsets.UTF_8));
            assertEquals(10, stored.messageBytes());
            assertEquals(true, store.sessionDetails(sessionId).get("captureTruncated"));
        }
    }

    @Test
    void flagsSessionAsWebSocketAfterUpgrade() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            assertEquals(false, store.sessionDetails(sessionId).get("websocket"));

            store.recordLifecycle(sessionId, SessionStore.WEBSOCKET_UPGRADED_EVENT, Map.of());

            assertEquals(true, store.sessionDetails(sessionId).get("websocket"));
            assertEquals(true, store.listSessions().get(0).get("websocket"));
        }
    }

    @Test
    void marksSessionCaptureAsTruncated() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            store.configureCaptureLimit(10L);
            String sessionId = store.openSession("default", "client", "listener", "target");

            assertNotNull(store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, "123456".getBytes(), null, Map.of()));
            SessionEvent partial = store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, "abcdefgh".getBytes(), null, Map.of());
            assertNull(store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, "dropped".getBytes(), null, Map.of()));

            assertEquals(4, partial.size());
            assertEquals(8, partial.details().get("truncatedFromBytes"));
            Map<String, Object> details = store.sessionDetails(sessionId);
            assertEquals(true, details.get("captureTruncated"));
            @SuppressWarnings("unchecked")
            List<SessionEvent> events = (List<SessionEvent>) details.get("events");
            List<SessionEvent> truncationEvents = events.stream()
                    .filter(event -> "CAPTURE_TRUNCATED".equals(event.type())).toList();
            assertEquals(1, truncationEvents.size());
            assertEquals(10L, ((Number) truncationEvents.getFirst().details().get("limitBytes")).longValue());
        }
    }

    @Test
    void storesInterceptedPayloadsInFullBeyondCaptureLimit() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            store.configureCaptureLimit(4L);
            String sessionId = store.openSession("default", "client", "listener", "target");

            SessionEvent held = store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, "GET / HTTP/1.1".getBytes(), "p-1", Map.of());

            assertEquals(14, held.size());
            assertEquals(false, store.sessionDetails(sessionId).get("captureTruncated"));
        }
    }

    @Test
    void storesEverythingWhenCaptureIsUnlimited() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            byte[] payload = new byte[64 * 1024];

            assertEquals(payload.length, store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, payload, null, Map.of()).size());
            assertEquals(false, store.sessionDetails(sessionId).get("captureTruncated"));
        }
    }

    @Test
    void exportThenImportRoundTripsPayloadBytes() throws Exception {
        byte[] binary = new byte[256];
        for (int index = 0; index < binary.length; index++) {
            binary[index] = (byte) index;
        }
        com.fasterxml.jackson.databind.ObjectMapper mapper = JsonSupport.objectMapper();
        String json;
        String originalId;
        try (SessionStore source = new SessionStore(tempDir.resolve("source"), mapper)) {
            source.insertRoute(testRoute("route-a", false));
            originalId = closedSession(source);
            String rawId = source.openSession("route-a", "client", "listener", "target");
            source.recordPayload(rawId, Direction.CLIENT_TO_TARGET, binary, null, Map.of());
            source.closeSession(rawId, "CLIENT_CLOSED");

            ExportBundle bundle = source.exportSessions(null, null, null);
            assertEquals(ExportBundle.FORMAT, bundle.format());
            assertEquals(2, bundle.sessions().size());
            json = mapper.writeValueAsString(bundle);
        }

        try (SessionStore target = new SessionStore(tempDir.resolve("target"), mapper)) {
            target.insertRoute(testRoute("route-a", false));
            ImportResult result = target.importSessions(mapper.readValue(json, ExportBundle.class));
            assertEquals(new ImportResult(2, 0), result);

            List<Map<String, Object>> sessions = target.listSessions();
            Map<String, Object> raw = sessions.stream()
                    .filter(session -> "route-a".equals(session.get("routeId"))).findFirst().orElseThrow();
            Map<String, Object> http = sessions.stream()
                    .filter(session -> SessionStore.IMPORTED_ROUTE_ID.equals(session.get("routeId"))).findFirst().orElseThrow();
            assertEquals("CLIENT_CLOSED", raw.get("status"));

            List<SessionStore.PayloadChunk> rawChunks = target.payloadChunks((String) raw.get("sessionId"));
            assertEquals(1, rawChunks.size());
            assertTrue(java.util.Arrays.equals(binary, rawChunks.getFirst().bytes()));

            List<SessionStore.PayloadChunk> httpChunks = target.payloadChunks((String) http.get("sessionId"));
            assertEquals("GET / HTTP/1.1\r\nHost: a\r\n\r\n", new String(httpChunks.get(0).bytes(), StandardCharsets.ISO_8859_1));
            assertEquals("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n", new String(httpChunks.get(1).bytes(), StandardCharsets.ISO_8859_1));
            assertFalse(originalId.equals(http.get("sessionId")));
            // Exchange summaries are rebuilt from the imported payloads.
            assertTrue(target.listRequestRows().stream()
                    .anyMatch(row -> http.get("sessionId").equals(row.get("sessionId"))));
        }
    }

    @Test
    void importAssignsNewSessionIds() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String originalId = closedSession(store);
            ExportBundle bundle = store.exportSessions(null, null, null);

            assertEquals(new ImportResult(1, 0), store.importSessions(bundle));
            assertEquals(new ImportResult(1, 0), store.importSessions(bundle));

            List<String> ids = store.listSessions().stream().map(session -> (String) session.get("sessionId")).toList();
            assertEquals(3, ids.size());
            assertEquals(3, new java.util.HashSet<>(ids).size());
            assertTrue(ids.contains(originalId));
        }
    }

    @Test
    void importRejectsUnknownFormatVersion() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            ExportBundle unknown = new ExportBundle("tcpmon-export/v2", java.time.Instant.now(), List.of());
            IllegalArgumentException error = org.junit.jupiter.api.Assertions.assertThrows(
                    IllegalArgumentException.class, () -> store.importSessions(unknown));
            assertTrue(error.getMessage().contains("tcpmon-export/v2"), error.getMessage());

            // A malformed session inside a valid bundle is skipped and leaves nothing behind.
            ExportBundle.ExportedEvent badPayload = new ExportBundle.ExportedEvent(
                    "e-1", "PAYLOAD", java.time.Instant.now(), Direction.CLIENT_TO_TARGET, 3, null, Map.of(), "not base64!");
            ExportBundle mixed = new ExportBundle(ExportBundle.FORMAT, java.time.Instant.now(), List.of(
                    new ExportBundle.ExportedSession(null, List.of()),
                    new ExportBundle.ExportedSession(new ExportBundle.SessionInfo("s-x", "default", java.time.Instant.now(),
                            null, "CLOSED", null, null, null, Map.of(), Map.of(), null, false), List.of(badPayload))));
            assertEquals(new ImportResult(0, 2), store.importSessions(mixed));
            assertTrue(store.listSessions().isEmpty());
        }
    }

    private static String closedSession(SessionStore store) {
        return closedSession(store, "default");
    }

    private static String closedSession(SessionStore store, String routeId) {
        String sessionId = store.openSession(routeId, "client", "listener", "target");
        store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                "GET / HTTP/1.1\r\nHost: a\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        store.closeSession(sessionId, "CLOSED");
        return sessionId;
    }

    @Test
    void releasesPendingPayloadWithEditedContent() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            AtomicReference<byte[]> forwarded = new AtomicReference<>();

            PendingPayload pending = store.addPending(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    "original".getBytes(StandardCharsets.UTF_8),
                    forwarded::set);

            boolean released = store.releasePending(pending.pendingId(), "edited".getBytes(StandardCharsets.UTF_8));

            assertTrue(released);
            assertEquals("edited", new String(forwarded.get(), StandardCharsets.UTF_8));
            assertTrue(((java.util.List<?>) store.sessionDetails(sessionId).get("pendingPayloads")).isEmpty());
        }
    }

    @Test
    void dropsPendingPayloadAndInvokesDropCallback() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            AtomicReference<byte[]> forwarded = new AtomicReference<>();
            java.util.concurrent.atomic.AtomicBoolean dropped = new java.util.concurrent.atomic.AtomicBoolean();

            PendingPayload pending = store.addPending(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    "original".getBytes(StandardCharsets.UTF_8),
                    forwarded::set,
                    () -> dropped.set(true));

            assertTrue(store.dropPending(pending.pendingId()));
            assertTrue(dropped.get());
            assertNull(forwarded.get());
            assertTrue(((java.util.List<?>) store.sessionDetails(sessionId).get("pendingPayloads")).isEmpty());
            assertFalse(store.releasePending(pending.pendingId(), null));
        }
    }

    @Test
    void dropPendingReturnsFalseForUnknownId() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            assertFalse(store.dropPending("p-unknown"));
        }
    }

    @Test
    void persistsRouteInterceptEnabledAcrossRestart() throws Exception {
        Path storeDir = tempDir.resolve("route-intercept");
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            store.insertRoute(testRoute("route-a", true));
        }
        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            assertTrue(reloaded.loadRoutes().getFirst().interceptEnabled());
            reloaded.updateRoute(testRoute("route-a", false));
        }
        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            assertFalse(reloaded.loadRoutes().getFirst().interceptEnabled());
        }
    }

    @Test
    void migratesToVersion13AddingInterceptEnabled() throws Exception {
        Path storeDir = tempDir.resolve("v12-schema");
        Path dbPath = storeDir.resolve("sessions.db");
        try (SessionStore ignored = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            // creates the current schema
        }
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement statement = connection.createStatement()) {
            statement.execute("alter table routes drop column intercept_enabled");
            statement.execute("pragma user_version = 12");
            statement.execute("insert into routes (id, listener_port, target_host, target_port) values ('legacy', 9000, 'backend', 443)");
        }

        try (SessionStore migrated = new SessionStore(storeDir, JsonSupport.objectMapper());
             var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement statement = connection.createStatement()) {
            try (ResultSet version = statement.executeQuery("pragma user_version")) {
                assertTrue(version.next());
                assertEquals(20, version.getInt(1));
            }
            RouteConfig legacy = migrated.loadRoutes().getFirst();
            assertEquals("legacy", legacy.id());
            assertFalse(legacy.interceptEnabled());
        }
    }

    private static RouteConfig testRoute(String id, boolean interceptEnabled) {
        return new RouteConfig(
                id,
                new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new TargetConfig("backend", 443, TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of()),
                0, 0, null, null, List.of(), interceptEnabled);
    }

    @Test
    void reloadsPersistedSessionsAcrossStoreRestart() throws Exception {
        Path storeDir = tempDir.resolve("sqlite-sessions");
        String sessionId;
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            sessionId = store.openSession("route-a", "client-a", "listener-a", "target-a");
            store.recordLifecycle(sessionId, "CLIENT_CONNECTED", Map.of("source", "test"));
            store.recordPayload(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    "GET /health HTTP/1.1\r\n\r\n".getBytes(StandardCharsets.UTF_8),
                    null,
                    Map.of("intercepted", false));
            store.closeSession(sessionId, "CLOSED");
        }

        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            assertEquals(1, reloaded.listSessions().size());
            Map<String, Object> summary = reloaded.listSessions().getFirst();
            assertEquals("route-a", summary.get("routeId"));
            assertEquals("listener-a", summary.get("listenerAddress"));

            Map<String, Object> details = reloaded.sessionDetails(sessionId);
            assertNotNull(details);
            assertEquals("CLOSED", details.get("status"));
            var events = (java.util.List<?>) details.get("events");
            assertEquals(2, events.size());
            SessionEvent payloadEvent = (SessionEvent) events.get(1);
            assertEquals(
                    "GET /health HTTP/1.1\r\n\r\n",
                    new String(Base64.getDecoder().decode(payloadEvent.details().get("base64").toString()), StandardCharsets.UTF_8));
        }
    }

    @Test
    void publishesSessionChangeEventsForLifecycleOperations() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("publisher-sessions"), JsonSupport.objectMapper())) {
            List<SessionChangeEvent> changes = new CopyOnWriteArrayList<>();
            store.addChangeListener(changes::add);

            String sessionId = store.openSession("route-a", "client-a", "listener-a", "target-a");
            store.recordLifecycle(sessionId, "CLIENT_CONNECTED", Map.of("source", "test"));
            store.recordPayload(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    "GET /health HTTP/1.1\r\n\r\n".getBytes(StandardCharsets.UTF_8),
                    null,
                    Map.of("intercepted", false));
            store.closeSession(sessionId, "CLOSED");

            assertEquals(List.of(
                    "session-created",
                    "session-updated",
                    "session-updated",
                    "session-closed"),
                    changes.stream().map(SessionChangeEvent::type).toList());
            assertTrue(changes.stream().allMatch(change -> sessionId.equals(change.sessionId())));
            assertTrue(changes.stream().allMatch(change -> "route-a".equals(change.routeId())));
        }
    }

    @Test
    void persistsExchangeSummariesForCapturedHttpRequests() throws Exception {
        Path storeDir = tempDir.resolve("exchange-summaries");
        String sessionId;
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            sessionId = store.openSession("route-a", "client-a", "listener-a", "target-a");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, (
                    "GET /one HTTP/1.1\r\nHost: example.com\r\n\r\n" +
                    "POST /two?x=1 HTTP/1.1\r\nHost: example.com\r\nContent-Length: 0\r\n\r\n"
            ).getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, (
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK" +
                    "HTTP/1.1 201 Created\r\nContent-Length: 3\r\n\r\nYES"
            ).getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        }

        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            List<Map<String, Object>> rows = reloaded.listRequestRows();

            assertEquals(2, rows.size());
            assertEquals("/one", rows.get(0).get("requestPath"));
            assertEquals("GET", rows.get(0).get("requestMethod"));
            assertEquals("200", rows.get(0).get("responseStatusCode"));
            assertEquals("/two", rows.get(1).get("requestPath"));
            assertEquals("POST", rows.get(1).get("requestMethod"));
            assertEquals("201", rows.get(1).get("responseStatusCode"));
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement statement = connection.createStatement();
             ResultSet count = statement.executeQuery("select count(*) from session_exchanges where session_id = '" + sessionId + "'")) {
            assertTrue(count.next());
            assertEquals(2, count.getInt(1));
        }
    }

    @Test
    void backfillsMissingExchangeSummariesFromStoredPayloadEvents() throws Exception {
        Path storeDir = tempDir.resolve("exchange-backfill");
        String sessionId;
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            sessionId = store.openSession("route-a", "client-a", "listener-a", "target-a");
            store.recordPayload(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    "GET /legacy HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1),
                    null,
                    Map.of());
            store.recordPayload(
                    sessionId,
                    Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1),
                    null,
                    Map.of());
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement statement = connection.createStatement()) {
            statement.executeUpdate("delete from session_exchanges where session_id = '" + sessionId + "'");
        }

        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            List<Map<String, Object>> rows = reloaded.listRequestRows();

            assertEquals(1, rows.size());
            assertEquals("/legacy", rows.getFirst().get("requestPath"));
            assertEquals("204", rows.getFirst().get("responseStatusCode"));
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement statement = connection.createStatement();
             ResultSet count = statement.executeQuery("select count(*) from session_exchanges where session_id = '" + sessionId + "'")) {
            assertTrue(count.next());
            assertEquals(1, count.getInt(1));
        }
    }

    @Test
    void listRequestRowsPaginatedRespectsLimitAndReturnsCursor() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("paginate-test"), JsonSupport.objectMapper())) {
            for (int i = 0; i < 5; i++) {
                String sid = store.openSession("route-p", "client", "listener", "target");
                store.recordPayload(sid, Direction.CLIENT_TO_TARGET,
                        ("GET /item" + i + " HTTP/1.1\r\nHost: example.com\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1),
                        null, Map.of());
                store.recordPayload(sid, Direction.TARGET_TO_CLIENT,
                        "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1),
                        null, Map.of());
                store.closeSession(sid, "CLOSED");
            }

            Map<String, Object> page1 = store.listRequestRowsPaginated("route-p", 3, null, null, null, null);
            List<?> rows1 = (List<?>) page1.get("requests");
            assertEquals(3, rows1.size());
            assertTrue((Boolean) page1.get("hasMore"));
            assertNotNull(page1.get("nextCursor"));

            String cursor = (String) page1.get("nextCursor");
            Map<String, Object> page2 = store.listRequestRowsPaginated("route-p", 3, cursor, null, null, null);
            List<?> rows2 = (List<?>) page2.get("requests");
            assertEquals(2, rows2.size());
            assertFalse((Boolean) page2.get("hasMore"));
            assertNull(page2.get("nextCursor"));
        }
    }

    @Test
    void listRequestRowsPaginatedFiltersCorrectly() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("filter-test"), JsonSupport.objectMapper())) {
            String s1 = store.openSession("route-f", "c", "l", "t");
            store.recordPayload(s1, Direction.CLIENT_TO_TARGET,
                    "GET /alpha HTTP/1.1\r\nHost: h\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(s1, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());

            String s2 = store.openSession("route-f", "c", "l", "t");
            store.recordPayload(s2, Direction.CLIENT_TO_TARGET,
                    "POST /beta HTTP/1.1\r\nHost: h\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(s2, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());

            Map<String, Object> byMethod = store.listRequestRowsPaginated("route-f", 10, null, "POST", null, null);
            assertEquals(1, ((List<?>) byMethod.get("requests")).size());

            Map<String, Object> byStatus = store.listRequestRowsPaginated("route-f", 10, null, null, "404", null);
            assertEquals(1, ((List<?>) byStatus.get("requests")).size());

            Map<String, Object> bySearch = store.listRequestRowsPaginated("route-f", 10, null, null, null, "alpha");
            assertEquals(1, ((List<?>) bySearch.get("requests")).size());

            Map<String, Object> noMatch = store.listRequestRowsPaginated("route-f", 10, null, null, null, "zzz");
            assertEquals(0, ((List<?>) noMatch.get("requests")).size());
        }
    }

    @Test
    void requestFacetsReturnsCorrectMethodsAndStatusCodes() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("facets-test"), JsonSupport.objectMapper())) {
            String s1 = store.openSession("route-x", "c", "l", "t");
            store.recordPayload(s1, Direction.CLIENT_TO_TARGET,
                    "GET /a HTTP/1.1\r\nHost: h\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(s1, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());

            String s2 = store.openSession("route-x", "c", "l", "t");
            store.recordPayload(s2, Direction.CLIENT_TO_TARGET,
                    "POST /b HTTP/1.1\r\nHost: h\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(s2, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 500 Error\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());

            Map<String, Object> facets = store.requestFacets("route-x");
            List<?> methods = (List<?>) facets.get("methods");
            List<?> statusCodes = (List<?>) facets.get("statusCodes");
            assertTrue(methods.contains("GET"));
            assertTrue(methods.contains("POST"));
            assertTrue(statusCodes.contains("200"));
            assertTrue(statusCodes.contains("500"));
            assertEquals(2L, facets.get("totalRequests"));
        }
    }

    @Test
    void filtersRequestRowsByTimeRange() throws Exception {
        Path dir = tempDir.resolve("time-range");
        try (SessionStore store = new SessionStore(dir, JsonSupport.objectMapper())) {
            String early = timedExchange(store, dir, "route-t", "GET /early", "200", "2026-01-01T10:00:00Z");
            String second = timedExchange(store, dir, "route-t", "GET /second", "200", "2026-01-01T10:00:01Z");
            String subSecond = timedExchange(store, dir, "route-t", "GET /sub-second", "200", "2026-01-01T10:00:01.500Z");

            // As text, "...:01Z" sorts after "...:01.2Z"; the range must compare instants instead.
            assertEquals(List.of(subSecond), requestSessionIds(store.listRequestRowsPaginated(
                    "route-t", 10, null, null, null, null, java.time.Instant.parse("2026-01-01T10:00:01.200Z"), null)));
            assertEquals(List.of(second, early), requestSessionIds(store.listRequestRowsPaginated(
                    "route-t", 10, null, null, null, null, null, java.time.Instant.parse("2026-01-01T10:00:01Z"))));
            assertEquals(List.of(second), requestSessionIds(store.listRequestRowsPaginated(
                    "route-t", 10, null, null, null, null,
                    java.time.Instant.parse("2026-01-01T10:00:00.500Z"), java.time.Instant.parse("2026-01-01T10:00:01.100Z"))));
            assertEquals(3, requestSessionIds(store.listRequestRowsPaginated("route-t", 10, null, null, null, null, null, null)).size());

            // The cursor keeps the time range: page through the two rows up to 10:00:01Z.
            java.time.Instant upTo = java.time.Instant.parse("2026-01-01T10:00:01Z");
            Map<String, Object> page1 = store.listRequestRowsPaginated("route-t", 1, null, null, null, null, null, upTo);
            assertEquals(List.of(second), requestSessionIds(page1));
            Map<String, Object> page2 = store.listRequestRowsPaginated(
                    "route-t", 1, (String) page1.get("nextCursor"), null, null, null, null, upTo);
            assertEquals(List.of(early), requestSessionIds(page2));
            assertEquals(false, page2.get("hasMore"));
        }
    }

    @Test
    void facetsRespectTimeRange() throws Exception {
        Path dir = tempDir.resolve("facets-range");
        try (SessionStore store = new SessionStore(dir, JsonSupport.objectMapper())) {
            timedExchange(store, dir, "route-r", "GET /old", "500", "2026-01-01T09:00:00Z");
            timedExchange(store, dir, "route-r", "POST /new", "201", "2026-01-01T10:00:00Z");

            Map<String, Object> recent = store.requestFacets("route-r", java.time.Instant.parse("2026-01-01T09:30:00Z"), null);
            assertEquals(List.of("POST"), recent.get("methods"));
            assertEquals(List.of("201"), recent.get("statusCodes"));
            assertEquals(1L, recent.get("totalRequests"));
            assertEquals(0L, recent.get("errorCount"));

            Map<String, Object> older = store.requestFacets("route-r", null, java.time.Instant.parse("2026-01-01T09:30:00Z"));
            assertEquals(List.of("GET"), older.get("methods"));
            assertEquals(1L, older.get("errorCount"));

            assertEquals(2L, store.requestFacets("route-r").get("totalRequests"));
        }
    }

    /** Records one request/response exchange and pins its start time, which the store otherwise takes from the clock. */
    private static String timedExchange(SessionStore store, Path dir, String routeId, String requestLine, String status,
                                        String startedAt) throws Exception {
        String sessionId = store.openSession(routeId, "c", "l", "t");
        store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                (requestLine + " HTTP/1.1\r\nHost: h\r\nContent-Length: 0\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                ("HTTP/1.1 " + status + " X\r\nContent-Length: 0\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dir.resolve("sessions.db"));
             var statement = connection.prepareStatement("update session_exchanges set started_at = ? where session_id = ?")) {
            statement.setString(1, startedAt);
            statement.setString(2, sessionId);
            assertEquals(1, statement.executeUpdate());
        }
        return sessionId;
    }

    private static List<Object> requestSessionIds(Map<String, Object> page) {
        return ((List<?>) page.get("requests")).stream().map(row -> ((Map<?, ?>) row).get("sessionId")).map(Object.class::cast).toList();
    }

    @Test
    void listSessionsOmitsBodyDataFromSummaryRows() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("no-body-test"), JsonSupport.objectMapper())) {
            String sid = store.openSession("route-b", "c", "l", "t");
            store.recordPayload(sid, Direction.CLIENT_TO_TARGET,
                    "GET /check HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1),
                    null, Map.of());
            store.recordPayload(sid, Direction.TARGET_TO_CLIENT,
                    ("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello").getBytes(StandardCharsets.ISO_8859_1),
                    null, Map.of());

            List<Map<String, Object>> sessions = store.listSessions();
            assertEquals(1, sessions.size());
            Map<String, Object> summary = sessions.getFirst();
            assertFalse(summary.containsKey("base64"), "listSessions must not include raw payload base64");
            assertFalse(summary.containsKey("bodyText"), "listSessions must not include decoded body text");
        }
    }

    @Test
    void backfillRunsOnceAndDoesNotRepeatOnSubsequentLoads() throws Exception {
        Path storeDir = tempDir.resolve("backfill-once");
        String sessionId;
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            sessionId = store.openSession("route-c", "c", "l", "t");
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET,
                    "GET /old HTTP/1.1\r\nHost: h\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT,
                    "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1), null, Map.of());
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement statement = connection.createStatement()) {
            statement.executeUpdate("delete from session_exchanges where session_id = '" + sessionId + "'");
        }

        try (SessionStore reload1 = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            List<Map<String, Object>> rows = reload1.listSessions();
            assertEquals(1, rows.size());
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement statement = connection.createStatement();
             ResultSet count = statement.executeQuery("select count(*) from session_exchanges where session_id = '" + sessionId + "'")) {
            assertTrue(count.next());
            assertEquals(1, count.getInt(1), "backfill should have repopulated the exchange row");
        }

        try (SessionStore reload2 = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            List<Map<String, Object>> rows = reload2.listSessions();
            assertEquals(1, rows.size());
            assertNotNull(rows.getFirst().get("requestPath"), "requestPath should be present after backfill");
        }
    }

    @Test
    void migratesLegacySchemaAndSetsUserVersion() throws Exception {
        Path storeDir = tempDir.resolve("legacy-schema");
        Path dbPath = storeDir.resolve("sessions.db");
        java.nio.file.Files.createDirectories(storeDir);
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement statement = connection.createStatement()) {
            statement.execute("""
                    create table routes (
                        id text primary key,
                        listener_host text not null default '0.0.0.0',
                        listener_port integer not null,
                        listener_transport text not null default 'PLAIN',
                        listener_client_auth text not null default 'NONE',
                        target_host text not null,
                        target_port integer not null,
                        target_transport text not null default 'PLAIN',
                        target_sni_host text,
                        target_insecure_trust_all integer not null default 0,
                        target_verify_hostname integer not null default 1,
                        target_rewrite_host_header integer not null default 0
                    )
                    """);
            statement.execute("""
                    create table sessions (
                        session_id text primary key,
                        route_id text not null,
                        started_at text not null,
                        ended_at text,
                        status text not null,
                        client_address text,
                        listener_address text,
                        target_address text,
                        inbound_tls_json text not null default '{}',
                        outbound_tls_json text not null default '{}'
                    )
                    """);
            statement.execute("""
                    create table session_events (
                        session_id text not null,
                        event_id text not null,
                        type text not null,
                        timestamp text not null,
                        direction text,
                        size integer not null,
                        payload_path text,
                        preview_text text,
                        preview_hex text,
                        pending_id text,
                        details_json text not null,
                        payload_bytes blob,
                        primary key (session_id, event_id)
                    )
                    """);
        }

        try (SessionStore ignored = new SessionStore(storeDir, JsonSupport.objectMapper());
             var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement statement = connection.createStatement()) {
            try (ResultSet version = statement.executeQuery("pragma user_version")) {
                assertTrue(version.next());
                assertEquals(20, version.getInt(1));
            }
            try (ResultSet columns = statement.executeQuery("pragma table_info(routes)")) {
                List<String> names = new java.util.ArrayList<>();
                while (columns.next()) {
                    names.add(columns.getString("name"));
                }
                assertTrue(names.contains("listener_tls_cert"));
                assertTrue(names.contains("target_tls_truststore_password"));
                assertTrue(names.contains("listener_tls_protocols"));
                assertTrue(names.contains("listener_tls_ciphers"));
                assertTrue(names.contains("target_tls_protocols"));
                assertTrue(names.contains("target_tls_ciphers"));
                assertTrue(names.contains("listener_replay_tls_cert"));
                assertTrue(names.contains("listener_replay_tls_keystore_password"));
                assertTrue(names.contains("request_delay_ms"));
                assertTrue(names.contains("response_delay_ms"));
                assertTrue(names.contains("intercept_method"));
                assertTrue(names.contains("intercept_path_contains"));
                assertTrue(names.contains("intercept_enabled"));
                assertTrue(names.contains("mock_status_code"));
                assertTrue(names.contains("mock_headers"));
            }
            try (ResultSet columns = statement.executeQuery("pragma table_info(sessions)")) {
                List<String> names = new java.util.ArrayList<>();
                while (columns.next()) {
                    names.add(columns.getString("name"));
                }
                assertTrue(names.contains("notes"));
            }
            try (ResultSet exchangeTable = statement.executeQuery("""
                    select 1
                    from sqlite_master
                    where type = 'table'
                      and name = 'session_exchanges'
                    """)) {
                assertTrue(exchangeTable.next());
            }
            try (ResultSet columns = statement.executeQuery("pragma table_info(session_exchanges)")) {
                List<String> names = new java.util.ArrayList<>();
                while (columns.next()) {
                    names.add(columns.getString("name"));
                }
                assertTrue(names.contains("held_ms"));
            }
        }
    }

    @Test
    void excludesHoldTimeFromExchangeDuration() throws Exception {
        Path storeDir = tempDir.resolve("hold-duration");
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("api", "127.0.0.1:5000", "127.0.0.1:8080", "example.com:443");
            byte[] reqBytes = "GET /held HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(StandardCharsets.UTF_8);
            byte[] resBytes = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes(StandardCharsets.UTF_8);
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, reqBytes, "p-hold-1", Map.of());
            store.recordLifecycle(sessionId, "PENDING_RELEASED", Map.of("pendingId", "p-hold-1", "edited", false));
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, resBytes, null, Map.of());
            store.closeSession(sessionId, "CLOSED");
        }

        // Rewrite exact timestamps in SQLite and trigger a v14 rebuild via v13 user_version
        Path dbPath = storeDir.resolve("sessions.db");
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement st = connection.createStatement()) {
            st.execute("update session_events set timestamp = '2026-12-17T01:00:00.000Z' where type = 'PAYLOAD' and direction = 'CLIENT_TO_TARGET'");
            st.execute("update session_events set timestamp = '2026-12-17T01:00:15.600Z' where type = 'PENDING_RELEASED'");
            st.execute("update session_events set timestamp = '2026-12-17T01:00:15.720Z' where type = 'PAYLOAD' and direction = 'TARGET_TO_CLIENT'");
            st.execute("pragma user_version = 13");
        }

        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            List<Map<String, Object>> rows = store.listRequestRows();
            assertEquals(1, rows.size());
            assertEquals(120L, rows.getFirst().get("durationMs"));
            assertEquals(15600L, rows.getFirst().get("heldMs"));

            Map<String, Object> routeStats = store.listRouteStats().get("api");
            assertEquals(120L, routeStats.get("avgDurationMs"));
        }
    }

    @Test
    void recordsHeldMsForAReleasedRequest() throws Exception {
        Path storeDir = tempDir.resolve("released-hold");
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("api", "127.0.0.1:5000", "127.0.0.1:8080", "example.com:443");
            byte[] reqBytes = "POST /items HTTP/1.1\r\nHost: example.com\r\nContent-Length: 2\r\n\r\nhi".getBytes(StandardCharsets.UTF_8);
            var pending = store.addPending(sessionId, Direction.CLIENT_TO_TARGET, reqBytes, ignored -> { });
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, reqBytes, pending.pendingId(), Map.of());
            Thread.sleep(30);
            assertTrue(store.releasePending(pending.pendingId(), null));

            Object heldObj = null;
            long deadline = System.currentTimeMillis() + 2000;
            while (heldObj == null && System.currentTimeMillis() < deadline) {
                List<Map<String, Object>> rows = store.listRequestRows();
                if (!rows.isEmpty()) {
                    heldObj = rows.getFirst().get("heldMs");
                }
                if (heldObj == null) {
                    Thread.sleep(10);
                }
            }
            assertNotNull(heldObj);
            assertTrue(((Number) heldObj).longValue() >= 20L);
        }
    }

    @Test
    void migratesToVersion14AddingHeldMs() throws Exception {
        Path storeDir = tempDir.resolve("migrate-v14");
        String sessionId;
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            sessionId = store.openSession("api", "127.0.0.1:5000", "127.0.0.1:8080", "example.com:443");
            byte[] reqBytes = "GET /legacy-held HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(StandardCharsets.UTF_8);
            byte[] resBytes = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes(StandardCharsets.UTF_8);
            store.recordPayload(sessionId, Direction.CLIENT_TO_TARGET, reqBytes, "p-legacy-1", Map.of());
            store.recordLifecycle(sessionId, "PENDING_RELEASED", Map.of("pendingId", "p-legacy-1"));
            store.recordPayload(sessionId, Direction.TARGET_TO_CLIENT, resBytes, null, Map.of());
            store.closeSession(sessionId, "CLOSED");
        }

        // Simulate a v13 database without held_ms and with inflated duration_ms
        Path dbPath = storeDir.resolve("sessions.db");
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement st = connection.createStatement()) {
            st.execute("update session_events set timestamp = '2026-12-17T01:00:00.000Z' where type = 'PAYLOAD' and direction = 'CLIENT_TO_TARGET'");
            st.execute("update session_events set timestamp = '2026-12-17T01:00:05.000Z' where type = 'PENDING_RELEASED'");
            st.execute("update session_events set timestamp = '2026-12-17T01:00:05.080Z' where type = 'PAYLOAD' and direction = 'TARGET_TO_CLIENT'");
            st.execute("alter table session_exchanges drop column held_ms");
            st.execute("update session_exchanges set duration_ms = 5080 where session_id = '" + sessionId + "'");
            st.execute("pragma user_version = 13");
        }

        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
                 Statement st = connection.createStatement();
                 ResultSet version = st.executeQuery("pragma user_version")) {
                assertTrue(version.next());
                assertTrue(version.getInt(1) >= 14);
            }
            List<Map<String, Object>> rows = store.listRequestRows();
            assertEquals(1, rows.size());
            assertEquals(5000L, rows.getFirst().get("heldMs"));
            assertEquals(80L, rows.getFirst().get("durationMs"));
        }
    }

    @Test
    void routeStatsCountRequestsWithoutResponseAsErrors() throws Exception {
        Path storeDir = tempDir.resolve("route-stats-no-response");
        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            byte[] reqBytes = "GET /ok HTTP/1.1\r\nHost: example.com\r\n\r\n".getBytes(StandardCharsets.UTF_8);
            byte[] res200 = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK".getBytes(StandardCharsets.UTF_8);
            byte[] res502 = "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 3\r\n\r\nErr".getBytes(StandardCharsets.UTF_8);

            // 1. Healthy 200
            String sOk = store.openSession("api", "c", "l", "t");
            store.recordPayload(sOk, Direction.CLIENT_TO_TARGET, reqBytes, null, Map.of());
            store.recordPayload(sOk, Direction.TARGET_TO_CLIENT, res200, null, Map.of());
            store.closeSession(sOk, "CLOSED");

            // 2. 5xx error
            String s5xx = store.openSession("api", "c", "l", "t");
            store.recordPayload(s5xx, Direction.CLIENT_TO_TARGET, reqBytes, null, Map.of());
            store.recordPayload(s5xx, Direction.TARGET_TO_CLIENT, res502, null, Map.of());
            store.closeSession(s5xx, "CLOSED");

            // 3. Finished request without a response (dropped / target failed) -> counts as error
            String sNoRes = store.openSession("api", "c", "l", "t");
            store.recordPayload(sNoRes, Direction.CLIENT_TO_TARGET, reqBytes, null, Map.of());
            store.closeSession(sNoRes, "CLOSED");

            // 4. In-flight request (open session, no response yet) -> NOT an error
            String sLive = store.openSession("api", "c", "l", "t");
            store.recordPayload(sLive, Direction.CLIENT_TO_TARGET, reqBytes, null, Map.of());

            Map<String, Object> stats = store.listRouteStats().get("api");
            assertEquals(4L, stats.get("requestCount"));
            assertEquals(2L, stats.get("errorCount"));

            Map<String, Object> facets = store.requestFacets("api");
            assertEquals(4L, facets.get("totalRequests"));
            assertEquals(2L, facets.get("errorCount"));
        }
    }

    @Test
    void migratesV14SingleTargetRouteToV15RouteTargetsPreservingEncryptedSecrets() throws Exception {
        Path storeDir = tempDir.resolve("migrate-v15");
        var targetTls = new com.cafeina.tcpmon.TlsMaterial(
                null, null, Path.of("/tmp/target.p12"), "secret-ks-pass",
                Path.of("/tmp/trust.p12"), "secret-ts-pass", "PKCS12", "PKCS12");
        var route = new com.cafeina.tcpmon.RouteConfig(
                "legacy-route",
                new com.cafeina.tcpmon.ListenerConfig("127.0.0.1", 9101, com.cafeina.tcpmon.TransportMode.PLAIN,
                        com.cafeina.tcpmon.ClientAuthMode.NONE, null, List.of(), List.of(), null),
                new com.cafeina.tcpmon.TargetConfig("legacy.example.com", 8443, com.cafeina.tcpmon.TransportMode.TLS,
                        "sni.example.com", false, true, true, targetTls, List.of("TLSv1.3"), List.of()),
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            store.insertRoute(route);
        }

        // Simulate a v14 database: drop route_targets, clear active_target_id, reset user_version = 14
        Path dbPath = storeDir.resolve("sessions.db");
        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
             Statement st = connection.createStatement()) {
            st.execute("drop table route_targets");
            st.execute("alter table routes drop column active_target_id");
            st.execute("pragma user_version = 14");
        }

        try (SessionStore migrated = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            try (var connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
                 Statement st = connection.createStatement();
                 ResultSet version = st.executeQuery("pragma user_version")) {
                assertTrue(version.next());
                assertEquals(20, version.getInt(1));
            }
            var routes = migrated.loadRoutes();
            assertEquals(1, routes.size());
            var loaded = routes.getFirst();
            assertEquals("legacy-route", loaded.id());
            assertEquals("default", loaded.activeTargetId());
            assertEquals(1, loaded.targets().size());
            assertEquals("legacy.example.com", loaded.target().host());
            assertEquals(8443, loaded.target().port());
            assertEquals("sni.example.com", loaded.target().sniHost());
            assertEquals("secret-ks-pass", loaded.target().tlsMaterial().keyStorePassword());
            assertEquals("secret-ts-pass", loaded.target().tlsMaterial().trustStorePassword());
        }
    }

    @Test
    void insertsUpdatesAndLoadsRouteWithMultipleTargetsInOrder() throws Exception {
        Path storeDir = tempDir.resolve("multi-target-crud");
        var listener = new com.cafeina.tcpmon.ListenerConfig("127.0.0.1", 9201, com.cafeina.tcpmon.TransportMode.PLAIN,
                com.cafeina.tcpmon.ClientAuthMode.NONE, null, List.of(), List.of(), null);
        var dev = new com.cafeina.tcpmon.TargetConfig("dev", "Dev", "dev.internal", 8080,
                com.cafeina.tcpmon.TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of());
        var staging = new com.cafeina.tcpmon.TargetConfig("staging", "Staging", "staging.internal", 8443,
                com.cafeina.tcpmon.TransportMode.TLS, "staging.example.com", true, false, true,
                new com.cafeina.tcpmon.TlsMaterial(null, null, Path.of("/tmp/s.p12"), "staging-pass", null, null, "PKCS12", "PKCS12"),
                List.of("TLSv1.3"), List.of());
        var prod = new com.cafeina.tcpmon.TargetConfig("prod", "Prod", "prod.internal", 443,
                com.cafeina.tcpmon.TransportMode.TLS, "prod.example.com", false, true, true, null, List.of(), List.of());

        var route = new com.cafeina.tcpmon.RouteConfig("orders", listener, List.of(dev, staging), "staging",
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            store.insertRoute(route);
            var loaded = store.loadRoutes().getFirst();
            assertEquals("staging", loaded.activeTargetId());
            assertEquals("staging.internal", loaded.target().host());
            assertEquals(List.of("dev", "staging"), loaded.targets().stream().map(com.cafeina.tcpmon.TargetConfig::id).toList());
            assertEquals("staging-pass", loaded.targets().get(1).tlsMaterial().keyStorePassword());

            var updated = new com.cafeina.tcpmon.RouteConfig("orders", listener, List.of(prod, dev), "prod",
                    0, 0, null, null, List.of(), false);
            store.updateRoute(updated);
        }

        try (SessionStore reloaded = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            var loaded = reloaded.loadRoutes().getFirst();
            assertEquals("prod", loaded.activeTargetId());
            assertEquals("prod.internal", loaded.target().host());
            assertEquals(List.of("prod", "dev"), loaded.targets().stream().map(com.cafeina.tcpmon.TargetConfig::id).toList());
            assertEquals("Prod", loaded.targets().get(0).name());
        }
    }

    @Test
    void deletesRouteTargetsWhenRouteIsDeleted() throws Exception {
        Path storeDir = tempDir.resolve("multi-target-delete");
        var listener = new com.cafeina.tcpmon.ListenerConfig("127.0.0.1", 9202, com.cafeina.tcpmon.TransportMode.PLAIN,
                com.cafeina.tcpmon.ClientAuthMode.NONE, null, List.of(), List.of(), null);
        var t1 = new com.cafeina.tcpmon.TargetConfig("t1", "One", "one.local", 8080,
                com.cafeina.tcpmon.TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of());
        var t2 = new com.cafeina.tcpmon.TargetConfig("t2", "Two", "two.local", 8081,
                com.cafeina.tcpmon.TransportMode.PLAIN, null, false, true, false, null, List.of(), List.of());
        var route = new com.cafeina.tcpmon.RouteConfig("ephemeral", listener, List.of(t1, t2), "t1",
                0, 0, null, null, List.of(), false);

        try (SessionStore store = new SessionStore(storeDir, JsonSupport.objectMapper())) {
            store.insertRoute(route);
            store.deleteRoute("ephemeral");
            assertTrue(store.loadRoutes().isEmpty());
        }

        try (var connection = DriverManager.getConnection("jdbc:sqlite:" + storeDir.resolve("sessions.db").toAbsolutePath());
             Statement st = connection.createStatement();
             ResultSet rs = st.executeQuery("select count(*) from route_targets where route_id = 'ephemeral'")) {
            assertTrue(rs.next());
            assertEquals(0, rs.getInt(1));
        }
    }
}
