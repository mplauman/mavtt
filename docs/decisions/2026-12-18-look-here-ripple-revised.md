# "Look here" ripple (revised)

Date: 2026-12-18
Status: Accepted (Refined)

Replaces ["Look here" ripple](2026-12-13-look-here-ripple.md), which left
breadcrumb trails and off-screen edge indicators as follow-up work. Both have
been dropped.

## Context

Players talking over voice chat need a quick way to point at a spot on the map
so everyone sees the same location regardless of pan, zoom, or window size —
including when the room has no map loaded yet.

## Decision

- **Double-click triggers a `Ripple`.** Leaving single-pointer drag for map
  panning and two-finger drag for pinching keeps the default canvas gesture
  free of mode switches.
- **Map coordinates, or centered void when no map is loaded.** `Ripple`
  carries `(x, y)` as `double`s in map space. Before a map is loaded, panning
  and zooming are inactive and `(0, 0)` stays centered in each viewport, so a
  ripple appears in the same place relative to everyone's screen.
- **One shared, zoom-invariant UI style.** Ripples are drawn in PixiJS above the
  map at fixed screen-pixel radius and stroke width, with no per-person color
  or name label; voice chat makes clear who is pointing.
- **Light or dark, never a hue.** Each ring is a narrow core over a wider halo:
  a light core on a dark halo, or a dark core on a light halo. Each client picks
  one when the ripple starts, from the map's average brightness under it, and
  keeps it for the ripple's life. Any fixed hue disappears on terrain of that
  hue (amber on lava, cyan on ice) and is hard to tell apart with
  color-vision deficiency.
- **Transient and not echoed.** Ripples are not stored in room state or
  `Snapshot`, and active ripples clear when the scene changes. The sender
  renders its ripple immediately on double-click and the server broadcasts
  `Ripple` to every other connection (`Change.except`), ignoring non-finite
  coordinates.
- **No `PROTOCOL_VERSION_CURRENT` bump.** Old clients ignore unknown
  `ServerMessage` variants, and old servers ignore `ClientMessage::Ripple`.

## Alternatives considered

- **Single click or click-and-drag.** Conflicts with left-drag map panning
  until a dedicated Pointer tool exists in the Tool Dock.
- **Echoing `Ripple` back to the sender.** Adds round-trip latency before
  local feedback and spends upload bandwidth.
- **Per-player colors or initials.** Needs player color state and adds visual
  noise when voice chat already identifies the speaker.
- **External SVG overlay.** Duplicates camera math and risks lagging behind
  WebGL pan/zoom frames.
- **Sampling the map every frame.** Costs a pixel read each frame, and the
  style would flicker as rings cross light and dark ground.
- **Sampling what PixiJS has drawn.** Would include tokens, but reading pixels
  back from PixiJS re-renders the map sprite and left it shrunk on screen; the
  map image alone is read on a small 2D canvas instead.
- **Blend modes such as difference.** Turn muddy grey over mid-tone terrain.

## Consequences

- A ripple off someone's screen goes unseen. Pull / focus, an idea in the
  [inbox](../../roadmap/README.md#inbox) that moves other players' view to a
  spot, would cover that instead of edge indicators.
