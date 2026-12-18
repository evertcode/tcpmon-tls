package com.cafeina.tcpmon.session;

import java.time.Instant;

/** Outcome of the latest retention run. */
public record PruneResult(Instant prunedAt, int count) {
}
