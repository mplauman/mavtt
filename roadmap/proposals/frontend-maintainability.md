# Frontend maintainability

## Status

Untriaged proposal. This is a set of review findings and candidate work, not a
specification or a commitment to refactor every listed module.

## Context

The frontend is a strict TypeScript Next.js app built as a static export. It
uses React 19, PixiJS for the map canvas, and Vitest with Testing Library.
Keeping the code easy to understand and change is important as features are
added by both people and coding agents.

The current frontend baseline is healthy: 32 Vitest files and 351 tests
pass, as do TypeScript typecheck, ESLint, and the Next.js static export build
(`make test-frontend` and `make check-frontend`). The codebase still has no
TODO/FIXME/HACK markers, unsafe `any` casts, lint suppressions, or console
logging in frontend source.

Note: this proposal was originally drafted before several recent features
landed (ping mode and pull view, scene-specific grids and custom scale units,
collections on scenes and maps, local player/GM view mode, hidden placed tokens,
and brush-based fog of war). This refresh updates the findings and baseline to
reflect the current code.

## Findings

- Several modules combine distinct responsibilities and have grown meaningfully
  with recent features:
  - `app/room/room.ts` (~979 lines, up from ~670) owns WebSocket transport and
    reconnect/sequence tracking, protocol message handling, in-memory room
    state, outgoing commands, and undo/redo replay for both placed tokens and
    fog strokes/resets.
  - `app/rail/asset-rail.tsx` (~954 lines, up from ~882) combines focus/filter
    UI, collection popovers, file drag/drop, uploads, asset/variant rendering,
    editing, and deletion flows.
  - `app/map/map-canvas.tsx` (~660 lines, up from ~519) combines Pixi
    application/ticker lifecycle, pointer/gesture handling, camera flights,
    grid/selection/ripple/ruler/brush drawing, token texture caching, and
    offscreen `RenderTexture` fog compositing.
  - `app/map/map-view.tsx` (~579 lines, up from ~378) coordinates map image
    fetching, file drop/upload and scene alignment, asset drag-and-drop, the
    pointer tool state machine (`move`, `ruler`, `ping`, `pullHere`, `fog`,
    marquee), player-view token/fog visibility filtering, and floating
    screen-space token visibility controls.
- `app/room/room-view.tsx` (~397 lines) holds ~25 forwarding callbacks between
  the room client and child components, four separate window `keydown`
  listeners, and room-level UI state (`ownGrid`, `ripples`, `pull`, `pullHere`,
  fog brush settings, `view`, `searchOpen`). This may be a useful seam for a
  typed controller hook, but extraction should be justified by simpler
  ownership or more direct tests, not line count alone.
- `app/tools/tool-dock.tsx` (~281 lines) is relatively cohesive, though adding
  ping and fog popovers (and render-time `prevActive !== active` state sync)
  has made it dense enough to watch if more tool modes are added.
- The canvas manages asynchronous image decoding (`createImageBitmap` without an
  error handler for map blobs, and an unbounded `useTextures` cache for token
  images), Pixi textures, a fog `RenderTexture` updated imperatively via refs
  after render (and retained on `fogRtRef` when fog clears), an
  application/ticker, a `ResizeObserver`, pointer state, and `requestAnimationFrame`
  loops for ripples and pull flights. A focused lifecycle audit for stale
  completions, error paths, and cleanup is warranted before changing its
  architecture. (Similarly, `map-view.tsx` does not reset `failedId` when a map
  load succeeds or `mapId` switches away and back.)
- Vitest reports that jsdom setup across 32 files took 53% of tracked test
  time (32.87s total across workers in a 5.55s run). Sharing an environment or
  disabling isolation should only be considered after confirming tests do not
  leak state.
- `npm ci` still surfaces peer dependency warnings: `eslint@10.16.0` is outside
  the stated supported range of `eslint-plugin-import@2.32.0` and
  `eslint-plugin-jsx-a11y@6.10.2` pulled through `eslint-config-next@16.5.1`.
  Lint currently passes, so compatibility only needs attention before changing
  tool versions.

## Candidate work

### 1. Establish smaller, explicit module boundaries

Refactor incrementally, preserving behavior and public component/callback APIs:

- For `app/room/room.ts`, separate transport/reconnect lifecycle (`open`,
  `reconnectDelay`, `lastSeq`) from protocol message-to-state updates and
  outgoing commands, keeping `undo.ts` replay/history colocated with the state
  it mutates.
- For `app/rail/asset-rail.tsx`, consider extracting focus/filter controls
  (`FocusMenu` / `FocusOption`), asset tiles/popovers (`Asset`, `Variants`,
  `AssetCollections`), and edit/delete dialog state, while keeping collection
  and sizing flows clear.
- For `app/map/map-view.tsx` and `app/map/map-canvas.tsx`, distinguish map-level
  tool interaction, visibility filtering, and file upload orchestration from
  Pixi rendering, fog `RenderTexture` management, and texture/bitmap lifecycle.

Do not extract code solely to make files shorter. Prefer seams that clarify
state ownership, reduce coupling, or enable focused tests.

### 2. Consolidate repeated interaction patterns where they are truly shared

Review file drag and image upload behavior in `app/map/map-view.tsx` and
`app/rail/asset-rail.tsx`. For example, `asset-rail.tsx` defines a local
`dragsFiles` helper instead of reusing `hasFiles` from `app/drop/file-drag.ts`,
and both modules manage parallel `uploading` / `uploadError` / `<Notice>` state
with slightly different pre-upload size checks (`map-view.tsx` pre-filters by
`MAX_MAP_BYTES` while `tokens.ts` delegates to `putImage`). Extract a shared
upload helper only if it preserves the distinct map and token validation, error
messages, and follow-up dialog workflows (`AlignDialog` vs. `TokenDialog`)
without obscuring them.

### 3. Make state and lifecycle invariants testable

Document and test the boundary between server-authoritative room state,
optimistic local mutation (`moveTokens`, `removeTokens`, `setTokensHidden`,
`resetFog` vs. request-tracked `placeToken` and `addFogStroke`), and UI-only
state (such as local `player`/`gm` view filtering in `app/room/view.ts` and
`ownGrid`). Add focused tests when moving code, especially for
reconnect/snapshot sequencing, held token moves, undo/redo conflicts (token
edits and fog strokes/resets), upload failures, and resource
cancellation/replacement. Audit canvas and `RenderTexture` cleanup before
deciding whether lifecycle code needs a hook or other extraction.

### 4. Improve test feedback and tooling compatibility

Measure the test runtime before changing Vitest isolation or environment
configuration. Check ESLint 10 compatibility with `eslint-config-next@16.5.1`
and its plugins, then align package versions only if there is a demonstrated
compatibility issue. Avoid adding dependencies unless a separate proposal and
review justify them.

## Constraints and acceptance criteria

- Preserve product behavior unless an intentional behavior change is separately
  discussed and documented.
- Keep strict TypeScript, static export constraints, and existing design
  language.
- Follow `frontend/AGENTS.md`; changes that affect scene undo behavior must
  follow the undo decision and update `undo.ts` as required.
- Add tests for introduced or fixed behavior, not implementation details.
- Validate with frontend tests, typecheck, lint, and production build. Report
  any environment limitations accurately.
- Update `docs/` if implementation changes affect the data model, API,
  real-time behavior, or a past decision.

## Baseline notes

Verified via `make test-frontend` and `make check-frontend`:

- `npm test`: 32 files, 351 passed (5.55s; jsdom setup 53% of tracked time).
- `npm run typecheck`, `npm run lint`, and `npx next build` (static export): all
  passed.
