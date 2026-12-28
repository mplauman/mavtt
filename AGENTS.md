# Agents

Review the [README](README.md) for project goals and context.

## Repository layout

Each area has its own `AGENTS.md`. **Always** read it when starting work there.

- `frontend/` - [Next.js/TS web application](frontend/AGENTS.md)
- `backend/` - [Rust server](backend/AGENTS.md)
- `proto/` - [shared protobuf schema](proto/AGENTS.md)
- `docs/` - [Architecture and runbooks](docs/README.md)
- `roadmap/` - [Planned work, inbox and unreviewed proposals](roadmap/AGENTS.md)
- `ml/` - [Machine learning pipelines](ml/AGENTS.md)

## Ground rules

- Respect the [README's](README.md#non-goals) non-goals
- Ask before adding dependencies
- **Always** work on a branch off `main` and merge via PR
- Commit messages and PR titles follow
  [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/#specification),
  scoped by area: `frontend`, `backend`, `docs`, `roadmap`, `ml`
  - Omit the scope for changes that span multiple areas (docs and roadmap
    updates that accompany a change don't count)
  - Include a `Co-Authored-By: <Agent or Model> <noreply-email>` trailer when
    an agent authors or co-authors the commit (for example, the active
    agent/model name and its provider's `noreply@` address)

## Definition of done

A change is done when:

- It follows the ground rules of every area it touches, and their checks pass
- Tests cover the change and pass
- `docs/` is updated where [Documentation](#documentation) requires it
- What was and wasn't verified is stated in the handoff **and** a human has
  accepted the changes
- The [roadmap](roadmap/README.md) has been updated when necessary

## Deployment shape

The project is a single Docker image. The Rust backend serves a static Next.js
export, an HTTP API, and a WebSocket.

The backend is single-instance [by design](docs/decisions/2026-12-12-deployment-shape-revised.md).

## Commands

Run from the repo root. See the [Makefile](Makefile) for the full list.

- `make check` - format, lint, type-check and build (`backend/` and `frontend/`)
- `make test` - run `backend/` and `frontend/` tests (`ml/` uses its own checks
  in [ml/AGENTS.md](ml/AGENTS.md))
- `make dev` - run at http://localhost:8080, reloading the frontend as it's
  edited; the backend doesn't reload, so changes to it or the protobuf schema
  need `make down && make dev`
- `make data-clean` - delete the dev environment's stored room and images

## Documentation

When a change affects the data model, the API, real-time behaviour, or a past
decision, update `docs/` in the same change. See [docs/AGENTS.md](docs/AGENTS.md)
for how.
