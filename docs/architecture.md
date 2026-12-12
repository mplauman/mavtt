# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API under `/api` and the
frontend's static files for every other path.

### API

- `GET /api/hello` - a plain-text greeting

## Frontend

The [frontend](../frontend/app/page.tsx) is a single page that fetches
`/api/hello` and shows the greeting.

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`.
