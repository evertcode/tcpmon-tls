package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteDirection;
import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteStatusClass;

import java.util.List;
import java.util.Map;

/**
 * Point-in-time view of the proxy counters and store gauges rendered by {@link MetricsRenderer}.
 * {@code routeIds} lists the configured routes so idle routes still expose zero-valued series.
 */
public record MetricsSnapshot(
        List<String> routeIds,
        Map<String, Long> activeConnections,
        Map<String, Long> connectionsTotal,
        Map<RouteDirection, Long> bytesTotal,
        Map<RouteStatusClass, Long> exchangesTotal,
        long pendingIntercepts,
        long sessionsStored) {

    public MetricsSnapshot {
        routeIds = routeIds == null ? List.of() : List.copyOf(routeIds);
        activeConnections = activeConnections == null ? Map.of() : Map.copyOf(activeConnections);
        connectionsTotal = connectionsTotal == null ? Map.of() : Map.copyOf(connectionsTotal);
        bytesTotal = bytesTotal == null ? Map.of() : Map.copyOf(bytesTotal);
        exchangesTotal = exchangesTotal == null ? Map.of() : Map.copyOf(exchangesTotal);
    }

    public static MetricsSnapshot empty(List<String> routeIds, long pendingIntercepts, long sessionsStored) {
        return new MetricsSnapshot(routeIds, Map.of(), Map.of(), Map.of(), Map.of(), pendingIntercepts, sessionsStored);
    }
}
