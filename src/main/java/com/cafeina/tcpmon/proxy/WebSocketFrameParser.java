package com.cafeina.tcpmon.proxy;

import com.cafeina.tcpmon.Direction;
import com.cafeina.tcpmon.WebSocketFrame;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Parses the WebSocket frames (RFC 6455) of one connection. Each direction has its own state:
 * <ul>
 *   <li>a buffer, so a frame split across TCP reads is returned once all its bytes arrived;</li>
 *   <li>the fragmented message in progress, reassembled and attached to its final frame;</li>
 *   <li>an inflater when {@code permessage-deflate} (RFC 7692) was negotiated.</li>
 * </ul>
 * Client payloads are unmasked.
 *
 * <p>A protocol error (for example a control frame longer than 125 bytes), a frame or message larger than
 * {@code maxFramePayloadBytes}, or a payload that does not inflate stops parsing for that direction: the traffic is
 * still forwarded by the proxy, it is just no longer split into frames. Not thread-safe: each direction must be fed
 * from a single thread (the connection's event loop).
 */
public final class WebSocketFrameParser implements AutoCloseable {
    public static final int DEFAULT_MAX_FRAME_PAYLOAD_BYTES = 16 * 1024 * 1024;
    private static final int MAX_CONTROL_PAYLOAD_BYTES = 125;
    private static final byte[] HEADER_END = {'\r', '\n', '\r', '\n'};
    private static final byte[] DEFLATE_TAIL = {0x00, 0x00, (byte) 0xFF, (byte) 0xFF};

    private final Clock clock;
    private final long maxFramePayloadBytes;
    private final Map<Direction, DirectionState> states = new EnumMap<>(Direction.class);
    private PermessageDeflate deflate;

    public WebSocketFrameParser() {
        this(Clock.systemUTC(), DEFAULT_MAX_FRAME_PAYLOAD_BYTES);
    }

    public WebSocketFrameParser(Clock clock, long maxFramePayloadBytes) {
        this.clock = clock;
        this.maxFramePayloadBytes = maxFramePayloadBytes;
    }

    /** Decodes compressed messages from now on, with the parameters accepted in the handshake response. */
    public void enableDeflate(PermessageDeflate parameters) {
        this.deflate = parameters;
    }

    /** Appends {@code data} (left unread) to the direction's buffer and returns every frame completed by it. */
    public List<WebSocketFrame> feed(Direction direction, ByteBuf data) {
        DirectionState state = states.computeIfAbsent(direction, ignored -> new DirectionState());
        if (state.stopReason != null) {
            return List.of();
        }
        state.buffer.writeBytes(data, data.readerIndex(), data.readableBytes());
        List<WebSocketFrame> frames = new ArrayList<>();
        try {
            RawFrame raw;
            while ((raw = readFrame(state.buffer)) != null) {
                frames.add(process(direction, state, raw));
            }
            state.buffer.discardReadBytes();
        } catch (ProtocolException exception) {
            state.stop(exception.getMessage());
        }
        return frames;
    }

    /** Whether parsing stopped for {@code direction}. */
    public boolean stopped(Direction direction) {
        return stopReason(direction).isPresent();
    }

    /** Why parsing stopped for {@code direction}, if it did. */
    public Optional<String> stopReason(Direction direction) {
        DirectionState state = states.get(direction);
        return Optional.ofNullable(state == null ? null : state.stopReason);
    }

    @Override
    public void close() {
        states.values().forEach(DirectionState::endInflater);
    }

    private RawFrame readFrame(ByteBuf buffer) throws ProtocolException {
        int start = buffer.readerIndex();
        if (buffer.readableBytes() < 2) {
            return null;
        }
        int first = buffer.getUnsignedByte(start);
        int second = buffer.getUnsignedByte(start + 1);
        boolean masked = (second & 0x80) != 0;
        long length = second & 0x7F;
        int headerLength = 2;
        if (length == 126) {
            if (buffer.readableBytes() < 4) {
                return null;
            }
            length = buffer.getUnsignedShort(start + 2);
            headerLength = 4;
        } else if (length == 127) {
            if (buffer.readableBytes() < 10) {
                return null;
            }
            length = buffer.getLong(start + 2);
            headerLength = 10;
            if (length < 0) {
                throw new ProtocolException("frame length has the most significant bit set");
            }
        }
        if (length > maxFramePayloadBytes) {
            throw new ProtocolException("frame larger than " + maxFramePayloadBytes + " bytes");
        }
        int maskOffset = start + headerLength;
        if (masked) {
            headerLength += 4;
        }
        if (buffer.readableBytes() < headerLength + length) {
            return null;
        }
        byte[] payload = new byte[(int) length];
        buffer.getBytes(start + headerLength, payload);
        if (masked) {
            for (int i = 0; i < payload.length; i++) {
                payload[i] ^= buffer.getByte(maskOffset + (i & 3));
            }
        }
        buffer.readerIndex(start + headerLength + (int) length);
        return new RawFrame((first & 0x80) != 0, (first & 0x40) != 0, (first & 0x30) != 0, first & 0x0F, length, payload);
    }

    private WebSocketFrame process(Direction direction, DirectionState state, RawFrame raw) throws ProtocolException {
        if (raw.otherReservedBits()) {
            throw new ProtocolException("reserved bits RSV2/RSV3 set without a negotiated extension");
        }
        if (WebSocketFrame.isControl(raw.opcode())) {
            return processControl(direction, raw);
        }
        if (raw.opcode() == WebSocketFrame.OPCODE_CONTINUATION) {
            return processContinuation(direction, state, raw);
        }
        if (raw.opcode() != WebSocketFrame.OPCODE_TEXT && raw.opcode() != WebSocketFrame.OPCODE_BINARY) {
            throw new ProtocolException("unknown opcode 0x" + Integer.toHexString(raw.opcode()));
        }
        if (state.message != null) {
            throw new ProtocolException("new data frame before the fragmented message ended");
        }
        if (raw.compressedBit() && deflate == null) {
            throw new ProtocolException("compressed frame (RSV1) without negotiated permessage-deflate");
        }
        if (raw.fin()) {
            byte[] payload = raw.compressedBit() ? inflate(direction, state, raw.payload()) : raw.payload();
            return new WebSocketFrame(direction, raw.opcode(), true, raw.length(), payload, clock.instant(),
                    raw.compressedBit(), null);
        }
        state.message = new MessageInProgress(raw.opcode(), raw.compressedBit());
        state.message.append(raw.payload(), maxFramePayloadBytes);
        return new WebSocketFrame(direction, raw.opcode(), false, raw.length(), raw.payload(), clock.instant(),
                raw.compressedBit(), null);
    }

    private WebSocketFrame processControl(Direction direction, RawFrame raw) throws ProtocolException {
        if (raw.length() > MAX_CONTROL_PAYLOAD_BYTES) {
            throw new ProtocolException("control frame longer than 125 bytes");
        }
        if (!raw.fin()) {
            throw new ProtocolException("fragmented control frame");
        }
        if (raw.compressedBit()) {
            throw new ProtocolException("compressed control frame");
        }
        if (raw.opcode() > WebSocketFrame.OPCODE_PONG) {
            throw new ProtocolException("unknown opcode 0x" + Integer.toHexString(raw.opcode()));
        }
        return new WebSocketFrame(direction, raw.opcode(), true, raw.length(), raw.payload(), clock.instant());
    }

    private WebSocketFrame processContinuation(Direction direction, DirectionState state, RawFrame raw) throws ProtocolException {
        MessageInProgress message = state.message;
        if (message == null) {
            throw new ProtocolException("continuation frame without a fragmented message");
        }
        if (raw.compressedBit()) {
            throw new ProtocolException("RSV1 set on a continuation frame");
        }
        message.append(raw.payload(), maxFramePayloadBytes);
        if (!raw.fin()) {
            return new WebSocketFrame(direction, WebSocketFrame.OPCODE_CONTINUATION, false, raw.length(), raw.payload(),
                    clock.instant(), message.compressed, null);
        }
        state.message = null;
        byte[] payload = message.compressed ? inflate(direction, state, message.bytes()) : message.bytes();
        return new WebSocketFrame(direction, WebSocketFrame.OPCODE_CONTINUATION, true, raw.length(), raw.payload(),
                clock.instant(), message.compressed, new WebSocketFrame.WebSocketMessage(message.opcode, payload));
    }

    /** Inflates one compressed message, keeping the sliding window between messages unless the sender disabled it. */
    private byte[] inflate(Direction direction, DirectionState state, byte[] compressed) throws ProtocolException {
        Inflater inflater = state.inflater();
        inflater.setInput(concat(compressed, DEFLATE_TAIL));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        try {
            while (!inflater.needsInput()) {
                int count = inflater.inflate(chunk);
                if (count == 0 && (inflater.finished() || inflater.needsDictionary())) {
                    break;
                }
                out.write(chunk, 0, count);
                if (out.size() > maxFramePayloadBytes) {
                    throw new ProtocolException("inflated message larger than " + maxFramePayloadBytes + " bytes");
                }
            }
        } catch (DataFormatException exception) {
            throw new ProtocolException("compressed message does not inflate: " + exception.getMessage());
        }
        boolean noContextTakeover = direction == Direction.TARGET_TO_CLIENT
                ? deflate.serverNoContextTakeover()
                : deflate.clientNoContextTakeover();
        if (noContextTakeover || inflater.finished()) {
            inflater.reset();
        }
        return out.toByteArray();
    }

    /**
     * Parses the head of a {@code 101 Switching Protocols} response with {@code Upgrade: websocket}. Empty when
     * {@code payload} does not start with one. Bytes after the head are already WebSocket frames.
     */
    public static Optional<UpgradeResponse> parseUpgradeResponse(byte[] payload) {
        int end = indexOf(payload, HEADER_END);
        if (end < 0) {
            return Optional.empty();
        }
        String[] lines = new String(payload, 0, end, StandardCharsets.ISO_8859_1).split("\r\n");
        String[] statusLine = lines[0].split(" ", 3);
        if (statusLine.length < 2 || !statusLine[0].startsWith("HTTP/1.") || !"101".equals(statusLine[1])) {
            return Optional.empty();
        }
        boolean websocket = false;
        PermessageDeflate deflate = null;
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) {
                continue;
            }
            String name = lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT);
            String value = lines[i].substring(colon + 1).trim().toLowerCase(Locale.ROOT);
            if (name.equals("upgrade") && value.contains("websocket")) {
                websocket = true;
            } else if (name.equals("sec-websocket-extensions") && deflate == null) {
                deflate = PermessageDeflate.parse(value);
            }
        }
        return websocket ? Optional.of(new UpgradeResponse(end + HEADER_END.length, deflate)) : Optional.empty();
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

    private static byte[] concat(byte[] first, byte[] second) {
        byte[] result = new byte[first.length + second.length];
        System.arraycopy(first, 0, result, 0, first.length);
        System.arraycopy(second, 0, result, first.length, second.length);
        return result;
    }

    /**
     * The {@code 101} response of a WebSocket upgrade.
     *
     * @param headLength length of the HTTP head including the blank line.
     * @param deflate    {@code permessage-deflate} parameters when the server accepted it, else {@code null}.
     */
    public record UpgradeResponse(int headLength, PermessageDeflate deflate) {
    }

    /** {@code permessage-deflate} parameters accepted in the handshake (RFC 7692). */
    public record PermessageDeflate(boolean serverNoContextTakeover, boolean clientNoContextTakeover) {
        /** Reads the extension from a lowercase {@code Sec-WebSocket-Extensions} value; {@code null} when absent. */
        static PermessageDeflate parse(String headerValue) {
            for (String extension : headerValue.split(",")) {
                String[] parts = extension.split(";");
                if (!parts[0].trim().equals("permessage-deflate")) {
                    continue;
                }
                boolean server = false;
                boolean client = false;
                for (int i = 1; i < parts.length; i++) {
                    String parameter = parts[i].trim();
                    server |= parameter.equals("server_no_context_takeover");
                    client |= parameter.equals("client_no_context_takeover");
                }
                return new PermessageDeflate(server, client);
            }
            return null;
        }
    }

    private record RawFrame(boolean fin, boolean compressedBit, boolean otherReservedBits, int opcode, long length,
                            byte[] payload) {
    }

    private static final class MessageInProgress {
        private final int opcode;
        private final boolean compressed;
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();

        private MessageInProgress(int opcode, boolean compressed) {
            this.opcode = opcode;
            this.compressed = compressed;
        }

        private void append(byte[] fragment, long maxBytes) throws ProtocolException {
            if (bytes.size() + (long) fragment.length > maxBytes) {
                throw new ProtocolException("fragmented message larger than " + maxBytes + " bytes");
            }
            bytes.writeBytes(fragment);
        }

        private byte[] bytes() {
            return bytes.toByteArray();
        }
    }

    private static final class DirectionState {
        private final ByteBuf buffer = Unpooled.buffer();
        private MessageInProgress message;
        private Inflater inflater;
        private String stopReason;

        private Inflater inflater() {
            if (inflater == null) {
                inflater = new Inflater(true);
            }
            return inflater;
        }

        private void stop(String reason) {
            stopReason = reason;
            message = null;
            buffer.clear();
            endInflater();
        }

        private void endInflater() {
            if (inflater != null) {
                inflater.end();
                inflater = null;
            }
        }
    }

    private static final class ProtocolException extends Exception {
        private ProtocolException(String message) {
            super(message);
        }
    }
}
