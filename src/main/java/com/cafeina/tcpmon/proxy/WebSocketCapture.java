package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.WebSocketFrame;
import com.cafeina.tcpmon.session.SessionStore;
import io.netty.buffer.Unpooled;

import java.util.Arrays;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

/**
 * WebSocket state of one proxied connection. Until the target answers {@code 101 Switching Protocols} with
 * {@code Upgrade: websocket}, traffic is plain HTTP; after that, both directions are stored as frames instead of
 * payload events. Used by the frontend and backend handlers, which share the connection's event loop.
 */
final class WebSocketCapture implements AutoCloseable {
    private final String sessionId;
    private final SessionStore sessionStore;
    private final WebSocketFrameParser parser = new WebSocketFrameParser();
    private final Set<Direction> stopReported = EnumSet.noneOf(Direction.class);
    private volatile boolean upgraded;

    WebSocketCapture(String sessionId, SessionStore sessionStore) {
        this.sessionId = sessionId;
        this.sessionStore = sessionStore;
    }

    boolean upgraded() {
        return upgraded;
    }

    /**
     * Checks a target payload for the upgrade response. Returns the part to store as an HTTP payload: the whole
     * payload before the upgrade, or just the {@code 101} head when frames follow it in the same read (those
     * frames are captured here).
     */
    byte[] inspectTargetPayload(byte[] payload) {
        if (upgraded) {
            return new byte[0];
        }
        var upgrade = WebSocketFrameParser.parseUpgradeResponse(payload);
        if (upgrade.isEmpty()) {
            return payload;
        }
        int headLength = upgrade.get().headLength();
        if (upgrade.get().deflate() != null) {
            parser.enableDeflate(upgrade.get().deflate());
        }
        upgraded = true;
        sessionStore.recordLifecycleAsync(sessionId, SessionStore.WEBSOCKET_UPGRADED_EVENT,
                Map.of("permessageDeflate", upgrade.get().deflate() != null));
        if (headLength < payload.length) {
            capture(Direction.TARGET_TO_CLIENT, Arrays.copyOfRange(payload, headLength, payload.length));
        }
        return Arrays.copyOf(payload, headLength);
    }

    /** Parses frame bytes sent after the upgrade and stores every complete frame. */
    void capture(Direction direction, byte[] bytes) {
        for (WebSocketFrame frame : parser.feed(direction, Unpooled.wrappedBuffer(bytes))) {
            sessionStore.recordWebSocketFrameAsync(sessionId, frame);
        }
        if (parser.stopped(direction) && stopReported.add(direction)) {
            sessionStore.recordLifecycleAsync(sessionId, "WEBSOCKET_CAPTURE_STOPPED", Map.of(
                    "direction", direction.name(),
                    "reason", parser.stopReason(direction).orElse("unknown")));
        }
    }

    /** Releases the inflaters; called when the client connection closes. */
    @Override
    public void close() {
        parser.close();
    }
}
