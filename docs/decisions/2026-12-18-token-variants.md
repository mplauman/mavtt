# Token variants

Date: 2026-12-18
Status: Accepted

## Context

The [asset library](2026-12-13-asset-library.md) lets a token have several
images, alternate art for variety that shares the token's size and details.
Tokens had a single image and one fit for it
([size](2026-12-17-token-size.md)), and placements named only their token.

## Decision

- **A token holds one or more variants**, in the order they were added. Each
  has a server-assigned id (`uint64` from 1, room-wide), its image and its own
  transform from footprint to image pixels. The footprint stays on the token.
  This replaces the token-wide transform in [Token
  size](2026-12-17-token-size.md); the rest of it holds.
- **An image belongs to at most one token**, as any of its variants, as in
  [token upload](2026-12-17-token-upload.md). `TokenUploaded.has_token` says
  whether it already does.
- **`CreateToken` makes a token with one variant.** `AddVariants` adds images
  to an existing token, each with its fit; the server drops entries for images
  it doesn't hold, images that already have a token, and unusable transforms.
- **`RemoveVariant` removes the variant, its image and its placements on every
  scene**, as deleting a token does. A token's last variant can't be removed:
  delete the token instead.
- **`SizeToken` sets the footprint and the fit of each variant it names**;
  variants it leaves out keep their fit. It is ignored if any named transform
  is unusable.
- **Every change to a token's variants or size is a `TokenChanged`** with the
  whole token. Clients drop placements of variants it no longer has.
- **A placement names its variant**, and `PlaceToken` must name one of the
  token's. The client picks one at random when a token is dragged onto the
  map; redoing a placement puts back the same variant.
- **In the Asset Rail**, images dropped on a token open the sizing dialog at
  the token's size, fixed, stepping through them all, and become variants on
  confirm. Editing a token steps through every variant at one shared size,
  without Skip. Expanded, a token with several variants shows their count,
  which opens a flyout listing them, each with a remove button that asks to
  confirm.
- **Removing a variant isn't undoable**, like the rest of
  [asset editing](2026-12-18-asset-editing.md). Clients forget undo steps for
  a removed variant's placements.

## Alternatives considered

- **Naming variants by their image's hash.** No new ids, but every placement
  would carry 32 bytes, and an image would stand for two things.
- **The server picking the variant.** One less field to check, but redo needs
  the same variant back, so the client has to name it anyway.
- **One fit per token.** Simpler, but art from different sources is rarely
  framed alike.
- **Removing the last variant deletes the token.** One action fewer, but a
  remove button that deletes the whole token is a surprise.

## Consequences

- Older clients can't read the new messages, so the protocol version went up.
- Swapping a placed token to another variant is left for later.
- Skipping a variant while resizing isn't possible; a resize that skipped one
  would leave its fit sized for the old footprint.
