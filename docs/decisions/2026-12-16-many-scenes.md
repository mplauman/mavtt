# Many scenes in memory

Date: 2026-12-16
Status: Superseded by [many scenes in memory (revised)](2026-12-17-many-scenes-revised.md)

## Context

The room is heading for a library of scenes to switch between, while only one
is shown at a time. Until now a scene was just "the current map", named by the
map's hash, so a scene couldn't exist without being shown, and a map's grid was
lost as soon as another map replaced it.

## Decision

- **Scenes have their own ids**, assigned by the server: `uint64`, counting up
  from 1 within the room (0 means none on the wire), like player ids. They are
  separate from map ids; a scene refers to its map.
- **The room keeps maps and scenes apart.** Maps are held by id with what
  belongs to them (the [grid](2026-12-16-grid-transform.md)); scenes refer to
  maps. One scene is current.
- **`Snapshot` and `SceneChanged` carry only the current scene**, with its id.
  Clients learn of other scenes once there is something to show them in.
- **Dropping a map that already has a scene makes that scene current again**
  instead of making another one, so there is at most one scene per map for now.
- **Every map the room holds is served** at `/api/map/<id>`, not just the
  current one.

## Alternatives considered

- **Random ids** (e.g. 128-bit). Need no counter, but are longer on the wire
  and in URLs, and nothing yet makes ids from more than one place.
- **Sending every scene in `Snapshot`.** Nothing shows them yet, and with
  tokens they would make every snapshot grow with the whole library.

## Consequences

- Everything is still in memory: maps and scenes pile up until restart, with
  no way to remove them. Persistence will need to keep the scene counter so
  ids aren't reused.
- Several scenes on one map need a way to make a scene other than dropping
  its map.
