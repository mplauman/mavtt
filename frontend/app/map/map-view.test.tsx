import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MapView } from "./map-view";

// PixiJS needs WebGL, which jsdom lacks; show which image would be drawn.
vi.mock("./map-canvas", () => ({
  MapCanvas: ({ image }: { image: Blob | null }) => (
    <div data-testid="canvas" data-size={image ? String(image.size) : "none"} />
  ),
}));

const png = (contents: string) => new File([contents], "map.png", { type: "image/png" });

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

test("reports a map that cannot be loaded", async () => {
  fetch.mockResolvedValue(new Response(null, { status: 500 }));
  render(<MapView mapId="ab12" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the map.");
});

test("uploads a dropped image and leaves the announcement to the room", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<MapView mapId={null} />);

  const file = png("new map");
  await act(async () => drop([file]));

  expect(fetch).toHaveBeenCalledWith("/api/map", { method: "PUT", body: file });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("shows a drop overlay while dragging files over the page", async () => {
  render(<MapView mapId={null} />);

  fireEvent.dragEnter(window, { dataTransfer: dataTransfer([]) });
  expect(await screen.findByText("Drop to replace the map")).toBeInTheDocument();

  fireEvent.dragLeave(window, { dataTransfer: dataTransfer([]) });
  expect(screen.queryByText("Drop to replace the map")).not.toBeInTheDocument();
});

test("explains a rejected upload and keeps the old map", async () => {
  fetch.mockResolvedValueOnce(new Response("old")).mockResolvedValueOnce(new Response(null, { status: 415 }));
  render(<MapView mapId="aa" />);
  await screen.findByTestId("canvas");

  await act(async () => drop([new File(["gif"], "a.gif", { type: "image/gif" })]));

  expect(await screen.findByRole("alert")).toHaveTextContent(/only png, jpeg and webp/i);
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "3");
});
