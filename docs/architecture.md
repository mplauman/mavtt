# Architecture

Describes the **current state** of the project. To learn **why** it is shaped
this way, see [decisions](README.md#decisions).

## Backend

The [backend](../backend/src/lib.rs) serves the API under `/api` and the
frontend's static files for every other path.

It holds the current map image in memory: a new upload replaces it, and it is
lost on restart.

### API

- `GET /api/hello` - a plain-text greeting
- `PUT /api/map` - replace the map with the raw image in the body: PNG, JPEG
  or WebP, at most 50 MiB ([decision](decisions/2026-12-12-map-upload.md));
  `204` on success, `413` if too large, `415` if not a supported image
- `GET /api/map` - the current map image, or `404` if there is none

## Frontend

The [frontend](../frontend/app/page.tsx) is a single page showing the map,
rendered in the browser only.

- [`MapView`](../frontend/app/map/map-view.tsx) loads the map and uploads any
  image dropped onto the page
- [`MapCanvas`](../frontend/app/map/map-canvas.tsx) draws it with PixiJS
  ([decision](decisions/2026-12-12-map-rendering.md)): drag to pan, wheel or
  pinch to zoom toward the cursor, `0` to fit the map to the window
- [`camera.ts`](../frontend/app/map/camera.ts) holds the pan and zoom maths,
  independent of PixiJS

## Development

[Caddy](../Caddyfile) serves http://localhost:8080. It sends `/api/*` to the
backend and everything else to `next dev`.
