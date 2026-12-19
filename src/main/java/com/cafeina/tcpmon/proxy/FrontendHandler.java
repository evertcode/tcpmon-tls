package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.MockRule;
import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.session.ConnectionTiming;
import com.cafeina.tcpmon.session.PendingPayload;
import com.cafeina.tcpmon.session.SessionStore;
import com.cafeina.tcpmon.tls.TlsContextFactory;
import com.cafeina.tcpmon.tls.TlsHandshakeDetails;
import io.netty.bootstrap.Bootstrap;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInboundHandlerAdapter;
import io.netty.channel.ChannelOption;
import io.netty.channel.socket.nio.NioSocketChannel;
import io.netty.handler.ssl.SslContext;
import io.netty.handler.ssl.SslHandler;
import io.netty.handler.ssl.SslHandshakeCompletionEvent;
import io.netty.handler.timeout.IdleStateEvent;
import io.netty.util.NetUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

final class FrontendHandler extends ChannelInboundHandlerAdapter {
    private static final Logger log = LoggerFactory.getLogger(FrontendHandler.class);
    private final ProxyConfig config;
    private final RouteConfig route;
    private final RouteRegistry registry;
    private final SessionStore sessionStore;
    private final SslContext outboundSslContext;
    private long channelActiveNanos;
    private volatile Channel outboundChannel;
    private volatile String sessionId;
    private volatile String closeStatus = "CLIENT_CLOSED";
    private boolean heldAtLastIdleCheck;
    private WebSocketCapture webSocket;
    private final ProxyMetrics metrics;

    FrontendHandler(ProxyConfig config, RouteConfig route, RouteRegistry registry, SessionStore sessionStore, SslContext outboundSslContext) {
        this(config, route, registry, sessionStore, outboundSslContext, new ProxyMetrics());
    }

    FrontendHandler(ProxyConfig config, RouteConfig route, RouteRegistry registry, SessionStore sessionStore,
                    SslContext outboundSslContext, ProxyMetrics metrics) {
        this.metrics = metrics;
        this.config = config;
        this.route = route;
        this.registry = registry;
        this.sessionStore = sessionStore;
        this.outboundSslContext = outboundSslContext;
    }

    /**
     * Mock/intercept/delay settings must reflect the latest control-plane update even for
     * connections accepted before that update, so they are re-read from the registry per
     * request instead of relying on {@link #route}, which is fixed at connection-accept time
     * (target/listener/TLS identity legitimately stays pinned to the connection).
     */
    private RouteConfig liveRoute() {
        return registry.findById(route.id()).orElse(route);
    }

    @Override
    public void channelActive(ChannelHandlerContext context) {
        channelActiveNanos = System.nanoTime();
        Channel inboundChannel = context.channel();
        inboundChannel.config().setAutoRead(false);
        InetSocketAddress client = (InetSocketAddress) inboundChannel.remoteAddress();
        InetSocketAddress listener = (InetSocketAddress) inboundChannel.localAddress();
        this.sessionId = sessionStore.openSession(
                route.id(),
                client.getHostString() + ":" + client.getPort(),
                listener.getHostString() + ":" + listener.getPort(),
                route.target().host() + ":" + route.target().port());
        this.webSocket = new WebSocketCapture(sessionId, sessionStore);
        log.debug("Client connected routeId={} sessionId={} client={} listener={}",
                route.id(), sessionId, client, listener);
        sessionStore.recordLifecycleAsync(sessionId, "CLIENT_CONNECTED", Map.of("client", client.toString()));

        Bootstrap bootstrap = new Bootstrap()
                .group(inboundChannel.eventLoop())
                .channel(NioSocketChannel.class)
                .option(ChannelOption.AUTO_READ, true)
                .option(ChannelOption.CONNECT_TIMEOUT_MILLIS, (int) Math.min(Integer.MAX_VALUE,
                        config.limits().connectTimeout().toMillis()))
                .handler(new OutboundInitializer(inboundChannel, sessionId, config, route, sessionStore, outboundSslContext, metrics, webSocket));

        TargetAddress target = resolveTarget(route.target().host(), route.target().port());
        long connectStartNanos = System.nanoTime();
        bootstrap.connect(target.address()).addListener((ChannelFutureListener) future -> {
            if (future.isSuccess()) {
                sessionStore.recordConnectionTimingAsync(sessionId,
                        ConnectionTiming.connected(target.dnsMs(), elapsedMillisSince(connectStartNanos)));
                outboundChannel = future.channel();
                log.debug("Target connected routeId={} sessionId={} target={}",
                        route.id(), sessionId, future.channel().remoteAddress());
                sessionStore.recordLifecycleAsync(sessionId, "TARGET_CONNECTED", Map.of("target", future.channel().remoteAddress().toString()));
                inboundChannel.config().setAutoRead(true);
                inboundChannel.read();
            } else {
                sessionStore.recordLifecycleAsync(sessionId, "TARGET_CONNECT_FAILED", Map.of("error", future.cause().toString()));
                log.warn("Target connection failed routeId={} sessionId={} target={}:{} error={}",
                        route.id(), sessionId, route.target().host(), route.target().port(), future.cause().toString());
                // Read whatever the client already sent so it gets captured (as a mock match, or as a
                // dropped/no-response request below) instead of silently vanishing from the session list.
                inboundChannel.config().setAutoRead(true);
                inboundChannel.read();
            }
        });
    }

    @Override
    public void channelRead(ChannelHandlerContext context, Object message) {
        if (!(message instanceof ByteBuf buffer)) {
            context.fireChannelRead(message);
            return;
        }

        byte[] payload = new byte[buffer.readableBytes()];
        buffer.readBytes(payload);
        buffer.release();
        metrics.bytesTransferred(route.id(), Direction.CLIENT_TO_TARGET, payload.length);

        RouteConfig liveRoute = liveRoute();
        if (webSocket.upgraded()) {
            forwardWebSocketBytes(context, liveRoute, payload);
            return;
        }
        if (!liveRoute.mockRules().isEmpty()) {
            HttpRequestRewriter.RequestLine requestLine = HttpRequestRewriter.parseRequestLine(payload);
            Optional<MockRule> matchedRule = findMatchingMockRule(liveRoute, requestLine);
            if (matchedRule.isPresent()) {
                serveMock(context, liveRoute, matchedRule.get(), payload);
                return;
            }
        }

        HttpRequestRewriter.RewriteResult rewriteResult = route.target().rewriteHostHeader()
                ? HttpRequestRewriter.rewriteHostHeader(payload, route.target().host(), route.target().port())
                : new HttpRequestRewriter.RewriteResult(payload, false);
        byte[] outboundPayload = rewriteResult.payload();

        if (outboundChannel == null || !outboundChannel.isActive()) {
            sessionStore.recordPayloadAsync(sessionId, Direction.CLIENT_TO_TARGET, outboundPayload, null,
                    Map.of("intercepted", false, "hostRewritten", rewriteResult.rewritten()));
            sessionStore.recordLifecycleAsync(sessionId, "DROP", Map.of("reason", "outbound channel unavailable"));
            log.warn("Dropping client payload routeId={} sessionId={} bytes={} reason=outbound channel unavailable",
                    route.id(), sessionId, outboundPayload.length);
            closeOnFlush(context.channel());
            return;
        }
        boolean intercept = shouldIntercept(liveRoute, outboundPayload);
        log.trace("Forwarding client payload routeId={} sessionId={} bytes={} intercepted={}",
                route.id(), sessionId, outboundPayload.length, intercept);

        if (intercept) {
            PendingPayload pendingPayload = sessionStore.addPending(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    outboundPayload,
                    bytes -> outboundChannel.writeAndFlush(Unpooled.wrappedBuffer(bytes)),
                    () -> context.channel().close());
            sessionStore.recordPayloadAsync(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    outboundPayload,
                    pendingPayload.pendingId(),
                    Map.of("intercepted", true, "hostRewritten", rewriteResult.rewritten()));
        } else {
            sessionStore.recordPayloadAsync(
                    sessionId,
                    Direction.CLIENT_TO_TARGET,
                    outboundPayload,
                    null,
                    Map.of("intercepted", false, "hostRewritten", rewriteResult.rewritten()));
            if (liveRoute.requestDelayMs() > 0) {
                context.executor().schedule(
                        () -> outboundChannel.writeAndFlush(Unpooled.wrappedBuffer(outboundPayload)),
                        liveRoute.requestDelayMs(), TimeUnit.MILLISECONDS);
            } else {
                outboundChannel.writeAndFlush(Unpooled.wrappedBuffer(outboundPayload));
            }
        }
    }

    /**
     * After the upgrade the client sends WebSocket frames: they are stored as frames and forwarded as they are.
     * Mock rules, interception and Host rewriting only apply to HTTP requests, so they are skipped.
     */
    private void forwardWebSocketBytes(ChannelHandlerContext context, RouteConfig liveRoute, byte[] payload) {
        webSocket.capture(Direction.CLIENT_TO_TARGET, payload);
        if (outboundChannel == null || !outboundChannel.isActive()) {
            sessionStore.recordLifecycleAsync(sessionId, "DROP", Map.of("reason", "outbound channel unavailable"));
            closeOnFlush(context.channel());
            return;
        }
        if (liveRoute.requestDelayMs() > 0) {
            context.executor().schedule(
                    () -> outboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload)),
                    liveRoute.requestDelayMs(), TimeUnit.MILLISECONDS);
        } else {
            outboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload));
        }
    }

    private boolean shouldIntercept(RouteConfig liveRoute, byte[] payload) {
        if (!config.interceptMode().intercepts(Direction.CLIENT_TO_TARGET) && !liveRoute.interceptEnabled()) {
            return false;
        }
        String method = liveRoute.interceptMethod();
        String pathContains = liveRoute.interceptPathContains();
        if (method == null && pathContains == null) {
            return true;
        }
        HttpRequestRewriter.RequestLine requestLine = HttpRequestRewriter.parseRequestLine(payload);
        if (requestLine == null) {
            return false;
        }
        if (method != null && !method.equalsIgnoreCase(requestLine.method())) {
            return false;
        }
        return pathContains == null || requestLine.path().contains(pathContains);
    }

    private Optional<MockRule> findMatchingMockRule(RouteConfig liveRoute, HttpRequestRewriter.RequestLine requestLine) {
        if (requestLine == null) {
            return Optional.empty();
        }
        for (MockRule rule : liveRoute.mockRules()) {
            if (rule.method() != null && !rule.method().equalsIgnoreCase(requestLine.method())) {
                continue;
            }
            if (rule.pathContains() != null && !requestLine.path().contains(rule.pathContains())) {
                continue;
            }
            return Optional.of(rule);
        }
        return Optional.empty();
    }

    private void serveMock(ChannelHandlerContext context, RouteConfig liveRoute, MockRule rule, byte[] requestPayload) {
        byte[] responseBytes = buildMockResponse(rule);
        metrics.bytesTransferred(route.id(), Direction.TARGET_TO_CLIENT, responseBytes.length);
        metrics.exchangeCompleted(route.id(), rule.statusCode());
        log.trace("Serving mock response routeId={} sessionId={} status={} bytes={}",
                route.id(), sessionId, rule.statusCode(), responseBytes.length);
        sessionStore.recordPayloadAsync(sessionId, Direction.CLIENT_TO_TARGET, requestPayload, null,
                Map.of("intercepted", false, "hostRewritten", false));
        sessionStore.recordPayloadAsync(sessionId, Direction.TARGET_TO_CLIENT, responseBytes, null,
                Map.of("intercepted", false, "mocked", true));
        if (liveRoute.responseDelayMs() > 0) {
            context.executor().schedule(
                    () -> context.channel().writeAndFlush(Unpooled.wrappedBuffer(responseBytes)),
                    liveRoute.responseDelayMs(), TimeUnit.MILLISECONDS);
        } else {
            context.channel().writeAndFlush(Unpooled.wrappedBuffer(responseBytes));
        }
    }

    private byte[] buildMockResponse(MockRule rule) {
        Map<String, String> headers = new LinkedHashMap<>();
        if (rule.headers() != null) {
            for (String line : rule.headers().split("\r?\n")) {
                if (line.isBlank()) {
                    continue;
                }
                int separator = line.indexOf(':');
                if (separator <= 0) {
                    continue;
                }
                headers.put(line.substring(0, separator).trim(), line.substring(separator + 1).trim());
            }
        }
        byte[] body = (rule.body() == null ? "" : rule.body()).getBytes(StandardCharsets.UTF_8);
        boolean hasContentLength = headers.keySet().stream().anyMatch(k -> k.equalsIgnoreCase("content-length"));
        if (!hasContentLength) {
            headers.put("Content-Length", Integer.toString(body.length));
        }

        StringBuilder builder = new StringBuilder();
        builder.append("HTTP/1.1 ").append(rule.statusCode()).append(' ')
                .append(REASON_PHRASES.getOrDefault(rule.statusCode(), "")).append("\r\n");
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            builder.append(entry.getKey()).append(": ").append(entry.getValue()).append("\r\n");
        }
        builder.append("\r\n");

        byte[] head = builder.toString().getBytes(StandardCharsets.ISO_8859_1);
        byte[] result = new byte[head.length + body.length];
        System.arraycopy(head, 0, result, 0, head.length);
        System.arraycopy(body, 0, result, head.length, body.length);
        return result;
    }

    private static final Map<Integer, String> REASON_PHRASES = Map.ofEntries(
            Map.entry(200, "OK"), Map.entry(201, "Created"), Map.entry(204, "No Content"),
            Map.entry(301, "Moved Permanently"), Map.entry(302, "Found"), Map.entry(304, "Not Modified"),
            Map.entry(400, "Bad Request"), Map.entry(401, "Unauthorized"), Map.entry(403, "Forbidden"),
            Map.entry(404, "Not Found"), Map.entry(405, "Method Not Allowed"), Map.entry(409, "Conflict"),
            Map.entry(422, "Unprocessable Entity"), Map.entry(429, "Too Many Requests"),
            Map.entry(500, "Internal Server Error"), Map.entry(502, "Bad Gateway"), Map.entry(503, "Service Unavailable"));

    @Override
    public void channelInactive(ChannelHandlerContext context) {
        if (route.requestDelayMs() > 0) {
            context.executor().schedule(() -> closeOnFlush(outboundChannel), route.requestDelayMs(), TimeUnit.MILLISECONDS);
        } else {
            closeOnFlush(outboundChannel);
        }
        if (webSocket != null) {
            // Same event loop as the backend handler, so no frame is being parsed concurrently.
            webSocket.close();
        }
        if (sessionId != null) {
            sessionStore.closeSessionAsync(sessionId, closeStatus);
            log.debug("Client disconnected routeId={} sessionId={}", route.id(), sessionId);
        }
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext context, Throwable cause) {
        if (sessionId != null) {
            sessionStore.recordLifecycleAsync(sessionId, "CLIENT_ERROR", Map.of("error", cause.toString()));
            log.warn("Client channel error routeId={} sessionId={} error={}", route.id(), sessionId, cause.toString());
        }
        closeOnFlush(context.channel());
    }

    @Override
    public void userEventTriggered(ChannelHandlerContext context, Object event) throws Exception {
        if (event instanceof IdleStateEvent && sessionId != null) {
            handleIdle(context);
            return;
        }
        if (event instanceof SslHandshakeCompletionEvent handshakeEvent && sessionId != null) {
            SslHandler sslHandler = (SslHandler) context.pipeline().get("ssl");
            Long handshakeMs = elapsedMillisSince(channelActiveNanos);
            if (handshakeEvent.isSuccess()) {
                sessionStore.recordTlsAsync(sessionId, true, TlsHandshakeDetails.succeeded(
                        sslHandler, TlsHandshakeDetails.requestedServerName(sslHandler), handshakeMs, null));
                log.debug("Inbound TLS handshake succeeded routeId={} sessionId={}", route.id(), sessionId);
            } else {
                sessionStore.recordTlsAsync(sessionId, true, TlsHandshakeDetails.failed(null, handshakeMs, handshakeEvent.cause()));
                log.warn("Inbound TLS handshake failed routeId={} sessionId={} error={}",
                        route.id(), sessionId, handshakeEvent.cause().toString());
            }
        }
        super.userEventTriggered(context, event);
    }

    /**
     * Closes idle connections unless a payload is held by an interceptor waiting for the user.
     * Releasing a held payload writes to the upstream channel only, so the client channel's idle clock is not
     * reset: the first idle check after a hold is skipped to give the connection a full idle period from the release.
     * Runs on the channel's event loop, so {@link #heldAtLastIdleCheck} needs no synchronization.
     */
    private void handleIdle(ChannelHandlerContext context) {
        if (!sessionStore.pendingPayloads(sessionId).isEmpty()) {
            heldAtLastIdleCheck = true;
            return;
        }
        if (heldAtLastIdleCheck) {
            heldAtLastIdleCheck = false;
            return;
        }
        long idleMs = config.limits().idleTimeout().toMillis();
        closeStatus = "IDLE_TIMEOUT";
        sessionStore.recordLifecycleAsync(sessionId, "IDLE_TIMEOUT", Map.of("idleTimeoutMs", idleMs));
        log.debug("Closing idle connection routeId={} sessionId={} idleTimeoutMs={}", route.id(), sessionId, idleMs);
        context.close();
    }

    /** The target's socket address plus how long resolving its host took; {@code dnsMs} is null for IP literals. */
    record TargetAddress(InetSocketAddress address, Long dnsMs) {
    }

    /**
     * Resolves the target host up front so the lookup is timed apart from the TCP connect. Netty's default resolver
     * would do the same blocking lookup on this event loop during {@code connect}, so nothing new blocks here.
     * An unknown host stays unresolved and fails in {@code connect} as before ({@code TARGET_CONNECT_FAILED}).
     */
    static TargetAddress resolveTarget(String host, int port) {
        if (NetUtil.isValidIpV4Address(host) || NetUtil.isValidIpV6Address(host)) {
            return new TargetAddress(new InetSocketAddress(host, port), null);
        }
        long startNanos = System.nanoTime();
        InetSocketAddress address = new InetSocketAddress(host, port);
        return new TargetAddress(address, elapsedMillisSince(startNanos));
    }

    /** Handshake time is measured from the TCP connection becoming active, where the TLS handshake starts. */
    static Long elapsedMillisSince(long startNanos) {
        return startNanos == 0 ? null : TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos);
    }

    static void closeOnFlush(Channel channel) {
        if (channel != null && channel.isActive()) {
            channel.writeAndFlush(Unpooled.EMPTY_BUFFER).addListener(ChannelFutureListener.CLOSE);
        }
    }

    private static final class OutboundInitializer extends io.netty.channel.ChannelInitializer<io.netty.channel.socket.SocketChannel> {
        private final Channel inboundChannel;
        private final String sessionId;
        private final ProxyConfig config;
        private final RouteConfig route;
        private final SessionStore sessionStore;
        private final SslContext outboundSslContext;
        private final ProxyMetrics metrics;
        private final WebSocketCapture webSocket;

        private OutboundInitializer(Channel inboundChannel, String sessionId, ProxyConfig config, RouteConfig route,
                                    SessionStore sessionStore, SslContext outboundSslContext, ProxyMetrics metrics,
                                    WebSocketCapture webSocket) {
            this.metrics = metrics;
            this.webSocket = webSocket;
            this.inboundChannel = inboundChannel;
            this.sessionId = sessionId;
            this.config = config;
            this.route = route;
            this.sessionStore = sessionStore;
            this.outboundSslContext = outboundSslContext;
        }

        @Override
        protected void initChannel(io.netty.channel.socket.SocketChannel channel) {
            if (outboundSslContext != null) {
                channel.pipeline().addLast("ssl", TlsContextFactory.newClientHandler(route, outboundSslContext, channel.alloc()));
            }
            channel.pipeline().addLast("backend", new BackendHandler(inboundChannel, sessionId, config, route, sessionStore, metrics, webSocket));
        }
    }
}
