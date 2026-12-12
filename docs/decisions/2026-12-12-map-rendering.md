# Map rendering

Date: 2026-12-12
Status: Accepted

## Context

The map is drawn in the browser and has to pan and zoom smoothly. Later it
will carry many tokens that are dragged around. Maps are expected to be at
most about 4096 px on a side.

## Decision

- **[PixiJS](https://pixijs.com/)** draws the map, using WebGL.
- **The camera (pan and zoom) is our own plain TypeScript**, kept apart from
  PixiJS. PixiJS only draws what the camera and the room state say.

## Alternatives considered

- **Konva.** Canvas 2D with built-in dragging and hit testing, and fine for a
  few hundred tokens. Rejected: PixiJS scales further with many tokens, and the
  expected map sizes fit in a single GPU texture.
- **Plain Canvas 2D.** No dependency, but dragging, hit testing and redraw
  management would all be hand-written.

## Consequences

- A map larger than the GPU's maximum texture size (often 16384 px, less on
  some devices) won't render. Supporting such maps, or improving client
  performance on big maps, means cutting maps into tiles.
- Token dragging and hit testing are partly hand-written on PixiJS events.
- Keeping the camera and state outside PixiJS keeps a later renderer swap
  limited to the drawing code.
