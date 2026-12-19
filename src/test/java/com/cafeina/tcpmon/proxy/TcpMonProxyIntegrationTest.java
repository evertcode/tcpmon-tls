package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.ClientAuthMode;
import com.cafeina.tcpmon.InterceptMode;
import com.cafeina.tcpmon.ListenerConfig;
import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TlsMaterial;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.UiConfig;
import com.cafeina.tcpmon.session.PendingPayload;
import com.cafeina.tcpmon.session.SessionStore;
import com.cafeina.tcpmon.tls.CertificateSummary;
import com.cafeina.tcpmon.util.JsonSupport;
import io.netty.bootstrap.ServerBootstrap;
import io.netty.bootstrap.Bootstrap;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.channel.socket.nio.NioSocketChannel;
import io.netty.handler.ssl.SslContextBuilder;
import io.netty.handler.ssl.util.InsecureTrustManagerFactory;
import io.netty.handler.ssl.util.SelfSignedCertificate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TcpMonProxyIntegrationTest {
    @TempDir
    Path tempDir;

    @Test
    void proxiesPlainTcpTraffic() throws Exception {
        try (EchoServer echoServer = EchoServer.plain();
             SessionStore store = new SessionStore(tempDir.resolve("plain-sessions"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            RouteConfig route = new RouteConfig("default",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", echoServer.port(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of()),
                    0, 0, null, null, List.of(), false);
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve("plain-sessions"),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());

            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort);
                     OutputStream outputStream = socket.getOutputStream();
                     InputStream inputStream = socket.getInputStream()) {
                    socket.setSoTimeout(3_000);
                    outputStream.write("hello".getBytes(StandardCharsets.UTF_8));
                    outputStream.flush();
                    byte[] response = inputStream.readNBytes(5);
                    assertEquals("hello", new String(response, StandardCharsets.UTF_8));
                }
                assertEquals(1, store.listSessions().size());
            }
        }
    }

    @Test
    void pausesRequestWhenRouteInterceptEnabledAndGlobalModeNone() throws Exception {
        String request = "GET /orders HTTP/1.1\r\nHost: backend\r\n\r\n";
        withInterceptingRoute("route-intercept", null, null, (store, proxyPort) -> {
            try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                socket.setSoTimeout(500);
                send(socket, request);
                PendingPayload pending = awaitPending(store);
                assertThrows(java.net.SocketTimeoutException.class, () -> socket.getInputStream().read());

                assertTrue(store.releasePending(pending.pendingId(), null));
                socket.setSoTimeout(3_000);
                assertEquals(request, readText(socket, request.length()));
            }
        });
    }

    @Test
    void routeInterceptRespectsMethodAndPathFilter() throws Exception {
        String passthrough = "GET /health HTTP/1.1\r\nHost: backend\r\n\r\n";
        String matching = "POST /orders HTTP/1.1\r\nHost: backend\r\nContent-Length: 0\r\n\r\n";
        withInterceptingRoute("route-filtered", "POST", "/orders", (store, proxyPort) -> {
            try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                socket.setSoTimeout(3_000);
                send(socket, passthrough);
                assertEquals(passthrough, readText(socket, passthrough.length()));
            }
            try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                socket.setSoTimeout(3_000);
                send(socket, matching);
                assertEquals(matching, new String(awaitPending(store).originalBytes(), StandardCharsets.UTF_8));
            }
        });
    }

    @Test
    void droppedRequestClosesClientConnection() throws Exception {
        withInterceptingRoute("route-drop", null, null, (store, proxyPort) -> {
            try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                socket.setSoTimeout(3_000);
                send(socket, "GET /orders HTTP/1.1\r\nHost: backend\r\n\r\n");
                PendingPayload pending = awaitPending(store);

                assertTrue(store.dropPending(pending.pendingId()));
                assertEquals(-1, socket.getInputStream().read());
            }
        });
    }

    @Test
    void forwardsFullPayloadButStoresOnlyUpToCaptureLimit() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("capture-cap"), JsonSupport.objectMapper())) {
            store.configureCaptureLimit(16L);
            int proxyPort = freePort();
            RouteConfig route = new RouteConfig("capped",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", echoServer.port(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of()),
                    0, 0, null, null, List.of(), false);
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve("capture-cap"),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());
            String payload = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!?";

            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    socket.setSoTimeout(3_000);
                    send(socket, payload);
                    assertEquals(payload, readText(socket, payload.length()));
                }

                long deadline = System.currentTimeMillis() + 3_000;
                String sessionId = null;
                boolean truncated = false;
                while (System.currentTimeMillis() < deadline && !truncated) {
                    var sessions = store.listSessions();
                    if (!sessions.isEmpty()) {
                        sessionId = (String) sessions.getFirst().get("sessionId");
                        truncated = Boolean.TRUE.equals(sessions.getFirst().get("captureTruncated"));
                    }
                    if (!truncated) {
                        Thread.sleep(50);
                    }
                }
                assertTrue(truncated, "session should be flagged as capture truncated");
                int storedBytes = store.payloadChunks(sessionId).stream().mapToInt(SessionStore.PayloadChunk::size).sum();
                assertEquals(16, storedBytes);
            }
        }
    }

    @Test
    void countsConnectionsBytesAndExchangesInMetrics() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("metrics"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            RouteConfig route = plainRoute("metered", proxyPort, "127.0.0.1", echoServer.port());
            // The echo upstream returns the client bytes, so this payload comes back as a 404 response.
            String payload = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";

            try (TcpMonProxy proxy = new TcpMonProxy(limitsConfig("metrics", null), new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    socket.setSoTimeout(3_000);
                    send(socket, payload);
                    assertEquals(payload, readText(socket, payload.length()));
                    assertEquals(1L, proxy.metrics().activeConnections().get("metered"));
                }

                ProxyMetrics metrics = proxy.metrics();
                long deadline = System.currentTimeMillis() + 3_000;
                while (System.currentTimeMillis() < deadline && metrics.activeConnections().get("metered") != 0L) {
                    Thread.sleep(50);
                }
                assertEquals(0L, metrics.activeConnections().get("metered"));
                assertEquals(1L, metrics.totalConnections().get("metered"));
                assertEquals((long) payload.length(),
                        metrics.bytes().get(new ProxyMetrics.RouteDirection("metered", com.cafeina.tcpmon.Direction.CLIENT_TO_TARGET)));
                assertEquals((long) payload.length(),
                        metrics.bytes().get(new ProxyMetrics.RouteDirection("metered", com.cafeina.tcpmon.Direction.TARGET_TO_CLIENT)));
                assertEquals(1L, metrics.exchanges().get(new ProxyMetrics.RouteStatusClass("metered", "4xx")));
            }
        }
    }

    @Test
    void closesIdleConnectionAfterIdleTimeout() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("idle"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            ProxyConfig config = limitsConfig("idle",
                    new com.cafeina.tcpmon.ProxyLimitsConfig(java.time.Duration.ofMillis(300), null, null));
            try (TcpMonProxy proxy = new TcpMonProxy(config,
                    new RouteRegistry(List.of(plainRoute("idle", proxyPort, "127.0.0.1", echoServer.port())), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    socket.setSoTimeout(3_000);
                    send(socket, "ping");
                    assertEquals("ping", readText(socket, 4));
                    assertEquals(-1, socket.getInputStream().read(), "proxy should close the idle connection");
                }
                String sessionId = awaitSessionStatus(store, "IDLE_TIMEOUT");
                assertTrue(eventTypes(store, sessionId).contains("IDLE_TIMEOUT"));
            }
        }
    }

    @Test
    void keepsIdleConnectionOpenWhilePayloadIsIntercepted() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("idle-held"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            ProxyConfig config = limitsConfig("idle-held",
                    new com.cafeina.tcpmon.ProxyLimitsConfig(java.time.Duration.ofMillis(200), null, null));
            RouteConfig route = new RouteConfig("idle-held",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", echoServer.port(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of()),
                    0, 0, null, null, List.of(), true);
            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    socket.setSoTimeout(1_000);
                    String request = "GET /held HTTP/1.1\r\nHost: backend\r\n\r\n";
                    send(socket, request);
                    PendingPayload pending = awaitPending(store);
                    assertThrows(java.net.SocketTimeoutException.class, () -> socket.getInputStream().read(),
                            "held connection must stay open past the idle timeout");

                    assertTrue(store.releasePending(pending.pendingId(), null));
                    socket.setSoTimeout(3_000);
                    assertEquals(request, readText(socket, request.length()));
                }
            }
        }
    }

    @Test
    void failsSessionWhenUpstreamConnectTimesOut() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("connect-timeout"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            ProxyConfig config = limitsConfig("connect-timeout",
                    new com.cafeina.tcpmon.ProxyLimitsConfig(null, java.time.Duration.ofMillis(300), null));
            // 192.0.2.1 is TEST-NET-1: it is never routed, so the connect attempt hangs until the timeout.
            try (TcpMonProxy proxy = new TcpMonProxy(config,
                    new RouteRegistry(List.of(plainRoute("connect-timeout", proxyPort, "192.0.2.1", 80)), store), store)) {
                proxy.start();
                long started = System.nanoTime();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    String sessionId = null;
                    long deadline = System.currentTimeMillis() + 5_000;
                    while (System.currentTimeMillis() < deadline) {
                        var sessions = store.listSessions();
                        if (!sessions.isEmpty()) {
                            sessionId = (String) sessions.getFirst().get("sessionId");
                            if (eventTypes(store, sessionId).contains("TARGET_CONNECT_FAILED")) {
                                break;
                            }
                        }
                        Thread.sleep(25);
                    }
                    long elapsedMs = (System.nanoTime() - started) / 1_000_000;
                    assertTrue(sessionId != null && eventTypes(store, sessionId).contains("TARGET_CONNECT_FAILED"),
                            "connect failure should be recorded");
                    assertTrue(elapsedMs < 2_000, "connect should fail within the configured timeout, took " + elapsedMs + " ms");
                }
            }
        }
    }

    @Test
    void failedTargetConnectionAppearsAsFailedRequestRow() throws Exception {
        try (SessionStore store = new SessionStore(tempDir.resolve("failed-target"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            // Nothing listens on this port, so the upstream connect is refused right away.
            int closedPort = freePort();
            try (TcpMonProxy proxy = new TcpMonProxy(limitsConfig("failed-target", null),
                    new RouteRegistry(List.of(plainRoute("failed-target", proxyPort, "127.0.0.1", closedPort)), store), store)) {
                proxy.start();
                try (Socket ignored = new Socket("127.0.0.1", proxyPort)) {
                    List<Map<String, Object>> failedRows = List.of();
                    long deadline = System.currentTimeMillis() + 5_000;
                    while (System.currentTimeMillis() < deadline && failedRows.isEmpty()) {
                        @SuppressWarnings("unchecked")
                        List<Map<String, Object>> rows = (List<Map<String, Object>>) store.listRequestRowsPaginated(
                                "failed-target", 50, null, null, null, null, null, null, true).get("requests");
                        failedRows = rows;
                        Thread.sleep(25);
                    }
                    assertEquals(1, failedRows.size(), "the refused connection is listed as a failed request row");
                    assertEquals("CONNECT", failedRows.getFirst().get("failureReason"));
                    assertEquals(null, failedRows.getFirst().get("exchangeIndex"));
                    assertEquals(1L, store.requestFacets("failed-target").get("failedCount"));
                }
            }
        }
    }

    @Test
    void rejectsConnectionsBeyondMaxConnections() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("max-conn"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            ProxyConfig config = limitsConfig("max-conn",
                    new com.cafeina.tcpmon.ProxyLimitsConfig(null, null, 1));
            try (TcpMonProxy proxy = new TcpMonProxy(config,
                    new RouteRegistry(List.of(plainRoute("max-conn", proxyPort, "127.0.0.1", echoServer.port())), store), store)) {
                proxy.start();
                try (Socket first = new Socket("127.0.0.1", proxyPort)) {
                    first.setSoTimeout(3_000);
                    send(first, "one");
                    assertEquals("one", readText(first, 3));

                    try (Socket second = new Socket("127.0.0.1", proxyPort)) {
                        second.setSoTimeout(3_000);
                        assertEquals(-1, second.getInputStream().read(), "second connection should be closed");
                    }
                    assertEquals(1L, proxy.rejectedConnections());
                    assertEquals(1, store.listSessions().size(), "rejected connections do not create sessions");
                }

                long deadline = System.currentTimeMillis() + 3_000;
                while (proxy.activeConnections() > 0 && System.currentTimeMillis() < deadline) {
                    Thread.sleep(25);
                }
                try (Socket third = new Socket("127.0.0.1", proxyPort)) {
                    third.setSoTimeout(3_000);
                    send(third, "three");
                    assertEquals("three", readText(third, 5));
                }
            }
        }
    }

    private ProxyConfig limitsConfig(String dir, com.cafeina.tcpmon.ProxyLimitsConfig limits) {
        return new ProxyConfig(
                new UiConfig("127.0.0.1", 0, false, null, null),
                tempDir.resolve(dir),
                InterceptMode.NONE,
                List.of("TLSv1.3", "TLSv1.2"),
                List.of(),
                com.cafeina.tcpmon.LoggingConfig.defaults(),
                null,
                null,
                limits);
    }

    @Test
    void capturesWebsocketFramesAfter101Upgrade() throws Exception {
        try (WebSocketEchoServer webSocketServer = new WebSocketEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("ws"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            RouteConfig route = plainRoute("ws", proxyPort, "127.0.0.1", webSocketServer.port());
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve("ws"),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());
            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket socket = new Socket("127.0.0.1", proxyPort)) {
                    socket.setSoTimeout(3_000);
                    send(socket, "GET /chat HTTP/1.1\r\nHost: example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                            + "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
                    InputStream input = socket.getInputStream();
                    String head = readHttpHead(input);
                    assertTrue(head.startsWith("HTTP/1.1 101"), head);
                    assertEquals("welcome", readServerTextFrame(input));

                    socket.getOutputStream().write(WebSocketFrameParserTest.frame(0x81,
                            "hi".getBytes(StandardCharsets.UTF_8), new byte[]{9, 8, 7, 6}));
                    socket.getOutputStream().flush();
                    assertEquals("echo:hi", readServerTextFrame(input));

                    String sessionId = (String) store.listSessions().get(0).get("sessionId");
                    List<com.cafeina.tcpmon.session.StoredWebSocketFrame> frames = awaitFrames(store, sessionId, 3);
                    assertEquals(List.of("TARGET_TO_CLIENT:welcome", "CLIENT_TO_TARGET:hi", "TARGET_TO_CLIENT:echo:hi"),
                            frames.stream().map(stored -> stored.frame().direction() + ":"
                                    + new String(stored.frame().payload(), StandardCharsets.UTF_8)).toList());
                    assertTrue(frames.stream().allMatch(stored -> stored.frame().opcode() == 1 && stored.frame().fin()));
                    assertEquals(true, store.sessionDetails(sessionId).get("websocket"));
                    @SuppressWarnings("unchecked")
                    List<Map<String, Object>> requests = (List<Map<String, Object>>) store
                            .listRequestRowsPaginated("ws", 10, null, null, null, null).get("requests");
                    assertEquals(1, requests.size(), "frame bytes are not parsed as extra HTTP exchanges");
                    assertEquals("101", requests.get(0).get("responseStatusCode"));
                }
            }
        }
    }

    private static List<com.cafeina.tcpmon.session.StoredWebSocketFrame> awaitFrames(SessionStore store, String sessionId,
                                                                                    int count) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 3_000;
        List<com.cafeina.tcpmon.session.StoredWebSocketFrame> frames = List.of();
        while (System.currentTimeMillis() < deadline) {
            frames = store.listWebSocketFrames(sessionId, 100, null);
            if (frames.size() >= count) {
                return frames;
            }
            Thread.sleep(25);
        }
        throw new AssertionError("expected " + count + " frames, got " + frames.size());
    }

    private static String readHttpHead(InputStream input) throws Exception {
        StringBuilder head = new StringBuilder();
        while (!head.toString().endsWith("\r\n\r\n")) {
            int next = input.read();
            if (next < 0) {
                throw new AssertionError("connection closed while reading head: " + head);
            }
            head.append((char) next);
        }
        return head.toString();
    }

    /** Reads one unmasked server text frame with a payload shorter than 126 bytes. */
    private static String readServerTextFrame(InputStream input) throws Exception {
        byte[] header = input.readNBytes(2);
        assertEquals(0x81, header[0] & 0xFF);
        return new String(input.readNBytes(header[1] & 0x7F), StandardCharsets.UTF_8);
    }

    /** Accepts one connection, answers the upgrade with 101 plus a welcome frame, then echoes one client frame. */
    private static final class WebSocketEchoServer implements AutoCloseable {
        private final ServerSocket serverSocket = new ServerSocket(0);
        private final Thread thread = new Thread(this::serve, "ws-echo-server");

        private WebSocketEchoServer() throws Exception {
            thread.setDaemon(true);
            thread.start();
        }

        private int port() {
            return serverSocket.getLocalPort();
        }

        private void serve() {
            try (Socket client = serverSocket.accept()) {
                InputStream input = client.getInputStream();
                OutputStream output = client.getOutputStream();
                readHttpHead(input);
                byte[] head = ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        + "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1);
                output.write(WebSocketFrameParserTest.concat(head,
                        WebSocketFrameParserTest.frame(0x81, "welcome".getBytes(StandardCharsets.UTF_8), null)));
                output.flush();
                byte[] header = input.readNBytes(2);
                byte[] mask = input.readNBytes(4);
                byte[] payload = input.readNBytes(header[1] & 0x7F);
                for (int i = 0; i < payload.length; i++) {
                    payload[i] ^= mask[i & 3];
                }
                output.write(WebSocketFrameParserTest.frame(0x81,
                        ("echo:" + new String(payload, StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8), null));
                output.flush();
                input.read();
            } catch (Exception ignored) {
                // The test fails on its own assertions if the exchange did not complete.
            }
        }

        @Override
        public void close() throws Exception {
            serverSocket.close();
        }
    }

    private static RouteConfig plainRoute(String id, int listenerPort, String targetHost, int targetPort) {
        return new RouteConfig(id,
                new ListenerConfig("127.0.0.1", listenerPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                new TargetConfig(targetHost, targetPort, TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of()),
                0, 0, null, null, List.of(), false);
    }

    private static String awaitSessionStatus(SessionStore store, String status) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 3_000;
        while (System.currentTimeMillis() < deadline) {
            for (var session : store.listSessions()) {
                if (status.equals(session.get("status"))) {
                    return (String) session.get("sessionId");
                }
            }
            Thread.sleep(25);
        }
        throw new AssertionError("no session reached status " + status + ": " + store.listSessions());
    }

    @SuppressWarnings("unchecked")
    private static List<String> eventTypes(SessionStore store, String sessionId) {
        var details = store.sessionDetails(sessionId);
        if (details == null) {
            return List.of();
        }
        return ((List<com.cafeina.tcpmon.session.SessionEvent>) details.get("events")).stream()
                .map(com.cafeina.tcpmon.session.SessionEvent::type)
                .toList();
    }

    private interface InterceptScenario {
        void run(SessionStore store, int proxyPort) throws Exception;
    }

    private void withInterceptingRoute(String id, String method, String pathContains, InterceptScenario scenario) throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve(id), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            RouteConfig route = new RouteConfig(id,
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    new TargetConfig("127.0.0.1", echoServer.port(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of()),
                    0, 0, method, pathContains, List.of(), true);
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve(id),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());
            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                scenario.run(store, proxyPort);
            }
        }
    }

    private static void send(Socket socket, String text) throws Exception {
        OutputStream outputStream = socket.getOutputStream();
        outputStream.write(text.getBytes(StandardCharsets.UTF_8));
        outputStream.flush();
    }

    private static String readText(Socket socket, int length) throws Exception {
        return new String(socket.getInputStream().readNBytes(length), StandardCharsets.UTF_8);
    }

    private static PendingPayload awaitPending(SessionStore store) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        while (System.nanoTime() < deadline) {
            for (var session : store.listSessions()) {
                List<PendingPayload> pending = store.pendingPayloads(String.valueOf(session.get("sessionId")));
                if (!pending.isEmpty()) {
                    return pending.getFirst();
                }
            }
            Thread.sleep(20);
        }
        throw new AssertionError("No pending payload was captured");
    }

    @Test
    void proxiesTlsInboundAndOutboundTraffic() throws Exception {
        SelfSignedCertificate backendCertificate = new SelfSignedCertificate("backend.local");
        SelfSignedCertificate listenerCertificate = new SelfSignedCertificate("listener.local");
        try (TlsEchoServer echoServer = new TlsEchoServer(backendCertificate);
             SessionStore store = new SessionStore(tempDir.resolve("tls-sessions"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            RouteConfig route = new RouteConfig("default",
                    new ListenerConfig(
                            "127.0.0.1",
                            proxyPort,
                            TransportMode.TLS,
                            ClientAuthMode.NONE,
                            new TlsMaterial(
                                    listenerCertificate.certificate().toPath(),
                                    listenerCertificate.privateKey().toPath(),
                                    null,
                                    null,
                                    null,
                                    null,
                                    "PKCS12",
                                    "PKCS12"),
                            List.of(),
                            List.of(),
                            null),
                    new TargetConfig(
                            "127.0.0.1",
                            echoServer.port(),
                            TransportMode.TLS,
                            "backend.local",
                            false,
                            false,
                            false,
                            new TlsMaterial(
                                    null,
                                    null,
                                    null,
                                    null,
                                    backendCertificate.certificate().toPath(),
                                    null,
                                    "PKCS12",
                                    "PKCS12"),
                            List.of(),
                            List.of()),
                    0, 0, null, null, List.of(), false);
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve("tls-sessions"),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());

            try (TcpMonProxy proxy = new TcpMonProxy(config, new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                String response = tlsClientRequest(proxyPort, "secure");
                assertEquals("secure", response);
                assertEquals(1, store.listSessions().size());
                String sessionId = store.listSessions().getFirst().get("sessionId").toString();
                var details = store.sessionDetails(sessionId);
                assertTrue(details.toString().contains("cipherSuite"));
            }
        } finally {
            backendCertificate.delete();
            listenerCertificate.delete();
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void recordsOutboundAlpnSniAndCertificateChain() throws Exception {
        SelfSignedCertificate targetCertificate = new SelfSignedCertificate("tls-target.local");
        try (TlsEchoServer tlsBackend = new TlsEchoServer(targetCertificate);
             SessionStore store = new SessionStore(tempDir.resolve("tls-details"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            TargetConfig target = new TargetConfig(
                    "target", "TLS", "127.0.0.1", tlsBackend.port(), TransportMode.TLS,
                    "tls-target.local", true, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig(
                    "tls-details",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    List.of(target),
                    "target",
                    0, 0, null, null, List.of(), false);
            store.insertRoute(route);
            try (TcpMonProxy proxy = new TcpMonProxy(limitsConfig("tls-details", null),
                    new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket client = new Socket("127.0.0.1", proxyPort)) {
                    client.setSoTimeout(5_000);
                    send(client, "hello");
                    assertEquals("hello", readText(client, 5));
                }

                Map<String, Object> outbound = Map.of();
                long deadline = System.currentTimeMillis() + 5_000;
                while (System.currentTimeMillis() < deadline && !outbound.containsKey("certificates")) {
                    if (!store.listSessions().isEmpty()) {
                        String sessionId = store.listSessions().getFirst().get("sessionId").toString();
                        outbound = (Map<String, Object>) store.sessionDetails(sessionId).get("outboundTls");
                    }
                    Thread.sleep(25);
                }

                assertTrue(outbound.get("protocol").toString().startsWith("TLSv1."));
                assertEquals("tls-target.local", outbound.get("sniHost"));
                // The proxy offers no ALPN protocols to the target, so none is negotiated.
                assertTrue(!outbound.containsKey("alpn"), "no ALPN without an offer: " + outbound);
                assertEquals(false, outbound.get("peerVerified"), "insecureTrustAll accepts the chain unverified");
                assertTrue(((Number) outbound.get("handshakeMs")).longValue() >= 0);
                List<Map<String, Object>> chain = (List<Map<String, Object>>) outbound.get("certificates");
                assertEquals(1, chain.size());
                assertEquals("CN=tls-target.local", chain.getFirst().get("subject"));
                assertEquals(CertificateSummary.sha256Fingerprint(targetCertificate.cert()),
                        chain.getFirst().get("sha256Fingerprint"));
            }
        } finally {
            targetCertificate.delete();
        }
    }

    @Test
    void recordsConnectionTimingForTlsTarget() throws Exception {
        SelfSignedCertificate targetCertificate = new SelfSignedCertificate("localhost");
        try (TlsEchoServer tlsBackend = new TlsEchoServer(targetCertificate);
             SessionStore store = new SessionStore(tempDir.resolve("timing-tls"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            // A host name, not an IP literal, so the DNS lookup is timed.
            TargetConfig target = new TargetConfig(
                    "target", "TLS", "localhost", tlsBackend.port(), TransportMode.TLS,
                    null, true, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig(
                    "timing-tls",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    List.of(target),
                    "target",
                    0, 0, null, null, List.of(), false);
            store.insertRoute(route);
            try (TcpMonProxy proxy = new TcpMonProxy(limitsConfig("timing-tls", null),
                    new RouteRegistry(List.of(route), store), store)) {
                proxy.start();
                try (Socket client = new Socket("127.0.0.1", proxyPort)) {
                    client.setSoTimeout(5_000);
                    send(client, "hello");
                    assertEquals("hello", readText(client, 5));
                }

                Map<String, Object> timing = awaitConnectionTiming(store, "tlsHandshakeMs");
                assertTrue(((Number) timing.get("dnsMs")).longValue() >= 0, "DNS timed for a host name: " + timing);
                assertTrue(((Number) timing.get("connectMs")).longValue() >= 0);
                assertTrue(((Number) timing.get("tlsHandshakeMs")).longValue() >= 0);
            }
        } finally {
            targetCertificate.delete();
        }
    }

    @Test
    void skipsDnsTimingForIpTargets() throws Exception {
        try (StreamEchoServer echoServer = new StreamEchoServer();
             SessionStore store = new SessionStore(tempDir.resolve("timing-ip"), JsonSupport.objectMapper())) {
            int proxyPort = freePort();
            try (TcpMonProxy proxy = new TcpMonProxy(limitsConfig("timing-ip", null),
                    new RouteRegistry(List.of(plainRoute("timing-ip", proxyPort, "127.0.0.1", echoServer.port())), store), store)) {
                proxy.start();
                try (Socket client = new Socket("127.0.0.1", proxyPort)) {
                    client.setSoTimeout(5_000);
                    send(client, "ping");
                    assertEquals("ping", readText(client, 4));
                }

                Map<String, Object> timing = awaitConnectionTiming(store, "connectMs");
                assertTrue(!timing.containsKey("dnsMs"), "no DNS lookup for an IP literal: " + timing);
                assertTrue(!timing.containsKey("tlsHandshakeMs"), "no TLS for a plain target: " + timing);
            }
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> awaitConnectionTiming(SessionStore store, String key) throws InterruptedException {
        Map<String, Object> timing = Map.of();
        long deadline = System.currentTimeMillis() + 5_000;
        while (System.currentTimeMillis() < deadline && !timing.containsKey(key)) {
            if (!store.listSessions().isEmpty()) {
                String sessionId = store.listSessions().getFirst().get("sessionId").toString();
                timing = (Map<String, Object>) store.sessionDetails(sessionId).get("connectionTiming");
            }
            Thread.sleep(25);
        }
        assertTrue(timing.containsKey(key), "connection timing has " + key + ": " + timing);
        return timing;
    }

    @Test
    void switchesActiveTargetLiveWithoutRebindingListener() throws Exception {
        SelfSignedCertificate tlsBackendCert = new SelfSignedCertificate("tls-target.local");
        try (ServerSocket plainBackend = new ServerSocket(0);
             TlsEchoServer tlsBackend = new TlsEchoServer(tlsBackendCert);
             SessionStore store = new SessionStore(tempDir.resolve("live-switch"), JsonSupport.objectMapper())) {
            Thread plainThread = Thread.ofVirtual().start(() -> {
                try (Socket client = plainBackend.accept();
                     InputStream in = client.getInputStream();
                     OutputStream out = client.getOutputStream()) {
                    byte[] buf = new byte[64];
                    int read = in.read(buf);
                    if (read > 0) {
                        out.write(("plain:" + new String(buf, 0, read, StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8));
                        out.flush();
                    }
                } catch (Exception ignored) {
                }
            });

            int proxyPort = freePort();
            TargetConfig targetA = new TargetConfig(
                    "target-a", "Plain", "127.0.0.1", plainBackend.getLocalPort(), TransportMode.PLAIN,
                    null, false, false, false, emptyTls(), List.of(), List.of());
            TargetConfig targetB = new TargetConfig(
                    "target-b", "TLS", "127.0.0.1", tlsBackend.port(), TransportMode.TLS,
                    "tls-target.local", true, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig(
                    "multi-switch",
                    new ListenerConfig("127.0.0.1", proxyPort, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null),
                    List.of(targetA, targetB),
                    "target-a",
                    0, 0, null, null, List.of(), false);
            store.insertRoute(route);
            RouteRegistry registry = new RouteRegistry(List.of(route), store);
            ProxyConfig config = new ProxyConfig(
                    new UiConfig("127.0.0.1", 0, false, null, null),
                    tempDir.resolve("live-switch"),
                    InterceptMode.NONE,
                    List.of("TLSv1.3", "TLSv1.2"),
                    List.of());

            try (TcpMonProxy proxy = new TcpMonProxy(config, registry, store)) {
                proxy.start();

                try (Socket client = new Socket("127.0.0.1", proxyPort)) {
                    client.getOutputStream().write("one".getBytes(StandardCharsets.UTF_8));
                    client.getOutputStream().flush();
                    byte[] buf = new byte[64];
                    int read = client.getInputStream().read(buf);
                    assertEquals("plain:one", new String(buf, 0, read, StandardCharsets.UTF_8));
                }

                // Switch active target in-place without rebinding the listener
                registry.switchActiveTarget("multi-switch", "target-b");

                try (Socket client = new Socket("127.0.0.1", proxyPort)) {
                    client.getOutputStream().write("two".getBytes(StandardCharsets.UTF_8));
                    client.getOutputStream().flush();
                    byte[] buf = new byte[64];
                    int read = client.getInputStream().read(buf);
                    assertEquals("two", new String(buf, 0, read, StandardCharsets.UTF_8));
                }
            }
            plainThread.join(1000);
        } finally {
            tlsBackendCert.delete();
        }
    }

    private static String tlsClientRequest(int port, String payload) throws Exception {
        NioEventLoopGroup group = new NioEventLoopGroup(1);
        ArrayBlockingQueue<String> responses = new ArrayBlockingQueue<>(1);
        CountDownLatch latch = new CountDownLatch(1);
        try {
            Bootstrap bootstrap = new Bootstrap()
                    .group(group)
                    .channel(NioSocketChannel.class)
                    .handler(new ChannelInitializer<SocketChannel>() {
                        @Override
                        protected void initChannel(SocketChannel channel) throws Exception {
                            channel.pipeline().addLast(SslContextBuilder.forClient()
                                    .trustManager(InsecureTrustManagerFactory.INSTANCE)
                                    .build()
                                    .newHandler(channel.alloc()));
                            channel.pipeline().addLast(new SimpleChannelInboundHandler<ByteBuf>() {
                                @Override
                                public void channelActive(ChannelHandlerContext context) {
                                    context.writeAndFlush(Unpooled.wrappedBuffer(payload.getBytes(StandardCharsets.UTF_8)));
                                }

                                @Override
                                protected void channelRead0(ChannelHandlerContext context, ByteBuf message) {
                                    byte[] bytes = new byte[message.readableBytes()];
                                    message.readBytes(bytes);
                                    responses.offer(new String(bytes, StandardCharsets.UTF_8));
                                    context.close();
                                }

                                @Override
                                public void channelInactive(ChannelHandlerContext context) {
                                    latch.countDown();
                                }
                            });
                        }
                    });

            Channel channel = bootstrap.connect("127.0.0.1", port).sync().channel();
            assertTrue(latch.await(10, TimeUnit.SECONDS));
            channel.close().syncUninterruptibly();
            return responses.poll(1, TimeUnit.SECONDS);
        } finally {
            group.shutdownGracefully().sync();
        }
    }

    private static TlsMaterial emptyTls() {
        return new TlsMaterial(null, null, null, null, null, null, "PKCS12", "PKCS12");
    }

    private static int freePort() throws Exception {
        try (ServerSocket socket = new ServerSocket(0)) {
            return socket.getLocalPort();
        }
    }

    /** Echoes every byte back on each accepted connection until the peer closes it. */
    private static final class StreamEchoServer implements AutoCloseable {
        private final ServerSocket serverSocket = new ServerSocket(0);

        StreamEchoServer() throws Exception {
            Thread.ofVirtual().start(() -> {
                while (!serverSocket.isClosed()) {
                    try {
                        Socket client = serverSocket.accept();
                        Thread.ofVirtual().start(() -> echo(client));
                    } catch (Exception ignored) {
                        return;
                    }
                }
            });
        }

        private static void echo(Socket client) {
            try (client;
                 InputStream inputStream = client.getInputStream();
                 OutputStream outputStream = client.getOutputStream()) {
                inputStream.transferTo(outputStream);
            } catch (Exception ignored) {
            }
        }

        int port() {
            return serverSocket.getLocalPort();
        }

        @Override
        public void close() throws Exception {
            serverSocket.close();
        }
    }

    private static final class EchoServer implements AutoCloseable {
        private final ServerSocket serverSocket;
        private final Thread thread;

        private EchoServer(ServerSocket serverSocket, Thread thread) {
            this.serverSocket = serverSocket;
            this.thread = thread;
        }

        static EchoServer plain() throws Exception {
            ServerSocket socket = new ServerSocket(0);
            Thread thread = Thread.ofVirtual().start(() -> {
                try (Socket client = socket.accept();
                     InputStream inputStream = client.getInputStream();
                     OutputStream outputStream = client.getOutputStream()) {
                    byte[] bytes = inputStream.readNBytes(5);
                    outputStream.write(bytes);
                    outputStream.flush();
                } catch (Exception ignored) {
                }
            });
            return new EchoServer(socket, thread);
        }

        int port() {
            return serverSocket.getLocalPort();
        }

        @Override
        public void close() throws Exception {
            serverSocket.close();
            thread.join(1_000);
        }
    }

    private static final class TlsEchoServer implements AutoCloseable {
        private final NioEventLoopGroup boss = new NioEventLoopGroup(1);
        private final NioEventLoopGroup worker = new NioEventLoopGroup(1);
        private final Channel channel;

        private TlsEchoServer(SelfSignedCertificate certificate) throws Exception {
            channel = new ServerBootstrap()
                    .group(boss, worker)
                    .channel(NioServerSocketChannel.class)
                    .childHandler(new ChannelInitializer<SocketChannel>() {
                        @Override
                        protected void initChannel(SocketChannel ch) throws Exception {
                            ch.pipeline().addLast(SslContextBuilder.forServer(certificate.certificate(), certificate.privateKey()).build().newHandler(ch.alloc()));
                            ch.pipeline().addLast(new SimpleChannelInboundHandler<ByteBuf>() {
                                @Override
                                protected void channelRead0(ChannelHandlerContext context, ByteBuf message) {
                                    context.writeAndFlush(message.retainedDuplicate()).addListener(ChannelFutureListener.CLOSE_ON_FAILURE);
                                }
                            });
                        }
                    })
                    .bind(0)
                    .sync()
                    .channel();
        }

        int port() {
            return ((java.net.InetSocketAddress) channel.localAddress()).getPort();
        }

        @Override
        public void close() {
            channel.close().syncUninterruptibly();
            boss.shutdownGracefully().syncUninterruptibly();
            worker.shutdownGracefully().syncUninterruptibly();
        }
    }
}
