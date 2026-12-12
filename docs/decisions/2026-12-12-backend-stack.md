# Backend stack

Date: 2026-12-12
Status: Accepted

## Context

The backend serves the static frontend, an HTTP API and a WebSocket from one
process (see [deployment shape](2026-12-12-deployment-shape.md)). It needs a
web framework, a way to serve the frontend files, and a testing approach.

## Decision

- **[axum](https://github.com/tokio-rs/axum)** on tokio for HTTP and the
  WebSocket.
- **The frontend is served from a directory on disk** with `tower-http`'s
  `ServeDir`. An environment variable sets the path.
- **Tests call the router in-process** with `tower::ServiceExt::oneshot`, with
  no listening socket. WebSocket tests bind a random local port and connect a
  real client.

## Alternatives considered

- **actix-web.** Just as capable, but it has its own runtime model. axum stays
  closer to plain tokio and tower, and covers HTTP and WebSocket in one crate.
- **Embedding the frontend in the binary.** That gives a single file to ship,
  but the Docker image already does that, and every frontend change would
  need a Rust rebuild.

## Consequences

- The image copies the static export next to the binary and sets its path.
- Most tests need no network, so they run fast and in parallel.
