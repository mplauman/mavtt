import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MapCanvas } from "./map-canvas";

// jsdom has no WebGL: stand in for @pixi/react and record what it is given.
const app = vi.hoisted(() => ({
  props: [] as { children?: ReactNode; onInit?: () => void }[],
}));
vi.mock("@pixi/react", () => ({
  extend: () => {},
  Application: (props: { children?: ReactNode; onInit?: () => void }) => {
    app.props.push(props);
    return null;
  },
}));
vi.mock("pixi.js", () => ({
  Container: class {},
  Sprite: class {},
  ImageSource: class {},
  Texture: class {
    width = 100;
    height = 100;
    destroy = vi.fn();
  },
}));

type FakeTexture = { destroy: ReturnType<typeof vi.fn> };
const latest = () => app.props[app.props.length - 1];
const drawnTexture = (): FakeTexture | undefined => {
  const container = latest().children as { props: { children: { props: { texture: FakeTexture } } } } | false;
  return container ? container.props.children.props.texture : undefined;
};

beforeEach(() => {
  app.props = [];
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ close: vi.fn() }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("draws nothing until the PixiJS app is initialised", async () => {
  await act(async () => {
    render(<MapCanvas image={new Blob(["a"])} />);
  });
  // The texture has loaded, but the app is not ready yet.
  expect(latest().children).toBeFalsy();

  await act(async () => latest().onInit?.());

  expect(drawnTexture()).toBeDefined();
});

test("destroys a texture only after the next one replaces it", async () => {
  const { rerender } = await act(async () => render(<MapCanvas image={new Blob(["a"])} />));
  await act(async () => latest().onInit?.());
  const first = drawnTexture()!;

  await act(async () => rerender(<MapCanvas image={new Blob(["b"])} />));

  const second = drawnTexture()!;
  expect(second).not.toBe(first);
  expect(first.destroy).toHaveBeenCalled();
  expect(second.destroy).not.toHaveBeenCalled();
});
