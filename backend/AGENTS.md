# Backend

Rust backend serving the static frontend, the HTTP API, and the WebSocket.

Nothing has been implemented yet.

## Ground rules

- `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` **must**
  pass
- **Always** add dependencies with `default-features = false` and enable only
  the features in use
  - **Never** enable catch-all features
- **Never** silence lints with `#[allow(...)]` without asking
- **Never** write `unsafe` code
- **Never** make core choices (e.g. web framework, database layer, or testing
  approach) on your own; propose them and record the outcomes in
  [docs](../docs/AGENTS.md) once agreed
