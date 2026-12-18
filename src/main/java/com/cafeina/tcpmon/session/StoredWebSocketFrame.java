package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.WebSocketFrame;

/**
 * A WebSocket frame as stored for a session.
 *
 * @param seq          orders the frames of the session, starting at 1.
 * @param payloadBytes payload size before the capture limit; larger than {@code frame.payload().length} when cut.
 * @param messageBytes reassembled message size before the capture limit, or {@code null} without a message.
 */
public record StoredWebSocketFrame(long seq, WebSocketFrame frame, int payloadBytes, Integer messageBytes) {
}
