# Image build

Date: 2026-12-12
Status: Accepted

## Context

The project ships as one Docker image (see
[deployment shape](2026-12-12-deployment-shape.md)) that runs with a plain
`docker run`.

## Decision

- **A multi-stage Dockerfile.** A Node stage builds the static export, a Rust
  stage builds the backend, and a small runtime stage holds only the binary and
  the exported files.
- **The runtime base is
  [distroless `cc`](https://github.com/GoogleContainerTools/distroless).** It
  has glibc and no shell or package manager.
- **Configuration comes from environment variables** (e.g. `PORT`), with
  defaults that work out of the box.

## Alternatives considered

- **debian-slim.** Has a shell for debugging, but it is larger and has more to
  patch.
- **A static musl binary on `scratch`.** Smallest, but musl builds can be
  slower and need care with C dependencies such as SQLite.

## Consequences

- There is no shell in the running container. Debug with `docker cp`, logs, or
  a temporary debug image.
- The [development environment](2026-12-12-development-environment.md) reuses
  the toolchain stages, so dev and production use the same versions.
