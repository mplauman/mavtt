# Map upload

Date: 2026-12-12
Status: Superseded by [map upload (revised)](2026-12-12-map-upload-revised.md)

## Context

A map image dropped from the desktop is sent to the backend, which hands it to
everyone in the room. Exported battle maps can be large detailed PNGs.

## Decision

- **`PUT /api/map` with the raw image as the body**, and `GET /api/map` to
  fetch it. There is one current map; a new upload replaces it.
- **At most 50 MiB.** Larger bodies get `413 Payload Too Large`.
- **PNG, JPEG and WebP only**, recognised by the file's leading bytes rather
  than the `Content-Type` header. Anything else gets
  `415 Unsupported Media Type`.

## Alternatives considered

- **Multipart form `POST`.** Needs an extra axum feature and gains nothing for
  a single file.
- **A lower limit (25 MiB).** Rejected: detailed 4k PNG exports can come close
  to that.

## Consequences

- Detecting the type from the bytes needs no image library, but the backend
  does not check that the image is valid beyond its header.
- The browser can send a dropped `File` as the request body as it is.
