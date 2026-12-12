# Map upload (revised)

Date: 2026-12-12
Status: Accepted

Replaces [map upload](2026-12-12-map-upload.md), which served the map from a
single, uncacheable URL.

## Context

A map image dropped from the desktop is sent to the backend, which hands it to
everyone in the room. Exported battle maps can be large detailed PNGs. Remote
players download each map through the host's upload, so a map should never
be sent to the same browser twice.

## Decision

- **`PUT /api/map` with the raw image as the body.** There is one current
  map; a new upload replaces it.
- **At most 50 MiB.** Larger bodies get `413 Payload Too Large`.
- **PNG, JPEG and WebP only**, recognised by the file's leading bytes rather
  than the `Content-Type` header. Anything else gets
  `415 Unsupported Media Type`.
- **Maps are named by the SHA-256 of their bytes** and served at
  `GET /api/map/<64 lowercase hex digits>` with
  `Cache-Control: public, max-age=31536000, immutable`. The room's
  [WebSocket](2026-12-12-websocket-protocol.md) tells browsers which id is
  current.

## Alternatives considered

- **Multipart form `POST`.** Needs an extra axum feature and gains nothing for
  a single file.
- **Numbered versions (`/api/map/1`, `/api/map/2`, …).** Numbers restart with
  the server, so a URL cached forever could later name a different image.
  They also give no reuse when the same image is dropped again.
- **A single URL that is never cached.** Every page load downloads the map
  again.

## Consequences

- The same image always has the same URL, so dropping it again, or going back
  to it, costs nothing to browsers that already have it.
- Hashing a 50 MiB upload takes a fraction of a second; it runs off the async
  threads.
- Only the current map is kept, so an old id gets `404` until a map library
  exists. Storing images on disk under their hash fits that later.
