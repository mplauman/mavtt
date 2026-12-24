import { ImageSource, Texture } from "pixi.js";
import { useEffect, useMemo, useRef, useState } from "react";

export const toTexture = (bitmap: ImageBitmap): Texture =>
  new Texture({ source: new ImageSource({ resource: bitmap, autoGenerateMipmaps: true }) });

export function useMapTexture(
  image: Blob | null,
  onLoad?: (texture: Texture) => void,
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
        const texture = toTexture(bitmap);
        setLoaded({ image, bitmap, texture });
        onLoadRef.current?.(texture);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [image]);

  useEffect(() => () => loaded?.texture.destroy(true), [loaded]);

  const current = image && loaded?.image === image ? loaded : null;
  return {
    texture: current?.texture ?? null,
    bitmap: current?.bitmap ?? null,
  };
}

export function useTokenTextures(srcs: string[]): Map<string, Texture> {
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
      texture.destroy(true);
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

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      for (const texture of loaded.current.values()) texture.destroy(true);
      loaded.current = new Map();
      started.current = new Set();
    };
  }, []);

  return useMemo(() => {
    const wanted = new Set(key.split("\n").filter(Boolean));
    const active = new Map<string, Texture>();
    for (const [src, texture] of textures) {
      if (wanted.has(src)) active.set(src, texture);
    }
    return active;
  }, [textures, key]);
}
