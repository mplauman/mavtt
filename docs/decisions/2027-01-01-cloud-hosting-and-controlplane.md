# Cloud hosting and control plane

Date: 2027-01-01
Status: Accepted

## Context

Self-hosted `mavtt` remains a single-container, zero-account application
([deployment shape](2026-12-12-deployment-shape-revised.md)). To offer an
optional hosted/monetized version without adding accounts, billing, or external
databases to core `mavtt`, a separate control plane in `controlplane/` will
handle accounts, room lifecycle, access control, billing, and cleanup while
keeping `$0` idle infrastructure cost at launch.

## Decision

### Separation & contract with `mavtt`

- **Data plane (`backend/` + `frontend/`) vs. control plane (`controlplane/`):**
  `mavtt` remains a single-room server with no concept of users, billing, or
  other rooms. Coordination happens solely through environment variables
  (`WS_IDLE_TIMEOUT`, object-storage config, `MAX_STORAGE_BYTES`,
  `MAX_MAP_BYTES`) and `/healthz`, `/readyz`, and `/metrics`.
- **Full-stack Next.js in `controlplane/`:** One TypeScript codebase (`strict`
  mode, `output: "standalone"`) built via `controlplane/Dockerfile` and
  released independently from core `mavtt`.
- **Subdomain split:** `app.<domain>` serves `controlplane/`;
  `<room>.rooms.<domain>` serves active rooms so `/api/...`, `/assets/`, and
  per-origin `localStorage` work without URL rewriting. `controlplane/` never
  proxies `/api/ws` or active gameplay traffic.

### Compute, edge routing & DDoS protection

- **Google Cloud Run (Stage 1: one service per room):** Both `controlplane`
  and active room services run on Cloud Run (`--min-instances=0`,
  `--max-instances=1` per room, `--timeout=3600`) in a US Always Free region
  (`us-central1`, `us-east1`, or `us-west1`).
- **Cloud Run IAM lockdown (`--no-allow-unauthenticated`):** Raw `*.run.app`
  URLs reject unauthenticated requests at Google's layer before containers
  boot or accrue charges. Only the edge proxy's service account holds
  `roles/run.invoker`.
- **Thin Cloudflare Worker edge proxy:** Positioned in front of `app.<domain>`
  and `*.rooms.<domain>` for DDoS/WAF protection and wildcard TLS. For rooms,
  the Worker validates a short-lived signed room-access cookie issued via
  `controlplane/`, authenticates to Cloud Run via GCP IAM, and forwards HTTP
  + `/api/ws` using `fetch()` passthrough.
- **Cold-start UX:** Because Cloudflare's free tier limits long-held proxy
  polling, cold wakes trigger Cloud Run startup (`/readyz`) and serve a
  lightweight browser-polling `"Waking room…"` page that reloads once
  `/readyz` returns `200`.
- **WebSocket resilience:** Cloud Run closes WebSockets after 60 minutes.
  Clients reconnect automatically with backoff, and `WS_IDLE_TIMEOUT` uses a
  distinct close code (`4000` / `"idle"`) so AFK tabs stop reconnecting.
  Optional periodic/chaos disconnects in `backend/` can exercise reconnect
  handling routinely.

### Database

- **Postgres (Neon in prod, standard `postgres` locally):** Stores users,
  OAuth links, sessions, room directory, invites, Stripe billing state, and
  abuse flags. Access through standard Postgres drivers (using Neon's pooled
  connection for app queries, and keeping direct connections available if
  `LISTEN`/`NOTIFY` is ever needed later) with a plain `postgres` container in
  local `docker compose`.

### Auth, room access & permissions

- **OAuth-only accounts for room owners:** Room owners/GMs sign in on
  `app.<domain>` via Discord or Google OAuth (plus a `DEV_AUTH` test-user
  login in local `docker compose`).
- **Invite link or passphrase for players:** Players enter
  `<room>.rooms.<domain>` using a shareable invite token or optional room
  passphrase verified at the edge (via `controlplane/`) without creating an
  account. GMs can rotate invite tokens or lock rooms from `app.<domain>`.
- **Friend-trust inside rooms (v1):** Hosted rooms keep `mavtt`'s existing
  client-side `"gm"`/`"player"` toggle without server-enforced roles in core
  `mavtt`. `controlplane/` owns room ownership, invites, billing, exports,
  archival, and deletion.

### Object storage, caching & `room.redb` sync

- **Cloudflare R2 for images & thumbnails:** `maps/`, `tokens/`, `borders/`,
  and `thumbs/` are stored under `rooms/<room_id>/` in R2 for `$0` client
  egress. After checking `room.holds_image(...)`, `mavtt` returns `302`
  redirects to **time-bucketed presigned R2 `GET` URLs** (with R2 CORS
  configured for `*.rooms.<domain>`).
- **Same-region GCS for `room.redb`:** Stored in a standard regional GCS
  bucket in the same GCP region as Cloud Run (`$0` intra-region transfer).
  `mavtt` pulls `room.redb` on cold start, pushes periodic dirty snapshots, and
  flushes on `SIGTERM` within Cloud Run's 10-second grace period using
  `If-Match` / generation checks for optimistic locking.
- **Storage & upload limits:** `MAX_STORAGE_BYTES` counts all stored room
  bytes (maps, tokens, borders, generated thumbnails, and `room.redb`).
  `MAX_MAP_BYTES` defaults to `50 MiB` self-hosted and is set to **`25 MiB`**
  in hosted deployments (safely under Cloud Run's 32 MiB HTTP/1 cap),
  advertised to clients in `Hello`.

### Billing, quota hygiene & safety

- **Free tier + flat monthly tier(s):** Powered by Stripe Checkout and Stripe
  Customer Portal, enforced via per-account room limits and `MAX_STORAGE_BYTES`
  (with optional wake/sleep logging for future visibility).
- **Service-quota hygiene & abuse kill-switch:** Idle free-tier rooms can
  have their Cloud Run services deleted ("archived") while keeping GCS/R2
  storage intact so dormant rooms do not exhaust Cloud Run's 1,000-service
  quota. A `disabled` flag in Postgres immediately blocks edge wake/access and
  supports wiping abused room prefixes.

## Alternatives considered

- **Fly.io Machines or Cloudflare Workers + Containers:** Rejected at launch
  because Cloud Run + Neon + Cloudflare Worker/R2 maximizes `$0` idle free
  headroom while keeping a clean Kubernetes escape hatch later.
- **Proxying `/api/ws` through `controlplane/`:** Rejected: pins two Cloud
  Run services open for every active session and doubles compute cost.
- **Smart edge Worker querying the database directly:** Rejected: splits
  auth/business logic across two runtimes and complicates local
  `docker compose` parity with Caddy.
- **Firestore or Turso instead of Postgres:** Rejected: relational constraints,
  standard SQL migrations, local `postgres` container parity, and optional
  future `.redb` migration favor Postgres.
- **R2-only for `room.redb`:** Rejected in favor of same-region GCS for faster
  cold-start/shutdown `room.redb` sync at `$0` intra-region transfer and
  negligible Class A op cost.
- **Usage-based per-minute billing or server-enforced GM roles in v1:**
  Deferred to keep initial launch simple and avoid rewriting `mavtt`
  permissions prematurely.

## Consequences

- Core `mavtt` needs four paving changes (`WS_IDLE_TIMEOUT`, R2+GCS storage
  mode + `room.redb` sync, `MAX_STORAGE_BYTES`, and configurable
  `MAX_MAP_BYTES` in `Hello`) while keeping local `DATA_DIR` as the default.
- `.dockerignore`, `.github/workflows/release.yml`, `AGENTS.md`, CI, and
  `Makefile` need monorepo isolation rules before `controlplane/` code lands
  so core `mavtt` builds and `vX.Y.Z` releases are unaffected.
- Local end-to-end testing in `controlplane/compose.yaml` (`controlplane`,
  `mavtt`, `postgres`, local S3-compatible store, and Caddy) covers the thin
  proxy and storage contracts, while Cloudflare Worker free-tier limits must
  still be verified in staging/prod.
