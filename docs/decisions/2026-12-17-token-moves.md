# Token moves

Date: 2026-12-17
Status: Superseded by [Group moves](2026-12-17-group-moves.md)

## Context

Placed tokens need to move. Dragging one should feel direct for the person
dragging, and the others should be able to follow what's happening at the
table. Two people may grab the same token at once.

## Decision

- **Moves stream while the token is dragged**, so everyone sees it move in
  real time, not only where it lands. The client sends `MoveToken` on every
  pointer move, which browsers already pace to the display's frame rate; there
  is no other throttling.
- **The server keeps each move** as the placement's new spot, and sends
  `TokenMoved` to every connection, including the mover's, in one order.
- **The dragging client moves the token at once**, and ignores `TokenMoved`
  for the token it holds until it drops it, so the token stays under the
  pointer. Its last move then comes back after any it overtook, so every
  client ends with the server's spot: when two people drag the same token, the
  last move to reach the server wins.
- **A token is grabbed by its footprint**, the squares it covers; dragging
  anywhere else pans the view. The topmost token is grabbed first. The grab
  keeps its offset from the token's middle, so the token doesn't jump to the
  pointer. Moves aren't snapped to the grid.
- **`MoveToken` names the scene**, like `PlaceToken`, so a drag that outlasts
  its scene can't move anything on the next.

## Alternatives considered

- **Moving only on release.** Fewer messages, but the others see tokens jump,
  and lose what was moved where.
- **Sending moves to everyone but the mover**, like ripples. The mover's own
  view could then disagree with everyone else's when two people drag the same
  token.
- **Grabbing by the drawn art.** Art often spills past its squares or has
  transparent padding; the footprint is what the token stands on.

## Consequences

- A drag sends tens of messages a second; a client that falls more than the
  room's change buffer behind gets a fresh snapshot instead.
- Others see moves as they arrive, without smoothing, so a slow connection
  shows a jerky drag.
- Placed tokens can't be grabbed under a perspective grid, where they aren't
  drawn.
