# VTT Right-Hand Asset Rail — Engineering Handoff

## 1. Summary & Core Spatial Model

Build a right-edge collapsible asset rail for the VTT canvas using `shadcn/ui` and Tailwind CSS.

The design optimizes for the primary session workflow:
1. Dragging **tokens** onto the active scene on the play area.
2. Dragging **scenes** or **maps** onto the play area to switch or create/open scenes.

Spatial rules:
- **Asset rail** receives **desktop file drops** of **alternate variant images** onto an existing token.
- **Internal drags from the rail onto the play area** create/open a scene from a map.

---

## 2. Settled Requirements & Invariants

### Rail States & Layout
- **Expanded state:** Places a compact collapsible/accordion **Scenes & Maps** section at the top (collapsed by default to maximize vertical space for tokens) and dedicates the main scroll area to **Token Collections**.
- **Token-first organization:** Tokens are the default primary view in the rail; maps and scenes stay tucked in a compact top section rather than competing with token space.

### Desktop Drag-and-Drop (OS Files -> App)
- **No auto-expand or layout-shift flyouts during desktop drags:** Keep rail width static during file drags so drop targets under the cursor do not shift.
- **Dropping onto an existing token card (collapsed or expanded rail):** Appends the dropped image(s) directly to that token's variant list **with no modal/dialog**. Provide immediate visual feedback on the token (e.g., highlight ring during hover, updated variant count badge on drop) and a non-blocking toast with **Undo**.
- **Dropping onto a collection:** Opens the lightweight import dialog to add **new token(s)**, pre-selecting the hovered/active collection.

### Internal Drag & Canvas Placement
- **Map -> Play area:** Creates a new scene using that map and activates it.
- **Token variants:** Variants are alternate images belonging to the same token. Dragging the token card uses its default/primary image; multi-variant tokens can expose variants in a compact floating popover (including from the collapsed rail) so a specific variant image can be dragged onto the play area.

### Lightweight Controls & Escape Hatches
- **Context menu (`ContextMenu`):** Right-clicking items on the rail provides quick actions such as deleting (and other concise item actions) without requiring a full asset manager.
- **Lightweight import dialog:** The token sizing and map alignment dialogs also confirm/adjust metadata such as name and collection. Not opened when dropping token variants.
- **Deferred maintenance:** Full asset management (bulk editing, detailed variant/metadata editing, cleanup) is deferred to a future pop-out manager/editor; only provide minimal entry points/hooks where natural.

---

## 3. Rejected Approaches

- **Auto-expanding the rail on drag-hover:** Rejected because dynamic width changes during an active OS drag shift drop targets under the pointer and add layout-jump edge cases when dragging across the rail toward the play area.
- **Opening a confirmation/metadata dialog when dropping token variants:** Rejected for speed and flow; dropping onto an existing token appends the alternate image(s) immediately with visual feedback and an undo toast, leaving detailed variant/metadata editing to later tooling.

---

## 4. Implementation Latitude

The agent has discretion over:
- Component file structure, hook names, state management primitives (context, store, reducer), and drag-state tracking details (such as drag-depth counters).
- Exact `shadcn/ui` primitives used (`Sidebar`, `Collapsible`/`Accordion`, `Popover`, `ContextMenu`, `Dialog`, `ScrollArea`, toast system) and Tailwind spacing/breakpoints within the specified size ranges.
- Exact visual styling of hover rings, variant stack badges, and multi-file batch controls inside the new-asset import dialog.
- Internal helpers for reading dropped image dimensions, deriving default names from filenames, and wiring toast undo callbacks.

---

## 5. Verify Against Codebase

Check the repository before implementing and confirm:
- **Canvas & scene state architecture:** How active scenes, map rendering, token placement, coordinates/grid snapping, and canvas drag/drop events are currently implemented.
- **Asset & file persistence:** Where tokens, maps, scenes, collections, and binary/image assets are stored or resolved (e.g., IndexedDB, local state, backend API, object URLs/blob IDs).
- **Existing `shadcn/ui` setup:** Which `shadcn/ui` components are already installed in the repo (especially `Sidebar`, `Popover`, `ContextMenu`, `Dialog`, `Collapsible`/`Accordion`, `ScrollArea`, and toast primitives) and how `cn` / Tailwind tokens are configured.
- **Keyboard/input & undo patterns:** Existing shortcut conventions, toast library in use, and how undo/history actions are handled across the app.