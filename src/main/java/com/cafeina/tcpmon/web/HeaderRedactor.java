package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.session.SessionEvent;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Masks sensitive HTTP header values (credentials, cookies) in payloads returned by the control plane API.
 *
 * <p>Redaction works on raw bytes so every view derived from a payload (parsed headers, raw base64 used by
 * the intercept editor, previews) is consistent. Stored traffic is never modified: replay reads the original
 * bytes, and {@link #restore(byte[], byte[])} puts the original values back when an edited message still
 * carries the placeholder.
 */
public final class HeaderRedactor {
    /** ASCII on purpose: header blocks are decoded as ISO-8859-1. */
    public static final String PLACEHOLDER = "[redacted]";
    public static final List<String> DEFAULT_HEADERS = com.cafeina.tcpmon.UiConfig.DEFAULT_REDACT_HEADERS;

    private static final Pattern HEADER_LINE =
            Pattern.compile("(?m)^([!#$%&'*+.^_`|~0-9A-Za-z-]+)([ \\t]*:[ \\t]*)([^\\r\\n]*)");
    private static final byte[] HEADER_END = "\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
    private static final Set<String> HTTP_METHODS = Set.of(
            "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE", "CONNECT");

    private final Set<String> headerNames;

    public HeaderRedactor(Collection<String> headerNames) {
        this.headerNames = headerNames == null ? Set.of() : headerNames.stream()
                .filter(name -> name != null && !name.isBlank())
                .map(name -> name.trim().toLowerCase(Locale.ROOT))
                .collect(Collectors.toUnmodifiableSet());
    }

    public boolean isEnabled() {
        return !headerNames.isEmpty();
    }

    /** Returns a copy of {@code payload} where configured header values in every HTTP header block are masked. */
    public byte[] redact(byte[] payload) {
        if (!isEnabled() || payload == null || payload.length == 0) {
            return payload;
        }
        List<byte[]> messages = HttpMessageParser.splitMessages(payload);
        ByteArrayOutputStream output = new ByteArrayOutputStream(payload.length);
        int consumed = 0;
        for (byte[] message : messages) {
            output.writeBytes(redactHeaderBlock(message));
            consumed += message.length;
        }
        if (consumed < payload.length) {
            byte[] remainder = java.util.Arrays.copyOfRange(payload, consumed, payload.length);
            output.writeBytes(redactHeaderBlock(remainder));
        }
        return output.toByteArray();
    }

    /**
     * Replaces placeholder values in {@code edited} with the original values from {@code original}, matching
     * headers by name and occurrence order. Values the user changed are kept as typed.
     */
    public byte[] restore(byte[] edited, byte[] original) {
        if (!isEnabled() || edited == null || original == null) {
            return edited;
        }
        Map<String, List<String>> originalValues = headerValues(original);
        if (originalValues.isEmpty()) {
            return edited;
        }
        String text = new String(edited, StandardCharsets.ISO_8859_1);
        int headEnd = headerBlockEnd(text);
        Map<String, Integer> occurrences = new HashMap<>();
        String head = replaceHeaderValues(text.substring(0, headEnd), (name, value) -> {
            int occurrence = occurrences.merge(name, 1, Integer::sum) - 1;
            if (!PLACEHOLDER.equals(value.trim())) {
                return value;
            }
            List<String> values = originalValues.getOrDefault(name, List.of());
            return occurrence < values.size() ? values.get(occurrence) : value;
        });
        return (head + text.substring(headEnd)).getBytes(StandardCharsets.ISO_8859_1);
    }

    /** Returns a copy of a stored payload event whose raw bytes are redacted. Previews are dropped. */
    public SessionEvent redact(SessionEvent event) {
        if (!isEnabled() || event == null || !(event.details().get("base64") instanceof String base64)) {
            return event;
        }
        byte[] redacted = redact(Base64.getDecoder().decode(base64));
        Map<String, Object> details = new LinkedHashMap<>(event.details());
        details.put("base64", Base64.getEncoder().encodeToString(redacted));
        return new SessionEvent(event.eventId(), event.type(), event.timestamp(), event.direction(), event.size(),
                event.payloadPath(), null, null, event.pendingId(), details);
    }

    /** Re-derives an aggregated message ({@code base64} + {@code decoded}) from redacted bytes. */
    public Map<String, Object> redactMessage(Map<String, Object> message, boolean fullBody) {
        if (!isEnabled() || message == null || !(message.get("base64") instanceof String base64)) {
            return message;
        }
        byte[] redacted = redact(Base64.getDecoder().decode(base64));
        Map<String, Object> copy = new LinkedHashMap<>(message);
        copy.put("base64", Base64.getEncoder().encodeToString(redacted));
        copy.put("decoded", PayloadInspector.inspectBytes(redacted, fullBody));
        return copy;
    }

    public List<Map<String, Object>> redactMessages(List<Map<String, Object>> messages, boolean fullBody) {
        if (!isEnabled()) {
            return messages;
        }
        List<Map<String, Object>> redacted = new ArrayList<>(messages.size());
        for (Map<String, Object> message : messages) {
            redacted.add(redactMessage(message, fullBody));
        }
        return redacted;
    }

    private byte[] redactHeaderBlock(byte[] message) {
        String text = new String(message, StandardCharsets.ISO_8859_1);
        int firstLineEnd = text.indexOf("\r\n");
        if (firstLineEnd <= 0 || !looksLikeHttpStartLine(text.substring(0, firstLineEnd))) {
            return message;
        }
        int headEnd = headerBlockEnd(text);
        String head = replaceHeaderValues(text.substring(0, headEnd), (name, value) -> PLACEHOLDER);
        return (head + text.substring(headEnd)).getBytes(StandardCharsets.ISO_8859_1);
    }

    private Map<String, List<String>> headerValues(byte[] message) {
        String text = new String(message, StandardCharsets.ISO_8859_1);
        String head = text.substring(0, headerBlockEnd(text));
        Map<String, List<String>> values = new HashMap<>();
        Matcher matcher = HEADER_LINE.matcher(head);
        while (matcher.find()) {
            String name = matcher.group(1).toLowerCase(Locale.ROOT);
            if (headerNames.contains(name)) {
                values.computeIfAbsent(name, key -> new ArrayList<>()).add(matcher.group(3));
            }
        }
        return values;
    }

    private String replaceHeaderValues(String head, ValueReplacer replacer) {
        Matcher matcher = HEADER_LINE.matcher(head);
        StringBuilder output = new StringBuilder(head.length());
        while (matcher.find()) {
            String name = matcher.group(1).toLowerCase(Locale.ROOT);
            String replacement = headerNames.contains(name)
                    ? matcher.group(1) + matcher.group(2) + replacer.replace(name, matcher.group(3))
                    : matcher.group();
            matcher.appendReplacement(output, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(output);
        return output.toString();
    }

    private static int headerBlockEnd(String text) {
        int end = text.indexOf(new String(HEADER_END, StandardCharsets.ISO_8859_1));
        return end < 0 ? text.length() : end;
    }

    private static boolean looksLikeHttpStartLine(String startLine) {
        if (startLine.startsWith("HTTP/")) {
            return true;
        }
        int separator = startLine.indexOf(' ');
        return separator > 0 && HTTP_METHODS.contains(startLine.substring(0, separator));
    }

    @FunctionalInterface
    private interface ValueReplacer {
        String replace(String lowerCaseName, String value);
    }
}
