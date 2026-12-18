package com.cafeina.tcpmon;

import java.time.Duration;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Session retention policy. Both limits are optional; a {@code null} limit is disabled.
 *
 * @param maxAge      closed sessions that started before {@code now - maxAge} are removed.
 * @param maxSessions when more sessions are stored, the oldest closed ones are removed.
 */
public record RetentionConfig(Duration maxAge, Integer maxSessions) {
    private static final Pattern SIMPLE_DURATION = Pattern.compile("(\\d+)\\s*([smhd])");

    public RetentionConfig {
        if (maxAge != null && (maxAge.isNegative() || maxAge.isZero())) {
            throw new IllegalArgumentException("Retention max age must be positive: " + maxAge);
        }
        if (maxSessions != null && maxSessions < 1) {
            throw new IllegalArgumentException("Retention max sessions must be at least 1: " + maxSessions);
        }
    }

    public static RetentionConfig disabled() {
        return new RetentionConfig(null, null);
    }

    public boolean enabled() {
        return maxAge != null || maxSessions != null;
    }

    /** Parses {@code 45s}, {@code 30m}, {@code 12h}, {@code 7d} or an ISO-8601 duration such as {@code PT12H}. */
    public static Duration parseDuration(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String normalized = value.trim().toLowerCase(Locale.ROOT);
        Matcher matcher = SIMPLE_DURATION.matcher(normalized);
        if (matcher.matches()) {
            long amount = Long.parseLong(matcher.group(1));
            return switch (matcher.group(2)) {
                case "s" -> Duration.ofSeconds(amount);
                case "m" -> Duration.ofMinutes(amount);
                case "h" -> Duration.ofHours(amount);
                default -> Duration.ofDays(amount);
            };
        }
        try {
            return Duration.parse(value.trim().toUpperCase(Locale.ROOT));
        } catch (java.time.format.DateTimeParseException exception) {
            throw new IllegalArgumentException(
                    "Invalid duration '" + value + "'. Use 45s, 30m, 12h, 7d or ISO-8601 (PT12H).", exception);
        }
    }

    /** Short human label for a duration: {@code 7d}, {@code 12h}, {@code 30m} or {@code 45s}. */
    public static String formatDuration(Duration duration) {
        if (duration == null) {
            return null;
        }
        long seconds = duration.toSeconds();
        if (seconds % 86_400 == 0) return (seconds / 86_400) + "d";
        if (seconds % 3_600 == 0) return (seconds / 3_600) + "h";
        if (seconds % 60 == 0) return (seconds / 60) + "m";
        return seconds + "s";
    }
}
