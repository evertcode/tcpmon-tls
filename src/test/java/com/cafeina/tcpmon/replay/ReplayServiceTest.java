package com.cafeina.tcpmon.replay;

import com.cafeina.tcpmon.ClientAuthMode;
import com.cafeina.tcpmon.InterceptMode;
import com.cafeina.tcpmon.ListenerConfig;
import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TlsMaterial;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.UiConfig;
import com.cafeina.tcpmon.proxy.RouteRegistry;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ReplayServiceTest {
    @Test
    void resolvesListenerEndpointForRecaptureMode() {
        ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
        TargetConfig target = new TargetConfig("example.com", 443, TransportMode.TLS, "example.com", true, false, false, emptyTls(), List.of(), List.of());
        RouteConfig route = new RouteConfig("default", listener, target, 0, 0, null, null, List.of(), false);
        ProxyConfig config = replayServiceConfig();
        ReplayService replayService = new ReplayService(config, new RouteRegistry(List.of(route), null));

        ReplayService.Endpoint endpoint = replayService.resolveEndpoint(route, ReplayDestination.LISTENER);

        assertEquals("127.0.0.1", endpoint.host());
        assertEquals(9000, endpoint.port());
    }

    @Test
    void replayWaitsForResponseBytes() throws Exception {
        try (ServerSocket serverSocket = new ServerSocket(0)) {
            Thread server = Thread.ofVirtual().start(() -> {
                try (Socket socket = serverSocket.accept();
                     InputStream input = socket.getInputStream();
                     OutputStream output = socket.getOutputStream()) {
                    input.readNBytes(18);
                    output.write(("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok").getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
                    output.flush();
                    Thread.sleep(200);
                } catch (Exception ignored) {
                }
            });

            ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
            TargetConfig target = new TargetConfig("127.0.0.1", serverSocket.getLocalPort(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig("default", listener, target, 0, 0, null, null, List.of(), false);
            ProxyConfig cfg = replayServiceConfig();
            ReplayService replayService = new ReplayService(cfg, new RouteRegistry(List.of(route), null));

            Map<String, Object> result = replayService.replay(
                    "GET / HTTP/1.1\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1),
                    "default",
                    ReplayDestination.TARGET);

            assertTrue(((Integer) result.get("bytesReceived")) > 0);
            server.join(1_000);
        }
    }

    @Test
    void returnsResponseStatusCodeForHttpResponse() throws Exception {
        Map<String, Object> result = replayAgainst("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));

        assertEquals(404, result.get("responseStatusCode"));
        assertEquals(false, result.get("responseTruncated"));
    }

    @Test
    void returnsNullStatusCodeForNonHttpResponse() throws Exception {
        Map<String, Object> result = replayAgainst("PONG\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));

        assertTrue(result.containsKey("responseStatusCode"));
        assertNull(result.get("responseStatusCode"));
        assertNull(ReplayService.parseStatusCode(new byte[0]));
        assertNull(ReplayService.parseStatusCode("HTTP/1.1 OK\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1)));
        assertEquals(204, ReplayService.parseStatusCode("HTTP/2 204\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1)));
    }

    @Test
    void includesResponseBodyAsBase64() throws Exception {
        byte[] response = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);

        Map<String, Object> result = replayAgainst(response);

        assertArrayEquals(response, java.util.Base64.getDecoder().decode((String) result.get("responseBase64")));
    }

    @Test
    void truncatesResponseBodyAboveLimit() throws Exception {
        byte[] response = new byte[ReplayService.RESPONSE_BODY_LIMIT_BYTES + 512];
        java.util.Arrays.fill(response, (byte) 'x');

        Map<String, Object> result = replayAgainst(response);

        byte[] captured = java.util.Base64.getDecoder().decode((String) result.get("responseBase64"));
        assertEquals(ReplayService.RESPONSE_BODY_LIMIT_BYTES, captured.length);
        assertEquals(response.length, result.get("bytesReceived"));
        assertEquals(true, result.get("responseTruncated"));
    }

    @Test
    void replaysToSpecificNonActiveTargetId() throws Exception {
        try (ServerSocket primary = new ServerSocket(0);
             ServerSocket secondary = new ServerSocket(0)) {
            Thread secondaryThread = Thread.ofVirtual().start(() -> {
                try (Socket socket = secondary.accept();
                     InputStream input = socket.getInputStream();
                     OutputStream output = socket.getOutputStream()) {
                    input.readNBytes(18);
                    output.write("HTTP/1.1 202 Accepted\r\nContent-Length: 9\r\n\r\nsecondary".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
                    output.flush();
                } catch (Exception ignored) {
                }
            });

            ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
            TargetConfig t1 = new TargetConfig("t1", "Primary", "127.0.0.1", primary.getLocalPort(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            TargetConfig t2 = new TargetConfig("t2", "Secondary", "127.0.0.1", secondary.getLocalPort(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig("multi", listener, List.of(t1, t2), "t1", 0, 0, null, null, List.of(), false);
            ReplayService replayService = new ReplayService(replayServiceConfig(), new RouteRegistry(List.of(route), null));

            Map<String, Object> result = replayService.replay(
                    route,
                    ReplayDestination.TARGET,
                    "t2",
                    "GET / HTTP/1.1\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
            secondaryThread.join(1_000);

            assertEquals(202, result.get("responseStatusCode"));
            assertEquals("t2", result.get("targetId"));
            assertEquals("127.0.0.1:" + secondary.getLocalPort(), result.get("target"));
        }
    }

    @Test
    void replaysToActiveTargetWhenTargetIdOmitted() throws Exception {
        try (ServerSocket activeServer = new ServerSocket(0)) {
            Thread activeThread = Thread.ofVirtual().start(() -> {
                try (Socket socket = activeServer.accept();
                     InputStream input = socket.getInputStream();
                     OutputStream output = socket.getOutputStream()) {
                    input.readNBytes(18);
                    output.write("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nactive".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
                    output.flush();
                } catch (Exception ignored) {
                }
            });

            ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
            TargetConfig t1 = new TargetConfig("t1", "Active", "127.0.0.1", activeServer.getLocalPort(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            TargetConfig t2 = new TargetConfig("t2", "Idle", "127.0.0.1", 65500, TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig("multi", listener, List.of(t1, t2), "t1", 0, 0, null, null, List.of(), false);
            ReplayService replayService = new ReplayService(replayServiceConfig(), new RouteRegistry(List.of(route), null));

            Map<String, Object> result = replayService.replay(
                    route,
                    ReplayDestination.TARGET,
                    null,
                    "GET / HTTP/1.1\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
            activeThread.join(1_000);

            assertEquals(200, result.get("responseStatusCode"));
            assertEquals("t1", result.get("targetId"));
        }
    }

    @Test
    void throwsWhenTargetIdDoesNotExistOnRoute() {
        ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
        TargetConfig t1 = new TargetConfig("t1", "Active", "127.0.0.1", 8080, TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
        RouteConfig route = new RouteConfig("multi", listener, List.of(t1), "t1", 0, 0, null, null, List.of(), false);
        ReplayService replayService = new ReplayService(replayServiceConfig(), new RouteRegistry(List.of(route), null));

        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () ->
                replayService.replay(route, ReplayDestination.TARGET, "unknown-target", "GET / HTTP/1.1\r\n\r\n".getBytes()));
    }

    private static Map<String, Object> replayAgainst(byte[] serverResponse) throws Exception {
        try (ServerSocket serverSocket = new ServerSocket(0)) {
            Thread server = Thread.ofVirtual().start(() -> {
                try (Socket socket = serverSocket.accept();
                     InputStream input = socket.getInputStream();
                     OutputStream output = socket.getOutputStream()) {
                    input.readNBytes(18);
                    output.write(serverResponse);
                    output.flush();
                } catch (Exception ignored) {
                }
            });

            ListenerConfig listener = new ListenerConfig("127.0.0.1", 9000, TransportMode.PLAIN, ClientAuthMode.NONE, emptyTls(), List.of(), List.of(), null);
            TargetConfig target = new TargetConfig("127.0.0.1", serverSocket.getLocalPort(), TransportMode.PLAIN, null, false, false, false, emptyTls(), List.of(), List.of());
            RouteConfig route = new RouteConfig("default", listener, target, 0, 0, null, null, List.of(), false);
            ReplayService replayService = new ReplayService(replayServiceConfig(), new RouteRegistry(List.of(route), null));

            Map<String, Object> result = replayService.replay(
                    "GET / HTTP/1.1\r\n\r\n".getBytes(java.nio.charset.StandardCharsets.ISO_8859_1),
                    "default",
                    ReplayDestination.TARGET);
            server.join(1_000);
            return result;
        }
    }

    private static TlsMaterial emptyTls() {
        return new TlsMaterial(null, null, null, null, null, null, "PKCS12", "PKCS12");
    }

    private static ProxyConfig replayServiceConfig() {
        return new ProxyConfig(
                new UiConfig("127.0.0.1", 8080, true, null, null),
                Path.of("./sessions"),
                InterceptMode.NONE,
                List.of("TLSv1.3", "TLSv1.2"),
                List.of());
    }
}
