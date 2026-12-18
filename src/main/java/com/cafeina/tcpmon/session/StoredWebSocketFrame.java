package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.WebSocketFrame;

/** A WebSocket frame as stored for a session; {@code seq} orders the frames of the session starting at 1. */
public record StoredWebSocketFrame(long seq, WebSocketFrame frame) {
}
