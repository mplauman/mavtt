# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Hidden placed tokens**
  - Outcome: placed tokens on a scene can be toggled `hidden` from an
    overlay hide/show icon (`Eye`/`EyeOff`) over the token in `"gm"` view (like
    the hover/focus actions on tiles in `AssetRail`); `"player"` view omits
    hidden tokens and ignores them for hit-testing, while `"gm"` view renders
    them faded
  - Work: add `bool hidden` to `PlacedToken` and `SetTokensHidden` /
    `TokensHiddenChanged` (bumping `PROTOCOL_VERSION_CURRENT`) in
    `proto/mavtt/v1/room.proto` (reused by `StoredScene` in `store.proto`);
    validate, persist, and broadcast in `backend/src/room.rs` and `ws.rs`;
    update `MapView`, `MapCanvas`, and `room.ts` so `"player"` view omits
    `hidden` tokens from `DrawnToken[]` and hit-testing/marquee selection,
    while `"gm"` view draws them faded and shows a screen-space `Eye`/`EyeOff`
    overlay `Button` on hover/selection (anchored via `mapToScreen` so it stays
    crisp at any zoom); add Rust + frontend tests and update
    `docs/architecture.md` and `docs/design-language.md`
  - Decisions: local honour-system hiding (scene state still sent to everyone);
    placed tokens drop visible by default (toggle hidden afterward or place
    under fog); show the `Eye`/`EyeOff` action on hover and/or selection
    (keeping a crisp HTML overlay button vs. PixiJS graphics, and handling
    small zoomed-out tokens); whether multi-selection or a hotkey (`H`) toggles
    all selected tokens, and whether `hidden` toggles belong in `undo.ts`
- [x] **Brush-based fog of war (strokes without baking)**
  - Outcome: in `"gm"` view, a `Fog` paintbrush tool in `ToolDock` lets you
    scribble and erase freehand fog around fine map details with live,
    low-latency sync across the room and per-stroke undo; `"player"` view
    renders fog opaque (and hides tokens under fog), while `"gm"` view renders
    fog translucent
  - Work: add `FogStroke` (`id`, `add` vs. `reveal`, map-space `radius`,
    simplified polyline points) and `fog_filled` base state to `Scene` /
    `StoredScene`, plus `AddFogStroke` / `FogStrokeAdded`, `RemoveFogStroke` /
    `FogStrokeRemoved`, and `ResetFog` / `FogReset` (for Cover all / Reveal all,
    bumping `PROTOCOL_VERSION_CURRENT`) in `proto/mavtt/v1/room.proto` and
    `store.proto`; implement server-assigned stroke IDs (`request_id` +
    `restore_id`, matching `PlaceToken`) and validation in `backend/src/room.rs`
    and `ws.rs`; add `fog` tool (`f`/`F` or modifier to invert add/reveal,
    `[`/`]` for brush size, `Popover` flyout for mode, size, and Cover all /
    Reveal all) in `frontend/app/tools/tools.ts` and `tool-dock.tsx`; render
    scene fog into a PixiJS `RenderTexture` mask in `MapCanvas` (sampling the
    mask to hide covered tokens in `"player"` view), simplify pointer-move paths,
    and wire `room.ts` + `undo.ts` for stroke undo/redo; add Rust + frontend
    tests and update `README.md`, `docs/architecture.md`, and
    `docs/design-language.md` (leaving periodic raster baking for high
    multi-session stroke counts in `roadmap/proposals/fog-of-war.md`)
  - Decisions: shared scene fog only (no per-player fog); strokes stored and
    synced directly without baking for now (clearing stroke history on Cover all
    / Reveal all); brush radius representation (map pixels vs. grid-relative
    units) and whether new scenes start clear or fully covered by default
- [x] **Dedicated asset manager (`/assets/`)**
  - Outcome: a separate photo-library page at `/assets/` (opened in a new tab
    from `AssetRail`) for bulk import and long-term upkeep outside live play,
    connecting to `/api/ws` without `Join`; supports type/status/collection
    filtering, search, non-blocking bulk uploads, Google Photos-style click vs.
    checkbox/Shift-click selection, bulk collection tagging, bulk token
    resizing, bulk deletion, and item detail/framing/grid editing
  - Work: enable `trailingSlash: true` in `frontend/next.config.ts`; add
    `/assets/` entry link in `frontend/app/rail/asset-rail.tsx`; build
    `frontend/app/assets/` (`page.tsx`, `client-assets.tsx`,
    `asset-manager.tsx`, `asset-detail-dialog.tsx`, `use-asset-session.ts`,
    `library.ts`); add unit, component, and backend static-routing tests;
    record decision in `docs/decisions/2026-12-26-asset-manager.md` and update
    `docs/architecture.md` and `docs/design-language.md`
  - Decisions: separate `/assets/` URL keeping `AssetRail` intact on `/`;
    photo-library gallery with Google Photos click-to-edit vs. selection mode;
    non-blocking bulk uploads (`1×1` auto-fit tokens, ML-estimated maps)

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Auto-alignment flywheel follow-ups:
  - Read-only training manifest HTTP API on `backend/` exporting stored maps
    (`grid`, `estimated_transform`, `grid_edited`, image hash) for `ml/`
  - `no_valid_grid` status in the alignment dialog and `StoredMap` for
    gridless negative examples, plus reconciling the `+0.5` line-center
    convention between `align.ts` and `ml/`
  - Automated scheduled retraining (`CronJob`), optional external model
    publishing, and non-axis-aligned / homography escalation for photographed
    physical maps
