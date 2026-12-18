package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteDirection;
import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteStatusClass;

import java.util.List;
import java.util.Locale;
import java.util.TreeSet;

/** Renders a {@link MetricsSnapshot} in the Prometheus text exposition format (version 0.0.4). */
public final class MetricsRenderer {
    public static final String CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";
    private static final List<String> STATUS_CLASSES = List.of("1xx", "2xx", "3xx", "4xx", "5xx");

    public String render(MetricsSnapshot snapshot) {
        TreeSet<String> routes = new TreeSet<>(snapshot.routeIds());
        routes.addAll(snapshot.activeConnections().keySet());
        routes.addAll(snapshot.connectionsTotal().keySet());
        snapshot.bytesTotal().keySet().forEach(key -> routes.add(key.routeId()));
        snapshot.exchangesTotal().keySet().forEach(key -> routes.add(key.routeId()));

        StringBuilder out = new StringBuilder();
        header(out, "tcpmon_connections_active", "gauge", "Client connections currently open per route.");
        for (String route : routes) {
            sample(out, "tcpmon_connections_active", "route=\"" + escape(route) + "\"",
                    snapshot.activeConnections().getOrDefault(route, 0L));
        }
        header(out, "tcpmon_connections_total", "counter", "Client connections accepted per route since start.");
        for (String route : routes) {
            sample(out, "tcpmon_connections_total", "route=\"" + escape(route) + "\"",
                    snapshot.connectionsTotal().getOrDefault(route, 0L));
        }
        header(out, "tcpmon_bytes_total", "counter", "Bytes forwarded per route and direction since start.");
        for (String route : routes) {
            for (Direction direction : Direction.values()) {
                sample(out, "tcpmon_bytes_total",
                        "route=\"" + escape(route) + "\",direction=\"" + direction.name().toLowerCase(Locale.ROOT) + "\"",
                        snapshot.bytesTotal().getOrDefault(new RouteDirection(route, direction), 0L));
            }
        }
        header(out, "tcpmon_exchanges_total", "counter", "HTTP responses observed per route and status class since start.");
        for (String route : routes) {
            for (String statusClass : STATUS_CLASSES) {
                sample(out, "tcpmon_exchanges_total",
                        "route=\"" + escape(route) + "\",status_class=\"" + statusClass + "\"",
                        snapshot.exchangesTotal().getOrDefault(new RouteStatusClass(route, statusClass), 0L));
            }
        }
        header(out, "tcpmon_pending_intercepts", "gauge", "Payloads currently held for interception.");
        sample(out, "tcpmon_pending_intercepts", null, snapshot.pendingIntercepts());
        header(out, "tcpmon_sessions_stored", "gauge", "Sessions currently stored in the session database.");
        sample(out, "tcpmon_sessions_stored", null, snapshot.sessionsStored());
        return out.toString();
    }

    static String escape(String value) {
        StringBuilder escaped = new StringBuilder(value.length());
        for (char character : value.toCharArray()) {
            switch (character) {
                case '\\' -> escaped.append("\\\\");
                case '"' -> escaped.append("\\\"");
                case '\n' -> escaped.append("\\n");
                default -> escaped.append(character);
            }
        }
        return escaped.toString();
    }

    private static void header(StringBuilder out, String name, String type, String help) {
        out.append("# HELP ").append(name).append(' ').append(help).append('\n');
        out.append("# TYPE ").append(name).append(' ').append(type).append('\n');
    }

    private static void sample(StringBuilder out, String name, String labels, long value) {
        out.append(name);
        if (labels != null) {
            out.append('{').append(labels).append('}');
        }
        out.append(' ').append(value).append('\n');
    }
}
