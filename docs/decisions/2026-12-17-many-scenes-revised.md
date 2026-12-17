# Many scenes in memory (revised)

Date: 2026-12-17
Status: Accepted

Replaces [many scenes in memory](2026-12-16-many-scenes.md), which sent
clients only the current scene because nothing showed the others yet. The
Asset Rail now lists them.

## Context

The room holds a library of scenes to switch between, while only one is shown
at a time. The [asset library](2026-12-13-asset-library.md) shows scenes in
the Asset Rail, by their maps, and switches scenes by dragging one onto the
canvas. Every client needs the whole list to show it, and a way to name a
scene other than by its map.

## Decision

- **Scenes have their own ids**, assigned by the server: `uint64`, counting up
  from 1 within the room (0 means none on the wire), like player ids. They are
  separate from map ids; a scene refers to its map.
- **The room keeps maps and scenes apart.** Maps are held by id with what
  belongs to them (the [grid](2026-12-16-grid-transform.md)); scenes refer to
  maps. One scene is current.
- **Scenes have a name**, given when the scene is made: free text, trimmed, at
  most 64 characters, possibly empty. The frontend names a dropped map's scene
  after its file.
- **Clients hold every scene.** `Snapshot` lists them all, each with its map's
  grid, plus the current scene's id. `SceneAdded` announces each new scene to
  everyone, `SceneChanged` carries only the id of the newly current scene, and
  `GridChanged` is sent for any map's grid, not just the current one's, so a
  client's copy stays whole.
- **`SetCurrentScene` switches everyone to an existing scene**, which is what
  dragging a scene from the Asset Rail onto the canvas sends.
- **Dropping a map that already has a scene makes that scene current again**
  instead of making another one, so there is at most one scene per map for now.
  The scene keeps its name.
- **Every map the room holds is served** at `/api/map/<id>`, not just the
  current one. The Asset Rail shows scenes with their map images as
  thumbnails.
- **The Asset Rail sits over the map**, settling the open question in the
  [UI layout](2026-12-13-ui-layout.md): collapsed or expanded, it never moves
  the map.

## Alternatives considered

- **Random ids** (e.g. 128-bit). Need no counter, but are longer on the wire
  and in URLs, and nothing yet makes ids from more than one place.
- **Sending only the current scene, and the list on request.** Keeps
  snapshots small, but the Asset Rail is always on screen, so every client
  would ask for the list straight away.
- **Keeping the full current scene in `SceneChanged`.** Clients already hold
  it from `Snapshot` or `SceneAdded`; sending it twice would give two copies to
  keep in step.
- **Server-made thumbnails.** Smaller to download, but need an image library
  on the server.

## Consequences

- Snapshots grow with the library, and will grow faster once scenes hold
  tokens. Fine while everything is in memory and the library is small;
  revisit if snapshots get slow.
- Thumbnails are the full map images, scaled down by the browser. A rail of
  many large maps downloads and decodes them all.
- Everything is still in memory: maps and scenes pile up until restart, with
  no way to remove them. Persistence will need to keep the scene counter so
  ids aren't reused.
- Several scenes on one map need a way to make a scene other than dropping
  its map.
- Names can't be changed yet.
