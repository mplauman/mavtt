# Asset library

Date: 2026-12-13
Status: Accepted (Refined)

## Context

While running a game, nearly everything done outside the map is finding a
token and dragging it onto the scene, or switching scenes. The library grows
over many sessions, so finding things has to stay quick as it does.

The [UI layout](2026-12-13-ui-layout.md) puts a token library in a rail on the
right edge. Scenes need a home too.

## Decision

- **One asset library for tokens and scenes**, in the rail on the right. The
  rail is called the **Asset Rail**; it is the surface the UI layout decision
  calls the Token Rail.
- **Maps are not assets.** A scene has a map, but users only see scenes, shown
  with their map as the thumbnail. Internally, maps and scenes stay separate.
- **Drag an asset onto the canvas to use it.** What happens depends on the
  asset:
  - a token is placed on the active scene, where it is dropped
  - a scene becomes the active scene, for everyone
- **Dragging is the only way to switch scenes.**
- **Finding assets:**
  - search, opened with `/`
  - filters by type: tokens, scenes
  - **collections**: one level deep, each one a tag on assets shown as a place
    to browse. An asset can be in many collections, and a collection can hold
    both tokens and scenes (e.g. "Session 4" with that night's scenes and
    monsters)
  - built-in collections that fill themselves: *In Scene* and *Recent*
- **Variants:** a token can have several images, alternate art that gives
  the map some variety (e.g. several different goblins). They are not
  states such as injured or disguised. Variants are not collections; they
  are one token with several faces, and share its size and other details. Something with different details (e.g. a
  goblin boss next to a goblin) is a separate token.
- **Images dropped from the desktop** follow the
  [drop target](2026-12-12-desktop-image-drops.md): on the canvas, a new scene;
  on the Asset Rail, a new token; on a token, a new variant of it; on a
  collection, a new token in that collection.

## Alternatives considered

- **Folders.** Rejected: each asset lives in one place, so it has to be filed,
  and found again by remembering where.
- **Nested collections.** Rejected for now: broad and shallow is easier to
  browse than narrow and deep.
- **Separate libraries for maps and tokens.** Rejected: having maps and scenes
  as two things to manage is confusing when every map belongs to a scene.
- **Tags without collections.** Rejected: good for search, but there's nothing
  to browse.

## Consequences

- Switching scenes by accident affects everyone. Dragging the previous scene
  back from the Asset Rail puts it right, so scene switches aren't
  [undoable](2026-12-17-undo.md).
- Tokens persist their collection tags as normalized strings (trimmed,
  non-empty, up to 64 characters, case-insensitively deduplicated and sorted);
  scenes and maps can reuse the same field later.
- How tags are added and removed, and whether an image dropped into an open
  collection gets its tag, are left until the library is built.
