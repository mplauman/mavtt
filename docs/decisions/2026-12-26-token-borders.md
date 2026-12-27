# Token borders

Date: 2026-12-26
Status: Accepted

## Context

Tabletop tokens often need circular or decorative frames around portrait art.
Because tokens can be dropped in bulk, resized later, or edited with a different
frame, baking a border into an image without keeping the original art would
prevent re-framing. At the same time, border frames themselves are reusable
library assets, not playable tokens, so they should not clutter the Asset Rail
during live play.

## Decision

- **Separate border asset store.** Reusable borders (`BorderAsset`) are stored
  in `room.redb` alongside border images in `borders/<sha256>` and thumbnails
  in `thumbs/borders/<sha256>` via `/api/border`. Borders are excluded from the
  live-play `AssetRail`; they are managed in `/assets/` (`Borders` tab) and
  created or edited inline from `TokenDialog`.
- **Interactive border alignment and cutout mask (`BorderDialog`).** Each border
  is aligned to a unit square in `BorderDialog`, with an interactive cutout mask
  supporting `"flood"` perimeter fill (clicking outside/inside regions to define
  the portrait window) and a `"circle"` fallback. Borders may overhang the unit
  square arbitrarily; on save, the client tightly trims the union of
  `(visible border ∪ mask)` to keep baked tokens compact while preserving
  overhangs via the resulting transform.
- **Client-side token baking.** `TokenDialog` includes an unobtrusive border
  picker (defaulting to the most recently used border) with a live overhang
  preview and bakes the framed token PNG on the client before sending
  `CreateToken`, `AddVariants`, or `SizeToken`. Bulk token uploads in
  `/assets/` auto-bake using the MRU border when one is selected.
- **Non-destructive variant retention.** Each token `Variant` keeps
  `source_image_id`, `source_transform`, `border_id`, and `framing_edited`
  alongside its baked `image_id` and `transform`. Retaining the unbaked source
  and framing lets users re-open `TokenDialog` to swap borders or adjust framing
  without quality loss, and preserves clean framing metadata for future ML
  token-framing training data.

## Alternatives considered

- **Server-side compositing on demand or at upload.** Rejected: requires image
  processing and font/canvas parity in the Rust backend and prevents live
  previewing of overhangs and cutout masks while panning and zooming in
  `TokenDialog`.
- **Storing borders as tokens or showing them in `AssetRail`.** Rejected:
  borders are framing templates rather than placeable game pieces, and showing
  them in the rail would add noise during play.
- **Destructive baking (overwriting the source image).** Rejected: users could
  not change borders, adjust portrait crop, or resize without re-uploading the
  original image, and source framing data would be lost.

## Consequences

- `PUT /api/token` stores both unbaked source images and baked variant images;
  startup cleanup retains any token image referenced as either `image_id` or
  `source_image_id` on a variant.
- Changing or deleting a `BorderAsset` does not automatically re-bake existing
  tokens; existing variants keep their baked `image_id` until re-edited in
  `TokenDialog`.
- Re-opening `TokenDialog` on a framed variant fetches `source_image_id` and
  restores `source_transform` and `border_id` seamlessly.
