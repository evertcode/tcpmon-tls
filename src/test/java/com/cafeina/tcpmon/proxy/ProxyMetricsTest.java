package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class ProxyMetricsTest {

    @Test
    void parsesStatusCodeOnlyFromStatusLines() {
        assertEquals(200, ProxyMetrics.parseStatusCode(bytes("HTTP/1.1 200 OK\r\n\r\n")));
        assertEquals(503, ProxyMetrics.parseStatusCode(bytes("HTTP/2 503 Service Unavailable\r\n")));
        assertEquals(-1, ProxyMetrics.parseStatusCode(bytes("GET / HTTP/1.1\r\nHost: a\r\n\r\n")));
        assertEquals(-1, ProxyMetrics.parseStatusCode(bytes("{\"body\":\"continuation\"}")));
        assertEquals(-1, ProxyMetrics.parseStatusCode(bytes("HTTP/1.1 abc OK\r\n")));
        assertEquals(-1, ProxyMetrics.parseStatusCode(null));
    }

    @Test
    void tracksConnectionsBytesAndExchangesPerRoute() {
        ProxyMetrics metrics = new ProxyMetrics();

        metrics.connectionOpened("api");
        metrics.connectionOpened("api");
        metrics.connectionClosed("api");
        metrics.bytesTransferred("api", Direction.CLIENT_TO_TARGET, 10);
        metrics.bytesTransferred("api", Direction.CLIENT_TO_TARGET, 5);
        metrics.bytesTransferred("api", Direction.TARGET_TO_CLIENT, 0);
        metrics.responseObserved("api", bytes("HTTP/1.1 201 Created\r\n\r\n"));
        metrics.responseObserved("api", bytes("chunk without status line"));
        metrics.exchangeCompleted("api", 999);

        assertEquals(1L, metrics.activeConnections().get("api"));
        assertEquals(2L, metrics.totalConnections().get("api"));
        assertEquals(15L, metrics.bytes().get(new ProxyMetrics.RouteDirection("api", Direction.CLIENT_TO_TARGET)));
        assertNull(metrics.bytes().get(new ProxyMetrics.RouteDirection("api", Direction.TARGET_TO_CLIENT)));
        assertEquals(1, metrics.exchanges().size());
        assertEquals(1L, metrics.exchanges().get(new ProxyMetrics.RouteStatusClass("api", "2xx")));
    }

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }
}
