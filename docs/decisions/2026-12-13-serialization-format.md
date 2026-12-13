# Serialization format

Date: 2026-12-13
Status: Accepted

## Context

The [WebSocket protocol](2026-12-12-websocket-protocol.md) already uses
protobuf, with a schema in [`proto/`](../../proto) that generates code for the
backend and the frontend. Persistence is coming, and the
[deployment shape](2026-12-12-deployment-shape-revised.md) keeps all server
state on one volume, so data will be written to disk and read back by later
builds. More formats will be needed as the HTTP API grows.

## Decision

- **Binary protobuf is the default serialization format** for everything:
  the WebSocket, data on disk, and any other place data is encoded. A decision
  that uses a different format must say so explicitly.
- **The schema in `proto/` is the single source of truth** for those formats.
  Types are generated from it, never written by hand.
- **The rules for changing the schema apply to stored data too:** add fields
  freely, and never reuse or renumber a field.

Images and other files uploaded by users are not serialized, so they keep their
own formats.

## Alternatives considered

- **Protobuf's JSON mapping on disk.** It keeps stored data readable without
  tools, but needs another dependency for the backend, and the binary data can
  always be decoded with the schema in this repo.
- **Plain JSON or another format on disk.** Rejected: the types would be
  written twice, with nothing but tests keeping them in step with the schema.

## Consequences

- Stored data can't be read or edited by hand; inspecting it needs a tool that
  decodes it with the schema (e.g. `protoc --decode`).
- Data on disk has to stay readable by later builds, so a schema change that
  breaks it needs a migration, not just a new `PROTOCOL_VERSION_CURRENT`.
- How data is laid out on the volume (files, a database, or something else) is
  still undecided and belongs to persistence.
