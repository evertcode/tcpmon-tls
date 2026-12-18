package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.WebSocketFrame;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Parses the WebSocket frames (RFC 6455) of one connection, keeping a separate buffer for each direction so a frame
 * split across TCP reads is returned once all its bytes arrived. Client payloads are unmasked.
 *
 * <p>A frame whose payload is larger than {@code maxFramePayloadBytes} stops parsing for that direction: the
 * traffic is still forwarded by the proxy, it is just no longer split into frames. The same happens for a header
 * that is not valid WebSocket framing. Not thread-safe: each direction must be fed from a single thread (the
 * connection's event loop).
 */
public final class WebSocketFrameParser {
    public static final int DEFAULT_MAX_FRAME_PAYLOAD_BYTES = 16 * 1024 * 1024;
    private static final byte[] HEADER_END = {'\r', '\n', '\r', '\n'};

    private final Clock clock;
    private final long maxFramePayloadBytes;
    private final Map<Direction, ByteBuf> buffers = new EnumMap<>(Direction.class);
    private final Map<Direction, Boolean> stopped = new EnumMap<>(Direction.class);

    public WebSocketFrameParser() {
        this(Clock.systemUTC(), DEFAULT_MAX_FRAME_PAYLOAD_BYTES);
    }

    public WebSocketFrameParser(Clock clock, long maxFramePayloadBytes) {
        this.clock = clock;
        this.maxFramePayloadBytes = maxFramePayloadBytes;
    }

    /** Appends {@code data} (left unread) to the direction's buffer and returns every frame completed by it. */
    public List<WebSocketFrame> feed(Direction direction, ByteBuf data) {
        if (stopped(direction)) {
            return List.of();
        }
        ByteBuf buffer = buffers.computeIfAbsent(direction, ignored -> Unpooled.buffer());
        buffer.writeBytes(data, data.readerIndex(), data.readableBytes());
        List<WebSocketFrame> frames = new ArrayList<>();
        while (true) {
            FrameResult result = readFrame(direction, buffer);
            if (result.frame() != null) {
                frames.add(result.frame());
            } else {
                if (result.invalid()) {
                    stopped.put(direction, true);
                    buffer.clear();
                }
                break;
            }
        }
        buffer.discardReadBytes();
        return frames;
    }

    /** Whether parsing stopped for {@code direction} because of an oversized or invalid frame. */
    public boolean stopped(Direction direction) {
        return stopped.getOrDefault(direction, false);
    }

    private FrameResult readFrame(Direction direction, ByteBuf buffer) {
        int start = buffer.readerIndex();
        if (buffer.readableBytes() < 2) {
            return FrameResult.INCOMPLETE;
        }
        int first = buffer.getUnsignedByte(start);
        int second = buffer.getUnsignedByte(start + 1);
        if ((first & 0x70) != 0) {
            // Reserved bits are only set by extensions such as permessage-deflate, which are not decoded here.
            return FrameResult.INVALID;
        }
        boolean fin = (first & 0x80) != 0;
        int opcode = first & 0x0F;
        boolean masked = (second & 0x80) != 0;
        long length = second & 0x7F;
        int headerLength = 2;
        if (length == 126) {
            if (buffer.readableBytes() < 4) {
                return FrameResult.INCOMPLETE;
            }
            length = buffer.getUnsignedShort(start + 2);
            headerLength = 4;
        } else if (length == 127) {
            if (buffer.readableBytes() < 10) {
                return FrameResult.INCOMPLETE;
            }
            length = buffer.getLong(start + 2);
            headerLength = 10;
            if (length < 0) {
                return FrameResult.INVALID;
            }
        }
        if (length > maxFramePayloadBytes) {
            return FrameResult.INVALID;
        }
        int maskOffset = start + headerLength;
        if (masked) {
            headerLength += 4;
        }
        if (buffer.readableBytes() < headerLength + length) {
            return FrameResult.INCOMPLETE;
        }
        byte[] payload = new byte[(int) length];
        buffer.getBytes(start + headerLength, payload);
        if (masked) {
            for (int i = 0; i < payload.length; i++) {
                payload[i] ^= buffer.getByte(maskOffset + (i & 3));
            }
        }
        buffer.readerIndex(start + headerLength + (int) length);
        return new FrameResult(new WebSocketFrame(direction, opcode, fin, length, payload, clock.instant()), false);
    }

    /**
     * Length of the HTTP head of a {@code 101 Switching Protocols} response with {@code Upgrade: websocket}, or
     * {@code -1} when {@code payload} does not start with one. Bytes after the head are already WebSocket frames.
     */
    public static int upgradeResponseHeadLength(byte[] payload) {
        int end = indexOf(payload, HEADER_END);
        if (end < 0) {
            return -1;
        }
        String head = new String(payload, 0, end, StandardCharsets.ISO_8859_1);
        String[] lines = head.split("\r\n");
        String[] statusLine = lines[0].split(" ", 3);
        if (statusLine.length < 2 || !statusLine[0].startsWith("HTTP/1.") || !"101".equals(statusLine[1])) {
            return -1;
        }
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon > 0
                    && lines[i].substring(0, colon).trim().equalsIgnoreCase("upgrade")
                    && lines[i].substring(colon + 1).toLowerCase(Locale.ROOT).contains("websocket")) {
                return end + HEADER_END.length;
            }
        }
        return -1;
    }

    private static int indexOf(byte[] data, byte[] pattern) {
        outer:
        for (int i = 0; i <= data.length - pattern.length; i++) {
            for (int j = 0; j < pattern.length; j++) {
                if (data[i + j] != pattern[j]) {
                    continue outer;
                }
            }
            return i;
        }
        return -1;
    }

    private record FrameResult(WebSocketFrame frame, boolean invalid) {
        private static final FrameResult INCOMPLETE = new FrameResult(null, false);
        private static final FrameResult INVALID = new FrameResult(null, true);
    }
}
