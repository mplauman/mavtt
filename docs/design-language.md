# Design language

The principles and words for the UI. Use these terms in code, docs and
conversation. Check new UI against the principles.

The browser is often a small window, tiled beside other screens. The UI
follows from that.

## Principles

- **The map is the app.** The canvas is the workspace, not a background behind
  an app shell. Every surface covers some of the map and has to earn that
  space.
- **No chrome creep.** No permanent sidebars, inspector windows or open
  drawers. Surfaces rest collapsed, open briefly, and collapse again when the
  interaction ends. A browser's local view (`player` or `gm`) is chosen once in
  the join prompt, with no mid-session HUD switcher.
- **Nothing jumps.** Opening a surface never moves the map or the controls
  around it.

## Surfaces

- **Canvas**: the map, behind everything else. What a click or drag does
  depends on the active tool.
- **Command Stack**: a small HUD in the top-left corner, sized to its content.
  Holds the Party Pill above the Tool Dock.
- **Party Pill**: a single element summarising who's here (for now, how many),
  like a system tray icon. Opens a flyout listing them with a per-player pull
  button to fly that player to your current view
  ([decision](decisions/2026-12-13-party-pill.md)).
- **Tool Dock**: a vertical column of tools (`Move` / `Esc` and `Ruler` / hold `R`), one active at a time, with a `Fog` actions button in `gm` view (opening a flyout for `Cover all`, `Reveal all`, and brush size), undo below them (redo peeks out beside undo on hover), and a Search trigger (`/`), which opens a non-modal flyout beside the dock to search all assets and drag them onto the canvas without closing on drop, plus a Controls button (`?`) opening the controls dialog (hovering `?` peeks **Report an issue** beside it to open a bug-report flyout). Double-clicking anywhere on the canvas sends a Look-Here ripple. In `gm` view, holding `F` enters temporary fog reveal mode, holding `Shift+F` enters temporary fog cover mode, holding `C` temporarily previews the full `player` view (opaque fog with hidden and fog-covered tokens omitted), and `Q`/`A` adjust brush size anytime (briefly previewing the brush ring when outside fog mode). Can collapse into the Party Pill for people who use hotkeys; it then still shows when a tool other than the default is active.
- **Asset Rail**: the [asset library](decisions/2026-12-13-asset-library.md)
  of scenes, maps and tokens (excluding borders), full height along the right edge, over the map.
  Rests as a slim strip of thumbnails ready to drag, and expands to browse,
  showing names beside the thumbnails without moving them. Scenes, Maps and
  Tokens each sit under a **section heading** that opens or closes them;
  Tokens starts open, the others closed
  ([decision](decisions/2026-12-18-maps-as-assets.md)). Drag an asset onto the
  canvas to use it. A small header link opens the Asset Manager in a new tab.
- **Asset Manager (`/assets/`)**: a separate full-page photo-library gallery
  for bulk upkeep outside live play
  ([decision](decisions/2026-12-26-asset-manager.md)). Uses standard scrollable
  HTML controls for filtering (`All`, `Tokens`, `Maps`, `Scenes`, `Borders`, `Untagged`,
  `Unused`, collections, search), non-blocking bulk uploads (auto-baking bulk
  tokens with the most recently used border when set), multi-select bulk
  actions (collections, resize, border, delete), border management, and item detail editing.
- **Flyout**: a panel that opens beside the control that opened it, without
  shifting anything around it.
- **Alignment dialog**: opens after dropping new maps, to line each one's grid
  up before anyone sees it, or from a scene's or map's edit button to fix it;
  closes on confirm or cancel.
- **Sizing dialog**: opens after dropping new token images on the Asset Rail,
  or on a token there to add them as its variants, to fit each one to its
  squares before anyone sees it, or from a token's edit button to fix it;
  includes an unobtrusive border picker (defaulting to the most recently used
  border) with live overhang preview and inline border creation; closes on confirm or cancel.
- **Border dialog**: opens from the Asset Manager or inline from the Sizing
  dialog to align a border frame to a unit square and define its cutout mask
  (interactive flood fill or circle fallback) before saving; closes on confirm or cancel.

## States and actions

- **Collapsed / Expanded**: a surface's small resting state, and its full one.
- **Selected**: placed tokens picked out on the canvas, outlined, for the
  next action. Only the person selecting sees it.
- **Hidden**: a placed token marked `hidden` on the scene. In `player` view it
  is omitted from the canvas and ignored for hit-testing; in `gm` view it
  renders faded and hovering or selecting a token shows a crisp screen-space
  `Eye`/`EyeOff` overlay button above its top-right corner (`V` toggles the
  selection).
- **Active**: the tool currently deciding what the pointer does, or a control
  showing something live (e.g. a ripple in progress).
- **Pinned**: an expanded surface the user has chosen to keep open.
- **Auto-collapse**: an expanded surface collapses once its interaction ends or
  is cancelled, unless pinned.
- **Peek**: hovering a collapsed surface shows it until the pointer leaves.
- **Import mode**: while an image file is dragged in from the desktop, the
  Asset Rail expands, opening Tokens, to show where it can be dropped: on the
  rail for a new token, on a token for new variants of it. The canvas stays a drop
  target for new scenes ([decision](decisions/2026-12-12-desktop-image-drops.md)).
  The rail auto-collapses on drop or cancel.

## Building blocks

Surfaces are built from [shadcn/ui](decisions/2026-12-12-ui-components.md)
components where one fits:

- Flyout: `Popover`, opening to the side; it closes when you click elsewhere,
  which gives auto-collapse
- Tool Dock: single-select `ToggleGroup`, with a `Tooltip` naming the hotkey
- Peek: `HoverCard`
- Alignment and sizing dialogs: `Dialog`
- Asset Rail: built by hand from smaller components. `Sheet` traps focus and
  `Sidebar` pushes the page aside; neither fits a rail that sits over the map

Surfaces sit in one overlay above the canvas that ignores the pointer
(`pointer-events-none`), with each surface opting back in, so panning and
zooming reach the map everywhere else.
