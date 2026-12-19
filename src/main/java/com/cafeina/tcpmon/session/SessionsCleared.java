package com.cafeina.tcpmon.session;

import java.util.Optional;

/**
 * Outcome of clearing captured sessions.
 *
 * @param routeId      route the clear was scoped to; empty for every route.
 * @param deletedCount sessions removed together with their events, exchanges and WebSocket frames.
 * @param keptCount    sessions left in place because the connection is still open or holds an intercepted payload.
 */
public record SessionsCleared(Optional<String> routeId, int deletedCount, int keptCount) {

    /** Change event type published after a clear and forwarded to SSE clients. */
    public static final String EVENT_TYPE = "sessions-cleared";
}
