# Server-made thumbnails

Date: 2026-12-20
Status: Accepted

## Context

The Asset Rail shows scenes, maps, and tokens as small icons (40px, and 56px in
the variant flyout). Serving full-resolution map and token images directly
forces every client to download and decode up to 50 MiB per map just to render
the rail, exhausting browser memory when a room has large maps and dozens of
assets.

## Decision

- **Generate thumbnails on the backend** using the `image` crate (with only
  `png`, `jpeg`, and `webp` features enabled).
- **Bound thumbnails to 128×128**, preserving aspect ratio and never upscaling
  smaller images, so 40px and 56px rail icons stay sharp on 2× displays.
- **Encode opaque images as JPEG and images with alpha as WebP**, keeping map
  thumbnails to a few kilobytes while preserving transparency on tokens.
- **Serve under `/api/map/<id>/thumb` and `/api/token/<id>/thumb`**,
  cacheable forever, stored on disk under `thumbs/maps/` and `thumbs/tokens/`
  and deleted alongside their source images.
- **Generate eagerly on upload and lazily on first request**, so existing
  rooms without pre-generated thumbnails backfill seamlessly, falling back to
  the original image if decoding fails.

## Alternatives considered

- **Client-generated thumbnails at upload time.** Avoids a server image
  library, but wouldn't cover images already stored on disk and adds upload
  complexity.

## Consequences

- The backend binary includes `image` (PNG, JPEG, WebP) and decodes uploaded
  images once in a blocking task to build thumbnails.
- The Asset Rail only downloads and decodes tiny thumbnails, keeping browser
  memory low regardless of map resolution or asset count.
