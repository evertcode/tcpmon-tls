package com.cafeina.tcpmon;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Limits on how much traffic is persisted. Traffic beyond a limit is still forwarded, just not stored.
 *
 * @param maxBytesPerSession captured payload bytes stored per session; {@code null} disables the limit.
 */
public record CaptureConfig(Long maxBytesPerSession) {
    private static final Pattern SIZE = Pattern.compile("(\\d+)\\s*(b|kb|mb|gb)?");

    public CaptureConfig {
        if (maxBytesPerSession != null && maxBytesPerSession < 1) {
            throw new IllegalArgumentException("Capture max bytes must be positive: " + maxBytesPerSession);
        }
    }

    public static CaptureConfig unlimited() {
        return new CaptureConfig(null);
    }

    /** Parses {@code 1048576}, {@code 512KB}, {@code 10MB} or {@code 1GB} (binary units). */
    public static Long parseSize(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        Matcher matcher = SIZE.matcher(value.trim().toLowerCase(Locale.ROOT));
        if (!matcher.matches()) {
            throw new IllegalArgumentException("Invalid size '" + value + "'. Use bytes or KB, MB, GB (e.g. 10MB).");
        }
        long amount = Long.parseLong(matcher.group(1));
        String unit = matcher.group(2) == null ? "b" : matcher.group(2);
        return switch (unit) {
            case "kb" -> amount * 1024L;
            case "mb" -> amount * 1024L * 1024L;
            case "gb" -> amount * 1024L * 1024L * 1024L;
            default -> amount;
        };
    }

    /** Short label such as {@code 10 MB}, {@code 512 KB} or {@code 300 B}. */
    public static String formatSize(Long bytes) {
        if (bytes == null) {
            return null;
        }
        if (bytes % (1024L * 1024L * 1024L) == 0) return (bytes / (1024L * 1024L * 1024L)) + " GB";
        if (bytes % (1024L * 1024L) == 0) return (bytes / (1024L * 1024L)) + " MB";
        if (bytes % 1024L == 0) return (bytes / 1024L) + " KB";
        return bytes + " B";
    }
}
