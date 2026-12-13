# Live presence

Date: 2026-12-13
Status: Accepted

## Context

The [Party Pill](2026-12-13-party-pill.md) only showed who was here when the
page loaded. As people join and leave, everyone's list needs to stay up to date
without flickering when a WebSocket drops briefly and reconnects.

## Decision

- **Broadcast `PlayerJoined` and `PlayerLeft`.** New joins and renames
  broadcast `PlayerJoined` to every other connection (the sender already gets a
  fresh `Snapshot`). Expired disconnects broadcast `PlayerLeft`.
- **Hold off leaving for a short grace period (1 second).** Closing a
  connection marks its player disconnected instead of dropping them right away.
  If the connection has not been replaced after 1 second, the player is removed
  and `PlayerLeft` is broadcast.
- **Identify tabs across reconnects with `Join.session_id`.** Each room
  connection manager generates a random 16-byte `session_id` in memory and
  sends it on every `Join`. Reconnecting within the grace period with the same
  `session_id` rebinds the existing player without broadcasting a leave or
  rejoin. An empty `session_id` starts a fresh player every time.
- **No `PROTOCOL_VERSION_CURRENT` bump.** Old clients ignore unknown
  `ServerMessage` variants, and old servers ignore `Join.session_id`.

## Alternatives considered

- **Immediate leave on disconnect.** Simpler (no grace timers or
  `session_id`), but brief network blips or laptop sleep would make the Party
  Pill count and list flicker as players drop and rejoin.
- **Keep `session_id` in `sessionStorage` across page reloads.** Would survive
  quick reloads too, at the cost of duplicated browser tabs sharing
  `sessionStorage` and colliding.

## Consequences

- Someone who closes their tab stays listed for up to 1 second before leaving
  the Party Pill.
- A full page reload creates a new `session_id` and starts a new player once
  the previous tab's grace period expires.
