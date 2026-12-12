# Deployment shape (revised)

Date: 2026-12-12
Status: Accepted

Replaces [deployment shape](2026-12-12-deployment-shape.md), which committed to
SQLite before storage had been thought through.

## Context

The README promises a self-hosted Docker image that Just Works. The app is an
interactive map that runs in the browser: there is no SEO, no accounts, and
live state comes from the backend. Each running server is one room, so
everyone in a room must see the same state as it changes.

## Decision

- **One Docker image.** The Rust backend serves the frontend, the HTTP API and
  the WebSocket from a single process on a single origin.
- **The frontend is a Next.js static export** (`output: 'export'`). It is built
  to static files at image build time and served by the backend. There is no
  Node runtime in production.
- **WebSocket for live room state** (token moves, scene changes), because the
  server has to push updates to every participant. **Plain HTTP** for
  everything else: image uploads and reading or writing the library.
- **The backend runs as a single instance.** All server state, images
  included, lives on one persistent volume; how it is stored there gets its own
  decision. In Kubernetes this is a StatefulSet with one replica; elsewhere it
  is `docker run` with a volume.

## Alternatives considered

- **Next.js as a Node server, with separate replicas for the frontend and the
  backend.** Rejected: server rendering buys nothing for this app, and it
  means two images, CORS, and a second backend waiting to happen in API routes.
- **Multiple backend replicas.** Rejected for now: it would need a message bus
  between pods for real-time updates, plus storage that every pod can share.
  Scaling a StatefulSet would give each pod its own volume, not a shared one.

## Consequences

- Next.js features that need a server are off limits: server components that
  fetch data, API routes, middleware, and built-in image optimisation.
- The backend can keep room state in memory and broadcast directly to its
  connected clients.
- Storage only has to work for one process on a local volume.
- Running more than one backend instance requires a new decision record that
  replaces this one.
