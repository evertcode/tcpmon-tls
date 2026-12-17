package com.cafeina.tcpmon;

import java.util.List;

public record RouteConfig(
        String id,
        ListenerConfig listener,
        TargetConfig target,
        int requestDelayMs,
        int responseDelayMs,
        String interceptMethod,
        String interceptPathContains,
        List<MockRule> mockRules,
        boolean interceptEnabled) {

    public RouteConfig withInterceptEnabled(boolean enabled) {
        return new RouteConfig(id, listener, target, requestDelayMs, responseDelayMs,
                interceptMethod, interceptPathContains, mockRules, enabled);
    }
}
