# WebSocket protocol

Date: 2026-12-12
Status: Accepted

## Context

Every browser in the room has to see changes live, starting with the map.
The server runs in a home lab, and remote players connect through a tunnel,
so everything the server sends counts against the host's upload bandwidth.
Connections drop: laptops sleep, networks change, the server restarts.

## Decision

- **Protobuf messages in binary frames** on `/api/ws`, one `ServerMessage`
  per frame. The schema lives in [`proto/`](../../proto/mavtt/v1/room.proto)
  and generates code for the backend (`prost`, compiled by `protox` in
  `build.rs`) and the frontend (`protoc-gen-es`, run by `buf` before dev,
  test, typecheck and build).
- **Each connection starts with `Hello`, then a full `Snapshot`**, then
  individual changes. A client that falls too far behind gets a fresh
  snapshot instead of the changes it missed.
- **`Hello` carries the protocol version**, the number of
  `PROTOCOL_VERSION_CURRENT` in the schema. A page that sees a different
  number reloads once to get the matching frontend; if that doesn't fix it,
  it asks for a manual refresh instead of reloading in a loop.
- **Reconnects wait a random time** between half and all of a ceiling that
  doubles from 0.5 s up to 10 s. The page shows "Reconnecting…" meanwhile.
  Because every connection starts with a snapshot, nothing missed while
  disconnected needs replaying.
- **Large data stays on HTTP.** Messages refer to images by id; browsers fetch
  them separately (see [map upload](2026-12-12-map-upload-revised.md)).

## Alternatives considered

- **JSON text frames.** Easier to read in browser dev tools and no code
  generation, but larger on the wire, and the message types would be written
  twice (Rust and TypeScript) with nothing but tests keeping them in step.
- **Replaying missed changes after a reconnect.** Needs a server-side history
  and sequence numbers; a snapshot is simpler and always correct.

## Consequences

- Both builds need `proto/`: the Dockerfile copies it next to `backend/` and
  `frontend/`, and the generated TypeScript in `frontend/gen/` is not
  committed.
- Frames are binary, so browser dev tools show bytes rather than readable
  messages.
- A change old clients can't handle must change `PROTOCOL_VERSION_CURRENT`'s
  number. Adding fields or message types that old clients can ignore doesn't.
- The server closes every WebSocket on shutdown, so a graceful shutdown
  doesn't wait on open connections.
