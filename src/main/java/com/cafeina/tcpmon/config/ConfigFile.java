package com.cafeina.tcpmon.config;

import java.util.List;

public record ConfigFile(
        UiSection ui,
        String sessionsDir,
        String interceptMode,
        List<String> tlsProtocols,
        List<String> tlsCiphers,
        LoggingSection logging,
        RetentionSection retention,
        CaptureSection capture,
        ProxySection proxy) {
    public ConfigFile(
            UiSection ui,
            String sessionsDir,
            String interceptMode,
            List<String> tlsProtocols,
            List<String> tlsCiphers,
            LoggingSection logging,
            RetentionSection retention,
            CaptureSection capture) {
        this(ui, sessionsDir, interceptMode, tlsProtocols, tlsCiphers, logging, retention, capture, null);
    }

    /** Durations accept {@code 45s}, {@code 30m}, {@code 12h}, {@code 7d} or ISO-8601; {@code 0} disables idle timeout. */
    public record ProxySection(String idleTimeout, String connectTimeout, Integer maxConnections) {
    }

    public ConfigFile(
            UiSection ui,
            String sessionsDir,
            String interceptMode,
            List<String> tlsProtocols,
            List<String> tlsCiphers,
            LoggingSection logging,
            RetentionSection retention) {
        this(ui, sessionsDir, interceptMode, tlsProtocols, tlsCiphers, logging, retention, null, null);
    }

    /** {@code maxBytesPerSession} accepts bytes or {@code KB}, {@code MB}, {@code GB} (e.g. {@code 10MB}). */
    public record CaptureSection(String maxBytesPerSession) {
    }

    public ConfigFile(
            UiSection ui,
            String sessionsDir,
            String interceptMode,
            List<String> tlsProtocols,
            List<String> tlsCiphers,
            LoggingSection logging) {
        this(ui, sessionsDir, interceptMode, tlsProtocols, tlsCiphers, logging, null, null, null);
    }

    /** {@code maxAge} accepts {@code 7d}, {@code 12h}, {@code 30m}, {@code 45s} or ISO-8601. */
    public record RetentionSection(String maxAge, Integer maxSessions) {
    }

    public record UiSection(
            String host,
            Integer port,
            Boolean enabled,
            String apiToken,
            String tlsKeystore,
            String tlsKeystorePassword,
            String tlsKeystoreType,
            List<String> redactHeaders) {
    }

    public record LoggingSection(
            String level,
            String format,
            Boolean accessLog,
            Boolean metricsLog) {
    }
}
