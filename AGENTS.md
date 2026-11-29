# Prompt preview

## Provider egress

`src/server.ts` observes OpenCode's **application-layer provider egress**, not the internal `context` draft. Verified against [OpenCode v2.4.1](https://github.com/anomalyco/opencode/tree/6f0514052a3c859894ad01bb14cc14dda1e44b96):

- HTTP: OpenCode runs `http.request` on the serialized request, then passes the resulting request to the [HTTP executor](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/ai/src/route/executor.ts#L255-L274). If the hook retains the `Request` object, OpenCode [sends the original body](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/core/src/session/model-request.ts#L373-L393). The observer reads `event.request.clone()` without replacing or consuming the original.
- WebSocket: OpenCode [passes the driver-built frame through `experimental.ws.send`](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/core/src/session/model-request.ts#L407-L427), then [hands the resulting string to `sendText`](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/core/src/session/model-transport.ts#L370-L392), which calls [`ws.send(message)`](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/ai/src/route/transport/websocket.ts#L294-L306). The observer reads `event.frame` without modifying it.

Use the source trace as verification of the capture point; do not qualify it as unverified merely because no packet capture was taken. [Later callbacks in the same hook chain](https://github.com/anomalyco/opencode/blob/6f0514052a3c859894ad01bb14cc14dda1e44b96/packages/core/src/plugin/hooks.ts#L69-L95) can still rewrite the payload. Observing it before send does not prove delivery or provider acceptance.

The hooks expose the whole serialized request body or frame, but preview is not a full dump. The observer handles `primary` requests only and retains selected system text evidence (`src/verify.ts`) and tool definitions (`src/tools.ts`), not the raw payload or full conversation history.
