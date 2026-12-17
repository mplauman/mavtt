# Placed tokens

Date: 2026-12-17
Status: Accepted

## Context

Tokens are dragged from the Asset Rail onto the map. Each placement needs a
position that everyone draws in the same spot, and the token should cover the
squares its [size](2026-12-17-token-size.md) says. The
[grid transform](2026-12-16-grid-transform.md) left open which space placed
things use.

## Decision

- **A placed token stores the middle of its footprint in map pixels**, not
  grid squares. Its size comes from the map's grid when it is drawn: the
  middle is taken into grid space, the footprint is centred on it there, and
  the token's own transform maps its image into the footprint
  ([`placed.ts`](../../frontend/app/map/placed.ts)).
- **Placements belong to their scene** and are sent with it in `Snapshot`.
  Each has a server-assigned id and refers to a token, so the same token can
  be placed many times.
- **`PlaceToken` names the scene it's for**, and the server ignores it unless
  that scene is still current. A drop that crosses a scene switch can't land
  on the new scene. The server also ignores unknown tokens and coordinates
  that aren't finite.
- **Tokens are drawn above the grid**, so grid lines never cross the art.
- **Placements under a perspective grid aren't drawn**: a sprite can't show
  them.

## Alternatives considered

- **Grid squares.** Snapping and moving by whole squares would be simpler,
  but realigning a map's grid would move every token off the art it was put
  on. Map pixels keep them in place.
- **Storing a size per placement.** It would drift apart from the token's
  size and the map's grid. Taking the size from the grid keeps one source.
- **Tokens below the grid.** It reads as tokens painted onto the map, but
  lines over the art make small tokens harder to see.

## Consequences

- Realigning a map's grid keeps tokens where they are and resizes them to
  the new squares.
- A map whose grid was never aligned (identity) has squares one map pixel
  wide, so its tokens are tiny. The alignment dialog always shows the grid
  for this reason.
- Placed tokens can't be moved or removed yet.
- Snapshots grow with every placement, like scenes and tokens.
