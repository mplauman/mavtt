import { act, renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  created: [] as {
    glProgram: unknown;
    resources: { fogMistUniforms: { uniforms: { uCamera: Float32Array; uAlpha: number } } };
    destroy: ReturnType<typeof vi.fn>;
  }[],
}));

vi.mock("pixi.js", () => {
  class FakeUniformGroup<T> {
    uniforms: Record<string, unknown>;
    constructor(entries: Record<string, { value: unknown }>) {
      this.uniforms = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, v.value]));
    }
    _phantom?: T;
  }
  class FakeFilter {
    glProgram: unknown;
    resources: { fogMistUniforms: { uniforms: { uCamera: Float32Array; uAlpha: number } } };
    destroy = vi.fn();
    constructor(opts: {
      glProgram: unknown;
      resources: { fogMistUniforms: { uniforms: { uCamera: Float32Array; uAlpha: number } } };
    }) {
      this.glProgram = opts.glProgram;
      this.resources = opts.resources;
      state.created.push(this);
    }
  }
  return {
    Filter: FakeFilter,
    GlProgram: { from: vi.fn((opts: unknown) => opts) },
    UniformGroup: FakeUniformGroup,
    defaultFilterVert: "vert-src",
  };
});

import { FOG_MIST_FRAGMENT, useFogMistFilter } from "./fog-mist";

test("useFogMistFilter creates a world-space Perlin filter, updates camera/alpha uniforms, and destroys on unmount", async () => {
  state.created = [];
  const { result, rerender, unmount } = await act(async () =>
    renderHook(
      ({ camera, alpha }) => useFogMistFilter(camera, alpha),
      { initialProps: { camera: { x: 120, y: 80, scale: 1.5 }, alpha: 0.55 } },
    ),
  );

  expect(result.current).toHaveLength(1);
  expect(state.created).toHaveLength(1);
  expect(state.created[0].glProgram).toMatchObject({ preferredFragmentPrecision: "highp" });
  expect(FOG_MIST_FRAGMENT).toContain("perlin");
  expect(state.created[0].resources.fogMistUniforms.uniforms.uCamera).toEqual(new Float32Array([120, 80, 1.5, 0]));
  expect(state.created[0].resources.fogMistUniforms.uniforms.uAlpha).toBe(0.55);

  await act(async () => rerender({ camera: { x: -40, y: 10, scale: 2 }, alpha: 1 }));
  expect(state.created).toHaveLength(1);
  expect(state.created[0].resources.fogMistUniforms.uniforms.uCamera).toEqual(new Float32Array([-40, 10, 2, 0]));
  expect(state.created[0].resources.fogMistUniforms.uniforms.uAlpha).toBe(1);

  unmount();
  expect(state.created[0].destroy).toHaveBeenCalledTimes(1);
});
