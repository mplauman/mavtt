# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Many scenes in memory**
  - Outcome: the room holds several scenes in memory with one current, so a
    scene can exist without being shown; nothing visible changes yet
  - Work: scenes get their own ids, separate from their map's hash; the room
    keeps maps (with their transforms) and scenes apart, scenes referencing
    maps; `Snapshot` and the scene messages carry the current scene id
  - Decisions: [Many scenes in memory](../docs/decisions/2026-12-16-many-scenes.md)
- [x] **Align a dropped map**
  - Outcome: dropping one or more new maps opens a modal alignment dialog
    with a preview of each image under a fixed-size grid (in screen pixels);
    the user pans and zooms the preview as usual to line it up. Per map, a
    show grid checkbox covers maps with no grid in the image, and a make
    current checkbox (checked by default on the first map, and on at most
    one map in the drop) picks the scene everyone switches to. Nothing is
    shared until the dialog is confirmed, when the scenes are created and
    broadcast with their transforms; closing or cancelling changes nothing
  - Work: the alignment dialog; turning its pan and zoom into the map's
    transform; deferring scene changes until confirmation; multi-image drops
    step through each image with Next or Skip (leave that image out),
    confirming on the last, and cancelling anywhere aborts the whole drop
  - Decisions: none open
- [x] **Grid units**
  - Outcome: each map's grid has a unit per square (e.g. 5 ft) that everyone
    sees, ready for measuring
  - Work: unit held with the map's transform and synced the same way
  - Decisions: [Grid transform](../docs/decisions/2026-12-16-grid-transform.md)
    (a distance and free-text unit per square, 5 ft by default, picked from
    presets in the alignment dialog)
- [ ] **Scenes in the Asset Rail**
  - Outcome: a rail on the right edge, over the map, lists the room's scenes
    with their maps as thumbnails, showing the scene's name on hover; dragging
    one onto the canvas makes it current for everyone. Dragging the previous
    scene back is the undo
  - Work: the rail (collapsed and expanded, expanding never moves the map);
    scenes get a name (e.g. from the dropped file's name); `Snapshot` lists
    every scene and new scenes are broadcast; a message to make an existing
    scene current; internal drags kept apart from desktop file drops
  - Decisions: revisits [many scenes](../docs/decisions/2026-12-16-many-scenes.md)
    (`Snapshot` carried only the current scene)
- [ ] **Tokens in the Asset Rail**
  - Outcome: dropping one or more images on the rail adds them as tokens that
    everyone sees in their rail
  - Work: a token upload endpoint, separate from `PUT /api/map` so each
    response can suit its use; tokens held by the room and synced like scenes;
    every token is 1×1 square until sizing lands
  - Decisions: none open
- [ ] **Token sizing**
  - Outcome: dropping a new token opens a dialog, loosely like map alignment,
    that fits its image to the grid so it sits properly in its squares; the
    size belongs to the token
  - Work: the sizing dialog, fed by the upload response, starting at 1×1 and
    setting the footprint in squares (e.g. 2×2 for large creatures); size
    synced with the token
  - Decisions: none open
- [ ] **Place tokens**
  - Outcome: dragging a token from the rail onto the canvas places it on the
    current scene where it's dropped, for everyone
  - Work: placed tokens held by their scene and included when it's sent;
    drawn through the map's grid transform
  - Decisions: which space placed tokens use (left open by
    [grid transform](../docs/decisions/2026-12-16-grid-transform.md))
- [ ] **Move tokens**
  - Outcome: dragging a placed token moves it, and everyone sees it move
  - Work: telling token drags from panning; syncing moves
  - Decisions: whether moves stream during the drag or land on release
- [ ] **Ruler**
  - Outcome: drag to measure a straight-line distance in the current map's
    units. The ruler is local: nobody else sees it. No snapping, so it works
    the same on maps with and without a grid
  - Work: the Tool Dock, starting with ruler mode for newcomers to discover;
    holding `r` measures too, for keyboard users
  - Decisions: none open

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Removing maps: images are uploaded on drop, so cancelling the alignment
  dialog (or closing the page mid-dialog) leaves new maps on the server with
  no scene, in memory until restart. Needs deleting, or cleanup of maps no
  scene uses, especially once maps persist. Removing scenes (e.g. from the
  Asset Rail) too. Waits while everything is in memory
- Persistence: save scenes, maps and tokens on the server so they survive a
  restart; replaces the in-memory map. Encoded as binary protobuf
  ([decision](../docs/decisions/2026-12-13-serialization-format.md)); how it's
  laid out on the volume is undecided. Not wanted yet: starting from scratch
  on every restart keeps adding assets low-friction
- Pull / focus: move other players' view to a spot on the map, for players who
  lose track of where things are. Like the "look here" ripple, but it moves
  the map instead of just marking a spot
- Ephemeral breadcrumb trails: drag to stream a live, zoom-invariant
  dashed/marching-ants path with an arrowhead that burns down tail-to-head
  (~3.5 s) and ends with a pulse (stale unfinished streams expire after ~2 s)
  - Needs a gesture that doesn't fight left-drag panning (e.g.
    double-click-and-drag, or the `pointer` tool in the Tool Dock)
  - Stream over protobuf (`TrailStart`, `TrailPoint`, `TrailEnd`) gated by
    screen-space distance or time throttling (mind `CHANGE_BUFFER`), simplified
    with Ramer-Douglas-Peucker on release, drawn in PixiJS `Graphics`
- Off-screen edge indicators for ripples and trails: pin a shadcn/ui `Button`
  or `Badge` with a directional chevron to the viewport edge (tracking the
  latest point while a trail streams), and smoothly pan there on click
  - Open question: whether to show player colors/initials (would add colors to
    `Player` and the Party Pill) or keep one shared style
- Finding things in the Asset Rail: search, type filters, collections (e.g.
  'beasts', 'dragons'), and token variants
  ([decision](../docs/decisions/2026-12-13-asset-library.md))
- Maps as assets in the Asset Rail alongside scenes (revisits "Maps are not
  assets" in [asset library](../docs/decisions/2026-12-13-asset-library.md)):
  dragging a map onto the canvas creates a new scene with it (e.g. reuse a
  gridded-square image to spin up fresh scenes to draw on)
- Keyboard shortcuts so I can work it like a lot of TUIs (`/` opens asset
  search)
- undo/redo functionality
  - Likely tied to a scene; model scene edits as operations (move token, add
    token, set scale...) so undo and WebSocket sync share one mechanism
  - Undo only your own changes, or anyone's? (Per-user implies ops record an
    author; ties into picking a name)
  - What's undoable? Token moves/placement yes; switching scenes yes (it's a
    drag that affects everyone); camera pan/zoom probably not (local view
    state)
  - History lifetime: session only, or persisted with the scene?
- More Tool Dock tools after the ruler: select (rectangle, lasso), move
  (ruler, no ruler), pointer
  - If we keep this list small enough we won't need sub-menues
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands

