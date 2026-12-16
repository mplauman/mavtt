# VTT Persistence, State Synchronization & Undo/Redo Specification

## 1. Architecture Overview & Invariants
* **Deployment Target:** Single-pod Kubernetes `StatefulSet` backed by an `RWO` PersistentVolumeClaim (`/data`), designed for a single active room with a small group of players sharing one active scene at a time.
* **Backend & Wire Protocol:** Rust backend communicating with browser clients over WebSockets using binary Protobuf messages (`prost` / `tonic`).
* **Storage Split:**
  * **Binary Blobs (`/data/blobs/<sha256>.<ext>`):** Content-addressed, immutable image files (maps and tokens) stored directly on the filesystem. `/data/blobs` may be mounted separately via an S3 CSI/FUSE driver in Kubernetes without changing application logic.
  * **Structured State (`/data/vtt.redb`):** Embedded `redb` key-value store holding serialized Protobuf records for room state, scenes, maps, and tokens.
* **Unified Asset Model:** Scenes, maps, and tokens are all modeled as asset records in `redb`.
  * `MapAsset` and `TokenAsset` are first-class catalog entries referencing binary images by content-addressed `blob_id` (never raw base64 or ephemeral `blob:` URLs).
  * `TokenAsset` stores an ordered list of variants (`variants.length >= 1`); placed tokens on a scene reference `{ token_asset_id, variant_id }`.
  * `Scene` assets reference a `MapAsset` by `map_id` rather than embedding map binaries or exclusive map definitions, allowing multiple scenes to reuse the same map.
  * `RoomState` stores the shared `active_scene_id` and room-level metadata.
* **Coordinate & Versioning Invariants:**
  * Placed token coordinates on a scene are stored in grid units or normalized `[0..1]` map space alongside grid calibration on the map/scene, decoupled from underlying image pixel dimensions.
  * `RoomState`, each `Scene`, and each mutable scene entity (`PlacedToken`, etc.) carry a monotonic `uint64 version` counter incremented on every committed mutation.

---

## 2. Persistence & Flush Lifecycle
* **Atomic Multi-Table Commits:** All structured state updates execute inside a single `redb` `WriteTransaction` so cross-record updates (e.g., creating a scene and updating `RoomState.active_scene_id`, or updating multiple asset records) commit atomically without `.tmp`/`.bak` file rotation.
* **Write Coalescing (Debounced Flush):**
  * Live room and scene mutations apply immediately in memory, increment entity/scene/room `version` counters, broadcast binary Protobuf deltas over WebSockets, and mark the affected state `dirty`.
  * A background persistence worker flushes `dirty` state to `redb` on a periodic timer (3–5 seconds) and on graceful shutdown (`SIGTERM`). Minor state loss (a few seconds of recent moves) on an abrupt crash is acceptable.
* **Blob Write & Serve Path:**
  * Uploaded images are hashed (SHA-256) and written once to `/data/blobs/<sha256>.<ext>` (skipping write if the hash already exists).
  * Blobs are never mutated in place; clients resolve `blob_id` via an HTTP/asset endpoint or resolver layer.
* **Query & Indexing Strategy:**
  * Do not hydrate full asset catalogs into memory on startup or maintain secondary index tables initially.
  * Execute on-demand table scans in `redb` for asset browsing/tag filtering. Add dedicated `redb` index tables (or `MultimapTable`) in the same `WriteTransaction` only when profiling shows scan latency bottlenecks.
* **Async Boundary:** All `redb` reads, scans, and `WriteTransaction` commits must run off Tokio's async reactor threads (via `tokio::task::spawn_blocking` or a dedicated persistence actor).

---

## 3. Client-Only Undo/Redo Specification
* **Zero Server/Disk Persistence:** Undo and redo stacks live exclusively in client memory. Neither `redb` nor the WebSocket protocol persists or syncs history stacks.
* **Room-Scoped Shared Timeline:**
  * Because all connected clients view the same `active_scene_id`, each client maintains a single global (room-scoped) undo/redo stack covering both scene-level actions (token move, variant switch, create/delete) and room-level actions (`SetActiveScene`).
  * Executing undo or redo emits a standard mutation command over WebSocket, flowing through the normal server validation, version-increment, broadcast, and dirty-flush pipeline.
* **Version Preconditions & Truncation-on-Conflict:**
  * Each local undo entry records `(target_id, expected_post_version, inverse_mutation)` (checking `room.version` for scene switches, `scene.version` for scene-wide changes, or `entity.version` for individual tokens).
  * **Self-Echo Handling:** When the server broadcasts a delta originating from the local client, update the entry's expected version watermark rather than treating the echo as a peer conflict.
  * **Conflict Invalidation:** When an incoming delta from another peer mutates an entity/room referenced in the local undo stack (raising its version past `expected_post_version`), truncate the undo stack from that conflicting entry upward (and clear the redo stack) rather than punching holes in the middle of the stack.
  * **Precondition Check on Undo:** Before dispatching an undo inverse mutation, verify the target still exists and matches `expected_post_version` (or `!exists` when undoing a deletion). Clear the redo stack whenever a new local mutation is pushed.

---

## 4. Rejected Approaches
* **External Relational Database (PostgreSQL) & SQL Migrations:** Rejected to avoid multi-container operational overhead, schema migration tooling, and connection pooling for a single-pod personal deployment.
* **Hand-Rolled Multi-File Protobuf Snapshots (`room.pb` + `scenes/*.pb` + `.bak` rotation):** Rejected because maintaining cross-file consistency, temp-file atomic renames, and orphan cleanup reimplements database journaling poorly compared to `redb` transactions.
* **Single Monolithic `runtime.pb` Including Blobs:** Rejected because embedding multi-megabyte battlemaps inside a single Protobuf file causes severe serialization and write amplification on minor metadata/token updates.
* **Mounting S3 FUSE/CSI Across All of `/data`:** Rejected for `redb` / mutable state files because object storage lacks true POSIX atomic `rename()` semantics and turns periodic state flushes into high-latency HTTP calls. Only `/data/blobs/` is S3-mount compatible.
* **Server-Persisted Global Undo/Redo Log:** Rejected due to high write churn on minor token nudges, schema bloat, and unpredictable `Ctrl+Z` behavior when multiple players edit concurrently.
* **Silent Step-Skipping on Conflicting Undo Entries:** Rejected because removing middle entries silently shifts the user's mental count of recent actions; truncating from the conflict point upward keeps remaining undo history contiguous and bounded.

---

## 5. Implementation Latitude
* **Schema & Protobuf Definitions:** Exact `.proto` package layout, message field numbers, `oneof` mutation variants, and `redb` table key/value encodings (e.g., UUID strings vs. 16-byte raw UUIDs).
* **Concurrency Primitives:** Choice between a dedicated persistence worker channel (`mpsc` / `watch`) or `Arc<Database>` with `tokio::task::spawn_blocking` for debounced flushes and on-demand scans.
* **Client State & UI Plumbing:** Frontend state container structure, WebSocket reconnect/resync backoff strategy, and optional non-intrusive toast/feedback when an undo step is invalidated by a peer edit.
* **Blob Serving & Caching:** HTTP cache headers (`Cache-Control: immutable`), MIME/extension validation, and client-side texture/URL caching implementation.

---

## 6. Verify Against Codebase
* **Existing Crate & Build Setup:** Check `Cargo.toml`, `build.rs`, and existing `.proto` files to align with current `prost`/`tonic`, `tokio`, `redb`, and WebSocket framework versions (e.g., `axum`, `actix-web`, or `warp`).
* **Existing Asset & Scene Types:** Inspect any existing `Scene`, `Map`, `Token`, or `Room` structs/messages to ensure `version` fields, `map_id` references, and `TokenAsset` variant arrays map cleanly onto existing code.
* **Authentication / Client Identity:** Verify how connected clients are identified on WebSocket sessions (needed so clients can distinguish their own mutation echoes from peer mutations during undo conflict checks).
* **Data Directory & K8s Manifests:** Confirm the configured mount path (assumed `/data`) and existing `SIGTERM` shutdown hooks in the server entrypoint and Kubernetes deployment manifests.