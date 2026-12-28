import { type Application as PixiApplication, type Container, ImageSource, Texture, UPDATE_PRIORITY } from "pixi.js";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

export type RetireTexture = (texture: Texture | null | undefined) => void;

export const destroyTextureImmediately: RetireTexture = (texture) => {
  if (texture && texture !== Texture.EMPTY && !texture.destroyed) {
    texture.destroy(true);
  }
};

function collectStageTextures(node: Container, out: Set<Texture>): void {
  const sprite = node as Container & { texture?: Texture };
  if (sprite.texture) out.add(sprite.texture);
  if (node.children) {
    for (const child of node.children) collectStageTextures(child, out);
  }
}

/**
 * Returns a callback that destroys a Pixi texture only after `@pixi/react`'s
 * concurrent reconciler has dropped every reference to it from `app.stage`
 * (or immediately when no live stage/ticker is running, such as on unmount).
 */
export function useTextureRetirer(appRef: RefObject<PixiApplication | null>, ready: boolean): RetireTexture {
  const pendingRef = useRef(new Set<Texture>());

  const retire = useCallback<RetireTexture>(
    (texture) => {
      if (!texture || texture === Texture.EMPTY || texture.destroyed) return;
      const app = appRef.current;
      if (app?.stage && app.ticker?.started && typeof app.ticker.add === "function") {
        pendingRef.current.add(texture);
        return;
      }
      texture.destroy(true);
    },
    [appRef],
  );

  useEffect(() => {
    const app = appRef.current;
    if (!ready || !app?.ticker || typeof app.ticker.add !== "function") return;
    const pending = pendingRef.current;
    const flush = () => {
      if (pending.size === 0) return;
      const active = new Set<Texture>();
      if (app.stage) collectStageTextures(app.stage, active);
      for (const texture of pending) {
        if (!active.has(texture)) {
          pending.delete(texture);
          if (!texture.destroyed) texture.destroy(true);
        }
      }
    };
    app.ticker.add(flush, undefined, UPDATE_PRIORITY.HIGH);
    return () => {
      app.ticker?.remove?.(flush);
    };
  }, [appRef, ready]);

  useEffect(
    () => () => {
      for (const texture of pendingRef.current) {
        if (!texture.destroyed) texture.destroy(true);
      }
      pendingRef.current.clear();
    },
    [],
  );

  return retire;
}

import { recordDebugEvent } from "../debug";

export const toTexture = (bitmap: ImageBitmap, label?: string): Texture =>
  new Texture({ source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true, ...(label ? { label } : {}) }) });

export function useMapTexture(
  image: Blob | null,
  onLoad?: (texture: Texture) => void,
  retire: RetireTexture = destroyTextureImmediately,
): { texture: Texture | null; bitmap: ImageBitmap | null } {
  const [loaded, setLoaded] = useState<{ image: Blob; bitmap: ImageBitmap; texture: Texture } | null>(null);
  const onLoadRef = useRef(onLoad);

  useEffect(() => {
    onLoadRef.current = onLoad;
  }, [onLoad]);

  useEffect(() => {
    if (!image) return;
    let cancelled = false;
    createImageBitmap(image)
      .then((bitmap) => {
        if (cancelled) {
          bitmap.close();
          return;
        }
        const texture = toTexture(bitmap, "map");
        setLoaded({ image, bitmap, texture });
        onLoadRef.current?.(texture);
      })
      .catch((error) => {
        console.warn("[mavtt] failed to decode map image", error);
        recordDebugEvent("map:decode-failed", { message: String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [image]);

  useEffect(() => () => retire(loaded?.texture), [loaded, retire]);

  const current = image && loaded?.image === image ? loaded : null;
  return {
    texture: current?.texture ?? null,
    bitmap: current?.bitmap ?? null,
  };
}

export function useTokenTextures(srcs: string[], retire: RetireTexture = destroyTextureImmediately): Map<string, Texture> {
  const [textures, setTextures] = useState(() => new Map<string, Texture>());
  const started = useRef(new Set<string>());
  const loaded = useRef(textures);
  const unmounted = useRef(false);
  const key = [...new Set(srcs)].sort().join("\n");

  useEffect(() => {
    let mounted = true;
    const wantedList = key.split("\n").filter(Boolean);
    const wanted = new Set(wantedList);

    const pruned: [string, Texture][] = [];
    for (const [src, texture] of loaded.current) {
      if (!wanted.has(src)) {
        pruned.push([src, texture]);
      }
    }
    for (const [src, texture] of pruned) {
      retire(texture);
      loaded.current.delete(src);
      started.current.delete(src);
    }
    if (pruned.length > 0) {
      queueMicrotask(() => {
        if (unmounted.current) return;
        setTextures((prev) => {
          let changed = false;
          const next = new Map(prev);
          for (const [src, texture] of pruned) {
            if (next.get(src) === texture) {
              next.delete(src);
              changed = true;
            }
          }
          if (changed) loaded.current = next;
          return changed ? next : prev;
        });
      });
    }

    for (const src of wantedList) {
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
            const next = new Map(prev).set(src, toTexture(bitmap, `token:${src}`));
            loaded.current = next;
            return next;
          });
        })
        .catch((error) => {
          started.current.delete(src);
          console.warn("[mavtt] failed to load token texture", src, error);
          recordDebugEvent("token:load-failed", { src, message: String(error) });
        });
    }

    return () => {
      mounted = false;
      started.current = new Set(loaded.current.keys());
    };
  }, [key, retire]);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      for (const texture of loaded.current.values()) retire(texture);
      loaded.current = new Map();
      started.current = new Set();
    };
  }, [retire]);

  return useMemo(() => {
    const wanted = new Set(key.split("\n").filter(Boolean));
    const active = new Map<string, Texture>();
    for (const [src, texture] of textures) {
      if (wanted.has(src)) active.set(src, texture);
    }
    return active;
  }, [textures, key]);
}
