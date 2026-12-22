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

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Maybe in the future: sign in with web credentials (Google, etc.). Probably
  never; it's just friends for now, and likely a lot of backend work (OAuth,
  sessions)
- Pull / focus: move other players' view to a spot on the map, for players who
  lose track of where things are. Like the "look here" ripple, but it moves
  the map instead of just marking a spot
- Finding things in the Asset Rail: `/` asset search, type filters, and
  collections on scenes/maps
  ([decision](../docs/decisions/2026-12-13-asset-library.md))
- A pop-out asset manager for upkeep the Asset Rail shouldn't carry: bulk
  editing, detailed variant and metadata editing, cleanup. The rail only
  needs entry points into it
- A scene's own grid, overriding its map's, for scenes that share a map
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
