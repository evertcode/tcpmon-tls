package com.cafeina.tcpmon;

import com.cafeina.tcpmon.config.ConfigFile;
import com.cafeina.tcpmon.config.ConfigLoader;
import com.cafeina.tcpmon.proxy.TcpMonApplication;
import com.cafeina.tcpmon.util.LoggingConfigurator;
import picocli.CommandLine.Command;
import picocli.CommandLine.Option;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.function.Function;
import java.util.function.Supplier;

@Command(name = "tcpmon-tls", mixinStandardHelpOptions = true, description = "TCP/TLS monitor with interception, replay and local web UI")
public final class TcpMonTlsCommand implements Callable<Integer> {
    @Option(names = "--init-config", description = "Write an example JSON config file to this path and exit.")
    private Path initConfigFile;

    @Option(names = "--config", description = "Path to a JSON or YAML config file. CLI flags override file values.")
    private Path configFile;

    @Option(names = "--sessions-dir")
    private Path sessionsDir;

    @Option(names = "--ui-enabled", fallbackValue = "true", arity = "0..1")
    private Boolean uiEnabled;

    @Option(names = "--ui-host")
    private String uiHost;

    @Option(names = "--ui-port")
    private Integer uiPort;

    static final String UI_TOKEN_ENV = "TCPMON_UI_TOKEN";

    @Option(names = "--ui-token", description = "Bearer token required on all /api/* requests. Falls back to the "
            + UI_TOKEN_ENV + " environment variable. If omitted on a loopback host, auth is disabled; on any other "
            + "host a random token is generated and logged at startup.")
    private String uiToken;

    @Option(names = "--ui-redact-headers", split = ",", description = "Comma-separated header names masked in "
            + "API responses (default: Authorization,Proxy-Authorization,Cookie,Set-Cookie). Pass an empty value "
            + "to disable redaction.")
    private String[] uiRedactHeaders;

    @Option(names = "--ui-tls-keystore", description = "Path to keystore file to enable HTTPS for the control plane UI.")
    private Path uiTlsKeystore;

    @Option(names = "--ui-tls-keystore-password", description = "Password for the UI TLS keystore.")
    private String uiTlsKeystorePassword;

    @Option(names = "--ui-tls-keystore-type", description = "Keystore type for the UI TLS keystore (default: PKCS12).")
    private String uiTlsKeystoreType;

    @Option(names = "--retention-max-age", description = "Remove closed sessions older than this (45s, 30m, 12h, 7d "
            + "or ISO-8601). Disabled by default.")
    private String retentionMaxAge;

    @Option(names = "--retention-max-sessions", description = "Keep at most this many sessions; the oldest closed ones "
            + "are removed first. Disabled by default.")
    private Integer retentionMaxSessions;

    @Option(names = "--capture-max-bytes", description = "Store at most this many payload bytes per session "
            + "(bytes or KB, MB, GB, e.g. 10MB). Traffic beyond the limit is still forwarded. Unlimited by default.")
    private String captureMaxBytes;

    @Option(names = "--proxy-idle-timeout", description = "Close proxied connections idle for this long (45s, 30m, "
            + "1h). Default 5m; 0 disables it. Sessions holding an intercepted payload are never closed for idleness.")
    private String proxyIdleTimeout;

    @Option(names = "--proxy-connect-timeout", description = "Timeout to open the upstream connection. Default 10s.")
    private String proxyConnectTimeout;

    @Option(names = "--proxy-max-connections", description = "Maximum concurrent client connections across all "
            + "listeners. Unlimited by default.")
    private Integer proxyMaxConnections;

    @Option(names = "--intercept-mode")
    private InterceptMode interceptMode;

    @Option(names = "--tls-protocol", split = ",")
    private String[] tlsProtocols;

    @Option(names = "--tls-cipher", split = ",")
    private String[] tlsCiphers = new String[0];

    @Option(names = "--log-level", description = "Logging level: TRACE, DEBUG, INFO, WARN or ERROR.")
    private String logLevel;

    @Option(names = "--log-format", description = "Logging format: text or json.")
    private String logFormat;

    @Option(names = "--access-log", fallbackValue = "true", arity = "0..1", description = "Enable control plane access logs.")
    private Boolean accessLog;

    @Option(names = "--metrics-log", fallbackValue = "true", arity = "0..1", description = "Enable lightweight metrics logs.")
    private Boolean metricsLog;

    private Function<String, String> environment = System::getenv;
    private Supplier<String> tokenGenerator = TcpMonTlsCommand::generateApiToken;

    void environment(Function<String, String> environment) {
        this.environment = environment;
    }

    void tokenGenerator(Supplier<String> tokenGenerator) {
        this.tokenGenerator = tokenGenerator;
    }

    @Override
    public Integer call() throws Exception {
        if (initConfigFile != null) {
            writeExampleConfig(initConfigFile);
            System.out.println("Example config written to " + initConfigFile.toAbsolutePath());
            return 0;
        }

        ProxyConfig config = toConfig();
        LoggingConfigurator.configure(config.logging());

        try (TcpMonApplication app = new TcpMonApplication(config)) {
            app.start();
            app.blockUntilShutdown();
        }

        return 0;
    }

    void writeExampleConfig(Path outputPath) throws Exception {
        Path parent = outputPath.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Files.writeString(
                outputPath,
                ConfigLoader.write(exampleConfigFile(), outputPath) + System.lineSeparator(),
                StandardOpenOption.CREATE,
                StandardOpenOption.TRUNCATE_EXISTING,
                StandardOpenOption.WRITE);
    }

    ProxyConfig toConfig() {
        ConfigFile fileConfig = loadConfigFile();
        String effectiveUiHost = select(uiHost,
                fileConfig == null ? null : fileConfig.ui() == null ? null : fileConfig.ui().host(), "127.0.0.1");
        Integer effectiveUiPort = select(uiPort,
                fileConfig == null ? null : fileConfig.ui() == null ? null : fileConfig.ui().port(), 8080);
        boolean effectiveUiEnabled = selectBoolean(uiEnabled,
                fileConfig == null ? null : fileConfig.ui() == null ? null : fileConfig.ui().enabled(), true);
        String effectiveUiToken = blankToNull(select(blankToNull(uiToken), blankToNull(environment.apply(UI_TOKEN_ENV)),
                fileConfig == null ? null : fileConfig.ui() == null ? null : blankToNull(fileConfig.ui().apiToken())));
        boolean uiTokenGenerated = false;
        if (effectiveUiToken == null && effectiveUiEnabled && !UiConfig.isLoopbackHost(effectiveUiHost)) {
            effectiveUiToken = tokenGenerator.get();
            uiTokenGenerated = true;
        }
        Path effectiveSessionsDir = pathValue(sessionsDir, fileConfig == null ? null : fileConfig.sessionsDir(),
                Path.of("./sessions"));
        InterceptMode effectiveInterceptMode = enumValue(interceptMode,
                fileConfig == null ? null : fileConfig.interceptMode(), InterceptMode.class, InterceptMode.NONE);
        List<String> effectiveProtocols = (tlsProtocols != null && tlsProtocols.length > 0)
                ? Arrays.asList(tlsProtocols)
                : fileConfig != null && fileConfig.tlsProtocols() != null && !fileConfig.tlsProtocols().isEmpty()
                        ? fileConfig.tlsProtocols()
                        : List.of("TLSv1.3", "TLSv1.2");
        List<String> effectiveCiphers = (tlsCiphers != null && tlsCiphers.length > 0)
                ? List.of(tlsCiphers)
                : fileConfig != null && fileConfig.tlsCiphers() != null
                        ? fileConfig.tlsCiphers()
                        : List.of();

        TlsMaterial effectiveUiTls = resolveUiTlsMaterial(fileConfig);
        LoggingConfig effectiveLogging = resolveLogging(fileConfig);

        return new ProxyConfig(
                new UiConfig(effectiveUiHost, effectiveUiPort, effectiveUiEnabled, effectiveUiToken, effectiveUiTls,
                        uiTokenGenerated, resolveRedactHeaders(fileConfig)),
                effectiveSessionsDir,
                effectiveInterceptMode,
                effectiveProtocols,
                effectiveCiphers,
                effectiveLogging,
                resolveRetention(fileConfig),
                resolveCapture(fileConfig),
                resolveProxyLimits(fileConfig));
    }

    private ProxyLimitsConfig resolveProxyLimits(ConfigFile fileConfig) {
        ConfigFile.ProxySection fileProxy = fileConfig == null ? null : fileConfig.proxy();
        String idle = select(proxyIdleTimeout, fileProxy == null ? null : fileProxy.idleTimeout(), null);
        String connect = select(proxyConnectTimeout, fileProxy == null ? null : fileProxy.connectTimeout(), null);
        Integer maxConnections = select(proxyMaxConnections, fileProxy == null ? null : fileProxy.maxConnections(), null);
        java.time.Duration idleTimeout = idle == null ? ProxyLimitsConfig.DEFAULT_IDLE_TIMEOUT
                : "0".equals(idle.trim()) ? null
                : RetentionConfig.parseDuration(idle);
        return new ProxyLimitsConfig(idleTimeout, RetentionConfig.parseDuration(connect), maxConnections);
    }

    private CaptureConfig resolveCapture(ConfigFile fileConfig) {
        ConfigFile.CaptureSection fileCapture = fileConfig == null ? null : fileConfig.capture();
        String maxBytes = select(captureMaxBytes, fileCapture == null ? null : fileCapture.maxBytesPerSession(), null);
        return new CaptureConfig(CaptureConfig.parseSize(maxBytes));
    }

    private RetentionConfig resolveRetention(ConfigFile fileConfig) {
        ConfigFile.RetentionSection fileRetention = fileConfig == null ? null : fileConfig.retention();
        String maxAge = select(retentionMaxAge, fileRetention == null ? null : fileRetention.maxAge(), null);
        Integer maxSessions = select(retentionMaxSessions,
                fileRetention == null ? null : fileRetention.maxSessions(), null);
        return new RetentionConfig(RetentionConfig.parseDuration(maxAge), maxSessions);
    }

    private List<String> resolveRedactHeaders(ConfigFile fileConfig) {
        List<String> configured = uiRedactHeaders != null ? Arrays.asList(uiRedactHeaders)
                : fileConfig != null && fileConfig.ui() != null ? fileConfig.ui().redactHeaders()
                : null;
        if (configured == null) {
            return UiConfig.DEFAULT_REDACT_HEADERS;
        }
        return configured.stream()
                .filter(name -> name != null && !name.isBlank())
                .map(String::trim)
                .toList();
    }

    private LoggingConfig resolveLogging(ConfigFile fileConfig) {
        ConfigFile.LoggingSection fileLogging = fileConfig == null ? null : fileConfig.logging();
        LoggingConfig defaults = LoggingConfig.defaults();
        String effectiveLevel = select(logLevel,
                fileLogging == null ? null : fileLogging.level(), defaults.level());
        String effectiveFormat = select(logFormat,
                fileLogging == null ? null : fileLogging.format(), defaults.format());
        boolean effectiveAccessLog = selectBoolean(accessLog,
                fileLogging == null ? null : fileLogging.accessLog(), defaults.accessLog());
        boolean effectiveMetricsLog = selectBoolean(metricsLog,
                fileLogging == null ? null : fileLogging.metricsLog(), defaults.metricsLog());
        return new LoggingConfig(
                effectiveLevel.trim().toUpperCase(),
                effectiveFormat.trim().toLowerCase(),
                effectiveAccessLog,
                effectiveMetricsLog);
    }

    private TlsMaterial resolveUiTlsMaterial(ConfigFile fileConfig) {
        Path keystorePath = uiTlsKeystore != null ? uiTlsKeystore
                : fileConfig != null && fileConfig.ui() != null && fileConfig.ui().tlsKeystore() != null
                        ? Path.of(fileConfig.ui().tlsKeystore())
                        : null;
        if (keystorePath == null) {
            return null;
        }
        String password = select(uiTlsKeystorePassword,
                fileConfig == null ? null : fileConfig.ui() == null ? null : fileConfig.ui().tlsKeystorePassword(),
                null);
        String type = select(uiTlsKeystoreType,
                fileConfig == null ? null : fileConfig.ui() == null ? null : fileConfig.ui().tlsKeystoreType(),
                "PKCS12");
        return new TlsMaterial(null, null, keystorePath, password, null, null, type, null);
    }

    private ConfigFile loadConfigFile() {
        if (configFile == null) {
            return null;
        }
        if (!Files.exists(configFile)) {
            throw new IllegalArgumentException("Config file not found: " + configFile);
        }
        try {
            return ConfigLoader.load(configFile);
        } catch (Exception exception) {
            throw new IllegalArgumentException(
                    "Unable to load config file " + configFile + ": " + exception.getMessage(), exception);
        }
    }

    static String generateApiToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static <T> T select(T cliValue, T fileValue, T defaultValue) {
        return cliValue != null ? cliValue : fileValue != null ? fileValue : defaultValue;
    }

    private static boolean selectBoolean(Boolean cliValue, Boolean fileValue, boolean defaultValue) {
        return cliValue != null ? cliValue : fileValue != null ? fileValue : defaultValue;
    }

    private static Path pathValue(Path cliValue, String fileValue, Path defaultValue) {
        return cliValue != null ? cliValue
                : fileValue != null && !fileValue.isBlank() ? Path.of(fileValue) : defaultValue;
    }

    private static <E extends Enum<E>> E enumValue(E cliValue, String fileValue, Class<E> type, E defaultValue) {
        if (cliValue != null) {
            return cliValue;
        }
        if (fileValue != null && !fileValue.isBlank()) {
            return Enum.valueOf(type, fileValue.trim().toUpperCase());
        }
        return defaultValue;
    }

    private static ConfigFile exampleConfigFile() {
        return new ConfigFile(
                new ConfigFile.UiSection(
                        "127.0.0.1",
                        8080,
                        true,
                        null,
                        null,
                        null,
                        null,
                        UiConfig.DEFAULT_REDACT_HEADERS),
                "./sessions",
                "NONE",
                List.of("TLSv1.3", "TLSv1.2"),
                List.of(),
                new ConfigFile.LoggingSection("INFO", "text", false, false));
    }
}
