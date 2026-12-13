# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API and WebSocket under `/api`
and the frontend's static files for every other path.

The [room](../backend/src/room.rs) holds the current map image in memory: a
new upload replaces it, and it is lost on restart. Every change is broadcast
to the room's WebSocket connections. It also lists the players: connections
that have joined with a name, told apart by a server-assigned id and matched
across reconnects by a per-tab `session_id`
([party pill](decisions/2026-12-13-party-pill.md),
[live presence](decisions/2026-12-13-live-presence.md)).

### API

- `PUT /api/map` - replace the map with the raw image in the body: PNG, JPEG
  or WebP, at most 50 MiB ([decision](decisions/2026-12-12-map-upload-revised.md));
  `204` on success, `413` if too large, `415` if not a supported image
- `GET /api/map/<id>` - the map whose SHA-256 is `<id>` (64 lowercase hex
  digits), cacheable forever; `404` unless it is the current map
- `GET /api/ws` - the room [WebSocket](#real-time)

## Real time

The [room WebSocket](../backend/src/ws.rs) carries protobuf messages defined
in [`room.proto`](../proto/mavtt/v1/room.proto), one per binary frame
([decision](decisions/2026-12-12-websocket-protocol.md)). The server sends:

1. `Hello` with the protocol version
2. `Snapshot` of the room: the active scene, if any, and the players
3. `SceneChanged` whenever the active scene is replaced; for now, when
   someone uploads a different map, which starts a new scene
4. `PlayerJoined` whenever someone joins or renames themselves (to every other
   connection)
5. `PlayerLeft` when a disconnected player's 1-second grace period expires
6. `Ripple` whenever another player double-clicks the map or empty void

The client sends `Join` with its name and a per-tab `session_id` once a name
is chosen, and again on every new connection. The server answers with a fresh
`Snapshot` that lists it. If a connection closes and does not reconnect with the
same `session_id` within 1 second, the server drops the player and broadcasts
`PlayerLeft`.

The client also sends `Ripple` with map (or centered void) coordinates when the
user double-clicks ([decision](decisions/2026-12-13-look-here-ripple.md)). The
server ignores non-finite coordinates and broadcasts the `Ripple` to every other
connection without storing it.

A client that falls behind gets a new `Snapshot`. On shutdown the server
closes every connection.

## Frontend

The [frontend](../frontend/app/page.tsx) is a single page showing the
[room](../frontend/app/room/room-view.tsx), rendered in the browser only. UI is built from shadcn/ui components in
[`components/ui/`](../frontend/components/ui), styled with Tailwind
([decision](decisions/2026-12-12-ui-components.md)).

- [`room.ts`](../frontend/app/room/room.ts) keeps a WebSocket open to the
  room, reconnecting with backoff, joins with the player's name, sends ripples,
  and reports the current map id, players, ripples and connection status
- [`RoomView`](../frontend/app/room/room-view.tsx) holds that connection and
  lays out the map, the surfaces over it, and the name prompt. It shows
  "Reconnecting…" while disconnected; if the server speaks a different
  protocol version it reloads the page once, then asks for a manual refresh
- [`NamePrompt`](../frontend/app/name/name-prompt.tsx) asks for a name on
  every visit, filled in from `localStorage`
  ([decision](decisions/2026-12-12-player-names.md))
- [`PartyPill`](../frontend/app/party/party-pill.tsx), alone in the Command
  Stack for now, shows how many players are here and lists them alphabetically in a
  flyout
- [`MapView`](../frontend/app/map/map-view.tsx) fetches the current map by id
  and uploads any image dropped onto the page
- [`MapCanvas`](../frontend/app/map/map-canvas.tsx) draws the map (or centered
  void when none is loaded) and active ripples with PixiJS
  ([decision](decisions/2026-12-12-map-rendering.md)): drag to pan, wheel or
  pinch to zoom toward the cursor, double-click to ripple, `0` to fit the map
  to the window
- [`camera.ts`](../frontend/app/map/camera.ts) holds the pan, zoom and
  screen/map coordinate maths, independent of PixiJS
- [`ripple.ts`](../frontend/app/map/ripple.ts) holds the ripple animation
  frames and expiration logic, independent of PixiJS

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`.

Code for the protobuf schema in [`proto/`](../proto) is generated, never
committed: the backend's [`build.rs`](../backend/build.rs) generates Rust on
every build, and `npm run generate` (run before `dev`, `test`, `typecheck`
and `build`) generates TypeScript into `frontend/gen/`.
