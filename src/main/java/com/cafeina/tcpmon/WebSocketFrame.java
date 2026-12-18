package com.cafeina.tcpmon;

import java.nio.charset.StandardCharsets;
import java.time.Instant;

/**
 * One WebSocket frame seen by the proxy.
 *
 * @param opcode     frame opcode ({@code 0x1} text, {@code 0x2} binary, {@code 0x0} continuation, {@code 0x8}-{@code 0xA} control).
 * @param fin        whether this is the final frame of a message.
 * @param length     payload length declared in the frame header (the compressed size for compressed frames).
 * @param payload    payload bytes, already unmasked for client frames and inflated when the frame is a whole
 *                   compressed message. May be shorter than the real payload when the capture limit cut it.
 * @param compressed whether the frame belongs to a {@code permessage-deflate} compressed message.
 * @param message    for the final frame of a fragmented message, the reassembled message (inflated when compressed);
 *                   {@code null} otherwise.
 */
public record WebSocketFrame(Direction direction, int opcode, boolean fin, long length, byte[] payload, Instant timestamp,
                             boolean compressed, WebSocketMessage message) {
    public static final int OPCODE_CONTINUATION = 0x0;
    public static final int OPCODE_TEXT = 0x1;
    public static final int OPCODE_BINARY = 0x2;
    public static final int OPCODE_CLOSE = 0x8;
    public static final int OPCODE_PING = 0x9;
    public static final int OPCODE_PONG = 0xA;

    public WebSocketFrame {
        payload = payload == null ? new byte[0] : payload;
    }

    /** An uncompressed frame that is not the end of a fragmented message. */
    public WebSocketFrame(Direction direction, int opcode, boolean fin, long length, byte[] payload, Instant timestamp) {
        this(direction, opcode, fin, length, payload, timestamp, false, null);
    }

    public static boolean isControl(int opcode) {
        return (opcode & 0x8) != 0;
    }

    public WebSocketFrame withPayloads(byte[] storedPayload, WebSocketMessage storedMessage) {
        return new WebSocketFrame(direction, opcode, fin, length, storedPayload, timestamp, compressed, storedMessage);
    }

    /** Status code of a close frame, or {@code null} when this is not a close frame or it carries no code. */
    public Integer closeCode() {
        if (opcode != OPCODE_CLOSE || payload.length < 2) {
            return null;
        }
        return ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
    }

    /** Reason text of a close frame, or {@code null} when it carries none. */
    public String closeReason() {
        if (opcode != OPCODE_CLOSE || payload.length <= 2) {
            return null;
        }
        return new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8);
    }

    /**
     * A complete message rebuilt from its fragments.
     *
     * @param opcode  opcode of the first fragment ({@code 0x1} text or {@code 0x2} binary).
     * @param payload message bytes, inflated when compressed.
     */
    public record WebSocketMessage(int opcode, byte[] payload) {
        public WebSocketMessage {
            payload = payload == null ? new byte[0] : payload;
        }
    }
}
