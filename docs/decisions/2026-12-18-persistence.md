# Persistence

Date: 2026-12-18
Status: Accepted

## Context

The room was held in memory and lost on restart, so every session started by
adding maps and tokens again. The library is meant to build up over long use,
with many scenes and tokens. The [deployment shape](2026-12-12-deployment-shape-revised.md)
gives one process one volume, and the
[serialization format](2026-12-13-serialization-format.md) left how data is
laid out there to this decision. Maps, once aligned, are also wanted as
training data for estimating grids.

## Decision

- **Records go in an embedded [redb](https://github.com/cberner/redb)
  database**, `room.redb` in the data directory. One table each for maps
  (keyed by their SHA-256, holding the grid), scenes and tokens (keyed by
  their ids), and one record for the room: the current scene and the id
  counters, so ids are never reused. Values are protobuf messages from
  [`store.proto`](../../proto/mavtt/v1/store.proto). Players and `seq` are not
  stored.
- **Images are files**, named by their SHA-256 under `maps/` and `tokens/`,
  written once on upload (to a temporary file, then renamed) before the upload
  is answered. The server reads them from disk to serve them; it doesn't keep
  them in memory.
- **Changes are saved about a second after they are made**, in one
  transaction holding only the records they touched, and again on shutdown.
  A crash can lose the last second. Saving happens on its own thread, never
  on the async threads, and a failed save is retried.
- **The stored room carries a version.** A build opens data of its own
  version or older, running each migration in turn inside the opening
  transaction; it refuses newer or unreadable data rather than start empty and
  write over it. A schema change that breaks stored data adds a migration.
- **Startup tidies up:** token images no token uses are deleted, a map file
  without a record gets the default grid, and a record without its file is
  dropped.
- **Deleting a scene keeps its map and grid**, for new scenes or as training
  data. This replaces `DeleteScene` removing the map image in
  [asset editing](2026-12-18-asset-editing.md); the rest of it holds.
- **`DATA_DIR` sets the data directory**: `data` by default, `/data` in the
  image. Development keeps it in the `mavtt-dev-data` volume;
  `make data-clean` deletes it, and `make clean` deletes it with every other
  volume and build output.
- **The room still holds every record in memory** while it runs, since a
  `Snapshot` carries the whole library. The tables are laid out so that can
  change without touching storage.

## Alternatives considered

- **One protobuf file for the whole room, rewritten on each save.** No
  dependency, but every token move rewrites the whole library, which grows
  without bound.
- **SQLite or PostgreSQL.** SQL and its migrations buy nothing for records
  only ever read by key, and PostgreSQL is a second container.
- **Images inside the database.** One file to back up, but every map would
  be copied through transactions, and images couldn't later go on object
  storage by themselves.
- **Writing every change at once.** Nothing lost on a crash, but a drag sends
  a move on every pointer move.

## Consequences

- One new dependency, redb, with no dependencies of its own.
- The volume grows with every map ever uploaded; nothing deletes them yet.
- Data written by a build can't be read by an older one once a migration has
  run.
- Inspecting stored data needs a program that opens redb and decodes the
  values with the schema.
