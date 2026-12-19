package com.cafeina.tcpmon.tls;

import io.netty.handler.ssl.SslHandler;

import javax.net.ssl.ExtendedSSLSession;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SNIServerName;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One side of a session's TLS handshake, stored as JSON in {@code inbound_tls_json} / {@code outbound_tls_json}.
 * Nullable fields are unknown: ALPN not negotiated, a failed handshake, or a session captured before these fields
 * existed (that legacy shape only had {@code protocol}, {@code cipherSuite}, {@code peerCertificates} and
 * {@code handshake}). {@code peerVerified} is only known for the outbound side, where the target's chain is either
 * checked against a trust store or accepted blindly by {@code insecureTrustAll}.
 */
public record TlsHandshakeDetails(
        String protocol,
        String cipherSuite,
        String alpn,
        String sniHost,
        Long handshakeMs,
        Boolean peerVerified,
        List<CertificateSummary> certificates,
        String error) {

    public TlsHandshakeDetails {
        certificates = certificates == null ? List.of() : List.copyOf(certificates);
    }

    public static TlsHandshakeDetails succeeded(SslHandler handler, String sniHost, Long handshakeMs, Boolean peerVerified) {
        SSLSession session = handler.engine().getSession();
        return new TlsHandshakeDetails(
                session.getProtocol(),
                session.getCipherSuite(),
                handler.applicationProtocol(),
                sniHost,
                handshakeMs,
                peerVerified,
                peerChain(session),
                null);
    }

    public static TlsHandshakeDetails failed(String sniHost, Long handshakeMs, Throwable cause) {
        return new TlsHandshakeDetails(null, null, null, sniHost, handshakeMs, null, List.of(), describe(cause));
    }

    /** The server name the client asked for in its ClientHello, when it sent one. */
    public static String requestedServerName(SslHandler handler) {
        if (!(handler.engine().getSession() instanceof ExtendedSSLSession session)) return null;
        for (SNIServerName name : session.getRequestedServerNames()) {
            if (name instanceof SNIHostName hostName) return hostName.getAsciiName();
        }
        return null;
    }

    public boolean failed() {
        return error != null;
    }

    public Map<String, Object> toMap() {
        Map<String, Object> map = new LinkedHashMap<>();
        putIfPresent(map, "protocol", protocol);
        putIfPresent(map, "cipherSuite", cipherSuite);
        putIfPresent(map, "alpn", alpn);
        putIfPresent(map, "sniHost", sniHost);
        putIfPresent(map, "handshakeMs", handshakeMs);
        putIfPresent(map, "peerVerified", peerVerified);
        map.put("certificates", certificates.stream().map(CertificateSummary::toMap).toList());
        putIfPresent(map, "error", error);
        return map;
    }

    /** The short form recorded on the TLS lifecycle event; the chain stays in the session's TLS column. */
    public Map<String, Object> eventDetails() {
        Map<String, Object> map = toMap();
        map.remove("certificates");
        map.put("peerCertificates", certificates.size());
        return map;
    }

    /** Reads both the current shape and the legacy one, where only protocol and cipher suite carry over. */
    public static TlsHandshakeDetails fromMap(Map<?, ?> map) {
        List<CertificateSummary> certificates = new ArrayList<>();
        if (map.get("certificates") instanceof List<?> entries) {
            for (Object entry : entries) {
                if (entry instanceof Map<?, ?> certificate) certificates.add(CertificateSummary.fromMap(certificate));
            }
        }
        return new TlsHandshakeDetails(
                CertificateSummary.stringOrNull(map.get("protocol")),
                CertificateSummary.stringOrNull(map.get("cipherSuite")),
                CertificateSummary.stringOrNull(map.get("alpn")),
                CertificateSummary.stringOrNull(map.get("sniHost")),
                map.get("handshakeMs") instanceof Number number ? number.longValue() : null,
                map.get("peerVerified") instanceof Boolean verified ? verified : null,
                certificates,
                CertificateSummary.stringOrNull(map.get("error")));
    }

    private static List<CertificateSummary> peerChain(SSLSession session) {
        Certificate[] chain;
        try {
            chain = session.getPeerCertificates();
        } catch (SSLPeerUnverifiedException noPeerCertificates) {
            return List.of();
        }
        List<CertificateSummary> summaries = new ArrayList<>();
        for (Certificate certificate : chain) {
            if (certificate instanceof X509Certificate x509) summaries.add(CertificateSummary.from(x509));
        }
        return summaries;
    }

    /** The handshake exception's own message names the failure ("PKIX path building failed: ...", "Received fatal alert: ..."). */
    private static String describe(Throwable cause) {
        for (Throwable current = cause; current != null; current = current.getCause() == current ? null : current.getCause()) {
            String message = current.getMessage();
            if (message != null && !message.isBlank()) return message;
        }
        return cause == null ? "unknown error" : cause.getClass().getSimpleName();
    }

    private static void putIfPresent(Map<String, Object> map, String key, Object value) {
        if (value != null) map.put(key, value);
    }
}
