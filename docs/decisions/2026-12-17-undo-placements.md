# Undo placements

Date: 2026-12-17
Status: Accepted

## Context

[Undo](2026-12-17-undo.md) started with token moves. Placing a token is the
next change to undo, which its consequences left open: undoing a placement
needs a way to remove it, the placing client needs to learn the placement's
id, and redoing must not break older steps that name that id.

## Decision

- **`RemoveToken` takes a placed token off its scene**, broadcast to everyone
  as `TokenRemoved`. The token stays in the library. For now only undo sends
  it; removing tokens by hand is its own feature.
- **Redo puts a placement back with the id it had.** `PlaceToken` may name a
  removed placement's id to restore (`restore_id`). The server reuses it only
  if it gave that id out before and no scene uses it, so ids stay unique and
  older undo steps, such as moves of that token, keep working.
- **`PlaceToken` carries a random request id**, which `TokenPlaced` echoes to
  everyone. The placing client recognises its own placement by it, and only
  then records the step. Everyone still gets one message in one order.
- **Undo and redo of placements apply at once** on the client that makes
  them, like moves; the server's echo changes nothing.
- **`PROTOCOL_VERSION_CURRENT` goes up**: an old page would ignore
  `TokenRemoved` and keep showing removed tokens.

## Alternatives considered

- **A fresh id on redo, remapped in the client.** Keeps the server simpler,
  but until the new id arrives, older steps can't name the token, and undo
  pressed in that gap fails.
- **A fresh id on redo, dropping older steps** that named the old one. Simplest,
  but redoing a placement would lose the moves made after it.
- **Replying to the placing connection alone** with its placement's id. Every
  other change reaches everyone in one order through the same broadcast; a
  separate reply could overtake changes queued before it.
- **Hiding instead of removing.** Keeps ids trivially, but leaves hidden
  placements in every snapshot forever.

## Consequences

- Undo pressed before the server has announced the placement skips it: the
  step is only recorded once the request id comes back.
- A placement put back is drawn on top of the others, not where it was in the
  stacking order.
- Request ids are random 64-bit numbers; two clients picking the same one at
  once is unlikely enough to ignore.
