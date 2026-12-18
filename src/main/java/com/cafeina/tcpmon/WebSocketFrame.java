package com.cafeina.tcpmon;

import java.time.Instant;

/**
 * One WebSocket frame seen by the proxy.
 *
 * @param opcode  frame opcode ({@code 0x1} text, {@code 0x2} binary, {@code 0x0} continuation, {@code 0x8}-{@code 0xA} control).
 * @param fin     whether this is the final frame of a message.
 * @param length  payload length declared in the frame header.
 * @param payload payload bytes, already unmasked for client frames. May be shorter than {@code length} when the
 *                capture limit cut it.
 */
public record WebSocketFrame(Direction direction, int opcode, boolean fin, long length, byte[] payload, Instant timestamp) {
    public static final int OPCODE_CONTINUATION = 0x0;
    public static final int OPCODE_TEXT = 0x1;
    public static final int OPCODE_BINARY = 0x2;
    public static final int OPCODE_CLOSE = 0x8;
    public static final int OPCODE_PING = 0x9;
    public static final int OPCODE_PONG = 0xA;

    public WebSocketFrame {
        payload = payload == null ? new byte[0] : payload;
    }

    public WebSocketFrame withPayload(byte[] storedPayload) {
        return new WebSocketFrame(direction, opcode, fin, length, storedPayload, timestamp);
    }
}
