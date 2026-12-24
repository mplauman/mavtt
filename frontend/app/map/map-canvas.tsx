"use client";

import { Application, extend } from "@pixi/react";
import { cn } from "cn";
import {
  Container,
  Graphics,
  ImageSource,
  type Application as PixiApplication,
  RenderTexture,
  Sprite,
  Texture,
} from "pixi.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type Camera,
  FLIGHT_DURATION_MS,
  type Point,
  type Size,
  centerVoid,
  fit,
  flyCamera,
  mapToScreen,
  pan,
  pinch,
  screenToMap,
  wheelFactor,
  zoomAt,
} from "./camera";
import { EMPTY_FOG, type FogState } from "./fog";
import { type Grid, type Matrix, gridLines } from "./grid";
import { affineParts } from "./placed";
import {
  type Polarity,
  RIPPLE_DURATION_MS,
  RIPPLE_STYLES,
  type Ripple,
  averageLuminance,
  polarity,
  rippleRings,
  sampleFrame,
} from "./ripple";
import { type Ruler } from "./ruler";
import { typing } from "../tools/tools";

extend({ Container, Graphics, Sprite });

export type DrawnToken = { id: string; src: string; matrix: Matrix; hidden?: boolean };

const toTexture = (bitmap: ImageBitmap) =>
  new Texture({ source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true }) });

function useTextures(srcs: string[]): Map<string, Texture> {
  const [textures, setTextures] = useState(() => new Map<string, Texture>());
  const started = useRef(new Set<string>());
  const loaded = useRef(textures);
  const key = [...new Set(srcs)].sort().join("\n");

  useEffect(() => {
    let mounted = true;
    for (const src of key.split("\n").filter(Boolean)) {
      if (started.current.has(src)) continue;
      started.current.add(src);
      fetch(src)
        .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((blob) => createImageBitmap(blob))
        .then((bitmap) => {
          if (!mounted) {
            bitmap.close();
            return;
          }
          setTextures((prev) => {
            const next = new Map(prev).set(src, toTexture(bitmap));
            loaded.current = next;
            return next;
          });
        })
        .catch(() => started.current.delete(src));
    }
    return () => {
      mounted = false;
      started.current = new Set(loaded.current.keys());
    };
  }, [key]);

  useEffect(
    () => () => {
      for (const texture of loaded.current.values()) texture.destroy(true);
    },
    [],
  );

  return textures;
}

export const RESET_VIEW_KEY = "0";

export type Keys = { shift: boolean };

const TAP_SLOP_PX = 4;

const SELECTION_COLOR = 0x38bdf8;

const BACKGROUND = 0x1e1e1e;

type Props = {
  image: Blob | null;
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  onCameraChange?: (camera: Camera) => void;
  onViewSizeChange?: (size: Size) => void;
  pull?: (Camera & { id: number }) | null;
  fitInside?: Point & Size;
  startCamera?: Camera | null;
  tokens?: DrawnToken[];
  onGrab?: (at: Point, keys: Keys) => boolean;
  onGrabMove?: (at: Point) => void;
  onGrabEnd?: () => void;
  onTap?: (at: Point, keys: Keys) => void;
  onHover?: (at: Point | null) => void;
  ruler?: (Ruler & { label: string }) | null;
  crosshair?: boolean;
  outlines?: Point[][];
  marquee?: { from: Point; to: Point } | null;
  fog?: FogState;
  fogAlpha?: number;
  fogBrush?: { radius: number; reveal: boolean; at: Point | null } | null;
  locked?: boolean;
};

export function MapCanvas({
  image,
  grid = null,
  ripples = [],
  onRipple,
  onExpireRipples,
  onCameraChange,
  onViewSizeChange,
  pull = null,
  fitInside,
  startCamera = null,
  tokens = [],
  onGrab,
  onGrabMove,
  onGrabEnd,
  onTap,
  onHover,
  ruler = null,
  crosshair = false,
  outlines = [],
  marquee = null,
  fog = EMPTY_FOG,
  fogAlpha = 1,
  fogBrush = null,
  locked = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<PixiApplication | null>(null);
  const fogRtRef = useRef<{ width: number; height: number; rt: RenderTexture } | null>(null);
  const fogSpriteRef = useRef<Sprite | null>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState<{ image: Blob; bitmap: ImageBitmap; texture: Texture } | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [viewSize, setViewSize] = useState<Size>({ width: 0, height: 0 });
  const pointers = useRef(new Map<number, Point>());
  const grabber = useRef<number | null>(null);
  const tap = useRef<{ id: number; start: Point; at: Point; keys: Keys } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const polarities = useRef(new Map<number, Polarity>());

  const current = image && loaded?.image === image ? loaded : null;
  const texture = current?.texture ?? null;
  const bitmap = current?.bitmap ?? null;
  const activeCamera = useMemo(
    () => (texture ? camera : centerVoid(viewSize)),
    [texture, camera, viewSize],
  );
  const cameraRef = useRef(activeCamera);
  const viewSizeRef = useRef(viewSize);
  const flightRef = useRef<{ from: Camera; target: Camera; startedAt: number } | null>(null);

  useEffect(() => {
    cameraRef.current = activeCamera;
    viewSizeRef.current = viewSize;
  }, [activeCamera, viewSize]);

  useEffect(() => {
    if (texture) onCameraChange?.(camera);
  }, [texture, camera, onCameraChange]);

  useEffect(() => {
    if (viewSize.width > 0 && viewSize.height > 0) onViewSizeChange?.(viewSize);
  }, [viewSize, onViewSizeChange]);

  const fitArea = useRef(fitInside);
  const start = useRef(startCamera);
  const resetView = useCallback((tex: Texture) => {
    flightRef.current = null;
    const el = containerRef.current;
    if (!el) return;
    if (start.current) {
      setCamera(start.current);
      start.current = null;
      return;
    }
    const area = fitArea.current ?? { x: 0, y: 0, width: el.clientWidth, height: el.clientHeight };
    const fitted = fit(tex, area);
    setCamera({ ...fitted, x: fitted.x + area.x, y: fitted.y + area.y });
  }, []);

  const { x: fitX, y: fitY, width: fitWidth, height: fitHeight } = fitInside ?? {};
  useEffect(() => {
    fitArea.current =
      fitX === undefined || fitY === undefined || fitWidth === undefined || fitHeight === undefined
        ? undefined
        : { x: fitX, y: fitY, width: fitWidth, height: fitHeight };
    if (texture) resetView(texture);
  }, [fitX, fitY, fitWidth, fitHeight, texture, resetView]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setViewSize({ width: rect.width, height: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!image) return;
    let cancelled = false;
    createImageBitmap(image).then((bitmap) => {
      if (cancelled) {
        bitmap.close();
        return;
      }
      const next = toTexture(bitmap);
      setLoaded({ image, bitmap, texture: next });
      resetView(next);
    });
    return () => {
      cancelled = true;
    };
  }, [image, resetView]);

  useEffect(() => () => appRef.current?.ticker?.stop(), []);

  useEffect(() => () => loaded?.texture.destroy(true), [loaded]);

  useEffect(() => {
    const app = appRef.current;
    const hasFog = fog.filled || fog.strokes.length > 0;
    if (!ready || !texture || !app?.renderer || typeof RenderTexture?.create !== "function" || !hasFog) {
      return;
    }
    const { width, height } = texture;
    if (width <= 0 || height <= 0) return;
    let entry = fogRtRef.current;
    if (!entry || entry.width !== width || entry.height !== height) {
      entry?.rt.destroy(true);
      entry = { width, height, rt: RenderTexture.create({ width, height }) };
      fogRtRef.current = entry;
    }
    const stage = new Container();
    if (fog.filled) {
      const base = new Graphics();
      base.rect(0, 0, width, height).fill({ color: 0xffffff, alpha: 1 });
      stage.addChild(base);
    }
    for (const stroke of fog.strokes) {
      if (stroke.points.length === 0) continue;
      const g = new Graphics();
      g.blendMode = stroke.reveal ? "erase" : "normal";
      if (stroke.points.length === 1) {
        g.circle(stroke.points[0].x, stroke.points[0].y, stroke.radius).fill({ color: 0xffffff, alpha: 1 });
      } else {
        g.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
          g.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
        g.stroke({ width: stroke.radius * 2, color: 0xffffff, alpha: 1, cap: "round", join: "round" });
      }
      stage.addChild(g);
    }
    app.renderer.render({ container: stage, target: entry.rt, clear: true });
    stage.destroy({ children: true });
    if (fogSpriteRef.current) {
      fogSpriteRef.current.texture = entry.rt;
    }
  }, [ready, texture, fog]);

  useEffect(
    () => () => {
      fogRtRef.current?.rt.destroy(true);
      fogRtRef.current = null;
    },
    [],
  );

  const tokenTextures = useTextures(tokens.map((t) => t.src));
  const sprites = useMemo(
    () =>
      tokens.flatMap((token) => {
        const tokenTexture = tokenTextures.get(token.src);
        const parts = affineParts(token.matrix);
        return tokenTexture && parts ? [{ id: token.id, texture: tokenTexture, hidden: !!token.hidden, ...parts }] : [];
      }),
    [tokens, tokenTextures],
  );

  useEffect(() => {
    if (!pull || !texture) return;
    flightRef.current = { from: cameraRef.current, target: pull, startedAt: performance.now() };
    let frame = 0;
    const tick = () => {
      const flight = flightRef.current;
      if (!flight) return;
      const t = Math.min(1, (performance.now() - flight.startedAt) / FLIGHT_DURATION_MS);
      setCamera(flyCamera(flight.from, flight.target, viewSizeRef.current, t));
      if (t < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        flightRef.current = null;
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      flightRef.current = null;
    };
  }, [pull, texture]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!texture) return;
      flightRef.current = null;
      const rect = el.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const deltaY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      setCamera((c) => zoomAt(c, point, wheelFactor(deltaY)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [texture]);

  useEffect(() => {
    if (locked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === RESET_VIEW_KEY && texture && !typing(event) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        resetView(texture);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [locked, texture, resetView]);

  useEffect(() => {
    if (ripples.length === 0) return;
    let frame = 0;
    const tick = () => {
      const current = performance.now();
      setNow(current);
      if (ripples.some((r) => current - r.startedAt >= RIPPLE_DURATION_MS)) {
        onExpireRipples?.(current);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ripples, onExpireRipples]);

  useEffect(() => {
    const ids = new Set(ripples.map((r) => r.id));
    for (const id of polarities.current.keys()) if (!ids.has(id)) polarities.current.delete(id);
  }, [ripples]);

  const polarityAt = useCallback(
    (point: Point): Polarity => {
      const fallback = polarity(averageLuminance([], BACKGROUND));
      if (!bitmap || typeof OffscreenCanvas === "undefined") return fallback;
      const frame = sampleFrame(point, activeCamera.scale);
      const side = Math.max(1, Math.round(frame.size * frame.resolution));
      const ctx = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true });
      if (!ctx) return fallback;
      try {
        ctx.drawImage(bitmap, frame.x, frame.y, frame.size, frame.size, 0, 0, side, side);
        return polarity(averageLuminance(ctx.getImageData(0, 0, side, side).data, BACKGROUND));
      } catch {
        return fallback;
      }
    },
    [bitmap, activeCamera.scale],
  );

  const onInit = useCallback((app: PixiApplication) => {
    appRef.current = app;
    const el = containerRef.current;
    if (el) setViewSize({ width: el.clientWidth, height: el.clientHeight });
    setReady(true);
  }, []);

  const localPoint = (event: { clientX: number; clientY: number; currentTarget: Element }): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!texture || grabber.current !== null) return;
    flightRef.current = null;
    onHover?.(null);
    const point = localPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    setGrabbing(true);
    const keys = { shift: event.shiftKey };
    if (pointers.current.size === 0 && onGrab?.(screenToMap(camera, point), keys)) {
      grabber.current = event.pointerId;
      return;
    }
    tap.current =
      pointers.current.size === 0 ? { id: event.pointerId, start: point, at: screenToMap(camera, point), keys } : null;
    pointers.current.set(event.pointerId, point);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!texture) return;
    if (event.pointerId === grabber.current) {
      onGrabMove?.(screenToMap(camera, localPoint(event)));
      return;
    }
    const active = pointers.current;
    const previous = active.get(event.pointerId);
    if (!previous) {
      if (active.size === 0 && grabber.current === null) {
        onHover?.(screenToMap(activeCamera, localPoint(event)));
      }
      return;
    }
    const current = localPoint(event);
    const pending = tap.current;
    if (pending?.id === event.pointerId && Math.hypot(current.x - pending.start.x, current.y - pending.start.y) > TAP_SLOP_PX) {
      tap.current = null;
    }

    if (active.size === 1) {
      setCamera((c) => pan(c, current.x - previous.x, current.y - previous.y));
    } else if (active.size === 2) {
      const other = [...active].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        setCamera((c) => pinch(c, [previous, other], [current, other]));
      }
    }
    active.set(event.pointerId, current);
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (event.pointerId === grabber.current) {
      grabber.current = null;
      onGrabEnd?.();
    }
    const pending = tap.current;
    if (pending?.id === event.pointerId) {
      tap.current = null;
      if (event.type === "pointerup" && texture) onTap?.(pending.at, pending.keys);
    }
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0 && grabber.current === null) setGrabbing(false);
  };

  const onDoubleClick = (event: React.MouseEvent) => {
    if (!onRipple) return;
    onRipple(screenToMap(activeCamera, localPoint(event)));
  };

  const lines = useMemo(
    () => (texture && grid?.show ? gridLines(grid.transform, activeCamera, texture, viewSize) : null),
    [texture, grid, activeCamera, viewSize],
  );

  const drawGrid = useCallback(
    (g: Graphics) => {
      g.clear();
      if (!lines) return;
      for (const { width, color, alpha } of [
        { width: 3, color: 0x000000, alpha: 0.3 },
        { width: 1, color: 0xffffff, alpha: 0.6 },
      ]) {
        for (const [from, to] of lines.segments) g.moveTo(from.x, from.y).lineTo(to.x, to.y);
        g.stroke({ width, color, alpha: alpha * lines.alpha });
      }
    },
    [lines],
  );

  const drawRipples = useCallback(
    (g: Graphics) => {
      g.clear();
      for (const ripple of ripples) {
        const rings = rippleRings(now - ripple.startedAt);
        if (rings.length === 0) continue;
        let tone = polarities.current.get(ripple.id);
        if (!tone) {
          tone = polarityAt(ripple);
          polarities.current.set(ripple.id, tone);
        }
        const style = RIPPLE_STYLES[tone];
        const screen = mapToScreen(activeCamera, ripple);
        for (const ring of rings) {
          g.circle(screen.x, screen.y, ring.radius).stroke({
            color: style.halo,
            width: 5,
            alpha: ring.alpha * style.haloAlpha,
            alignment: 0.5,
          });
          g.circle(screen.x, screen.y, ring.radius).stroke({
            color: style.core,
            width: 2,
            alpha: ring.alpha,
            alignment: 0.5,
          });
        }
      }
    },
    [ripples, now, activeCamera, polarityAt],
  );

  const rulerEnds = useMemo(
    () => (texture && ruler ? { from: mapToScreen(activeCamera, ruler.from), to: mapToScreen(activeCamera, ruler.to) } : null),
    [texture, ruler, activeCamera],
  );

  const drawRuler = useCallback(
    (g: Graphics) => {
      g.clear();
      if (!rulerEnds) return;
      const { from, to } = rulerEnds;
      for (const { width, color, alpha, dot } of [
        { width: 4, color: 0x000000, alpha: 0.45, dot: 5 },
        { width: 2, color: 0xffffff, alpha: 1, dot: 3.5 },
      ]) {
        g.moveTo(from.x, from.y).lineTo(to.x, to.y).stroke({ width, color, alpha });
        g.circle(from.x, from.y, dot).circle(to.x, to.y, dot).fill({ color, alpha });
      }
    },
    [rulerEnds],
  );

  const drawSelection = useCallback(
    (g: Graphics) => {
      g.clear();
      const toScreen = (points: Point[]) => points.flatMap((p) => {
        const s = mapToScreen(activeCamera, p);
        return [s.x, s.y];
      });
      for (const { width, color, alpha } of [
        { width: 4, color: 0x000000, alpha: 0.45 },
        { width: 2, color: SELECTION_COLOR, alpha: 1 },
      ]) {
        for (const outline of outlines) g.poly(toScreen(outline)).stroke({ width, color, alpha });
      }
      if (marquee) {
        const from = mapToScreen(activeCamera, marquee.from);
        const to = mapToScreen(activeCamera, marquee.to);
        const x = Math.min(from.x, to.x);
        const y = Math.min(from.y, to.y);
        const width = Math.abs(to.x - from.x);
        const height = Math.abs(to.y - from.y);
        g.rect(x, y, width, height).fill({ color: SELECTION_COLOR, alpha: 0.12 });
        g.rect(x, y, width, height).stroke({ width: 1, color: SELECTION_COLOR, alpha: 0.9 });
      }
    },
    [outlines, marquee, activeCamera],
  );

  const drawFogBrush = useCallback(
    (g: Graphics) => {
      g.clear();
      if (!fogBrush?.at || !texture) return;
      const center = mapToScreen(activeCamera, fogBrush.at);
      const radius = fogBrush.radius * activeCamera.scale;
      const color = fogBrush.reveal ? SELECTION_COLOR : 0xffffff;
      g.circle(center.x, center.y, radius).stroke({ width: 3, color: 0x000000, alpha: 0.45 });
      g.circle(center.x, center.y, radius).stroke({ width: 1.5, color, alpha: 0.95 });
    },
    [fogBrush, texture, activeCamera],
  );

  const onPointerLeave = (event: React.PointerEvent) => {
    const related = event.relatedTarget as Element | null;
    if (related?.closest?.("[data-token-action]")) return;
    onHover?.(null);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={onPointerLeave}
      onDoubleClick={onDoubleClick}
      className={cn(
        "absolute inset-0 touch-none",
        !texture ? "cursor-default" : crosshair ? "cursor-crosshair" : grabbing ? "cursor-grabbing" : "cursor-grab",
      )}
    >
      <Application resizeTo={containerRef} background="#1e1e1e" antialias onInit={onInit}>
        {ready && texture && (
          <pixiContainer x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            <pixiSprite texture={texture} />
          </pixiContainer>
        )}
        {ready && lines && lines.segments.length > 0 && <pixiGraphics draw={drawGrid} />}
        {ready && texture && sprites.length > 0 && (
          <pixiContainer x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            {sprites.map(({ id, texture: tokenTexture, hidden, x, y, scale, rotation, skew }) => (
              <pixiSprite
                key={id}
                texture={tokenTexture}
                x={x}
                y={y}
                scale={scale}
                rotation={rotation}
                skew={skew}
                alpha={hidden ? 0.4 : 1}
              />
            ))}
          </pixiContainer>
        )}
        {ready && texture && (fog.filled || fog.strokes.length > 0) && (
          <pixiContainer x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            <pixiSprite ref={fogSpriteRef} texture={texture} tint={0x000000} alpha={fogAlpha} />
          </pixiContainer>
        )}
        {ready && texture && (outlines.length > 0 || marquee) && <pixiGraphics draw={drawSelection} />}
        {ready && ripples.length > 0 && <pixiGraphics draw={drawRipples} />}
        {ready && rulerEnds && <pixiGraphics draw={drawRuler} />}
        {ready && texture && fogBrush?.at && <pixiGraphics draw={drawFogBrush} />}
      </Application>
      {rulerEnds && ruler && (
        <div
          data-testid="ruler-label"
          className="pointer-events-none absolute -translate-y-full rounded-md bg-popover/90 px-1.5 py-0.5 text-sm font-medium text-popover-foreground tabular-nums shadow-md ring-1 ring-foreground/10"
          style={{ left: rulerEnds.to.x + 12, top: rulerEnds.to.y - 12 }}
        >
          {ruler.label}
        </div>
      )}
    </div>
  );
}
