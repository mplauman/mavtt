# Control plane

Full-stack Next.js and TypeScript web app for hosted [mavtt](../) accounts,
room provisioning and lifecycle, billing, and room cleanup.

## Overview

`controlplane/` owns the SaaS wrapper around `mavtt` rooms:

- **Accounts & access:** User authentication, sessions, room ownership, and
  invite/access rules.
- **Billing & quotas:** Subscription plans or usage metering and per-room
  storage/compute limits.
- **Management & safety:** Expired room cleanup, abuse controls, and portable
  room exports.

### How it works

Users sign in and manage rooms at `app.<domain>`, while active play happens on
`<room>.rooms.<domain>` subdomains. An edge proxy checks room access, wakes a
sleeping `mavtt` container on demand, and forwards gameplay traffic directly to
it.

Each room stores its state and assets separately: `mavtt` itself knows nothing
about users, billing, or other rooms, and receives configuration solely through
environment variables and HTTP endpoints.

## Local hosted stack (`docker compose`)

*(Not yet implemented — outline for the upcoming local test harness.)*

A local `docker compose` setup in `controlplane/` will spin up the hosted
architecture end-to-end using environment variables so changes can be tested
without cloud accounts:

- **`controlplane`:** Next.js app serving `app.localhost`.
- **`mavtt`:** One or more room containers configured with object-storage and
  idle-timeout env vars.
- **Object storage:** Local S3-compatible service (e.g. MinIO or RustFS) for
  `rooms/<room_id>/` blobs and `room.redb`.
- **Database:** Local emulator or container matching the chosen control-plane
  database.
- **Edge proxy:** Local reverse proxy (e.g. Caddy) routing `app.localhost` and
  `*.rooms.localhost` with WebSocket support.

## Cloud hosting

*(Not yet implemented — outline for the upcoming production cloud resources.)*

A hosted deployment pairs this repository's images with external infrastructure
(managed in an external repository) providing:

- **Compute (Google Cloud Run):**
  - `controlplane` as a stateless Next.js service behind `app.<domain>`.
  - Per-room `mavtt` services (`--min-instances=0 --max-instances=1`,
    `--timeout=3600`) configured with `WS_IDLE_TIMEOUT`, `MAX_STORAGE_BYTES`,
    `MAX_MAP_BYTES` (under Cloud Run's 32 MiB HTTP/1 cap), and object-storage
    settings.
  - Artifact Registry remote repository mirroring `ghcr.io` images so Cloud Run
    can pull both `mavtt` and `controlplane` without GHCR credentials in CI.
- **Object storage (Cloudflare R2 / optional GCS):**
  - R2 bucket storing per-room `rooms/<room_id>/` assets with CORS configured
    for `*.rooms.<domain>` browser `fetch()` redirects.
  - Optional same-region GCS bucket for fast `room.redb` sync on cold start
    and `SIGTERM` shutdown.
- **Edge routing & TLS:**
  - Wildcard TLS (`*.rooms.<domain>`) and an edge proxy/worker that validates
    room access, triggers/waits on `/readyz`, and forwards HTTP + `/api/ws`
    directly to the room's Cloud Run service.
- **External state & integrations:**
  - Zero-baseline, multi-instance-safe database (e.g. Firestore or Neon/Turso)
    for users, room directory/leases, and billing state.
  - OAuth app credentials, Stripe Checkout / Customer Portal + webhook secret,
    and GCP IAM permissions allowing `controlplane` to manage room services and
    clean up room storage prefixes.
