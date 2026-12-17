# Token upload

Date: 2026-12-17
Status: Accepted

## Context

Images dropped on the Asset Rail become tokens
([drop target](2026-12-12-desktop-image-drops.md)). Like maps, their images
are sent to the backend and served to everyone. Soon a sizing dialog will fit
each new token to the grid before anyone sees it, much as the alignment dialog
does for maps.

## Decision

- **`PUT /api/token` with the raw image as the body**, separate from
  `PUT /api/map` so each can answer what its own flow needs. It only keeps the
  image, and answers `200` with a protobuf `TokenUploaded`: the image's id, and
  whether the room already has a token for it. Tokens are made from uploaded
  images over the [WebSocket](2026-12-12-websocket-protocol.md)
  (`CreateToken`, with a name taken from the file), leaving room for the
  sizing dialog in between.
- **At most 10 MiB.** Token art is small; larger bodies get
  `413 Payload Too Large`.
- **PNG, JPEG and WebP only**, recognised by their leading bytes, as for maps;
  anything else gets `415 Unsupported Media Type`.
- **Token images are named by their SHA-256** and served at
  `GET /api/token/<64 lowercase hex digits>`, cacheable forever. They are kept
  apart from maps: neither URL serves the other's images.
- **Tokens have their own ids**, assigned by the server like scene ids
  (`uint64` from 1), and refer to their image. One token per image for now:
  dropping an image that has a token again changes nothing.

## Alternatives considered

- **Making the token in the upload itself.** One step fewer, but the file
  name would have to travel in the URL or a header, and the sizing dialog
  would come after everyone had already seen the token.
- **One upload endpoint for every image.** Its answer would have to cover both
  scenes and tokens, and maps and tokens want different size limits.
- **Naming tokens by their image's hash**, like maps. Simpler for now, but a
  token is due to gain variants (several images), so it needs an id of its own.

## Consequences

- An image uploaded but never made a token stays in memory until restart, like
  a map whose alignment is cancelled.
- A token's details (size, variants) belong to the token, not its image.
