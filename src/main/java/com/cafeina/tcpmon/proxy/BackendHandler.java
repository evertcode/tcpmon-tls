package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.session.ConnectionTiming;
import com.cafeina.tcpmon.session.PendingPayload;
import com.cafeina.tcpmon.session.SessionStore;
import com.cafeina.tcpmon.tls.TlsContextFactory;
import com.cafeina.tcpmon.tls.TlsHandshakeDetails;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInboundHandlerAdapter;
import io.netty.handler.ssl.SslHandler;
import io.netty.handler.ssl.SslHandshakeCompletionEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;
import java.util.concurrent.TimeUnit;

final class BackendHandler extends ChannelInboundHandlerAdapter {
    private static final Logger log = LoggerFactory.getLogger(BackendHandler.class);
    private final Channel inboundChannel;
    private final String sessionId;
    private final ProxyConfig config;
    private final RouteConfig route;
    private final SessionStore sessionStore;
    private final ProxyMetrics metrics;
    private final WebSocketCapture webSocket;
    private long channelActiveNanos;

    BackendHandler(Channel inboundChannel, String sessionId, ProxyConfig config, RouteConfig route, SessionStore sessionStore,
                   ProxyMetrics metrics, WebSocketCapture webSocket) {
        this.metrics = metrics;
        this.webSocket = webSocket;
        this.inboundChannel = inboundChannel;
        this.sessionId = sessionId;
        this.config = config;
        this.route = route;
        this.sessionStore = sessionStore;
    }

    @Override
    public void channelActive(ChannelHandlerContext context) throws Exception {
        channelActiveNanos = System.nanoTime();
        super.channelActive(context);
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
        metrics.bytesTransferred(route.id(), Direction.TARGET_TO_CLIENT, payload.length);
        if (webSocket.upgraded()) {
            forwardWebSocketBytes(context, payload);
            return;
        }
        metrics.responseObserved(route.id(), payload);
        // The 101 head is stored as the HTTP response; frames that arrived with it are stored as frames.
        byte[] httpPayload = webSocket.inspectTargetPayload(payload);

        if (!inboundChannel.isActive()) {
            sessionStore.recordLifecycleAsync(sessionId, "DROP", Map.of("reason", "client channel unavailable"));
            log.warn("Dropping target payload sessionId={} bytes={} reason=client channel unavailable",
                    sessionId, payload.length);
            return;
        }
        log.trace("Forwarding target payload sessionId={} bytes={} intercepted={}",
                sessionId, payload.length, config.interceptMode().intercepts(Direction.TARGET_TO_CLIENT));

        if (config.interceptMode().intercepts(Direction.TARGET_TO_CLIENT)) {
            PendingPayload pendingPayload = sessionStore.addPending(
                    sessionId,
                    Direction.TARGET_TO_CLIENT,
                    payload,
                    bytes -> inboundChannel.writeAndFlush(Unpooled.wrappedBuffer(bytes)),
                    () -> inboundChannel.close());
            sessionStore.recordPayloadAsync(sessionId, Direction.TARGET_TO_CLIENT, httpPayload, pendingPayload.pendingId(), Map.of("intercepted", true));
        } else {
            sessionStore.recordPayloadAsync(sessionId, Direction.TARGET_TO_CLIENT, httpPayload, null, Map.of("intercepted", false));
            if (route.responseDelayMs() > 0) {
                context.executor().schedule(
                        () -> inboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload)),
                        route.responseDelayMs(), TimeUnit.MILLISECONDS);
            } else {
                inboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload));
            }
        }
    }

    /** Frames from the target after the upgrade: stored as frames and forwarded without interception. */
    private void forwardWebSocketBytes(ChannelHandlerContext context, byte[] payload) {
        webSocket.capture(Direction.TARGET_TO_CLIENT, payload);
        if (!inboundChannel.isActive()) {
            sessionStore.recordLifecycleAsync(sessionId, "DROP", Map.of("reason", "client channel unavailable"));
            return;
        }
        if (route.responseDelayMs() > 0) {
            context.executor().schedule(
                    () -> inboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload)),
                    route.responseDelayMs(), TimeUnit.MILLISECONDS);
        } else {
            inboundChannel.writeAndFlush(Unpooled.wrappedBuffer(payload));
        }
    }

    @Override
    public void channelInactive(ChannelHandlerContext context) {
        if (route.responseDelayMs() > 0) {
            context.executor().schedule(
                    () -> FrontendHandler.closeOnFlush(inboundChannel),
                    route.responseDelayMs(), TimeUnit.MILLISECONDS);
        } else {
            FrontendHandler.closeOnFlush(inboundChannel);
        }
    }

    @Override
    public void exceptionCaught(ChannelHandlerContext context, Throwable cause) {
        sessionStore.recordLifecycleAsync(sessionId, "TARGET_ERROR", Map.of("error", cause.toString()));
        log.warn("Target channel error sessionId={} error={}", sessionId, cause.toString());
        FrontendHandler.closeOnFlush(context.channel());
    }

    @Override
    public void userEventTriggered(ChannelHandlerContext context, Object event) throws Exception {
        if (event instanceof SslHandshakeCompletionEvent handshakeEvent) {
            SslHandler sslHandler = (SslHandler) context.pipeline().get("ssl");
            // The client handler was created with the SNI host as its peer host (TlsContextFactory.newClientHandler).
            String sniHost = sslHandler.engine().getPeerHost();
            Long handshakeMs = FrontendHandler.elapsedMillisSince(channelActiveNanos);
            if (handshakeMs != null) {
                sessionStore.recordConnectionTimingAsync(sessionId, ConnectionTiming.tlsHandshake(handshakeMs));
            }
            if (handshakeEvent.isSuccess()) {
                sessionStore.recordTlsAsync(sessionId, false, TlsHandshakeDetails.succeeded(
                        sslHandler, sniHost, handshakeMs, TlsContextFactory.verifiesPeer(route.target())));
                log.debug("Outbound TLS handshake succeeded sessionId={}", sessionId);
            } else {
                sessionStore.recordTlsAsync(sessionId, false, TlsHandshakeDetails.failed(sniHost, handshakeMs, handshakeEvent.cause()));
                log.warn("Outbound TLS handshake failed sessionId={} error={}", sessionId, handshakeEvent.cause().toString());
            }
        }
        super.userEventTriggered(context, event);
    }
}
