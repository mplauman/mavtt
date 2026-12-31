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
- [ ] **Inactive WebSocket timeout (`WS_IDLE_TIMEOUT`)**
  - Outcome: idle `/api/ws` connections close after `WS_IDLE_TIMEOUT`, while
    active foreground tabs stay open via an activity-gated keepalive; timed-out
    tabs stop reconnecting and display a reload message, dropping AFK and
    overnight tabs from `PartyPill` so scale-to-zero hosts can sleep
  - Work: add a `Keepalive` `ClientMessage` in `proto/mavtt/v1/room.proto`
    (bumping `PROTOCOL_VERSION_CURRENT`); parse optional `WS_IDLE_TIMEOUT`
    (disabled by default) in `backend/src/main.rs` and `lib.rs`; reset a
    per-connection timer on incoming `ClientMessage` frames in `ws.rs`, closing
    with a distinct idle code/reason (e.g. `4000` / `"idle"`) on expiry and
    recording idle closes in `metrics.rs`; in
    `frontend/app/room/transport.ts` and `types.ts`, send periodic keepalives
    only when `document.visibilityState === "visible"` and recent local input
    occurred, add an `"idle"` `RoomStatus` that calls `stop()` without
    reconnecting, and show a reload prompt in `RoomView` and `AssetManager`;
    add backend/frontend tests and update `docs/`
  - Decisions: `WS_IDLE_TIMEOUT` duration, keepalive interval, and recent
    local-input activity window so visible-but-AFK tabs still time out
- [ ] **Per-room object storage for images & `room.redb` sync**
  - Outcome: hosted `mavtt` writes zero image bytes to container `tmpfs`,
    redirects image and thumbnail reads to object storage after
    `room.holds_image(...)` checks, and persists `room.redb` across cold starts,
    periodic dirty snapshots, and `SIGTERM`
  - Work: add a dedicated object-storage crate (`default-features = false`) in
    `backend/Cargo.toml` gated behind optional env-var config (keeping local
    `DATA_DIR` as default); abstract `Images` in `backend/src/images.rs` for
    local fs vs. per-room object prefix (`rooms/<room_id>/<kind>/<sha256>` and
    `thumbs/...`); keep `room.holds_image(...)` in `lib.rs` and return
    redirects in cloud mode; pull `room.redb` on boot when missing locally,
    extend `Saver` in `room/mod.rs` to push dirty `room.redb` snapshots
    periodically, and ensure `Shutdown::save()` finishes within Cloud Run's 10s
    `SIGTERM` grace period; ship `POST /api/report` payloads
    (`backend/src/reports.rs`) to object storage in cloud mode; verify
    frontend `fetch()` callers handle cross-origin redirects cleanly (with R2
    CORS); add tests and update `docs/`
  - Decisions: exact object-storage crate, whether `room.redb` shares the R2
    bucket or uses same-region GCS, redirect signing vs. custom-domain signed
    cookie (and `Cache-Control`), and whether to include an ETag/generation
    split-brain guard on `room.redb` uploads
- [ ] **Room storage quota (`MAX_STORAGE_BYTES`) & footprint metrics**
  - Outcome: hosted rooms enforce an optional `MAX_STORAGE_BYTES` cap on image
    uploads and report `room.redb` and stored asset byte footprints on
    `/metrics`
  - Work: track per-room stored bytes in `backend/src/room/mod.rs` (updated on
    `store_image` and deletes); enforce optional `MAX_STORAGE_BYTES` in
    `store_uploaded_image` (`lib.rs`), returning HTTP `507 Insufficient Storage`;
    expose DB and asset byte gauges in `metrics.rs` and `docs/metrics.md`; add
    `"quota-exceeded"` to `UploadError` in `frontend/app/map/upload.ts` and
    surface clear messages in `use-map-upload.ts`, `asset-manager.tsx`, and
    token/border upload flows; add tests and update `docs/`
  - Decisions: whether `MAX_STORAGE_BYTES` includes generated thumbnails
    alongside original/baked assets and `room.redb`
- [ ] **Configurable map upload limit (`MAX_MAP_BYTES`)**
  - Outcome: hosted rooms can lower the map upload cap below Cloud Run's 32 MiB
    HTTP/1 request limit while self-hosted rooms keep `50 MiB`, and the UI
    validates and reports the active limit
  - Work: make `MAX_MAP_BYTES` configurable via env var in
    `backend/src/lib.rs` (`DefaultBodyLimit::max(...)`) and expose the active
    limit to clients; replace hardcoded `50 * 1024 * 1024` / `"50 MiB"` checks
    and messages in `frontend/app/map/upload.ts`, `use-map-upload.ts`, and
    `asset-manager.tsx`; add tests and update `docs/`
  - Decisions: hosted map upload cap (e.g. `25 MiB` or `30 MiB`) and whether
    the limit is sent in `Hello` (`room.proto`) or an HTTP config endpoint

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
