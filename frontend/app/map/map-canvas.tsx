"use client";

import { Application, extend } from "@pixi/react";
import { Container, ImageSource, Sprite, Texture } from "pixi.js";
import { useCallback, useEffect, useRef, useState } from "react";

import { type Camera, type Point, fit, pan, pinch, wheelFactor, zoomAt } from "./camera";

extend({ Container, Sprite });

/** Key that resets the view to show the whole map. */
export const RESET_VIEW_KEY = "0";

/**
 * Draws `image` with PixiJS. Drag to pan; wheel or pinch to zoom toward the
 * cursor; press `RESET_VIEW_KEY` to fit the map to the window again.
 */
export function MapCanvas({ image }: { image: Blob }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [texture, setTexture] = useState<Texture | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const pointers = useRef(new Map<number, Point>());
  const [grabbing, setGrabbing] = useState(false);

  const resetView = useCallback((tex: Texture) => {
    const el = containerRef.current;
    if (el) {
      setCamera(fit(tex, { width: el.clientWidth, height: el.clientHeight }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    createImageBitmap(image).then((bitmap) => {
      if (cancelled) {
        bitmap.close();
        return;
      }
      const loaded = new Texture({
        source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true }),
      });
      setTexture(loaded);
      resetView(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [image, resetView]);

  // Destroy a texture only once the sprite has moved on to the next one (or
  // the canvas is gone), so it is never drawn after being destroyed.
  useEffect(() => () => texture?.destroy(true), [texture]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Registered by hand: React's wheel listener is passive, so it can't stop
    // the page from scrolling or the browser from zooming on trackpad pinch.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const deltaY = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      setCamera((c) => zoomAt(c, point, wheelFactor(deltaY)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === RESET_VIEW_KEY && texture && !event.ctrlKey && !event.metaKey && !event.altKey) {
        resetView(texture);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [texture, resetView]);

  const onInit = useCallback(() => setReady(true), []);

  const localPoint = (event: React.PointerEvent): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, localPoint(event));
    setGrabbing(true);
  };

  const onPointerMove = (event: React.PointerEvent) => {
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
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) setGrabbing(false);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        position: "absolute",
        inset: 0,
        touchAction: "none",
        cursor: grabbing ? "grabbing" : "grab",
      }}
    >
      {/*
        Render no children until the app is initialised: @pixi/react 9.0's
        first render awaits init and then commits the children it was given,
        overwriting any newer ones committed meanwhile.
      */}
      <Application resizeTo={containerRef} background="#1e1e1e" antialias onInit={onInit}>
        {ready && texture && (
          <pixiContainer x={camera.x} y={camera.y} scale={camera.scale}>
            <pixiSprite texture={texture} />
          </pixiContainer>
        )}
      </Application>
    </div>
  );
}
