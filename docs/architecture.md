# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API and WebSocket under `/api`
and the frontend's static files for every other path.

The [room](../backend/src/room.rs) holds the current map image in memory: a
new upload replaces it, and it is lost on restart. Every change is broadcast
to the room's WebSocket connections.

### API

- `PUT /api/map` - replace the map with the raw image in the body: PNG, JPEG
  or WebP, at most 50 MiB ([decision](decisions/2026-12-12-map-upload-revised.md));
  `204` on success, `413` if too large, `415` if not a supported image
- `GET /api/map/<id>` - the map whose SHA-256 is `<id>` (64 lowercase hex
  digits), cacheable forever; `404` unless it is the current map
- `GET /api/ws` - the room [WebSocket](#real-time)

## Real time

The [room WebSocket](../backend/src/ws.rs) sends protobuf messages defined in
[`room.proto`](../proto/mavtt/v1/room.proto), one per binary frame
([decision](decisions/2026-12-12-websocket-protocol.md)). Clients send nothing
yet.

1. `Hello` with the protocol version
2. `Snapshot` of the room: the active scene, if any
3. `SceneChanged` whenever the active scene is replaced; for now, when
   someone uploads a different map, which starts a new scene

A client that falls behind gets a new `Snapshot`. On shutdown the server
closes every connection.

## Frontend

The [frontend](../frontend/app/page.tsx) is a single page showing the map,
rendered in the browser only. UI is built from shadcn/ui components in
[`components/ui/`](../frontend/components/ui), styled with Tailwind
([decision](decisions/2026-12-12-ui-components.md)).

- [`NamePrompt`](../frontend/app/name/name-prompt.tsx) asks for a name on
  every visit, filled in from `localStorage`
  ([decision](decisions/2026-12-12-player-names.md)); the name isn't sent
  anywhere yet
- [`room.ts`](../frontend/app/map/room.ts) keeps a WebSocket open to the room,
  reconnecting with backoff, and reports the current map id and connection
  status
- [`MapView`](../frontend/app/map/map-view.tsx) fetches the current map by id,
  uploads any image dropped onto the page, and shows "Reconnecting…" while
  disconnected; if the server speaks a different protocol version it reloads
  the page once, then asks for a manual refresh
- [`MapCanvas`](../frontend/app/map/map-canvas.tsx) draws the map with PixiJS
  ([decision](decisions/2026-12-12-map-rendering.md)): drag to pan, wheel or
  pinch to zoom toward the cursor, `0` to fit the map to the window
- [`camera.ts`](../frontend/app/map/camera.ts) holds the pan and zoom maths,
  independent of PixiJS

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`.

Code for the protobuf schema in [`proto/`](../proto) is generated, never
committed: the backend's [`build.rs`](../backend/build.rs) generates Rust on
every build, and `npm run generate` (run before `dev`, `test`, `typecheck`
and `build`) generates TypeScript into `frontend/gen/`.
