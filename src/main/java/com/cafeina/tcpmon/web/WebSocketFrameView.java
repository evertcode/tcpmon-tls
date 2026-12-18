package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.WebSocketFrame;
import com.cafeina.tcpmon.session.StoredWebSocketFrame;

import java.time.Instant;
import java.util.Base64;

/**
 * JSON shape of a stored WebSocket frame. {@code storedBytes} is lower than {@code length} when the capture limit
 * cut the payload.
 */
record WebSocketFrameView(long seq, String direction, int opcode, boolean fin, long length, int storedBytes,
                          String payloadBase64, Instant timestamp) {

    static WebSocketFrameView from(StoredWebSocketFrame stored) {
        WebSocketFrame frame = stored.frame();
        return new WebSocketFrameView(stored.seq(), frame.direction().name(), frame.opcode(), frame.fin(),
                frame.length(), frame.payload().length, Base64.getEncoder().encodeToString(frame.payload()),
                frame.timestamp());
    }
}
