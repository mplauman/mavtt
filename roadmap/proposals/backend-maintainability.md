# Backend maintainability

## Status

Untriaged proposal. These are review findings and candidate maintenance work,
not a specification or a commitment to refactor every listed area.

## Context

The backend is a Rust 2024 / axum application with a protobuf WebSocket API,
redb persistence, and optional ONNX grid estimation. The review focused on
duplication, module boundaries, Rust conventions, and whether the current
structure will stay approachable as agents add features.

The baseline is healthy in several important ways: dependencies disable default
features and select features explicitly; blocking file, image, and model work
is moved off async request tasks; persistence errors use typed errors; and
behavior is covered at both the pure state-step and HTTP/WebSocket levels.
The accepted command/event design in
[`docs/decisions/2026-12-18-commands-and-events.md`](../../docs/decisions/2026-12-18-commands-and-events.md)
is visible in the implementation and should be preserved.

## Findings

- `backend/src/room.rs` is 2,107 lines. It combines core state types and
  restoration, domain steps for maps/scenes/tokens/players, event publication,
  persistence scheduling, and the `Room` facade; its unit tests occupy another
  large section of the same file. The step pattern itself is coherent, but
  locating a feature's state transition, persistence behavior, and tests in
  this module is becoming costly.
- `backend/tests/app/ws.rs` is 2,076 lines and combines a substantial
  WebSocket test client/server harness with all protocol behavior tests. The
  tests are valuable and cover many cases, but a single file makes navigation
  and targeted ownership harder.
- `backend/src/lib.rs` has two similar image-upload pipelines:
  `store_map` (around lines 248–279) and `store_image` (around lines 293–310)
  both validate image bytes, record upload size, hash the payload, move storage
  to `spawn_blocking`, and map failures to HTTP status codes. Map-specific
  estimation is a legitimate difference; the shared mechanics are a
  reasonable place to reduce drift if the helper remains small.
- `backend/src/grid_estimator.rs` parses `eval_metrics.json` with
  `parse_json_f64` / `parse_json_usize` (around lines 178–194), searching text
  for field names and scanning a numeric prefix rather than parsing JSON
  structure. This is compact, but it is easy for valid JSON with nested or
  repeated keys, or malformed values, to be interpreted differently than
  intended. Current tests cover defaults and a normal metrics file, but not
  malformed or ambiguous inputs.

No clear case of duplicated domain logic or an architectural design flaw stood
out beyond these focused maintenance opportunities. In particular, keep the
pure `State` steps returning events, with `Room` coordinating ordered changes;
replacing that pattern with a larger command framework would add complexity
without a demonstrated need.

## Candidate work

### 1. Clarify module and test boundaries incrementally

Group room behavior by cohesive areas (for example maps/scenes, tokens, and
players) and move the corresponding tests into nearby submodules or test
files. Split the WebSocket integration tests by protocol area while keeping
their shared harness centralized. Preserve private implementation details and
public APIs unless a genuine seam emerges; line count alone is not a reason to
extract abstractions.

### 2. Reduce upload-path drift

Consider a small shared helper for image validation, hashing, storage, and
common failure handling used by both map and token uploads. Keep grid inference
and map/token-specific behavior explicit. Avoid a generic upload framework or
merging the route handlers merely to remove a few lines.

### 3. Parse model metadata as structured data

Replace substring-based parsing with a schema-aware JSON parse and retain
explicit bounds/validation for inference settings. Add focused tests for
malformed JSON, missing and invalid fields, and valid boundary values. The
backend rules require approval before adding a dependency; if `serde_json` (or
another direct dependency) is needed, ask first and keep default features
disabled.

## Constraints and acceptance criteria

- Preserve the documented room, persistence, WebSocket, and single-instance
  behavior.
- Keep the pure state-step/event design and existing in-process HTTP and
  WebSocket testing approach.
- Follow `backend/AGENTS.md`: formatting and clippy must pass, no unsafe code,
  no unapproved lint suppressions, and no dependency additions without
  agreement.
- Add focused tests for behavior changed by a refactor, and run backend tests,
  formatting, and clippy. Update `docs/` only if a change affects the data
  model, API, real-time behavior, or a recorded decision.

## Review baseline

`cargo test` passed: 33 unit tests and 93 HTTP/WebSocket integration tests
(126 total). Formatting and clippy could not be run: the pinned Rust toolchain
has neither `rustfmt` nor `clippy` installed. Installing those components was
not authorized in this environment. No backend source files were changed.
