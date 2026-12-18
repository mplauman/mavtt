# Grid transform

Date: 2026-12-16
Status: Superseded by [Asset editing](2026-12-18-asset-editing.md)

## Context

Maps often have a grid printed on them, at any size, offset and sometimes
angle. Measuring, snapping and a drawn grid all need to know where that grid
is, and everyone in the room has to agree on it. Some maps have no grid at all
and need one drawn.

## Decision

- **Each map carries a full 3×3 homogeneous transform** from grid space to map
  pixels: row-major, applied as `(x', y', w') = M · (x, y, 1)`. Grid space has
  one unit per square, with lines at whole numbers. A full matrix covers scale,
  offset, rotation, skew and perspective without changing the wire format
  later.
- **A show/hide flag sits beside it.** Both are shared room state, like the
  map itself: hiding the grid hides it for everyone.
- **So does a scale: a distance per square and a free-text unit** (e.g. 5
  "ft"), defaulting to 5 ft. Keeping the unit as text lets any scale work,
  such as 10 "leagues" on an overland map; the frontend offers a short list
  of presets, chosen in the alignment dialog. The server ignores a distance
  that isn't a finite number above 0, or a unit over 16 characters.
- **The grid belongs to its map, not the scene.** Dropping the current map
  again keeps its grid; a new map starts with the grid it is given when its
  scene is made (`CreateScene`), or at identity, hidden.
- **Clients set the whole grid with `SetGrid`, naming the map.** The server
  ignores it unless that is the current map, so a change aimed at a map that
  was just replaced can't land on the new one. It also ignores transforms that
  aren't 9 finite numbers with a non-zero determinant.
- **The server echoes `GridChanged` to everyone, the sender included**, and
  clients only show a grid change once it comes back. Unlike a ripple, the
  grid is state, and one path for every client keeps them in step.
- **The frontend combines the transform with the camera in one place**
  ([`grid.ts`](../../frontend/app/map/grid.ts)): grid → map → screen. Lines are
  drawn in screen space, 1 px at any zoom, and fade out as squares shrink
  below 16 px on screen, disappearing below 6 px.
- **No `PROTOCOL_VERSION_CURRENT` bump.** Older clients ignore the new fields
  and messages.

## Alternatives considered

- **A fixed list of units on the wire.** Lets measurements convert between
  units, but rules out whatever scale a group invents.
- **Square size and offset only.** Simpler, but can't follow a rotated or
  photographed grid, and growing it later would change the wire format.
- **Applying grid changes locally before the echo.** Saves a round trip, but
  needs reconciling when the server ignores or reorders a change, for a toggle
  that is rarely pressed.

## Consequences

- With only one map in memory, replacing it loses its grid; dropping it again
  later starts at identity. Keeping maps apart is the next milestone's job.
- Where the visible part of a map crosses a perspective transform's horizon,
  no grid is drawn.
- The only way to set the grid in the UI is the `G` key toggling it; setting
  the transform waits for the alignment dialog. At identity a square is one
  map pixel, so the grid only shows when zoomed in closely.
- Which space future placed things (tokens, rulers) use is left until tokens.
