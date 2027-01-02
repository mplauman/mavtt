import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { makeFileDropTransfer, makePng, mapUploadedResponse } from "@/test/fixtures";
import { type Camera, type Point } from "./camera";
import { type FogState } from "./fog";
import { type Grid } from "./grid";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE } from "../rail/assets";
import { type DrawnToken } from "./map-canvas";
import { MapView } from "./map-view";

const PREVIEW_CAMERA: Camera = { x: 0.5, y: 0.5, scale: 0.5 };
const MAP_CAMERA: Camera = { x: 100, y: 50, scale: 0.5 };

const preview = vi.hoisted(() => ({ loads: true }));

const grabs = vi.hoisted(() => ({
  onGrab: null as ((at: Point, keys?: { shift: boolean }) => boolean) | null,
  onGrabMove: null as ((at: Point) => void) | null,
  onGrabEnd: null as (() => void) | null,
  onTap: null as ((at: Point, keys?: { shift: boolean }) => void) | null,
  onHover: null as ((at: Point | null) => void) | null,
}));

vi.mock("./map-canvas", () => ({
  MapCanvas: ({
    image,
    grid,
    tokens,
    onCameraChange,
    onGrab,
    onGrabMove,
    onGrabEnd,
    onTap,
    onHover,
    ruler,
    crosshair,
    outlines,
    marquee,
    fog,
    fogBrush,
    zoomControls,
  }: {
    image: Blob | null;
    grid?: Grid | null;
    tokens?: DrawnToken[];
    onCameraChange?: (camera: Camera) => void;
    onGrab?: (at: Point, keys: { shift: boolean }) => boolean;
    onGrabMove?: (at: Point) => void;
    onGrabEnd?: () => void;
    onTap?: (at: Point, keys: { shift: boolean }) => void;
    onHover?: (at: Point | null) => void;
    outlines?: Point[][];
    marquee?: { from: Point; to: Point } | null;
    ruler?: { label: string } | null;
    crosshair?: boolean;
    fog?: FogState;
    fogBrush?: { radius: number; reveal: boolean; at: Point | null } | null;
    zoomControls?: boolean;
  }) => {
    const main = tokens !== undefined;
    if (main)
      Object.assign(grabs, {
        onGrab: onGrab && ((at: Point, keys = { shift: false }) => onGrab(at, keys)),
        onGrabMove,
        onGrabEnd,
        onTap: onTap && ((at: Point, keys = { shift: false }) => onTap(at, keys)),
        onHover,
      });
    useEffect(() => {
      if (main && image) onCameraChange?.(MAP_CAMERA);
      if (!main && preview.loads) onCameraChange?.(PREVIEW_CAMERA);
    }, [main, image, onCameraChange]);
    return (
      <div
        data-testid={main ? "canvas" : "preview"}
        data-size={image ? String(image.size) : "none"}
        data-grid={grid ? String(grid.transform[0]) : "none"}
        data-tokens={JSON.stringify(tokens ?? [])}
        data-ruler={JSON.stringify(ruler ?? null)}
        data-crosshair={String(!!crosshair)}
        data-outlines={JSON.stringify(outlines ?? [])}
        data-marquee={JSON.stringify(marquee ?? null)}
        data-fog={JSON.stringify(fog ?? null)}
        data-fog-brush={JSON.stringify(fogBrush ?? null)}
        data-zoom-controls={zoomControls ? "true" : undefined}
      />
    );
  },
}));

const ALIGNED: Grid = { transform: [96, 0, 0, 0, 96, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" };

const uploaded = mapUploadedResponse;

const png = (contents: string, name = "map.png") => makePng(name, contents);

const dataTransfer = makeFileDropTransfer;

function drop(files: File[]) {
  fireEvent.dragEnter(window, { dataTransfer: dataTransfer(files) });
  fireEvent.dragOver(window, { dataTransfer: dataTransfer(files) });
  fireEvent.drop(window, { dataTransfer: dataTransfer(files) });
}

let fetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  preview.loads = true;
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

test("invites a drop and still mounts the void canvas when the room has no map", () => {
  render(<MapView mapId={null} />);
  expect(screen.getByText(/drop an image anywhere/i)).toBeInTheDocument();
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "none");
});

test("draws the room's map, fetched by id", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  render(<MapView mapId="ab12" />);

  expect(await screen.findByTestId("canvas")).toHaveAttribute("data-size", "5");
  expect(fetch).toHaveBeenCalledWith("/api/map/ab12", expect.anything());
});

test("switches to a new map when the room announces one", async () => {
  fetch.mockResolvedValueOnce(new Response("old")).mockResolvedValueOnce(new Response("newer"));
  const { rerender } = render(<MapView mapId="aa" />);
  await screen.findByTestId("canvas");

  rerender(<MapView mapId="bb" />);

  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  expect(fetch).toHaveBeenLastCalledWith("/api/map/bb", expect.anything());
});

test("draws a map's grid only over that map's image", async () => {
  let arrive: (response: Response) => void = () => {};
  fetch
    .mockResolvedValueOnce(new Response("old"))
    .mockReturnValueOnce(new Promise<Response>((resolve) => (arrive = resolve)));
  const oldGrid: Grid = { transform: [10, 0, 0, 0, 10, 0, 0, 0, 1], show: true, distance: 5, unit: "ft" };
  const newGrid: Grid = { transform: [20, 0, 0, 0, 20, 0, 0, 0, 1], show: true, distance: 5, unit: "ft" };
  const { rerender } = render(<MapView mapId="aa" grid={oldGrid} />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-grid", "10"));

  rerender(<MapView mapId="bb" grid={newGrid} />);
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "3");
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-grid", "none");

  await act(async () => arrive(new Response("newer")));
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-grid", "20"));
});

test("reports a map that cannot be loaded", async () => {
  fetch.mockResolvedValue(new Response(null, { status: 500 }));
  render(<MapView mapId="ab12" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the map.");
});

test("clears a map load error after switching away and back when fetching succeeds", async () => {
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(new Response("other"))
    .mockResolvedValueOnce(new Response("recovered"));
  const { rerender } = render(<MapView mapId="ab12" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the map.");

  rerender(<MapView mapId="cd34" />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  rerender(<MapView mapId="ab12" />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "9"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("uploads a drop and opens the alignment dialog without sharing a scene", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  const file = png("new map");

  await act(async () => drop([file]));

  expect(fetch).toHaveBeenCalledWith("/api/map?name=map", { method: "PUT", body: file });
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Align map")).toBeInTheDocument();
  expect(within(dialog).getByTestId("preview")).toHaveAttribute("data-size", "7");
  expect(within(dialog).getByTestId("preview")).toHaveAttribute("data-zoom-controls", "true");
  expect(screen.getByTestId("canvas")).not.toHaveAttribute("data-zoom-controls");
  expect(within(dialog).getByLabelText("Make current")).toBeChecked();
  expect(within(dialog).getByLabelText("Show grid in play")).not.toBeChecked();
  expect(within(dialog).queryByRole("button", { name: "Skip" })).not.toBeInTheDocument();
  expect(onCreateScenes).not.toHaveBeenCalled();
});

test("the preview shows the grid even when it is hidden in play", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  render(<MapView mapId={null} />);
  await act(async () => drop([png("new map")]));
  expect(screen.getByTestId("alignment-grid")).toBeInTheDocument();

  fireEvent.click(screen.getByLabelText("Show grid in play"));

  expect(screen.getByTestId("alignment-grid")).toBeInTheDocument();
});

test("the square size can be picked from a list", async () => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("new map")]));
  const size = screen.getByRole("combobox", { name: "Square size" });
  expect(size).toHaveTextContent("5ft");

  fireEvent.keyDown(size, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "10ft" }));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: { ...ALIGNED, distance: 10, unit: "ft" }, current: true, name: "map" },
  ]);
});

test("custom distance and unit can be entered directly", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("new map")]));

  const distance = screen.getByRole("spinbutton", { name: "Square distance" });
  const unit = screen.getByRole("textbox", { name: "Square unit" });
  const importBtn = screen.getByRole("button", { name: "Import" });

  fireEvent.change(distance, { target: { value: "0" } });
  expect(importBtn).toBeDisabled();

  fireEvent.change(distance, { target: { value: "1.5" } });
  fireEvent.change(unit, { target: { value: "m" } });
  expect(importBtn).not.toBeDisabled();
  expect(screen.getByRole("combobox", { name: "Square size" })).toHaveTextContent("Custom");

  fireEvent.click(importBtn);
  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: { ...ALIGNED, distance: 1.5, unit: "m" }, current: true, name: "map" },
  ]);
});

test("confirming makes the scene with the aligned grid", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("new map")]));

  fireEvent.click(screen.getByLabelText("Show grid in play"));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: { ...ALIGNED, show: true }, current: true, name: "map" },
  ]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("cancelling makes no scenes, and the next drop works again", async () => {
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("new map")]));

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onCreateScenes).not.toHaveBeenCalled();
  await act(async () => drop([png("another")]));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("a map that already has a scene makes another scene with its grid, without the dialog", async () => {
  fetch.mockResolvedValueOnce(uploaded(4, true));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);

  await act(async () => drop([png("old map", "Town.png")]));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onCreateScenes).toHaveBeenCalledWith([{ mapId: new Uint8Array([4]), grid: null, current: true, name: "Town" }]);
});

test("only new maps in a drop are aligned; known ones get scenes straight away", async () => {
  fetch.mockResolvedValueOnce(uploaded(1, true)).mockResolvedValueOnce(uploaded(2));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);

  await act(async () => drop([png("old", "Old.png"), png("brand new")]));

  expect(onCreateScenes).toHaveBeenCalledWith([{ mapId: new Uint8Array([1]), grid: null, current: false, name: "Old" }]);
  expect(screen.getByText("Align map")).toBeInTheDocument();
  expect(screen.getByTestId("preview")).toHaveAttribute("data-size", "9");
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(onCreateScenes).toHaveBeenLastCalledWith([{ mapId: new Uint8Array([2]), grid: ALIGNED, current: true, name: "map" }]);
});

test("steps through several images, leaving skipped ones out", async () => {
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2)).mockResolvedValueOnce(uploaded(3));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("a"), png("bb"), png("ccc")]));

  expect(screen.getByText("Align map 1 of 3")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  expect(screen.getByTestId("preview")).toHaveAttribute("data-size", "3");
  fireEvent.click(screen.getByLabelText("Make current"));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: ALIGNED, current: false, name: "map" },
    { mapId: new Uint8Array([3]), grid: ALIGNED, current: true, name: "map" },
  ]);
});

test("a failed upload explains itself and opens no dialog", async () => {
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(new Response(null, { status: 413 }));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);

  await act(async () => drop([png("a"), png("b")]));

  expect(await screen.findByRole("alert")).toHaveTextContent(/larger than 50 mib/i);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onCreateScenes).not.toHaveBeenCalled();
});

test("shows a drop overlay while dragging files over the page", async () => {
  render(<MapView mapId={null} />);

  fireEvent.dragEnter(window, { dataTransfer: dataTransfer([]) });
  expect(await screen.findByText("Drop to add a map")).toBeInTheDocument();

  fireEvent.dragLeave(window, { dataTransfer: dataTransfer([]) });
  expect(screen.queryByText("Drop to add a map")).not.toBeInTheDocument();
});

test("explains a file that can't be a map and keeps the old map", async () => {
  fetch.mockResolvedValueOnce(new Response("old"));
  render(<MapView mapId="aa" />);
  await screen.findByTestId("canvas");

  await act(async () => drop([new File(["gif"], "a.gif", { type: "image/gif" })]));

  expect(await screen.findByRole("alert")).toHaveTextContent(/only png, jpeg and webp/i);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "3");
});

test("new scenes are named after their files", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("caves", "Goblin Caves.png")]));

  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: ALIGNED, current: true, name: "Goblin Caves" },
  ]);
});

const sceneDrag = (id: string) => ({
  types: [SCENE_DRAG_TYPE],
  getData: (type: string) => (type === SCENE_DRAG_TYPE ? id : ""),
  dropEffect: "none",
});

test("a scene dragged onto the map is shown, without uploading or the drop overlay", () => {
  const onShowScene = vi.fn();
  render(<MapView mapId={null} onShowScene={onShowScene} />);
  const view = screen.getByTestId("map-view");
  const dataTransfer = sceneDrag("2");

  fireEvent.dragEnter(view, { dataTransfer });
  expect(screen.queryByText("Drop to add a map")).not.toBeInTheDocument();
  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("move");
  fireEvent.drop(view, { dataTransfer });

  expect(onShowScene).toHaveBeenCalledWith("2");
  expect(fetch).not.toHaveBeenCalled();
});

test("a map dragged onto the canvas makes a scene from it", () => {
  const onSceneFromMap = vi.fn();
  render(<MapView mapId={null} onSceneFromMap={onSceneFromMap} />);
  const view = screen.getByTestId("map-view");
  const id = "ab".repeat(32);
  const dataTransfer = {
    types: [MAP_DRAG_TYPE],
    getData: (type: string) => (type === MAP_DRAG_TYPE ? id : ""),
    dropEffect: "none",
  };

  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("copy");
  fireEvent.drop(view, { dataTransfer });

  expect(onSceneFromMap).toHaveBeenCalledWith(id);
  expect(fetch).not.toHaveBeenCalled();
});

test("drags that aren't scenes or files are left alone", () => {
  const onShowScene = vi.fn();
  render(<MapView mapId={null} onShowScene={onShowScene} />);
  const view = screen.getByTestId("map-view");
  const dataTransfer = { types: ["text/plain"], getData: () => "2" };

  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(true);
  fireEvent.drop(view, { dataTransfer });

  expect(onShowScene).not.toHaveBeenCalled();
});

test("files another surface has already taken are left alone", async () => {
  const onCreateScenes = vi.fn();
  render(
    <>
      <MapView mapId={null} onCreateScenes={onCreateScenes} />
      <div data-testid="rail" />
    </>,
  );
  const rail = screen.getByTestId("rail");
  rail.addEventListener("drop", (event) => event.preventDefault());

  await act(async () => fireEvent.drop(rail, { dataTransfer: dataTransfer([png("token")]) }));

  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("a map can't be confirmed until its preview has loaded", async () => {
  preview.loads = false;
  fetch.mockResolvedValueOnce(uploaded(1)).mockResolvedValueOnce(uploaded(2));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("a"), png("b")]));

  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  expect(onCreateScenes).not.toHaveBeenCalled();
});

const GOBLIN = { id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: "aa", transform: [100, 0, 0, 0, 100, 0, 0, 0, 1] as const }], collections: [] };

const tokenDrag = (id: string) => ({
  types: [TOKEN_DRAG_TYPE],
  getData: (type: string) => (type === TOKEN_DRAG_TYPE ? id : ""),
  dropEffect: "none",
});

test("draws placed tokens to the map's grid, once its image is up", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  render(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={[{ id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false }]} />);
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  expect(JSON.parse(canvas.getAttribute("data-tokens")!)).toEqual([
    { id: "7", src: "/api/token/aa", matrix: [0.96, 0, 96, 0, 0.96, 0, 0, 0, 1], hidden: false },
  ]);
});

test("draws each placement with its own variant", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const twoFaced = {
    ...GOBLIN,
    variants: [...GOBLIN.variants, { id: "2", imageId: "bb", transform: [50, 0, 0, 0, 50, 0, 0, 0, 1] as const }],
  };
  const placed = [
    { id: "7", tokenId: "1", variantId: "2", x: 144, y: 48, hidden: false },
    { id: "8", tokenId: "1", variantId: "9", x: 144, y: 48, hidden: false },
  ];
  render(<MapView mapId="ab12" grid={ALIGNED} tokens={[twoFaced]} placed={placed} />);
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  expect(JSON.parse(canvas.getAttribute("data-tokens")!)).toEqual([
    { id: "7", src: "/api/token/bb", matrix: [1.92, 0, 96, 0, 1.92, 0, 0, 0, 1], hidden: false },
  ]);
});

test("tokens aren't drawn without a grid, or when their token is unknown", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [{ id: "7", tokenId: "1", variantId: "1", x: 0, y: 0, hidden: false }];
  const { rerender } = render(<MapView mapId="ab12" grid={null} tokens={[GOBLIN]} placed={placed} />);
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));
  expect(canvas).toHaveAttribute("data-tokens", "[]");

  rerender(<MapView mapId="ab12" grid={ALIGNED} tokens={[]} placed={placed} />);
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-tokens", "[]");
});

function dropAt(target: HTMLElement, dataTransfer: object, clientX: number, clientY: number) {
  const event = createEvent.drop(target, { dataTransfer });
  Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
  return event;
}

test("a token dragged onto the map is placed where it lands, in map pixels", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const onPlaceToken = vi.fn();
  render(<MapView mapId="ab12" grid={ALIGNED} onPlaceToken={onPlaceToken} />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  const view = screen.getByTestId("map-view");
  const dataTransfer = tokenDrag("1");

  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("copy");
  fireEvent(view, dropAt(view, dataTransfer, 300, 150));

  expect(onPlaceToken).toHaveBeenCalledWith("1", { x: 400, y: 200 });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("tokens can't be dropped before there is a map to place them on", () => {
  const onPlaceToken = vi.fn();
  render(<MapView mapId={null} onPlaceToken={onPlaceToken} />);
  const view = screen.getByTestId("map-view");
  const dataTransfer = tokenDrag("1");

  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(true);
  fireEvent.drop(view, { dataTransfer, clientX: 300, clientY: 150 });

  expect(onPlaceToken).not.toHaveBeenCalled();
});

async function goblinOnTheMap(onMoveTokens = vi.fn()) {
  fetch.mockResolvedValue(new Response("12345"));
  render(
    <MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={[{ id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false }]} onMoveTokens={onMoveTokens} />,
  );
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  return onMoveTokens;
}

test("a placed token is dragged by its footprint, keeping its grip", async () => {
  const onMoveTokens = await goblinOnTheMap();

  expect(grabs.onGrab!({ x: 150, y: 60 })).toBe(true);
  act(() => grabs.onGrabMove!({ x: 250, y: 160 }));
  expect(onMoveTokens).toHaveBeenLastCalledWith([{ placedId: "7", at: { x: 244, y: 148 } }], false);
  act(() => grabs.onGrabEnd!());

  expect(onMoveTokens).toHaveBeenLastCalledWith([{ placedId: "7", at: { x: 244, y: 148 } }], true);
});

test("pressing beside a token leaves it to pan, and pressing without moving sends nothing", async () => {
  const onMoveTokens = await goblinOnTheMap();

  expect(grabs.onGrab!({ x: 90, y: 60 })).toBe(false);
  expect(grabs.onGrab!({ x: 150, y: 60 })).toBe(true);
  act(() => grabs.onGrabEnd!());

  expect(onMoveTokens).not.toHaveBeenCalled();
});

const rulerOf = () => JSON.parse(screen.getByTestId("canvas").getAttribute("data-ruler")!);

test("with the ruler, dragging measures in the grid's unit instead of moving tokens", async () => {
  const onMoveTokens = vi.fn();
  fetch.mockResolvedValue(new Response("12345"));
  const { rerender } = render(
    <MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={[{ id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false }]} onMoveTokens={onMoveTokens} />,
  );
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-crosshair", "false");
  rerender(
    <MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={[{ id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false }]} onMoveTokens={onMoveTokens} tool="ruler" />,
  );
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-crosshair", "true");

  let grabbed = false;
  act(() => {
    grabbed = grabs.onGrab!({ x: 150, y: 60 });
  });
  expect(grabbed).toBe(true);
  expect(rulerOf()).toEqual({ from: { x: 150, y: 60 }, to: { x: 150, y: 60 }, label: "0 ft" });

  act(() => grabs.onGrabMove!({ x: 438, y: 444 }));
  expect(rulerOf()).toEqual({ from: { x: 150, y: 60 }, to: { x: 438, y: 444 }, label: "25 ft" });

  act(() => grabs.onGrabEnd!());
  expect(rulerOf()).toBeNull();
  expect(onMoveTokens).not.toHaveBeenCalled();
});

test("the ruler needs a shown map to measure on", () => {
  render(<MapView mapId={null} tool="ruler" />);
  expect(grabs.onGrab!({ x: 0, y: 0 })).toBe(false);
});

test("dragging a token measures how far it has moved, until it is dropped", async () => {
  await goblinOnTheMap();
  expect(rulerOf()).toBeNull();

  act(() => {
    grabs.onGrab!({ x: 150, y: 60 });
  });
  expect(rulerOf()).toBeNull();

  // Two 96 px squares right: the ruler runs from the token's middle, not the pointer.
  act(() => grabs.onGrabMove!({ x: 342, y: 60 }));
  expect(rulerOf()).toEqual({ from: { x: 144, y: 48 }, to: { x: 336, y: 48 }, label: "10 ft" });
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-crosshair", "false");

  act(() => grabs.onGrabEnd!());
  expect(rulerOf()).toBeNull();
});

const SHIFT = { shift: true };

/** The room's map with goblins placed as tokens 7 (on the square from (96, 0)) and 8 (on the square from (288, 0)). */
async function goblinsOnTheMap(onRemoveTokens = vi.fn(), onMoveTokens = vi.fn()) {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  render(
    <MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} onMoveTokens={onMoveTokens} onRemoveTokens={onRemoveTokens} />,
  );
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
}

const outlined = () => JSON.parse(screen.getByTestId("canvas").getAttribute("data-outlines")!) as Point[][];
const outlinedLefts = () => outlined().map((corners) => corners[0].x);

const click = (at: Point, keys = { shift: false }) =>
  act(() => {
    if (grabs.onGrab!(at, keys)) grabs.onGrabEnd!();
    else grabs.onTap!(at, keys);
  });

test("clicking a token selects it alone, outlining its footprint", async () => {
  await goblinsOnTheMap();
  expect(outlined()).toEqual([]);

  click({ x: 150, y: 60 });
  expect(outlined()).toEqual([
    [
      { x: 96, y: 0 },
      { x: 192, y: 0 },
      { x: 192, y: 96 },
      { x: 96, y: 96 },
    ],
  ]);

  click({ x: 340, y: 60 });
  expect(outlinedLefts()).toEqual([288]);
});

test("Shift+click adds a token to the selection, or takes it away", async () => {
  await goblinsOnTheMap();
  click({ x: 150, y: 60 });
  click({ x: 340, y: 60 }, SHIFT);
  expect(outlinedLefts()).toEqual([96, 288]);

  click({ x: 150, y: 60 }, SHIFT);
  expect(outlinedLefts()).toEqual([288]);
});

test("clicking empty map clears the selection, but Shift+clicking it doesn't", async () => {
  await goblinsOnTheMap();
  click({ x: 150, y: 60 });

  click({ x: 600, y: 600 }, SHIFT);
  expect(outlinedLefts()).toEqual([96]);

  click({ x: 600, y: 600 });
  expect(outlined()).toEqual([]);
});

test("Shift+dragging on empty map adds every token the rectangle touches", async () => {
  await goblinsOnTheMap();
  click({ x: 340, y: 60 });

  let grabbed = false;
  act(() => {
    grabbed = grabs.onGrab!({ x: 0, y: 200 }, SHIFT);
  });
  expect(grabbed).toBe(true);
  act(() => grabs.onGrabMove!({ x: 150, y: 90 }));
  expect(JSON.parse(screen.getByTestId("canvas").getAttribute("data-marquee")!)).toEqual({
    from: { x: 0, y: 200 },
    to: { x: 150, y: 90 },
  });
  act(() => grabs.onGrabEnd!());

  expect(outlinedLefts()).toEqual([288, 96]);
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-marquee", "null");
});

test("dragging a token that isn't selected selects it alone", async () => {
  await goblinsOnTheMap();
  click({ x: 150, y: 60 });

  act(() => {
    grabs.onGrab!({ x: 340, y: 60 });
  });
  act(() => grabs.onGrabMove!({ x: 400, y: 60 }));
  act(() => grabs.onGrabEnd!());

  // The move itself is the room's to report; the token's spot is unchanged here.
  expect(outlinedLefts()).toEqual([288]);
});

test("the selection is forgotten on another scene, and drops tokens no longer placed", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  const { rerender } = render(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  click({ x: 150, y: 60 });
  click({ x: 340, y: 60 }, SHIFT);

  rerender(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed.slice(1)} />);
  expect(outlinedLefts()).toEqual([288]);

  rerender(<MapView mapId="cd34" grid={ALIGNED} tokens={[GOBLIN]} placed={placed.slice(1)} />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  rerender(<MapView mapId="cd34" grid={ALIGNED} tokens={[GOBLIN]} placed={placed.slice(1)} />);
  expect(outlined()).toEqual([]);
});

test("Delete or Backspace removes the selected tokens", async () => {
  const onRemoveTokens = vi.fn();
  await goblinsOnTheMap(onRemoveTokens);
  fireEvent.keyDown(window, { key: "Delete" });
  expect(onRemoveTokens).not.toHaveBeenCalled();

  click({ x: 150, y: 60 });
  click({ x: 340, y: 60 }, SHIFT);
  fireEvent.keyDown(window, { key: "Delete" });
  expect(onRemoveTokens).toHaveBeenLastCalledWith(["7", "8"]);
  fireEvent.keyDown(window, { key: "Backspace" });
  expect(onRemoveTokens).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(window, { key: "Delete", metaKey: true });
  expect(onRemoveTokens).toHaveBeenCalledTimes(2);
});

test("dragging a selected token moves the whole selection, measuring from the dragged token", async () => {
  const onMoveTokens = vi.fn();
  await goblinsOnTheMap(vi.fn(), onMoveTokens);
  act(() => {
    grabs.onGrab!({ x: 150, y: 60 });
    grabs.onGrabEnd!();
  });
  act(() => {
    grabs.onGrab!({ x: 340, y: 60 }, SHIFT);
    grabs.onGrabEnd!();
  });

  act(() => {
    grabs.onGrab!({ x: 340, y: 60 });
  });
  act(() => grabs.onGrabMove!({ x: 340, y: 156 }));
  expect(onMoveTokens).toHaveBeenLastCalledWith(
    [
      { placedId: "7", at: { x: 144, y: 144 } },
      { placedId: "8", at: { x: 336, y: 144 } },
    ],
    false,
  );
  expect(rulerOf()).toMatchObject({ from: { x: 336, y: 48 }, to: { x: 336, y: 144 } });

  act(() => grabs.onGrabEnd!());
  expect(onMoveTokens).toHaveBeenLastCalledWith(
    [
      { placedId: "7", at: { x: 144, y: 144 } },
      { placedId: "8", at: { x: 336, y: 144 } },
    ],
    true,
  );
});

test("dragging an unselected token moves it alone", async () => {
  const onMoveTokens = vi.fn();
  await goblinsOnTheMap(vi.fn(), onMoveTokens);
  act(() => {
    grabs.onGrab!({ x: 150, y: 60 });
    grabs.onGrabEnd!();
  });

  act(() => {
    grabs.onGrab!({ x: 340, y: 60 });
  });
  act(() => grabs.onGrabMove!({ x: 340, y: 156 }));
  expect(onMoveTokens).toHaveBeenLastCalledWith([{ placedId: "8", at: { x: 336, y: 144 } }], false);
  expect(outlinedLefts()).toEqual([288]);
});

test("player view omits hidden tokens from drawing, hit-testing, and marquee selection", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: true },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  render(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} canSeeHidden={false} />);
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  expect(JSON.parse(canvas.getAttribute("data-tokens")!).map((t: DrawnToken) => t.id)).toEqual(["8"]);
  expect(grabs.onGrab!({ x: 150, y: 60 })).toBe(false);

  act(() => {
    grabs.onGrab!({ x: 100, y: 10 }, SHIFT);
  });
  act(() => {
    grabs.onGrabMove!({ x: 350, y: 80 });
  });
  act(() => {
    grabs.onGrabEnd!();
  });
  expect(outlinedLefts()).toEqual([288]);
  expect(screen.queryByRole("button", { name: /token/ })).toBeNull();
});

test("gm view draws hidden tokens and toggles them via overlay button and V hotkey", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const onSetTokensHidden = vi.fn();
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: true },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  render(
    <MapView
      mapId="ab12"
      grid={ALIGNED}
      tokens={[GOBLIN]}
      placed={placed}
      canSeeHidden
      onSetTokensHidden={onSetTokensHidden}
    />,
  );
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  expect(JSON.parse(canvas.getAttribute("data-tokens")!).map((t: DrawnToken) => ({ id: t.id, hidden: t.hidden }))).toEqual([
    { id: "7", hidden: true },
    { id: "8", hidden: false },
  ]);

  act(() => grabs.onHover!({ x: 144, y: 48 }));
  const showBtn = screen.getByRole("button", { name: "Show token" });
  fireEvent.click(showBtn);
  expect(onSetTokensHidden).toHaveBeenLastCalledWith(["7"], false);

  act(() => grabs.onHover!(null));
  expect(screen.queryByRole("button", { name: "Show token" })).toBeNull();

  click({ x: 144, y: 48 });
  click({ x: 336, y: 48 }, SHIFT);
  fireEvent.keyDown(window, { key: "v" });
  expect(onSetTokensHidden).toHaveBeenLastCalledWith(["7", "8"], true);
});

test("player view omits tokens covered by fog, and fog tool paints strokes in gm view", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  const fog = {
    filled: false,
    strokes: [{ id: "1", reveal: false, radius: 80, points: [{ x: 144, y: 48 }] }],
  };
  const { rerender } = render(
    <MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} fog={fog} canSeeHidden={false} />,
  );
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  expect(JSON.parse(canvas.getAttribute("data-tokens")!).map((t: DrawnToken) => t.id)).toEqual(["8"]);

  const onAddFogStroke = vi.fn();
  rerender(
    <MapView
      mapId="ab12"
      grid={ALIGNED}
      tokens={[GOBLIN]}
      placed={placed}
      fog={fog}
      canSeeHidden
      canEditFog
      tool="fog"
      fogReveal={false}
      fogRadius={32}
      onAddFogStroke={onAddFogStroke}
    />,
  );
  act(() => {
    grabs.onGrab!({ x: 200, y: 60 });
  });
  act(() => {
    grabs.onGrabMove!({ x: 260, y: 60 });
  });
  act(() => {
    grabs.onGrabEnd!();
  });
  expect(onAddFogStroke).toHaveBeenCalledWith({
    reveal: false,
    radius: 32,
    points: [
      { x: 200, y: 60 },
      { x: 260, y: 60 },
    ],
  });
});

test("fogReveal controls cover vs reveal strokes even while Shift is held", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const onAddFogStroke = vi.fn();
  render(
    <MapView
      mapId="ab12"
      grid={ALIGNED}
      canSeeHidden
      canEditFog
      tool="fog"
      fogReveal={false}
      fogRadius={32}
      onAddFogStroke={onAddFogStroke}
    />,
  );
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));

  act(() => {
    grabs.onGrab!({ x: 200, y: 60 }, SHIFT);
  });
  expect(JSON.parse(canvas.getAttribute("data-fog-brush")!)).toMatchObject({ reveal: false, radius: 32 });
  expect(JSON.parse(canvas.getAttribute("data-fog")!).strokes).toHaveLength(1);

  act(() => {
    grabs.onGrabMove!({ x: 260, y: 60 });
  });
  act(() => {
    grabs.onGrabEnd!();
  });

  expect(JSON.parse(canvas.getAttribute("data-fog")!).strokes).toEqual([]);
  expect(onAddFogStroke).toHaveBeenCalledWith({
    reveal: false,
    radius: 32,
    points: [
      { x: 200, y: 60 },
      { x: 260, y: 60 },
    ],
  });
});

test("fogPreview displays the fog brush ring at the cursor outside fog mode", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const { rerender } = render(
    <MapView mapId="ab12" grid={ALIGNED} canSeeHidden canEditFog fogRadius={48} fogPreview={false} />,
  );
  const canvas = await screen.findByTestId("canvas");
  await vi.waitFor(() => expect(canvas).toHaveAttribute("data-size", "5"));
  expect(JSON.parse(canvas.getAttribute("data-fog-brush")!)).toBeNull();

  act(() => grabs.onHover!({ x: 210, y: 90 }));
  rerender(<MapView mapId="ab12" grid={ALIGNED} canSeeHidden canEditFog fogRadius={60} fogPreview />);
  expect(JSON.parse(canvas.getAttribute("data-fog-brush")!)).toEqual({
    radius: 60,
    reveal: true,
    at: { x: 210, y: 90 },
  });

  rerender(<MapView mapId="ab12" grid={ALIGNED} canSeeHidden canEditFog fogRadius={60} fogPreview={false} />);
  expect(JSON.parse(canvas.getAttribute("data-fog-brush")!)).toBeNull();
});

test("selecting a token that becomes fog-covered in player view drops it from selection", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  const placed = [
    { id: "7", tokenId: "1", variantId: "1", x: 144, y: 48, hidden: false },
    { id: "8", tokenId: "1", variantId: "1", x: 336, y: 48, hidden: false },
  ];
  const { rerender } = render(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} canSeeHidden={false} />);
  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));

  click({ x: 150, y: 60 });
  click({ x: 340, y: 60 }, SHIFT);
  expect(outlinedLefts()).toEqual([96, 288]);

  const fog = {
    filled: false,
    strokes: [{ id: "1", reveal: false, radius: 80, points: [{ x: 144, y: 48 }] }],
  };
  rerender(<MapView mapId="ab12" grid={ALIGNED} tokens={[GOBLIN]} placed={placed} fog={fog} canSeeHidden={false} />);
  expect(outlinedLefts()).toEqual([288]);
});
