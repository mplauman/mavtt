# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Party Pill**
  - Outcome: a Party Pill in the top-left corner shows how many people are
    connected and opens a flyout listing them by the name each picked, as of
    when the page loaded
  - Work: the client sends its name to the server after connecting; the server
    tracks connections by a per-connection id (names can repeat) and includes
    them in the `Snapshot`; the frontend adds the Command Stack overlay holding
    only the Party Pill, with a `Popover` flyout. The Tool Dock waits for the
    first tool
  - Decisions: [Party Pill](../docs/decisions/2026-12-13-party-pill.md)
- [x] **Live presence**
  - Outcome: the Party Pill's list updates as people join and leave, without
    reloading
  - Work: join and leave messages broadcast over the WebSocket; the frontend
    applies them to the list
  - Decisions: [Live presence](../docs/decisions/2026-12-13-live-presence.md)
- [x] **"Look here" ripple**
  - Outcome: double-clicking the map shows a ripple at that spot for everyone
  - Work: ripple message over the WebSocket (map coordinates, so it lands in
    the same place at any pan/zoom); ripple animation on the canvas
  - Decisions: [Look here ripple](../docs/decisions/2026-12-13-look-here-ripple.md)
- [ ] **Grid transform**
  - Outcome: every map carries a transform from grid space to map pixels, and
    everyone sees the same grid drawn from it
  - Work: a full 3×3 homogeneous matrix held in memory with its map (identity
    when none has been set), plus a show/hide grid flag, both sent in
    `Snapshot` and `SceneChanged`, with a client message to set them; the
    frontend has one place that combines the matrix with the camera (grid →
    map → screen) and draws grid lines from it when shown
  - Decisions: the transform lives with its map, so re-dropping the same
    image keeps it and a new image starts at identity; which convention
    future placed things (tokens, rulers) use is left until tokens
- [ ] **Many scenes in memory**
  - Outcome: the room holds several scenes in memory with one current, so a
    scene can exist without being shown; nothing visible changes yet
  - Work: scenes get their own ids, separate from their map's hash; the room
    keeps maps (with their transforms) and scenes apart, scenes referencing
    maps; `Snapshot` and the scene messages carry the current scene id
  - Decisions: whether `Snapshot` sends every scene or only the current one;
    whether re-dropping a map that already has a scene reuses it or starts a
    new one
- [ ] **Align a dropped map**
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
- [ ] **Grid units**
  - Outcome: each map's grid has a unit per square (e.g. 5 ft) that everyone
    sees, ready for measuring
  - Work: unit held with the map's transform and synced the same way
  - Decisions: where the unit is set, and its default

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Persistence: save scenes, maps and tokens on the server so they survive a
  restart; replaces the in-memory map. Encoded as binary protobuf
  ([decision](../docs/decisions/2026-12-13-serialization-format.md)); how it's
  laid out on the volume is undecided
- Able to upload maps and token images.
- Switch scenes by dragging one from the Asset Rail onto the canvas
  ([asset library](../docs/decisions/2026-12-13-asset-library.md))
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
- Rulers to be able to measure distances
- Drag-and-drop tokens around on the map
- Size tracked with tokens (for measurements)
- Asset library in the Asset Rail: tokens and scenes, search, type filters,
  collections (e.g. 'beasts', 'dragons'), variants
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
- Select (rectangle, lasso), move (ruler, no ruler), measure, pointer
  - If we keep this list small enough we won't need sub-menues
- Drag and drop from desktop: image -> new scene (creates a map, too)
  - Dropping an image more or less anywhere creates a new scene with that
    image as its map (vs. "Drop a map" milestone, where a drop just replaces
    the one in-memory map)
  - Dropping an image on the Asset Rail creates a new token asset instead
    ([drop target decides](../docs/decisions/2026-12-12-desktop-image-drops.md))
- Drag tokens from the Asset Rail onto the map
- Re-dropping the map that's already showing does nothing today. Once scenes
  carry tokens: should it start a fresh, empty scene instead? That needs scene
  ids separate from the map's hash. Probably a non-issue; defer
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands

