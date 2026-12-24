package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.session.SessionEvent;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SessionPayloadAggregatorTest {
    @Test
    void aggregatesFragmentedHttpResponseIntoSingleView() {
        SessionEvent firstChunk = payloadEvent(
                "e-1",
                Direction.TARGET_TO_CLIENT,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"userId\":1,".getBytes(StandardCharsets.ISO_8859_1));
        SessionEvent secondChunk = payloadEvent(
                "e-2",
                Direction.TARGET_TO_CLIENT,
                "\"title\":\"hello\"}".getBytes(StandardCharsets.ISO_8859_1));

        Map<String, Object> aggregated = SessionPayloadAggregator.aggregate(List.of(firstChunk, secondChunk), Direction.TARGET_TO_CLIENT);

        @SuppressWarnings("unchecked")
        Map<String, Object> decoded = (Map<String, Object>) aggregated.get("decoded");
        assertEquals(2, aggregated.get("chunkCount"));
        assertTrue((Boolean) decoded.get("isHttp"));
        assertEquals("HTTP/1.1 200 OK", decoded.get("startLine"));
        assertEquals("{\"userId\":1,\"title\":\"hello\"}", decoded.get("bodyText"));
    }

    @Test
    void countsOnlyTheChunksOfEachMessageOnAReusedConnection() {
        assertEquals(List.of(1, 1, 1), chunkCounts(request("/a", "one"), request("/b", "two"), request("/c", "three")));
    }

    @Test
    void countsEveryChunkOfAFragmentedMessage() {
        String fragmented = request("/b", "0123456789");
        int cut = fragmented.length() - 6;

        assertEquals(List.of(1, 3, 1), chunkCounts(
                request("/a", "one"),
                fragmented.substring(0, cut),
                fragmented.substring(cut, cut + 3),
                fragmented.substring(cut + 3),
                request("/c", "three")));
    }

    @Test
    void countsASharedChunkForEachMessageItCarries() {
        assertEquals(List.of(1, 1), chunkCounts(request("/a", "one") + request("/b", "two")));
    }

    @Test
    void countsAChunkThatEndsOneMessageAndStartsTheNextInBoth() {
        String first = request("/a", "0123456789");
        String second = request("/b", "two");
        int cut = first.length() - 4;

        assertEquals(List.of(2, 2), chunkCounts(
                first.substring(0, cut),
                first.substring(cut) + second.substring(0, 8),
                second.substring(8)));
    }

    private static List<Object> chunkCounts(String... chunks) {
        List<SessionEvent> events = Arrays.stream(chunks)
                .map(chunk -> payloadEvent("e", Direction.CLIENT_TO_TARGET, chunk.getBytes(StandardCharsets.ISO_8859_1)))
                .toList();
        return SessionPayloadAggregator.aggregateMessages(events, Direction.CLIENT_TO_TARGET).stream()
                .map(message -> message.get("chunkCount"))
                .toList();
    }

    private static String request(String path, String body) {
        return "POST " + path + " HTTP/1.1\r\nHost: localhost\r\nContent-Length: " + body.length() + "\r\n\r\n" + body;
    }

    private static SessionEvent payloadEvent(String eventId, Direction direction, byte[] payload) {
        return new SessionEvent(
                eventId,
                "PAYLOAD",
                Instant.now(),
                direction,
                payload.length,
                null,
                null,
                null,
                null,
                Map.of("base64", Base64.getEncoder().encodeToString(payload)));
    }
}
