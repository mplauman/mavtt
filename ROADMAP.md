# Roadmap

Documents where this project is going. See [docs](docs/README.md) for its
current state.

## Instructions

- Mark finished [milestones](#milestones) done (`[x]`) and keep the three most
  recent as examples; delete older ones
- **Never** triage the [inbox](#inbox) unless asked
  - Work with a human during this step to be sure the goals are clear
  - Keep milestones as small, demonstrable improvements
  - Remove inbox items that have been integrated into milestones

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders.

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Persistence: save scenes, maps and tokens on the server so they survive a
  restart; replaces the in-memory map. Encoded as binary protobuf
  ([decision](docs/decisions/2026-12-13-serialization-format.md)); how it's
  laid out on the volume is undecided
- Able to upload maps and token images.
- Switch scenes by dragging one from the Asset Rail onto the canvas
  ([asset library](docs/decisions/2026-12-13-asset-library.md))
- Pull / focus: move other players' view to a spot on the map, for players who
  lose track of where things are. Like the "look here" ripple, but it moves
  the map instead of just marking a spot
- Rulers to be able to measure distances
- Drag-and-drop tokens around on the map
- Size tracked with tokens (for measurements)
- Asset library in the Asset Rail: tokens and scenes, search, type filters,
  collections (e.g. 'beasts', 'dragons'), variants
  ([decision](docs/decisions/2026-12-13-asset-library.md))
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
    ([drop target decides](docs/decisions/2026-12-12-desktop-image-drops.md))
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

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Drop a map and look around**
  - Outcome: dropping an image from the desktop onto the page shows it on a
    canvas that can be panned and zoomed smoothly; reloading, or opening the
    page in another browser, shows the same image
  - Work: backend accepts an image upload and serves the current one, held in
    memory (a new drop replaces it; lost on restart); frontend canvas renders
    the image with drag-to-pan, wheel/pinch zoom toward the cursor, and a key
    to reset the view
  - Decisions: [map rendering](docs/decisions/2026-12-12-map-rendering.md),
    [map upload](docs/decisions/2026-12-12-map-upload.md)
- [x] **Live map sync**
  - Outcome: when anyone drops a new map, every connected browser shows it
    without reloading
  - Work: backend WebSocket that broadcasts map changes; frontend connects,
    swaps the image on change, and reconnects if the connection is lost
  - Decisions: [WebSocket protocol](docs/decisions/2026-12-12-websocket-protocol.md),
    [map upload (revised)](docs/decisions/2026-12-12-map-upload-revised.md)
- [x] **Pick a name**
  - Outcome: every visit opens with a prompt for your name, filled in with the
    one you used last time
  - Work: shadcn/ui and Tailwind set up as the UI toolkit; name dialog that
    saves to `localStorage`
  - Decisions: [UI components](docs/decisions/2026-12-12-ui-components.md),
    [player names](docs/decisions/2026-12-12-player-names.md)
- [ ] **Party Pill**
  - Outcome: a Party Pill in the top-left corner opens a flyout listing
    everyone connected when the page loaded, by the name each picked
  - Work: the client sends its name to the server after connecting; the server
    tracks connections by a per-connection id (names can repeat) and includes
    them in the `Snapshot`; the frontend adds the Command Stack overlay holding
    only the Party Pill, with a `Popover` flyout. The Tool Dock waits for the
    first tool
  - Decisions: how the name is sent (a message after `Hello`, or a query
    parameter on `/api/ws`); whether the collapsed Pill shows a count
- [ ] **Live presence**
  - Outcome: the Party Pill's list updates as people join and leave, without
    reloading
  - Work: join and leave messages broadcast over the WebSocket; the frontend
    applies them to the list
  - Decisions: whether a short disconnect (laptop sleep, reconnect) shows as
    leaving and rejoining
- [ ] **"Look here" ripple**
  - Outcome: double-clicking the map shows a ripple at that spot for everyone
  - Work: ripple message over the WebSocket (map coordinates, so it lands in
    the same place at any pan/zoom); ripple animation on the canvas
  - Decisions: whether ripples need telling apart by person at all (voice chat
    usually makes it clear who's pointing); if so, how
- [ ] **Map grid**
  - Outcome: the map shows a grid whose size and unit per square (e.g. 5 ft)
    can be set, and everyone sees the same grid
  - Work: grid settings held in memory with the map and synced over the
    WebSocket; grid drawn on the canvas; a small settings control
  - Decisions: how the grid is defined (rows/columns, or cell size in pixels
    plus offset to line up with a grid baked into the map image); whether a
    new map keeps or resets the grid
