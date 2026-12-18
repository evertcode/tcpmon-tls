package com.cafeina.tcpmon;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import picocli.CommandLine;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TcpMonTlsCommandTest {
    @TempDir
    Path tempDir;

    @Test
    void defaultsApplyWhenNoFlagsGiven() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        ProxyConfig config = command.toConfig();
        assertEquals("127.0.0.1", config.ui().host());
        assertEquals(8080, config.ui().port());
        assertTrue(config.ui().enabled());
        assertEquals(InterceptMode.NONE, config.interceptMode());
        assertEquals("INFO", config.logging().level());
        assertEquals("text", config.logging().format());
        assertFalse(config.logging().accessLog());
        assertFalse(config.logging().metricsLog());
    }

    @Test
    void readsUiTokenFromEnvironmentWhenFlagIsAbsent() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        command.environment(name -> TcpMonTlsCommand.UI_TOKEN_ENV.equals(name) ? "env-token" : null);
        new CommandLine(command).parseArgs();

        ProxyConfig config = command.toConfig();
        assertEquals("env-token", config.ui().apiToken());
        assertFalse(config.ui().apiTokenGenerated());
    }

    @Test
    void cliFlagTokenOverridesEnvironmentToken() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        command.environment(name -> TcpMonTlsCommand.UI_TOKEN_ENV.equals(name) ? "env-token" : null);
        new CommandLine(command).parseArgs("--ui-token", "cli-token");

        assertEquals("cli-token", command.toConfig().ui().apiToken());
    }

    @Test
    void generatesTokenWhenUiHostIsNotLoopbackAndNoTokenIsSet() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        command.environment(name -> null);
        command.tokenGenerator(() -> "generated-token");
        new CommandLine(command).parseArgs("--ui-host", "0.0.0.0");

        ProxyConfig config = command.toConfig();
        assertEquals("generated-token", config.ui().apiToken());
        assertTrue(config.ui().apiTokenGenerated());
    }

    @Test
    void doesNotGenerateTokenForLoopbackHost() {
        for (String host : new String[] {"127.0.0.1", "localhost", "::1", "[::1]"}) {
            TcpMonTlsCommand command = new TcpMonTlsCommand();
            command.environment(name -> null);
            command.tokenGenerator(() -> "generated-token");
            new CommandLine(command).parseArgs("--ui-host", host);

            ProxyConfig config = command.toConfig();
            assertNull(config.ui().apiToken(), host);
            assertFalse(config.ui().apiTokenGenerated(), host);
        }
    }

    @Test
    void doesNotGenerateTokenWhenUiIsDisabled() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        command.environment(name -> null);
        new CommandLine(command).parseArgs("--ui-host", "0.0.0.0", "--ui-enabled=false");

        assertNull(command.toConfig().ui().apiToken());
    }

    @Test
    void generatedApiTokenIsRandomAndUrlSafe() {
        String first = TcpMonTlsCommand.generateApiToken();
        String second = TcpMonTlsCommand.generateApiToken();

        assertEquals(43, first.length());
        assertTrue(first.matches("[A-Za-z0-9_-]+"));
        assertFalse(first.equals(second));
    }

    @Test
    void redactsDefaultSensitiveHeaders() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        assertEquals(UiConfig.DEFAULT_REDACT_HEADERS, command.toConfig().ui().redactHeaders());
    }

    @Test
    void cliFlagOverridesRedactHeaders() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--ui-redact-headers", "X-Api-Key, Authorization");

        assertEquals(java.util.List.of("X-Api-Key", "Authorization"), command.toConfig().ui().redactHeaders());
    }

    @Test
    void emptyRedactHeadersFlagDisablesRedaction() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--ui-redact-headers=");

        assertTrue(command.toConfig().ui().redactHeaders().isEmpty());
    }

    @Test
    void retentionIsDisabledByDefault() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        assertFalse(command.toConfig().retention().enabled());
    }

    @Test
    void parsesRetentionFlags() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--retention-max-age", "7d", "--retention-max-sessions", "10000");

        RetentionConfig retention = command.toConfig().retention();
        assertEquals(java.time.Duration.ofDays(7), retention.maxAge());
        assertEquals(10000, retention.maxSessions());
    }

    @Test
    void parsesRetentionDurations() {
        assertEquals(java.time.Duration.ofSeconds(45), RetentionConfig.parseDuration("45s"));
        assertEquals(java.time.Duration.ofMinutes(30), RetentionConfig.parseDuration("30m"));
        assertEquals(java.time.Duration.ofHours(12), RetentionConfig.parseDuration("12H"));
        assertEquals(java.time.Duration.ofHours(12), RetentionConfig.parseDuration("PT12H"));
        assertNull(RetentionConfig.parseDuration(" "));
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class,
                () -> RetentionConfig.parseDuration("one week"));
        assertEquals("7d", RetentionConfig.formatDuration(java.time.Duration.ofDays(7)));
        assertEquals("90m", RetentionConfig.formatDuration(java.time.Duration.ofMinutes(90)));
    }

    @Test
    void readsRetentionFromConfigFile() throws Exception {
        Path config = tempDir.resolve("tcpmon.yml");
        Files.writeString(config, """
                retention:
                  maxAge: 12h
                  maxSessions: 500
                """);
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--config", config.toString());

        RetentionConfig retention = command.toConfig().retention();
        assertEquals(java.time.Duration.ofHours(12), retention.maxAge());
        assertEquals(500, retention.maxSessions());
    }

    @Test
    void parsesCaptureMaxBytes() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--capture-max-bytes", "10MB");

        assertEquals(10L * 1024 * 1024, command.toConfig().capture().maxBytesPerSession());
    }

    @Test
    void captureIsUnlimitedByDefault() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        assertNull(command.toConfig().capture().maxBytesPerSession());
    }

    @Test
    void parsesAndFormatsCaptureSizes() {
        assertEquals(512L, CaptureConfig.parseSize("512"));
        assertEquals(512L * 1024, CaptureConfig.parseSize("512kb"));
        assertEquals(1024L * 1024 * 1024, CaptureConfig.parseSize("1 GB"));
        org.junit.jupiter.api.Assertions.assertThrows(IllegalArgumentException.class, () -> CaptureConfig.parseSize("ten megs"));
        assertEquals("10 MB", CaptureConfig.formatSize(10L * 1024 * 1024));
        assertEquals("300 B", CaptureConfig.formatSize(300L));
    }

    @Test
    void proxyLimitsDefaultToFiveMinuteIdleAndTenSecondConnect() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        ProxyLimitsConfig limits = command.toConfig().limits();
        assertEquals(java.time.Duration.ofMinutes(5), limits.idleTimeout());
        assertEquals(java.time.Duration.ofSeconds(10), limits.connectTimeout());
        assertNull(limits.maxConnections());
    }

    @Test
    void parsesProxyLimitFlags() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs(
                "--proxy-idle-timeout", "30s", "--proxy-connect-timeout", "2s", "--proxy-max-connections", "50");

        ProxyLimitsConfig limits = command.toConfig().limits();
        assertEquals(java.time.Duration.ofSeconds(30), limits.idleTimeout());
        assertEquals(java.time.Duration.ofSeconds(2), limits.connectTimeout());
        assertEquals(50, limits.maxConnections());
    }

    @Test
    void zeroIdleTimeoutDisablesIt() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--proxy-idle-timeout", "0");

        assertNull(command.toConfig().limits().idleTimeout());
    }

    @Test
    void cliFlagsOverrideDefaults() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs(
                "--ui-host", "0.0.0.0",
                "--ui-port", "9090",
                "--ui-enabled=false",
                "--intercept-mode", "BOTH",
                "--log-level", "DEBUG",
                "--log-format", "json",
                "--access-log",
                "--metrics-log",
                "--sessions-dir", "/tmp/s");

        ProxyConfig config = command.toConfig();
        assertEquals("0.0.0.0", config.ui().host());
        assertEquals(9090, config.ui().port());
        assertFalse(config.ui().enabled());
        assertEquals(InterceptMode.BOTH, config.interceptMode());
        assertEquals(Path.of("/tmp/s"), config.sessionsDir());
        assertEquals("DEBUG", config.logging().level());
        assertEquals("json", config.logging().format());
        assertTrue(config.logging().accessLog());
        assertTrue(config.logging().metricsLog());
    }

    @Test
    void loadsAppSettingsFromJsonFile() throws Exception {
        Path configPath = tempDir.resolve("tcpmon.json");
        Files.writeString(configPath, """
                {
                  "ui": {
                    "host": "127.0.0.1",
                    "port": 8081,
                    "enabled": true
                  },
                  "sessionsDir": "./sessions-json",
                  "interceptMode": "NONE",
                  "tlsProtocols": ["TLSv1.3", "TLSv1.2"],
                  "logging": {
                    "level": "WARN",
                    "format": "json",
                    "accessLog": true,
                    "metricsLog": true
                  }
                }
                """);

        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--config", configPath.toString());

        ProxyConfig config = command.toConfig();
        assertEquals(8081, config.ui().port());
        assertEquals("127.0.0.1", config.ui().host());
        assertTrue(config.ui().enabled());
        assertEquals(2, config.enabledProtocols().size());
        assertEquals("WARN", config.logging().level());
        assertEquals("json", config.logging().format());
        assertTrue(config.logging().accessLog());
        assertTrue(config.logging().metricsLog());
    }

    @Test
    void loadsAppSettingsFromYamlFile() throws Exception {
        Path configPath = tempDir.resolve("tcpmon.yaml");
        Files.writeString(configPath, """
                ui:
                  host: 127.0.0.1
                  port: 8082
                  enabled: true
                sessionsDir: ./sessions-yaml
                interceptMode: NONE
                tlsProtocols:
                  - TLSv1.3
                  - TLSv1.2
                logging:
                  level: DEBUG
                  format: text
                  accessLog: true
                  metricsLog: false
                """);

        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--config", configPath.toString());

        ProxyConfig config = command.toConfig();
        assertEquals(8082, config.ui().port());
        assertEquals(2, config.enabledProtocols().size());
        assertEquals("DEBUG", config.logging().level());
        assertEquals("text", config.logging().format());
        assertTrue(config.logging().accessLog());
        assertFalse(config.logging().metricsLog());
    }

    @Test
    void cliFlagsOverrideFileValues() throws Exception {
        Path configPath = tempDir.resolve("tcpmon.json");
        Files.writeString(configPath, """
                {
                  "ui": { "port": 8081, "enabled": true }
                }
                """);

        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs(
                "--config", configPath.toString(),
                "--ui-port", "9999",
                "--ui-enabled=false");

        ProxyConfig config = command.toConfig();
        assertEquals(9999, config.ui().port());
        assertFalse(config.ui().enabled());
    }

    @Test
    void writesExampleConfig(@TempDir Path dir) throws Exception {
        Path out = dir.resolve("example.json");
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        command.writeExampleConfig(out);

        assertTrue(Files.exists(out));
        String content = Files.readString(out);
        assertTrue(content.contains("ui"));
        assertTrue(content.contains("sessionsDir"));
    }

    @Test
    void apiTokenIsNullByDefault() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs();

        ProxyConfig config = command.toConfig();
        assertNull(config.ui().apiToken());
        assertNull(config.ui().tlsMaterial());
    }

    @Test
    void uiTokenCliFlagIsWiredToApiToken() {
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--ui-token", "secret-token");

        ProxyConfig config = command.toConfig();
        assertEquals("secret-token", config.ui().apiToken());
    }

    @Test
    void uiTokenFromConfigFileIsLoaded() throws Exception {
        Path configPath = tempDir.resolve("tcpmon.json");
        Files.writeString(configPath, """
                {
                  "ui": {
                    "host": "127.0.0.1",
                    "port": 8080,
                    "apiToken": "file-token"
                  }
                }
                """);

        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--config", configPath.toString());

        ProxyConfig config = command.toConfig();
        assertEquals("file-token", config.ui().apiToken());
    }

    @Test
    void cliTokenOverridesFileToken() throws Exception {
        Path configPath = tempDir.resolve("tcpmon.json");
        Files.writeString(configPath, """
                {
                  "ui": { "apiToken": "file-token" }
                }
                """);

        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs("--config", configPath.toString(), "--ui-token", "cli-token");

        ProxyConfig config = command.toConfig();
        assertEquals("cli-token", config.ui().apiToken());
    }

    @Test
    void uiTlsKeystoreCliFlagBuildsUiTlsMaterial(@TempDir Path dir) {
        Path fakeKeystore = dir.resolve("ui.p12");
        TcpMonTlsCommand command = new TcpMonTlsCommand();
        new CommandLine(command).parseArgs(
                "--ui-tls-keystore", fakeKeystore.toString(),
                "--ui-tls-keystore-password", "changeit",
                "--ui-tls-keystore-type", "PKCS12");

        ProxyConfig config = command.toConfig();
        assertNotNull(config.ui().tlsMaterial());
        assertEquals(fakeKeystore, config.ui().tlsMaterial().keyStoreFile());
        assertEquals("changeit", config.ui().tlsMaterial().keyStorePassword());
        assertEquals("PKCS12", config.ui().tlsMaterial().keyStoreType());
    }
}
