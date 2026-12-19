package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.ClientAuthMode;
import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.WebSocketFrame;
import com.cafeina.tcpmon.ListenerConfig;
import com.cafeina.tcpmon.MockRule;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TlsMaterial;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.security.PasswordEncryptor;
import com.cafeina.tcpmon.tls.TlsHandshakeDetails;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

public final class SessionStore implements AutoCloseable {
    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };
    private static final TypeReference<List<MockRule>> MOCK_RULES_TYPE = new TypeReference<>() {
    };
    private static final int SCHEMA_VERSION = 20;

    /**
     * Request rows: one per exchange, plus one per failed connection that never produced an exchange
     * (its {@code exchange_index} is null and it sorts first through {@code sort_index = -1}).
     */
    private static final String REQUEST_ROWS_SOURCE_SQL = """
            select
                e.session_id,
                e.route_id,
                e.exchange_index,
                e.exchange_index as sort_index,
                e.started_at,
                e.ended_at,
                e.request_method,
                e.request_path,
                e.response_status_code,
                e.request_size_bytes,
                e.response_size_bytes,
                e.duration_ms,
                e.held_ms,
                e.status as exchange_status,
                e.mocked,
                s.status as session_status,
                s.client_address,
                s.listener_address,
                s.target_address,
                s.capture_truncated,
                s.failure_reason,
                exists (select 1 from session_events w where w.session_id = s.session_id and w.type = 'WEBSOCKET_UPGRADED') as websocket
            from session_exchanges e
            join sessions s on s.session_id = e.session_id
            union all
            select
                s.session_id,
                s.route_id,
                null,
                -1,
                s.started_at,
                s.ended_at,
                null,
                null,
                null,
                null,
                null,
                case when s.ended_at is not null
                     then cast(round((julianday(s.ended_at) - julianday(s.started_at)) * 86400000) as integer) end,
                null,
                s.status,
                0,
                s.status,
                s.client_address,
                s.listener_address,
                s.target_address,
                s.capture_truncated,
                s.failure_reason,
                0
            from sessions s
            where s.failure_reason is not null
              and not exists (select 1 from session_exchanges x where x.session_id = s.session_id)
            """;

    /** A status class filter such as "5xx" (any 500-599 code). */
    private static final java.util.regex.Pattern STATUS_CLASS = java.util.regex.Pattern.compile("[1-5]xx", java.util.regex.Pattern.CASE_INSENSITIVE);

    /** A row failed when its connection failed and the row never got a response (%s is the row alias). */
    private static final String FAILED_ROW_SQL =
            "(%1$s.failure_reason is not null and (%1$s.response_status_code is null or %1$s.response_status_code = ''))";
    /** Lifecycle event recorded when the target accepts a WebSocket upgrade; marks the session as WebSocket. */
    public static final String WEBSOCKET_UPGRADED_EVENT = "WEBSOCKET_UPGRADED";

    private static final Set<String> HTTP_METHODS = Set.of(
            "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT");

    private final Path rootDir;
    private final Path dbPath;
    private final ObjectMapper objectMapper;
    private final PasswordEncryptor passwordEncryptor;
    private final Connection connection;
    private volatile PruneResult lastPrune;
    private volatile Long captureLimitBytes;
    private final Map<String, Long> capturedBytes = new ConcurrentHashMap<>();
    private final java.util.Set<String> captureTruncatedSessions = ConcurrentHashMap.newKeySet();
    private final ExecutorService writeExecutor = Executors.newSingleThreadExecutor(new SessionWriterThreadFactory());
    private final Map<String, PendingPayload> pendingPayloads = new ConcurrentHashMap<>();
    private final Map<String, String> sessionRouteIds = new ConcurrentHashMap<>();
    private final CopyOnWriteArrayList<SessionChangeListener> changeListeners = new CopyOnWriteArrayList<>();
    private final AtomicLong ids = new AtomicLong();
    private final AtomicBoolean closing = new AtomicBoolean();
    private boolean backfillComplete = false;

    public record PayloadChunk(
            Instant timestamp,
            Direction direction,
            int size,
            byte[] bytes,
            boolean mocked,
            String pendingId) {
        public PayloadChunk(Instant timestamp, Direction direction, int size, byte[] bytes, boolean mocked) {
            this(timestamp, direction, size, bytes, mocked, null);
        }
    }

    public SessionStore(Path rootDir, ObjectMapper objectMapper) throws IOException {
        this(rootDir, objectMapper, loadEncryptor(rootDir));
    }

    public SessionStore(Path rootDir, ObjectMapper objectMapper, PasswordEncryptor passwordEncryptor) throws IOException {
        this.rootDir = rootDir;
        this.dbPath = rootDir.resolve("sessions.db");
        this.objectMapper = objectMapper;
        this.passwordEncryptor = passwordEncryptor;
        Files.createDirectories(this.rootDir);
        try {
            this.connection = DriverManager.getConnection("jdbc:sqlite:" + dbPath.toAbsolutePath());
            this.connection.setAutoCommit(true);
            initializeSchema();
        } catch (SQLException exception) {
            throw new IOException("Unable to open SQLite session store", exception);
        }
    }

    private static PasswordEncryptor loadEncryptor(Path rootDir) throws IOException {
        Files.createDirectories(rootDir);
        return PasswordEncryptor.fromKeyFile(rootDir.resolve("db.key"));
    }

    public synchronized String openSession(String routeId, String clientAddress, String listenerAddress, String targetAddress) {
        String sessionId = "s-" + ids.incrementAndGet() + "-" + UUID.randomUUID().toString().substring(0, 8);
        Instant now = Instant.now();
        try (PreparedStatement statement = connection.prepareStatement("""
                insert into sessions (
                    session_id,
                    route_id,
                    started_at,
                    ended_at,
                    status,
                    client_address,
                    listener_address,
                    target_address,
                    inbound_tls_json,
                    outbound_tls_json
                ) values (?, ?, ?, null, ?, ?, ?, ?, ?, ?)
                """)) {
            statement.setString(1, sessionId);
            statement.setString(2, routeId);
            statement.setString(3, now.toString());
            statement.setString(4, "OPEN");
            statement.setString(5, clientAddress);
            statement.setString(6, listenerAddress);
            statement.setString(7, targetAddress);
            statement.setString(8, "{}");
            statement.setString(9, "{}");
            statement.executeUpdate();
            sessionRouteIds.put(sessionId, routeId);
            publishChange(new SessionChangeEvent("session-created", sessionId, routeId, now, null));
            return sessionId;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to open session " + sessionId, exception);
        }
    }

    public synchronized void closeSession(String sessionId, String status) {
        requireSessionExists(sessionId);
        try (PreparedStatement statement = connection.prepareStatement("""
                update sessions
                set status = ?, ended_at = ?
                where session_id = ?
                """)) {
            statement.setString(1, status);
            statement.setString(2, Instant.now().toString());
            statement.setString(3, sessionId);
            statement.executeUpdate();
            closeOpenExchangeSummaries(sessionId);
            publishChange(new SessionChangeEvent("session-closed", sessionId, routeIdForSession(sessionId), Instant.now(), status));
            sessionRouteIds.remove(sessionId);
            capturedBytes.remove(sessionId);
            captureTruncatedSessions.remove(sessionId);
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to close session " + sessionId, exception);
        }
    }

    public void closeSessionAsync(String sessionId, String status) {
        submitWrite(() -> closeSession(sessionId, status));
    }

    public synchronized void updateSessionNotes(String sessionId, String notes) {
        requireSessionExists(sessionId);
        try (PreparedStatement statement = connection.prepareStatement(
                "update sessions set notes = ? where session_id = ?")) {
            statement.setString(1, notes);
            statement.setString(2, sessionId);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to update notes for session " + sessionId, exception);
        }
    }

    public synchronized void recordLifecycle(String sessionId, String type, Map<String, Object> details) {
        requireSessionExists(sessionId);
        Instant timestamp = Instant.now();
        SessionEvent event = new SessionEvent(nextEventId(), type, timestamp, null, 0, null, null, null, null, details);
        insertEvent(sessionId, event, null);
        FailureReason.fromEventType(type).ifPresent(reason -> markFailure(sessionId, reason));
        if ("PENDING_RELEASED".equals(type) || "PENDING_DROPPED".equals(type)) {
            rebuildExchangeSummaries(sessionId);
        } else {
            publishChange(new SessionChangeEvent("session-updated", sessionId, routeIdForSession(sessionId), timestamp, type));
        }
    }

    /** Keeps the first failure: a TLS failure is usually followed by a close or error event. */
    private void markFailure(String sessionId, FailureReason reason) {
        try (PreparedStatement statement = connection.prepareStatement(
                "update sessions set failure_reason = ? where session_id = ? and failure_reason is null")) {
            statement.setString(1, reason.name());
            statement.setString(2, sessionId);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to record failure for session " + sessionId, exception);
        }
    }

    public void recordLifecycleAsync(String sessionId, String type, Map<String, Object> details) {
        submitWrite(() -> recordLifecycle(sessionId, type, details));
    }

    public synchronized void recordTls(String sessionId, boolean inbound, Map<String, Object> details) {
        requireSessionExists(sessionId);
        mergeTlsDetails(sessionId, inbound, details);
        recordLifecycle(sessionId, inbound ? "TLS_INBOUND" : "TLS_OUTBOUND", details);
    }

    public void recordTlsAsync(String sessionId, boolean inbound, Map<String, Object> details) {
        submitWrite(() -> recordTls(sessionId, inbound, details));
    }

    /** Merges a measured connection phase into the session; phases already stored are kept unless remeasured. */
    public synchronized void recordConnectionTiming(String sessionId, ConnectionTiming timing) {
        requireSessionExists(sessionId);
        try (PreparedStatement select = connection.prepareStatement(
                "select connection_timing_json from sessions where session_id = ?");
             PreparedStatement update = connection.prepareStatement(
                     "update sessions set connection_timing_json = ? where session_id = ?")) {
            select.setString(1, sessionId);
            ConnectionTiming stored = new ConnectionTiming(null, null, null);
            try (ResultSet resultSet = select.executeQuery()) {
                if (resultSet.next()) stored = ConnectionTiming.fromMap(readMap(resultSet.getString(1)));
            }
            update.setString(1, writeJson(stored.merge(timing).toMap()));
            update.setString(2, sessionId);
            update.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to record connection timing for session " + sessionId, exception);
        }
    }

    public void recordConnectionTimingAsync(String sessionId, ConnectionTiming timing) {
        submitWrite(() -> recordConnectionTiming(sessionId, timing));
    }

    /**
     * Stores one side's handshake in the session's TLS column and records the matching lifecycle event:
     * {@code TLS_INBOUND}/{@code TLS_OUTBOUND} on success, {@code TLS_INBOUND_FAILED}/{@code TLS_OUTBOUND_FAILED}
     * (which also marks the session's failure reason) when the handshake failed.
     */
    public synchronized void recordTls(String sessionId, boolean inbound, TlsHandshakeDetails details) {
        requireSessionExists(sessionId);
        mergeTlsDetails(sessionId, inbound, details.toMap());
        FailureReason failure = inbound ? FailureReason.TLS_INBOUND : FailureReason.TLS_OUTBOUND;
        String eventType = details.failed() ? failure.eventType() : (inbound ? "TLS_INBOUND" : "TLS_OUTBOUND");
        recordLifecycle(sessionId, eventType, details.eventDetails());
    }

    public void recordTlsAsync(String sessionId, boolean inbound, TlsHandshakeDetails details) {
        submitWrite(() -> recordTls(sessionId, inbound, details));
    }

    /**
     * Limits stored payload bytes per session. Bytes beyond the limit are still forwarded by the proxy; they are
     * just not persisted. {@code null} disables the limit.
     */
    public void configureCaptureLimit(Long maxBytesPerSession) {
        this.captureLimitBytes = maxBytesPerSession;
    }

    /**
     * Stores a payload event. Returns {@code null} when the session already reached the capture limit and the
     * payload was not stored. Intercepted payloads ({@code pendingId != null}) are always stored in full because
     * the UI needs them to forward or edit the held message.
     */
    public synchronized SessionEvent recordPayload(String sessionId, Direction direction, byte[] payload, String pendingId, Map<String, Object> extraDetails) {
        requireSessionExists(sessionId);
        byte[] original = payload;
        payload = applyCaptureLimit(sessionId, payload, pendingId);
        boolean truncatedNow = payload.length < original.length && !captureTruncatedSessions.contains(sessionId);
        if (payload.length == 0 && original.length > 0) {
            if (truncatedNow) {
                markCaptureTruncated(sessionId);
            }
            return null;
        }
        String eventId = nextEventId();
        Map<String, Object> details = new LinkedHashMap<>(extraDetails);
        if (payload.length < original.length) {
            details.put("truncatedFromBytes", original.length);
        }
        details.put("base64", Base64.getEncoder().encodeToString(payload));
        SessionEvent event = new SessionEvent(
                eventId,
                "PAYLOAD",
                Instant.now(),
                direction,
                payload.length,
                "sqlite:" + eventId,
                previewUtf8(payload),
                previewHex(payload),
                pendingId,
                details);
        insertEvent(sessionId, event, payload);
        rebuildExchangeSummaries(sessionId);
        publishChange(new SessionChangeEvent("session-updated", sessionId, routeIdForSession(sessionId), event.timestamp(), "PAYLOAD"));
        if (truncatedNow) {
            markCaptureTruncated(sessionId);
        }
        return event;
    }

    private byte[] applyCaptureLimit(String sessionId, byte[] payload, String pendingId) {
        Long limit = captureLimitBytes;
        if (limit == null) {
            return payload;
        }
        long alreadyCaptured = capturedBytes.getOrDefault(sessionId, 0L);
        if (pendingId != null) {
            capturedBytes.put(sessionId, alreadyCaptured + payload.length);
            return payload;
        }
        long remaining = Math.max(0L, limit - alreadyCaptured);
        int storedLength = (int) Math.min(payload.length, remaining);
        capturedBytes.put(sessionId, alreadyCaptured + storedLength);
        return storedLength == payload.length ? payload : java.util.Arrays.copyOf(payload, storedLength);
    }

    /** Flags the session as truncated and records a {@code CAPTURE_TRUNCATED} lifecycle event once. */
    public synchronized void markCaptureTruncated(String sessionId) {
        if (!captureTruncatedSessions.add(sessionId)) {
            return;
        }
        try (PreparedStatement statement = connection.prepareStatement(
                "update sessions set capture_truncated = 1 where session_id = ?")) {
            statement.setString(1, sessionId);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to mark capture truncated for session " + sessionId, exception);
        }
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("capturedBytes", capturedBytes.getOrDefault(sessionId, 0L));
        details.put("limitBytes", captureLimitBytes);
        recordLifecycle(sessionId, "CAPTURE_TRUNCATED", details);
    }

    public void recordPayloadAsync(String sessionId, Direction direction, byte[] payload, String pendingId, Map<String, Object> extraDetails) {
        submitWrite(() -> recordPayload(sessionId, direction, payload, pendingId, extraDetails));
    }

    /**
     * Stores a WebSocket frame with the next sequence number of the session and publishes a {@code ws-frame} change.
     * The payload counts towards the capture limit; returns {@code null} when the limit was already reached.
     */
    public synchronized StoredWebSocketFrame recordWebSocketFrame(String sessionId, WebSocketFrame frame) {
        requireSessionExists(sessionId);
        byte[] payload = applyCaptureLimit(sessionId, frame.payload(), null);
        WebSocketFrame.WebSocketMessage message = frame.message() == null ? null
                : new WebSocketFrame.WebSocketMessage(frame.message().opcode(),
                        applyCaptureLimit(sessionId, frame.message().payload(), null));
        boolean cut = payload.length < frame.payload().length
                || (message != null && message.payload().length < frame.message().payload().length);
        if (cut && !captureTruncatedSessions.contains(sessionId)) {
            markCaptureTruncated(sessionId);
        }
        if (payload.length == 0 && frame.payload().length > 0) {
            return null;
        }
        long seq;
        try (PreparedStatement next = connection.prepareStatement(
                "select coalesce(max(seq), 0) + 1 from websocket_frames where session_id = ?")) {
            next.setString(1, sessionId);
            try (ResultSet resultSet = next.executeQuery()) {
                resultSet.next();
                seq = resultSet.getLong(1);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to number websocket frame for session " + sessionId, exception);
        }
        try (PreparedStatement statement = connection.prepareStatement("""
                insert into websocket_frames (session_id, seq, direction, opcode, fin, length, payload, ts,
                                              compressed, payload_length, message_opcode, message, message_length)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """)) {
            statement.setString(1, sessionId);
            statement.setLong(2, seq);
            statement.setString(3, frame.direction().name());
            statement.setInt(4, frame.opcode());
            statement.setInt(5, frame.fin() ? 1 : 0);
            statement.setLong(6, frame.length());
            statement.setBytes(7, payload);
            statement.setString(8, frame.timestamp().toString());
            statement.setInt(9, frame.compressed() ? 1 : 0);
            statement.setInt(10, frame.payload().length);
            if (message == null) {
                statement.setNull(11, java.sql.Types.INTEGER);
                statement.setNull(12, java.sql.Types.BLOB);
                statement.setNull(13, java.sql.Types.INTEGER);
            } else {
                statement.setInt(11, message.opcode());
                statement.setBytes(12, message.payload());
                statement.setInt(13, frame.message().payload().length);
            }
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to store websocket frame for session " + sessionId, exception);
        }
        publishChange(new SessionChangeEvent("ws-frame", sessionId, routeIdForSession(sessionId), frame.timestamp(),
                Long.toString(seq)));
        return new StoredWebSocketFrame(seq, frame.withPayloads(payload, message), frame.payload().length,
                frame.message() == null ? null : frame.message().payload().length);
    }

    public void recordWebSocketFrameAsync(String sessionId, WebSocketFrame frame) {
        submitWrite(() -> recordWebSocketFrame(sessionId, frame));
    }

    /**
     * Frames of a session in order, starting after {@code afterSeq} when given.
     *
     * @throws IllegalArgumentException when the session does not exist.
     */
    public synchronized List<StoredWebSocketFrame> listWebSocketFrames(String sessionId, int limit, Long afterSeq) {
        requireSessionExists(sessionId);
        try (PreparedStatement statement = connection.prepareStatement("""
                select seq, direction, opcode, fin, length, payload, ts, compressed, payload_length, message_opcode, message,
                       message_length
                from websocket_frames
                where session_id = ? and seq > ?
                order by seq
                limit ?
                """)) {
            statement.setString(1, sessionId);
            statement.setLong(2, afterSeq == null ? 0L : afterSeq);
            statement.setInt(3, Math.max(0, limit));
            try (ResultSet resultSet = statement.executeQuery()) {
                List<StoredWebSocketFrame> frames = new ArrayList<>();
                while (resultSet.next()) {
                    byte[] payload = resultSet.getBytes("payload");
                    int payloadLength = resultSet.getInt("payload_length");
                    if (resultSet.wasNull()) {
                        payloadLength = payload.length;
                    }
                    int messageOpcode = resultSet.getInt("message_opcode");
                    WebSocketFrame.WebSocketMessage message = resultSet.wasNull() ? null
                            : new WebSocketFrame.WebSocketMessage(messageOpcode, resultSet.getBytes("message"));
                    frames.add(new StoredWebSocketFrame(resultSet.getLong("seq"), new WebSocketFrame(
                            Direction.valueOf(resultSet.getString("direction")),
                            resultSet.getInt("opcode"),
                            resultSet.getInt("fin") == 1,
                            resultSet.getLong("length"),
                            payload,
                            Instant.parse(resultSet.getString("ts")),
                            resultSet.getInt("compressed") == 1,
                            message), payloadLength, message == null ? null : resultSet.getInt("message_length")));
                }
                return frames;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list websocket frames for session " + sessionId, exception);
        }
    }

    public PendingPayload addPending(String sessionId, Direction direction, byte[] payload, Consumer<byte[]> forwarder) {
        return addPending(sessionId, direction, payload, forwarder, () -> { });
    }

    public PendingPayload addPending(String sessionId, Direction direction, byte[] payload, Consumer<byte[]> forwarder, Runnable onDrop) {
        requireSessionExists(sessionId);
        String pendingId = "p-" + ids.incrementAndGet() + "-" + UUID.randomUUID().toString().substring(0, 8);
        PendingPayload pendingPayload = new PendingPayload(pendingId, sessionId, direction, Instant.now(), payload, forwarder, onDrop);
        pendingPayloads.put(pendingId, pendingPayload);
        return pendingPayload;
    }

    public java.util.Optional<PendingPayload> findPending(String pendingId) {
        return java.util.Optional.ofNullable(pendingPayloads.get(pendingId));
    }

    public boolean releasePending(String pendingId, byte[] replacementPayload) {
        PendingPayload pendingPayload = pendingPayloads.remove(pendingId);
        if (pendingPayload == null) {
            return false;
        }
        byte[] finalPayload = replacementPayload == null ? pendingPayload.originalBytes() : replacementPayload;
        pendingPayload.forwarder().accept(finalPayload);
        submitWrite(() -> {
            recordLifecycle(pendingPayload.sessionId(), "PENDING_RELEASED", Map.of(
                    "pendingId", pendingId,
                    "edited", replacementPayload != null,
                    "finalSize", finalPayload.length));
            publishChange(new SessionChangeEvent(
                    "pending-released",
                    pendingPayload.sessionId(),
                    routeIdForSession(pendingPayload.sessionId()),
                    Instant.now(),
                    pendingId));
        });
        return true;
    }

    public boolean dropPending(String pendingId) {
        PendingPayload pendingPayload = pendingPayloads.remove(pendingId);
        if (pendingPayload == null) {
            return false;
        }
        pendingPayload.onDrop().run();
        submitWrite(() -> {
            recordLifecycle(pendingPayload.sessionId(), "PENDING_DROPPED", Map.of(
                    "pendingId", pendingId,
                    "droppedSize", pendingPayload.originalBytes().length));
            publishChange(new SessionChangeEvent(
                    "pending-dropped",
                    pendingPayload.sessionId(),
                    routeIdForSession(pendingPayload.sessionId()),
                    Instant.now(),
                    pendingId));
        });
        return true;
    }

    public void addChangeListener(SessionChangeListener listener) {
        changeListeners.add(listener);
    }

    public void removeChangeListener(SessionChangeListener listener) {
        changeListeners.remove(listener);
    }

    public synchronized List<Map<String, Object>> listSessions() {
        backfillMissingExchangeSummaries();
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    s.session_id,
                    s.route_id,
                    s.started_at,
                    s.ended_at,
                    s.status,
                    s.client_address,
                    s.listener_address,
                    s.target_address,
                    s.capture_truncated,
                    exists (select 1 from session_events w where w.session_id = s.session_id and w.type = 'WEBSOCKET_UPGRADED') as websocket,
                    (select count(*) from session_events e where e.session_id = s.session_id) as event_count,
                    (select x.request_method from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_request_method,
                    (select x.request_path from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_request_path,
                    (select x.response_status_code from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_response_status_code,
                    (select x.ended_at from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_ended_at,
                    (select x.response_size_bytes from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_response_size_bytes,
                    (select x.held_ms from session_exchanges x
                     where x.session_id = s.session_id order by x.exchange_index desc limit 1) as latest_held_ms,
                    (select sum(x.held_ms) from session_exchanges x
                     where x.session_id = s.session_id and x.held_ms is not null) as total_held_ms,
                    (select count(*) from session_exchanges x
                     where x.session_id = s.session_id and x.status = 'OPEN') as open_exchange_count
                from sessions s
                order by s.started_at desc
                """);
             ResultSet resultSet = statement.executeQuery()) {
            List<Map<String, Object>> sessions = new ArrayList<>();
            while (resultSet.next()) {
                String sessionId = resultSet.getString("session_id");
                String sessionStatus = resultSet.getString("status");
                int openExchangeCount = resultSet.getInt("open_exchange_count");
                boolean live = "OPEN".equalsIgnoreCase(sessionStatus) && openExchangeCount > 0;
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("sessionId", sessionId);
                payload.put("routeId", resultSet.getString("route_id"));
                payload.put("startedAt", parseInstant(resultSet.getString("started_at")));
                payload.put("endedAt", parseInstant(resultSet.getString("ended_at")));
                payload.put("status", sessionStatus);
                payload.put("clientAddress", resultSet.getString("client_address"));
                payload.put("listenerAddress", resultSet.getString("listener_address"));
                payload.put("targetAddress", resultSet.getString("target_address"));
                payload.put("eventCount", resultSet.getInt("event_count"));
                payload.put("captureTruncated", resultSet.getInt("capture_truncated") == 1);
                payload.put("websocket", resultSet.getInt("websocket") == 1);
                payload.put("pendingCount", pendingCount(sessionId));
                payload.put("requestMethod", emptyIfNull(resultSet.getString("latest_request_method")));
                payload.put("requestPath", emptyIfNull(resultSet.getString("latest_request_path")));
                payload.put("responseStatusCode", emptyIfNull(resultSet.getString("latest_response_status_code")));
                payload.put("live", live);
                long latestHeld = resultSet.getLong("latest_held_ms");
                Long latestHeldMs = resultSet.wasNull() ? null : latestHeld;
                payload.put("heldMs", latestHeldMs);
                long totalHeld = resultSet.getLong("total_held_ms");
                Long totalHeldMs = resultSet.wasNull() ? null : totalHeld;
                Instant sessionStart = parseInstant(resultSet.getString("started_at"));
                Instant latestEnd = parseInstant(resultSet.getString("latest_ended_at"));
                if (sessionStart != null && latestEnd != null && !latestEnd.isBefore(sessionStart)) {
                    long rawDuration = java.time.Duration.between(sessionStart, latestEnd).toMillis();
                    long holdToSubtract = totalHeldMs != null ? totalHeldMs : (latestHeldMs != null ? latestHeldMs : 0L);
                    payload.put("durationMs", holdToSubtract > 0 ? Math.max(0L, rawDuration - holdToSubtract) : rawDuration);
                }
                long responseSize = resultSet.getLong("latest_response_size_bytes");
                if (!resultSet.wasNull()) {
                    payload.put("responseSizeBytes", responseSize);
                }
                sessions.add(payload);
            }
            return sessions;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list sessions", exception);
        }
    }

    public synchronized Map<String, Map<String, Object>> listRouteStats() {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    e.route_id,
                    count(*) as request_count,
                    sum(case when s.status = 'OPEN' and e.status = 'OPEN' then 1 else 0 end) as live_count,
                    sum(case when e.response_status_code like '5%'
                              or ((e.response_status_code is null or e.response_status_code = '')
                                  and (e.ended_at is not null or s.ended_at is not null))
                             then 1 else 0 end) as error_count,
                    sum(case when e.mocked = 1 then 1 else 0 end) as mocked_count,
                    cast(avg(e.duration_ms) as integer) as avg_duration_ms
                from session_exchanges e
                join sessions s on s.session_id = e.session_id
                group by e.route_id
                """);
             ResultSet rs = statement.executeQuery()) {
            Map<String, Map<String, Object>> result = new LinkedHashMap<>();
            while (rs.next()) {
                Map<String, Object> stats = new LinkedHashMap<>();
                stats.put("requestCount", rs.getLong("request_count"));
                stats.put("liveCount", rs.getLong("live_count"));
                stats.put("errorCount", rs.getLong("error_count"));
                stats.put("mockedCount", rs.getLong("mocked_count"));
                long avgDuration = rs.getLong("avg_duration_ms");
                if (!rs.wasNull()) {
                    stats.put("avgDurationMs", avgDuration);
                }
                result.put(rs.getString("route_id"), stats);
            }
            return result;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to compute route stats", exception);
        }
    }

    public synchronized Map<String, Object> listRequestRowsPaginated(
            String routeId, int limit, String cursor, String method, String statusCode, String q) {
        return listRequestRowsPaginated(routeId, limit, cursor, method, statusCode, q, null, null);
    }

    /**
     * Lists request rows newest first, filtered by route, method, status, text and exchange start time.
     *
     * @param from only exchanges started at or after this instant; {@code null} disables the bound.
     * @param to   only exchanges started at or before this instant; {@code null} disables the bound.
     */
    public synchronized Map<String, Object> listRequestRowsPaginated(
            String routeId, int limit, String cursor, String method, String statusCode, String q, Instant from, Instant to) {
        return listRequestRowsPaginated(routeId, limit, cursor, method, statusCode, q, from, to, false);
    }

    /**
     * Same as {@link #listRequestRowsPaginated(String, int, String, String, String, String, Instant, Instant)},
     * also listing failed connections that never produced an exchange (with a {@code null} exchange index).
     *
     * @param failedOnly keep only failed rows: the session has a failure reason and the row got no response.
     */
    public synchronized Map<String, Object> listRequestRowsPaginated(
            String routeId, int limit, String cursor, String method, String statusCode, String q,
            Instant from, Instant to, boolean failedOnly) {
        return listRequestRowsPaginated(routeId, limit, cursor, method, statusCode, null, q, from, to, failedOnly);
    }

    /**
     * {@code statusCode} is an exact code ("404") or a class ("5xx"); {@code host} matches part of the target
     * address; {@code q} matches path, session id or target address.
     */
    public synchronized Map<String, Object> listRequestRowsPaginated(
            String routeId, int limit, String cursor, String method, String statusCode, String host, String q,
            Instant from, Instant to, boolean failedOnly) {
        backfillMissingExchangeSummaries();
        StringBuilder sql = new StringBuilder("select * from (\n" + REQUEST_ROWS_SOURCE_SQL + ") r\nwhere 1=1\n");
        List<Object> params = new ArrayList<>();
        if (routeId != null && !routeId.isBlank()) {
            sql.append("and r.route_id = ?\n");
            params.add(routeId);
        }
        if (cursor != null && !cursor.isBlank()) {
            String[] parts = cursor.split("\\|", 3);
            if (parts.length == 3) {
                String cursorAt = parts[0];
                String cursorSid = parts[1];
                int cursorIdx;
                try {
                    cursorIdx = Integer.parseInt(parts[2]);
                } catch (NumberFormatException ignored) {
                    cursorIdx = 0;
                }
                sql.append("""
                        and (r.started_at < ?
                             or (r.started_at = ? and r.session_id < ?)
                             or (r.started_at = ? and r.session_id = ? and r.sort_index > ?))
                        """);
                params.add(cursorAt); params.add(cursorAt); params.add(cursorSid);
                params.add(cursorAt); params.add(cursorSid); params.add(cursorIdx);
            }
        }
        appendStartedAtRange(sql, params, "r.started_at", from, to);
        if (method != null && !method.isBlank()) {
            sql.append("and r.request_method = ?\n");
            params.add(method);
        }
        if (statusCode != null && !statusCode.isBlank()) {
            String code = statusCode.trim();
            if (STATUS_CLASS.matcher(code).matches()) {
                sql.append("and r.response_status_code like ?\n");
                params.add(code.charAt(0) + "__");
            } else {
                sql.append("and r.response_status_code = ?\n");
                params.add(code);
            }
        }
        if (host != null && !host.isBlank()) {
            sql.append("and r.target_address like ? escape '\\'\n");
            params.add(likePattern(host.trim()));
        }
        if (q != null && !q.isBlank()) {
            // The target address carries the host, so "Filter by host" and host searches match it.
            sql.append("and (r.request_path like ? escape '\\' or r.session_id like ? escape '\\' or r.target_address like ? escape '\\')\n");
            String like = likePattern(q);
            params.add(like);
            params.add(like);
            params.add(like);
        }
        if (failedOnly) {
            sql.append("and ").append(FAILED_ROW_SQL.formatted("r")).append("\n");
        }
        sql.append("order by r.started_at desc, r.session_id desc, r.sort_index asc\nlimit ?\n");
        params.add(limit + 1);
        try (PreparedStatement statement = connection.prepareStatement(sql.toString())) {
            for (int i = 0; i < params.size(); i++) {
                setParam(statement, i + 1, params.get(i));
            }
            try (ResultSet rs = statement.executeQuery()) {
                List<Map<String, Object>> rows = new ArrayList<>();
                while (rs.next()) {
                    rows.add(mapRequestRow(rs));
                }
                boolean hasMore = rows.size() > limit;
                if (hasMore) {
                    rows.removeLast();
                }
                String nextCursor = null;
                if (hasMore && !rows.isEmpty()) {
                    Map<String, Object> last = rows.getLast();
                    Instant startedAt = last.get("startedAt") instanceof Instant inst ? inst : null;
                    String sid = String.valueOf(last.get("sessionId"));
                    int idx = last.get("exchangeIndex") instanceof Number number ? number.intValue() : -1;
                    nextCursor = (startedAt != null ? startedAt.toString() : "") + "|" + sid + "|" + idx;
                }
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("requests", rows);
                result.put("nextCursor", nextCursor);
                result.put("hasMore", hasMore);
                return result;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list paginated request rows for route " + (routeId == null || routeId.isBlank() ? "(all routes)" : routeId), exception);
        }
    }

    /**
     * Lists the exchanges that started at or after the given instant, newest first.
     *
     * <p>The SQL filter compares the stored ISO-8601 text. That comparison is coarse when two
     * timestamps share a second but differ in precision, so every row is checked again in Java.</p>
     *
     * @param since the start of the window
     * @param limit the maximum number of rows to read
     * @return the matching exchanges, newest first
     */
    public synchronized List<OverviewExchange> overviewExchanges(Instant since, int limit) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    e.route_id,
                    e.started_at,
                    e.duration_ms,
                    e.response_status_code,
                    e.request_method,
                    e.request_path,
                    (e.ended_at is not null or s.ended_at is not null) as finished
                from session_exchanges e
                left join sessions s on s.session_id = e.session_id
                where e.started_at is not null and e.started_at >= ?
                order by e.started_at desc
                limit ?
                """)) {
            statement.setString(1, since.toString());
            statement.setInt(2, Math.max(1, limit));
            try (ResultSet rs = statement.executeQuery()) {
                List<OverviewExchange> rows = new ArrayList<>();
                while (rs.next()) {
                    Instant startedAt = parseInstantOrNull(rs.getString("started_at"));
                    if (startedAt == null || startedAt.isBefore(since)) {
                        continue;
                    }
                    int duration = rs.getInt("duration_ms");
                    Integer durationMs = rs.wasNull() ? null : duration;
                    rows.add(new OverviewExchange(
                            rs.getString("route_id"),
                            startedAt,
                            durationMs,
                            rs.getString("response_status_code"),
                            rs.getString("request_method"),
                            rs.getString("request_path"),
                            rs.getBoolean("finished")));
                }
                return rows;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list overview exchanges since " + since, exception);
        }
    }

    private static Instant parseInstantOrNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException exception) {
            return null;
        }
    }

    public synchronized Map<String, Object> requestFacets(String routeId) {
        return requestFacets(routeId, null, null);
    }

    /**
     * Methods, status codes and totals of the request rows of a route (or every route) within a time range.
     *
     * @param from only exchanges started at or after this instant; {@code null} disables the bound.
     * @param to   only exchanges started at or before this instant; {@code null} disables the bound.
     */
    public synchronized Map<String, Object> requestFacets(String routeId, Instant from, Instant to) {
        StringBuilder filter = new StringBuilder(" where 1=1\n");
        List<Object> filterParams = new ArrayList<>();
        if (routeId != null && !routeId.isBlank()) {
            filter.append("and e.route_id = ?\n");
            filterParams.add(routeId);
        }
        appendStartedAtRange(filter, filterParams, "e.started_at", from, to);
        Map<String, Object> result = new LinkedHashMap<>();
        try {
            result.put("methods", distinctValues("e.request_method", filter, filterParams));
            result.put("statusCodes", distinctValues("e.response_status_code", filter, filterParams));
        } catch (SQLException e) {
            throw new IllegalStateException("Unable to get methods and status codes for route " + routeId, e);
        }
        try (PreparedStatement stmt = connection.prepareStatement(
                "select"
                        + "    count(*) as total_requests,"
                        + "    sum(case when s.status = 'OPEN' and e.status = 'OPEN' then 1 else 0 end) as live_requests,"
                        + "    sum(case when e.response_status_code like '5%'"
                        + "              or ((e.response_status_code is null or e.response_status_code = '')"
                        + "                  and (e.ended_at is not null or s.ended_at is not null))"
                        + "             then 1 else 0 end) as error_count,"
                        + "    cast(avg(e.duration_ms) as integer) as avg_duration_ms"
                        + " from session_exchanges e"
                        + " join sessions s on s.session_id = e.session_id"
                        + filter)) {
            for (int i = 0; i < filterParams.size(); i++) {
                setParam(stmt, i + 1, filterParams.get(i));
            }
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    result.put("totalRequests", rs.getLong("total_requests"));
                    result.put("liveRequests", rs.getLong("live_requests"));
                    result.put("errorCount", rs.getLong("error_count"));
                    long avg = rs.getLong("avg_duration_ms");
                    if (!rs.wasNull()) {
                        result.put("avgDurationMs", avg);
                    }
                }
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Unable to get facets for route " + routeId, e);
        }
        StringBuilder rowFilter = new StringBuilder(" where 1=1\n");
        List<Object> rowParams = new ArrayList<>();
        if (routeId != null && !routeId.isBlank()) {
            rowFilter.append("and r.route_id = ?\n");
            rowParams.add(routeId);
        }
        appendStartedAtRange(rowFilter, rowParams, "r.started_at", from, to);
        // Counted over the same rows the list shows, failed connections without an exchange included.
        try (PreparedStatement stmt = connection.prepareStatement(
                "select count(*) as total_rows, sum(case when " + FAILED_ROW_SQL.formatted("r") + " then 1 else 0 end) as failed_rows"
                        + " from (" + REQUEST_ROWS_SOURCE_SQL + ") r" + rowFilter)) {
            for (int i = 0; i < rowParams.size(); i++) {
                setParam(stmt, i + 1, rowParams.get(i));
            }
            try (ResultSet rs = stmt.executeQuery()) {
                if (rs.next()) {
                    result.put("totalRequests", rs.getLong("total_rows"));
                    result.put("failedCount", rs.getLong("failed_rows"));
                }
            }
        } catch (SQLException e) {
            throw new IllegalStateException("Unable to count failed requests for route " + routeId, e);
        }
        return result;
    }

    private List<String> distinctValues(String column, StringBuilder filter, List<Object> filterParams) throws SQLException {
        try (PreparedStatement stmt = connection.prepareStatement(
                "select distinct " + column + " from session_exchanges e" + filter
                        + "and " + column + " is not null and " + column + " != '' order by " + column)) {
            for (int i = 0; i < filterParams.size(); i++) {
                setParam(stmt, i + 1, filterParams.get(i));
            }
            try (ResultSet rs = stmt.executeQuery()) {
                List<String> values = new ArrayList<>();
                while (rs.next()) {
                    values.add(rs.getString(1));
                }
                return values;
            }
        }
    }

    /**
     * Adds an inclusive time range on an ISO-8601 text column. {@code julianday} compares instants rather than
     * text, because stored timestamps have varying fractional precision ({@code ...:01Z} sorts after
     * {@code ...:01.5Z} as text).
     */
    private static void appendStartedAtRange(StringBuilder sql, List<Object> params, String column, Instant from, Instant to) {
        if (from != null) {
            sql.append("and julianday(").append(column).append(") >= julianday(?)\n");
            params.add(from.toString());
        }
        if (to != null) {
            sql.append("and julianday(").append(column).append(") <= julianday(?)\n");
            params.add(to.toString());
        }
    }

    public synchronized Map<String, Object> sessionDetails(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    session_id,
                    route_id,
                    started_at,
                    ended_at,
                    status,
                    client_address,
                    listener_address,
                    target_address,
                    inbound_tls_json,
                    outbound_tls_json,
                    connection_timing_json,
                    notes,
                    capture_truncated,
                    exists (select 1 from session_events w where w.session_id = s.session_id and w.type = 'WEBSOCKET_UPGRADED') as websocket
                from sessions s
                where session_id = ?
                """)) {
            statement.setString(1, sessionId);
            try (ResultSet resultSet = statement.executeQuery()) {
                if (!resultSet.next()) {
                    return null;
                }
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("sessionId", resultSet.getString("session_id"));
                payload.put("routeId", resultSet.getString("route_id"));
                payload.put("startedAt", parseInstant(resultSet.getString("started_at")));
                payload.put("endedAt", parseInstant(resultSet.getString("ended_at")));
                payload.put("status", resultSet.getString("status"));
                payload.put("clientAddress", resultSet.getString("client_address"));
                payload.put("listenerAddress", resultSet.getString("listener_address"));
                payload.put("targetAddress", resultSet.getString("target_address"));
                payload.put("inboundTls", readMap(resultSet.getString("inbound_tls_json")));
                payload.put("outboundTls", readMap(resultSet.getString("outbound_tls_json")));
                payload.put("connectionTiming", readMap(resultSet.getString("connection_timing_json")));
                payload.put("notes", resultSet.getString("notes"));
                payload.put("captureTruncated", resultSet.getInt("capture_truncated") == 1);
                payload.put("websocket", resultSet.getInt("websocket") == 1);
                payload.put("events", loadEvents(sessionId));
                payload.put("pendingPayloads", pendingPayloads(sessionId));
                return payload;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load session " + sessionId, exception);
        }
    }

    public synchronized List<PayloadChunk> payloadChunks(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    timestamp,
                    direction,
                    size,
                    payload_bytes,
                    details_json,
                    pending_id
                from session_events
                where session_id = ?
                  and type = 'PAYLOAD'
                order by timestamp asc, event_id asc
                """)) {
            statement.setString(1, sessionId);
            try (ResultSet resultSet = statement.executeQuery()) {
                List<PayloadChunk> chunks = new ArrayList<>();
                while (resultSet.next()) {
                    String direction = resultSet.getString("direction");
                    byte[] bytes = resultSet.getBytes("payload_bytes");
                    if (direction != null && bytes != null) {
                        boolean mocked = Boolean.TRUE.equals(readMap(resultSet.getString("details_json")).get("mocked"));
                        chunks.add(new PayloadChunk(
                                parseInstant(resultSet.getString("timestamp")),
                                Direction.valueOf(direction),
                                resultSet.getInt("size"),
                                bytes,
                                mocked,
                                resultSet.getString("pending_id")));
                    }
                }
                return chunks;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load payload chunks for session " + sessionId, exception);
        }
    }

    public synchronized List<Map<String, Object>> listRequestRows() {
        backfillMissingExchangeSummaries();
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    e.session_id,
                    e.route_id,
                    e.exchange_index,
                    e.started_at,
                    e.ended_at,
                    e.request_method,
                    e.request_path,
                    e.response_status_code,
                    e.request_size_bytes,
                    e.response_size_bytes,
                    e.duration_ms,
                    e.held_ms,
                    e.status as exchange_status,
                    s.status as session_status,
                    s.client_address,
                    s.listener_address,
                    s.target_address,
                    (select count(*) from session_events ev where ev.session_id = e.session_id) as event_count
                from session_exchanges e
                join sessions s on s.session_id = e.session_id
                order by e.started_at desc, e.session_id desc, e.exchange_index asc
                """);
             ResultSet resultSet = statement.executeQuery()) {
            List<Map<String, Object>> rows = new ArrayList<>();
            while (resultSet.next()) {
                String sessionId = resultSet.getString("session_id");
                String sessionStatus = resultSet.getString("session_status");
                String exchangeStatus = resultSet.getString("exchange_status");
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("sessionId", sessionId);
                row.put("routeId", resultSet.getString("route_id"));
                row.put("startedAt", parseInstant(resultSet.getString("started_at")));
                row.put("endedAt", parseInstant(resultSet.getString("ended_at")));
                row.put("status", sessionStatus);
                row.put("clientAddress", resultSet.getString("client_address"));
                row.put("listenerAddress", resultSet.getString("listener_address"));
                row.put("targetAddress", resultSet.getString("target_address"));
                row.put("eventCount", resultSet.getInt("event_count"));
                row.put("pendingCount", pendingCount(sessionId));
                row.put("exchangeIndex", resultSet.getInt("exchange_index"));
                row.put("requestMethod", emptyIfNull(resultSet.getString("request_method")));
                row.put("requestPath", emptyIfNull(resultSet.getString("request_path")));
                row.put("responseStatusCode", emptyIfNull(resultSet.getString("response_status_code")));
                long durationMs = resultSet.getLong("duration_ms");
                if (!resultSet.wasNull()) {
                    row.put("durationMs", durationMs);
                }
                long heldMs = resultSet.getLong("held_ms");
                row.put("heldMs", resultSet.wasNull() ? null : heldMs);
                long responseSize = resultSet.getLong("response_size_bytes");
                if (!resultSet.wasNull()) {
                    row.put("responseSizeBytes", responseSize);
                }
                row.put("live", "OPEN".equalsIgnoreCase(sessionStatus) && "OPEN".equalsIgnoreCase(exchangeStatus));
                rows.add(row);
            }
            return rows;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list request rows", exception);
        }
    }

    public synchronized SessionEvent findEvent(String sessionId, String eventId) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    event_id,
                    type,
                    timestamp,
                    direction,
                    size,
                    payload_path,
                    preview_text,
                    preview_hex,
                    pending_id,
                    details_json,
                    payload_bytes
                from session_events
                where session_id = ? and event_id = ?
                """)) {
            statement.setString(1, sessionId);
            statement.setString(2, eventId);
            try (ResultSet resultSet = statement.executeQuery()) {
                if (!resultSet.next()) {
                    return null;
                }
                return mapEvent(resultSet);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load event " + eventId + " for session " + sessionId, exception);
        }
    }

    public synchronized String routeIdForSession(String sessionId) {
        String cached = sessionRouteIds.get(sessionId);
        if (cached != null) {
            return cached;
        }
        try (PreparedStatement statement = connection.prepareStatement("select route_id from sessions where session_id = ?")) {
            statement.setString(1, sessionId);
            try (ResultSet resultSet = statement.executeQuery()) {
                return resultSet.next() ? resultSet.getString(1) : null;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to resolve route for session " + sessionId, exception);
        }
    }

    public List<PendingPayload> pendingPayloads(String sessionId) {
        return pendingPayloads.values().stream()
                .filter(payload -> payload.sessionId().equals(sessionId))
                .toList();
    }

    private void initializeSchema() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("pragma foreign_keys = on");
        }
        int currentVersion = readSchemaVersion();
        if (currentVersion == 0) {
            currentVersion = detectLegacySchemaVersion();
        }
        applyMigrations(currentVersion);
    }

    private void applyMigrations(int currentVersion) throws SQLException {
        if (currentVersion < 1) {
            migrateToVersion1();
            currentVersion = 1;
        }
        if (currentVersion < 2) {
            migrateToVersion2();
            currentVersion = 2;
        }
        if (currentVersion < 3) {
            migrateToVersion3();
            currentVersion = 3;
        }
        if (currentVersion < 4) {
            migrateToVersion4();
            currentVersion = 4;
        }
        if (currentVersion < 5) {
            migrateToVersion5();
            currentVersion = 5;
        }
        if (currentVersion < 6) {
            migrateToVersion6();
            currentVersion = 6;
        }
        if (currentVersion < 7) {
            migrateToVersion7();
            currentVersion = 7;
        }
        if (currentVersion < 8) {
            migrateToVersion8();
            currentVersion = 8;
        }
        if (currentVersion < 9) {
            migrateToVersion9();
            currentVersion = 9;
        }
        if (currentVersion < 10) {
            migrateToVersion10();
            currentVersion = 10;
        }
        if (currentVersion < 11) {
            migrateToVersion11();
            currentVersion = 11;
        }
        if (currentVersion < 12) {
            migrateToVersion12();
            currentVersion = 12;
        }
        if (currentVersion < 13) {
            migrateToVersion13();
            currentVersion = 13;
        }
        if (currentVersion < 14) {
            migrateToVersion14();
            currentVersion = 14;
        }
        if (currentVersion < 15) {
            migrateToVersion15();
            currentVersion = 15;
        }
        if (currentVersion < 16) {
            migrateToVersion16();
            currentVersion = 16;
        }
        if (currentVersion < 17) {
            migrateToVersion17();
            currentVersion = 17;
        }
        if (currentVersion < 18) {
            migrateToVersion18();
            currentVersion = 18;
        }
        if (currentVersion < 19) {
            migrateToVersion19();
            currentVersion = 19;
        }
        if (currentVersion < 20) {
            migrateToVersion20();
            currentVersion = 20;
        }
        if (currentVersion != SCHEMA_VERSION) {
            throw new IllegalStateException("Unsupported schema version: " + currentVersion);
        }
    }

    private void migrateToVersion1() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    create table if not exists sessions (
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
                    create table if not exists session_events (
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
                        primary key (session_id, event_id),
                        foreign key (session_id) references sessions(session_id) on delete cascade
                    )
                    """);
            statement.execute("create index if not exists idx_session_events_session on session_events(session_id, timestamp)");
            statement.execute("""
                    create table if not exists routes (
                        id                         text primary key,
                        listener_host              text not null default '0.0.0.0',
                        listener_port              integer not null,
                        listener_transport         text not null default 'PLAIN',
                        listener_client_auth       text not null default 'NONE',
                        target_host                text not null,
                        target_port                integer not null,
                        target_transport           text not null default 'PLAIN',
                        target_sni_host            text,
                        target_insecure_trust_all  integer not null default 0,
                        target_verify_hostname     integer not null default 1,
                        target_rewrite_host_header integer not null default 0
                    )
                    """);
        }
        writeSchemaVersion(1);
    }

    private void migrateToVersion2() throws SQLException {
        String[][] cols = {
            {"listener_tls_cert", "TEXT"}, {"listener_tls_key", "TEXT"},
            {"listener_tls_keystore", "TEXT"}, {"listener_tls_keystore_password", "TEXT"},
            {"listener_tls_keystore_type", "TEXT"}, {"listener_tls_truststore", "TEXT"},
            {"listener_tls_truststore_password", "TEXT"}, {"listener_tls_truststore_type", "TEXT"},
            {"target_tls_cert", "TEXT"}, {"target_tls_key", "TEXT"},
            {"target_tls_keystore", "TEXT"}, {"target_tls_keystore_password", "TEXT"},
            {"target_tls_keystore_type", "TEXT"}, {"target_tls_truststore", "TEXT"},
            {"target_tls_truststore_password", "TEXT"}, {"target_tls_truststore_type", "TEXT"},
        };
        for (String[] col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col[0] + " " + col[1]);
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(2);
    }

    private void migrateToVersion3() throws SQLException {
        createSessionExchangesTable();
        writeSchemaVersion(3);
    }

    private void migrateToVersion4() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE sessions ADD COLUMN notes TEXT");
        } catch (SQLException ignored) {
            // column already exists
        }
        writeSchemaVersion(4);
    }

    private void migrateToVersion5() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("""
                    create index if not exists idx_session_exchanges_started
                    on session_exchanges(started_at desc, session_id desc, exchange_index asc)
                    """);
        }
        writeSchemaVersion(5);
    }

    private void migrateToVersion6() throws SQLException {
        String[] cols = {
            "listener_tls_protocols", "listener_tls_ciphers",
            "target_tls_protocols", "target_tls_ciphers"
        };
        for (String col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col + " TEXT");
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(6);
    }

    private void migrateToVersion7() throws SQLException {
        String[] cols = {
            "listener_replay_tls_cert", "listener_replay_tls_key",
            "listener_replay_tls_keystore", "listener_replay_tls_keystore_password",
            "listener_replay_tls_keystore_type", "listener_replay_tls_truststore",
            "listener_replay_tls_truststore_password", "listener_replay_tls_truststore_type"
        };
        for (String col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col + " TEXT");
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(7);
    }

    private void migrateToVersion8() throws SQLException {
        String[] cols = {
            "request_delay_ms INTEGER NOT NULL DEFAULT 0",
            "response_delay_ms INTEGER NOT NULL DEFAULT 0"
        };
        for (String col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col);
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(8);
    }

    private void migrateToVersion9() throws SQLException {
        String[] cols = {"intercept_method", "intercept_path_contains"};
        for (String col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col + " TEXT");
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(9);
    }

    private void migrateToVersion10() throws SQLException {
        String[] cols = {
            "mock_status_code INTEGER NOT NULL DEFAULT 0",
            "mock_method TEXT",
            "mock_path_contains TEXT",
            "mock_headers TEXT",
            "mock_body TEXT"
        };
        for (String col : cols) {
            try (Statement st = connection.createStatement()) {
                st.execute("ALTER TABLE routes ADD COLUMN " + col);
            } catch (SQLException ignored) {
                // column already exists
            }
        }
        writeSchemaVersion(10);
    }

    private void migrateToVersion11() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE session_exchanges ADD COLUMN mocked INTEGER NOT NULL DEFAULT 0");
        } catch (SQLException ignored) {
            // column already exists
        }
        writeSchemaVersion(11);
    }

    private void migrateToVersion13() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE routes ADD COLUMN intercept_enabled INTEGER NOT NULL DEFAULT 0");
        } catch (SQLException ignored) {
            // column already exists
        }
        writeSchemaVersion(13);
    }

    private void migrateToVersion14() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE session_exchanges ADD COLUMN held_ms INTEGER");
        } catch (SQLException ignored) {
            // column already exists
        }
        List<String> sessionIds = new ArrayList<>();
        try (Statement select = connection.createStatement();
             ResultSet rs = select.executeQuery("""
                     select distinct session_id
                     from session_exchanges
                     """)) {
            while (rs.next()) {
                sessionIds.add(rs.getString("session_id"));
            }
        }
        for (String sessionId : sessionIds) {
            rebuildExchangeSummaries(sessionId);
        }
        writeSchemaVersion(14);
    }

    /** {@code sessions.failure_reason}, backfilled from the first failure event of each session. */
    private void migrateToVersion19() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("alter table sessions add column failure_reason text");
        } catch (SQLException exception) {
            if (!String.valueOf(exception.getMessage()).contains("duplicate column")) {
                throw exception;
            }
        }
        try (Statement statement = connection.createStatement()) {
            statement.executeUpdate("""
                    update sessions set failure_reason = (
                        select %s
                        from session_events ev
                        where ev.session_id = sessions.session_id and ev.type in (%s)
                        order by ev.timestamp asc
                        limit 1)
                    where failure_reason is null
                    """.formatted(failureReasonCaseSql("ev.type"), failureEventTypesSql()));
        }
        writeSchemaVersion(19);
    }

    private void migrateToVersion20() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("alter table sessions add column connection_timing_json text not null default '{}'");
        } catch (SQLException exception) {
            if (!String.valueOf(exception.getMessage()).contains("duplicate column")) {
                throw exception;
            }
        }
        writeSchemaVersion(20);
    }

    private static String failureReasonCaseSql(String typeColumn) {
        StringBuilder sql = new StringBuilder("case ").append(typeColumn);
        for (FailureReason reason : FailureReason.values()) {
            sql.append(" when '").append(reason.eventType()).append("' then '").append(reason.name()).append("'");
        }
        return sql.append(" end").toString();
    }

    private static String failureEventTypesSql() {
        return java.util.Arrays.stream(FailureReason.values())
                .map(reason -> "'" + reason.eventType() + "'")
                .collect(java.util.stream.Collectors.joining(", "));
    }

    private void migrateToVersion16() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("alter table sessions add column capture_truncated integer not null default 0");
        } catch (SQLException exception) {
            if (!String.valueOf(exception.getMessage()).contains("duplicate column")) {
                throw exception;
            }
        }
        writeSchemaVersion(16);
    }

    /** Compression flag, payload size before the capture limit and the message reassembled from fragments (and its size). */
    private void migrateToVersion18() throws SQLException {
        for (String column : List.of(
                "compressed integer not null default 0",
                "payload_length integer",
                "message_opcode integer",
                "message blob",
                "message_length integer")) {
            try (Statement statement = connection.createStatement()) {
                statement.execute("alter table websocket_frames add column " + column);
            } catch (SQLException exception) {
                if (!String.valueOf(exception.getMessage()).contains("duplicate column")) {
                    throw exception;
                }
            }
        }
        writeSchemaVersion(18);
    }

    private void migrateToVersion17() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    create table if not exists websocket_frames (
                        id integer primary key autoincrement,
                        session_id text not null,
                        seq integer not null,
                        direction text not null,
                        opcode integer not null,
                        fin integer not null,
                        length integer not null,
                        payload blob not null,
                        ts text not null,
                        foreign key (session_id) references sessions(session_id) on delete cascade
                    )
                    """);
            statement.execute("create index if not exists idx_websocket_frames_session_seq on websocket_frames(session_id, seq)");
        }
        writeSchemaVersion(17);
    }

    private void migrateToVersion15() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    create table if not exists route_targets (
                        route_id text not null,
                        target_id text not null,
                        position integer not null,
                        name text,
                        host text not null,
                        port integer not null,
                        transport text not null default 'PLAIN',
                        sni_host text,
                        insecure_trust_all integer not null default 0,
                        verify_hostname integer not null default 1,
                        rewrite_host_header integer not null default 0,
                        tls_cert text,
                        tls_key text,
                        tls_keystore text,
                        tls_keystore_password text,
                        tls_keystore_type text,
                        tls_truststore text,
                        tls_truststore_password text,
                        tls_truststore_type text,
                        tls_protocols text,
                        tls_ciphers text,
                        primary key (route_id, target_id),
                        foreign key (route_id) references routes(id) on delete cascade
                    )
                    """);
            statement.execute("create index if not exists idx_route_targets_route_pos on route_targets(route_id, position)");
        }
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE routes ADD COLUMN active_target_id TEXT");
        } catch (SQLException ignored) {
            // column already exists
        }
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    insert into route_targets (
                        route_id, target_id, position, name,
                        host, port, transport, sni_host,
                        insecure_trust_all, verify_hostname, rewrite_host_header,
                        tls_cert, tls_key, tls_keystore, tls_keystore_password, tls_keystore_type,
                        tls_truststore, tls_truststore_password, tls_truststore_type,
                        tls_protocols, tls_ciphers
                    )
                    select
                        id, 'default', 0, '',
                        target_host, target_port, target_transport, target_sni_host,
                        target_insecure_trust_all, target_verify_hostname, target_rewrite_host_header,
                        target_tls_cert, target_tls_key, target_tls_keystore, target_tls_keystore_password, target_tls_keystore_type,
                        target_tls_truststore, target_tls_truststore_password, target_tls_truststore_type,
                        target_tls_protocols, target_tls_ciphers
                    from routes
                    where not exists (select 1 from route_targets rt where rt.route_id = routes.id)
                    """);
            statement.execute("""
                    update routes
                    set active_target_id = 'default'
                    where active_target_id is null or active_target_id = ''
                    """);
        }
        writeSchemaVersion(15);
    }

    private void migrateToVersion12() throws SQLException {
        try (Statement st = connection.createStatement()) {
            st.execute("ALTER TABLE routes ADD COLUMN mock_rules_json TEXT");
        } catch (SQLException ignored) {
            // column already exists
        }

        record LegacyMock(String id, int statusCode, String method, String pathContains, String headers, String body) {
        }
        List<LegacyMock> legacyMocks = new ArrayList<>();
        try (Statement select = connection.createStatement();
             ResultSet rs = select.executeQuery("""
                     select id, mock_status_code, mock_method, mock_path_contains, mock_headers, mock_body
                     from routes
                     """)) {
            while (rs.next()) {
                legacyMocks.add(new LegacyMock(
                        rs.getString("id"),
                        rs.getInt("mock_status_code"),
                        rs.getString("mock_method"),
                        rs.getString("mock_path_contains"),
                        rs.getString("mock_headers"),
                        rs.getString("mock_body")));
            }
        }
        try (PreparedStatement update = connection.prepareStatement("update routes set mock_rules_json = ? where id = ?")) {
            for (LegacyMock legacy : legacyMocks) {
                List<MockRule> rules = legacy.statusCode() > 0
                        ? List.of(new MockRule(legacy.method(), legacy.pathContains(), legacy.statusCode(), legacy.headers(), legacy.body()))
                        : List.of();
                update.setString(1, writeMockRules(rules));
                update.setString(2, legacy.id());
                update.executeUpdate();
            }
        }
        writeSchemaVersion(12);
    }

    private void createSessionExchangesTable() throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("""
                    create table if not exists session_exchanges (
                        session_id text not null,
                        route_id text not null,
                        exchange_index integer not null,
                        started_at text,
                        ended_at text,
                        request_method text,
                        request_path text,
                        response_status_code text,
                        request_size_bytes integer,
                        response_size_bytes integer,
                        duration_ms integer,
                        status text not null default 'OPEN',
                        primary key (session_id, exchange_index),
                        foreign key (session_id) references sessions(session_id) on delete cascade
                    )
                    """);
            statement.execute("""
                    create index if not exists idx_session_exchanges_route_started
                    on session_exchanges(route_id, started_at desc, session_id desc, exchange_index asc)
                    """);
            statement.execute("""
                    create index if not exists idx_session_exchanges_route_method
                    on session_exchanges(route_id, request_method)
                    """);
            statement.execute("""
                    create index if not exists idx_session_exchanges_route_status
                    on session_exchanges(route_id, response_status_code)
                    """);
        }
    }

    private int detectLegacySchemaVersion() throws SQLException {
        if (!tableExists("sessions") && !tableExists("routes") && !tableExists("session_events")) {
            return 0;
        }
        if (tableExists("session_exchanges")) {
            writeSchemaVersion(3);
            return 3;
        }
        if (tableExists("routes") && columnExists("routes", "listener_tls_cert")) {
            writeSchemaVersion(2);
            return 2;
        }
        writeSchemaVersion(1);
        return 1;
    }

    private int readSchemaVersion() throws SQLException {
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("pragma user_version")) {
            return resultSet.next() ? resultSet.getInt(1) : 0;
        }
    }

    private void writeSchemaVersion(int version) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("pragma user_version = " + version);
        }
    }

    private boolean tableExists(String tableName) throws SQLException {
        try (PreparedStatement statement = connection.prepareStatement("""
                select 1
                from sqlite_master
                where type = 'table' and name = ?
                """)) {
            statement.setString(1, tableName);
            try (ResultSet resultSet = statement.executeQuery()) {
                return resultSet.next();
            }
        }
    }

    private boolean columnExists(String tableName, String columnName) throws SQLException {
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("pragma table_info(" + tableName + ")")) {
            while (resultSet.next()) {
                if (columnName.equalsIgnoreCase(resultSet.getString("name"))) {
                    return true;
                }
            }
            return false;
        }
    }

    public static Map<String, Long> holdDurations(List<SessionEvent> events) {
        Map<String, Instant> arrivals = new LinkedHashMap<>();
        Map<String, Long> durations = new LinkedHashMap<>();
        if (events == null || events.isEmpty()) {
            return durations;
        }
        for (SessionEvent event : events) {
            if (event == null || event.timestamp() == null) {
                continue;
            }
            if ("PAYLOAD".equals(event.type()) && event.pendingId() != null && !event.pendingId().isBlank()) {
                arrivals.putIfAbsent(event.pendingId(), event.timestamp());
            } else if ("PENDING_RELEASED".equals(event.type()) || "PENDING_DROPPED".equals(event.type())) {
                String pendingId = null;
                if (event.details() != null && event.details().get("pendingId") != null) {
                    pendingId = String.valueOf(event.details().get("pendingId"));
                } else if (event.pendingId() != null && !event.pendingId().isBlank()) {
                    pendingId = event.pendingId();
                }
                if (pendingId != null && !pendingId.isBlank()) {
                    Instant arrival = arrivals.get(pendingId);
                    if (arrival != null) {
                        long ms = Math.max(0L, java.time.Duration.between(arrival, event.timestamp()).toMillis());
                        durations.put(pendingId, ms);
                    }
                }
            }
        }
        return durations;
    }

    private void rebuildExchangeSummaries(String sessionId) {
        String routeId = routeIdForSession(sessionId);
        boolean sessionOpen = isSessionOpen(sessionId);
        List<SessionEvent> events = loadEvents(sessionId);
        Map<String, Long> holdDurations = holdDurations(events);
        List<PayloadChunk> chunks = payloadChunks(sessionId);
        List<PayloadMessageSummary> requests = summarizePayloadMessages(chunks, Direction.CLIENT_TO_TARGET);
        List<PayloadMessageSummary> responses = summarizePayloadMessages(chunks, Direction.TARGET_TO_CLIENT);
        try (PreparedStatement delete = connection.prepareStatement("delete from session_exchanges where session_id = ?");
             PreparedStatement insert = connection.prepareStatement("""
                     insert into session_exchanges (
                         session_id,
                         route_id,
                         exchange_index,
                         started_at,
                         ended_at,
                         request_method,
                         request_path,
                         response_status_code,
                         request_size_bytes,
                         response_size_bytes,
                         duration_ms,
                         status,
                         mocked,
                         held_ms
                     ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                     """)) {
            delete.setString(1, sessionId);
            delete.executeUpdate();

            for (int index = 0; index < requests.size(); index++) {
                PayloadMessageSummary request = requests.get(index);
                PayloadMessageSummary response = index < responses.size() ? responses.get(index) : null;
                Long heldMs = request.pendingId() != null ? holdDurations.get(request.pendingId()) : null;
                Long durationMs = requestDuration(request, response, heldMs);
                insert.setString(1, sessionId);
                insert.setString(2, routeId);
                insert.setInt(3, index);
                setInstant(insert, 4, request.timestamp());
                setInstant(insert, 5, response == null ? null : response.timestamp());
                insert.setString(6, request.requestMethod());
                insert.setString(7, request.requestPath());
                insert.setString(8, response == null ? "" : response.responseStatusCode());
                insert.setInt(9, request.size());
                if (response == null) {
                    insert.setNull(10, Types.INTEGER);
                    insert.setNull(11, Types.INTEGER);
                    insert.setString(12, sessionOpen ? "OPEN" : "CLOSED");
                } else {
                    insert.setInt(10, response.size());
                    if (durationMs == null) {
                        insert.setNull(11, Types.INTEGER);
                    } else {
                        insert.setLong(11, durationMs);
                    }
                    insert.setString(12, "COMPLETE");
                }
                insert.setBoolean(13, response != null && response.mocked());
                if (heldMs == null) {
                    insert.setNull(14, Types.INTEGER);
                } else {
                    insert.setLong(14, heldMs);
                }
                insert.executeUpdate();
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to rebuild exchange summaries for session " + sessionId, exception);
        }
    }

    private boolean isSessionOpen(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("select status from sessions where session_id = ?")) {
            statement.setString(1, sessionId);
            try (ResultSet rs = statement.executeQuery()) {
                return rs.next() && "OPEN".equalsIgnoreCase(rs.getString("status"));
            }
        } catch (SQLException exception) {
            return true;
        }
    }

    private void backfillMissingExchangeSummaries() {
        if (backfillComplete) {
            return;
        }
        try (PreparedStatement statement = connection.prepareStatement("""
                select s.session_id
                from sessions s
                where exists (
                    select 1
                    from session_events e
                    where e.session_id = s.session_id
                      and e.type = 'PAYLOAD'
                )
                and not exists (
                    select 1
                    from session_exchanges x
                    where x.session_id = s.session_id
                )
                order by s.started_at asc
                """);
             ResultSet resultSet = statement.executeQuery()) {
            List<String> sessionIds = new ArrayList<>();
            while (resultSet.next()) {
                sessionIds.add(resultSet.getString("session_id"));
            }
            for (String sessionId : sessionIds) {
                rebuildExchangeSummaries(sessionId);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to backfill exchange summaries", exception);
        }
        backfillComplete = true;
    }

    private void closeOpenExchangeSummaries(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("""
                update session_exchanges
                set status = 'CLOSED'
                where session_id = ?
                  and status = 'OPEN'
                """)) {
            statement.setString(1, sessionId);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to close exchange summaries for session " + sessionId, exception);
        }
    }

    private static List<PayloadMessageSummary> summarizePayloadMessages(List<PayloadChunk> chunks, Direction direction) {
        java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
        List<Integer> chunkOffsets = new ArrayList<>();
        List<Instant> chunkTimestamps = new ArrayList<>();
        List<Boolean> chunkMocked = new ArrayList<>();
        List<String> chunkPendingIds = new ArrayList<>();
        Instant latestTimestamp = null;
        boolean anyMocked = false;
        String firstPendingId = null;

        for (PayloadChunk chunk : chunks) {
            if (chunk.direction() != direction) {
                continue;
            }
            chunkOffsets.add(buffer.size());
            chunkTimestamps.add(chunk.timestamp());
            chunkMocked.add(chunk.mocked());
            chunkPendingIds.add(chunk.pendingId());
            buffer.writeBytes(chunk.bytes());
            latestTimestamp = chunk.timestamp();
            anyMocked = anyMocked || chunk.mocked();
            if (firstPendingId == null && chunk.pendingId() != null && !chunk.pendingId().isBlank()) {
                firstPendingId = chunk.pendingId();
            }
        }

        if (latestTimestamp == null) {
            return List.of();
        }

        byte[] payload = buffer.toByteArray();
        List<byte[]> messages = splitHttpMessages(payload);
        if (messages.size() <= 1) {
            return List.of(parsePayloadSummary(payload, latestTimestamp, anyMocked, firstPendingId));
        }

        int messageOffset = 0;
        List<PayloadMessageSummary> summaries = new ArrayList<>();
        for (byte[] message : messages) {
            Instant timestamp = timestampAtOffset(messageOffset, chunkOffsets, chunkTimestamps, latestTimestamp);
            boolean mocked = mockedAtOffset(messageOffset, chunkOffsets, chunkMocked);
            String pendingId = pendingIdAtOffset(messageOffset, chunkOffsets, chunkPendingIds);
            summaries.add(parsePayloadSummary(message, timestamp, mocked, pendingId));
            messageOffset += message.length;
        }
        return summaries;
    }

    private static List<byte[]> splitHttpMessages(byte[] payload) {
        List<byte[]> messages = new ArrayList<>();
        int offset = 0;
        while (offset < payload.length) {
            int next = nextMessageEnd(payload, offset);
            if (next <= offset) {
                break;
            }
            byte[] message = java.util.Arrays.copyOfRange(payload, offset, next);
            if (!looksLikeHttpStartLine(message)) {
                break;
            }
            messages.add(message);
            offset = next;
        }
        if (messages.isEmpty()) {
            messages.add(payload);
        }
        return messages;
    }

    private static int nextMessageEnd(byte[] payload, int start) {
        String latin1 = new String(payload, start, payload.length - start, StandardCharsets.ISO_8859_1);
        int headerEndRelative = latin1.indexOf("\r\n\r\n");
        if (headerEndRelative < 0) {
            return payload.length;
        }
        int headerEnd = start + headerEndRelative;
        String headers = latin1.substring(0, headerEndRelative);
        int contentLength = headerValue(headers, "content-length");
        boolean chunked = headerContains(headers, "transfer-encoding", "chunked");
        int bodyStart = headerEnd + 4;
        int messageEnd = chunked
                ? chunkedMessageEnd(payload, bodyStart)
                : bodyStart + Math.max(contentLength, 0);
        return Math.min(messageEnd, payload.length);
    }

    private static int headerValue(String headers, String name) {
        String[] lines = headers.split("\r\n");
        for (int index = 1; index < lines.length; index++) {
            String line = lines[index];
            int separator = line.indexOf(':');
            if (separator <= 0) {
                continue;
            }
            if (line.substring(0, separator).trim().equalsIgnoreCase(name)) {
                try {
                    return Integer.parseInt(line.substring(separator + 1).trim());
                } catch (NumberFormatException ignored) {
                    return 0;
                }
            }
        }
        return 0;
    }

    private static boolean headerContains(String headers, String name, String expectedValue) {
        String[] lines = headers.split("\r\n");
        for (int index = 1; index < lines.length; index++) {
            String line = lines[index];
            int separator = line.indexOf(':');
            if (separator <= 0) {
                continue;
            }
            String headerName = line.substring(0, separator).trim();
            String headerValue = line.substring(separator + 1).trim().toLowerCase(java.util.Locale.ROOT);
            if (headerName.equalsIgnoreCase(name) && headerValue.contains(expectedValue)) {
                return true;
            }
        }
        return false;
    }

    private static int chunkedMessageEnd(byte[] payload, int bodyStart) {
        int offset = bodyStart;
        while (offset < payload.length) {
            int lineEnd = indexOf(payload, offset, "\r\n".getBytes(StandardCharsets.ISO_8859_1));
            if (lineEnd < 0) {
                return payload.length;
            }
            String sizeLine = new String(payload, offset, lineEnd - offset, StandardCharsets.ISO_8859_1).trim();
            int separator = sizeLine.indexOf(';');
            String sizeToken = separator >= 0 ? sizeLine.substring(0, separator) : sizeLine;
            int chunkSize;
            try {
                chunkSize = Integer.parseInt(sizeToken.trim(), 16);
            } catch (NumberFormatException ignored) {
                return payload.length;
            }
            offset = lineEnd + 2;
            if (chunkSize == 0) {
                if (offset + 1 < payload.length && payload[offset] == '\r' && payload[offset + 1] == '\n') {
                    return offset + 2;
                }
                int trailersEnd = indexOf(payload, offset, "\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1));
                return trailersEnd >= 0 ? trailersEnd + 4 : payload.length;
            }
            offset += chunkSize + 2;
        }
        return payload.length;
    }

    private static boolean looksLikeHttpStartLine(byte[] message) {
        int lineEnd = indexOf(message, 0, "\r\n".getBytes(StandardCharsets.ISO_8859_1));
        if (lineEnd < 0) {
            lineEnd = indexOf(message, 0, "\n".getBytes(StandardCharsets.ISO_8859_1));
        }
        if (lineEnd <= 0) {
            return false;
        }
        String startLine = new String(message, 0, lineEnd, StandardCharsets.ISO_8859_1);
        if (startLine.startsWith("HTTP/")) {
            return true;
        }
        int separator = startLine.indexOf(' ');
        if (separator <= 0) {
            return false;
        }
        return HTTP_METHODS.contains(startLine.substring(0, separator));
    }

    private static PayloadMessageSummary parsePayloadSummary(byte[] payload, Instant timestamp, boolean mocked, String pendingId) {
        int lineEnd = indexOf(payload, 0, "\r\n".getBytes(StandardCharsets.ISO_8859_1));
        if (lineEnd < 0) {
            lineEnd = indexOf(payload, 0, "\n".getBytes(StandardCharsets.ISO_8859_1));
        }
        int startLineLength = lineEnd < 0 ? payload.length : lineEnd;
        String startLine = new String(payload, 0, startLineLength, StandardCharsets.ISO_8859_1);
        String requestMethod = "";
        String requestPath = "";
        String responseStatusCode = "";

        if (startLine.startsWith("HTTP/")) {
            String[] parts = startLine.split(" ", 3);
            responseStatusCode = parts.length >= 2 ? parts[1] : "";
        } else {
            String[] parts = startLine.split(" ", 3);
            if (parts.length == 3) {
                requestMethod = parts[0];
                String target = parts[1];
                int querySeparator = target.indexOf('?');
                requestPath = querySeparator >= 0 ? target.substring(0, querySeparator) : target;
            }
        }

        return new PayloadMessageSummary(timestamp, payload.length, requestMethod, requestPath, responseStatusCode, mocked, pendingId);
    }

    private static Instant timestampAtOffset(int offset, List<Integer> chunkOffsets, List<Instant> chunkTimestamps, Instant fallback) {
        Instant result = fallback;
        for (int index = 0; index < chunkOffsets.size(); index++) {
            if (chunkOffsets.get(index) <= offset) {
                result = chunkTimestamps.get(index);
            } else {
                break;
            }
        }
        return result;
    }

    private static boolean mockedAtOffset(int offset, List<Integer> chunkOffsets, List<Boolean> chunkMocked) {
        boolean result = false;
        for (int index = 0; index < chunkOffsets.size(); index++) {
            if (chunkOffsets.get(index) <= offset) {
                result = chunkMocked.get(index);
            } else {
                break;
            }
        }
        return result;
    }

    private static String pendingIdAtOffset(int offset, List<Integer> chunkOffsets, List<String> chunkPendingIds) {
        String result = null;
        for (int index = 0; index < chunkOffsets.size(); index++) {
            if (chunkOffsets.get(index) <= offset) {
                result = chunkPendingIds.get(index);
            } else {
                break;
            }
        }
        return result;
    }

    private static Long requestDuration(PayloadMessageSummary request, PayloadMessageSummary response, Long heldMs) {
        if (request == null || response == null || request.timestamp() == null || response.timestamp() == null
                || response.timestamp().isBefore(request.timestamp())) {
            return null;
        }
        long rawMs = java.time.Duration.between(request.timestamp(), response.timestamp()).toMillis();
        if (heldMs == null || heldMs <= 0) {
            return rawMs;
        }
        return Math.max(0L, rawMs - heldMs);
    }

    private static void setInstant(PreparedStatement statement, int index, Instant value) throws SQLException {
        if (value == null) {
            statement.setNull(index, Types.VARCHAR);
        } else {
            statement.setString(index, value.toString());
        }
    }

    private static int indexOf(byte[] haystack, int start, byte[] needle) {
        outer:
        for (int index = start; index <= haystack.length - needle.length; index++) {
            for (int probe = 0; probe < needle.length; probe++) {
                if (haystack[index + probe] != needle[probe]) {
                    continue outer;
                }
            }
            return index;
        }
        return -1;
    }

    private static String emptyIfNull(String value) {
        return value == null ? "" : value;
    }

    private record PayloadMessageSummary(
            Instant timestamp,
            int size,
            String requestMethod,
            String requestPath,
            String responseStatusCode,
            boolean mocked,
            String pendingId) {
    }

    private Map<String, Object> mapRequestRow(ResultSet rs) throws SQLException {
        String sessionId = rs.getString("session_id");
        String sessionStatus = rs.getString("session_status");
        String exchangeStatus = rs.getString("exchange_status");
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("sessionId", sessionId);
        row.put("routeId", rs.getString("route_id"));
        row.put("startedAt", parseInstant(rs.getString("started_at")));
        row.put("endedAt", parseInstant(rs.getString("ended_at")));
        row.put("status", sessionStatus);
        row.put("clientAddress", rs.getString("client_address"));
        row.put("listenerAddress", rs.getString("listener_address"));
        row.put("captureTruncated", rs.getInt("capture_truncated") == 1);
        row.put("websocket", rs.getInt("websocket") == 1);
        row.put("targetAddress", rs.getString("target_address"));
        int exchangeIndex = rs.getInt("exchange_index");
        row.put("exchangeIndex", rs.wasNull() ? null : exchangeIndex);
        row.put("requestMethod", emptyIfNull(rs.getString("request_method")));
        row.put("requestPath", emptyIfNull(rs.getString("request_path")));
        row.put("responseStatusCode", emptyIfNull(rs.getString("response_status_code")));
        long durationMs = rs.getLong("duration_ms");
        if (!rs.wasNull()) {
            row.put("durationMs", durationMs);
        }
        long heldMs = rs.getLong("held_ms");
        row.put("heldMs", rs.wasNull() ? null : heldMs);
        long responseSize = rs.getLong("response_size_bytes");
        if (!rs.wasNull()) {
            row.put("responseSizeBytes", responseSize);
        }
        row.put("live", "OPEN".equalsIgnoreCase(sessionStatus) && "OPEN".equalsIgnoreCase(exchangeStatus));
        row.put("mocked", rs.getBoolean("mocked"));
        row.put("failureReason", rs.getString("failure_reason"));
        return row;
    }

    private static void setParam(PreparedStatement stmt, int index, Object value) throws SQLException {
        if (value instanceof String s) {
            stmt.setString(index, s);
        } else if (value instanceof Integer iv) {
            stmt.setInt(index, iv);
        } else if (value instanceof Long lv) {
            stmt.setLong(index, lv);
        } else {
            stmt.setObject(index, value);
        }
    }

    private void mergeTlsDetails(String sessionId, boolean inbound, Map<String, Object> details) {
        String column = inbound ? "inbound_tls_json" : "outbound_tls_json";
        try (PreparedStatement select = connection.prepareStatement("select " + column + " from sessions where session_id = ?");
             PreparedStatement update = connection.prepareStatement("update sessions set " + column + " = ? where session_id = ?")) {
            select.setString(1, sessionId);
            Map<String, Object> merged = new LinkedHashMap<>();
            try (ResultSet resultSet = select.executeQuery()) {
                if (resultSet.next()) {
                    merged.putAll(readMap(resultSet.getString(1)));
                }
            }
            merged.putAll(details);
            update.setString(1, writeJson(merged));
            update.setString(2, sessionId);
            update.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to update TLS metadata for session " + sessionId, exception);
        }
    }

    private void insertEvent(String sessionId, SessionEvent event, byte[] payloadBytes) {
        try (PreparedStatement statement = connection.prepareStatement("""
                insert into session_events (
                    session_id,
                    event_id,
                    type,
                    timestamp,
                    direction,
                    size,
                    payload_path,
                    preview_text,
                    preview_hex,
                    pending_id,
                    details_json,
                    payload_bytes
                ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """)) {
            statement.setString(1, sessionId);
            statement.setString(2, event.eventId());
            statement.setString(3, event.type());
            statement.setString(4, event.timestamp().toString());
            if (event.direction() == null) {
                statement.setNull(5, Types.VARCHAR);
            } else {
                statement.setString(5, event.direction().name());
            }
            statement.setInt(6, event.size());
            statement.setString(7, event.payloadPath());
            statement.setString(8, event.previewText());
            statement.setString(9, event.previewHex());
            statement.setString(10, event.pendingId());
            statement.setString(11, writeJson(stripBase64(event.details())));
            if (payloadBytes == null) {
                statement.setNull(12, Types.BLOB);
            } else {
                statement.setBytes(12, payloadBytes);
            }
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to persist event " + event.eventId() + " for session " + sessionId, exception);
        }
    }

    private List<SessionEvent> loadEvents(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    event_id,
                    type,
                    timestamp,
                    direction,
                    size,
                    payload_path,
                    preview_text,
                    preview_hex,
                    pending_id,
                    details_json,
                    payload_bytes
                from session_events
                where session_id = ?
                order by timestamp asc, event_id asc
                """)) {
            statement.setString(1, sessionId);
            try (ResultSet resultSet = statement.executeQuery()) {
                List<SessionEvent> events = new ArrayList<>();
                while (resultSet.next()) {
                    events.add(mapEvent(resultSet));
                }
                return events;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load events for session " + sessionId, exception);
        }
    }

    public synchronized List<SessionEvent> listPayloadEventsForDirection(String sessionId, Direction direction) {
        try (PreparedStatement statement = connection.prepareStatement("""
                select
                    event_id,
                    type,
                    timestamp,
                    direction,
                    size,
                    payload_path,
                    preview_text,
                    preview_hex,
                    pending_id,
                    details_json,
                    payload_bytes
                from session_events
                where session_id = ? and type = 'PAYLOAD' and direction = ?
                order by timestamp asc, event_id asc
                """)) {
            statement.setString(1, sessionId);
            statement.setString(2, direction.name());
            try (ResultSet resultSet = statement.executeQuery()) {
                List<SessionEvent> events = new ArrayList<>();
                while (resultSet.next()) {
                    events.add(mapEvent(resultSet));
                }
                return events;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load payload events for session " + sessionId, exception);
        }
    }

    private SessionEvent mapEvent(ResultSet resultSet) throws SQLException {
        Map<String, Object> details = readMap(resultSet.getString("details_json"));
        byte[] payloadBytes = resultSet.getBytes("payload_bytes");
        if (payloadBytes != null) {
            details.put("base64", Base64.getEncoder().encodeToString(payloadBytes));
        }
        String direction = resultSet.getString("direction");
        return new SessionEvent(
                resultSet.getString("event_id"),
                resultSet.getString("type"),
                parseInstant(resultSet.getString("timestamp")),
                direction == null ? null : Direction.valueOf(direction),
                resultSet.getInt("size"),
                resultSet.getString("payload_path"),
                resultSet.getString("preview_text"),
                resultSet.getString("preview_hex"),
                resultSet.getString("pending_id"),
                details);
    }

    private void requireSessionExists(String sessionId) {
        try (PreparedStatement statement = connection.prepareStatement("select 1 from sessions where session_id = ?")) {
            statement.setString(1, sessionId);
            try (ResultSet resultSet = statement.executeQuery()) {
                if (!resultSet.next()) {
                    throw new IllegalArgumentException("Unknown session: " + sessionId);
                }
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to verify session " + sessionId, exception);
        }
    }

    private void publishChange(SessionChangeEvent event) {
        for (SessionChangeListener listener : changeListeners) {
            listener.onSessionChange(event);
        }
    }

    private void submitWrite(Runnable action) {
        if (closing.get()) {
            return;
        }
        try {
            writeExecutor.execute(() -> {
                if (closing.get()) {
                    return;
                }
                try {
                    action.run();
                } catch (IllegalStateException exception) {
                    if (!closing.get()) {
                        throw exception;
                    }
                }
            });
        } catch (RejectedExecutionException exception) {
            if (!closing.get()) {
                throw new IllegalStateException("Session store is shutting down", exception);
            }
        }
    }

    private int pendingCount(String sessionId) {
        int count = 0;
        for (PendingPayload pendingPayload : pendingPayloads.values()) {
            if (pendingPayload.sessionId().equals(sessionId)) {
                count++;
            }
        }
        return count;
    }

    private String nextEventId() {
        return "e-" + ids.incrementAndGet() + "-" + UUID.randomUUID().toString().substring(0, 8);
    }

    /** "%text%" for a LIKE ... escape '\\' match, with the wildcards in {@code text} escaped. */
    private static String likePattern(String text) {
        return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    private Map<String, Object> readMap(String json) {
        if (json == null || json.isBlank()) {
            return new LinkedHashMap<>();
        }
        try {
            return objectMapper.readValue(json, MAP_TYPE);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read JSON payload", exception);
        }
    }

    private String writeJson(Map<String, Object> value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to write JSON payload", exception);
        }
    }

    private List<MockRule> readMockRules(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            return objectMapper.readValue(json, MOCK_RULES_TYPE);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read mock rules JSON", exception);
        }
    }

    private String writeMockRules(List<MockRule> rules) {
        try {
            return objectMapper.writeValueAsString(rules);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to write mock rules JSON", exception);
        }
    }

    private static Map<String, Object> stripBase64(Map<String, Object> details) {
        Map<String, Object> cleaned = new LinkedHashMap<>(details);
        cleaned.remove("base64");
        return cleaned;
    }

    private static Instant parseInstant(String value) {
        return value == null || value.isBlank() ? null : Instant.parse(value);
    }

    private static String previewUtf8(byte[] payload) {
        String text = new String(payload, StandardCharsets.UTF_8).replaceAll("[\\p{Cntrl}&&[^\r\n\t]]", ".");
        return text.substring(0, Math.min(120, text.length()));
    }

    private static String previewHex(byte[] payload) {
        int limit = Math.min(payload.length, 48);
        StringBuilder builder = new StringBuilder(limit * 3);
        for (int index = 0; index < limit; index++) {
            builder.append(String.format("%02x", payload[index]));
            if (index < limit - 1) {
                builder.append(' ');
            }
        }
        if (payload.length > limit) {
            builder.append(" ...");
        }
        return builder.toString();
    }

    public synchronized int countSessions() {
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("select count(*) from sessions")) {
            return resultSet.next() ? resultSet.getInt(1) : 0;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to count sessions", exception);
        }
    }

    public int pendingCount() {
        return pendingPayloads.size();
    }

    public synchronized int countRoutes() {
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("select count(*) from routes")) {
            return resultSet.next() ? resultSet.getInt(1) : 0;
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to count routes", exception);
        }
    }

    public synchronized List<RouteConfig> loadRoutes() {
        try {
            Map<String, List<TargetConfig>> targetsByRouteId = loadAllRouteTargets();
            try (Statement statement = connection.createStatement();
                 ResultSet resultSet = statement.executeQuery("select * from routes")) {
                List<RouteConfig> routes = new ArrayList<>();
                while (resultSet.next()) {
                    routes.add(mapRoute(resultSet, targetsByRouteId));
                }
                return routes;
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to load routes", exception);
        }
    }

    public synchronized void insertRoute(RouteConfig route) {
        try {
            connection.setAutoCommit(false);
            try {
                try (PreparedStatement statement = connection.prepareStatement("""
                        insert into routes (
                            id, listener_host, listener_port, listener_transport, listener_client_auth,
                            target_host, target_port, target_transport, target_sni_host,
                            target_insecure_trust_all, target_verify_hostname, target_rewrite_host_header,
                            listener_tls_cert, listener_tls_key, listener_tls_keystore,
                            listener_tls_keystore_password, listener_tls_keystore_type,
                            listener_tls_truststore, listener_tls_truststore_password, listener_tls_truststore_type,
                            target_tls_cert, target_tls_key, target_tls_keystore,
                            target_tls_keystore_password, target_tls_keystore_type,
                            target_tls_truststore, target_tls_truststore_password, target_tls_truststore_type,
                            listener_tls_protocols, listener_tls_ciphers,
                            target_tls_protocols, target_tls_ciphers,
                            listener_replay_tls_cert, listener_replay_tls_key, listener_replay_tls_keystore,
                            listener_replay_tls_keystore_password, listener_replay_tls_keystore_type,
                            listener_replay_tls_truststore, listener_replay_tls_truststore_password, listener_replay_tls_truststore_type,
                            request_delay_ms, response_delay_ms,
                            intercept_method, intercept_path_contains,
                            mock_rules_json, intercept_enabled, active_target_id
                        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """)) {
                    setRouteParams(statement, route);
                    statement.executeUpdate();
                }
                replaceRouteTargets(route.id(), route.targets());
                connection.commit();
            } catch (SQLException exception) {
                connection.rollback();
                throw exception;
            } finally {
                connection.setAutoCommit(true);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to insert route " + route.id(), exception);
        }
    }

    public synchronized void updateRoute(RouteConfig route) {
        try {
            connection.setAutoCommit(false);
            try {
                try (PreparedStatement statement = connection.prepareStatement("""
                        update routes set
                            listener_host = ?, listener_port = ?, listener_transport = ?, listener_client_auth = ?,
                            target_host = ?, target_port = ?, target_transport = ?, target_sni_host = ?,
                            target_insecure_trust_all = ?, target_verify_hostname = ?, target_rewrite_host_header = ?,
                            listener_tls_cert = ?, listener_tls_key = ?, listener_tls_keystore = ?,
                            listener_tls_keystore_password = ?, listener_tls_keystore_type = ?,
                            listener_tls_truststore = ?, listener_tls_truststore_password = ?, listener_tls_truststore_type = ?,
                            target_tls_cert = ?, target_tls_key = ?, target_tls_keystore = ?,
                            target_tls_keystore_password = ?, target_tls_keystore_type = ?,
                            target_tls_truststore = ?, target_tls_truststore_password = ?, target_tls_truststore_type = ?,
                            listener_tls_protocols = ?, listener_tls_ciphers = ?,
                            target_tls_protocols = ?, target_tls_ciphers = ?,
                            listener_replay_tls_cert = ?, listener_replay_tls_key = ?, listener_replay_tls_keystore = ?,
                            listener_replay_tls_keystore_password = ?, listener_replay_tls_keystore_type = ?,
                            listener_replay_tls_truststore = ?, listener_replay_tls_truststore_password = ?, listener_replay_tls_truststore_type = ?,
                            request_delay_ms = ?, response_delay_ms = ?,
                            intercept_method = ?, intercept_path_contains = ?,
                            mock_rules_json = ?, intercept_enabled = ?, active_target_id = ?
                        where id = ?
                        """)) {
                    statement.setString(1, route.listener().host());
                    statement.setInt(2, route.listener().port());
                    statement.setString(3, route.listener().transportMode().name());
                    statement.setString(4, route.listener().clientAuthMode().name());
                    statement.setString(5, route.target().host());
                    statement.setInt(6, route.target().port());
                    statement.setString(7, route.target().transportMode().name());
                    setNullableString(statement, 8, route.target().sniHost());
                    statement.setInt(9, route.target().insecureTrustAll() ? 1 : 0);
                    statement.setInt(10, route.target().verifyHostname() ? 1 : 0);
                    statement.setInt(11, route.target().rewriteHostHeader() ? 1 : 0);
                    setTlsMaterialParams(statement, 12, route.listener().tlsMaterial());
                    setTlsMaterialParams(statement, 20, route.target().tlsMaterial());
                    setStringListParam(statement, 28, route.listener().enabledProtocols());
                    setStringListParam(statement, 29, route.listener().enabledCiphers());
                    setStringListParam(statement, 30, route.target().enabledProtocols());
                    setStringListParam(statement, 31, route.target().enabledCiphers());
                    setTlsMaterialParams(statement, 32, route.listener().replayIdentity());
                    statement.setInt(40, route.requestDelayMs());
                    statement.setInt(41, route.responseDelayMs());
                    setNullableString(statement, 42, route.interceptMethod());
                    setNullableString(statement, 43, route.interceptPathContains());
                    statement.setString(44, writeMockRules(route.mockRules()));
                    statement.setInt(45, route.interceptEnabled() ? 1 : 0);
                    statement.setString(46, route.activeTargetId());
                    statement.setString(47, route.id());
                    statement.executeUpdate();
                }
                replaceRouteTargets(route.id(), route.targets());
                connection.commit();
            } catch (SQLException exception) {
                connection.rollback();
                throw exception;
            } finally {
                connection.setAutoCommit(true);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to update route " + route.id(), exception);
        }
    }

    private void replaceRouteTargets(String routeId, List<TargetConfig> targets) throws SQLException {
        try (PreparedStatement delete = connection.prepareStatement("delete from route_targets where route_id = ?")) {
            delete.setString(1, routeId);
            delete.executeUpdate();
        }
        try (PreparedStatement insert = connection.prepareStatement("""
                insert into route_targets (
                    route_id, target_id, position, name,
                    host, port, transport, sni_host,
                    insecure_trust_all, verify_hostname, rewrite_host_header,
                    tls_cert, tls_key, tls_keystore, tls_keystore_password, tls_keystore_type,
                    tls_truststore, tls_truststore_password, tls_truststore_type,
                    tls_protocols, tls_ciphers
                ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """)) {
            for (int index = 0; index < targets.size(); index++) {
                TargetConfig target = targets.get(index);
                insert.setString(1, routeId);
                insert.setString(2, target.id());
                insert.setInt(3, index);
                setNullableString(insert, 4, target.name());
                insert.setString(5, target.host());
                insert.setInt(6, target.port());
                insert.setString(7, target.transportMode().name());
                setNullableString(insert, 8, target.sniHost());
                insert.setInt(9, target.insecureTrustAll() ? 1 : 0);
                insert.setInt(10, target.verifyHostname() ? 1 : 0);
                insert.setInt(11, target.rewriteHostHeader() ? 1 : 0);
                setTlsMaterialParams(insert, 12, target.tlsMaterial());
                setStringListParam(insert, 20, target.enabledProtocols());
                setStringListParam(insert, 21, target.enabledCiphers());
                insert.executeUpdate();
            }
        }
    }

    private Map<String, List<TargetConfig>> loadAllRouteTargets() throws SQLException {
        Map<String, List<TargetConfig>> result = new LinkedHashMap<>();
        try (Statement statement = connection.createStatement();
             ResultSet rs = statement.executeQuery("select * from route_targets order by route_id asc, position asc")) {
            while (rs.next()) {
                String routeId = rs.getString("route_id");
                TargetConfig target = new TargetConfig(
                        rs.getString("target_id"),
                        rs.getString("name"),
                        rs.getString("host"),
                        rs.getInt("port"),
                        TransportMode.valueOf(rs.getString("transport")),
                        rs.getString("sni_host"),
                        rs.getInt("insecure_trust_all") == 1,
                        rs.getInt("verify_hostname") == 1,
                        rs.getInt("rewrite_host_header") == 1,
                        readTlsMaterialWithPrefix(rs, ""),
                        readStringListColumn(rs, "tls_protocols"),
                        readStringListColumn(rs, "tls_ciphers"));
                result.computeIfAbsent(routeId, ignored -> new ArrayList<>()).add(target);
            }
        }
        return result;
    }

    public synchronized void updateRouteActiveTarget(String routeId, String activeTargetId) {
        try (PreparedStatement statement = connection.prepareStatement(
                "update routes set active_target_id = ? where id = ?")) {
            statement.setString(1, activeTargetId);
            statement.setString(2, routeId);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to update active target for route " + routeId, exception);
        }
    }

    /**
     * Removes closed sessions (with their events and exchanges, via cascading foreign keys).
     * Open sessions and sessions with pending intercepts are never removed.
     *
     * @param olderThan   remove closed sessions that started before this instant; {@code null} disables the check.
     * @param maxSessions keep at most this many sessions by removing the oldest closed ones; {@code null} disables it.
     * @return number of removed sessions.
     */
    public synchronized int pruneSessions(Instant olderThan, Integer maxSessions) {
        if (olderThan == null && maxSessions == null) {
            return 0;
        }
        java.util.Set<String> pendingSessionIds = pendingPayloads.values().stream()
                .map(PendingPayload::sessionId)
                .collect(java.util.stream.Collectors.toSet());
        record Candidate(String sessionId, Instant startedAt) {
        }
        List<Candidate> deletable = new ArrayList<>();
        int total = 0;
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("select session_id, started_at, status from sessions")) {
            while (resultSet.next()) {
                total++;
                String sessionId = resultSet.getString("session_id");
                Instant startedAt = parseInstantOrNull(resultSet.getString("started_at"));
                if (!"OPEN".equalsIgnoreCase(resultSet.getString("status"))
                        && !pendingSessionIds.contains(sessionId)
                        && startedAt != null) {
                    deletable.add(new Candidate(sessionId, startedAt));
                }
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list sessions for retention", exception);
        }
        deletable.sort(java.util.Comparator.comparing(Candidate::startedAt));

        java.util.Set<String> toDelete = new java.util.LinkedHashSet<>();
        if (olderThan != null) {
            for (Candidate candidate : deletable) {
                if (candidate.startedAt().isBefore(olderThan)) {
                    toDelete.add(candidate.sessionId());
                }
            }
        }
        if (maxSessions != null) {
            int remaining = total - toDelete.size();
            for (Candidate candidate : deletable) {
                if (remaining <= maxSessions) {
                    break;
                }
                if (toDelete.add(candidate.sessionId())) {
                    remaining--;
                }
            }
        }

        if (!toDelete.isEmpty()) {
            deleteSessionsByIds(toDelete);
        }
        lastPrune = new PruneResult(Instant.now(), toDelete.size());
        if (!toDelete.isEmpty()) {
            publishChange(new SessionChangeEvent(
                    "sessions-pruned", null, null, lastPrune.prunedAt(), String.valueOf(toDelete.size())));
        }
        return toDelete.size();
    }

    /** Route id given to imported sessions whose original route does not exist in this instance. */
    public static final String IMPORTED_ROUTE_ID = "imported";

    /**
     * Copies stored sessions with their events and raw payload bytes.
     *
     * @param routeId only sessions of this route; {@code null} exports every route.
     * @param from    only sessions started at or after this instant; {@code null} disables the bound.
     * @param to      only sessions started at or before this instant; {@code null} disables the bound.
     */
    public synchronized ExportBundle exportSessions(String routeId, Instant from, Instant to) {
        List<ExportBundle.SessionInfo> infos = new ArrayList<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("select * from sessions order by started_at, session_id")) {
            while (resultSet.next()) {
                Instant startedAt = parseInstantOrNull(resultSet.getString("started_at"));
                String sessionRouteId = resultSet.getString("route_id");
                if (startedAt == null
                        || (routeId != null && !routeId.equals(sessionRouteId))
                        || (from != null && startedAt.isBefore(from))
                        || (to != null && startedAt.isAfter(to))) {
                    continue;
                }
                infos.add(new ExportBundle.SessionInfo(
                        resultSet.getString("session_id"),
                        sessionRouteId,
                        startedAt,
                        parseInstantOrNull(resultSet.getString("ended_at")),
                        resultSet.getString("status"),
                        resultSet.getString("client_address"),
                        resultSet.getString("listener_address"),
                        resultSet.getString("target_address"),
                        readMap(resultSet.getString("inbound_tls_json")),
                        readMap(resultSet.getString("outbound_tls_json")),
                        resultSet.getString("notes"),
                        resultSet.getInt("capture_truncated") == 1));
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to export sessions", exception);
        }
        List<ExportBundle.ExportedSession> sessions = new ArrayList<>();
        for (ExportBundle.SessionInfo info : infos) {
            List<ExportBundle.ExportedEvent> events = new ArrayList<>();
            for (SessionEvent event : loadEvents(info.sessionId())) {
                Map<String, Object> details = new LinkedHashMap<>(event.details());
                Object base64 = details.remove("base64");
                events.add(new ExportBundle.ExportedEvent(
                        event.eventId(),
                        event.type(),
                        event.timestamp(),
                        event.direction(),
                        event.size(),
                        event.pendingId(),
                        details,
                        base64 == null ? null : base64.toString()));
            }
            sessions.add(new ExportBundle.ExportedSession(info, events));
        }
        return new ExportBundle(ExportBundle.FORMAT, Instant.now(), sessions);
    }

    /**
     * Stores the sessions of a bundle under new ids. A session keeps its route id when that route exists here,
     * otherwise it is filed under {@link #IMPORTED_ROUTE_ID}. Sessions still open at export time are stored as
     * {@code CLOSED}. Malformed sessions are skipped without affecting the others.
     *
     * @throws IllegalArgumentException when the bundle format is missing or not {@link ExportBundle#FORMAT}.
     */
    public synchronized ImportResult importSessions(ExportBundle bundle) {
        if (bundle == null || !ExportBundle.FORMAT.equals(bundle.format())) {
            throw new IllegalArgumentException("Unsupported export format: "
                    + (bundle == null ? null : bundle.format()) + " (expected " + ExportBundle.FORMAT + ")");
        }
        java.util.Set<String> routeIds = new java.util.HashSet<>();
        try (Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("select id from routes")) {
            while (resultSet.next()) {
                routeIds.add(resultSet.getString("id"));
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list routes for import", exception);
        }
        int imported = 0;
        int skipped = 0;
        for (ExportBundle.ExportedSession exported : bundle.sessions()) {
            if (exported == null || exported.session() == null || exported.session().startedAt() == null) {
                skipped++;
                continue;
            }
            try {
                importSession(exported, routeIds);
                imported++;
            } catch (RuntimeException | SQLException exception) {
                skipped++;
            }
        }
        if (imported > 0) {
            publishChange(new SessionChangeEvent("sessions-imported", null, null, Instant.now(), String.valueOf(imported)));
        }
        return new ImportResult(imported, skipped);
    }

    private void importSession(ExportBundle.ExportedSession exported, java.util.Set<String> routeIds) throws SQLException {
        ExportBundle.SessionInfo info = exported.session();
        String sessionId = "s-" + ids.incrementAndGet() + "-" + UUID.randomUUID().toString().substring(0, 8);
        String routeId = info.routeId() != null && routeIds.contains(info.routeId()) ? info.routeId() : IMPORTED_ROUTE_ID;
        boolean wasOpen = info.status() == null || "OPEN".equalsIgnoreCase(info.status());
        Instant endedAt = info.endedAt();
        if (endedAt == null && wasOpen) {
            endedAt = exported.events().stream()
                    .map(ExportBundle.ExportedEvent::timestamp)
                    .filter(java.util.Objects::nonNull)
                    .max(Instant::compareTo)
                    .orElse(info.startedAt());
        }
        connection.setAutoCommit(false);
        try {
            try (PreparedStatement statement = connection.prepareStatement("""
                    insert into sessions (
                        session_id, route_id, started_at, ended_at, status, client_address, listener_address,
                        target_address, inbound_tls_json, outbound_tls_json, notes, capture_truncated
                    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """)) {
                statement.setString(1, sessionId);
                statement.setString(2, routeId);
                statement.setString(3, info.startedAt().toString());
                statement.setString(4, endedAt == null ? null : endedAt.toString());
                statement.setString(5, wasOpen ? "CLOSED" : info.status());
                statement.setString(6, info.clientAddress());
                statement.setString(7, info.listenerAddress());
                statement.setString(8, info.targetAddress());
                statement.setString(9, writeJson(info.inboundTls() == null ? Map.of() : info.inboundTls()));
                statement.setString(10, writeJson(info.outboundTls() == null ? Map.of() : info.outboundTls()));
                statement.setString(11, info.notes());
                statement.setInt(12, info.captureTruncated() ? 1 : 0);
                statement.executeUpdate();
            }
            for (ExportBundle.ExportedEvent exportedEvent : exported.events()) {
                byte[] payload = decodePayload(exportedEvent);
                insertEvent(sessionId, toSessionEvent(exportedEvent, payload), payload);
            }
            rebuildExchangeSummaries(sessionId);
            connection.commit();
        } catch (SQLException | RuntimeException exception) {
            connection.rollback();
            throw exception;
        } finally {
            connection.setAutoCommit(true);
        }
    }

    private SessionEvent toSessionEvent(ExportBundle.ExportedEvent exported, byte[] payload) {
        if (exported == null || exported.type() == null || exported.timestamp() == null) {
            throw new IllegalArgumentException("Imported event is missing its type or timestamp");
        }
        String eventId = exported.eventId() == null || exported.eventId().isBlank() ? nextEventId() : exported.eventId();
        Map<String, Object> details = exported.details() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(exported.details());
        return new SessionEvent(
                eventId,
                exported.type(),
                exported.timestamp(),
                exported.direction(),
                payload == null ? exported.size() : payload.length,
                payload == null ? null : "sqlite:" + eventId,
                payload == null ? null : previewUtf8(payload),
                payload == null ? null : previewHex(payload),
                exported.pendingId(),
                details);
    }

    private static byte[] decodePayload(ExportBundle.ExportedEvent exported) {
        return exported == null || exported.payloadBase64() == null ? null : Base64.getDecoder().decode(exported.payloadBase64());
    }

    /** Result of the latest {@link #pruneSessions(Instant, Integer)} call, if any. */
    public java.util.Optional<PruneResult> lastPrune() {
        return java.util.Optional.ofNullable(lastPrune);
    }

    /**
     * Deletes the captured sessions of one route, or of every route when {@code routeId} is empty.
     * Events, exchanges and WebSocket frames go with them through {@code on delete cascade}.
     * Open connections and sessions holding an intercepted payload are kept, because the proxy is
     * still writing to them; they are reported in {@link SessionsCleared#keptCount()}.
     * Publishes a {@value SessionsCleared#EVENT_TYPE} change event when anything was deleted.
     */
    public synchronized SessionsCleared deleteSessions(java.util.Optional<String> routeId) {
        java.util.Optional<String> scope = routeId.filter(id -> !id.isBlank());
        java.util.Set<String> pendingSessionIds = pendingPayloads.values().stream()
                .map(PendingPayload::sessionId)
                .collect(java.util.stream.Collectors.toSet());
        List<String> toDelete = new ArrayList<>();
        int kept = 0;
        String sql = scope.isPresent()
                ? "select session_id, status from sessions where route_id = ?"
                : "select session_id, status from sessions";
        try (PreparedStatement statement = connection.prepareStatement(sql)) {
            if (scope.isPresent()) {
                statement.setString(1, scope.get());
            }
            try (ResultSet resultSet = statement.executeQuery()) {
                while (resultSet.next()) {
                    String sessionId = resultSet.getString("session_id");
                    if ("OPEN".equalsIgnoreCase(resultSet.getString("status")) || pendingSessionIds.contains(sessionId)) {
                        kept++;
                    } else {
                        toDelete.add(sessionId);
                    }
                }
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to list sessions to clear", exception);
        }
        if (!toDelete.isEmpty()) {
            deleteSessionsByIds(toDelete);
            publishChange(new SessionChangeEvent(
                    SessionsCleared.EVENT_TYPE, null, scope.orElse(null), Instant.now(), String.valueOf(toDelete.size())));
        }
        return new SessionsCleared(scope, toDelete.size(), kept);
    }

    private void deleteSessionsByIds(java.util.Collection<String> sessionIds) {
        try {
            connection.setAutoCommit(false);
            try (PreparedStatement statement = connection.prepareStatement("delete from sessions where session_id = ?")) {
                for (String sessionId : sessionIds) {
                    statement.setString(1, sessionId);
                    statement.addBatch();
                }
                statement.executeBatch();
                connection.commit();
            } catch (SQLException exception) {
                connection.rollback();
                throw exception;
            } finally {
                connection.setAutoCommit(true);
            }
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to delete " + sessionIds.size() + " sessions", exception);
        }
    }

    public synchronized void deleteRoute(String id) {
        try (PreparedStatement statement = connection.prepareStatement("delete from routes where id = ?")) {
            statement.setString(1, id);
            statement.executeUpdate();
        } catch (SQLException exception) {
            throw new IllegalStateException("Unable to delete route " + id, exception);
        }
    }

    private void setRouteParams(PreparedStatement statement, RouteConfig route) throws SQLException {
        statement.setString(1, route.id());
        statement.setString(2, route.listener().host());
        statement.setInt(3, route.listener().port());
        statement.setString(4, route.listener().transportMode().name());
        statement.setString(5, route.listener().clientAuthMode().name());
        statement.setString(6, route.target().host());
        statement.setInt(7, route.target().port());
        statement.setString(8, route.target().transportMode().name());
        setNullableString(statement, 9, route.target().sniHost());
        statement.setInt(10, route.target().insecureTrustAll() ? 1 : 0);
        statement.setInt(11, route.target().verifyHostname() ? 1 : 0);
        statement.setInt(12, route.target().rewriteHostHeader() ? 1 : 0);
        setTlsMaterialParams(statement, 13, route.listener().tlsMaterial());
        setTlsMaterialParams(statement, 21, route.target().tlsMaterial());
        setStringListParam(statement, 29, route.listener().enabledProtocols());
        setStringListParam(statement, 30, route.listener().enabledCiphers());
        setStringListParam(statement, 31, route.target().enabledProtocols());
        setStringListParam(statement, 32, route.target().enabledCiphers());
        setTlsMaterialParams(statement, 33, route.listener().replayIdentity());
        statement.setInt(41, route.requestDelayMs());
        statement.setInt(42, route.responseDelayMs());
        setNullableString(statement, 43, route.interceptMethod());
        setNullableString(statement, 44, route.interceptPathContains());
        statement.setString(45, writeMockRules(route.mockRules()));
        statement.setInt(46, route.interceptEnabled() ? 1 : 0);
        statement.setString(47, route.activeTargetId());
    }

    private static void setNullableString(PreparedStatement st, int index, String value) throws SQLException {
        if (value != null) {
            st.setString(index, value);
        } else {
            st.setNull(index, Types.VARCHAR);
        }
    }

    private static void setNullablePath(PreparedStatement st, int index, Path path) throws SQLException {
        if (path != null) {
            st.setString(index, path.toString());
        } else {
            st.setNull(index, Types.VARCHAR);
        }
    }

    private void setTlsMaterialParams(PreparedStatement st, int offset, TlsMaterial tls) throws SQLException {
        if (tls == null) {
            for (int i = 0; i < 8; i++) {
                st.setNull(offset + i, Types.VARCHAR);
            }
            return;
        }
        setNullablePath(st, offset,     tls.certificateFile());
        setNullablePath(st, offset + 1, tls.privateKeyFile());
        setNullablePath(st, offset + 2, tls.keyStoreFile());
        setNullableString(st, offset + 3, encryptPassword(tls.keyStorePassword()));
        setNullableString(st, offset + 4, tls.keyStoreType());
        setNullablePath(st, offset + 5, tls.trustStoreFile());
        setNullableString(st, offset + 6, encryptPassword(tls.trustStorePassword()));
        setNullableString(st, offset + 7, tls.trustStoreType());
    }

    private String encryptPassword(String password) {
        return passwordEncryptor.encrypt(password);
    }

    private String decryptPassword(String value) {
        return passwordEncryptor.decrypt(value);
    }

    private static void setStringListParam(PreparedStatement st, int index, List<String> values) throws SQLException {
        st.setString(index, values == null || values.isEmpty() ? null : String.join(",", values));
    }

    private static List<String> readStringListColumn(ResultSet rs, String column) throws SQLException {
        String raw = rs.getString(column);
        if (raw == null || raw.isBlank()) return List.of();
        return Arrays.stream(raw.split(",")).map(String::trim).filter(s -> !s.isBlank()).toList();
    }

    private RouteConfig mapRoute(ResultSet resultSet, Map<String, List<TargetConfig>> targetsByRouteId) throws SQLException {
        String routeId = resultSet.getString("id");
        ListenerConfig listener = new ListenerConfig(
                resultSet.getString("listener_host"),
                resultSet.getInt("listener_port"),
                TransportMode.valueOf(resultSet.getString("listener_transport")),
                ClientAuthMode.valueOf(resultSet.getString("listener_client_auth")),
                readTlsMaterial(resultSet, "listener"),
                readStringListColumn(resultSet, "listener_tls_protocols"),
                readStringListColumn(resultSet, "listener_tls_ciphers"),
                readTlsMaterial(resultSet, "listener_replay"));
        List<TargetConfig> targets = targetsByRouteId.get(routeId);
        if (targets == null || targets.isEmpty()) {
            TargetConfig fallbackTarget = new TargetConfig(
                    resultSet.getString("target_host"),
                    resultSet.getInt("target_port"),
                    TransportMode.valueOf(resultSet.getString("target_transport")),
                    resultSet.getString("target_sni_host"),
                    resultSet.getInt("target_insecure_trust_all") == 1,
                    resultSet.getInt("target_verify_hostname") == 1,
                    resultSet.getInt("target_rewrite_host_header") == 1,
                    readTlsMaterial(resultSet, "target"),
                    readStringListColumn(resultSet, "target_tls_protocols"),
                    readStringListColumn(resultSet, "target_tls_ciphers"));
            targets = List.of(fallbackTarget);
        }
        String activeTargetId = resultSet.getString("active_target_id");
        return new RouteConfig(routeId, listener, targets, activeTargetId,
                resultSet.getInt("request_delay_ms"), resultSet.getInt("response_delay_ms"),
                resultSet.getString("intercept_method"), resultSet.getString("intercept_path_contains"),
                readMockRules(resultSet.getString("mock_rules_json")),
                resultSet.getInt("intercept_enabled") == 1);
    }

    private TlsMaterial readTlsMaterial(ResultSet rs, String prefix) throws SQLException {
        return readTlsMaterialWithPrefix(rs, prefix + "_");
    }

    private TlsMaterial readTlsMaterialWithPrefix(ResultSet rs, String prefix) throws SQLException {
        String cert = rs.getString(prefix + "tls_cert");
        String key = rs.getString(prefix + "tls_key");
        String keystore = rs.getString(prefix + "tls_keystore");
        String keystorePassword = decryptPassword(rs.getString(prefix + "tls_keystore_password"));
        String keystoreType = rs.getString(prefix + "tls_keystore_type");
        String truststore = rs.getString(prefix + "tls_truststore");
        String truststorePassword = decryptPassword(rs.getString(prefix + "tls_truststore_password"));
        String truststoreType = rs.getString(prefix + "tls_truststore_type");
        return new TlsMaterial(
                cert != null && !cert.isBlank() ? Path.of(cert) : null,
                key != null && !key.isBlank() ? Path.of(key) : null,
                keystore != null && !keystore.isBlank() ? Path.of(keystore) : null,
                keystorePassword,
                truststore != null && !truststore.isBlank() ? Path.of(truststore) : null,
                truststorePassword,
                keystoreType != null ? keystoreType : "PKCS12",
                truststoreType != null ? truststoreType : "PKCS12");
    }

    @Override
    public void close() {
        if (!closing.compareAndSet(false, true)) {
            return;
        }
        writeExecutor.shutdown();
        try {
            if (!writeExecutor.awaitTermination(5, TimeUnit.SECONDS)) {
                writeExecutor.shutdownNow();
            }
        } catch (InterruptedException exception) {
            writeExecutor.shutdownNow();
            Thread.currentThread().interrupt();
        }
        synchronized (this) {
            try {
                connection.close();
            } catch (SQLException exception) {
                throw new UncheckedIOException(new IOException("Unable to close SQLite session store", exception));
            }
        }
    }

    private static final class SessionWriterThreadFactory implements ThreadFactory {
        @Override
        public Thread newThread(Runnable runnable) {
            Thread thread = Thread.ofPlatform().name("session-store-writer", 0).unstarted(runnable);
            thread.setDaemon(true);
            return thread;
        }
    }
}
