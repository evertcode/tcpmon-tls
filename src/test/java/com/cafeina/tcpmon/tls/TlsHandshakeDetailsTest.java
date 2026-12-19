package com.cafeina.tcpmon.tls;

import com.cafeina.tcpmon.util.JsonSupport;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.netty.handler.ssl.util.SelfSignedCertificate;
import org.junit.jupiter.api.Test;

import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TlsHandshakeDetailsTest {

    @Test
    void summarizesCertificateChain() throws Exception {
        SelfSignedCertificate certificate = new SelfSignedCertificate("api.example.com");
        try {
            CertificateSummary summary = CertificateSummary.from(certificate.cert());

            assertEquals("CN=api.example.com", summary.subject());
            assertEquals("CN=api.example.com", summary.issuer(), "a self-signed certificate is its own issuer");
            assertEquals(certificate.cert().getNotBefore().toInstant(), summary.notBefore());
            assertEquals(certificate.cert().getNotAfter().toInstant(), summary.notAfter());
            assertTrue(summary.notAfter().isAfter(Instant.now()));
        } finally {
            certificate.delete();
        }
    }

    @Test
    void computesSha256Fingerprint() throws Exception {
        SelfSignedCertificate certificate = new SelfSignedCertificate("api.example.com");
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(certificate.cert().getEncoded());
            String expected = HexFormat.ofDelimiter(":").withUpperCase().formatHex(digest);

            String fingerprint = CertificateSummary.from(certificate.cert()).sha256Fingerprint();

            assertEquals(expected, fingerprint);
            assertEquals(32 * 3 - 1, fingerprint.length(), "32 hex pairs separated by colons");
        } finally {
            certificate.delete();
        }
    }

    @Test
    void serializesToJsonAndBack() throws Exception {
        ObjectMapper mapper = JsonSupport.objectMapper();
        TlsHandshakeDetails details = new TlsHandshakeDetails(
                "TLSv1.3",
                "TLS_AES_256_GCM_SHA384",
                "http/1.1",
                "api.example.com",
                42L,
                true,
                List.of(new CertificateSummary(
                        "CN=api.example.com",
                        "CN=Example CA",
                        Instant.parse("2026-01-01T00:00:00Z"),
                        Instant.parse("2027-01-01T00:00:00Z"),
                        List.of("api.example.com", "10.0.0.1"),
                        "AB:CD")),
                null);

        String json = mapper.writeValueAsString(details.toMap());
        Map<String, Object> read = mapper.readValue(json, new TypeReference<>() { });

        assertEquals(details, TlsHandshakeDetails.fromMap(read));
        assertFalse(read.containsKey("error"), "absent fields are left out of the stored JSON");
    }

    @Test
    void keepsTheHandshakeExceptionMessageAsTheError() {
        TlsHandshakeDetails details = TlsHandshakeDetails.failed("api.example.com", 7L,
                new javax.net.ssl.SSLHandshakeException("Received fatal alert: handshake_failure"));

        assertTrue(details.failed());
        assertEquals("Received fatal alert: handshake_failure", details.error());
        assertEquals(0, details.eventDetails().get("peerCertificates"));
    }
}
