package com.cafeina.tcpmon;

import java.time.Duration;

/**
 * Connection safeguards for proxy listeners.
 *
 * @param idleTimeout    close a connection after no reads or writes for this long; {@code null} disables it.
 *                       Sessions holding an intercepted payload are never closed for being idle.
 * @param connectTimeout maximum time to open the upstream connection.
 * @param maxConnections maximum concurrent client connections across all listeners; {@code null} is unlimited.
 */
public record ProxyLimitsConfig(Duration idleTimeout, Duration connectTimeout, Integer maxConnections) {
    public static final Duration DEFAULT_IDLE_TIMEOUT = Duration.ofMinutes(5);
    public static final Duration DEFAULT_CONNECT_TIMEOUT = Duration.ofSeconds(10);

    public ProxyLimitsConfig {
        if (idleTimeout != null && (idleTimeout.isZero() || idleTimeout.isNegative())) {
            idleTimeout = null;
        }
        if (connectTimeout == null || connectTimeout.isZero() || connectTimeout.isNegative()) {
            connectTimeout = DEFAULT_CONNECT_TIMEOUT;
        }
        if (maxConnections != null && maxConnections < 1) {
            throw new IllegalArgumentException("Proxy max connections must be at least 1: " + maxConnections);
        }
    }

    public static ProxyLimitsConfig defaults() {
        return new ProxyLimitsConfig(DEFAULT_IDLE_TIMEOUT, DEFAULT_CONNECT_TIMEOUT, null);
    }
}
