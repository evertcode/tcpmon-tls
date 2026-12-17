package com.cafeina.tcpmon.replay;

import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TlsMaterial;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.proxy.RouteRegistry;
import com.cafeina.tcpmon.tls.TlsContextFactory;
import io.netty.bootstrap.Bootstrap;
import io.netty.buffer.ByteBufAllocator;
import io.netty.buffer.Unpooled;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioSocketChannel;
import io.netty.handler.ssl.SslContext;
import io.netty.handler.ssl.SslContextBuilder;
import io.netty.handler.ssl.util.InsecureTrustManagerFactory;
import io.netty.handler.timeout.ReadTimeoutException;
import io.netty.handler.timeout.ReadTimeoutHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

public final class ReplayService {
    private static final Logger log = LoggerFactory.getLogger(ReplayService.class);
    private static final EventLoopGroup REPLAY_GROUP = new NioEventLoopGroup(1);

    private final ProxyConfig config;
    private final RouteRegistry registry;

    static final int RESPONSE_BODY_LIMIT_BYTES = 1024 * 1024;
    private static final java.util.regex.Pattern STATUS_LINE =
            java.util.regex.Pattern.compile("^HTTP/\\d(?:\\.\\d)?\\s+(\\d{3})(?:\\s|$)");

    public ReplayService(ProxyConfig config, RouteRegistry registry) {
        this.config = config;
        this.registry = registry;
    }

    public Map<String, Object> replay(byte[] payload, String routeId, ReplayDestination destination) throws Exception {
        return replay(payload, routeId, destination, null);
    }

    public Map<String, Object> replay(byte[] payload, String routeId, ReplayDestination destination, String targetId) throws Exception {
        RouteConfig route = registry.findById(routeId)
                .orElseThrow(() -> new IllegalArgumentException("Route not found: " + routeId));
        return replay(route, destination, targetId, payload);
    }

    public Map<String, Object> replay(RouteConfig route, ReplayDestination destination, String targetId, byte[] payload) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicInteger bytesReceived = new AtomicInteger();
        java.io.ByteArrayOutputStream responseBytes = new java.io.ByteArrayOutputStream();
        Instant startedAt = Instant.now();
        TargetConfig resolvedTarget = destination == ReplayDestination.TARGET
                ? resolveTarget(route, targetId)
                : route.target();
        Endpoint endpoint = resolveEndpoint(route, destination, resolvedTarget);
        SslContext sslContext = resolveSslContext(route, destination, resolvedTarget);
        log.debug("Replaying payload routeId={} destination={} target={}:{} bytes={}",
                route.id(), destination.name().toLowerCase(), endpoint.host(), endpoint.port(), payload.length);
        Bootstrap bootstrap = new Bootstrap()
                .group(REPLAY_GROUP)
                .channel(NioSocketChannel.class)
                .option(ChannelOption.CONNECT_TIMEOUT_MILLIS, 5_000)
                .handler(new ChannelInitializer<SocketChannel>() {
                    @Override
                    protected void initChannel(SocketChannel channel) {
                        if (sslContext != null) {
                            channel.pipeline().addLast("ssl", newClientHandler(resolvedTarget, destination, endpoint, sslContext, channel.alloc()));
                        }
                        channel.pipeline().addLast("read-timeout", new ReadTimeoutHandler(2));
                        channel.pipeline().addLast(new io.netty.channel.SimpleChannelInboundHandler<io.netty.buffer.ByteBuf>() {
                            @Override
                            public void channelActive(ChannelHandlerContext context) {
                                context.writeAndFlush(Unpooled.wrappedBuffer(payload))
                                        .addListener(ChannelFutureListener.FIRE_EXCEPTION_ON_FAILURE);
                            }

                            @Override
                            protected void channelRead0(ChannelHandlerContext context, io.netty.buffer.ByteBuf msg) {
                                int readable = msg.readableBytes();
                                bytesReceived.addAndGet(readable);
                                synchronized (responseBytes) {
                                    int room = RESPONSE_BODY_LIMIT_BYTES - responseBytes.size();
                                    if (room > 0) {
                                        byte[] chunk = new byte[Math.min(room, readable)];
                                        msg.getBytes(msg.readerIndex(), chunk);
                                        responseBytes.writeBytes(chunk);
                                    }
                                }
                                msg.skipBytes(readable);
                            }

                            @Override
                            public void channelInactive(ChannelHandlerContext context) {
                                latch.countDown();
                            }

                            @Override
                            public void exceptionCaught(ChannelHandlerContext context, Throwable cause) {
                                if (cause instanceof ReadTimeoutException) {
                                    context.close();
                                    return;
                                }
                                latch.countDown();
                                context.close();
                            }
                        });
                    }
                });

        bootstrap.connect(endpoint.host(), endpoint.port()).sync();
        latch.await(10, TimeUnit.SECONDS);
        long durationMillis = Duration.between(startedAt, Instant.now()).toMillis();
        log.info("Replay completed routeId={} destination={} target={}:{} bytesSent={} bytesReceived={} durationMs={}",
                route.id(), destination.name().toLowerCase(), endpoint.host(), endpoint.port(),
                payload.length, bytesReceived.get(), durationMillis);
        byte[] captured;
        synchronized (responseBytes) {
            captured = responseBytes.toByteArray();
        }
        Map<String, Object> result = new java.util.LinkedHashMap<>();
        result.put("status", "OK");
        result.put("bytesSent", payload.length);
        result.put("bytesReceived", bytesReceived.get());
        result.put("durationMillis", durationMillis);
        result.put("destination", destination.name().toLowerCase());
        result.put("target", endpoint.host() + ":" + endpoint.port());
        if (destination == ReplayDestination.TARGET) {
            result.put("targetId", resolvedTarget.id());
        }
        result.put("responseStatusCode", parseStatusCode(captured));
        result.put("responseBase64", java.util.Base64.getEncoder().encodeToString(captured));
        result.put("responseTruncated", bytesReceived.get() > captured.length);
        return result;
    }

    private static TargetConfig resolveTarget(RouteConfig route, String targetId) {
        if (targetId == null || targetId.isBlank()) {
            return route.target();
        }
        return route.findTargetById(targetId)
                .orElseThrow(() -> new IllegalArgumentException("Target not found on route " + route.id() + ": " + targetId));
    }

    /** Returns the HTTP status code from the response status line, or null when the response is not HTTP. */
    static Integer parseStatusCode(byte[] response) {
        if (response == null || response.length == 0) {
            return null;
        }
        int lineEnd = 0;
        while (lineEnd < response.length && lineEnd < 256 && response[lineEnd] != '\r' && response[lineEnd] != '\n') {
            lineEnd++;
        }
        String statusLine = new String(response, 0, lineEnd, java.nio.charset.StandardCharsets.ISO_8859_1);
        java.util.regex.Matcher matcher = STATUS_LINE.matcher(statusLine);
        return matcher.find() ? Integer.valueOf(matcher.group(1)) : null;
    }

    Endpoint resolveEndpoint(RouteConfig route, ReplayDestination destination) {
        return resolveEndpoint(route, destination, route.target());
    }

    Endpoint resolveEndpoint(RouteConfig route, ReplayDestination destination, TargetConfig target) {
        return switch (destination) {
            case LISTENER -> new Endpoint(route.listener().host(), route.listener().port());
            case TARGET -> new Endpoint(target.host(), target.port());
        };
    }

    private SslContext resolveSslContext(RouteConfig route, ReplayDestination destination, TargetConfig target) throws Exception {
        return switch (destination) {
            case TARGET -> target.transportMode() == TransportMode.TLS
                    ? TlsContextFactory.buildClientContext(config, target)
                    : null;
            case LISTENER -> {
                if (route.listener().transportMode() != TransportMode.TLS) {
                    yield null;
                }
                TlsMaterial replayIdentity = route.listener().replayIdentity();
                if (route.listener().clientAuthMode() == com.cafeina.tcpmon.ClientAuthMode.REQUIRE
                        && replayIdentity == null) {
                    throw new IllegalStateException(
                            "Replay to a TLS listener with required client auth needs a configured replay identity certificate");
                }
                SslContextBuilder builder = SslContextBuilder.forClient()
                        .trustManager(InsecureTrustManagerFactory.INSTANCE);
                TlsContextFactory.applyClientKeyManager(builder, replayIdentity);
                yield builder.build();
            }
        };
    }

    private io.netty.handler.ssl.SslHandler newClientHandler(
            TargetConfig target,
            ReplayDestination destination,
            Endpoint endpoint,
            SslContext sslContext,
            ByteBufAllocator allocator) {
        return switch (destination) {
            case TARGET -> TlsContextFactory.newClientHandler(target, sslContext, allocator);
            case LISTENER -> sslContext.newHandler(allocator, endpoint.host(), endpoint.port());
        };
    }

    record Endpoint(String host, int port) {
    }
}
