package com.cafeina.tcpmon;

import java.nio.file.Path;
import java.util.List;

public record ProxyConfig(
        UiConfig ui,
        Path sessionsDir,
        InterceptMode interceptMode,
        List<String> enabledProtocols,
        List<String> enabledCiphers,
        LoggingConfig logging,
        RetentionConfig retention,
        CaptureConfig capture,
        ProxyLimitsConfig limits) {
    public ProxyConfig {
        retention = retention == null ? RetentionConfig.disabled() : retention;
        capture = capture == null ? CaptureConfig.unlimited() : capture;
        limits = limits == null ? ProxyLimitsConfig.defaults() : limits;
    }

    public ProxyConfig(
            UiConfig ui,
            Path sessionsDir,
            InterceptMode interceptMode,
            List<String> enabledProtocols,
            List<String> enabledCiphers,
            LoggingConfig logging,
            RetentionConfig retention,
            CaptureConfig capture) {
        this(ui, sessionsDir, interceptMode, enabledProtocols, enabledCiphers, logging, retention, capture,
                ProxyLimitsConfig.defaults());
    }

    public ProxyConfig(
            UiConfig ui,
            Path sessionsDir,
            InterceptMode interceptMode,
            List<String> enabledProtocols,
            List<String> enabledCiphers,
            LoggingConfig logging,
            RetentionConfig retention) {
        this(ui, sessionsDir, interceptMode, enabledProtocols, enabledCiphers, logging, retention,
                CaptureConfig.unlimited());
    }

    public ProxyConfig(
            UiConfig ui,
            Path sessionsDir,
            InterceptMode interceptMode,
            List<String> enabledProtocols,
            List<String> enabledCiphers,
            LoggingConfig logging) {
        this(ui, sessionsDir, interceptMode, enabledProtocols, enabledCiphers, logging, RetentionConfig.disabled(),
                CaptureConfig.unlimited());
    }

    public ProxyConfig(
            UiConfig ui,
            Path sessionsDir,
            InterceptMode interceptMode,
            List<String> enabledProtocols,
            List<String> enabledCiphers) {
        this(ui, sessionsDir, interceptMode, enabledProtocols, enabledCiphers, LoggingConfig.defaults());
    }
}
