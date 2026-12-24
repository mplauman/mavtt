# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Scene-specific grids and custom scale units**
  - Outcome: each scene can override its map's grid (alignment, visibility,
    distance, and custom units like `10 '` or `1 m`) without affecting other
    scenes on the same map, and `AlignDialog` lets you enter any distance and
    unit alongside quick presets
  - Work: add `optional Grid grid` to `StoredScene` in `proto/mavtt/v1/store.proto`
    and scene-scoped grid updates (optional `scene_id` on `SetGrid` /
    `GridChanged` or `SetSceneGrid` + clear override, bumping
    `PROTOCOL_VERSION_CURRENT`) in `proto/mavtt/v1/room.proto`; update
    `backend/src/room.rs` and `ws.rs` to store, resolve, and broadcast scene
    grid overrides; add custom numeric `distance` + `unit` inputs (alongside
    `5ft`/`10ft` presets) and "Reset to map grid" when editing a scene override
    in `frontend/app/map/align.ts` and `align-dialog.tsx`; wire `AssetRail`
    and `RoomView`; add Rust + frontend tests and update
    `docs/architecture.md` and `docs/decisions/2026-12-18-maps-as-assets.md`
  - Decisions: editing a `Scene` in `AssetRail` sets/updates only that scene's
    override while editing a `Map` updates the shared map default for scenes
    without an override; reuse `Grid.distance` / `Grid.unit` already validated
    in `room.rs` and rendered by `ruler.ts`
- [x] **Collections on scenes and maps**
  - Outcome: scenes and maps support the same multi-tag `collections` as
    tokens, letting you tag them in `AssetRail` and filter/search across all
    assets in `FocusMenu` and `AssetSearch`
  - Work: add `repeated string collections` to `Scene`, `MapAsset`,
    `StoredScene`, and `StoredMap` (`proto/mavtt/v1/room.proto`, `store.proto`)
    and `SetSceneCollections` / `SetMapCollections` (bumping
    `PROTOCOL_VERSION_CURRENT`); reuse tag normalization in `backend/src/room.rs`
    and broadcast updates via `ws.rs`; extend `frontend/app/room/room.ts`,
    `focus.ts`, `search.ts`, and `AssetRail` (per-tile `Collections` `Popover`
    with `CollectionPicker` on expanded scene/map tiles, plus `FocusMenu`
    filtering scenes and maps alongside tokens); add Rust + frontend tests and
    update `docs/architecture.md` and
    `docs/decisions/2026-12-13-asset-library.md`
  - Decisions: reuse the exact token `CollectionPicker` and normalization rules
    (`<= 64` chars, case-insensitive deduplicated and sorted); collection
    focus filters scenes and maps alongside tokens
- [x] **Local views (`player` / `gm`)**
  - Outcome: each browser picks a local `View` (`"player"` or `"gm"`, modeled as
    an extensible enum/union rather than a boolean so future views like
    `"observer"` or `"trusted"` fit cleanly) via a `GM` checkbox in
    `NamePrompt` (unchecked / `"player"` by default, saved in `localStorage`
    alongside the name)—laying the groundwork for hidden tokens and fog of war
    without server-side roles, auth, or extra HUD chrome
  - Work: add `View` type, `localStorage` persistence, and capability helpers in
    `frontend/app/room/view.ts`; add a `GM` checkbox beside the name input in
    `frontend/app/name/name-prompt.tsx` and wire the selected `View` into
    `RoomView`; add frontend tests and update `README.md` (rewording the
    "Participant roles" non-goal to note local views without server-enforced
    permissions), `docs/architecture.md`, and `docs/design-language.md`
  - Decisions: local honour-system view only (no passwords or server-side
    permissions); `View` is an enum/union (`"player" | "gm"`), not a boolean;
    chosen via a `GM` checkbox in `NamePrompt` (default `"player"`, saved in
    `localStorage`, no mid-session HUD switcher)
- [ ] **Hidden placed tokens**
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
- [ ] **Brush-based fog of war (strokes without baking)**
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

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- A pop-out asset manager for upkeep the Asset Rail shouldn't carry: bulk
  editing, detailed variant and metadata editing, cleanup. The rail only
  needs entry points into it
- Auto-alignment flywheel follow-ups:
  - Read-only training manifest HTTP API on `backend/` exporting stored maps
    (`grid`, `estimated_transform`, `grid_edited`, image hash) for `ml/`
  - `no_valid_grid` status in the alignment dialog and `StoredMap` for
    gridless negative examples, plus reconciling the `+0.5` line-center
    convention between `align.ts` and `ml/`
  - Automated scheduled retraining (`CronJob`), optional external model
    publishing, and non-axis-aligned / homography escalation for photographed
    physical maps
