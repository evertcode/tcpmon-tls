package com.cafeina.tcpmon.session;

import com.cafeina.tcpmon.RetentionConfig;
import com.cafeina.tcpmon.util.JsonSupport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

class RetentionSchedulerTest {
    @TempDir
    java.nio.file.Path tempDir;

    @Test
    void runOncePrunesSessionsOlderThanMaxAgeRelativeToClock() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper())) {
            String sessionId = store.openSession("default", "client", "listener", "target");
            store.closeSession(sessionId, "CLOSED");
            RetentionConfig retention = new RetentionConfig(Duration.ofDays(7), null);

            RetentionScheduler now = new RetentionScheduler(store, retention,
                    Clock.fixed(Instant.now(), ZoneOffset.UTC), Duration.ofMinutes(1));
            assertEquals(0, now.runOnce());
            assertNotNull(store.sessionDetails(sessionId));

            RetentionScheduler eightDaysLater = new RetentionScheduler(store, retention,
                    Clock.fixed(Instant.now().plus(Duration.ofDays(8)), ZoneOffset.UTC), Duration.ofMinutes(1));
            assertEquals(1, eightDaysLater.runOnce());
            assertNull(store.sessionDetails(sessionId));
        }
    }

    @Test
    void disabledPolicyDoesNotStartThread() throws Exception {
        try (SessionStore store = new SessionStore(tempDir, JsonSupport.objectMapper());
             RetentionScheduler scheduler = new RetentionScheduler(store, RetentionConfig.disabled())) {
            scheduler.start();
            assertEquals(0, Thread.getAllStackTraces().keySet().stream()
                    .filter(thread -> "session-retention".equals(thread.getName())).count());
        }
    }
}
