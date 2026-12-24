import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Children, type ReactElement, type ReactNode, isValidElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MapCanvas } from "./map-canvas";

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
  Graphics: class {},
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

function elements(node: ReactNode): ReactElement<{ children?: ReactNode; texture?: FakeTexture; draw?: unknown }>[] {
  return Children.toArray(node).filter(isValidElement) as ReactElement<{
    children?: ReactNode;
    texture?: FakeTexture;
    draw?: unknown;
  }>[];
}

const drawnTexture = (): FakeTexture | undefined => {
  const container = elements(latest().children).find((el) => el.type === "pixiContainer");
  if (!container) return undefined;
  return elements(container.props.children).find((el) => el.type === "pixiSprite")?.props.texture;
};

const hasGraphics = (): boolean =>
  elements(latest().children).some((el) => el.type === "pixiGraphics");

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
  expect(elements(latest().children)).toHaveLength(0);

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

test("double-clicking on the void sends a ripple in centered coordinates", async () => {
  const onRipple = vi.fn();
  const { container } = await act(async () =>
    render(<MapCanvas image={null} onRipple={onRipple} />),
  );
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1000,
    height: 600,
    right: 1000,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => {},
  });

  await act(async () => latest().onInit?.());
  expect(drawnTexture()).toBeUndefined();

  fireEvent.doubleClick(surface, { clientX: 550, clientY: 280 });
  expect(onRipple).toHaveBeenCalledWith({ x: 50, y: -20 });
});

test("draws active ripples on a graphics layer", async () => {
  await act(async () =>
    render(
      <MapCanvas
        image={null}
        ripples={[{ id: 1, x: 0, y: 0, startedAt: performance.now() }]}
      />,
    ),
  );
  await act(async () => latest().onInit?.());
  expect(hasGraphics()).toBe(true);
});

test("draws the grid only while it is shown", async () => {
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  await act(async () => latest().onInit?.());

  const image = new Blob(["a"]);
  const squares = { transform: [50, 0, 10, 0, 50, 20, 0, 0, 1] as const, show: false, distance: 5, unit: "ft" };
  await act(async () => rerender(<MapCanvas image={image} grid={squares} />));
  expect(drawnTexture()).toBeDefined();
  expect(hasGraphics()).toBe(false);

  await act(async () => rerender(<MapCanvas image={image} grid={{ ...squares, show: true }} />));
  expect(hasGraphics()).toBe(true);
});

test("reports the view once a map is shown", async () => {
  const onCameraChange = vi.fn();
  const { container, rerender } = await act(async () =>
    render(<MapCanvas image={null} onCameraChange={onCameraChange} />),
  );
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  expect(onCameraChange).not.toHaveBeenCalled();

  await act(async () => rerender(<MapCanvas image={new Blob(["a"])} onCameraChange={onCameraChange} />));

  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 450, y: 250, scale: 1 });
});

test("stops drawing before destroying the texture when unmounted", async () => {
  const order: string[] = [];
  const pixiApp = { ticker: { stop: vi.fn(() => order.push("stop")) } };
  const { unmount } = await act(async () => render(<MapCanvas image={new Blob(["a"])} />));
  await act(async () => (latest().onInit as unknown as (a: unknown) => void)?.(pixiApp));
  drawnTexture()!.destroy.mockImplementation(() => order.push("destroy"));

  unmount();

  expect(order).toEqual(["stop", "destroy"]);
});

test("draws placed tokens on the map, above the grid", async () => {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response("png")));
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  await act(async () => latest().onInit?.());

  await act(async () =>
    rerender(
      <MapCanvas
        image={new Blob(["a"])}
        grid={{ transform: [50, 0, 10, 0, 50, 20, 0, 0, 1], show: true, distance: 5, unit: "ft" }}
        tokens={[
          { id: "1", src: "/api/token/aa", matrix: [2, 0, 5, 0, 3, 7, 0, 0, 1] },
          { id: "2", src: "/api/token/aa", matrix: [1, 0, 0, 0, 1, 0, 0.01, 0, 1] },
        ]}
      />,
    ),
  );

  const layers = elements(latest().children);
  expect(layers.map((el) => el.type)).toEqual(["pixiContainer", "pixiGraphics", "pixiContainer"]);
  const sprites = elements(layers[2].props.children) as ReactElement<Record<string, unknown>>[];
  expect(sprites).toHaveLength(1);
  expect(sprites[0].props).toMatchObject({ x: 5, y: 7, scale: { x: 2, y: 3 }, rotation: 0 });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/token/aa");
});

async function grabbableCanvas(grabs: boolean) {
  const handlers = {
    onGrab: vi.fn(() => grabs),
    onGrabMove: vi.fn(),
    onGrabEnd: vi.fn(),
    onCameraChange: vi.fn(),
  };
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  surface.setPointerCapture = vi.fn();
  await act(async () => latest().onInit?.());
  await act(async () => rerender(<MapCanvas image={new Blob(["a"])} {...handlers} />));
  return { surface, ...handlers };
}

test("a pointer pressed on something grabbable drags it instead of the view", async () => {
  const { surface, onGrab, onGrabMove, onGrabEnd, onCameraChange } = await grabbableCanvas(true);
  onCameraChange.mockClear();

  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 460, clientY: 260 });
  expect(onGrab).toHaveBeenCalledWith({ x: 10, y: 10 }, { shift: false });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 480, clientY: 300 });
  expect(onGrabMove).toHaveBeenCalledWith({ x: 30, y: 50 });
  fireEvent.pointerDown(surface, { pointerId: 2, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(surface, { pointerId: 2, clientX: 100, clientY: 100 });
  expect(onGrab).toHaveBeenCalledTimes(1);
  fireEvent.pointerUp(surface, { pointerId: 1 });

  expect(onGrabEnd).toHaveBeenCalledTimes(1);
  expect(onCameraChange).not.toHaveBeenCalled();
});

test("a pointer pressed on nothing grabbable pans", async () => {
  const { surface, onGrab, onGrabMove, onGrabEnd, onCameraChange } = await grabbableCanvas(false);

  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 460, clientY: 260 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 480, clientY: 300 });
  fireEvent.pointerUp(surface, { pointerId: 1 });

  expect(onGrab).toHaveBeenCalledTimes(1);
  expect(onGrabMove).not.toHaveBeenCalled();
  expect(onGrabEnd).not.toHaveBeenCalled();
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 470, y: 290, scale: 1 });
});

test("draws a ruler on top, labelled with its length where it ends", async () => {
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  await act(async () => latest().onInit?.());
  const image = new Blob(["a"]);
  await act(async () => rerender(<MapCanvas image={image} />));
  expect(hasGraphics()).toBe(false);

  const ruler = { from: { x: 0, y: 0 }, to: { x: 30, y: 40 }, label: "25 ft" };
  await act(async () => rerender(<MapCanvas image={image} ruler={ruler} crosshair />));

  expect(hasGraphics()).toBe(true);
  const label = within(container).getByTestId("ruler-label");
  expect(label).toHaveTextContent("25 ft");
  expect(label).toHaveStyle({ left: "492px", top: "278px" });
  expect(surface).toHaveClass("cursor-crosshair");

  await act(async () => rerender(<MapCanvas image={image} />));
  expect(hasGraphics()).toBe(false);
  expect(within(container).queryByTestId("ruler-label")).toBeNull();
  expect(surface).toHaveClass("cursor-grab");
});

test("a press that doesn't pan is a tap, with Shift if it was held", async () => {
  const onTap = vi.fn();
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  surface.setPointerCapture = vi.fn();
  await act(async () => latest().onInit?.());
  await act(async () => rerender(<MapCanvas image={new Blob(["a"])} onTap={onTap} />));

  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 460, clientY: 260, shiftKey: true });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 462, clientY: 261 });
  fireEvent.pointerUp(surface, { pointerId: 1 });
  expect(onTap).toHaveBeenCalledWith({ x: 10, y: 10 }, { shift: true });

  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 460, clientY: 260 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 480, clientY: 300 });
  fireEvent.pointerUp(surface, { pointerId: 1 });
  expect(onTap).toHaveBeenCalledTimes(1);
});

test("draws the selection's outlines and rectangle above the tokens", async () => {
  const { container, rerender } = await act(async () => render(<MapCanvas image={null} />));
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  await act(async () => latest().onInit?.());
  const image = new Blob(["a"]);
  await act(async () => rerender(<MapCanvas image={image} />));
  expect(hasGraphics()).toBe(false);

  await act(async () => rerender(<MapCanvas image={image} marquee={{ from: { x: 0, y: 0 }, to: { x: 5, y: 5 } }} />));
  expect(hasGraphics()).toBe(true);

  const square = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ];
  await act(async () => rerender(<MapCanvas image={image} outlines={[square]} />));
  expect(hasGraphics()).toBe(true);
});

test("0 resets the view unless locked or typing in a field", async () => {
  const onCameraChange = vi.fn();
  const image = new Blob(["a"]);
  const { container, rerender } = await act(async () =>
    render(
      <>
        <MapCanvas image={null} onCameraChange={onCameraChange} locked />
        <input aria-label="Note" />
      </>,
    ),
  );
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  surface.setPointerCapture = vi.fn();
  await act(async () => latest().onInit?.());
  await act(async () =>
    rerender(
      <>
        <MapCanvas image={image} onCameraChange={onCameraChange} locked />
        <input aria-label="Note" />
      </>,
    ),
  );

  fireEvent.pointerDown(surface, { pointerId: 1, clientX: 460, clientY: 260 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 480, clientY: 300 });
  fireEvent.pointerUp(surface, { pointerId: 1 });
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 470, y: 290, scale: 1 });

  fireEvent.keyDown(window, { key: "0" });
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 470, y: 290, scale: 1 });

  await act(async () =>
    rerender(
      <>
        <MapCanvas image={image} onCameraChange={onCameraChange} />
        <input aria-label="Note" />
      </>,
    ),
  );
  fireEvent.keyDown(screen.getByLabelText("Note"), { key: "0" });
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 470, y: 290, scale: 1 });

  fireEvent.keyDown(window, { key: "0" });
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: 450, y: 250, scale: 1 });
});

test("pull animates the camera to the target and cancels on user wheel", async () => {
  vi.useFakeTimers();
  const onCameraChange = vi.fn();
  const image = new Blob(["a"]);
  const { container, rerender } = await act(async () =>
    render(<MapCanvas image={image} onCameraChange={onCameraChange} />),
  );
  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(surface, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1000,
    height: 600,
    right: 1000,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => {},
  });
  await act(async () => latest().onInit?.());

  await act(async () =>
    rerender(<MapCanvas image={image} onCameraChange={onCameraChange} pull={{ id: 1, x: 500, y: 300, scale: 2 }} />),
  );
  await act(async () => {
    vi.advanceTimersByTime(800);
  });
  expect(onCameraChange).toHaveBeenLastCalledWith({ x: -500, y: -300, scale: 2 });

  // Starting another pull and scrolling cancels the flight immediately.
  await act(async () =>
    rerender(<MapCanvas image={image} onCameraChange={onCameraChange} pull={{ id: 2, x: 0, y: 0, scale: 1 }} />),
  );
  fireEvent.wheel(surface, { deltaY: -100, clientX: 500, clientY: 300 });
  const afterWheel = onCameraChange.mock.calls.at(-1)?.[0];
  await act(async () => {
    vi.advanceTimersByTime(800);
  });
  expect(onCameraChange.mock.calls.at(-1)?.[0]).toEqual(afterWheel);
  vi.useRealTimers();
});

test("hidden tokens are drawn faded and hover reports map coordinates", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("img")));
  const onHover = vi.fn();
  const { container } = await act(async () =>
    render(
      <MapCanvas
        image={new Blob(["a"])}
        onHover={onHover}
        tokens={[
          { id: "1", src: "/api/token/aa", matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], hidden: false },
          { id: "2", src: "/api/token/aa", matrix: [1, 0, 50, 0, 1, 0, 0, 0, 1], hidden: true },
        ]}
      />,
    ),
  );
  await act(async () => latest().onInit?.());

  const containers = elements(latest().children).filter((el) => el.type === "pixiContainer");
  const tokenSprites = elements(containers[1].props.children) as ReactElement<{ alpha?: number }>[];
  expect(tokenSprites[0].props.alpha).toBe(1);
  expect(tokenSprites[1].props.alpha).toBe(0.4);

  const surface = container.firstElementChild as HTMLElement;
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1000,
    height: 600,
    right: 1000,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => {},
  });
  fireEvent.pointerMove(surface, { clientX: 50, clientY: 50 });
  expect(onHover).toHaveBeenCalledWith(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
  fireEvent.pointerLeave(surface);
  expect(onHover).toHaveBeenLastCalledWith(null);
});
