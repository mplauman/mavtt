# Desktop image drops

Date: 2026-12-12
Status: Accepted

## Context

Images dragged in from the desktop become either a map or a token. Both are
dropped the same way, so the app needs to know which one the user means.

## Decision

**The drop target decides.** An image dropped on the token picker becomes a new
token asset. An image dropped anywhere else becomes a new scene, with the image
as its map.

## Alternatives considered

- **A modifier key** (e.g. hold Shift for a token). Rejected: hard to discover.
- **Asking on every drop.** Rejected: an extra step on every drop gets tedious.
- **Guessing from the image** (size, shape). Rejected: unpredictable, and a
  wrong guess has to be undone.

## Consequences

- The token picker is always a drop target, so it has to be visible, or easy
  to open, while dragging an image in.
- Dropping a token image in the wrong place creates a scene, which undo or
  deleting the scene has to cover.
