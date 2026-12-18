package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.session.SessionEvent;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HeaderRedactorTest {
    private final HeaderRedactor redactor = new HeaderRedactor(HeaderRedactor.DEFAULT_HEADERS);

    @Test
    void redactsConfiguredHeadersCaseInsensitively() {
        String redacted = text(redactor.redact(bytes(
                "GET /a HTTP/1.1\r\nHost: api\r\nauthorization: Bearer secret\r\nCOOKIE: sid=1\r\n\r\n")));

        assertEquals("GET /a HTTP/1.1\r\nHost: api\r\nauthorization: [redacted]\r\nCOOKIE: [redacted]\r\n\r\n", redacted);
    }

    @Test
    void keepsNonSensitiveHeadersAndBodyUntouched() {
        String message = "POST /a HTTP/1.1\r\nContent-Length: 21\r\nX-Trace: abc\r\n\r\nAuthorization: inbody";

        String redacted = text(redactor.redact(bytes(message)));

        assertEquals(message, redacted);
    }

    @Test
    void doesNotRedactWhenListIsEmpty() {
        HeaderRedactor disabled = new HeaderRedactor(List.of());
        byte[] payload = bytes("GET / HTTP/1.1\r\nAuthorization: Bearer secret\r\n\r\n");

        assertFalse(disabled.isEnabled());
        assertSame(payload, disabled.redact(payload));
    }

    @Test
    void redactsEveryResponseHeaderOccurrence() {
        String redacted = text(redactor.redact(bytes(
                "HTTP/1.1 200 OK\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nContent-Length: 0\r\n\r\n")));

        assertEquals("HTTP/1.1 200 OK\r\nSet-Cookie: [redacted]\r\nSet-Cookie: [redacted]\r\nContent-Length: 0\r\n\r\n", redacted);
    }

    @Test
    void redactsPipelinedMessages() {
        String first = "GET /a HTTP/1.1\r\nAuthorization: one\r\n\r\n";
        String second = "GET /b HTTP/1.1\r\nAuthorization: two\r\n\r\n";

        String redacted = text(redactor.redact(bytes(first + second)));

        assertFalse(redacted.contains("one"));
        assertFalse(redacted.contains("two"));
        assertTrue(redacted.startsWith("GET /a HTTP/1.1\r\nAuthorization: [redacted]\r\n\r\nGET /b"));
    }

    @Test
    void leavesNonHttpPayloadsUntouched() {
        byte[] payload = bytes("Authorization: raw tcp line\r\n");

        assertArrayEquals(payload, redactor.redact(payload));
    }

    @Test
    void restoresPlaceholdersFromOriginalMessage() {
        byte[] original = bytes("GET /a HTTP/1.1\r\nAuthorization: Bearer secret\r\nCookie: sid=1\r\n\r\n");
        byte[] edited = bytes("GET /b HTTP/1.1\r\nAuthorization: [redacted]\r\nCookie: sid=changed\r\n\r\n");

        String restored = text(redactor.restore(edited, original));

        assertEquals("GET /b HTTP/1.1\r\nAuthorization: Bearer secret\r\nCookie: sid=changed\r\n\r\n", restored);
    }

    @Test
    void keepsPlaceholderWhenOriginalHasNoSuchHeader() {
        byte[] edited = bytes("GET / HTTP/1.1\r\nAuthorization: [redacted]\r\n\r\n");

        assertEquals(text(edited), text(redactor.restore(edited, bytes("GET / HTTP/1.1\r\n\r\n"))));
    }

    @Test
    void redactsStoredEventAndDropsPreviews() {
        String raw = "GET / HTTP/1.1\r\nAuthorization: Bearer secret\r\n\r\n";
        SessionEvent event = new SessionEvent("e-1", "PAYLOAD", Instant.now(), Direction.CLIENT_TO_TARGET, raw.length(),
                null, raw, "47 45 54", "p-1", Map.of("base64", Base64.getEncoder().encodeToString(bytes(raw))));

        SessionEvent redacted = redactor.redact(event);

        String decoded = text(Base64.getDecoder().decode((String) redacted.details().get("base64")));
        assertEquals("GET / HTTP/1.1\r\nAuthorization: [redacted]\r\n\r\n", decoded);
        assertNull(redacted.previewText());
        assertNull(redacted.previewHex());
        assertEquals("p-1", redacted.pendingId());
    }

    private static byte[] bytes(String value) {
        return value.getBytes(StandardCharsets.ISO_8859_1);
    }

    private static String text(byte[] value) {
        return new String(value, StandardCharsets.ISO_8859_1);
    }
}
