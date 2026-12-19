package com.cafeina.tcpmon.tls;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateEncodingException;
import java.security.cert.CertificateParsingException;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** What the inspector shows for one certificate of a TLS peer chain. */
public record CertificateSummary(
        String subject,
        String issuer,
        Instant notBefore,
        Instant notAfter,
        List<String> subjectAltNames,
        String sha256Fingerprint) {

    private static final int SAN_DNS = 2;
    private static final int SAN_IP = 7;

    public CertificateSummary {
        subjectAltNames = subjectAltNames == null ? List.of() : List.copyOf(subjectAltNames);
    }

    public static CertificateSummary from(X509Certificate certificate) {
        return new CertificateSummary(
                certificate.getSubjectX500Principal().getName(),
                certificate.getIssuerX500Principal().getName(),
                certificate.getNotBefore().toInstant(),
                certificate.getNotAfter().toInstant(),
                subjectAltNames(certificate),
                sha256Fingerprint(certificate));
    }

    /** Uppercase hex pairs separated by colons, the format browsers and openssl print. */
    public static String sha256Fingerprint(X509Certificate certificate) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate.getEncoded());
            return HexFormat.ofDelimiter(":").withUpperCase().formatHex(digest);
        } catch (NoSuchAlgorithmException | CertificateEncodingException exception) {
            throw new IllegalStateException("Unable to fingerprint certificate", exception);
        }
    }

    private static List<String> subjectAltNames(X509Certificate certificate) {
        Collection<List<?>> entries;
        try {
            entries = certificate.getSubjectAlternativeNames();
        } catch (CertificateParsingException exception) {
            return List.of();
        }
        if (entries == null) return List.of();
        List<String> names = new ArrayList<>();
        for (List<?> entry : entries) {
            if (entry.size() < 2 || !(entry.get(0) instanceof Integer type)) continue;
            if ((type == SAN_DNS || type == SAN_IP) && entry.get(1) instanceof String value) {
                names.add(value);
            }
        }
        return names;
    }

    Map<String, Object> toMap() {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("subject", subject);
        map.put("issuer", issuer);
        map.put("notBefore", notBefore == null ? null : notBefore.toString());
        map.put("notAfter", notAfter == null ? null : notAfter.toString());
        map.put("subjectAltNames", subjectAltNames);
        map.put("sha256Fingerprint", sha256Fingerprint);
        return map;
    }

    static CertificateSummary fromMap(Map<?, ?> map) {
        List<String> names = new ArrayList<>();
        if (map.get("subjectAltNames") instanceof List<?> values) {
            for (Object value : values) {
                if (value != null) names.add(value.toString());
            }
        }
        return new CertificateSummary(
                stringOrNull(map.get("subject")),
                stringOrNull(map.get("issuer")),
                instantOrNull(map.get("notBefore")),
                instantOrNull(map.get("notAfter")),
                names,
                stringOrNull(map.get("sha256Fingerprint")));
    }

    static String stringOrNull(Object value) {
        return value == null ? null : value.toString();
    }

    private static Instant instantOrNull(Object value) {
        return value == null ? null : Instant.parse(value.toString());
    }
}
