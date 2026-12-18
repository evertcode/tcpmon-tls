package com.cafeina.tcpmon.web;

import java.util.List;

/** Response of {@code GET /api/sessions/{id}/ws-frames}; {@code hasMore} means more frames follow the last one. */
record WebSocketFramesPage(List<WebSocketFrameView> frames, boolean hasMore) {
}
