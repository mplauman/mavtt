import { Filter, GlProgram, UniformGroup, defaultFilterVert } from "pixi.js";
import { useEffect, useRef, useState } from "react";

import { type Camera } from "./camera";

export const FOG_MIST_FRAGMENT = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uCamera;
uniform float uAlpha;
uniform sampler2D uTexture;

vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}

float perlin(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float a = dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0));
  float b = dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 0.5 + 0.5;
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.55;
  for (int i = 0; i < 3; i++) {
    value += amp * perlin(p);
    p *= 2.07;
    amp *= 0.5;
  }
  return clamp(value / 0.9625, 0.0, 1.0);
}

void main() {
  vec4 mask = texture(uTexture, vTextureCoord);
  if (mask.a <= 0.0) {
    finalColor = vec4(0.0);
    return;
  }

  vec2 screenPos = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
  float scale = max(uCamera.z, 0.0001);
  vec2 worldPos = (screenPos - uCamera.xy) / scale;

  float mist = fbm(worldPos * 0.0055);
  vec3 dark = vec3(0.024, 0.028, 0.040);
  vec3 light = vec3(0.095, 0.112, 0.148);
  vec3 color = mix(dark, light, smoothstep(0.15, 0.85, mist));

  float alpha = mask.a * uAlpha;
  finalColor = vec4(color * alpha, alpha);
}
`;

export type FogMistFilter = Filter & {
  resources: {
    fogMistUniforms: UniformGroup<{
      uCamera: { value: Float32Array; type: "vec4<f32>" };
      uAlpha: { value: number; type: "f32" };
    }>;
  };
};

export function createFogMistFilter(): FogMistFilter | null {
  if (
    typeof Filter !== "function" ||
    typeof GlProgram?.from !== "function" ||
    typeof UniformGroup !== "function" ||
    typeof defaultFilterVert !== "string"
  ) {
    return null;
  }
  const glProgram = GlProgram.from({
    vertex: defaultFilterVert,
    fragment: FOG_MIST_FRAGMENT,
    name: "fog-mist-filter",
    preferredFragmentPrecision: "highp",
  });
  const fogMistUniforms = new UniformGroup({
    uCamera: { value: new Float32Array([0, 0, 1, 0]), type: "vec4<f32>" },
    uAlpha: { value: 1, type: "f32" },
  });
  return new Filter({
    glProgram,
    resources: { fogMistUniforms },
  }) as FogMistFilter;
}

export function useFogMistFilter(camera: Camera, alpha: number): FogMistFilter[] | undefined {
  const filterRef = useRef<FogMistFilter | null>(null);
  const [filters, setFilters] = useState<FogMistFilter[] | undefined>(undefined);

  useEffect(() => {
    const created = createFogMistFilter();
    filterRef.current = created;
    queueMicrotask(() => {
      if (filterRef.current === created) {
        setFilters(created ? [created] : undefined);
      }
    });
    return () => {
      filterRef.current = null;
      created?.destroy();
    };
  }, []);

  useEffect(() => {
    const filter = filterRef.current;
    if (!filter) return;
    const uniforms = filter.resources.fogMistUniforms.uniforms;
    uniforms.uCamera[0] = camera.x;
    uniforms.uCamera[1] = camera.y;
    uniforms.uCamera[2] = camera.scale;
    uniforms.uAlpha = alpha;
  }, [filters, camera.x, camera.y, camera.scale, alpha]);

  return filters;
}
