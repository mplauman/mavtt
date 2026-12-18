# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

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
- [x] **Token variants**
  - Outcome: a token holds one or more images. Dropping images onto a token
    in the Asset Rail adds them as variants, and dragging the token onto the
    map places a random one. Variants can be removed
  - Work: a token's single image becomes a list of variants, and each
    placement names its variant; the drop target, the sizing dialog taking
    several images, and a way to see and remove a token's variants
  - Decisions: variants are alternate art for variety, not states, and
    share the token's size and details
    ([asset library](../docs/decisions/2026-12-13-asset-library.md)). Each
    has its own fit: images dropped on a token open the sizing dialog with
    its size fixed, all at once for several images. Removing a variant asks
    first and removes its placements, as deleting a token does; swapping in
    another variant instead can come later
- [ ] **Persistence**
  - Outcome: scenes, maps and tokens survive a restart. `make data-clean`
    deletes the data; `make clean` deletes everything built or stored, as
    the make convention goes
  - Work: storing room state and images on the volume and loading them at
    startup; versioned data with a migration path; the make targets
  - Decisions: how data is laid out on the volume. Maps outlive their
    scenes: deleting a scene keeps its map image, for new scenes or as
    training data, which replaces part of
    [asset editing](../docs/decisions/2026-12-18-asset-editing.md)

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Pull / focus: move other players' view to a spot on the map, for players who
  lose track of where things are. Like the "look here" ripple, but it moves
  the map instead of just marking a spot
- Finding things in the Asset Rail: search, type filters, collections (e.g.
  'beasts', 'dragons')
  ([decision](../docs/decisions/2026-12-13-asset-library.md))
  - Images dropped onto a collection open the sizing dialog for new tokens,
    with the hovered or open collection already picked
- A pop-out asset manager for upkeep the Asset Rail shouldn't carry: bulk
  editing, detailed variant and metadata editing, cleanup. The rail only
  needs entry points into it
- Maps as assets in the Asset Rail alongside scenes (revisits "Maps are not
  assets" in [asset library](../docs/decisions/2026-12-13-asset-library.md)):
  dragging a map onto the canvas creates a new scene with it (e.g. reuse a
  gridded-square image to spin up fresh scenes to draw on). The grid stays
  on the map; a scene could later get an optional grid that overrides it
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands

