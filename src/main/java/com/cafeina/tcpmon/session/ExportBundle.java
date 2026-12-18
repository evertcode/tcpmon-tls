package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.Direction;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/**
 * Portable copy of stored sessions, written by {@link SessionStore#exportSessions} and read by
 * {@link SessionStore#importSessions}. Payload bytes travel as base64 so raw TCP sessions survive the round trip.
 */
public record ExportBundle(String format, Instant exportedAt, List<ExportedSession> sessions) {
    public static final String FORMAT = "tcpmon-export/v1";

    public ExportBundle {
        sessions = sessions == null ? List.of() : List.copyOf(sessions);
    }

    public record ExportedSession(SessionInfo session, List<ExportedEvent> events) {
        public ExportedSession {
            events = events == null ? List.of() : List.copyOf(events);
        }
    }

    public record SessionInfo(
            String sessionId,
            String routeId,
            Instant startedAt,
            Instant endedAt,
            String status,
            String clientAddress,
            String listenerAddress,
            String targetAddress,
            Map<String, Object> inboundTls,
            Map<String, Object> outboundTls,
            String notes,
            boolean captureTruncated) {
    }

    /** One stored event. {@code payloadBase64} is {@code null} for lifecycle events. */
    public record ExportedEvent(
            String eventId,
            String type,
            Instant timestamp,
            Direction direction,
            int size,
            String pendingId,
            Map<String, Object> details,
            String payloadBase64) {

        public ExportedEvent withPayload(byte[] payload) {
            return new ExportedEvent(eventId, type, timestamp, direction, payload.length, pendingId, details,
                    java.util.Base64.getEncoder().encodeToString(payload));
        }
    }
}
