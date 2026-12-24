# Frontend maintainability

## Status

Untriaged proposal. This is a set of review findings and candidate work, not a
specification or a commitment to refactor every listed module.

## Context

The frontend is a strict TypeScript Next.js app built as a static export. It
uses React 19, PixiJS for the map canvas, and Vitest with Testing Library.
Keeping the code easy to understand and change is important as features are
added by both people and coding agents.

The current frontend baseline was healthy: 28 Vitest files and 305 tests
passed, as did TypeScript typecheck and ESLint. The review did not find
TODO/FIXME/HACK markers, unsafe `any` casts, lint suppressions, or console
logging in frontend source.

## Findings

- Several modules combine distinct responsibilities and are comparatively
  large: `app/room/room.ts` (~670 lines) owns WebSocket transport, protocol
  message handling, in-memory state, commands, and undo/redo integration;
  `app/rail/asset-rail.tsx` (~882 lines) combines focus/filter UI, drag/drop,
  uploads, asset rendering, editing, and deletion flows; and
  `app/map/map-view.tsx` (~378 lines) coordinates map interactions, image
  loading, drag/drop, uploads, and scene creation. `app/map/map-canvas.tsx`
  (~519 lines) combines Pixi lifecycle, pointer interaction, drawing, camera
  behavior, and image/texture management.
- `app/room/room-view.tsx` has many forwarding callbacks between the room
  client and child components. This may be a useful seam for a typed controller
  hook, but the extraction should be justified by simpler ownership or more
  direct tests, not line count alone.
- The canvas manages asynchronous image decoding, Pixi textures, an
  application/ticker, a `ResizeObserver`, pointer state, and animation frames.
  The lifecycle is worth a focused audit for stale completions, error paths,
  and cleanup before changing its architecture.
- Vitest reports that jsdom setup across 28 files took about half of measured
  test time. This is a potential test-runtime improvement, but sharing an
  environment or disabling isolation should only be considered after
  confirming tests do not leak state.
- Installing from the existing lockfile surfaced peer dependency warnings:
  ESLint 10 is outside the stated supported range of several ESLint plugins
  pulled through `eslint-config-next`. Lint currently passes, but compatibility
  should be checked before changing tool versions.

## Candidate work

### 1. Establish smaller, explicit module boundaries

Refactor incrementally, preserving behavior and public component/callback APIs:

- For the room client, distinguish transport/reconnect lifecycle, protocol
  message-to-state updates, and outgoing commands. Keep undo/history behavior
  covered and colocated with the state it mutates.
- For the asset rail, consider isolating upload/import, focus/filter behavior,
  asset tiles/sections, and edit/delete dialogs.
- For map view and canvas, distinguish map-level interaction and upload
  orchestration from Pixi rendering and resource lifecycle.

Do not extract code solely to make files shorter. Prefer seams that clarify
state ownership, reduce coupling, or enable focused tests.

### 2. Consolidate repeated interaction patterns where they are truly shared

Review file drag and image upload behavior in the map view and asset rail.
Reuse existing helpers and drag payload utilities where behavior matches.
Extract a shared upload state/helper only if it can represent the distinct map
and token validation, error messages, and follow-up workflows without obscuring
them or introducing broad abstractions.

### 3. Make state and lifecycle invariants testable

Document and test the boundary between server-authoritative room state,
optimistic local movement, and UI-only state. Add focused tests when moving
code, especially for reconnect/snapshot sequencing, held token moves,
undo/redo conflicts, upload failures, and resource cancellation/replacement.
Audit canvas cleanup before deciding whether lifecycle code needs a hook or
other extraction.

### 4. Improve test feedback and tooling compatibility

Measure the test runtime before changing Vitest isolation or environment
configuration. Check ESLint 10 compatibility with the current Next.js config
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

The direct frontend commands passed: `npm run test` (28 files / 305 tests),
`npm run typecheck`, and `npm run lint`. The repository `make test` and
`make check` wrappers could not start because the environment's Docker CLI did
not accept the `docker compose build -q` invocation. A production build was
not part of this review.
