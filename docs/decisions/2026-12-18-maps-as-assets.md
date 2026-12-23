# Maps as assets

Date: 2026-12-18
Status: Accepted (Refined)

## Context

Maps now outlive their scenes ([persistence](2026-12-18-persistence.md)), but
the [asset library](2026-12-13-asset-library.md) only showed scenes, so a map
whose scene was deleted could not be found again. A map is also worth reusing
on its own: a gridded square can start any number of fresh scenes. The Asset
Rail was growing long with scenes and tokens in one list, and most use is
dragging tokens.

## Decision

- **Maps are assets in the Asset Rail**, listed beside scenes. This replaces
  "Maps are not assets" in the [asset library](2026-12-13-asset-library.md);
  the rest of it holds.
- **The Asset Rail groups assets under collapsible headings**: Scenes, Maps,
  then Tokens. Scenes and Maps start collapsed and Tokens open. Each browser
  remembers which are open, as view state. Tokens opens while files are
  dragged in, so there is somewhere to drop them. A heading with nothing
  under it is left out.
- **Dragging a map onto the canvas makes a new scene** with it, named after
  the map, and makes it current for everyone.
- **Every `CreateScene` makes a new scene**, including for a dropped image
  whose map already has one, since a map with several scenes has no single
  one to switch to. This replaces "Dropping a map that already has a scene
  makes that scene current again" in
  [many scenes (revised)](2026-12-17-many-scenes-revised.md). A dropped map
  that already has a scene skips the alignment dialog, as before.
- **The grid lives on the map as a default, and scenes can override it.**
  Editing a map updates the shared map grid for scenes without an override,
  while editing a scene sets or clears only that scene's grid override
  (`StoredScene.grid`).
- **Maps have a name**, from the uploaded file's name, sent as
  `PUT /api/map?name=…` and trimmed to at most 64 characters, or empty. The
  first upload names the map; later uploads of the same image keep that name.
  Stored maps from before this got the name of their oldest scene, by
  migration.
- **Uploading a new map tells everyone** with `MapAdded`, and `Snapshot` lists
  every map with its name and grid. This replaces "Nobody else is told" in
  [map upload (revised)](2026-12-12-map-upload-revised.md); the upload still
  makes no scene.
- **Any map's grid can be set**, whether or not it has a scene. This replaces
  the has-a-scene rule for `SetGrid` in
  [asset editing](2026-12-18-asset-editing.md).
- **Maps can be edited and deleted from the Asset Rail**, as scenes and tokens
  can. Edit reopens the alignment dialog. `DeleteMap` asks first, saying how
  many scenes use the map, then removes the map, its image and every scene on
  it. Everyone gets `SceneDeleted` for each scene, then `MapDeleted`.

## Alternatives considered

- **Listing only maps without a scene.** A shorter list, but a map couldn't
  start a second scene.
- **Leaving maps unnamed.** Nothing to migrate, but every map would read
  "Untitled map", and so would every scene made from one.
- **Switching to the existing scene when a known map is dropped**, as before.
  That only works while a map has at most one scene.
- **Deleting maps by keeping scenes and dropping only the image.** The scenes
  would have nothing to show.

## Consequences

- Older clients can't read the new messages, so the protocol version went up,
  and the stored data version too.
- The volume no longer only grows: deleting a map deletes its image.
- Dropping the same image twice makes two scenes.
