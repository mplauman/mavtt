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

/** A token to draw: its image's URL, and the matrix from its image pixels to map pixels. */
export type DrawnToken = { id: string; src: string; matrix: Matrix };

/** Bitmaps as PixiJS textures, ready for a sprite. */
const toTexture = (bitmap: ImageBitmap) =>
  new Texture({ source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true }) });

/**
 * Textures for the images at `srcs`, loaded once each and kept until
 * unmounted. Images still loading, or that failed, are missing.
 */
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
        // Try again the next time it is asked for.
        .catch(() => started.current.delete(src));
    }
    return () => {
      mounted = false;
      // Loads still under way are started again if the component stays.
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

/** Key that resets the view to show the whole map. */
export const RESET_VIEW_KEY = "0";

type Props = {
  /** Current map image, or `null` when the room has no scene yet. */
  image: Blob | null;
  /** The map's grid, drawn over it when shown. */
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  /** Called with the view whenever it changes while a map is shown. */
  onCameraChange?: (camera: Camera) => void;
  /**
   * The part of the canvas, in screen pixels, that the image is fitted into
   * when it loads, when this changes, and on `RESET_VIEW_KEY`. The whole
   * canvas if unset.
   */
  fitInside?: Point & Size;
  /** Tokens placed on the map, drawn above the grid in the order given. */
  tokens?: DrawnToken[];
  /**
   * Called with the map point under a pointer pressed on a shown map, unless
   * another pointer is down already. Returning `true` grabs something there:
   * that pointer then drags it rather than the view.
   */
  onGrab?: (at: Point) => boolean;
  /** Called with the map point under the pointer as a grab is dragged. */
  onGrabMove?: (at: Point) => void;
  /** Called when the grabbing pointer is released. */
  onGrabEnd?: () => void;
  /** A ruler to draw over everything, in map pixels, labelled with its length. */
  ruler?: (Ruler & { label: string }) | null;
  /** Shows a crosshair over a shown map, for tools that point rather than drag the view. */
  crosshair?: boolean;
};

/**
 * Draws `image` (or an empty void when `null`), its grid, placed tokens and
 * transient ripples with PixiJS, and a ruler on top. Drag to pan, or to drag whatever `onGrab`
 * takes; wheel or pinch to zoom toward the cursor; double-click to trigger a
 * ripple; press `RESET_VIEW_KEY` to fit the map again.
 */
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
  // The pointer dragging what `onGrab` took, rather than the view.
  const grabber = useRef<number | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [now, setNow] = useState(() => performance.now());

  const texture = image && loaded?.image === image ? loaded.texture : null;
  const activeCamera = texture ? camera : centerVoid(viewSize);

  useEffect(() => {
    if (texture) onCameraChange?.(camera);
  }, [texture, camera, onCameraChange]);

  // Read by `resetView`, which stays the same so the image isn't reloaded.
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
    // Also runs when a new texture arrives, which loading has just fitted the same way.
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

  // On unmount, stop drawing before the texture below is destroyed: the app
  // may otherwise draw one more frame with it before it is torn down.
  // Cleanups run in order, so this one must stay first.
  useEffect(() => () => appRef.current?.ticker?.stop(), []);

  // Destroy a texture only once the sprite has moved on to the next one (or
  // the canvas is gone), so it is never drawn after being destroyed.
  useEffect(() => () => loaded?.texture.destroy(true), [loaded]);

  // After the ticker is stopped above, so token textures are destroyed after it too.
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
    // Registered by hand: React's wheel listener is passive, so it can't stop
    // the page from scrolling or the browser from zooming on trackpad pinch.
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
    // While something is grabbed, other pointers neither pan nor pinch.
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
      // A dark halo under a light line, 1 screen pixel at any zoom, so the
      // grid shows on light and dark maps alike.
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
      // A light line on a dark halo, the same width at any zoom, so it shows on any map.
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
      {/*
        Render no children until the app is initialised: @pixi/react 9.0's
        first render awaits init and then commits the children it was given,
        overwriting any newer ones committed meanwhile.
      */}
      <Application resizeTo={containerRef} background="#1e1e1e" antialias onInit={onInit}>
        {ready && texture && (
          <pixiContainer x={activeCamera.x} y={activeCamera.y} scale={activeCamera.scale}>
            <pixiSprite texture={texture} />
          </pixiContainer>
        )}
        {ready && lines && lines.segments.length > 0 && <pixiGraphics draw={drawGrid} />}
        {/* Tokens sit on the map with it, above the grid. */}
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
