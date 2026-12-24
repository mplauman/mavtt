import { type Application as PixiApplication, Container, Graphics, RenderTexture, type Sprite, Texture } from "pixi.js";
import { type RefObject, useEffect, useRef } from "react";

import { type FogState } from "./fog";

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
): RefObject<Sprite | null> {
  const fogRtRef = useRef<{ width: number; height: number; rt: RenderTexture } | null>(null);
  const fogSpriteRef = useRef<Sprite | null>(null);

  useEffect(() => {
    const hasFog = fog.filled || fog.strokes.length > 0;
    if (!hasFog || !texture) {
      fogRtRef.current?.rt.destroy(true);
      fogRtRef.current = null;
      if (fogSpriteRef.current) {
        fogSpriteRef.current.texture = Texture.EMPTY;
      }
      return;
    }
    const app = appRef.current;
    if (!ready || !app?.renderer || typeof RenderTexture?.create !== "function") {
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
    renderFogToTexture(app.renderer, entry.rt, width, height, fog);
    if (fogSpriteRef.current) {
      fogSpriteRef.current.texture = entry.rt;
    }
  }, [appRef, ready, texture, fog]);

  useEffect(
    () => () => {
      fogRtRef.current?.rt.destroy(true);
      fogRtRef.current = null;
    },
    [],
  );

  return fogSpriteRef;
}
