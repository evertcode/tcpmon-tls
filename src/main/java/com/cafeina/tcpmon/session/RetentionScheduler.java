package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.RetentionConfig;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Applies the {@link RetentionConfig} periodically on a single daemon thread. */
public final class RetentionScheduler implements AutoCloseable {
    static final Duration DEFAULT_INTERVAL = Duration.ofMinutes(1);
    private static final Logger log = LoggerFactory.getLogger(RetentionScheduler.class);

    private final SessionStore sessionStore;
    private final RetentionConfig retention;
    private final Clock clock;
    private final Duration interval;
    private ScheduledExecutorService executor;

    public RetentionScheduler(SessionStore sessionStore, RetentionConfig retention) {
        this(sessionStore, retention, Clock.systemUTC(), DEFAULT_INTERVAL);
    }

    RetentionScheduler(SessionStore sessionStore, RetentionConfig retention, Clock clock, Duration interval) {
        this.sessionStore = sessionStore;
        this.retention = retention;
        this.clock = clock;
        this.interval = interval;
    }

    /** Starts periodic pruning. Does nothing when the policy is disabled. */
    public synchronized void start() {
        if (!retention.enabled() || executor != null) {
            return;
        }
        executor = Executors.newSingleThreadScheduledExecutor(runnable -> {
            Thread thread = new Thread(runnable, "session-retention");
            thread.setDaemon(true);
            return thread;
        });
        executor.scheduleWithFixedDelay(this::runOnce, 0, interval.toMillis(), TimeUnit.MILLISECONDS);
        log.info("Session retention enabled maxAge={} maxSessions={}",
                RetentionConfig.formatDuration(retention.maxAge()), retention.maxSessions());
    }

    /** Runs one pruning pass and returns the number of removed sessions. Never throws. */
    int runOnce() {
        try {
            Instant olderThan = retention.maxAge() == null ? null : clock.instant().minus(retention.maxAge());
            int removed = sessionStore.pruneSessions(olderThan, retention.maxSessions());
            if (removed > 0) {
                log.info("Session retention removed {} sessions", removed);
            }
            return removed;
        } catch (RuntimeException exception) {
            log.warn("Session retention run failed: {}", exception.getMessage());
            return 0;
        }
    }

    @Override
    public synchronized void close() {
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
    }
}
