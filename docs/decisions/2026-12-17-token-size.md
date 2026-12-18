# Token size

Date: 2026-12-17
Status: Superseded by [Token variants](2026-12-18-token-variants.md)

## Context

Tokens are about to be placed on maps, where each should cover the right
squares: one for a person, four for a large creature. Token art is rarely
cut to its squares: there is padding, a frame, or a creature that spills past
its base. Someone has to say how each image fits, once, when the token is
added.

## Decision

- **A token has a footprint of `width` × `height` squares.** The wire allows
  any finite size above 0 in each direction; the sizing dialog offers square
  footprints from ½×½ to 4×4, starting at 1×1.
- **A token carries a transform from footprint space to image pixels**, a
  row-major 3×3 matrix like the [grid transform](2026-12-16-grid-transform.md).
  Footprint space has one unit per square and spans (0, 0) to (width, height).
  Placing a token can then chain footprint → image with the map's own
  grid → map → screen.
- **Both belong to the token** and are set when it is made (`CreateToken`);
  the server ignores sizes that aren't finite numbers above 0, and
  transforms that aren't usable as for grids. They can't be changed yet.
- **The sizing dialog opens after new images are dropped on the Asset Rail**,
  before anyone sees them, and steps through them like the alignment dialog
  (Next, Skip, Confirm, Cancel). It frames the footprint in the middle of a
  fixed-size preview, fits the image to that frame to start with, and the
  user pans and zooms the image until it sits in its squares.

## Alternatives considered

- **Size only, with the whole image stretched over the footprint.** Simplest,
  but padded or framed art would sit too small in its squares.
- **A scale and offset instead of a matrix.** Enough for the dialog as it is,
  but a second shape of transform beside the grid's, with its own maths.
- **Asking for the size when the token is placed.** Every placement would
  need it again, though the size belongs to the creature.

## Consequences

- Images that already have a token skip the dialog, so a token's size and fit
  can only be changed by restarting the room, until editing tokens lands.
- The dialog only offers square footprints; long tokens (e.g. a cart) need a
  way to pick width and height apart.
