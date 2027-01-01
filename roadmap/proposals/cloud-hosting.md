# Cloud hosting & control plane (future scaling)

Phase 1 (launch) decisions and milestones have moved into:

- [Cloud hosting and control plane decision](../../docs/decisions/2027-01-01-cloud-hosting-and-controlplane.md)
- [Triaged milestones](../README.md#milestones) (`WS_IDLE_TIMEOUT`, R2 + GCS
  object storage, `MAX_STORAGE_BYTES`, `MAX_MAP_BYTES`, and `controlplane/`
  build-out)

This proposal retains the **untriaged future scaling path** and longer-term
follow-ups beyond Stage 1 launch.

## Future scaling path (Stage 1 -> Stage 2 -> Stage 3)

Keeping room URLs (`<slug>.rooms.<domain>`), the thin edge proxy, and object
storage (`rooms/<room_id>/room.redb` in GCS + `rooms/<room_id>/<kind>/<sha256>`
in R2) behind the same interface allows scaling across stages without changing
share links or migrating live user data:

- **Stage 1 (launch, triaged):** One Cloud Run service per non-archived room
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
    opening `room.redb` from GCS on wake and evicting idle rooms after
    `WS_IDLE_TIMEOUT` + grace (sharing one `GridEstimator` and one background
    saver task across rooms, while keeping single-room mode as the self-hosted
    default).
  - Assign each waking room to a shard by hashing its ID/slug and **persist
    `active_shard` in Postgres as an ephemeral active lease**—clearing it once
    the room is idle/evicted (and **after** `room.redb` has flushed to GCS,
    guarded by an `If-Match` / generation check). Growing `N` later or avoiding
    repeat collisions happens automatically as rooms sleep and re-hash on
    their next session.
  - Tradeoff: active rooms on the same shard share container RAM (`tmpfs` +
    `State`) and the 10-second `SIGTERM` window for flushing dirty `room.redb`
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

## Longer-term follow-ups (untriaged)

- **Usage-based billing option:** If flat monthly tiers don't fit later,
  switch or add monthly-batched usage billing (active room uptime + GB-months
  with a free floor and user spend cap), backed by wake/sleep lifecycle
  metering or edge/backend metrics.
- **Maps larger than 25 MiB:** Support direct-to-R2 presigned `PUT` uploads (and
  matching verification) if hosted tables need maps past Cloud Run's 32 MiB
  HTTP/1 cap.
- **Server-enforced GM roles:** If friend-trust inside hosted rooms isn't
  sufficient, pass proxy-asserted user/role headers to `mavtt` and enforce
  GM-only mutations and filtered scene state (`hidden` tokens, fog) in
  `backend/` + `proto/`.
- **Stateless `mavtt` / Postgres state migration:** Eventually replace
  `room.redb` + in-memory single-room ownership with Postgres persistence and
  pub/sub fanout (`LISTEN`/`NOTIFY` for low-scale coordination or Redis/NATS
  for hot WebSocket broadcasts).
