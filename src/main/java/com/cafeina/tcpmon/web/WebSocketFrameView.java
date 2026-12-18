package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.WebSocketFrame;
import com.cafeina.tcpmon.session.StoredWebSocketFrame;

import java.time.Instant;
import java.util.Base64;

/**
 * JSON shape of a stored WebSocket frame.
 *
 * @param length       payload length on the wire (compressed size for compressed frames).
 * @param payloadBytes payload size as captured (inflated for compressed frames).
 * @param storedBytes  payload bytes returned in {@code payloadBase64}; lower than {@code payloadBytes} when the capture
 *                     limit cut it.
 * @param closeCode    status code of a close frame, else {@code null}.
 * @param closeReason  reason of a close frame, else {@code null}.
 * @param message      the message reassembled from fragments, on the final fragment only.
 */
record WebSocketFrameView(long seq, String direction, int opcode, boolean fin, long length, int payloadBytes,
                          int storedBytes, String payloadBase64, boolean compressed, Integer closeCode,
                          String closeReason, MessageView message, Instant timestamp) {

    static WebSocketFrameView from(StoredWebSocketFrame stored) {
        WebSocketFrame frame = stored.frame();
        MessageView message = frame.message() == null ? null : new MessageView(
                frame.message().opcode(),
                stored.messageBytes(),
                frame.message().payload().length,
                Base64.getEncoder().encodeToString(frame.message().payload()));
        return new WebSocketFrameView(stored.seq(), frame.direction().name(), frame.opcode(), frame.fin(),
                frame.length(), stored.payloadBytes(), frame.payload().length,
                Base64.getEncoder().encodeToString(frame.payload()), frame.compressed(), frame.closeCode(),
                frame.closeReason(), message, frame.timestamp());
    }

    /** A message reassembled from fragments; {@code opcode} is the first fragment's (text or binary). */
    record MessageView(int opcode, int payloadBytes, int storedBytes, String payloadBase64) {
    }
}
