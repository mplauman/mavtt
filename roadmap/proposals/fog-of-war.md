The initial brush-based fog of war (strokes without baking) and local views
(`player` / `gm`, instead of server-side roles) moved into milestones in
[the roadmap](../README.md#milestones). Local `View` (`"player" | "gm"`) and
capability helpers (`canEditFog`, `canSeeHidden`) are now implemented in
[`view.ts`](../../frontend/app/room/view.ts), chosen in `NamePrompt` and saved
in `localStorage` with no server-enforced permissions or mid-session HUD
switcher. Per-player FOW was dropped because player identities are ephemeral
per-tab sessions without persistent accounts.

Remaining idea for long-running multi-session maps where stroke counts grow
too large to store and replay as vectors alone:

- Periodically flatten/bake older strokes into a slightly downsampled raster
  mask (not tied to each browser's local undo stack, which is invisible to the
  server and lost on reload)
- Represent the baked mask sparsely—either a uniform tile grid or a sparse
  quadtree whose interior nodes carry `PARTIAL`, `EXPLORED`, or `UNEXPLORED`
  flags so flat areas need no bitmap, and only edge regions hold pixel-level
  mask patches
- Keep WebSockets for live stroke updates and fetch baked mask patches via
  normal HTTP `GET` requests, coordinated with `Snapshot` and `seq` on
  reconnect
