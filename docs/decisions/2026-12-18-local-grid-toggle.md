# Local grid toggle

Date: 2026-12-18
Status: Accepted

## Context

A map's grid had one show/hide flag, shared by the room
([grid transform](2026-12-16-grid-transform.md)): pressing `G` hid the grid
for everyone. Whether to see the grid is a personal preference. One player
wants it to count squares, another finds it clutters the art, and one
player's `G` shouldn't change everyone else's screen.

## Decision

- **A map's show flag is its default.** It is still set in the alignment
  dialog ("Show grid in play") and shared like the rest of the grid, so
  everyone starts from the same view.
- **`G` shows or hides the grid on this page only.** It sends nothing, and
  nobody else sees the change.
- **The choice lasts until the map's default changes or the map does.** A
  change to the map's show flag, or switching to another map (even back to
  the same one), puts the page back on the map's default. Other grid changes,
  such as realignment, keep the choice.

## Alternatives considered

- **Keeping `G` shared.** It's handy for a GM to show everyone the grid, but
  the map's default already does that, and a shared toggle takes the choice
  away from everyone else.
- **Remembering the choice per map**, or for every map. Returning to a scene
  would then not show what its default says, which is harder to predict.
- **Storing the choice in `localStorage`.** Not needed yet: reloading
  returns to each map's default.

## Consequences

- `SetGrid` now comes only from editing a scene.
- A GM can't hide the grid for a player who has turned it on, short of
  changing the map's default, which resets everyone.
