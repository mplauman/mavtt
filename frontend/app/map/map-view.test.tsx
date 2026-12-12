import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MapView } from "./map-view";
import type { RoomEvents } from "./room";

// PixiJS needs WebGL, which jsdom lacks; show which image would be drawn.
vi.mock("./map-canvas", () => ({
  MapCanvas: ({ image }: { image: Blob }) => <div data-testid="canvas" data-size={image.size} />,
}));

// Stand in for the WebSocket: tests play the room's part through `room`.
const room = vi.hoisted(() => ({ events: null as RoomEvents | null, stop: () => {} }));
vi.mock("./room", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./room")>()),
  connectRoom: (_url: string, events: RoomEvents) => {
    room.events = events;
    room.stop = vi.fn();
    return room.stop;
  },
}));

const roomSays = (say: (events: RoomEvents) => void) => act(() => say(room.events!));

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
  room.events = null;
  sessionStorage.clear();
  fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("invites a drop when the room has no map", () => {
  render(<MapView />);
  roomSays((r) => r.onMap(null));
  expect(screen.getByText(/drop an image anywhere/i)).toBeInTheDocument();
});

test("draws the room's map, fetched by id", async () => {
  fetch.mockResolvedValue(new Response("12345"));
  render(<MapView />);
  roomSays((r) => r.onMap("ab12"));

  expect(await screen.findByTestId("canvas")).toHaveAttribute("data-size", "5");
  expect(fetch).toHaveBeenCalledWith("/api/map/ab12", expect.anything());
});

test("switches to a new map when the room announces one", async () => {
  fetch.mockResolvedValueOnce(new Response("old")).mockResolvedValueOnce(new Response("newer"));
  render(<MapView />);
  roomSays((r) => r.onMap("aa"));
  await screen.findByTestId("canvas");

  roomSays((r) => r.onMap("bb"));

  await vi.waitFor(() => expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "5"));
  expect(fetch).toHaveBeenLastCalledWith("/api/map/bb", expect.anything());
});

test("reports a map that cannot be loaded", async () => {
  fetch.mockResolvedValue(new Response(null, { status: 500 }));
  render(<MapView />);
  roomSays((r) => r.onMap("ab12"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the map.");
});

test("shows when it is reconnecting", () => {
  render(<MapView />);
  roomSays((r) => r.onStatus("reconnecting"));
  expect(screen.getByText("Reconnecting…")).toBeInTheDocument();

  roomSays((r) => r.onStatus("connected"));
  expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
});

test("disconnects when unmounted", () => {
  const { unmount } = render(<MapView />);
  unmount();
  expect(room.stop).toHaveBeenCalled();
});

test("reloads once on a protocol mismatch, then asks for a refresh", () => {
  const reload = vi.fn();
  const first = render(<MapView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  first.unmount();

  // The reloaded page still disagrees with the server: don't loop.
  render(<MapView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert")).toHaveTextContent(/out of date/i);
});

test("uploads a dropped image and leaves the announcement to the room", async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<MapView />);
  roomSays((r) => r.onMap(null));

  const file = png("new map");
  await act(async () => drop([file]));

  expect(fetch).toHaveBeenCalledWith("/api/map", { method: "PUT", body: file });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("shows a drop overlay while dragging files over the page", async () => {
  render(<MapView />);

  fireEvent.dragEnter(window, { dataTransfer: dataTransfer([]) });
  expect(await screen.findByText("Drop to replace the map")).toBeInTheDocument();

  fireEvent.dragLeave(window, { dataTransfer: dataTransfer([]) });
  expect(screen.queryByText("Drop to replace the map")).not.toBeInTheDocument();
});

test("explains a rejected upload and keeps the old map", async () => {
  fetch.mockResolvedValueOnce(new Response("old")).mockResolvedValueOnce(new Response(null, { status: 415 }));
  render(<MapView />);
  roomSays((r) => r.onMap("aa"));
  await screen.findByTestId("canvas");

  await act(async () => drop([new File(["gif"], "a.gif", { type: "image/gif" })]));

  expect(await screen.findByRole("alert")).toHaveTextContent(/only png, jpeg and webp/i);
  expect(screen.getByTestId("canvas")).toHaveAttribute("data-size", "3");
});
