package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;

/**
 * Lock-free traffic counters updated from Netty event loops and read on each metrics scrape.
 * Counters only grow, so they stay valid Prometheus counters even when retention prunes stored sessions.
 */
public final class ProxyMetrics {
    /** Label pair for byte counters. */
    public record RouteDirection(String routeId, Direction direction) {
    }

    /** Label pair for exchange counters; {@code statusClass} is {@code 1xx}..{@code 5xx}. */
    public record RouteStatusClass(String routeId, String statusClass) {
    }

    private final ConcurrentMap<String, AtomicLong> activeConnections = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, LongAdder> totalConnections = new ConcurrentHashMap<>();
    private final ConcurrentMap<RouteDirection, LongAdder> bytes = new ConcurrentHashMap<>();
    private final ConcurrentMap<RouteStatusClass, LongAdder> exchanges = new ConcurrentHashMap<>();

    public void connectionOpened(String routeId) {
        activeConnections.computeIfAbsent(routeId, key -> new AtomicLong()).incrementAndGet();
        totalConnections.computeIfAbsent(routeId, key -> new LongAdder()).increment();
    }

    public void connectionClosed(String routeId) {
        activeConnections.computeIfAbsent(routeId, key -> new AtomicLong()).decrementAndGet();
    }

    public void bytesTransferred(String routeId, Direction direction, long count) {
        if (count > 0) {
            bytes.computeIfAbsent(new RouteDirection(routeId, direction), key -> new LongAdder()).add(count);
        }
    }

    public void exchangeCompleted(String routeId, int statusCode) {
        if (statusCode >= 100 && statusCode <= 599) {
            exchanges.computeIfAbsent(new RouteStatusClass(routeId, (statusCode / 100) + "xx"), key -> new LongAdder())
                    .increment();
        }
    }

    /**
     * Counts an exchange when a response chunk starts with an HTTP status line ({@code HTTP/1.1 200 OK}).
     * Body continuation chunks do not start with a status line, so each response is counted once.
     */
    public void responseObserved(String routeId, byte[] payload) {
        int statusCode = parseStatusCode(payload);
        if (statusCode > 0) {
            exchangeCompleted(routeId, statusCode);
        }
    }

    static int parseStatusCode(byte[] payload) {
        if (payload == null || payload.length < 12) {
            return -1;
        }
        String head = new String(payload, 0, Math.min(payload.length, 16), StandardCharsets.ISO_8859_1);
        if (!head.startsWith("HTTP/") || head.indexOf(' ') < 0) {
            return -1;
        }
        int space = head.indexOf(' ');
        if (head.length() < space + 4) {
            return -1;
        }
        try {
            return Integer.parseInt(head.substring(space + 1, space + 4));
        } catch (NumberFormatException exception) {
            return -1;
        }
    }

    public Map<String, Long> activeConnections() {
        Map<String, Long> result = new TreeMap<>();
        activeConnections.forEach((route, value) -> result.put(route, Math.max(0, value.get())));
        return result;
    }

    public Map<String, Long> totalConnections() {
        Map<String, Long> result = new TreeMap<>();
        totalConnections.forEach((route, value) -> result.put(route, value.sum()));
        return result;
    }

    public Map<RouteDirection, Long> bytes() {
        Map<RouteDirection, Long> result = new ConcurrentHashMap<>();
        bytes.forEach((key, value) -> result.put(key, value.sum()));
        return result;
    }

    public Map<RouteStatusClass, Long> exchanges() {
        Map<RouteStatusClass, Long> result = new ConcurrentHashMap<>();
        exchanges.forEach((key, value) -> result.put(key, value.sum()));
        return result;
    }
}
