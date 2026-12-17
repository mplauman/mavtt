import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import type { Point } from "../map/camera";
import type { Grid } from "../map/grid";
import type { NewScene } from "../map/map-view";
import type { Ripple } from "../map/ripple";
import type { NewToken, Placed, RoomEvents, TokenSummary } from "./room";
import { RoomView } from "./room-view";

// A token image one pixel per footprint square.
const TOKEN_SQUARES = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

// The map has its own tests; record what it receives and let tests trigger ripples.
const map = vi.hoisted(() => ({
  onRipple: null as ((point: Point) => void) | null,
  ripples: [] as Ripple[],
  grid: null as Grid | null,
  onShowScene: null as ((id: string) => void) | null,
  onCreateScenes: null as ((scenes: NewScene[]) => void) | null,
  tokens: [] as TokenSummary[],
  placed: [] as Placed[],
  onPlaceToken: null as ((tokenId: string, at: Point) => void) | null,
  onMoveToken: null as ((placedId: string, at: Point, done: boolean) => void) | null,
  tool: undefined as string | undefined,
}));
vi.mock("../map/map-view", () => ({
  MapView: ({
    mapId,
    grid = null,
    ripples = [],
    onRipple,
    onShowScene,
    onCreateScenes,
    tokens = [],
    placed = [],
    onPlaceToken,
    onMoveToken,
    tool,
  }: {
    mapId: string | null | undefined;
    grid?: Grid | null;
    ripples?: Ripple[];
    onRipple?: (point: Point) => void;
    onShowScene?: (id: string) => void;
    onCreateScenes?: (scenes: NewScene[]) => void;
    tokens?: TokenSummary[];
    placed?: Placed[];
    onPlaceToken?: (tokenId: string, at: Point) => void;
    onMoveToken?: (placedId: string, at: Point, done: boolean) => void;
    tool?: string;
  }) => {
    map.tool = tool;
    map.grid = grid;
    map.ripples = ripples;
    map.onRipple = onRipple ?? null;
    map.onShowScene = onShowScene ?? null;
    map.onCreateScenes = onCreateScenes ?? null;
    map.tokens = tokens;
    map.placed = placed;
    map.onPlaceToken = onPlaceToken ?? null;
    map.onMoveToken = onMoveToken ?? null;
    return <div data-testid="map" data-id={String(mapId)} data-ripples={ripples.length} />;
  },
}));

// The Asset Rail's sizing dialog previews with PixiJS, which jsdom can't load.
vi.mock("../map/map-canvas", () => ({ MapCanvas: () => null }));

// Stand in for the WebSocket: tests play the room's part through `room`.
const room = vi.hoisted(() => ({
  events: null as RoomEvents | null,
  join: (() => {}) as (name: string) => void,
  ripple: (() => {}) as (point: Point) => void,
  setGrid: (() => {}) as (grid: Grid) => void,
  createScene: (() => {}) as (mapId: Uint8Array, grid: Grid | null, current: boolean, name: string) => void,
  showScene: (() => {}) as (id: string) => void,
  createToken: (() => {}) as (token: NewToken) => void,
  placeToken: (() => {}) as (tokenId: string, at: Point) => void,
  moveToken: (() => {}) as (placedId: string, at: Point, done: boolean) => void,
  undo: () => {},
  redo: () => {},
  stop: () => {},
}));
vi.mock("./room", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./room")>()),
  connectRoom: (_url: string, events: RoomEvents) => {
    room.events = events;
    room.join = vi.fn();
    room.ripple = vi.fn();
    room.setGrid = vi.fn();
    room.createScene = vi.fn();
    room.showScene = vi.fn();
    room.createToken = vi.fn();
    room.placeToken = vi.fn();
    room.moveToken = vi.fn();
    room.undo = vi.fn();
    room.redo = vi.fn();
    room.stop = vi.fn();
    return {
      join: room.join,
      ripple: room.ripple,
      setGrid: room.setGrid,
      createScene: room.createScene,
      showScene: room.showScene,
      createToken: room.createToken,
      placeToken: room.placeToken,
      moveToken: room.moveToken,
      undo: room.undo,
      redo: room.redo,
      stop: room.stop,
    };
  },
}));

const roomSays = (say: (events: RoomEvents) => void) => act(() => say(room.events!));

beforeEach(() => {
  room.events = null;
  map.onRipple = null;
  map.ripples = [];
  map.grid = null;
  map.onShowScene = null;
  map.onCreateScenes = null;
  map.tokens = [];
  map.placed = [];
  map.onPlaceToken = null;
  map.onMoveToken = null;
  localStorage.clear();
  sessionStorage.clear();
});

test("shows the room's map", () => {
  render(<RoomView />);
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "undefined");
  roomSays((r) => r.onMap("ab12"));
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "ab12");
});

test("joins with the name from the prompt", () => {
  render(<RoomView />);
  expect(room.join).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pike" } });
  fireEvent.submit(screen.getByLabelText("Name"));

  expect(room.join).toHaveBeenCalledWith("Pike");
});

test("the Party Pill counts the room's players", () => {
  render(<RoomView />);
  roomSays((r) =>
    r.onPlayers([
      { id: "1", name: "Vex" },
      { id: "2", name: "Grog" },
    ]),
  );
  expect(screen.getByRole("button", { name: "Party: 2", hidden: true })).toBeInTheDocument();
});

test("shows when it is reconnecting", () => {
  render(<RoomView />);
  roomSays((r) => r.onStatus("reconnecting"));
  expect(screen.getByText("Reconnecting…")).toBeInTheDocument();

  roomSays((r) => r.onStatus("connected"));
  expect(screen.queryByText("Reconnecting…")).not.toBeInTheDocument();
});

test("disconnects when unmounted", () => {
  const { unmount } = render(<RoomView />);
  unmount();
  expect(room.stop).toHaveBeenCalled();
});

test("reloads once on a protocol mismatch, then asks for a refresh", () => {
  const reload = vi.fn();
  const first = render(<RoomView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  first.unmount();

  // The reloaded page still disagrees with the server: don't loop.
  render(<RoomView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent(/out of date/i);
});

test("shows remote ripples, sends local ripples, and clears them on map change", () => {
  render(<RoomView />);
  // Before the first snapshot arrives, local ripples are ignored.
  act(() => map.onRipple?.({ x: 1, y: 2 }));
  expect(room.ripple).not.toHaveBeenCalled();

  roomSays((r) => r.onMap(null));
  act(() => map.onRipple?.({ x: 10, y: 20 }));
  expect(room.ripple).toHaveBeenCalledWith({ x: 10, y: 20 });
  expect(screen.getByTestId("map")).toHaveAttribute("data-ripples", "1");

  roomSays((r) => r.onRipple({ x: 30, y: 40 }));
  expect(screen.getByTestId("map")).toHaveAttribute("data-ripples", "2");

  roomSays((r) => r.onMap("ab12"));
  expect(screen.getByTestId("map")).toHaveAttribute("data-ripples", "0");
});

const SQUARES: Grid = { transform: [50, 0, 10, 0, 50, 20, 0, 0, 1], show: false, distance: 5, unit: "ft" };

test("passes the map's grid to the map", () => {
  render(<RoomView />);
  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  expect(map.grid).toEqual(SQUARES);
});

test("G shows or hides the grid for everyone", () => {
  render(<RoomView />);
  fireEvent.keyDown(window, { key: "g" });
  // No map yet, so no grid to toggle.
  expect(room.setGrid).not.toHaveBeenCalled();

  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(window, { key: "g" });
  expect(room.setGrid).toHaveBeenLastCalledWith({ ...SQUARES, show: true });

  // The change only shows once the room confirms it.
  roomSays((r) => r.onGrid({ ...SQUARES, show: true }));
  fireEvent.keyDown(window, { key: "G" });
  expect(room.setGrid).toHaveBeenLastCalledWith(SQUARES);

  fireEvent.keyDown(window, { key: "g", ctrlKey: true });
  fireEvent.keyDown(window, { key: "g", repeat: true });
  expect(room.setGrid).toHaveBeenCalledTimes(2);
});

test("typing G in a text field leaves the grid alone", () => {
  render(<RoomView />);
  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(screen.getByLabelText("Name"), { key: "g" });
  expect(room.setGrid).not.toHaveBeenCalled();
});

test("the Asset Rail lists the room's scenes", () => {
  render(<RoomView />);
  roomSays((r) =>
    r.onScenes(
      [
        { id: "1", name: "Town", mapId: "aa" },
        { id: "2", name: "Caves", mapId: "bb" },
      ],
      "2",
    ),
  );
  const rail = screen.getByRole("list", { name: "Scenes", hidden: true });
  expect(within(rail).getAllByRole("listitem", { hidden: true }).map((item) => item.getAttribute("aria-label"))).toEqual([
    "Town",
    "Caves",
  ]);
});

test("a scene dropped on the map is shown to everyone", () => {
  render(<RoomView />);
  act(() => map.onShowScene?.("2"));
  expect(room.showScene).toHaveBeenCalledWith("2");
});

test("new scenes are made with their names", () => {
  render(<RoomView />);
  const id = new Uint8Array([1]);
  act(() => map.onCreateScenes?.([{ mapId: id, grid: null, current: true, name: "Town" }]));
  expect(room.createScene).toHaveBeenCalledWith(id, null, true, "Town");
});

test("the Asset Rail lists the room's tokens", () => {
  render(<RoomView />);
  roomSays((r) => r.onTokens([{ id: "1", name: "Goblin", imageId: "aa", width: 1, height: 1, transform: TOKEN_SQUARES }]));
  const tokens = screen.getByRole("list", { name: "Tokens", hidden: true });
  expect(within(tokens).getByRole("listitem", { name: "Goblin", hidden: true })).toBeInTheDocument();
});

test("the map draws the current scene's placed tokens, and places and moves them", () => {
  render(<RoomView />);
  const goblin = { id: "1", name: "Goblin", imageId: "aa", width: 1, height: 1, transform: TOKEN_SQUARES };
  roomSays((r) => r.onTokens([goblin]));
  roomSays((r) => r.onPlaced([{ id: "7", tokenId: "1", x: 10, y: 20 }]));
  expect(map.tokens).toEqual([goblin]);
  expect(map.placed).toEqual([{ id: "7", tokenId: "1", x: 10, y: 20 }]);

  act(() => map.onPlaceToken?.("1", { x: 3, y: 4 }));
  expect(room.placeToken).toHaveBeenCalledWith("1", { x: 3, y: 4 });

  act(() => map.onMoveToken?.("7", { x: 5, y: 6 }, true));
  expect(room.moveToken).toHaveBeenCalledWith("7", { x: 5, y: 6 }, true);
});

// The name prompt hides the rest of the page from assistive tech until a name is chosen.
test("the Tool Dock picks what dragging the map does, starting with moving", () => {
  render(<RoomView />);
  const tools = screen.getByRole("radiogroup", { name: "Tools", hidden: true });
  expect(map.tool).toBe("move");

  fireEvent.click(within(tools).getByRole("radio", { name: "Ruler", hidden: true }));
  expect(map.tool).toBe("ruler");
  expect(within(tools).getByRole("radio", { name: "Ruler", hidden: true })).toHaveAttribute("aria-checked", "true");

  // Clicking the active tool keeps it.
  fireEvent.click(within(tools).getByRole("radio", { name: "Ruler", hidden: true }));
  expect(map.tool).toBe("ruler");

  fireEvent.keyDown(window, { key: "Escape" });
  expect(map.tool).toBe("move");
});

test("holding R measures until it is released", () => {
  render(<RoomView />);
  const ruler = within(screen.getByRole("radiogroup", { name: "Tools", hidden: true })).getByRole("radio", { name: "Ruler", hidden: true });

  fireEvent.keyDown(window, { key: "r" });
  expect(map.tool).toBe("ruler");
  expect(ruler).toHaveAttribute("aria-checked", "true");
  fireEvent.keyUp(window, { key: "r" });
  expect(map.tool).toBe("move");

  fireEvent.keyDown(window, { key: "R" });
  fireEvent.blur(window);
  expect(map.tool).toBe("move");

  fireEvent.keyDown(window, { key: "r", ctrlKey: true });
  fireEvent.keyDown(screen.getByLabelText("Name"), { key: "r" });
  expect(map.tool).toBe("move");
});

test("Ctrl or Cmd+Z undoes, and with Shift redoes", () => {
  render(<RoomView />);
  expect(fireEvent.keyDown(window, { key: "z", ctrlKey: true })).toBe(false);
  fireEvent.keyDown(window, { key: "z", metaKey: true });
  expect(room.undo).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(window, { key: "Z", metaKey: true, shiftKey: true });
  expect(room.redo).toHaveBeenCalledTimes(1);

  // Plain Z, Alt, and text fields' own undo are left alone.
  fireEvent.keyDown(window, { key: "z" });
  fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
  fireEvent.keyDown(screen.getByLabelText("Name"), { key: "z", ctrlKey: true });
  expect(room.undo).toHaveBeenCalledTimes(2);
  expect(room.redo).toHaveBeenCalledTimes(1);
});

test("the Tool Dock's undo follows what the room says can be undone", () => {
  render(<RoomView />);
  const undo = screen.getByRole("button", { name: "Undo", hidden: true });
  expect(undo).toHaveAttribute("aria-disabled", "true");

  roomSays((r) => r.onHistory(true, false));
  fireEvent.click(undo);
  expect(room.undo).toHaveBeenCalledTimes(1);
});
