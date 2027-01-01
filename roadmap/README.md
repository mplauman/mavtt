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
    (disabled by default) and optional `WS_CHAOS_DROP_INTERVAL` (disabled by
    default, for exercising client reconnects) in `backend/src/main.rs` and
    `lib.rs`; reset a per-connection timer on incoming `ClientMessage` frames
    in `ws.rs`, closing with `4000` / `"idle"` on expiry and recording idle
    closes in `metrics.rs`; in `frontend/app/room/transport.ts` and `types.ts`,
    send periodic keepalives only when `document.visibilityState === "visible"`
    and recent local input occurred, add an `"idle"` `RoomStatus` that calls
    `stop()` without reconnecting, and show a reload prompt in `RoomView` and
    `AssetManager`; add backend/frontend tests and update `docs/`
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
    (`WS_IDLE_TIMEOUT` disabled by default for self-hosted, `4000` / `"idle"`
    close code, optional chaos WS drops); use sensible documented defaults when
    enabled (e.g. `15m` idle timeout, `60s` keepalive, `5m` activity window)
- [ ] **Per-room object storage for images & `room.redb` sync**
  - Outcome: hosted `mavtt` writes zero image bytes to container `tmpfs`,
    redirects image and thumbnail reads to R2 after `room.holds_image(...)`
    checks, and persists `room.redb` in same-region GCS (or local S3-compatible
    storage in dev) across cold starts, periodic dirty snapshots, and `SIGTERM`
  - Work: add object-storage support (`default-features = false`) in
    `backend/Cargo.toml` gated behind optional env-var config (keeping local
    `DATA_DIR` as default); abstract `Images` in `backend/src/images.rs` for
    local fs vs. per-room R2/S3 prefix (`rooms/<room_id>/<kind>/<sha256>` and
    `thumbs/...`); keep `room.holds_image(...)` in `lib.rs` and return `302`
    redirects to time-bucketed presigned R2/S3 `GET` URLs in cloud mode;
    abstract `room.redb` remote sync so prod uses same-region GCS while local
    `compose.yaml` can test against S3-compatible storage, pulling `room.redb`
    on boot when missing locally, extending `Saver` in `room/mod.rs` to push
    periodic dirty snapshots (~15–30s) with `If-Match` / generation optimistic
    locking, and ensuring `Shutdown::save()` finishes within Cloud Run's 10s
    `SIGTERM` grace period; ship `POST /api/report` payloads
    (`backend/src/reports.rs`) to object storage in cloud mode; verify
    frontend `fetch()` callers handle cross-origin redirects cleanly (with R2
    CORS); add tests and update `docs/`
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
    (R2 + time-bucketed presigned URLs for images/thumbs, same-region GCS with
    optimistic locking for `room.redb`); ask before adding the Rust storage
    crate(s) (`AGENTS.md` dependency rule)
- [ ] **Room storage quota (`MAX_STORAGE_BYTES`) & footprint metrics**
  - Outcome: hosted rooms enforce an optional `MAX_STORAGE_BYTES` cap on image
    uploads and report `room.redb` and stored asset byte footprints on
    `/metrics`
  - Work: track per-room stored bytes in `backend/src/room/mod.rs` (updated on
    `store_image` and deletes, including original/baked assets, generated
    thumbnails, and `room.redb`); enforce optional `MAX_STORAGE_BYTES` in
    `store_uploaded_image` (`lib.rs`), returning HTTP `507 Insufficient Storage`;
    expose DB and asset byte gauges in `metrics.rs` and `docs/metrics.md`; add
    `"quota-exceeded"` to `UploadError` in `frontend/app/map/upload.ts` and
    surface clear messages in `use-map-upload.ts`, `asset-manager.tsx`, and
    token/border upload flows; add tests and update `docs/`
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
    (`MAX_STORAGE_BYTES` counts original/baked assets, generated thumbnails,
    and `room.redb`)
- [ ] **Configurable map upload limit (`MAX_MAP_BYTES`)**
  - Outcome: hosted rooms set `MAX_MAP_BYTES` to `25 MiB` (safely under Cloud
    Run's 32 MiB HTTP/1 request limit) while self-hosted rooms keep `50 MiB`,
    and the UI validates and reports the active limit
  - Work: make `MAX_MAP_BYTES` configurable via env var in
    `backend/src/lib.rs` (`DefaultBodyLimit::max(...)`) and include the active
    limit in `Hello` (`proto/mavtt/v1/room.proto`, bumping
    `PROTOCOL_VERSION_CURRENT`); replace hardcoded `50 * 1024 * 1024` /
    `"50 MiB"` checks and messages in `frontend/app/map/upload.ts`,
    `use-map-upload.ts`, and `asset-manager.tsx` using the limit received in
    `Hello`; add tests and update `docs/`
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
    (`25 MiB` hosted cap, advertised in `Hello`)
- [ ] **`controlplane/` monorepo boundary & release isolation**
  - Outcome: `controlplane/` changes can land on `main` without entering core
    `mavtt` Docker contexts, triggering unnecessary CI jobs, or bumping
    `vX.Y.Z` releases
  - Work: add `controlplane` to `.dockerignore`; exclude `:!controlplane/**`
    in `.github/workflows/release.yml` for both the `git diff` changed-files
    check and `git log` commit-prefix bump scan; add `controlplane/` to the
    repository layout and Conventional Commit scopes in `AGENTS.md`; add path
    filtering to `.github/workflows/ci.yml` so `controlplane/`-only PRs skip
    unrelated `backend`/`frontend`/`ml`/`docker` jobs while passing the final
    `ci` gate
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
    (CI job and `release-controlplane.yml` are deferred to the scaffold
    milestone once `controlplane/package.json` and `controlplane/Dockerfile`
    exist)
- [ ] **`controlplane/` Next.js scaffold, CI/release & local `docker compose` stack**
  - Outcome: a runnable Next.js (`output: "standalone"`, strict TypeScript) app
    in `controlplane/` backed by Postgres migrations, independent CI/release
    workflows, and a self-contained `controlplane/compose.yaml` harness
    (`controlplane`, `mavtt`, `postgres`, local S3-compatible storage, and
    Caddy) routing `app.localhost` and `*.rooms.localhost` with WebSockets so
    hosted flows run locally without cloud accounts
  - Work: initialize Next.js + Tailwind/shadcn (`docs/design-language.md`) +
    strict TypeScript (`npm run typecheck`, `npm run lint`, Vitest) and
    `controlplane/Dockerfile`; wire a standard Postgres client and initial
    schema migrations (users, OAuth links, sessions, rooms, invites, Stripe
    billing, abuse flags); create `controlplane/compose.yaml` + Caddyfile
    (`app.localhost` and `*.rooms.localhost` forwarding HTTP + `/api/ws` to
    `mavtt` configured with the paving env vars); add a `controlplane` job to
    `.github/workflows/ci.yml`, a `release-controlplane.yml` workflow
    (`ghcr.io/<owner>/mavtt/controlplane`, `controlplane-vX.Y.Z` tags,
    `--notes-start-tag`), and `controlplane`-scoped `Makefile` targets
    leaving `make check` / `make test` / `make dev` untouched; update
    `controlplane/README.md` with local run and test instructions
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md);
    propose and confirm `npm` dependencies (Next.js/Tailwind/Postgres/ORM
    libraries) and local S3 choice (MinIO vs. RustFS) before adding them
- [ ] **`controlplane/` OAuth accounts, invites & Cloudflare Worker edge proxy**
  - Outcome: GMs sign in with Discord or Google at `app.<domain>` (or a
    `DEV_AUTH` test-user switcher locally), create/manage rooms, share or
    rotate invite links and optional passphrases, and players join
    `<room>.rooms.<domain>` via the edge proxy with zero account friction
  - Work: implement Discord and Google OAuth (plus `DEV_AUTH` local mode) in
    `controlplane/`; add room CRUD, slug allocation, invite-token/passphrase
    verification, and HMAC-signed room-access cookie issuance; add the edge
    access-resolution endpoint in `controlplane/` and the thin Cloudflare
    Worker in `controlplane/worker/` (mirrored by Caddy `forward_auth` in
    `controlplane/compose.yaml`) that checks room `disabled` status and
    signed cookies, authenticates to Cloud Run via GCP IAM
    (`roles/run.invoker`), triggers `/readyz`, serves `"Waking room…"`
    browser-polling HTML on cold starts, and forwards HTTP + `/api/ws` via
    `fetch()`; add unit/integration tests
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md);
    propose and confirm the OAuth library (e.g. Auth.js vs. Better Auth) before
    adding dependencies
- [ ] **`controlplane/` Cloud Run lifecycle, archival & portable exports**
  - Outcome: rooms provision, wake, archive, delete, and export cleanly
    against Cloud Run (`--min-instances=0 --max-instances=1`,
    `--no-allow-unauthenticated`), R2, and same-region GCS, keeping dormant free
    rooms from exhausting the 1,000-service quota and letting GMs download a
    `DATA_DIR`-compatible archive (`room.redb` + images) for self-hosting
  - Work: implement a Cloud Run room orchestrator (`@google-cloud/run`) behind
    a provider interface (with a local Docker/compose adapter); implement
    `rooms/<room_id>/` prefix cleanup across both R2 and GCS on room deletion;
    add archival of long-idle free-tier Cloud Run services (keeping GCS/R2
    state intact and re-provisioning on next visit); implement streaming
    portable room exports packaging `room.redb` + R2 assets in self-hosted
    `DATA_DIR` layout; document external Terraform/IAM prerequisites in
    `controlplane/README.md`
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md);
    propose and confirm GCP/R2/archive SDK dependencies before adding them
- [ ] **`controlplane/` Stripe billing, tier quotas & abuse kill-switch**
  - Outcome: GMs manage subscriptions via Stripe Checkout and Customer Portal,
    rooms enforce tier room-count and `MAX_STORAGE_BYTES` caps, and admins can
    immediately block and purge abusive rooms
  - Work: integrate Stripe Checkout, Customer Portal, and verified webhook
    handling in `controlplane/` persisting plan/subscription state in Postgres;
    apply tier room-count and `MAX_STORAGE_BYTES` limits during room
    creation/provisioning; enforce the `disabled` takedown flag in edge access
    checks and add an admin takedown + storage-purge action; optionally log
    room wake/sleep events for future usage visibility; add tests
  - Decisions: settled in
    [cloud hosting and control plane](../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md);
    propose and confirm the Stripe SDK dependency before adding it

## Inbox

An untriaged, free-form list of incoming requests that serve as input to the
list of milestones. These can be badly formatted, poorly thought through, or
simple placeholders. Fuller designs live in [proposals](proposals/).

- Auto-alignment flywheel follow-ups:
  - Read-only training manifest HTTP API on `backend/` exporting stored maps
    (`grid`, `estimated_transform`, `grid_edited`, image hash) for `ml/`
  - `no_valid_grid` status in the alignment dialog and `StoredMap` for
    gridless negative examples, plus reconciling the `+0.5` line-center
    convention between `align.ts` and `ml/`
  - Automated scheduled retraining (`CronJob`), optional external model
    publishing, and non-axis-aligned / homography escalation for photographed
    physical maps
