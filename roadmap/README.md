# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **Collection picker in `TokenDialog`**
  - Outcome: dropping new token images opens `TokenDialog` with a multi-tag
    collection picker pre-filled from the rail's active collection focus, and
    editing a token lets you update its collections alongside size and fit
  - Work: build `frontend/app/rail/collection-picker.tsx` from existing
    shadcn `Input`, `Button`, and `Popover` (removable chips, case-insensitive
    suggestions, create new tag `<= 64` chars on `Enter` or click); integrate
    into `frontend/app/rail/token-dialog.tsx` (`collections` shared across a
    dropped batch, no "confirm all remaining" shortcut); wire `AssetRail` and
    `RoomView` so new tokens send `collections` in `createToken` (pre-filled
    when rail focus is a collection) and token `Edit` sends `onSizeToken` and
    `onSetTokenCollections` when changed; add tests for `CollectionPicker`,
    `TokenDialog`, and `AssetRail`, and update `docs/architecture.md`
  - Decisions: one shared collection selection per dropped batch; reuse
    existing UI primitives without adding dependencies
- [x] **Quick per-token collections popover in Asset Rail**
  - Outcome: expanding the Asset Rail lets you add or remove collections on an
    existing token directly from a lightweight popover on its tile without
    fetching full-resolution images or reopening `TokenDialog`
  - Work: add a `Collections` trigger button on expanded token tiles in
    `frontend/app/rail/asset-rail.tsx` opening a `Popover` (`side="left"`)
    with `CollectionPicker` wired directly to `onSetTokenCollections([token.id],
    next)` without calling `fetchToken`; ensure tooltips, dragging, and
    `Variants` popover don't conflict; add `asset-rail.test.tsx` coverage
    verifying no image fetch occurs and update `docs/architecture.md`
  - Decisions: immediate updates via `setTokenCollections` per change,
    deferring bulk multi-select editing to the future pop-out asset manager
- [x] **Backend OpenTelemetry metrics (`/metrics`)**
  - Outcome: the backend records OpenTelemetry metrics for HTTP requests,
    WebSocket connections and messages, room state and persistence, and image /
    grid-estimation work, exposed as Prometheus text format at `GET /metrics`
    on port `8080` for on-demand scraping in `make dev` and Kubernetes
  - Work: add `opentelemetry`, `opentelemetry_sdk`, `opentelemetry-prometheus`,
    and `prometheus` to `backend/Cargo.toml`; add `backend/src/metrics.rs`
    building an isolated `SdkMeterProvider` + `prometheus::Registry` per app
    instance; expose `GET /metrics`; instrument Axum HTTP requests,
    `ws.rs`, `room.rs` (`save` and room gauges), `images.rs`, and
    `grid_estimator.rs`; add tests in `backend/tests/app/http.rs` and update
    `docs/decisions/` and `docs/deployment.md`
  - Decisions: OpenTelemetry SDK with Prometheus pull exporter on port `8080`
    (no external collector required; easy to add OTLP push later)
- [ ] **Asset search flyout (`/`) from Command Stack**
  - Outcome: pressing `/` (when not typing) or clicking a Search button in
    `ToolDock` opens a non-modal floating `Popover` flyout beside the toolbar
    that fuzzy-searches all tokens, scenes, and maps (by name, asset type, and
    token collections) regardless of the rail's active `Focus`, letting you
    drag results directly onto the map while keeping the flyout open for
    multiple drops until `Esc` or clicking outside
  - Work: add pure search/matching helper in `frontend/app/rail/search.ts`
    (fuzzy/keyword matching across `name`, asset type, and token `collections`
    without adding dependencies); build `AssetSearch` flyout component using
    existing shadcn `Popover` (`side="right"`, `align="start"`, no modal
    overlay) and `Input` with draggable asset rows (`TOKEN_DRAG_TYPE`,
    `SCENE_DRAG_TYPE`, `MAP_DRAG_TYPE`, thumbnails, visible names, and type/tag
    metadata) that stay open across drops and dismiss on `Esc` or outside
    click; add a Search trigger button (`/` tooltip) to `ToolDock` in
    `frontend/app/tools/tool-dock.tsx` and wire the global `/` hotkey (guarded
    by `typing()` and `joined`) plus `scenes`/`maps`/`tokens` props in
    `frontend/app/room/room-view.tsx`; add tests for `search.ts`,
    `AssetSearch`, `ToolDock`, and `RoomView`, and update
    `docs/architecture.md` and `docs/design-language.md`
  - Decisions: anchored beside `ToolDock` via `Popover` rather than `AssetRail`
    or a modal `Dialog` (so the rail stays uncluttered and dragging onto
    `MapView` isn't blocked by an overlay); searches all assets ignoring rail
    `Focus`; stays open across drops until `Esc` or click-outside
- [ ] **Ping mode and Pull view (`Pull here` + per-player pull)**
  - Outcome: a `Ping` mode in `ToolDock` makes double-click pings discoverable
    with brief instructions and click-to-ping, plus a `Pull here` flyout that
    smoothly flies everyone's camera (zoom out, pan, zoom in) to a spot on the
    map—and `PartyPill` lets you yoink a single player directly to your view
  - Work: add transient `Pull` message (`x`, `y`, `scale`, optional
    `target_player_id`) in `proto/mavtt/v1/room.proto` (no `Store` or
    `PROTOCOL_VERSION_CURRENT` bump); generalize `Event` targeting in
    `backend/src/room.rs` (`All`, `Except`, `Only`) and wire `ws.rs` to route
    all-player pulls (`Except` sender) and single-player pulls (`Only` target's
    `connection_id`); add zoom-out/pan/zoom-in camera flight animation in
    `frontend/app/map/camera.ts` and `MapCanvas` (canceling on user drag or
    wheel); add `ping` tool + `Pull here` flyout (`Popover`) in
    `frontend/app/tools/tools.ts` and `tool-dock.tsx`, and per-player pull
    button in `frontend/app/party/party-pill.tsx`; wire `RoomView`, `MapView`,
    and `room.ts`; add Rust + frontend tests and update `docs/architecture.md`
    and `docs/design-language.md`
  - Decisions: transient broadcast like `Ripple`; `Pull here` targets a clicked
    map spot while `PartyPill` per-player pull immediately targets the sender's
    current viewport center; camera animation cancels if the recipient pans or
    zooms manually
- [ ] **Scene-specific grids and custom scale units**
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
- [ ] **Collections on scenes and maps**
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
- GM view: a local mode for the GM's tools and view of the screen (e.g. see
  hidden tokens faded, edit fog), not a permission. No password or server-side
  role; anyone can switch to it. Enables invisible tokens and maybe fog of war
  - Hidden on screen only: hidden tokens and fog are scene data sent to
    everyone, and player view just doesn't draw them
  - Keep that in mind when designing tokens and persistence: `hidden` and fog
    belong to the scene, GM/player view is local state like the camera
  - Would soften the "Participant roles" non-goal; reword it when this lands
- Auto-alignment flywheel follow-ups:
  - Read-only training manifest HTTP API on `backend/` exporting stored maps
    (`grid`, `estimated_transform`, `grid_edited`, image hash) for `ml/`
  - `no_valid_grid` status in the alignment dialog and `StoredMap` for
    gridless negative examples, plus reconciling the `+0.5` line-center
    convention between `align.ts` and `ml/`
  - Automated scheduled retraining (`CronJob`), optional external model
    publishing, and non-axis-aligned / homography escalation for photographed
    physical maps
