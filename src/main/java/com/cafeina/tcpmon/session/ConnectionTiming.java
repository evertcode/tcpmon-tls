package com.cafeina.tcpmon.session;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Where a session's upstream connection spent its time before the first byte could be sent, stored as JSON in
 * {@code sessions.connection_timing_json}. A null phase did not happen or was not measured: no DNS lookup for an IP
 * literal target, no TLS for a plain target, or a session captured before timing was recorded.
 */
public record ConnectionTiming(Long dnsMs, Long connectMs, Long tlsHandshakeMs) {

    public static ConnectionTiming connected(Long dnsMs, long connectMs) {
        return new ConnectionTiming(dnsMs, connectMs, null);
    }

    public static ConnectionTiming tlsHandshake(long tlsHandshakeMs) {
        return new ConnectionTiming(null, null, tlsHandshakeMs);
    }

    /** Fills this timing's missing phases from {@code later}; the connect and TLS steps are recorded separately. */
    public ConnectionTiming merge(ConnectionTiming later) {
        return new ConnectionTiming(
                later.dnsMs != null ? later.dnsMs : dnsMs,
                later.connectMs != null ? later.connectMs : connectMs,
                later.tlsHandshakeMs != null ? later.tlsHandshakeMs : tlsHandshakeMs);
    }

    public Map<String, Object> toMap() {
        Map<String, Object> map = new LinkedHashMap<>();
        if (dnsMs != null) map.put("dnsMs", dnsMs);
        if (connectMs != null) map.put("connectMs", connectMs);
        if (tlsHandshakeMs != null) map.put("tlsHandshakeMs", tlsHandshakeMs);
        return map;
    }

    public static ConnectionTiming fromMap(Map<?, ?> map) {
        return new ConnectionTiming(longOrNull(map.get("dnsMs")), longOrNull(map.get("connectMs")),
                longOrNull(map.get("tlsHandshakeMs")));
    }

    private static Long longOrNull(Object value) {
        return value instanceof Number number ? number.longValue() : null;
    }
}
