# Browser testing

Date: 2026-12-13
Status: Accepted

## Context

Frontend tests run in jsdom with [Vitest](2026-12-12-frontend-stack.md). jsdom
has no WebGL and does no layout, so tests mock out PixiJS and never exercise
real rendering, pointer events reaching the canvas, focus, or several browsers
in sync. A browser test runner such as [Playwright](https://playwright.dev/)
would cover that, at a cost: Chromium and its system libraries in the
[dev container](2026-12-12-development-environment.md), software-rendered
WebGL, test hooks or screenshots to check what's on the canvas, and resetting
the in-memory server state between tests.

## Decision

- **No browser test suite for now.** Tests stay in Vitest and jsdom.
- **Logic stays out of the rendering layer.** The camera, scene changes,
  geometry (rulers, selection, snapping) and undo are plain data and functions
  with unit tests. PixiJS only draws the state and passes input on, so the
  untested part stays thin.
- **Changes in the UI are checked by hand** in a real browser on `make dev`,
  by a human or by Claude driving a browser, and the handoff says what was
  checked.

## Alternatives considered

- **Playwright suite in the dev container.** Covers what jsdom can't, but
  needs a new dependency, a heavier image, and a way to check canvas content
  (test hooks or screenshot comparison). Not worth it while there are few
  places where the pieces meet.
- **Screenshot comparison of the canvas.** Brittle across fonts and renderers,
  even with a browser suite.

## Consequences

- Bugs where pieces meet can slip through: UI overlays taking clicks meant for
  the canvas, keyboard focus, drags from the Asset Rail onto the canvas,
  PixiJS hit testing, and sync between browsers.
- Revisit when those start to hurt, most likely with dragging from the Asset
  Rail, dragging tokens, or features that need several browsers (presence,
  pull/focus). Start with a thin suite: one test per place where pieces meet,
  checking the model's state rather than pixels.
