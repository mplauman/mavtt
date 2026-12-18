# "Look here" ripple

Date: 2026-12-13
Status: Superseded by ["Look here" ripple (revised)](2026-12-18-look-here-ripple-revised.md)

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
  map at fixed screen-pixel radius and stroke width (dark halo with amber
  rings), with no per-person color or name label; voice chat makes clear who is
  pointing.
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

## Consequences

- Breadcrumb trails and off-screen edge indicators remain separate follow-up
  work and can build on this PixiJS UI layer and protobuf protocol later.
