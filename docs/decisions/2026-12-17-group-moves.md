# Group moves

Date: 2026-12-17
Status: Accepted

## Context

Several selected tokens can be dragged at once. [Token
moves](2026-12-17-token-moves.md) sent one `MoveToken` per token, so a group
would arrive as many messages, and others could see it come apart mid-drag.

## Decision

- **One message moves a group.** `MoveTokens` carries the current scene's id
  and a list of placements with their new spots; the server answers with one
  `TokensMoved` to every connection, including the mover's. A single token is
  a group of one, so there is only this path.
- **The server keeps what it can.** Entries for placements it doesn't hold, or
  with spots that aren't finite, are dropped; the rest still move. Nothing is
  sent when nothing is left.
- **Dragging a selected token drags the selection.** Dragging a token that
  isn't selected selects it alone first (or adds it, with `Shift`), and moves
  that. Every token keeps its offset from the pointer.
- **The ruler measures the dragged token**, from where it started.
- **A group move is one undo step.**

Everything else in [Token moves](2026-12-17-token-moves.md) holds: moves
stream while dragging, the dragging client holds its tokens against others'
moves until it drops them, tokens are grabbed by their footprint, and moves
aren't snapped.

## Alternatives considered

- **One message per token.** Simpler, but a big group would fill the room's
  change buffer many times faster, and its members could land in different
  frames for others.
- **Moving the group by an offset.** Smaller messages, but each client would
  need the same starting spots to agree on where tokens end.

## Consequences

- Older clients can't read `TokensMoved`, so the protocol version went up.
- A drag of many tokens sends larger messages, still one per pointer move.
