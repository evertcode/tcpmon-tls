package com.cafeina.tcpmon;

import java.util.List;

/**
 * Control plane settings.
 *
 * @param apiTokenGenerated true when {@code apiToken} was generated at startup because the control plane
 *                          binds to a non-loopback host and no token was configured.
 * @param redactHeaders     header names whose values are masked in API responses; empty disables redaction.
 */
public record UiConfig(
        String host,
        int port,
        boolean enabled,
        String apiToken,
        TlsMaterial tlsMaterial,
        boolean apiTokenGenerated,
        List<String> redactHeaders) {

    public static final List<String> DEFAULT_REDACT_HEADERS =
            List.of("Authorization", "Proxy-Authorization", "Cookie", "Set-Cookie");

    public UiConfig {
        redactHeaders = redactHeaders == null ? DEFAULT_REDACT_HEADERS : List.copyOf(redactHeaders);
    }

    public UiConfig(String host, int port, boolean enabled, String apiToken, TlsMaterial tlsMaterial) {
        this(host, port, enabled, apiToken, tlsMaterial, false, DEFAULT_REDACT_HEADERS);
    }

    /** Returns true when {@code host} only accepts connections from the local machine. */
    public static boolean isLoopbackHost(String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        String normalized = host.trim().toLowerCase();
        if (normalized.startsWith("[") && normalized.endsWith("]")) {
            normalized = normalized.substring(1, normalized.length() - 1);
        }
        return normalized.equals("localhost")
                || normalized.equals("::1")
                || normalized.equals("0:0:0:0:0:0:0:1")
                || normalized.startsWith("127.");
    }
}
