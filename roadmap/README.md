# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Delete selected tokens**
  - Outcome: `Delete` or `Backspace` removes the selected tokens for
    everyone, as one undo step; redo puts them all back
  - Work: undo steps covering several placements at once, on top of
    `RemoveToken` and restoring ids
  - Decisions: none open
- [x] **Move selected tokens**
  - Outcome: dragging any selected token moves them all together, for
    everyone, as one undo step
  - Work: grouped moves and their undo
  - Decisions: none open. One new message moves the whole group on each
    pointer move, so a big group can't overflow the room's change buffer;
    the ruler measures the token being dragged
- [x] **Edit and delete assets**
  - Outcome: scenes and tokens in the Asset Rail get edit and delete
    buttons. Edit reopens the alignment dialog for a scene's map, or the
    sizing dialog for a token. Delete asks to confirm first. Neither is
    undoable: the library sits outside play. Deleting the current scene
    leaves everyone with no scene
  - Work: messages to change a token's size and to delete scenes and tokens;
    the buttons and the confirmation
  - Decisions: none open. Deleting a token removes its placements from every
    scene, and the confirmation says how many there are on how many scenes.
    Deleting a scene deletes its map image too. Any scene's grid can be
    edited, not only the current one's; an edited token's size applies to
    its placements everywhere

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
- Finding things in the Asset Rail: search, type filters, collections (e.g.
  'beasts', 'dragons'), and token variants
  ([decision](../docs/decisions/2026-12-13-asset-library.md))
- Maps as assets in the Asset Rail alongside scenes (revisits "Maps are not
  assets" in [asset library](../docs/decisions/2026-12-13-asset-library.md)):
  dragging a map onto the canvas creates a new scene with it (e.g. reuse a
  gridded-square image to spin up fresh scenes to draw on)
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands

