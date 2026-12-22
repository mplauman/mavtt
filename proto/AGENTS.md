# Protobuf schema

Shared protobuf schema used for [serialization](../docs/decisions/2026-12-13-serialization-format.md).

## Ground rules

- **Never** reuse or renumber fields in [`store.proto`](mavtt/v1/store.proto)
  - Breaking changes to stored data require a migration in
    [`store.rs`](../backend/src/store.rs)
  - See [persistence](../docs/decisions/2026-12-18-persistence.md)
- **Always** add a new `.proto` file to
  [`backend/build.rs`](../backend/build.rs)
- **Always** update `docs/` when changing the wire protocol or data model
