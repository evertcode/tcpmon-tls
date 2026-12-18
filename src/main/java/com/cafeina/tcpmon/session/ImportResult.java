package com.cafeina.tcpmon.session;

/** Outcome of {@link SessionStore#importSessions}: sessions stored and malformed sessions left out. */
public record ImportResult(int imported, int skipped) {
}
