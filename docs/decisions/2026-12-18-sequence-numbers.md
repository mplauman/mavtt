# Sequence numbers

Date: 2026-12-18
Status: Accepted

## Context

A client that reconnects or falls behind gets a whole new `Snapshot`. Resuming
from where it left off, joining from a cached snapshot, or knowing what has
been saved once [persistence](../../roadmap/README.md#inbox) arrives all need
a way to name a point in the room's history. Nothing uses one yet.

## Decision

- **`ServerMessage` carries a room-wide `seq`.** Each change to the room's
  state takes the next number, starting at 1, whoever it is sent to. It is
  given out as the change is [applied](2026-12-18-commands-and-events.md),
  under the same lock, so numbers follow the order changes were made.
- **A `Snapshot`'s `seq` is the last change it includes**, 0 for a room that
  has never changed.
- **Messages that change nothing are not numbered.** `Hello` and `Ripple`
  carry 0, so ripples never leave gaps in a room's history.
- **The protocol version stays the same.** Older clients ignore the field.

## Alternatives considered

- **A `seq` in each change message.** The same information, but spread across
  every message type instead of set in one place.
- **Numbering ripples too.** Simpler to describe, but a resume would have to
  skip numbers that stand for nothing.

## Consequences

- A connection doesn't see every number: changes sent to everyone but the
  sender (a join, say) are covered for the sender by the `Snapshot` it gets
  back.
- Numbers restart from 0 when the server does, as everything else in memory
  does.
