# PixiJS VTT Attention Ping Specification

## 1. Objective & Scope
Restyle the "look here" ripple (double-click) as a map-agnostic, high-visibility attention ping in PixiJS.

It must remain legible across arbitrary battlemap terrain (dark dungeons, bright snow, saturated lava, high-frequency foliage/cobblestone) without relying on fixed signature hues.

---

## 2. Settled Requirements & Invariants

### A. Achromatic Adaptive Luminance Polarity (Color-Independent Contrast)
* **No Fixed Foreground Hues:** Do not rely on fixed RGB colors (e.g., cyan, magenta) for visibility. Use strictly achromatic polarity pairs (light core + dark backing halo vs. dark core + light backing halo).
* **Sampling Strategy:**
  * Sample local background pixels from the underlying map layer (`mapContainer`, excluding active pings and UI overlays) once at ping spawn time—never per frame.
  * Convert the clicked/target coordinate into `mapContainer` local space (`mapContainer.toLocal(...)`) before extracting a small bounding box (e.g., `16×16` to `32×32` px at reduced resolution such as `0.25`) via `renderer.extract.pixels`.
  * Convert sampled sRGB channels to linear RGB and compute average relative luminance:
    $$L = 0.2126\,R_{\text{lin}} + 0.7152\,G_{\text{lin}} + 0.0722\,B_{\text{lin}}$$
* **Polarity Selection & Lock:**
  * **Dark background ($L \le 0.45$):** Bright core (`0xf8fafc` / `0xffffff`) + dark backing halo (`0x05070a`, `0.75–0.85` alpha).
  * **Bright background ($L > 0.45$):** Dark core (`0x07090d` / `0x11141a`) + bright backing halo (`0xffffff`, `0.75–0.85` alpha).
  * Lock the resolved polarity for the lifetime of that ping so expanding rings or pulses do not flicker across terrain boundaries.
* **Dual-Layer Stroke Geometry:** Every ring and crosshair tick must render a wider outer backing stroke (`alignment: 0.5`) underneath a narrower inner core stroke so figure-ground separation holds even over high-frequency textures and mid-tone transitions.

### B. Reticle
* Displays the full **Crosshair Reticle**: dual-layer expanding pulse rings, a crisp center pip, and four cardinal inward-converging ticks that draw eye focus to the exact point.

### C. Subtle Spatial Shockwave Accent
* **Scope & Placement:** Apply a radial `DisplacementFilter` to `mapContainer` *beneath* the `pingLayer` so underlying map texture ripples while the crisp achromatic ping vectors remain sharp and undistorted on top.
* **Trigger Point:** Fire on ping impact.
* **Guardrails:**
  * Constrain `filterArea` to a tight bounding rectangle around the target coordinate (e.g., `~240×240` px in screen/stage space) rather than filtering the full viewport.
  * Keep displacement subtle (`max scale ~10–14 px`) and short-lived (`250–350ms` ease-out decay to `0`).
  * Detach/remove the filter from `mapContainer.filters` immediately upon completion so idle frames incur zero filter pass cost.

---

## 3. Rejected Approaches
* **Single-Color / Fixed-Hue Pings:** Fails on terrain matching the chosen hue (e.g., red/amber on lava, blue/cyan on water/ice) and introduces color-vision deficiency ambiguity.
* **Per-Frame Pixel Readbacks (`extract.pixels` in ticker):** GPU-to-CPU readbacks each frame cause unacceptable stall overhead. Sampling once at spawn and locking polarity avoids per-frame readbacks and prevents strobing.
* **Standalone Blend Modes (`difference` / `exclusion`) Without Dual-Layer Strokes:** Produces muddy, low-contrast gray over `~50%` luminance terrain and breaks visual clarity over noisy textures.
* **Distortion With High Amplitude/Duration:** Warping terrain bends grid lines, walls, and token footprints, impairing tactical positioning and causing visual fatigue.

---

## 4. Implementation Latitude
The coding agent has full discretion over:
* **Module & Class Structure:** Organizing ping controllers, pooled `Graphics`/`GraphicsContext` factories, and filter lifecycles to fit existing VTT scene/layer abstractions.
* **Local Sampling:** Luminance sampling stays local to each client's rendered map; the `Ripple` message carries only the point.
* **Displacement Map Asset:** Generating the radial displacement gradient texture procedurally at startup (e.g., offscreen canvas / `RenderTexture`) versus loading a static sprite asset.

---

## 5. Verify Against Codebase
Before finalizing implementation, verify the following against the target repository:
1. **PixiJS Version:** The repo uses PixiJS v8 (`GraphicsContext`, `renderer.extract.pixels({ target, frame, resolution })`, `filterArea`).
2. **Scene Graph Layering:** Identify the exact container hierarchy (`mapContainer`, grid/token layers, fog-of-war/lighting layers, and `pingLayer`) to ensure:
   * Luminance sampling includes visible lighting/tint layers that affect perceived brightness, while excluding UI HUDs and other active pings.
   * `DisplacementFilter` is attached to the map/world container below `pingLayer` and below any screen-space HUD.
3. **Coordinate Spaces & Viewport Zoom:** Verify how world coordinates map to screen/stage coordinates when zoomed or panned so stroke widths, reticle pixel radii, and `filterArea` bounds remain visually consistent across zoom levels.
4. **Accessibility / Reduced Motion Settings:** Check if the codebase already exposes a reduced-motion preference; if present, disable the `DisplacementFilter` shockwave and shorten pulse expansion travel when enabled.