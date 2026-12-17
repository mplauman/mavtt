import { create, toBinary } from "@bufbuild/protobuf";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MapUploadedSchema } from "../../gen/mavtt/v1/room_pb";
import { type Camera } from "./camera";
import { type Grid } from "./grid";
import { SCENE_DRAG_TYPE } from "../rail/scenes";
import { MapView } from "./map-view";

// The camera the alignment preview reports: map squares of 96 px line up
// with the dialog's 48 px squares at half zoom.
const PREVIEW_CAMERA: Camera = { x: 0.5, y: 0.5, scale: 0.5 };

// Whether the mocked preview loads its image, and so reports a camera.
const preview = vi.hoisted(() => ({ loads: true }));

// PixiJS needs WebGL, which jsdom lacks; show which image would be drawn.
vi.mock("./map-canvas", () => ({
  MapCanvas: ({
    image,
    grid,
    onCameraChange,
  }: {
    image: Blob | null;
    grid?: Grid | null;
    onCameraChange?: (camera: Camera) => void;
  }) => {
    useEffect(() => {
      if (preview.loads) onCameraChange?.(PREVIEW_CAMERA);
    }, [onCameraChange]);
    return (
      <div
        data-testid={onCameraChange ? "preview" : "canvas"}
        data-size={image ? String(image.size) : "none"}
        data-grid={grid ? String(grid.transform[0]) : "none"}
      />
    );
  },
}));

const ALIGNED: Grid = { transform: [96, 0, 0, 0, 96, 0, 0, 0, 1], show: true, distance: 5, unit: "ft" };

const uploaded = (byte: number, hasScene = false) =>
  new Response(
    toBinary(MapUploadedSchema, create(MapUploadedSchema, { map: { id: new Uint8Array([byte]) }, hasScene })).slice(),
    { status: 200 },
  );

const png = (contents: string, name = "map.png") => new File([contents], name, { type: "image/png" });

function dataTransfer(files: File[]) {
  return { types: ["Files"], files };
}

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

afterEach(() => {
  vi.unstubAllGlobals();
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
  // The old image is still up while the new one loads.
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

test("uploads a drop and opens the alignment dialog without sharing a scene", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  const file = png("new map");

  await act(async () => drop([file]));

  expect(fetch).toHaveBeenCalledWith("/api/map", { method: "PUT", body: file });
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText("Align map")).toBeInTheDocument();
  expect(within(dialog).getByTestId("preview")).toHaveAttribute("data-size", "7");
  expect(within(dialog).getByLabelText("Make current")).toBeChecked();
  expect(within(dialog).getByLabelText("Show grid in play")).toBeChecked();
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
  // Radix Select uses pointer capture and scrolling, which jsdom lacks.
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
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: { ...ALIGNED, distance: 10, unit: "ft" }, current: true, name: "map" },
  ]);
});

test("confirming makes the scene with the aligned grid", async () => {
  fetch.mockResolvedValueOnce(uploaded(1));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);
  await act(async () => drop([png("new map")]));

  fireEvent.click(screen.getByLabelText("Show grid in play"));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  expect(onCreateScenes).toHaveBeenCalledWith([
    { mapId: new Uint8Array([1]), grid: { ...ALIGNED, show: false }, current: true, name: "map" },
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

test("a map that already has a scene switches to it without the dialog", async () => {
  fetch.mockResolvedValueOnce(uploaded(4, true));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);

  await act(async () => drop([png("old map")]));

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onCreateScenes).toHaveBeenCalledWith([{ mapId: new Uint8Array([4]), grid: null, current: true, name: "" }]);
});

test("only new maps in a drop are aligned", async () => {
  fetch.mockResolvedValueOnce(uploaded(1, true)).mockResolvedValueOnce(uploaded(2));
  const onCreateScenes = vi.fn();
  render(<MapView mapId={null} onCreateScenes={onCreateScenes} />);

  await act(async () => drop([png("old"), png("brand new")]));

  expect(screen.getByText("Align map")).toBeInTheDocument();
  expect(screen.getByTestId("preview")).toHaveAttribute("data-size", "9");
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(onCreateScenes).toHaveBeenCalledWith([{ mapId: new Uint8Array([2]), grid: ALIGNED, current: true, name: "map" }]);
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
  // Making the last image current takes it away from the first.
  fireEvent.click(screen.getByLabelText("Make current"));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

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

  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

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
  // Accepting the drag is what lets it be dropped.
  expect(fireEvent.dragOver(view, { dataTransfer })).toBe(false);
  expect(dataTransfer.dropEffect).toBe("move");
  fireEvent.drop(view, { dataTransfer });

  expect(onShowScene).toHaveBeenCalledWith("2");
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
  // Skipping needs no alignment.
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  expect(onCreateScenes).not.toHaveBeenCalled();
});
