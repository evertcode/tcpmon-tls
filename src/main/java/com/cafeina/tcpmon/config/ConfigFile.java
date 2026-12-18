package com.cafeina.tcpmon.config;

import java.util.List;

public record ConfigFile(
        UiSection ui,
        String sessionsDir,
        String interceptMode,
        List<String> tlsProtocols,
        List<String> tlsCiphers,
        LoggingSection logging,
        RetentionSection retention) {
    public ConfigFile(
            UiSection ui,
            String sessionsDir,
            String interceptMode,
            List<String> tlsProtocols,
            List<String> tlsCiphers,
            LoggingSection logging) {
        this(ui, sessionsDir, interceptMode, tlsProtocols, tlsCiphers, logging, null);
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
