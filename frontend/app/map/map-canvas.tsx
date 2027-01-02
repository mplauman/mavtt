"use client";

import { Application, extend } from "@pixi/react";
import { cn } from "cn";
import { MinusIcon, PlusIcon } from "lucide-react";
import {
  Container,
  Graphics,
  type Application as PixiApplication,
  Sprite,
  Texture,
} from "pixi.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import {
  type Camera,
  FLIGHT_DURATION_MS,
  MAX_SCALE,
  MIN_SCALE,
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
  zoomByPixel,
} from "./camera";
import { EMPTY_FOG, type FogState, outerFogRects } from "./fog";
import { useFogMistFilter } from "./fog-mist";
import { useFogTexture } from "./fog-texture";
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
import { useMapTexture, useTextureRetirer, useTokenTextures } from "./textures";
import { recordDebugError, recordDebugEvent, setDebugContext } from "../debug";
import { typing } from "../tools/tools";

extend({ Container, Graphics, Sprite });

export type DrawnToken = { id: string; src: string; matrix: Matrix; hidden?: boolean };

export const RESET_VIEW_KEY = "`";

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
  zoomControls?: boolean;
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
  zoomControls = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<PixiApplication | null>(null);
  const [ready, setReady] = useState(false);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [viewSize, setViewSize] = useState<Size>({ width: 0, height: 0 });
  const pointers = useRef(new Map<number, Point>());
  const grabber = useRef<number | null>(null);
  const tap = useRef<{ id: number; start: Point; at: Point; keys: Keys } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const polarities = useRef(new Map<number, Polarity>());
  const flightRef = useRef<{ from: Camera; target: Camera; startedAt: number } | null>(null);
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

  useEffect(() => () => appRef.current?.ticker?.stop(), []);

  const retireTexture = useTextureRetirer(appRef, ready);
  const { texture, bitmap } = useMapTexture(image, resetView, retireTexture);
  const fogTexture = useFogTexture(appRef, ready, texture, fog, retireTexture);
  const tokenTextures = useTokenTextures(tokens.map((t) => t.src), retireTexture);

  const activeCamera = useMemo(
    () => (texture ? camera : centerVoid(viewSize)),
    [texture, camera, viewSize],
  );
  const fogFilters = useFogMistFilter(activeCamera, fogAlpha);
  const cameraRef = useRef(activeCamera);
  const viewSizeRef = useRef(viewSize);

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

  useEffect(() => {
    const canvas = appRef.current?.canvas;
    if (!ready || typeof canvas?.addEventListener !== "function") return;
    const onLost = (event: Event) => {
      event.preventDefault();
      recordDebugError(new Error("WebGL context lost"), "webgl");
    };
    const onRestored = () => {
      recordDebugEvent("webgl:context-restored");
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [ready]);

  useEffect(() => {
    setDebugContext("canvas", {
      ready,
      hasMapTexture: !!texture,
      viewSize,
      camera: activeCamera,
      tokenSprites: sprites.length,
      fogFilled: fog.filled,
      fogStrokes: fog.strokes.length,
      hasFogFilters: !!fogFilters,
    });
  }, [ready, texture, viewSize, activeCamera, sprites.length, fog.filled, fog.strokes.length, fogFilters]);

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

  const drawOuterFog = useCallback(
    (g: Graphics) => {
      g.clear();
      if (!fog.filled || !texture) return;
      const rects = outerFogRects(viewSize, {
        x: activeCamera.x,
        y: activeCamera.y,
        width: texture.width * activeCamera.scale,
        height: texture.height * activeCamera.scale,
      });
      const color = fogFilters ? 0xffffff : 0x000000;
      const alpha = fogFilters ? 1 : fogAlpha;
      for (const r of rects) {
        g.rect(r.x, r.y, r.width, r.height).fill({ color, alpha });
      }
    },
    [fog.filled, texture, viewSize, activeCamera, fogAlpha, fogFilters],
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

  const stepPixelZoom = (deltaPx: number) => {
    if (!texture || locked) return;
    flightRef.current = null;
    const el = containerRef.current;
    const view =
      viewSize.width > 0 && viewSize.height > 0
        ? viewSize
        : { width: el?.clientWidth ?? 0, height: el?.clientHeight ?? 0 };
    setCamera((c) => zoomByPixel(c, texture, view, deltaPx));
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
          <pixiContainer label="map-layer" x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            <pixiSprite label="map" texture={texture} />
          </pixiContainer>
        )}
        {ready && lines && lines.segments.length > 0 && <pixiGraphics label="grid" draw={drawGrid} />}
        {ready && texture && sprites.length > 0 && (
          <pixiContainer label="tokens-layer" x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            {sprites.map(({ id, texture: tokenTexture, hidden, x, y, scale, rotation, skew }) => (
              <pixiSprite
                key={id}
                label={`token:${id}`}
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
          <pixiContainer label="fog-layer" filters={fogFilters}>
            <pixiContainer label="fog-mask-layer" x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
              <pixiSprite
                label="fog-mask"
                texture={fogTexture}
                tint={fogFilters ? 0xffffff : 0x000000}
                alpha={fogFilters ? 1 : fogAlpha}
              />
            </pixiContainer>
            {fog.filled && <pixiGraphics label="fog-outer" draw={drawOuterFog} />}
          </pixiContainer>
        )}
        {ready && texture && (outlines.length > 0 || marquee) && <pixiGraphics label="selection" draw={drawSelection} />}
        {ready && ripples.length > 0 && <pixiGraphics label="ripples" draw={drawRipples} />}
        {ready && rulerEnds && <pixiGraphics label="ruler" draw={drawRuler} />}
        {ready && texture && fogBrush?.at && <pixiGraphics label="fog-brush" draw={drawFogBrush} />}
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
      {zoomControls && (
        <div
          role="group"
          aria-label="Zoom controls"
          className="absolute right-2 bottom-2 z-10 flex items-center gap-0.5 rounded-lg bg-popover/90 p-0.5 shadow-md ring-1 ring-foreground/10"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerMove={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom out 1px"
            title="Zoom out 1px"
            disabled={!texture || locked || camera.scale <= MIN_SCALE}
            onClick={() => stepPixelZoom(-1)}
          >
            <MinusIcon />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Zoom in 1px"
            title="Zoom in 1px"
            disabled={!texture || locked || camera.scale >= MAX_SCALE}
            onClick={() => stepPixelZoom(1)}
          >
            <PlusIcon />
          </Button>
        </div>
      )}
    </div>
  );
}
