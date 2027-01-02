# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API and WebSocket under `/api`,
health probes at `/healthz` and `/readyz`, and the frontend's static files for
every other path.

The [room](../backend/src/room.rs) holds maps and scenes
([decision](decisions/2026-12-17-many-scenes-revised.md)), kept on disk as
described under [storage](#storage). Each map keeps a name and its default grid, shared by scenes on it that do not
override it
([decision](decisions/2026-12-18-maps-as-assets.md)); each scene has a
server-assigned id, a name, a map reference, and an optional scene-specific
grid override. One scene is current. Token images are kept apart from maps; each token
has a server-assigned id, a name, a footprint in squares, and one or more
variants, each with a server-assigned id, its image and how that image fits
the footprint ([upload](decisions/2026-12-17-token-upload.md),
[size](decisions/2026-12-17-token-size.md),
[variants](decisions/2026-12-18-token-variants.md)). Each scene holds the tokens
placed on it, each with a server-assigned id, its token and variant, and the
middle of its footprint in map pixels
([placing](decisions/2026-12-17-placed-tokens.md),
[moving](decisions/2026-12-17-group-moves.md)). Scenes and tokens can be
edited and deleted ([decision](decisions/2026-12-18-asset-editing.md)):
deleting a token drops its images and its placements everywhere, and deleting
a scene keeps its map and grid
([decision](decisions/2026-12-18-persistence.md)). Maps can be realigned and
deleted too; deleting a map deletes its image and every scene on it. Removing a variant drops
its image and its placements everywhere.
Uploading a map stores it and tells everyone, reporting whether it has a
scene; a client then makes a new scene for it, optionally current
([decision](decisions/2026-12-12-map-upload-revised.md)). Every scene made is
a new one, even for a map that has scenes already. Every change is a
pure step on its state that returns the events to broadcast to the room's
WebSocket connections ([decision](decisions/2026-12-18-commands-and-events.md)). It also lists the players: connections
that have joined with a name, told apart by a server-assigned id and matched
across reconnects by a per-tab `session_id`
([party pill](decisions/2026-12-13-party-pill.md),
[live presence](decisions/2026-12-13-live-presence.md)).

### Storage

Everything stored lives in the directory `DATA_DIR` names
([decision](decisions/2026-12-18-persistence.md)):

- `room.redb`, a [redb](https://github.com/cberner/redb) database written by
  [`store.rs`](../backend/src/store.rs): the room (version, current scene, id
  counters), maps with their names, grids, and optional machine-estimated
  transforms ([grid estimation](decisions/2026-12-21-grid-estimation.md)),
  scenes with their placements, tokens with their variants, and borders, each a message
  from [`store.proto`](../proto/mavtt/v1/store.proto)
- `maps/<sha256>`, `tokens/<sha256>`, `borders/<sha256>`, and their thumbnails under
  `thumbs/maps/<sha256>`, `thumbs/tokens/<sha256>`, and `thumbs/borders/<sha256>`, written by
  [`images.rs`](../backend/src/images.rs)
- `reports/<id>.json`, bug reports saved by [`reports.rs`](../backend/src/reports.rs)
  (keeping the 100 most recent files)

The room still holds every record in memory. Each change marks the records it
touched, and about a second later one transaction saves them; shutdown saves
whatever is left, deleting the images of deleted maps first. Startup migrates
older data, refuses newer data, and deletes token and border images no token or
border uses.

### API

- `PUT /api/map?name=<name>` - store the raw image in the body as a map
  without making a scene: PNG, JPEG or WebP, at most 50 MiB
  ([decision](decisions/2026-12-12-map-upload-revised.md)). A new map takes
  the URL-encoded name, trimmed, if it is at most 64 characters, and gets a
  best-effort initial grid transform when [`grid_estimator.rs`](../backend/src/grid_estimator.rs)
  has a model loaded ([decision](decisions/2026-12-21-grid-estimation.md));
  `200` with a protobuf `MapUploaded` (its id, and whether it has a scene) on
  success, `413` if too large, `415` if not a supported image
- `GET /api/map/<id>` - the map whose SHA-256 is `<id>` (64 lowercase hex
  digits), cacheable forever; `404` unless the room holds it
- `GET /api/map/<id>/thumb` - a downscaled thumbnail (up to 128px on a side)
  of the map, generated on upload or first request and cacheable forever
  ([decision](decisions/2026-12-20-server-thumbnails.md)); `404` unless the
  room holds it
- `PUT /api/token` - store a token image without showing it: PNG, JPEG or
  WebP, at most 10 MiB ([decision](decisions/2026-12-17-token-upload.md));
  `200` with a protobuf `TokenUploaded` (its id, and whether a token has it
  as a variant),
  `413` if too large, `415` if not a supported image
- `GET /api/token/<id>` - the token image whose SHA-256 is `<id>`, cacheable
  forever; `404` unless the room holds it
- `GET /api/token/<id>/thumb` - a downscaled thumbnail (up to 128px on a
  side) of the token image, generated on upload or first request and cacheable
  forever; `404` unless the room holds it
- `PUT /api/border` - store a border image (original, baked, or cutout mask):
  PNG, JPEG or WebP, at most 10 MiB; `200` with a protobuf `BorderUploaded`
  (its id, and whether a border uses it), `413` if too large, `415` if not a
  supported image
- `GET /api/border/<id>` - the border image whose SHA-256 is `<id>`, cacheable
  forever; `404` unless the room holds it
- `GET /api/border/<id>/thumb` - a downscaled thumbnail (up to 128px on a side)
  of the border image, generated on upload or first request and cacheable
  forever; `404` unless the room holds it
- `GET /healthz` - liveness probe; returns `200` while the server is running
- `GET /readyz` - readiness probe; returns `200` when ready and `503` while
  shutting down
- `GET /metrics` - OpenTelemetry metrics in Prometheus text exposition format
  ([metrics](metrics.md))
- `POST /api/report` - save a JSON bug report (`{ note?, report }`, at most
  64 KiB) to `DATA_DIR/reports/`; returns `201` with `{"id": "<id>"}` on
  success, `400` if invalid, `413` if too large
- `GET /api/ws` - the room [WebSocket](#real-time)

## Real time

The [room WebSocket](../backend/src/ws.rs) carries protobuf messages defined
in [`room.proto`](../proto/mavtt/v1/room.proto), one per binary frame
([decision](decisions/2026-12-12-websocket-protocol.md)). The server sends:

1. `Hello` with the protocol version
2. `Snapshot` of the room: every scene, the current scene's id (0 if none),
   every map, every token, every border (`BorderAsset`), and the players. Scenes carry their id, name, map,
   effective grid ([decision](decisions/2026-12-16-grid-transform.md)), whether
   that grid overrides the map's (`grid_override`), and placed
   tokens; maps their id, name and grid
3. `SceneAdded` whenever someone makes a new scene, with `CreateScene`
4. `SceneChanged` with the scene's id whenever another scene becomes current,
   with `CreateScene` or `SetCurrentScene`; always after that scene's
   `SceneAdded`
5. `TokenAdded` whenever someone makes a new token, with `CreateToken`
6. `TokenPlaced` with the scene's id, the placement and the `PlaceToken`'s
   request id whenever someone places a token, with `PlaceToken`, to every
   connection including theirs
7. `TokensMoved` with the scene's id and each moved placement's id and new
   spot whenever someone moves placed tokens, with `MoveTokens`, to every
   connection including theirs
8. `TokenRemoved` with the scene's id and the placement's id whenever someone
   removes a placed token, with `RemoveToken`, to every connection including
   theirs
9. `PlayerJoined` whenever someone joins or renames themselves (to every other
   connection)
10. `PlayerLeft` when a disconnected player's 1-second grace period expires
11. `Ripple` whenever another player double-clicks the map or empty void
12. `GridChanged` whenever someone sets a map's grid or sets/clears a scene's
    grid override, with `SetGrid` or `CreateScene`, to every connection
    including theirs
13. `TokenChanged` with the whole token whenever someone resizes it, changes
    its variants, or updates its collections, with `SizeToken`, `AddVariants`,
    `RemoveVariant` or `SetTokenCollections`, to every connection including
    theirs; placements of variants it no longer has are gone from every scene
14. `TokenDeleted` with the token's id whenever someone deletes it, with
    `DeleteToken`; its placements are gone from every scene
15. `SceneDeleted` with the scene's id whenever someone deletes it, with
    `DeleteScene` or `DeleteMap`; if it was current, no scene is
16. `MapAdded` with the map's id, name and grid whenever someone uploads a
    map the room didn't hold
17. `MapDeleted` with the map's id whenever someone deletes it, with
    `DeleteMap`, after a `SceneDeleted` for each of its scenes
18. `Pull` with map coordinates and scale whenever another player pulls
    everyone (`Pull here`) or pulls that player directly from `PartyPill`
19. `SceneCollectionsChanged` with the scene's id and normalized collection tags
    whenever someone updates a scene's collections with `SetSceneCollections`,
    to every connection including theirs
20. `MapCollectionsChanged` with the map's id and normalized collection tags
    whenever someone updates a map's collections with `SetMapCollections`, to
    every connection including theirs
21. `TokensHiddenChanged` with the scene's id, the updated placement ids, and
    the `hidden` flag whenever someone hides or shows placed tokens with
    `SetTokensHidden`, to every connection including theirs
22. `FogStrokeAdded`, `FogStrokeRemoved`, and `FogReset` with the scene's id
    and updated fog stroke or base `fog_filled` / `strokes` state whenever
    someone paints, undoes, or resets fog with `AddFogStroke`,
    `RemoveFogStroke`, or `ResetFog`, to every connection including theirs
23. `BorderAdded`, `BorderChanged`, and `BorderDeleted` whenever someone
    creates, updates, or deletes a reusable token border with `CreateBorder`,
    `UpdateBorder`, or `DeleteBorder`, to every connection including theirs

The client sends `Join` with its name and a per-tab `session_id` once a name
is chosen, and again on every new connection. The server answers with a fresh
`Snapshot` that lists it. If a connection closes and does not reconnect with the
same `session_id` within 1 second, the server drops the player and broadcasts
`PlayerLeft`.

The client also sends `Ripple` with map (or centered void) coordinates when the
user double-clicks ([decision](decisions/2026-12-18-look-here-ripple-revised.md)). The
server ignores non-finite coordinates and broadcasts the `Ripple` to every other
connection without storing it.

The client sends `Pull` with map coordinates, a positive finite `scale`, and an
optional `target_player_id` when pulling a player from `PartyPill`. The server ignores invalid numbers and
transiently routes `Pull` either to every other connection (when
`target_player_id` is unset) or only to the named connected player's
connection. On receipt, `MapCanvas` smoothly flies the camera (zoom out, pan,
zoom in) to center on the target and cancels the flight if the user pans or
zooms manually.

The client sends `SetGrid` with a map id, an optional `scene_id`, and the
whole grid (transform, show flag, distance per square, and unit)—or omits
`grid` with `scene_id` set to clear a scene's override and revert to its map's
grid. Editing a map updates the shared map default for scenes without an
override; editing a scene sets or updates only that scene's override. The
server ignores it unless it holds the map or scene, and—when a grid is
provided—the transform is 9 finite numbers with a non-zero determinant (empty
means identity), the distance is a finite number above 0 and the unit is at
most 16 characters.

The client sends `CreateScene` with an uploaded map's id, its grid (unset
keeps the map's own), whether to make it current, and a name for a new scene:
once the alignment dialog is confirmed, for a dropped map that already has a
scene, or with the map's name when a map is dragged from the Asset Rail onto
the canvas. The server ignores it unless it holds the map, the grid, if set,
is usable, and the name is at most 64 characters once trimmed.

The client sends `CreateToken` with an uploaded or client-baked token
image's `image_id`, a name, an optional filename-guessed `estimated_name`, its
footprint (width and height in squares), a `transform` from footprint points
to baked image pixels, collection tags, and optional non-destructive framing fields
(`source_image_id`, `source_transform`, `border_id`, `framing_edited`) for each
image dropped on the Asset Rail that has no token yet, once the sizing dialog is
confirmed; the token gets one `Variant` (carrying `image_id`, `transform`,
`source_image_id`, `source_transform`, `border_id`, and `framing_edited`), and
`StoredToken` preserves `estimated_name` alongside `name` and whether the name
was edited (`name_edited`). The server ignores it unless it holds the baked
`image_id` (and `source_image_id` when set), `image_id` is not already used as
a variant's `image_id` (or by any token when `source_image_id` is empty), the
name is at most 64 characters once trimmed, the width and height are finite
numbers above 0, and the transforms are usable as a grid's is.
Collection tags are trimmed, empty tags dropped, limited to 64 characters, and
case-insensitively deduplicated and sorted.

The client sends `AddVariants` with a token's id and, for each image dropped
on that token in the Asset Rail that has no token yet, a `NewVariant` with its
baked `image_id`, `transform`, and optional non-destructive framing fields
(`source_image_id`, `source_transform`, `border_id`, `framing_edited`), once
the sizing dialog is confirmed. The server ignores unknown tokens, and drops
entries `CreateToken` would refuse for their image or transform.

The client sends `RemoveVariant` with a token's id and a variant's id once
the removal is confirmed in the Asset Rail. The server ignores it unless the
token has that variant and another one.

The client sends `SizeToken` with a token's id, footprint and a `VariantFit`
for each of its variants (each carrying `transform`, and optionally a newly
baked `image_id`, `source_transform`, `border_id`, and `framing_edited`) once its
sizing dialog is confirmed from the Asset Rail. The server ignores unknown
tokens, unchanged sizes and fits, sizes `CreateToken` would refuse and messages
with any unusable fit, and fits for variants the token doesn't have.

The client sends `CreateBorder`, `UpdateBorder`, and `DeleteBorder` to manage
reusable `BorderAsset` frames (each holding a `name`, baked `image_id`,
cutout `mask_image_id`, baked `transform`, `source_image_id`,
`source_transform`, and `mask_mode` of `"flood"` or `"circle"`). The server
validates names, transforms, `mask_mode`, and that all referenced images are
held in the room's border image store, broadcasting `BorderAdded`,
`BorderChanged`, or `BorderDeleted` and dropping unreferenced border images
when borders are updated or deleted.

The client sends `SetTokenCollections` with token ids and collection tags to
replace those tokens' collections. The server normalizes the tags like
`CreateToken` and emits `TokenChanged` for each existing token whose
normalized collections changed.

The client sends `SetSceneCollections` with a scene's id and collection tags, or
`SetMapCollections` with a map's id and collection tags, to replace that
asset's collections. The server normalizes the tags like `CreateToken` and
emits `SceneCollectionsChanged` or `MapCollectionsChanged` when the normalized
collections changed.

The client sends `RenameToken` with a token's id and new name when a token is
renamed in the Asset Rail. The server cleans the name like `CreateToken`,
ignores unknown or unchanged names, marks `name_edited` in `StoredToken` while
preserving `estimated_name`, and emits `TokenChanged`.

The client sends `DeleteToken`, `DeleteScene` or `DeleteMap` with an id once a
deletion is confirmed in the Asset Rail. The server ignores ids it doesn't
hold.

The client sends `SetCurrentScene` with a scene's id when a scene is dragged
from the Asset Rail onto the canvas. The server ignores ids it doesn't hold.

The client sends `PlaceToken` with the current scene's id, a token's id, one
of its variants picked at random, where it was dropped in map pixels and a
random request id when a token is dragged from the Asset Rail onto the canvas;
the request id comes back in
`TokenPlaced`, so the client learns its placement's id to undo it by. To redo
a placement it sends `PlaceToken` with the removed placement's id to restore
([decision](decisions/2026-12-17-undo-placements.md)). The server ignores it
unless that scene is current, it holds the token and the token has the
variant, the coordinates are finite,
and an id to restore was given out before and no scene uses it.

The client sends `MoveTokens` with the current scene's id and each dragged
placement's id and new spot in map pixels on every pointer move while placed
tokens are dragged ([decision](decisions/2026-12-17-group-moves.md)). The
server ignores it unless that scene is current, and drops entries for
placements it doesn't hold or with coordinates that aren't finite. The dragging
client moves the tokens at once and ignores `TokensMoved` for them until the
drag ends.

The client sends `RemoveToken` with the current scene's id and a placement's
id when someone deletes it, or undoes placing it. The
server ignores it unless that scene is current and it holds the placement.

The client sends `SetTokensHidden` with the current scene's id, one or more
placement ids, and `hidden` to hide or show placed tokens. The server ignores
it unless that scene is current and updates only existing placements whose
`hidden` state changed, broadcasting `TokensHiddenChanged`.

The client sends `AddFogStroke` (`reveal`, map-space `radius`, polyline
`points`, `request_id`, and optional `restore_id`), `RemoveFogStroke`, or
`ResetFog` (`fog_filled`, optional `restore_strokes`) for the current scene's
fog of war. The server validates finite geometry and stroke ids, persists
`fog_filled` and `fog_strokes` on the scene, and broadcasts `FogStrokeAdded`,
`FogStrokeRemoved`, or `FogReset`.

Every message the server sends carries a room-wide `seq`: each change to the
room takes the next number, a `Snapshot` has the number of the last change it
includes, and `Hello` and `Ripple` have 0
([decision](decisions/2026-12-18-sequence-numbers.md)). The client ignores
numbered changes at or below the last it applied or got in a `Snapshot`, so
changes queued before a `Join`'s `Snapshot` aren't applied twice.

A client that falls behind gets a new `Snapshot`. The server resets a
per-connection idle timer (`WS_IDLE_TIMEOUT`, `15m` by default) on each valid
`ClientMessage` (including `Keepalive`), closing inactive connections with
`4000` / `"idle"`, and also applies `WS_CHAOS_DROP_INTERVAL` (`30m` by default)
with a normal close to exercise reconnect handling. On shutdown the server
closes every connection.

## Frontend

The frontend is built as a Next.js static export (`output: 'export'`,
`trailingSlash: true`) with two pages: the live-play table at
[`/`](../frontend/app/page.tsx) ([`RoomView`](../frontend/app/room/room-view.tsx))
and the standalone asset manager at [`/assets/`](../frontend/app/assets/page.tsx)
([`AssetManager`](../frontend/app/assets/asset-manager.tsx)), both rendered in the
browser only. UI is built from shadcn/ui components in
[`components/ui/`](../frontend/components/ui), styled with Tailwind
([decision](decisions/2026-12-12-ui-components.md)).

- [`room.ts`](../frontend/app/room/room.ts) (via
  [`transport.ts`](../frontend/app/room/transport.ts)) keeps a WebSocket open to the
  room, reconnecting with backoff (stopping without reconnecting on close code
  `4000` / `"idle"`, and sending `Keepalive` every `60s` only while
  `document.visibilityState === "visible"` and local input occurred within the
  last `5m`), joins with the player's name, sends
  ripples, grid changes, new scenes (from a map by its name, too), scene
  switches, new tokens, token, scene and map collection updates,
  placements of random variants and moves, removes tokens, hides or shows placed tokens, resizes and
  deletes tokens, scenes and maps, adds and removes variants, paints and resets
  fog of war, undoes and redoes this page's own token placements, moves,
  deletes, hidden toggles, fog strokes, and fog resets (forgetting token
  history once a token or variant in it is removed), and
  reports the scenes, maps (by name), tokens, the current map id and grid, the current
  scene's placed tokens and fog state, players, ripples and connection status
- [`RoomView`](../frontend/app/room/room-view.tsx) holds that connection, the
  browser's chosen local `View` (`"player"` or `"gm"`, with capability helpers
  in [`view.ts`](../frontend/app/room/view.ts), no server-enforced roles or
  mid-session HUD switcher), and lays out the map, the surfaces over it, and
  the name prompt. `G` shows or
  hides the grid on this page only, starting from the map's show flag and
  going back to it when the map or that flag changes
  ([decision](decisions/2026-12-18-local-grid-toggle.md)). `Ctrl`/`Cmd`+`Z` undoes this page's last token
  placement, move or delete and `Shift`+`Ctrl`/`Cmd`+`Z` redoes it, as the Tool Dock's buttons do
  ([decision](decisions/2026-12-17-undo.md)). It shows
  "Reconnecting…" while disconnected, a reload prompt when closed for
  inactivity, and if the server speaks a different
  protocol version it reloads the page once, then asks for a manual refresh
- [`undo.ts`](../frontend/app/room/undo.ts) holds the undo and redo stacks,
  one step per placement, drag or delete, each stopping at a token someone else has
  changed since
- [`NamePrompt`](../frontend/app/name/name-prompt.tsx) asks for a name on
  every visit, filled in from `localStorage`
  ([decision](decisions/2026-12-12-player-names.md)), alongside a `GM` checkbox
  that picks the browser's local `View` (`"player"` by default, saved in
  `localStorage` via [`view.ts`](../frontend/app/room/view.ts))
- [`AssetRail`](../frontend/app/rail/asset-rail.tsx), full height on the
  right over the map, lists the room's scenes by their map thumbnails, the current
  one outlined, then its maps, then its tokens by their first variant's thumbnail, with
  names in a tooltip. A Focus popover at the top lets each browser locally
  filter Tokens to All or In Scene, or filter Tokens, Scenes and Maps together by
  any collection, remembered in `localStorage` (`mavtt:rail-focus`) and falling
  back to All if a saved collection disappears ([`focus.ts`](../frontend/app/rail/focus.ts)).
  Each group sits under a heading that opens and closes
  it; Scenes and Maps start closed and Tokens open, each browser remembers
  them ([`sections.ts`](../frontend/app/rail/sections.ts)), Tokens opens in
  import mode, and empty groups have no heading. Scenes, maps and tokens can
  be dragged onto the map. Expanding it shows
  the names beside the thumbnails; it collapses again after a drag. While
  files are dragged in it expands to invite them (import mode); new images
  dropped on it open the sizing dialog and become tokens once it is
  confirmed, or variants of the token they were dropped on, fitted at its
  size, and the map leaves those drops alone. Expanded, each scene, map and
  token has edit and delete buttons: edit reopens the alignment or sizing
  dialog where it was left, for every variant of a token, and delete asks to
  confirm, saying how many placements a token has on how many scenes, or how
  many scenes go with a map. Expanded scenes, maps and tokens also have a
  Collections button that opens a `CollectionPicker` popover to add or remove
  collections immediately without fetching full-resolution images. A token with
  several variants also shows their count, which opens a flyout listing them;
  removing one asks to confirm the same way.
  A small header link opens `/assets/` in a new tab.
  [`assets.ts`](../frontend/app/rail/assets.ts) holds the scene, map and
  token drag types, kept apart from desktop file drops, names assets after
  their files, and guesses capitalized English token names from filenames;
  [`tokens.ts`](../frontend/app/rail/tokens.ts) uploads dropped images
- [`AssetManager`](../frontend/app/assets/asset-manager.tsx), served at
  `/assets/` ([decision](decisions/2026-12-26-asset-manager.md)), connects to
  `/api/ws` via [`useAssetSession`](../frontend/app/assets/use-asset-session.ts)
  without calling `Join` (no name prompt or Party Pill presence). It presents
  tokens, maps, scenes, and borders in a filterable photo-style gallery (`All`,
  `Tokens`, `Maps`, `Scenes`, `Borders`, `Untagged`, `Unused`, collection chips,
  sort, and search via [`search.ts`](../frontend/app/rail/search.ts)), supports
  non-blocking bulk map/token/border uploads (auto-fitting tokens at `1×1` and
  auto-baking with the MRU border when set via
  [`library.ts`](../frontend/app/assets/library.ts)), Google Photos-style
  click-to-inspect vs. checkbox/Shift-click multi-selection, bulk collection
  updates, bulk token resizing, bulk deletion, and per-item editing in
  [`AssetDetailDialog`](../frontend/app/assets/asset-detail-dialog.tsx),
  `AlignDialog`, `TokenDialog`, and `BorderDialog`, and shows reconnecting,
  inactivity reload, and protocol-mismatch banners
- [`TokenDialog`](../frontend/app/rail/token-dialog.tsx) steps through new
  token images (Next, Skip, Confirm on the last, Cancel aborts all; Next and
  Confirm wait for the preview to load): edit each token's guessed name, pick a
  size from ½×½ to 4×4 (1×1 by default), pick a reusable border from an
  unobtrusive MRU-default border picker (or open `BorderDialog` inline) with a
  live overhang preview that bakes framed tokens client-side
  ([decision](decisions/2026-12-26-token-borders.md)), pick or create collection
  tags shared across the dropped batch (pre-filled from the rail's active
  collection focus) using [`CollectionPicker`](../frontend/app/rail/collection-picker.tsx),
  and pan and zoom the image under a grid with the footprint outlined in the
  middle of the preview. New variants keep their token's size and omit the name
  and collection inputs. Editing a token steps through its variants, without
  Skip, starting from each one's unbaked `source_image_id`, `source_transform`,
  and `border_id` (falling back to `image_id` and `transform` when unframed),
  at one size for all, and lets you update its name and collections alongside
  size, border, and fit.
  [`token-size.ts`](../frontend/app/rail/token-size.ts) turns the preview's
  camera into the token's transform and holds the dialog's steps,
  independent of React
- [`BorderDialog`](../frontend/app/rail/border-dialog.tsx) aligns a border
  image to a unit square and defines its cutout mask (`flood` perimeter fill or
  `circle` fallback), tightly trimming `(visible border ∪ mask)` and preserving
  arbitrary overhangs via [`borders.ts`](../frontend/app/rail/borders.ts)
- [`file-drag.ts`](../frontend/app/drop/file-drag.ts) tells the map and the
  rail whether files are being dragged over the page
- [`PartyPill`](../frontend/app/party/party-pill.tsx), at the top of the
  Command Stack, shows how many players are here and lists them alphabetically in a
  flyout
- [`ToolDock`](../frontend/app/tools/tool-dock.tsx), below the Party Pill,
  picks what dragging the map does: Move (the default, also `Esc`) or Ruler.
  In `"gm"` view, a Fog button opens a flyout for `Cover all`, `Reveal all`, and
  the brush size slider.
  Below the tools, undo, dimmed when there's nothing to undo; hovering it
  peeks a redo flyout. Both name their shortcuts. Below undo, a Search button
  (`/` everywhere when not typing) opens
  [`AssetSearch`](../frontend/app/rail/asset-search.tsx) as a non-modal
  flyout beside the dock: it fuzzy-searches all tokens, scenes and maps by
  name, type and collections via
  [`search.ts`](../frontend/app/rail/search.ts) regardless of the Asset Rail's
  Focus, and lets you drag results directly onto the map while staying open
  across drops until `Esc` or clicking outside.
  [`tools.ts`](../frontend/app/tools/tools.ts) holds the chosen tool, and
  temporarily switches to the ruler while `R` is held or fog while `F`
  (reveal) or `Shift+F` (cover) is held in `"gm"` view (first-pressed wins).
- [`MapView`](../frontend/app/map/map-view.tsx) fetches the current map by id
  and uploads images dropped onto the page, named after their files, unless
  the Asset Rail took them. A map that already has a scene gets another one
  straight away; new ones open the alignment dialog, and become scenes on
  confirm. A scene dragged from the Asset Rail onto it becomes current; a map
  dragged onto it becomes a new current scene; a token dragged onto a shown
  map is placed where it lands. Dragging a placed
  token by its footprint moves it for everyone, with the rest of the
  selection if it's selected, showing only the mover a ruler from where it
  started; dragging elsewhere pans (`` ` `` resets the view). With
  the ruler, dragging measures instead, seen only on this page and gone on
  release. Clicking a token selects it alone, `Shift`+click adds or takes it
  away, `Shift`+dragging on empty map adds the tokens a rectangle touches,
  and clicking empty map clears; the selection is this page's alone, and
  outlined. `Delete` or `Backspace` removes the selected tokens for everyone.
  In `"player"` view, `hidden` tokens and tokens completely covered by fog are
  omitted from drawing and hit-testing, and fog renders opaque; in `"gm"` view,
  hidden tokens render faded, fog renders translucent, hovering or selecting a
  token shows an `Eye`/`EyeOff` overlay button (`V` also toggles selected
  tokens), and holding `F` (reveal) or `Shift+F` (cover) with `Q`/`A` for brush
  size (briefly previewing the ring outside fog mode) paints simplified
  polyline strokes into a `RenderTexture` fog mask
- [`AlignDialog`](../frontend/app/map/align-dialog.tsx) steps through new
  dropped maps (Next, Skip, Confirm on the last, Cancel aborts all), each
  previewed under a fixed screen-space grid to align against, always drawn
  since tokens are sized by it; Next and Confirm wait for the preview to
  load. Top right, the grid settings: show grid in play (default for everyone,
  unticked by default), preset square sizes (`5ft`, `10ft`), and custom
  numeric `distance` and `unit` inputs (up to 16 characters). Bottom
  left, make current is ticked on the first map (hidden when editing a
  scene or map, which starts from the scene's or map's current grid; when
  editing a scene that has an override, shows a `Reset to map grid` button),
  and on at most one
- [`align.ts`](../frontend/app/map/align.ts) turns the preview's camera into a
  grid transform and back, and holds the dialog's steps, independent of React;
  [`grid-overlay.ts`](../frontend/app/map/grid-overlay.ts) draws the dialogs'
  fixed grids in CSS
- [`api.ts`](../frontend/app/api.ts) builds every API and WebSocket URL,
  so their `/api` prefix is set in one place
- [`upload.ts`](../frontend/app/map/upload.ts) uploads images (maps here,
  tokens through `tokens.ts`), and fetches maps by id
- [`Notice`](../frontend/app/map/notice.tsx) shows short messages over the
  map, such as upload progress and errors
- [`MapCanvas`](../frontend/app/map/map-canvas.tsx), also used for the
  dialogs' previews, draws the map (or centered
  void when none is loaded), its grid when shown, placed tokens above the
  grid, active ripples, and the ruler with its length beside it, with PixiJS
  ([decision](decisions/2026-12-12-map-rendering.md)): drag to pan (or to
  drag what its owner grabs, such as a token), wheel or
  pinch to zoom toward the cursor, double-click to ripple, `0` to fit the map
  to the window
- [`camera.ts`](../frontend/app/map/camera.ts) holds the pan, zoom and
  screen/map coordinate maths, independent of PixiJS
- [`grid.ts`](../frontend/app/map/grid.ts) holds the grid's matrix maths,
  the one place it is combined with the camera (grid → map → screen), and
  which grid lines to draw, independent of PixiJS
- [`placed.ts`](../frontend/app/map/placed.ts) works out where a placed
  token is drawn, its footprint centred on its spot and sized by the map's
  grid, whether a point is on that footprint, its corners, and whether a
  rectangle touches it
- [`ruler.ts`](../frontend/app/map/ruler.ts) measures the ruler in grid
  space, so it follows the grid's angle and perspective without snapping to
  it, then scales by what a square measures
- [`ripple.ts`](../frontend/app/map/ripple.ts) holds the ripple animation
  frames and expiration logic, the light or dark style picked from the map's
  brightness under it, independent of PixiJS

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`. The backend stores its data in the
`mavtt-dev-data` volume: `make data-clean` deletes it, and `make clean`
deletes it with every other volume and build output.

Code for the protobuf schema in [`proto/`](../proto) is generated, never
committed: the backend's [`build.rs`](../backend/build.rs) generates Rust on
every build, and `npm run generate` (run before `dev`, `test`, `typecheck`
and `build`) generates TypeScript into `frontend/gen/`.

`make train` runs the [`ml/`](../ml/README.md) pipeline and promotes local
model bundles into `ml/out/promoted/`, which [compose.yaml](../compose.yaml)
mounts read-only at `/models` in `make dev`.
