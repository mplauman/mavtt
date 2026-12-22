# Roadmap

Documents where this project is going. See [docs](../docs/README.md) for its
current state, and [AGENTS.md](AGENTS.md) for how to maintain this roadmap.

## Milestones

A triaged list of planned and recently finished features, listed in the order
they will be shipped. Each entry states its outcome, the involved work, and the
decisions it needs before the work starts.

- [x] **ML grid model training and ONNX export**
  - Outcome: a trained `timm`-backed student model predicts `H`/`V`/`J`
    heatmaps and exports to ONNX with verified PyTorch/ONNX parity and
    end-to-end debug dumps
  - Work: `timm` backbone and lightweight decoder, training loop, validation
    metrics (pitch error, phase error, harmonic error rate, negative FP rate),
    ONNX export, PyTorch/ONNX parity test, and end-to-end debug dump
  - Decisions: student backbone/decoder architecture, loss formulation, and
    target validation thresholds
- [x] **ML regression gate and model publishing**
  - Outcome: candidate `.onnx` models pass a held-out regression gate against
    the baseline before local promotion under `/models/<contract>/<YYYYMMDD>/`
    (with `eval_metrics.json` and `model_card.md`) and consumption by `backend/`
  - Work: held-out regression gate, teacher-student distillation and replay
    slice (compatible with a future `mavtt` manifest API), optional `INT8`
    quantization, `tract-onnx` + `solve_hvj` in `backend/`, and correction
    tracking (`estimated_transform`, `grid_edited`)
  - Decisions: [grid estimation](../docs/decisions/2026-12-21-grid-estimation.md)
- [x] **Token collections schema, persistence, and room API**
  - Outcome: tokens carry multi-tag `collections` strings across protobuf
    messages, `redb` persistence, and the `Room` client/server API, with batch
    updates via `SetTokenCollections`
  - Work: bump `PROTOCOL_VERSION_CURRENT` (`13` -> `14`) in
    `proto/mavtt/v1/room.proto`; add `repeated string collections` to `Token`,
    `CreateToken`, and `StoredToken` (`proto/mavtt/v1/store.proto`); add
    `SetTokenCollections` (`repeated uint64 token_ids`, `repeated string
    collections`) to `ClientMessage`; normalize tags in `backend/src/room.rs`
    (trim, drop empty, max 64 chars, case-insensitive dedupe/sort) and wire
    `ws.rs` so changed tokens emit `TokenChanged`; expose `collections` on
    `TokenSummary` / `NewToken` and `setTokenCollections` on `Room` in
    `frontend/app/room/room.ts`; add Rust unit/WS tests, `room.test.ts`
    coverage, and update `docs/architecture.md` and
    `docs/decisions/2026-12-13-asset-library.md`
  - Decisions: tokens-only scope for now (`Scene`/`MapAsset` can reuse
    `repeated string collections` later); reuse `TokenChanged` broadcasts;
    no `Store` migration needed for proto3 repeated fields
- [ ] **Asset Rail focus popover**
  - Outcome: a single Focus `Popover` button at the top of the Asset Rail lets
    each browser locally filter `Tokens` to `All`, `In Scene`, or any
    collection, working in both collapsed (`w-20`) and expanded (`w-64`)
    states without per-collection rail headings
  - Work: add `frontend/app/rail/focus.ts` (`RailFocus`, `localStorage`
    persistence under `mavtt:rail-focus`, `availableCollections`,
    `filterTokens` with fallback to `all` when a saved collection disappears);
    pass `inSceneTokenIds` from `RoomView` to `AssetRail`; add a compact Focus
    `Popover` trigger at the top of `AssetRail` opening left with a filter
    `Input`, `All`, `In Scene`, and collection items with counts; filter
    `Tokens` while keeping `Scenes` and `Maps` visible and offering a `"Show
    all"` reset when empty; add `focus.test.ts` and `asset-rail.test.tsx`
    tests and update `docs/architecture.md`
  - Decisions: local browser state only; filters `Tokens` without splitting
    the rail into nested headings
- [ ] **Collection picker in `TokenDialog`**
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
- [ ] **Quick per-token collections popover in Asset Rail**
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
