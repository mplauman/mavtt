"use client";

import { Application, extend } from "@pixi/react";
import { cn } from "cn";
import { type Application as PixiApplication, Container, Graphics, ImageSource, Sprite, Texture } from "pixi.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type Camera,
  type Point,
  type Size,
  centerVoid,
  fit,
  mapToScreen,
  pan,
  pinch,
  screenToMap,
  wheelFactor,
  zoomAt,
} from "./camera";
import { type Grid, type Matrix, gridLines } from "./grid";
import { affineParts } from "./placed";
import { RIPPLE_DURATION_MS, type Ripple, rippleRings } from "./ripple";
import { type Ruler } from "./ruler";

extend({ Container, Graphics, Sprite });

export type DrawnToken = { id: string; src: string; matrix: Matrix };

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

type Props = {
  image: Blob | null;
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  onCameraChange?: (camera: Camera) => void;
  fitInside?: Point & Size;
  tokens?: DrawnToken[];
  onGrab?: (at: Point) => boolean;
  onGrabMove?: (at: Point) => void;
  onGrabEnd?: () => void;
  ruler?: (Ruler & { label: string }) | null;
  crosshair?: boolean;
};

export function MapCanvas({
  image,
  grid = null,
  ripples = [],
  onRipple,
  onExpireRipples,
  onCameraChange,
  fitInside,
  tokens = [],
  onGrab,
  onGrabMove,
  onGrabEnd,
  ruler = null,
  crosshair = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<PixiApplication | null>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState<{ image: Blob; texture: Texture } | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [viewSize, setViewSize] = useState<Size>({ width: 0, height: 0 });
  const pointers = useRef(new Map<number, Point>());
  const grabber = useRef<number | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [now, setNow] = useState(() => performance.now());

  const texture = image && loaded?.image === image ? loaded.texture : null;
  const activeCamera = texture ? camera : centerVoid(viewSize);

  useEffect(() => {
    if (texture) onCameraChange?.(camera);
  }, [texture, camera, onCameraChange]);

  const fitArea = useRef(fitInside);
  const resetView = useCallback((tex: Texture) => {
    const el = containerRef.current;
    if (!el) return;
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
      setLoaded({ image, texture: next });
      resetView(next);
    });
    return () => {
      cancelled = true;
    };
  }, [image, resetView]);

  useEffect(() => () => appRef.current?.ticker?.stop(), []);

  useEffect(() => () => loaded?.texture.destroy(true), [loaded]);

  const tokenTextures = useTextures(tokens.map((t) => t.src));
  const sprites = useMemo(
    () =>
      tokens.flatMap((token) => {
        const tokenTexture = tokenTextures.get(token.src);
        const parts = affineParts(token.matrix);
        return tokenTexture && parts ? [{ id: token.id, texture: tokenTexture, ...parts }] : [];
      }),
    [tokens, tokenTextures],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!texture) return;
      const rect = el.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const deltaY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      setCamera((c) => zoomAt(c, point, wheelFactor(deltaY)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [texture]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === RESET_VIEW_KEY && texture && !event.ctrlKey && !event.metaKey && !event.altKey) {
        resetView(texture);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [texture, resetView]);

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
    const point = localPoint(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    setGrabbing(true);
    if (pointers.current.size === 0 && onGrab?.(screenToMap(camera, point))) {
      grabber.current = event.pointerId;
      return;
    }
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
    if (!previous) return;
    const current = localPoint(event);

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
        const screen = mapToScreen(activeCamera, ripple);
        for (const ring of rings) {
          g.circle(screen.x, screen.y, ring.radius).stroke({
            color: 0x000000,
            width: 4,
            alpha: ring.alpha * 0.45,
          });
          g.circle(screen.x, screen.y, ring.radius).stroke({
            color: 0xfbbf24,
            width: 2,
            alpha: ring.alpha,
          });
        }
      }
    },
    [ripples, now, activeCamera],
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

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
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
            {sprites.map(({ id, texture: tokenTexture, x, y, scale, rotation, skew }) => (
              <pixiSprite
                key={id}
                texture={tokenTexture}
                x={x}
                y={y}
                scale={scale}
                rotation={rotation}
                skew={skew}
              />
            ))}
          </pixiContainer>
        )}
        {ready && ripples.length > 0 && <pixiGraphics draw={drawRipples} />}
        {ready && rulerEnds && <pixiGraphics draw={drawRuler} />}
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
