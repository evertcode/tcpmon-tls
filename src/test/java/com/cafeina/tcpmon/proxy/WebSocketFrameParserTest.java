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
import java.util.zip.Deflater;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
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

        var upgrade = WebSocketFrameParser.parseUpgradeResponse(withFrame).orElseThrow();
        assertEquals(head.length(), upgrade.headLength());
        assertNull(upgrade.deflate());
        assertTrue(WebSocketFrameParser.parseUpgradeResponse(
                "HTTP/1.1 200 OK\r\nUpgrade: websocket\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)).isEmpty());
        assertTrue(WebSocketFrameParser.parseUpgradeResponse(
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: h2c\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)).isEmpty());
    }

    @Test
    void detectsNegotiatedPermessageDeflate() {
        byte[] head = ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                + "Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_max_window_bits=15\r\n\r\n")
                .getBytes(StandardCharsets.ISO_8859_1);

        var deflate = WebSocketFrameParser.parseUpgradeResponse(head).orElseThrow().deflate();
        assertNotNull(deflate);
        assertTrue(deflate.serverNoContextTakeover());
        assertFalse(deflate.clientNoContextTakeover());
    }

    @Test
    void buffersFrameSplitAcrossReads() {
        byte[] whole = frame(0x81, "split across reads".getBytes(StandardCharsets.UTF_8), new byte[]{5, 6, 7, 8});

        assertTrue(feed(Direction.CLIENT_TO_TARGET, Arrays.copyOfRange(whole, 0, 1)).isEmpty());
        assertTrue(feed(Direction.CLIENT_TO_TARGET, Arrays.copyOfRange(whole, 1, 7)).isEmpty());
        List<WebSocketFrame> frames = feed(Direction.CLIENT_TO_TARGET, Arrays.copyOfRange(whole, 7, whole.length));

        assertEquals(1, frames.size());
        assertEquals("split across reads", new String(frames.get(0).payload(), StandardCharsets.UTF_8));
    }

    @Test
    void reassemblesFragmentedTextMessage() {
        byte[] bytes = concat(concat(
                frame(0x01, "Hel".getBytes(StandardCharsets.UTF_8), null),
                frame(0x89, "ping".getBytes(StandardCharsets.UTF_8), null)), concat(
                frame(0x00, "lo, ".getBytes(StandardCharsets.UTF_8), null),
                frame(0x80, "world".getBytes(StandardCharsets.UTF_8), null)));

        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, bytes);

        assertEquals(List.of(WebSocketFrame.OPCODE_TEXT, WebSocketFrame.OPCODE_PING,
                WebSocketFrame.OPCODE_CONTINUATION, WebSocketFrame.OPCODE_CONTINUATION),
                frames.stream().map(WebSocketFrame::opcode).toList());
        assertFalse(frames.get(0).fin());
        assertNull(frames.get(0).message());
        assertNull(frames.get(2).message());
        WebSocketFrame last = frames.get(3);
        assertTrue(last.fin());
        assertEquals(WebSocketFrame.OPCODE_TEXT, last.message().opcode());
        assertEquals("Hello, world", new String(last.message().payload(), StandardCharsets.UTF_8));
    }

    @Test
    void parsesCloseFrameCodeAndReason() {
        byte[] payload = concat(new byte[]{0x03, (byte) 0xE8}, "bye".getBytes(StandardCharsets.UTF_8));

        WebSocketFrame close = feed(Direction.CLIENT_TO_TARGET, frame(0x88, payload, new byte[]{1, 1, 1, 1})).get(0);

        assertEquals(WebSocketFrame.OPCODE_CLOSE, close.opcode());
        assertEquals(1000, close.closeCode());
        assertEquals("bye", close.closeReason());
        WebSocketFrame empty = feed(Direction.TARGET_TO_CLIENT, frame(0x88, new byte[0], null)).get(0);
        assertNull(empty.closeCode());
        assertNull(empty.closeReason());
    }

    @Test
    void parsesPingAndPongControlFrames() {
        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, concat(
                frame(0x89, "are you there".getBytes(StandardCharsets.UTF_8), null),
                frame(0x8A, "are you there".getBytes(StandardCharsets.UTF_8), null)));

        assertEquals(List.of(WebSocketFrame.OPCODE_PING, WebSocketFrame.OPCODE_PONG),
                frames.stream().map(WebSocketFrame::opcode).toList());
        assertTrue(frames.stream().allMatch(frame -> "are you there".equals(new String(frame.payload(), StandardCharsets.UTF_8))));
        assertNull(frames.get(0).closeCode());
    }

    @Test
    void inflatesPermessageDeflateFrames() {
        parser.enableDeflate(new WebSocketFrameParser.PermessageDeflate(false, false));
        Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION, true);
        String first = "{\"type\":\"tick\",\"value\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}";

        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, concat(
                frame(0xC1, compress(deflater, first), null),
                // The second message reuses the first one's window (context takeover).
                frame(0xC1, compress(deflater, first), null)));

        assertEquals(2, frames.size());
        for (WebSocketFrame frame : frames) {
            assertTrue(frame.compressed());
            assertEquals(first, new String(frame.payload(), StandardCharsets.UTF_8));
        }
        assertTrue(frames.get(1).length() < first.length());
    }

    @Test
    void inflatesFragmentedCompressedMessage() {
        parser.enableDeflate(new WebSocketFrameParser.PermessageDeflate(false, true));
        byte[] compressed = compress(new Deflater(Deflater.DEFAULT_COMPRESSION, true), "fragmented and compressed");
        int half = compressed.length / 2;

        List<WebSocketFrame> frames = feed(Direction.CLIENT_TO_TARGET, concat(
                frame(0x41, Arrays.copyOfRange(compressed, 0, half), new byte[]{1, 2, 3, 4}),
                frame(0x80, Arrays.copyOfRange(compressed, half, compressed.length), new byte[]{4, 3, 2, 1})));

        assertEquals(2, frames.size());
        assertTrue(frames.get(0).compressed());
        assertEquals("fragmented and compressed", new String(frames.get(1).message().payload(), StandardCharsets.UTF_8));
    }

    @Test
    void rejectsControlFrameLongerThan125BytesAsProtocolError() {
        byte[] tooLong = new byte[126];

        List<WebSocketFrame> frames = feed(Direction.TARGET_TO_CLIENT, concat(
                frame(0x81, "before".getBytes(StandardCharsets.UTF_8), null),
                frame(0x89, tooLong, null)));

        assertEquals(1, frames.size(), "frames before the error are still returned");
        assertTrue(parser.stopped(Direction.TARGET_TO_CLIENT));
        assertEquals("control frame longer than 125 bytes", parser.stopReason(Direction.TARGET_TO_CLIENT).orElseThrow());
        assertFalse(parser.stopped(Direction.CLIENT_TO_TARGET));
    }

    @Test
    void rejectsCompressedFrameWithoutNegotiatedDeflate() {
        assertTrue(feed(Direction.TARGET_TO_CLIENT, frame(0xC1, new byte[]{1}, null)).isEmpty());
        assertTrue(parser.stopReason(Direction.TARGET_TO_CLIENT).orElseThrow().contains("permessage-deflate"));
    }

    @Test
    void rejectsContinuationWithoutStartedMessage() {
        assertTrue(feed(Direction.TARGET_TO_CLIENT, frame(0x80, new byte[]{1}, null)).isEmpty());
        assertTrue(parser.stopped(Direction.TARGET_TO_CLIENT));
    }

    /** Compresses one message as permessage-deflate does: sync flush, then drop the trailing 00 00 FF FF. */
    private static byte[] compress(Deflater deflater, String text) {
        deflater.setInput(text.getBytes(StandardCharsets.UTF_8));
        byte[] buffer = new byte[1024];
        int length = deflater.deflate(buffer, 0, buffer.length, Deflater.SYNC_FLUSH);
        return Arrays.copyOf(buffer, length - 4);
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
