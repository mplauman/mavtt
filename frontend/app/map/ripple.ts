/**
 * Pure animation and lifecycle helpers for "look here" ripples, kept outside
 * PixiJS so they can be unit tested.
 */
export type Ripple = {
  id: number;
  x: number;
  y: number;
  startedAt: number;
};

export type RingFrame = {
  /** Radius in screen pixels (zoom-invariant). */
  radius: number;
  alpha: number;
};

export const RIPPLE_DURATION_MS = 1200;

const MIN_RADIUS_PX = 6;
const MAX_RADIUS_PX = 48;
const RING_OFFSETS = [0, 0.28];

/** Drops ripples whose animation has finished as of `now`. */
export function activeRipples(ripples: Ripple[], now: number): Ripple[] {
  return ripples.filter((ripple) => now - ripple.startedAt < RIPPLE_DURATION_MS);
}

/**
 * Returns the screen-space concentric rings to draw at `elapsedMs` since a
 * ripple started, or an empty list before start / after completion.
 */
export function rippleRings(elapsedMs: number): RingFrame[] {
  if (elapsedMs < 0 || elapsedMs >= RIPPLE_DURATION_MS) return [];
  const rings: RingFrame[] = [];
  for (const offset of RING_OFFSETS) {
    const start = offset * RIPPLE_DURATION_MS;
    if (elapsedMs < start) continue;
    const t = (elapsedMs - start) / (RIPPLE_DURATION_MS - start);
    const eased = 1 - (1 - t) ** 3;
    rings.push({
      radius: MIN_RADIUS_PX + (MAX_RADIUS_PX - MIN_RADIUS_PX) * eased,
      alpha: (1 - t) ** 1.5,
    });
  }
  return rings;
}
