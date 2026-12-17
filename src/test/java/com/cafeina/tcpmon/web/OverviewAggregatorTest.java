package com.cafeina.tcpmon.web;

import com.cafeina.tcpmon.session.OverviewExchange;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class OverviewAggregatorTest {

    private static final Instant NOW = Instant.parse("2026-12-17T02:00:00Z");

    @Test
    void countsAFinishedRequestWithoutResponseAsAnError() {
        List<OverviewExchange> rows = List.of(
                exchange("200", true),
                exchange(null, true),
                exchange("", true),
                exchange("500", true));

        OverviewAggregator.OverviewReport report = OverviewAggregator.summarize(rows, List.of(), 60, NOW);

        assertEquals(2, report.totals().noResponses());
        assertEquals(3, report.totals().errors());
        assertEquals(0.75, report.totals().errorRate());
        OverviewAggregator.RouteOverview route = report.routes().get(0);
        assertEquals(2, route.noResponses());
        assertEquals(3, route.errors());
    }

    @Test
    void ignoresRequestsStillInFlight() {
        List<OverviewExchange> rows = List.of(
                exchange("200", true),
                exchange(null, false));

        OverviewAggregator.OverviewReport report = OverviewAggregator.summarize(rows, List.of(), 60, NOW);

        assertEquals(2, report.totals().requests());
        assertEquals(0, report.totals().noResponses());
        assertEquals(0, report.totals().errors());
        assertEquals("healthy", report.routes().get(0).status());
    }

    @Test
    void capsARouteWithFewRequestsAtDegraded() {
        List<OverviewExchange> rows = new ArrayList<>();
        rows.add(exchange("500", true));
        for (int i = 0; i < 4; i++) {
            rows.add(exchange("200", true));
        }

        OverviewAggregator.OverviewReport report = OverviewAggregator.summarize(rows, List.of(), 60, NOW);

        assertEquals(0.2, report.routes().get(0).errorRate());
        assertEquals("degraded", report.routes().get(0).status());
        assertEquals("degraded", OverviewAggregator.statusFor(OverviewAggregator.MIN_REQUESTS_FOR_FAILING - 1, 1.0));
    }

    @Test
    void marksFailingAtTwentyPercentWithEnoughRequests() {
        List<OverviewExchange> rows = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            rows.add(exchange("502", true));
        }
        for (int i = 0; i < 16; i++) {
            rows.add(exchange("200", true));
        }

        OverviewAggregator.OverviewReport report = OverviewAggregator.summarize(rows, List.of(), 60, NOW);

        assertEquals(OverviewAggregator.MIN_REQUESTS_FOR_FAILING, report.routes().get(0).requests());
        assertEquals(0.2, report.routes().get(0).errorRate());
        assertEquals("failing", report.routes().get(0).status());
    }

    private static OverviewExchange exchange(String statusCode, boolean finished) {
        return new OverviewExchange("route-a", NOW.minusSeconds(60), 10, statusCode, "GET", "/orders", finished);
    }
}
