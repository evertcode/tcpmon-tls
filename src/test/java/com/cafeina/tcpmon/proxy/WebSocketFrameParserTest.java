package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.WebSocketFrame;
import io.netty.buffer.Unpooled;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WebSocketFrameParserTest {
    private static final Instant NOW = Instant.parse("2026-12-18T10:00:00Z");

    private final WebSocketFrameParser parser =
            new WebSocketFrameParser(Clock.fixed(NOW, ZoneOffset.UTC), WebSocketFrameParser.DEFAULT_MAX_FRAME_PAYLOAD_BYTES);

    @Test
    void parsesUnmaskedServerTextFrame() {
        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, frame(0x81, "hello".getBytes(StandardCharsets.UTF_8), null));

        assertEquals(1, frames.size());
        WebSocketFrame frame = frames.get(0);
        assertEquals(Direction.TARGET_TO_CLIENT, frame.direction());
        assertEquals(WebSocketFrame.OPCODE_TEXT, frame.opcode());
        assertTrue(frame.fin());
        assertEquals(5, frame.length());
        assertEquals("hello", new String(frame.payload(), StandardCharsets.UTF_8));
        assertEquals(NOW, frame.timestamp());
    }

    @Test
    void unmasksClientTextFrame() {
        byte[] mask = {0x37, (byte) 0xfa, 0x21, 0x3d};
        List<WebSocketFrame> frames = feed(Direction.CLIENT_TO_TARGET, frame(0x81, "Hello".getBytes(StandardCharsets.UTF_8), mask));

        assertEquals(1, frames.size());
        assertEquals("Hello", new String(frames.get(0).payload(), StandardCharsets.UTF_8));
    }

    @Test
    void parsesBinaryFrameWith16BitLength() {
        byte[] payload = new byte[300];
        for (int i = 0; i < payload.length; i++) {
            payload[i] = (byte) i;
        }

        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, frame(0x82, payload, null));

        assertEquals(1, frames.size());
        assertEquals(WebSocketFrame.OPCODE_BINARY, frames.get(0).opcode());
        assertEquals(300, frames.get(0).length());
        assertArrayEquals(payload, frames.get(0).payload());
    }

    @Test
    void parsesFrameWith64BitLength() {
        byte[] payload = new byte[70_000];
        Arrays.fill(payload, (byte) 'a');

        List<WebSocketFrame> frames = feed(Direction.CLIENT_TO_TARGET, frame(0x82, payload, new byte[]{1, 2, 3, 4}));

        assertEquals(1, frames.size());
        assertEquals(70_000, frames.get(0).length());
        assertArrayEquals(payload, frames.get(0).payload());
    }

    @Test
    void returnsSeveralFramesFromOneRead() {
        byte[] both = concat(frame(0x81, "one".getBytes(StandardCharsets.UTF_8), null),
                frame(0x81, "two".getBytes(StandardCharsets.UTF_8), null));

        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, both);

        assertEquals(List.of("one", "two"), frames.stream()
                .map(frame -> new String(frame.payload(), StandardCharsets.UTF_8)).toList());
    }

    @Test
    void stopsParsingFramesLargerThanTheLimit() {
        WebSocketFrameParser small = new WebSocketFrameParser(Clock.fixed(NOW, ZoneOffset.UTC), 4);

        List<WebSocketFrame> frames = small.feed(Direction.TARGET_TO_CLIENT,
                Unpooled.wrappedBuffer(frame(0x81, "too long".getBytes(StandardCharsets.UTF_8), null)));

        assertTrue(frames.isEmpty());
        assertTrue(small.stopped(Direction.TARGET_TO_CLIENT));
        assertTrue(small.feed(Direction.TARGET_TO_CLIENT,
                Unpooled.wrappedBuffer(frame(0x81, "ok".getBytes(StandardCharsets.UTF_8), null))).isEmpty());
    }

    @Test
    void detectsWebSocketUpgradeResponseHead() {
        String head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
        byte[] withFrame = concat(head.getBytes(StandardCharsets.ISO_8859_1), frame(0x81, new byte[]{'x'}, null));

        assertEquals(head.length(), WebSocketFrameParser.upgradeResponseHeadLength(withFrame));
        assertEquals(-1, WebSocketFrameParser.upgradeResponseHeadLength(
                "HTTP/1.1 200 OK\r\nUpgrade: websocket\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)));
        assertEquals(-1, WebSocketFrameParser.upgradeResponseHeadLength(
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: h2c\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)));
    }

    private List<WebSocketFrame> feed(Direction direction, byte[] bytes) {
        return parser.feed(direction, Unpooled.wrappedBuffer(bytes));
    }

    /** Builds a frame with the shortest length encoding; {@code mask} null means unmasked. */
    static byte[] frame(int firstByte, byte[] payload, byte[] mask) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(firstByte);
        int maskBit = mask == null ? 0 : 0x80;
        if (payload.length < 126) {
            out.write(maskBit | payload.length);
        } else if (payload.length <= 0xFFFF) {
            out.write(maskBit | 126);
            out.write(payload.length >>> 8);
            out.write(payload.length & 0xFF);
        } else {
            out.write(maskBit | 127);
            long length = payload.length;
            for (int shift = 56; shift >= 0; shift -= 8) {
                out.write((int) (length >>> shift) & 0xFF);
            }
        }
        byte[] body = payload.clone();
        if (mask != null) {
            out.writeBytes(mask);
            for (int i = 0; i < body.length; i++) {
                body[i] ^= mask[i & 3];
            }
        }
        out.writeBytes(body);
        return out.toByteArray();
    }

    static byte[] concat(byte[] first, byte[] second) {
        byte[] result = Arrays.copyOf(first, first.length + second.length);
        System.arraycopy(second, 0, result, first.length, second.length);
        return result;
    }
}
