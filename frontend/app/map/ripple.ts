export type Ripple = {
  id: number;
  x: number;
  y: number;
  startedAt: number;
};

export type RingFrame = {
  radius: number;
  alpha: number;
};

export const RIPPLE_DURATION_MS = 1200;

const MIN_RADIUS_PX = 6;
const MAX_RADIUS_PX = 48;
const RING_OFFSETS = [0, 0.28];

export function activeRipples(ripples: Ripple[], now: number): Ripple[] {
  return ripples.filter((ripple) => now - ripple.startedAt < RIPPLE_DURATION_MS);
}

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

export type Polarity = "light" | "dark";

export type RippleStyle = { core: number; halo: number; haloAlpha: number };

export const RIPPLE_STYLES: Record<Polarity, RippleStyle> = {
  light: { core: 0xf8fafc, halo: 0x05070a, haloAlpha: 0.8 },
  dark: { core: 0x07090d, halo: 0xffffff, haloAlpha: 0.8 },
};

const POLARITY_THRESHOLD = 0.45;

const SAMPLE_SCREEN_PX = 24;
const SAMPLE_MIN_MAP_PX = 8;
const SAMPLE_GRID_PX = 8;

export type SampleFrame = { x: number; y: number; size: number; resolution: number };

export function sampleFrame(at: { x: number; y: number }, cameraScale: number): SampleFrame {
  const size = Math.max(SAMPLE_MIN_MAP_PX, Math.round(SAMPLE_SCREEN_PX / cameraScale));
  return {
    x: Math.round(at.x - size / 2),
    y: Math.round(at.y - size / 2),
    size,
    resolution: Math.min(1, SAMPLE_GRID_PX / size),
  };
}

const toLinear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = (r: number, g: number, b: number) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

export function averageLuminance(rgba: ArrayLike<number>, background: number): number {
  const bg = [(background >> 16) & 0xff, (background >> 8) & 0xff, background & 0xff];
  const count = Math.floor(rgba.length / 4);
  if (count === 0) return luminance(bg[0], bg[1], bg[2]);
  let total = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const a = rgba[p + 3] / 255;
    total += luminance(
      rgba[p] * a + bg[0] * (1 - a),
      rgba[p + 1] * a + bg[1] * (1 - a),
      rgba[p + 2] * a + bg[2] * (1 - a),
    );
  }
  return total / count;
}

export const polarity = (luminance: number): Polarity => (luminance <= POLARITY_THRESHOLD ? "light" : "dark");
