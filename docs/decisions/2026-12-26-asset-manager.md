# Dedicated asset manager (`/assets`)

Date: 2026-12-26
Status: Accepted

## Context

The [Asset Rail](2026-12-13-asset-library.md) sits over the live-play map and is
designed for finding tokens or scenes and doing quick one-off drops or edits
during session prep and play. Long-term upkeep of a large library—importing
dozens of images at once, bulk-tagging collections, bulk-resizing or deleting
assets, and finding untagged or unused items—doesn't fit a narrow map overlay.

Because library upkeep doesn't happen at the same time as live play, giving it
its own URL keeps the table UI minimal while letting the manager use standard
scrollable HTML layout and controls.

## Decision

- **Separate static page at `/assets/` (`app/assets/page.tsx`).** `next.config.ts`
  sets `trailingSlash: true` so the static export writes `out/assets/index.html`,
  which `ServeDir` serves at `/assets/` (and redirects `/assets` to `/assets/`).
- **Keep the `AssetRail` on `/` as-is**, adding a small header link that opens
  `/assets/` in a new tab.
- **Photo-library presentation and Google Photos selection model.** Assets
  appear in a filterable thumbnail gallery (`All`, `Tokens`, `Maps`, `Scenes`,
  `Untagged`, `Unused`, collection chips, and search). When nothing is selected,
  clicking a tile opens its detail/edit dialog; clicking a tile's corner checkbox
  enters selection mode, where clicking tiles toggles selection (`Shift`+click
  for range) and a sticky bar provides bulk collection edits, token resizing,
  and bulk deletion.
- **Non-blocking bulk import.** Dropped or selected map images upload via
  `PUT /api/map` (picking up ML-estimated grids where available), and token
  images upload via `PUT /api/token` and auto-fit to `1×1` with guessed names
  (tagged with the active collection filter if one is set), leaving per-item
  tweaks for afterward via `AlignDialog` and `TokenDialog`.
- **Connect over `/api/ws` without `Join`.** The server sends `Snapshot` and
  accepts library commands without `Join`, so managing assets requires no name
  prompt and does not add a participant to the Party Pill.

## Alternatives considered

- **Replacing the rail's edit/import UI completely.** Rejected: mid-session
  drops and quick one-off tweaks in the Asset Rail are still useful during prep
  and play.
- **Embedding a large modal manager inside `/`.** Rejected: competes with the
  canvas-first live-play layout and forces modal/overlay constraints onto a
  full-page task.
- **Adding dedicated bulk-mutation endpoints over HTTP.** Unneeded for now:
  reusing the WebSocket keeps live tabs in sync with zero protocol changes.

## Consequences

- No `ProtocolVersion` or `StoredData` bump is needed.
- Both `/` and `/assets/` share `connectRoom`, `AlignDialog`, `TokenDialog`,
  `CollectionPicker`, and upload/search helpers.
- Static exports emit directory-based paths (`assets/index.html`), so links to
  the asset manager use `/assets/`.
