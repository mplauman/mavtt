# Cloud hosting & control plane

High-level design for an optional hosted/monetized deployment of `mavtt`,
keeping the self-hosted single-container image (`docker run ...`) unchanged and
free of accounts, billing, or external databases.

## Core split: data plane vs. control plane

- **Data plane (`backend/` + `frontend/`):** Remains a single-room-per-process
  server (`mavtt`). It knows nothing about user accounts, Stripe, subscriptions,
  or other rooms.
- **Control plane (`controlplane/` in this monorepo):** Lives in its own
  subdirectory acting largely as an independent codebase (with Terraform/GCP
  infra in a separate repo). Keeping it in-repo avoids splitting shared docs,
  designs, `roadmap/`, and `mavtt` context across repos, while scoped CI and
  Docker exclusions keep the self-hosted `mavtt` build and release pipeline
  untouched. Owns:
  - Authentication (e.g. Discord/Google OAuth or managed auth)
  - Room directory, provisioning, and lifecycle (wake on demand, sleep on idle)
  - Billing & monthly usage aggregation (Stripe Checkout / Billing)
  - Bucket garbage collection for orphaned assets
  - Abuse controls / room suspension

### Contract between `mavtt` and `controlplane/`

Keep the interface between the data plane and `controlplane/` minimal: env-var
config + HTTP endpoints on `mavtt` (`WS_IDLE_TIMEOUT`, object storage /
`room.redb` snapshot sync, `MAX_STORAGE_BYTES`, `/metrics`, `/readyz`, `/healthz`,
and optionally a trusted proxy header for access/roles if ever needed).

### Why scale-to-zero makes the split cheap

With an idle WebSocket timeout and scale-to-zero containers (e.g. Fly.io
Machines, Google Cloud Run, or Cloudflare Containers) plus zero-egress object
storage (Cloudflare R2):
- An idle room costs ~$0 in compute while hibernated.
- Because the CPU ONNX grid estimator in
  [`grid_estimator.rs`](../../backend/src/grid_estimator.rs) already runs
  in-container (~few MB, ~512 MiB RAM container), hosted rooms get auto-grid
  with no separate GPU service or per-call GPU billing.
- Rough unit economics for a weekly group (~16 active hrs/mo + ~2 GB assets)
  sit well under ~$0.25/mo in raw infra, leaving large headroom on either flat
  monthly tiers or monthly-batched usage billing (avoiding Stripe's $0.30 fixed
  fee on micro-charges).

## Routing

Route rooms on **subdomains** (`<room>.rooms.<domain>`) and the control plane
UI on `app.<domain>`:
- [`frontend/app/api.ts`](../../frontend/app/api.ts) hardcodes `/api/...`,
  [`frontend/app/assets/`](../../frontend/app/assets/) lives at `/assets/`, and
  [`backend/src/lib.rs`](../../backend/src/lib.rs) mounts everything at `/`.
  Subdomain routing needs zero URL rewriting.
- Gives automatic `localStorage` origin isolation per room for `NamePrompt`
  name/view and `AssetRail` focus/sections.
- The edge proxy / gateway terminates TLS, checks room access before waking a
  sleeping container, waits on `/readyz` (or serves a "Waking room…" page), and
  proxies HTTP + `/api/ws` to the room container.

## Paving work in `mavtt`

Incremental, general-purpose capabilities that can land in `backend/` and
`frontend/` ahead of `controlplane/`:

1. **Inactive WebSocket timeout** ([inactive-ws-timeout.md](inactive-ws-timeout.md))
   - Required so open overnight tabs do not keep scale-to-zero containers awake.
2. **Object storage backend (`DATA_DIR` fs vs. S3/R2)**
   - [`images.rs`](../../backend/src/images.rs) currently stores SHA-256 files
     under `maps/`, `tokens/`, `borders/`, plus `thumbs/` and `room.redb`.
   - Add an optional S3-compatible backend behind `Images` while keeping local
     disk as the default.
   - On reads (`GET /api/{map,token,border}/<id>` and `/thumb`), keep the
     `room.holds_image(...)` check and return a redirect to R2 (or signed URL)
     in cloud mode so image egress bypasses the room container without changing
     [`frontend/app/api.ts`](../../frontend/app/api.ts) or protobuf `Snapshot`s.
   - **Durability for `room.redb`:** Pull `room.redb` from object storage on
     boot when missing locally, and push on [`Shutdown::save()`](../../backend/src/main.rs)
     **plus** periodically while dirty (not `SIGTERM`-only, in case of OOM/crash).
3. **Storage quotas & usage signals**
   - Optional `MAX_STORAGE_BYTES` cap enforced in `put_map` / `put_token` /
     `put_border` so one room cannot upload unbounded storage.
   - Expose room storage footprint (database + asset bytes) in
     [`metrics.rs`](../../backend/src/metrics.rs) (`/metrics`).
   - Keep authoritative **compute-minute metering** in the edge proxy /
     orchestrator (machine wake -> stop), not inside the room container.

## Control plane sketch, CI scoping & layout options

- **Monorepo boundary (`controlplane/` + separate Terraform repo):**
  - Keep `controlplane/` isolated from core `mavtt`:
    - Add `controlplane` to [`.dockerignore`](../../.dockerignore) so the
      self-hosted `mavtt` image build ignores it.
    - Scope [`ci.yml`](../../.github/workflows/ci.yml) with path filters (its
      final `ci` job already tolerates `skipped` jobs) and list `controlplane`
      in [`AGENTS.md`](../../AGENTS.md) ([`pr-title.yml`](../../.github/workflows/pr-title.yml)
      already accepts lowercase scopes), plus a `controlplane/AGENTS.md` and
      dedicated `Makefile` targets so `make check` / `make dev` stay untouched
      for self-hosters.
- **Two-package GitHub release process:**
  - **Core `mavtt` (`ghcr.io/<owner>/mavtt`, `vX.Y.Z` tags):** Exclude
    `:!controlplane/**` in [`release.yml`](../../.github/workflows/release.yml)
    for both the changed-files diff check **and** the `git log` commit-prefix
    bump scan so `controlplane` commits do not trigger or bump core `mavtt`
    versions.
  - **Control plane (`ghcr.io/<owner>/mavtt/controlplane`, `controlplane-vX.Y.Z` tags):**
    Separate `release-controlplane.yml` workflow triggered on `controlplane/**`
    using `controlplane/Dockerfile` and `--notes-start-tag` for clean release
    notes.
- **Internal app layout options inside `controlplane/`:**
  - *`controlplane/backend/` + `controlplane/frontend/` (mirrors `mavtt`):*
    Rust `axum` serving a static Next.js export inside one Cloud Run image,
    matching [`Dockerfile`](../../Dockerfile). Owns user accounts/sessions, room
    ownership & invites, Cloud Run lifecycle + `<room>.rooms.<domain>` proxy,
    Stripe billing/usage ledger, and asset GC (leaning on Stripe Customer
    Portal for billing UI).
  - *Rust-only + static pages:* Skip a Next.js build pipeline if OAuth + Stripe
    Checkout / Customer Portal cover most UI.
  - *Full-stack Next.js:* One TypeScript codebase on Node instead of Rust +
    Next.js.
- **Persistent database:** `controlplane/backend` needs external persistence
  for users, room directory/leases, Stripe state, and abuse flags (Cloud Run
  `tmpfs` is ephemeral). Prefer a zero-baseline option at launch (Firestore,
  Neon/Turso, or SQLite + Litestream on GCS) rather than an always-on managed
  SQL instance with a fixed monthly floor.

## Google Cloud Run constraints (current target)

- **One service per room (`--min-instances=0 --max-instances=1`):** `mavtt`
  holds room state in memory, so rooms cannot autoscale across multiple
  instances. Cloud Run defaults to **1,000 services per project per region**
  (increasable via quota request; dormant free-tier rooms need cleanup/archival).
- **Hard 60-minute WebSocket timeout:** Cloud Run defaults to 5 minutes and
  caps WebSockets at **60 minutes (`--timeout=3600`)**, forcefully closing even
  active connections. [`transport.ts`](../../frontend/app/room/transport.ts)
  already reconnects with backoff (`0.5s`–`10s`) and `room.ts` re-sends `Join`;
  `WS_IDLE_TIMEOUT` must use a distinct close code/reason so clients still
  auto-reconnect on Cloud Run's 60-minute drop.
- **RAM-backed filesystem (`tmpfs`) + 10s `SIGTERM`:** Container disk writes
  consume instance RAM; storing 50 MiB maps or tokens locally would OOM-kill
  a 512 MiB instance via immediate `SIGKILL` (skipping `SIGTERM`). Object
  storage for `maps/`, `tokens/`, `borders/`, and `thumbs/` is mandatory,
  leaving only `room.redb` on `tmpfs`. Cloud Run enforces a hardcoded
  **10-second `SIGTERM` grace period**, so `Shutdown::save()` + `room.redb`
  upload must finish well under 10s, backed by periodic dirty snapshots.
- **GCS vs. Cloudflare R2 split:** Either put everything on R2, or pair
  same-region **GCS** for fast `room.redb` pull/push on cold start/shutdown with
  **R2** (+ transparent HTTP redirects) for `$0`-egress client image downloads.
- **GHCR image pulling via Artifact Registry:** Cloud Run cannot pull directly
  from `ghcr.io`. Mirror both GHCR packages cleanly with zero GCP secrets in
  GitHub Actions by creating a Google Artifact Registry remote repository
  (`mode = REMOTE_REPOSITORY` pointing to `https://ghcr.io`) in Terraform and
  deploying `REGION-docker.pkg.dev/<project>/<repo>/<owner>/mavtt[:controlplane]`.
- **32 MiB HTTP/1 request cap:** Cloud Run caps HTTP/1 request bodies at 32 MiB
  (and HTTP/2 end-to-end stays off for WebSockets), while `MAX_MAP_BYTES` in
  [`backend/src/lib.rs`](../../backend/src/lib.rs) is 50 MiB. Either cap cloud
  map uploads under 32 MiB (e.g. 25–30 MiB) or use presigned R2 `PUT`s (having
  `mavtt` fetch the blob for grid estimation and thumbnailing).
- **Edge routing instead of proxying WS through `controlplane`:** Routing
  `*.rooms.<domain>` WebSockets *through* a Cloud Run `controlplane/backend`
  keeps both services awake for the whole session (2× compute + 60-minute
  timeout on both). Terminate wildcard TLS and proxy WebSockets at the edge
  (e.g. a Cloudflare Worker checking room access/cookies and forwarding
  straight to the assigned shard).

## Future scaling path (Stage 1 -> Stage 2 -> Stage 3)

Keeping room URLs (`<slug>.rooms.<domain>`), the control-plane proxy, and
object storage (`rooms/<room_id>/room.redb` + `<kind>/<sha256>`) behind the
same interface lets you scale across stages without changing share links or
migrating live user data:

- **Stage 1 (launch):** One Cloud Run service per non-archived room
  (`--min-instances=0 --max-instances=1`). Zero multi-room changes to
  [`Room`](../../backend/src/room/mod.rs).
- **Stage 2 (thousands of rooms, still pure Cloud Run): hashed Cloud Run shard pool.**
  - Pre-provision a fixed pool of `N` Cloud Run services (e.g. `64`–`128`
    initially, each `--min-instances=0 --max-instances=1`; idle services cost
    `$0.00`), avoiding dynamic Cloud Run provisioning per room and keeping
    rollouts fast.
  - Inside `mavtt`, replace `room: Arc<Room>` in
    [`AppState`](../../backend/src/lib.rs) with a `RoomRegistry`
    (`HashMap<RoomId, Arc<Room>>`) keyed by subdomain/`X-Mavtt-Room`, lazily
    opening `room.redb` from object storage on wake and evicting idle rooms
    after `WS_IDLE_TIMEOUT` + grace (sharing one `GridEstimator` and one
    background saver task across rooms, while keeping single-room mode as the
    self-hosted default).
  - Assign each waking room to a shard by hashing its ID/slug and **persist
    `active_shard` in the DB as an ephemeral active lease**—clearing it once
    the room is idle/evicted (and **after** `room.redb` has flushed to object
    storage, guarded by an ETag/generation check). That way growing `N` later
    or avoiding repeat collisions happens automatically as rooms go to sleep
    and re-hash on their next session.
  - Note: active rooms on the same shard share container RAM (`tmpfs` + `State`)
    and the 10-second `SIGTERM` window for flushing dirty `room.redb`
    snapshots, and Cloud Run's 60-minute max WebSocket timeout still applies.
- **Stage 3 (if outgrowing Cloud Run limits/60m WS timeout): sticky K8s shards.**
  - Move the same `RoomRegistry` image onto a Kubernetes `StatefulSet` +
    headless Service (`mavtt-0`, `mavtt-1`, …) or Pod IP registration instead of
    a round-robin `ClusterIP` Service so the proxy can target each room's
    pinned pod.
  - Scale *up* freely on active rooms/WS connections/memory, but drain before
    scaling *down*: mark a pod `draining` so it accepts no new waking rooms,
    and terminate it only once `WS_IDLE_TIMEOUT` and ended sessions bring its
    active rooms to `0` (rather than letting blind CPU HPA kill live
    tables).

## Open questions & gaps to review

- **Wildcard TLS & dynamic shard dispatch (`*.rooms.<domain>`):** Cloud Run
  domain mapping does not natively route arbitrary wildcard subdomains to
  `mavtt-shard-N` by DB lookup; choose and implement the edge layer (Cloudflare
  Worker routing vs. Cloud Load Balancing + proxy) without keeping a Cloud Run
  `controlplane` container pinned open for WebSockets.
- **Large map uploads (> 32 MiB on Cloud Run):** Decide between lowering the
  hosted `MAX_MAP_BYTES` cap (e.g. 25–30 MiB under Cloud Run's 32 MiB HTTP/1
  request limit) vs. presigned R2 `PUT` uploads followed by `mavtt` fetching
  the image for [`grid_estimator.rs`](../../backend/src/grid_estimator.rs) and
  thumbnails.
- **Billing & usage metering:** Pick flat monthly tiers vs. monthly-batched
  hourly usage (with free floor and user spend cap), and decide the
  authoritative metering source (edge Worker / shard lifecycle events vs.
  `active_shard` lease durations).
- **Abuse, moderation & kill switch:** Once public users can upload arbitrary
  images (especially on a free tier), the control plane needs auth-before-upload,
  storage/upload rate caps, and a quick `disable_room` / takedown path.
- **Portable data export ("take your data home"):** Keeping rooms isolated in
  `DATA_DIR` format lets hosted users export a `room.redb` + images archive to
  move straight to self-hosted Docker.
- **Room access & server-enforced GM permissions:** Today `mavtt` has no auth
  and `GM` view is a local checkbox in `NamePrompt` (`localStorage`). Decide:
  1. How players enter a hosted room (invite link/token, passphrase, or logged-in
     account checked at the proxy before waking the room).
  2. Whether hosted rooms need proxy-asserted roles (e.g. a trusted header or
     signed token telling `mavtt` who is allowed to select `"gm"`), or if
     invite-only trust among friends is still enough.
- **Presigned URLs vs. `immutable` browser caching & CORS:**
  - Current `/api/{map,token,border}/<id>` responses send
    `Cache-Control: public, max-age=31536000, immutable`.
  - Returning a `302` to a freshly signed S3 URL changes the query string on
    every sign (or risks caching a redirect to an expired signature). Explore
    either time-bucketed signing, a Cloudflare Worker verifying a signed cookie
    on a custom R2 domain, or R2 CORS config for PixiJS texture loads.
- **Asset deduplication vs. per-room isolation in R2:**
  - Storing objects at `<room_id>/<kind>/<sha256>` makes deletion and per-room
    storage accounting trivial at the cost of duplicate copies across rooms.
  - Sharing a global `<kind>/<sha256>` prefix saves storage across rooms, but
    forbids immediate `DELETE` from `mavtt` and requires refcounted/mark-and-sweep
    GC in `controlplane/backend`.
- **`room.redb` split-brain / start-before-stop race:**
  - If a room wakes on a new container before the previous container finishes
    flushing `room.redb` on `SIGTERM`, state could regress. Needs a lease/etag
    check or orchestrator wait before starting a replacement container.
- **Cold-start UX:**
  - Booting the container, pulling `room.redb`, and loading the ONNX model takes
    a few seconds. Decide whether the proxy holds the HTTP/WS upgrade until
    `/readyz` returns `200` or serves a lightweight waking interstitial.
- **Bug reports (`POST /api/report`):**
  - Currently written to `DATA_DIR/reports/` on local disk, which disappears on
    ephemeral scale-to-zero containers unless shipped to R2 or `controlplane/backend`.
- **Hosting provider choice:**
  - Google Cloud Run ($0 base free tier, stateless + R2/GCS; current lean) vs.
    Cloudflare Workers + Containers ($5/mo base, native R2 integration) vs.
    Fly.io Machines ($0 base within $5 free credit, fast `suspend`/resume).
