# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API and WebSocket under `/api`
and the frontend's static files for every other path.

The [room](../backend/src/room.rs) holds maps and scenes in memory, lost on
restart ([decision](decisions/2026-12-17-many-scenes-revised.md)). Each map
keeps its grid; each scene has a server-assigned id and a name, and refers to
a map. One scene is current. Uploading a map only stores it, reporting whether it has a scene; a
client then makes (or reuses) a scene for it, optionally current
([decision](decisions/2026-12-12-map-upload-revised.md)). Every change is
broadcast to the room's WebSocket connections. It also lists the players: connections
that have joined with a name, told apart by a server-assigned id and matched
across reconnects by a per-tab `session_id`
([party pill](decisions/2026-12-13-party-pill.md),
[live presence](decisions/2026-12-13-live-presence.md)).

### API

- `PUT /api/map` - store the raw image in the body without showing it:
  PNG, JPEG or WebP, at most 50 MiB
  ([decision](decisions/2026-12-12-map-upload-revised.md));
  `200` with a protobuf `MapUploaded` (its id, and whether it has a scene) on
  success, `413` if too large, `415` if not a supported image
- `GET /api/map/<id>` - the map whose SHA-256 is `<id>` (64 lowercase hex
  digits), cacheable forever; `404` unless the room holds it
- `GET /api/ws` - the room [WebSocket](#real-time)

## Real time

The [room WebSocket](../backend/src/ws.rs) carries protobuf messages defined
in [`room.proto`](../proto/mavtt/v1/room.proto), one per binary frame
([decision](decisions/2026-12-12-websocket-protocol.md)). The server sends:

1. `Hello` with the protocol version
2. `Snapshot` of the room: every scene, the current scene's id (0 if none),
   and the players. Scenes carry their id, name, map and map's grid
   ([decision](decisions/2026-12-16-grid-transform.md))
3. `SceneAdded` whenever someone makes a new scene, with `CreateScene`
4. `SceneChanged` with the scene's id whenever another scene becomes current,
   with `CreateScene` or `SetCurrentScene`; always after that scene's
   `SceneAdded`
5. `PlayerJoined` whenever someone joins or renames themselves (to every other
   connection)
6. `PlayerLeft` when a disconnected player's 1-second grace period expires
7. `Ripple` whenever another player double-clicks the map or empty void
8. `GridChanged` whenever someone sets a map's grid, with `SetGrid` or
   `CreateScene`, to every connection including theirs

The client sends `Join` with its name and a per-tab `session_id` once a name
is chosen, and again on every new connection. The server answers with a fresh
`Snapshot` that lists it. If a connection closes and does not reconnect with the
same `session_id` within 1 second, the server drops the player and broadcasts
`PlayerLeft`.

The client also sends `Ripple` with map (or centered void) coordinates when the
user double-clicks ([decision](decisions/2026-12-13-look-here-ripple.md)). The
server ignores non-finite coordinates and broadcasts the `Ripple` to every other
connection without storing it.

The client sends `SetGrid` with a map id and the whole grid: transform, show
flag and scale (distance per square and unit). The server ignores it unless
that is the current map, the transform is 9 finite numbers with a non-zero
determinant (empty means identity), the distance is a finite number above 0
and the unit is at most 16 characters.

The client sends `CreateScene` with an uploaded map's id, its grid (unset
keeps the map's own), whether to make it current, and a name for a new scene:
once the alignment dialog is confirmed, or to switch to a dropped map that
already has a scene. The server ignores it unless it holds the map, the grid,
if set, is usable, and the name is at most 64 characters once trimmed. A map
that already has a scene keeps it, with its name.

The client sends `SetCurrentScene` with a scene's id when a scene is dragged
from the Asset Rail onto the canvas. The server ignores ids it doesn't hold.

A client that falls behind gets a new `Snapshot`. On shutdown the server
closes every connection.

## Frontend

The [frontend](../frontend/app/page.tsx) is a single page showing the
[room](../frontend/app/room/room-view.tsx), rendered in the browser only. UI is built from shadcn/ui components in
[`components/ui/`](../frontend/components/ui), styled with Tailwind
([decision](decisions/2026-12-12-ui-components.md)).

- [`room.ts`](../frontend/app/room/room.ts) keeps a WebSocket open to the
  room, reconnecting with backoff, joins with the player's name, sends
  ripples, grid changes, new scenes and scene switches, and reports the
  scenes, the current map id and grid, players, ripples and connection status
- [`RoomView`](../frontend/app/room/room-view.tsx) holds that connection and
  lays out the map, the surfaces over it, and the name prompt. `G` shows or
  hides the grid for everyone. It shows
  "Reconnecting…" while disconnected; if the server speaks a different
  protocol version it reloads the page once, then asks for a manual refresh
- [`NamePrompt`](../frontend/app/name/name-prompt.tsx) asks for a name on
  every visit, filled in from `localStorage`
  ([decision](decisions/2026-12-12-player-names.md))
- [`AssetRail`](../frontend/app/rail/asset-rail.tsx), full height on the
  right over the map, lists the room's scenes by their map images, the current
  one outlined, with names in a tooltip. Expanding it shows the names beside
  the thumbnails; it collapses again after a drag.
  [`scenes.ts`](../frontend/app/rail/scenes.ts) holds the scene drag type,
  kept apart from desktop file drops, and names scenes after their files
- [`PartyPill`](../frontend/app/party/party-pill.tsx), alone in the Command
  Stack for now, shows how many players are here and lists them alphabetically in a
  flyout
- [`MapView`](../frontend/app/map/map-view.tsx) fetches the current map by id
  and uploads images dropped onto the page. A map that already has a scene
  switches to it; new ones open the alignment dialog, and become scenes on
  confirm. A scene dragged from the Asset Rail onto it becomes current
- [`AlignDialog`](../frontend/app/map/align-dialog.tsx) steps through new
  dropped maps (Next, Skip, Confirm on the last, Cancel aborts all), each
  previewed as the scene will load. Top right, the map's grid settings: show
  grid (ticked by default) draws a fixed screen-space grid to align against,
  and a list sets what a square measures (5ft by default). Bottom left, make
  current is ticked on the first map, and on at most one
- [`align.ts`](../frontend/app/map/align.ts) turns the preview's camera into a
  grid transform and holds the dialog's steps, independent of React
- [`MapCanvas`](../frontend/app/map/map-canvas.tsx) draws the map (or centered
  void when none is loaded), its grid when shown, and active ripples with PixiJS
  ([decision](decisions/2026-12-12-map-rendering.md)): drag to pan, wheel or
  pinch to zoom toward the cursor, double-click to ripple, `0` to fit the map
  to the window
- [`camera.ts`](../frontend/app/map/camera.ts) holds the pan, zoom and
  screen/map coordinate maths, independent of PixiJS
- [`grid.ts`](../frontend/app/map/grid.ts) holds the grid's matrix maths,
  the one place it is combined with the camera (grid → map → screen), and
  which grid lines to draw, independent of PixiJS
- [`ripple.ts`](../frontend/app/map/ripple.ts) holds the ripple animation
  frames and expiration logic, independent of PixiJS

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`.

Code for the protobuf schema in [`proto/`](../proto) is generated, never
committed: the backend's [`build.rs`](../backend/build.rs) generates Rust on
every build, and `npm run generate` (run before `dev`, `test`, `typecheck`
and `build`) generates TypeScript into `frontend/gen/`.
