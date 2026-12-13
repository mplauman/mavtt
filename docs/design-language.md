# Design language

The principles and words for the UI. Use these terms in code, docs and
conversation, and check new UI against the principles.

People play over a video call without sharing a screen: everyone runs their
own browser, often in a narrow window beside the call. The UI follows from
that.

## Principles

- **The map is the app.** The canvas is the workspace, not a background behind
  an app shell. Every surface covers some of the map and has to earn that
  space.
- **No chrome creep.** No permanent sidebars, inspector windows or open
  drawers. Surfaces rest collapsed, open briefly, and collapse again when the
  interaction ends.
- **Narrow windows first.** When space is short, the map wins over secondary
  controls.
- **Nothing jumps.** Opening a surface never moves the map or the controls
  around it.

## Surfaces

- **Canvas**: the map, behind everything else. What a click or drag does
  depends on the active tool.
- **Command Stack**: a small HUD in the top-left corner, sized to its content.
  Holds the Party Pill above the Tool Dock.
- **Party Pill**: who's here, and what they're doing. Opens a flyout with more
  detail.
- **Tool Dock**: a vertical column of tools, one active at a time. Can collapse
  into the Party Pill for people who use hotkeys; it then still shows when a
  tool other than the default is active.
- **Token Rail**: the token library, full height along the right edge. Rests as
  a slim strip and expands to browse.
- **Flyout**: a panel that opens beside the control that opened it, without
  shifting anything around it.

## States and actions

- **Collapsed / Expanded**: a surface's small resting state, and its full one.
- **Active**: the tool currently deciding what the pointer does, or a control
  showing something live (e.g. a ripple in progress).
- **Pinned**: an expanded surface the user has chosen to keep open.
- **Auto-collapse**: an expanded surface collapses once its interaction ends or
  is cancelled, unless pinned.
- **Peek**: hovering a collapsed surface shows it until the pointer leaves.
- **Import mode**: while an image file is dragged in from the desktop, the
  Token Rail expands to show where it can be dropped. The canvas stays a drop
  target for maps ([decision](decisions/2026-12-12-desktop-image-drops.md)).
  The rail auto-collapses on drop or cancel.

## Building blocks

Surfaces are built from [shadcn/ui](decisions/2026-12-12-ui-components.md)
components where one fits:

- Flyout: `Popover`, opening to the side; it closes when you click elsewhere,
  which gives auto-collapse
- Tool Dock: single-select `ToggleGroup`, with a `Tooltip` naming the hotkey
- Peek: `HoverCard`
- Token Rail: built by hand from smaller components. `Sheet` traps focus and
  `Sidebar` pushes the page aside; neither fits a rail that sits over the map

Surfaces sit in one overlay above the canvas that ignores the pointer
(`pointer-events-none`), with each surface opting back in, so panning and
zooming reach the map everywhere else.
