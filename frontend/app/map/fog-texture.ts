import { type Application as PixiApplication, Container, Graphics, RenderTexture, Texture } from "pixi.js";
import { type RefObject, useEffect, useRef, useState } from "react";

import { type FogState } from "./fog";
import { type RetireTexture, destroyTextureImmediately } from "./textures";

function renderFogToTexture(
  renderer: PixiApplication["renderer"],
  target: RenderTexture,
  width: number,
  height: number,
  fog: FogState,
): void {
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
  renderer.render({ container: stage, target, clear: true });
  stage.destroy({ children: true });
}

export function useFogTexture(
  appRef: RefObject<PixiApplication | null>,
  ready: boolean,
  texture: Texture | null,
  fog: FogState,
  retire: RetireTexture = destroyTextureImmediately,
): Texture {
  const fogRtRef = useRef<{ width: number; height: number; rt: RenderTexture } | null>(null);
  const [fogTexture, setFogTexture] = useState<Texture>(Texture.EMPTY);
  const unmounted = useRef(false);

  useEffect(() => {
    const hasFog = fog.filled || fog.strokes.length > 0;
    if (!hasFog || !texture) {
      retire(fogRtRef.current?.rt);
      fogRtRef.current = null;
      queueMicrotask(() => {
        if (!unmounted.current && !fogRtRef.current) {
          setFogTexture(Texture.EMPTY);
        }
      });
      return;
    }
    const app = appRef.current;
    if (!ready || !app?.renderer || typeof RenderTexture?.create !== "function") {
      return;
    }
    const { width, height } = texture;
    if (width <= 0 || height <= 0) return;
    let entry = fogRtRef.current;
    let replaced = false;
    if (!entry || entry.width !== width || entry.height !== height) {
      retire(entry?.rt);
      entry = { width, height, rt: RenderTexture.create({ width, height }) };
      fogRtRef.current = entry;
      replaced = true;
    }
    renderFogToTexture(app.renderer, entry.rt, width, height, fog);
    if (replaced) {
      const next = entry.rt;
      queueMicrotask(() => {
        if (!unmounted.current && fogRtRef.current?.rt === next) {
          setFogTexture(next);
        }
      });
    }
  }, [appRef, ready, texture, fog, retire]);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      retire(fogRtRef.current?.rt);
      fogRtRef.current = null;
    };
  }, [retire]);

  return fogTexture;
}
