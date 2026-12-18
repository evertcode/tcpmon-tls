package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteDirection;
import com.cafeina.tcpmon.proxy.ProxyMetrics.RouteStatusClass;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class MetricsRendererTest {
    private final MetricsRenderer renderer = new MetricsRenderer();

    @Test
    void rendersGaugesAndCountersInPrometheusTextFormat() {
        MetricsSnapshot snapshot = new MetricsSnapshot(
                List.of("api"),
                Map.of("api", 2L),
                Map.of("api", 7L),
                Map.of(new RouteDirection("api", Direction.CLIENT_TO_TARGET), 120L,
                        new RouteDirection("api", Direction.TARGET_TO_CLIENT), 4096L),
                Map.of(new RouteStatusClass("api", "2xx"), 5L, new RouteStatusClass("api", "5xx"), 1L),
                3, 42);

        String text = renderer.render(snapshot);

        assertTrue(text.contains("# HELP tcpmon_connections_active "), text);
        assertTrue(text.contains("# TYPE tcpmon_connections_active gauge\n"), text);
        assertTrue(text.contains("# TYPE tcpmon_connections_total counter\n"), text);
        assertTrue(text.contains("tcpmon_connections_active{route=\"api\"} 2\n"), text);
        assertTrue(text.contains("tcpmon_connections_total{route=\"api\"} 7\n"), text);
        assertTrue(text.contains("tcpmon_bytes_total{route=\"api\",direction=\"client_to_target\"} 120\n"), text);
        assertTrue(text.contains("tcpmon_bytes_total{route=\"api\",direction=\"target_to_client\"} 4096\n"), text);
        assertTrue(text.contains("tcpmon_exchanges_total{route=\"api\",status_class=\"2xx\"} 5\n"), text);
        assertTrue(text.contains("tcpmon_exchanges_total{route=\"api\",status_class=\"5xx\"} 1\n"), text);
        assertTrue(text.contains("# TYPE tcpmon_pending_intercepts gauge\ntcpmon_pending_intercepts 3\n"), text);
        assertTrue(text.contains("# TYPE tcpmon_sessions_stored gauge\ntcpmon_sessions_stored 42\n"), text);
        assertTrue(text.endsWith("\n"));
    }

    @Test
    void escapesLabelValues() {
        assertEquals("a\\\\b\\\"c\\nd", MetricsRenderer.escape("a\\b\"c\nd"));

        String text = renderer.render(MetricsSnapshot.empty(List.of("we\"ird\\route\n"), 0, 0));

        assertTrue(text.contains("tcpmon_connections_active{route=\"we\\\"ird\\\\route\\n\"} 0\n"), text);
    }

    @Test
    void rendersZeroValuesWhenNoTraffic() {
        String text = renderer.render(MetricsSnapshot.empty(List.of("idle"), 0, 0));

        assertTrue(text.contains("tcpmon_connections_active{route=\"idle\"} 0\n"), text);
        assertTrue(text.contains("tcpmon_connections_total{route=\"idle\"} 0\n"), text);
        assertTrue(text.contains("tcpmon_bytes_total{route=\"idle\",direction=\"client_to_target\"} 0\n"), text);
        assertTrue(text.contains("tcpmon_bytes_total{route=\"idle\",direction=\"target_to_client\"} 0\n"), text);
        for (String statusClass : List.of("1xx", "2xx", "3xx", "4xx", "5xx")) {
            assertTrue(text.contains("tcpmon_exchanges_total{route=\"idle\",status_class=\"" + statusClass + "\"} 0\n"), text);
        }
        assertTrue(text.contains("tcpmon_pending_intercepts 0\n"), text);
        assertTrue(text.contains("tcpmon_sessions_stored 0\n"), text);
    }
}
