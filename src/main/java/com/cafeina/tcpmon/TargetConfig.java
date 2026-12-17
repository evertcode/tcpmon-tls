package com.cafeina.tcpmon;

import java.util.List;

public record TargetConfig(
        String id,
        String name,
        String host,
        int port,
        TransportMode transportMode,
        String sniHost,
        boolean insecureTrustAll,
        boolean verifyHostname,
        boolean rewriteHostHeader,
        TlsMaterial tlsMaterial,
        List<String> enabledProtocols,
        List<String> enabledCiphers) {

    public TargetConfig {
        id = (id == null || id.isBlank()) ? "default" : id;
        name = name == null ? "" : name;
        enabledProtocols = enabledProtocols == null ? List.of() : List.copyOf(enabledProtocols);
        enabledCiphers = enabledCiphers == null ? List.of() : List.copyOf(enabledCiphers);
    }

    public TargetConfig(
            String host,
            int port,
            TransportMode transportMode,
            String sniHost,
            boolean insecureTrustAll,
            boolean verifyHostname,
            boolean rewriteHostHeader,
            TlsMaterial tlsMaterial,
            List<String> enabledProtocols,
            List<String> enabledCiphers) {
        this("default", "", host, port, transportMode, sniHost, insecureTrustAll, verifyHostname,
                rewriteHostHeader, tlsMaterial, enabledProtocols, enabledCiphers);
    }
}
