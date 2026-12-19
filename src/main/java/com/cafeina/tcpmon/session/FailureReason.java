package com.cafeina.tcpmon.session;

import java.util.Arrays;
import java.util.Optional;

/**
 * Why a captured connection failed, derived from the lifecycle event the proxy records.
 * Stored in {@code sessions.failure_reason}; the first failure of a session wins.
 */
public enum FailureReason {
    TLS_INBOUND("TLS_INBOUND_FAILED"),
    TLS_OUTBOUND("TLS_OUTBOUND_FAILED"),
    CONNECT("TARGET_CONNECT_FAILED"),
    TARGET_ERROR("TARGET_ERROR"),
    CLIENT_ERROR("CLIENT_ERROR");

    private final String eventType;

    FailureReason(String eventType) {
        this.eventType = eventType;
    }

    /** Lifecycle event type that marks this failure. */
    public String eventType() {
        return eventType;
    }

    public static Optional<FailureReason> fromEventType(String eventType) {
        return Arrays.stream(values()).filter(reason -> reason.eventType.equals(eventType)).findFirst();
    }
}
