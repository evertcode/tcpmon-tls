package com.cafeina.tcpmon;

import java.util.List;
import java.util.Objects;
import java.util.Optional;

public record RouteConfig(
        String id,
        ListenerConfig listener,
        List<TargetConfig> targets,
        String activeTargetId,
        int requestDelayMs,
        int responseDelayMs,
        String interceptMethod,
        String interceptPathContains,
        List<MockRule> mockRules,
        boolean interceptEnabled) {

    public RouteConfig {
        Objects.requireNonNull(targets, "targets must not be null");
        if (targets.isEmpty()) {
            throw new IllegalArgumentException("Route must have at least one target");
        }
        targets = List.copyOf(targets);
        mockRules = mockRules == null ? List.of() : List.copyOf(mockRules);
        String resolvedActiveId = activeTargetId;
        boolean matchesExisting = resolvedActiveId != null
                && targets.stream().anyMatch(t -> t.id().equals(resolvedActiveId));
        activeTargetId = matchesExisting ? resolvedActiveId : targets.get(0).id();
    }

    public RouteConfig(
            String id,
            ListenerConfig listener,
            TargetConfig target,
            int requestDelayMs,
            int responseDelayMs,
            String interceptMethod,
            String interceptPathContains,
            List<MockRule> mockRules,
            boolean interceptEnabled) {
        this(id, listener, List.of(Objects.requireNonNull(target, "target must not be null")),
                target.id(), requestDelayMs, responseDelayMs,
                interceptMethod, interceptPathContains, mockRules, interceptEnabled);
    }

    public TargetConfig target() {
        return findTargetById(activeTargetId).orElseGet(() -> targets.get(0));
    }

    public Optional<TargetConfig> findTargetById(String targetId) {
        if (targetId == null || targetId.isBlank()) {
            return Optional.empty();
        }
        return targets.stream().filter(t -> t.id().equals(targetId)).findFirst();
    }

    public RouteConfig withInterceptEnabled(boolean enabled) {
        return new RouteConfig(id, listener, targets, activeTargetId, requestDelayMs, responseDelayMs,
                interceptMethod, interceptPathContains, mockRules, enabled);
    }

    public RouteConfig withActiveTargetId(String newActiveTargetId) {
        if (findTargetById(newActiveTargetId).isEmpty()) {
            throw new IllegalArgumentException("Target not found on route " + id + ": " + newActiveTargetId);
        }
        return new RouteConfig(id, listener, targets, newActiveTargetId, requestDelayMs, responseDelayMs,
                interceptMethod, interceptPathContains, mockRules, interceptEnabled);
    }
}
