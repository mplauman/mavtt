# Inactive WebSocket timeout

Close idle `/api/ws` connections after a period of client inactivity so
abandoned browser tabs drop out of `PartyPill`, release room connection slots,
and allow scale-to-zero cloud hosts to hibernate empty rooms overnight.

This is useful on its own for self-hosted instances and is a prerequisite for
[cloud hosting](cloud-hosting.md).

## Why a server-side close alone is not enough

- In [`backend/src/ws.rs`](../../backend/src/ws.rs), `serve()` loops in
  `tokio::select!` with no inactivity timer on incoming `ClientMessage` frames.
- In [`frontend/app/room/transport.ts`](../../frontend/app/room/transport.ts),
  `createTransport()` treats any `socket.onclose` (other than `stop()` on
  unmount or protocol mismatch) as transient and reconnects forever with
  exponential backoff capped at 10 seconds; [`room.ts`](../../frontend/app/room/room.ts)
  then re-sends `Join` on `Hello`.
- Closing an idle socket without telling the client causes background tabs to
  reconnect and re-join within 10 seconds, defeating the timeout.

## Proposed design

1. **Server inactivity timer (`WS_IDLE_TIMEOUT`)**
   - Add an optional `WS_IDLE_TIMEOUT` configuration (e.g. unset/disabled by
     default for self-hosters, or a multi-hour default; exact default TBD).
   - Reset the per-connection timer whenever a meaningful `ClientMessage`
     arrives on `/api/ws` (covering both `/` and `/assets/`).
   - On expiry, close the WebSocket with a distinct close code/reason (e.g.
     custom close code `4000` / `"idle"`, or a dedicated `ServerMessage` before
     closing) and record the close in [`metrics.rs`](../../backend/src/metrics.rs).
   - Existing `Drop for Connection` cleanup runs `leave_grace` (1s) and removes
     the player from `PartyPill` via `PlayerLeft`.

2. **Client non-reconnecting idle state**
   - Extend `RoomStatus` in [`transport.ts`](../../frontend/app/room/transport.ts)
     with an `"idle"` state (alongside `"connecting"` / `"reconnecting"`).
   - When the socket closes with the idle code/reason, call `stop()` instead of
     scheduling a backoff retry.
   - In [`RoomView`](../../frontend/app/room/room-view.tsx) and
     [`AssetManager`](../../frontend/app/assets/asset-manager.tsx), show a quiet
     `"Disconnected due to inactivity"` prompt with a `"Reconnect"` action
     instead of `"Reconnecting…"`.

## Open questions

- **Passive viewers during long sessions:** A player watching the GM move
  tokens might not send any `ClientMessage` for an hour. Either pick a generous
  timeout (e.g. 2–4 hours), or send a lightweight client keepalive only when the
  tab is visible *and* had recent local input (pointer/key activity), so
  overnight unattended tabs still time out.
- **Default for self-hosters:** Keep disabled by default (`WS_IDLE_TIMEOUT`
  unset) vs. enabled at e.g. 4 hours.
- **Reconnect trigger:** Require an explicit `"Reconnect"` click (prevents
  accidental wakes on tab switch in scale-to-zero hosting) vs. auto-reconnecting
  when a hidden tab becomes active again.
