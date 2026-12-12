# Development environment

Date: 2026-12-12
Status: Accepted

## Context

Development should work on any machine with only Docker and Make installed,
without installing Rust or Node on the host. During development the frontend
runs on `next dev` for hot reload, but a static export cannot use Next.js
rewrites, even under `next dev` (see the
[static exports guide](https://nextjs.org/docs/app/guides/static-exports#unsupported-features)).
API calls still need to reach the backend.

## Decision

- **Tools run in a container.** A `dev` stage in the project Dockerfile holds
  the toolchains. It reuses the same toolchain stages as the production image.
  `compose.yaml` runs the backend and `next dev`, with the repo mounted at
  `/workspace`.
- **Build output and caches live in named volumes** (`target/`, the cargo
  registry, `node_modules`), not on the bind mount.
- **The dev stage runs as a non-root user** and keeps tools in the image, so a
  [Dev Container](https://containers.dev/) definition can be added on top later.
- **A [Caddy](https://caddyserver.com/) container is the single entry point in
  development.** It sends `/api/*` and the WebSocket to the backend, and
  everything else to `next dev`. The browser sees one origin, as in
  production.
- **A Makefile** provides the commands (e.g. `dev`, `check`, `test`, `image`),
  and runs them inside the container.
- **Toolchain versions are pinned** by `rust-toolchain.toml` for Rust and by the
  Dockerfile for Node.

## Alternatives considered

- **Tools installed on the host.** Every machine would need the right Rust and
  Node versions.
- **Dev Container spec now.** Its main benefit is IDE integration, which isn't
  needed, and its CLI is installed with npm.
- **`output: 'export'` for builds only, with rewrites in dev.** Not
  documented, and dev would not run in export mode, so export-breaking
  features would only fail at build time.
- **A configurable API address with dev-only CORS.** Adds backend code and
  config that only development uses, and dev no longer matches production.
- **The backend proxying to `next dev`.** Same single origin, but a dev-only
  proxy, including hot reload's WebSocket, to write and maintain in Rust.

## Consequences

- First builds are slow. Named volumes keep later builds fast.
- Host editor tooling that needs a local toolchain (e.g. rust-analyzer) won't
  find one.
- Caddy is dev-only. Nothing in the app depends on it, and it is not in the
  production image.
