package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.ProxyConfig;
import com.cafeina.tcpmon.RouteConfig;
import com.cafeina.tcpmon.TargetConfig;
import com.cafeina.tcpmon.TransportMode;
import com.cafeina.tcpmon.session.SessionStore;
import com.cafeina.tcpmon.tls.TlsContextFactory;
import io.netty.bootstrap.ServerBootstrap;
import io.netty.channel.Channel;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.ChannelOption;
import io.netty.channel.EventLoopGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.ssl.SslContext;
import io.netty.handler.timeout.IdleStateHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

public final class TcpMonProxy implements AutoCloseable {
    private static final Logger log = LoggerFactory.getLogger(TcpMonProxy.class);
    private final ProxyConfig config;
    private final RouteRegistry registry;
    private final SessionStore sessionStore;
    private final EventLoopGroup bossGroup = new NioEventLoopGroup(1);
    private final EventLoopGroup workerGroup = new NioEventLoopGroup();
    private final Map<String, Channel> channelsByRouteId = new ConcurrentHashMap<>();
    private final Map<String, Map<String, SslContext>> outboundTlsByRouteId = new ConcurrentHashMap<>();
    private final AtomicInteger activeConnections = new AtomicInteger();
    private final AtomicLong rejectedConnections = new AtomicLong();
    private final ProxyMetrics metrics = new ProxyMetrics();

    public TcpMonProxy(ProxyConfig config, RouteRegistry registry, SessionStore sessionStore) {
        this.config = config;
        this.registry = registry;
        this.sessionStore = sessionStore;
    }

    public void start() throws Exception {
        for (RouteConfig route : registry.routes()) {
            bindRoute(route);
        }
    }

    public void bindRoute(RouteConfig route) throws Exception {
        SslContext inboundTls = null;
        if (route.listener().transportMode() == TransportMode.TLS) {
            inboundTls = TlsContextFactory.buildServerContext(config, route);
        }
        Map<String, SslContext> targetTlsContexts = new ConcurrentHashMap<>();
        for (TargetConfig target : route.targets()) {
            if (target.transportMode() == TransportMode.TLS) {
                targetTlsContexts.put(target.id(), TlsContextFactory.buildClientContext(config, target));
                if (target.insecureTrustAll()) {
                    log.warn("Route {} target {} TLS certificate validation is disabled", route.id(), target.id());
                }
            }
        }
        final SslContext inboundTlsContext = inboundTls;

        ServerBootstrap bootstrap = new ServerBootstrap()
                .group(bossGroup, workerGroup)
                .channel(NioServerSocketChannel.class)
                .option(ChannelOption.SO_REUSEADDR, true)
                .childHandler(new ChannelInitializer<SocketChannel>() {
                    @Override
                    protected void initChannel(SocketChannel channel) {
                        if (!admitConnection(channel, route.id())) {
                            return;
                        }
                        if (config.limits().idleTimeout() != null) {
                            channel.pipeline().addLast("idle", new IdleStateHandler(
                                    0, 0, config.limits().idleTimeout().toMillis(), TimeUnit.MILLISECONDS));
                        }
                        if (inboundTlsContext != null) {
                            channel.pipeline().addLast("ssl", inboundTlsContext.newHandler(channel.alloc()));
                        }
                        RouteConfig activeRoute = registry.findById(route.id()).orElse(route);
                        TargetConfig activeTarget = activeRoute.target();
                        SslContext outboundTlsContext = activeTarget.transportMode() == TransportMode.TLS
                                ? targetTlsContexts.get(activeTarget.id())
                                : null;
                        channel.pipeline().addLast("frontend", new FrontendHandler(config, activeRoute, registry, sessionStore, outboundTlsContext, metrics));
                    }
                });

        Channel channel = bootstrap.bind(route.listener().host(), route.listener().port()).sync().channel();
        channelsByRouteId.put(route.id(), channel);
        outboundTlsByRouteId.put(route.id(), targetTlsContexts);
        log.info("Bound route {} on {}:{}", route.id(), route.listener().host(), route.listener().port());
    }

    /**
     * Enforces {@code maxConnections}. Rejected connections are closed immediately and only counted and logged:
     * creating a session for each would let a connection flood fill the session store.
     */
    private boolean admitConnection(SocketChannel channel, String routeId) {
        Integer limit = config.limits().maxConnections();
        int active = activeConnections.incrementAndGet();
        if (limit != null && active > limit) {
            activeConnections.decrementAndGet();
            long rejected = rejectedConnections.incrementAndGet();
            log.warn("Rejected connection from {}: connection limit reached limit={} rejectedTotal={}",
                    channel.remoteAddress(), limit, rejected);
            channel.close();
            return false;
        }
        metrics.connectionOpened(routeId);
        channel.closeFuture().addListener(future -> {
            activeConnections.decrementAndGet();
            metrics.connectionClosed(routeId);
        });
        return true;
    }

    public ProxyMetrics metrics() {
        return metrics;
    }

    public int activeConnections() {
        return activeConnections.get();
    }

    public long rejectedConnections() {
        return rejectedConnections.get();
    }

    public void unbindRoute(String routeId) {
        outboundTlsByRouteId.remove(routeId);
        Channel ch = channelsByRouteId.remove(routeId);
        if (ch != null) {
            ch.close().syncUninterruptibly();
            log.info("Unbound route {}", routeId);
        }
    }

    @Override
    public void close() {
        for (Channel ch : channelsByRouteId.values()) {
            ch.close().syncUninterruptibly();
        }
        channelsByRouteId.clear();
        outboundTlsByRouteId.clear();
        try {
            workerGroup.shutdownGracefully(0, 100, TimeUnit.MILLISECONDS).await(3, TimeUnit.SECONDS);
            bossGroup.shutdownGracefully(0, 0, TimeUnit.MILLISECONDS).await(1, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            log.warn("Interrupted while shutting down proxy event loops");
            Thread.currentThread().interrupt();
        }
    }
}
