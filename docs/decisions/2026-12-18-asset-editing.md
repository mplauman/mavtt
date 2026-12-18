# Asset editing

Date: 2026-12-18
Status: Accepted

## Context

Scenes and tokens live in the Asset Rail. A map aligned badly, or a token
sized wrong, had no fix but restarting the room, and nothing could be thrown
away. The library sits outside play, so these changes aren't undo steps.

## Decision

- **Edit reopens the dialog that made the asset.** A scene reopens the
  alignment dialog for its map, starting from the map's grid; a token reopens
  the sizing dialog, starting from its size and fit. Neither renames.
- **Any scene's grid can be set**, not only the current one's. `SetGrid` still
  names the map; the server ignores it unless the map has a scene. This
  replaces the current-map-only rule in [Grid
  transform](2026-12-16-grid-transform.md); the rest of it holds.
- **`SizeToken` sets a token's footprint and fit**, checked as `CreateToken`'s
  are. Everyone gets `TokenChanged`, and the new size applies to the token's
  placements on every scene.
- **Deleting asks first, and can't be undone.** Deleting a token says how many
  placements it has on how many scenes.
- **`DeleteToken` removes the token, its image and its placements on every
  scene.** `DeleteScene` removes the scene and its map image. Everyone gets
  `TokenDeleted` or `SceneDeleted`; deleting the current scene leaves the room
  with no scene.
- **Clients forget undo steps for a deleted token**, since they could only
  restore placements of a token that no longer exists.

## Alternatives considered

- **Keeping images after their asset is deleted.** Dropping the same image
  again would be instant, but nothing could ever free the memory.
- **Refusing to delete a token that is placed.** Safer, but clearing a token
  off every scene first is tedious; the confirmation says what will go.
- **Making library edits undoable.** Undo is for play, and a deleted scene's
  image would have to be kept to come back.

## Consequences

- Older clients can't read the new messages, so the protocol version went up.
- Uploading a deleted image again starts over: a map needs a new scene, a
  token a new size.
- Placements on other scenes can change while nobody is looking at them.
