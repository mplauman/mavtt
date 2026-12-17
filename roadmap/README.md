# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Ruler**
  - Outcome: drag to measure a straight-line distance in the current map's
    units. The ruler is local: nobody else sees it. No snapping, so it works
    the same on maps with and without a grid
  - Work: the Tool Dock, starting with ruler mode for newcomers to discover;
    holding `r` measures too, for keyboard users
  - Decisions: none open
- [x] **Undo token moves**
  - Outcome: undo takes back your last token move, and redo puts it back,
    for everyone; undo stops at a token someone else has moved since
  - Work: undo and redo stacks in the client, one step per drag, cleared on
    scene changes; `Ctrl`/`Cmd`+`Z` and `Shift`+`Ctrl`/`Cmd`+`Z`
  - Decisions: [Undo](../docs/decisions/2026-12-17-undo.md)
- [x] **Undo token placements**
  - Outcome: undo takes back your last placement too, removing the token for
    everyone, and redo puts it back
  - Work: removing placed tokens; telling the placing client its placement's
    id; restoring a placement with its old id on redo
  - Decisions: [Undo placements](../docs/decisions/2026-12-17-undo-placements.md)
- [ ] **Measure token moves**
  - Outcome: dragging a placed token always shows a ruler from where it
    started to where it is, so you see how far it moved. No separate
    measuring move mode; moves still don't snap, and the ruler is easy to
    ignore
  - Work: the ruler drawn during token drags, from the token's starting spot,
    reusing the ruler's measuring
  - Decisions: whether other players see the ruler while someone moves a
    token, or only the mover does
- [ ] **Select tokens**
  - Outcome: click a placed token to select it, and add or take away more to
    select several. The selection is yours alone, like the ruler, and isn't
    an undo step; it clears on scene changes
  - Work: drawing the selection; telling a click that selects from a drag
    that moves or pans
  - Decisions: the gestures, e.g. `Shift`+click to add, a rectangle in a
    select tool from the Tool Dock, clicking empty map to clear
- [ ] **Delete selected tokens**
  - Outcome: `Delete` or `Backspace` removes the selected tokens for
    everyone, as one undo step; redo puts them all back
  - Work: undo steps covering several placements at once, on top of
    `RemoveToken` and restoring ids
  - Decisions: none open
- [ ] **Move selected tokens**
  - Outcome: dragging any selected token moves them all together, for
    everyone, as one undo step
  - Work: grouped moves and their undo
  - Decisions: one `MoveToken` per token per pointer move, or a message
    moving several at once (a big group could overflow the room's change
    buffer); how it fits with measuring token moves
- [ ] **Edit and delete assets**
  - Outcome: scenes and tokens in the Asset Rail get edit and delete
    buttons. Edit reopens the alignment dialog for a scene's map, or the
    sizing dialog for a token. Delete asks to confirm first. Neither is
    undoable: the library sits outside play. Deleting the current scene
    leaves everyone with no scene
  - Work: messages to change a token's size and to delete scenes and tokens;
    the buttons and the confirmation
  - Decisions: what deleting a token does to its placements on scenes (e.g.
    counting where it's used, and showing that in the confirmation or
    refusing until it's unused); whether a scene's map is deleted with it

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
  scene uses, especially once maps persist. Waits while everything is in
  memory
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

