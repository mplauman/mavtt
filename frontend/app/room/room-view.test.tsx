import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { clearDebugState, recordDebugError } from "../debug";
import type { Camera, Point } from "../map/camera";
import type { Grid } from "../map/grid";
import type { NewScene } from "../map/map-view";
import type { Ripple } from "../map/ripple";
import type { NewToken, Placed, RoomEvents, TokenMove, TokenSummary } from "./room";
import { RoomView } from "./room-view";

const TOKEN_SQUARES = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

const map = vi.hoisted(() => ({
  onRipple: null as ((point: Point) => void) | null,
  ripples: [] as Ripple[],
  pull: null as (Camera & { id: number }) | null,
  onViewChange: null as ((view: Camera) => void) | null,
  grid: null as Grid | null,
  onShowScene: null as ((id: string) => void) | null,
  onSceneFromMap: null as ((mapId: string) => void) | null,
  onCreateScenes: null as ((scenes: NewScene[]) => void) | null,
  tokens: [] as TokenSummary[],
  placed: [] as Placed[],
  onPlaceToken: null as ((tokenId: string, at: Point) => void) | null,
  onMoveTokens: null as ((moves: TokenMove[], done: boolean) => void) | null,
  onRemoveTokens: null as ((placedIds: string[]) => void) | null,
  onSetTokensHidden: null as ((placedIds: string[], hidden: boolean) => void) | null,
  canSeeHidden: false,
  canEditFog: false,
  fogReveal: true,
  fogPreview: false,
  tool: undefined as string | undefined,
}));
vi.mock("../map/map-view", () => ({
  MapView: ({
    mapId,
    grid = null,
    ripples = [],
    onRipple,
    pull = null,
    onViewChange,
    onShowScene,
    onSceneFromMap,
    onCreateScenes,
    tokens = [],
    placed = [],
    onPlaceToken,
    onMoveTokens,
    onRemoveTokens,
    onSetTokensHidden,
    canSeeHidden = false,
    canEditFog = false,
    fogReveal = true,
    fogPreview = false,
    tool,
  }: {
    mapId: string | null | undefined;
    grid?: Grid | null;
    ripples?: Ripple[];
    onRipple?: (point: Point) => void;
    pull?: (Camera & { id: number }) | null;
    onViewChange?: (view: Camera) => void;
    onShowScene?: (id: string) => void;
    onSceneFromMap?: (mapId: string) => void;
    onCreateScenes?: (scenes: NewScene[]) => void;
    tokens?: TokenSummary[];
    placed?: Placed[];
    onPlaceToken?: (tokenId: string, at: Point) => void;
    onMoveTokens?: (moves: TokenMove[], done: boolean) => void;
    onRemoveTokens?: (placedIds: string[]) => void;
    onSetTokensHidden?: (placedIds: string[], hidden: boolean) => void;
    canSeeHidden?: boolean;
    canEditFog?: boolean;
    fogReveal?: boolean;
    fogPreview?: boolean;
    tool?: string;
  }) => {
    map.onRemoveTokens = onRemoveTokens ?? null;
    map.onSetTokensHidden = onSetTokensHidden ?? null;
    map.canSeeHidden = canSeeHidden;
    map.canEditFog = canEditFog;
    map.fogReveal = fogReveal;
    map.fogPreview = fogPreview;
    map.tool = tool;
    map.grid = grid;
    map.ripples = ripples;
    map.onRipple = onRipple ?? null;
    map.pull = pull;
    map.onViewChange = onViewChange ?? null;
    map.onShowScene = onShowScene ?? null;
    map.onSceneFromMap = onSceneFromMap ?? null;
    map.onCreateScenes = onCreateScenes ?? null;
    map.tokens = tokens;
    map.placed = placed;
    map.onPlaceToken = onPlaceToken ?? null;
    map.onMoveTokens = onMoveTokens ?? null;
    return <div data-testid="map" data-id={String(mapId)} data-ripples={ripples.length} />;
  },
}));

vi.mock("../map/map-canvas", () => ({ MapCanvas: () => null }));

const room = vi.hoisted(() => ({
  events: null as RoomEvents | null,
  join: (() => {}) as (name: string) => void,
  ripple: (() => {}) as (point: Point) => void,
  pull: (() => {}) as (target: Camera, targetPlayerId?: string) => void,
  setGrid: (() => {}) as (grid: Grid) => void,
  createScene: (() => {}) as (mapId: Uint8Array, grid: Grid | null, current: boolean, name: string) => void,
  showScene: (() => {}) as (id: string) => void,
  createToken: (() => {}) as (token: NewToken) => void,
  placeToken: (() => {}) as (tokenId: string, at: Point) => void,
  moveTokens: (() => {}) as (moves: TokenMove[], done: boolean) => void,
  removeTokens: (() => {}) as (placedIds: string[]) => void,
  setTokensHidden: (() => {}) as (placedIds: string[], hidden: boolean) => void,
  tokenUsage: (() => ({ placements: 0, scenes: 0 })) as (tokenId: string) => { placements: number; scenes: number },
  deleteToken: (() => {}) as (tokenId: string) => void,
  deleteScene: (() => {}) as (sceneId: string) => void,
  sceneFromMap: (() => {}) as (mapId: string) => void,
  deleteMap: (() => {}) as (mapId: string) => void,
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
    room.pull = vi.fn();
    room.setGrid = vi.fn();
    room.createScene = vi.fn();
    room.showScene = vi.fn();
    room.createToken = vi.fn();
    room.placeToken = vi.fn();
    room.moveTokens = vi.fn();
    room.removeTokens = vi.fn();
    room.setTokensHidden = vi.fn();
    room.tokenUsage = vi.fn(() => ({ placements: 3, scenes: 2 }));
    room.deleteToken = vi.fn();
    room.deleteScene = vi.fn();
    room.sceneFromMap = vi.fn();
    room.deleteMap = vi.fn();
    room.undo = vi.fn();
    room.redo = vi.fn();
    room.stop = vi.fn();
    return {
      join: room.join,
      ripple: room.ripple,
      pull: room.pull,
      setGrid: room.setGrid,
      createScene: room.createScene,
      showScene: room.showScene,
      createToken: room.createToken,
      placeToken: room.placeToken,
      moveTokens: room.moveTokens,
      removeTokens: room.removeTokens,
      setTokensHidden: room.setTokensHidden,
      tokenUsage: room.tokenUsage,
      deleteToken: room.deleteToken,
      deleteScene: room.deleteScene,
      sceneFromMap: room.sceneFromMap,
      deleteMap: room.deleteMap,
      undo: room.undo,
      redo: room.redo,
      stop: room.stop,
    };
  },
}));

const roomSays = (say: (events: RoomEvents) => void) => act(() => say(room.events!));

function joinAs(name = "Ana") {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } });
  fireEvent.submit(screen.getByLabelText("Name"));
}

beforeEach(() => {
  room.events = null;
  map.onRipple = null;
  map.ripples = [];
  map.grid = null;
  map.onShowScene = null;
  map.onSceneFromMap = null;
  map.onCreateScenes = null;
  map.tokens = [];
  map.placed = [];
  map.onPlaceToken = null;
  map.onMoveTokens = null;
});

test("shows the room's map", () => {
  render(<RoomView />);
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "undefined");
  roomSays((r) => r.onMap("ab12"));
  expect(screen.getByTestId("map")).toHaveAttribute("data-id", "ab12");
});

test("joins with the name from the prompt and tracks the chosen view", () => {
  render(<RoomView />);
  expect(room.join).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pike" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  fireEvent.submit(screen.getByLabelText("Name"));

  expect(room.join).toHaveBeenCalledWith("Pike");
  expect(screen.getByTestId("map").closest("[data-view]")).toHaveAttribute("data-view", "gm");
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

test("shows an idle notice with a clickable reload button even before joining", () => {
  const reload = vi.fn();
  render(<RoomView reload={reload} />);
  roomSays((r) => r.onStatus("idle"));

  expect(screen.getByRole("alert")).toHaveTextContent(/inactivity/i);
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  expect(reload).toHaveBeenCalledTimes(1);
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

  render(<RoomView reload={reload} />);
  roomSays((r) => r.onIncompatible(2));
  expect(reload).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent(/out of date/i);
});

test("shows remote ripples, sends local ripples, and clears them on map change", () => {
  render(<RoomView />);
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

test("forwards remote pulls and sends per-player pulls", () => {
  render(<RoomView />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Alice" } });
  fireEvent.submit(screen.getByRole("textbox").closest("form")!);

  roomSays((r) => {
    r.onMap("ab12");
    r.onPlayers([
      { id: "1", name: "Alice" },
      { id: "2", name: "Bob" },
    ]);
  });

  // Remote pull is forwarded to MapView.
  roomSays((r) => r.onPull({ x: 100, y: 200, scale: 1.5 }));
  expect(map.pull).toMatchObject({ x: 100, y: 200, scale: 1.5 });

  // Per-player pull via PartyPill uses current viewport center.
  act(() => map.onViewChange?.({ x: 40, y: 50, scale: 0.75 }));
  fireEvent.click(screen.getByRole("button", { name: /party/i }));
  fireEvent.click(screen.getByRole("button", { name: "Pull Bob" }));
  expect(room.pull).toHaveBeenCalledWith({ x: 40, y: 50, scale: 0.75 }, "2");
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

test("blocks room interaction until the name prompt is accepted", () => {
  render(<RoomView />);
  const roomRoot = screen.getByTestId("map").parentElement!;
  expect(roomRoot).toHaveAttribute("inert");

  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
    r.onTokens([
      {
        id: "1",
        name: "Goblin",
        width: 1,
        height: 1,
        variants: [{ id: "1", imageId: "aa", transform: TOKEN_SQUARES }],
        collections: [],
      },
    ]);
  });

  fireEvent.keyDown(window, { key: "g" });
  expect(map.grid).toEqual(SQUARES);

  fireEvent.keyDown(window, { key: "r" });
  expect(map.tool).toBe("move");

  fireEvent.keyDown(window, { key: "z", ctrlKey: true });
  expect(room.undo).not.toHaveBeenCalled();

  fireEvent.dragEnter(window, { dataTransfer: { types: ["Files"] } });
  expect(screen.queryByText(/drop images here/i)).not.toBeInTheDocument();

  joinAs("Pike");
  expect(roomRoot).not.toHaveAttribute("inert");
});

test("G shows or hides the grid on this page only", () => {
  render(<RoomView />);
  joinAs();
  fireEvent.keyDown(window, { key: "g" });
  expect(map.grid).toBeNull();

  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(window, { key: "g" });
  expect(map.grid).toEqual({ ...SQUARES, show: true });

  fireEvent.keyDown(window, { key: "G" });
  expect(map.grid).toEqual(SQUARES);

  fireEvent.keyDown(window, { key: "g" });
  fireEvent.keyDown(window, { key: "g", ctrlKey: true });
  fireEvent.keyDown(window, { key: "g", repeat: true });
  expect(map.grid).toEqual({ ...SQUARES, show: true });
  expect(room.setGrid).not.toHaveBeenCalled();
});

test("the grid starts from each map's own setting", () => {
  render(<RoomView />);
  joinAs();
  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(window, { key: "g" });
  expect(map.grid?.show).toBe(true);

  roomSays((r) => {
    r.onMap("cd34");
    r.onGrid(SQUARES);
  });
  expect(map.grid?.show).toBe(false);

  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  expect(map.grid?.show).toBe(false);
});

test("the map's grid setting replaces this page's choice when it changes", () => {
  render(<RoomView />);
  joinAs();
  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(window, { key: "g" });
  roomSays((r) => r.onGrid({ ...SQUARES, show: true }));
  fireEvent.keyDown(window, { key: "g" });
  expect(map.grid?.show).toBe(false);

  roomSays((r) => r.onGrid({ ...SQUARES, distance: 10, show: true }));
  expect(map.grid).toEqual({ ...SQUARES, distance: 10, show: false });
});

test("typing G in a text field leaves the grid alone", () => {
  render(
    <>
      <RoomView />
      <input aria-label="Note" />
    </>,
  );
  joinAs();
  roomSays((r) => {
    r.onMap("ab12");
    r.onGrid(SQUARES);
  });
  fireEvent.keyDown(screen.getByLabelText("Note"), { key: "g" });
  expect(map.grid).toEqual(SQUARES);
});

test("the Asset Rail lists the room's scenes", () => {
  render(<RoomView />);
  joinAs();
  roomSays((r) =>
    r.onScenes(
      [
        { id: "1", name: "Town", mapId: "aa", collections: [] },
        { id: "2", name: "Caves", mapId: "bb", collections: [] },
      ],
      "2",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Scenes" }));
  const rail = screen.getByRole("list", { name: "Scenes" });
  expect(within(rail).getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual([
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
  roomSays((r) => r.onTokens([{ id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: "aa", transform: TOKEN_SQUARES }], collections: [] }]));
  const tokens = screen.getByRole("list", { name: "Tokens", hidden: true });
  expect(within(tokens).getByRole("listitem", { name: "Goblin", hidden: true })).toBeInTheDocument();
});

test("the map draws the current scene's placed tokens, and places and moves them", () => {
  render(<RoomView />);
  const goblin = { id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: "aa", transform: TOKEN_SQUARES }], collections: [] };
  roomSays((r) => r.onTokens([goblin]));
  roomSays((r) => r.onPlaced([{ id: "7", tokenId: "1", variantId: "1", x: 10, y: 20, hidden: false }]));
  expect(map.tokens).toEqual([goblin]);
  expect(map.placed).toEqual([{ id: "7", tokenId: "1", variantId: "1", x: 10, y: 20, hidden: false }]);

  act(() => map.onPlaceToken?.("1", { x: 3, y: 4 }));
  expect(room.placeToken).toHaveBeenCalledWith("1", { x: 3, y: 4 });

  act(() => map.onMoveTokens?.([{ placedId: "7", at: { x: 5, y: 6 } }], true));
  expect(room.moveTokens).toHaveBeenCalledWith([{ placedId: "7", at: { x: 5, y: 6 } }], true);
});

test("the Tool Dock picks what dragging the map does, starting with moving", () => {
  render(<RoomView />);
  joinAs();
  const tools = screen.getByRole("radiogroup", { name: "Tools" });
  expect(map.tool).toBe("move");

  fireEvent.click(within(tools).getByRole("radio", { name: "Ruler" }));
  expect(map.tool).toBe("ruler");
  expect(within(tools).getByRole("radio", { name: "Ruler" })).toHaveAttribute("aria-checked", "true");

  fireEvent.click(within(tools).getByRole("radio", { name: "Ruler" }));
  expect(map.tool).toBe("ruler");

  fireEvent.keyDown(window, { key: "Escape" });
  expect(map.tool).toBe("move");
});

test("holding R measures until it is released", () => {
  render(
    <>
      <RoomView />
      <input aria-label="Note" />
    </>,
  );
  joinAs();
  const ruler = within(screen.getByRole("radiogroup", { name: "Tools" })).getByRole("radio", { name: "Ruler" });

  fireEvent.keyDown(window, { key: "r" });
  expect(map.tool).toBe("ruler");
  expect(ruler).toHaveAttribute("aria-checked", "true");
  fireEvent.keyUp(window, { key: "r" });
  expect(map.tool).toBe("move");

  fireEvent.keyDown(window, { key: "R" });
  fireEvent.blur(window);
  expect(map.tool).toBe("move");

  fireEvent.keyDown(window, { key: "r", ctrlKey: true });
  fireEvent.keyDown(screen.getByLabelText("Note"), { key: "r" });
  expect(map.tool).toBe("move");
});

test("Ctrl or Cmd+Z undoes, and with Shift redoes", () => {
  render(
    <>
      <RoomView />
      <input aria-label="Note" />
    </>,
  );
  joinAs();
  expect(fireEvent.keyDown(window, { key: "z", ctrlKey: true })).toBe(false);
  fireEvent.keyDown(window, { key: "z", metaKey: true });
  expect(room.undo).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(window, { key: "Z", metaKey: true, shiftKey: true });
  expect(room.redo).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(window, { key: "z" });
  fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
  fireEvent.keyDown(screen.getByLabelText("Note"), { key: "z", ctrlKey: true });
  expect(room.undo).toHaveBeenCalledTimes(2);
  expect(room.redo).toHaveBeenCalledTimes(1);
});

test("the Tool Dock's undo follows what the room says can be undone", () => {
  render(<RoomView />);
  joinAs();
  const undo = screen.getByRole("button", { name: "Undo" });
  expect(undo).toHaveAttribute("aria-disabled", "true");

  roomSays((r) => r.onHistory(true, false));
  fireEvent.click(undo);
  expect(room.undo).toHaveBeenCalledTimes(1);
});

test("the map's deletes reach the room", () => {
  render(<RoomView />);
  act(() => map.onRemoveTokens?.(["7", "8"]));
  expect(room.removeTokens).toHaveBeenCalledWith(["7", "8"]);
});

test("deleting a token from the Asset Rail says where it's placed, then deletes it for everyone", () => {
  render(<RoomView />);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
  fireEvent.submit(screen.getByLabelText("Name"));
  roomSays((r) => r.onTokens([{ id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: "aa", transform: TOKEN_SQUARES }], collections: [] }]));
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));

  fireEvent.click(screen.getByRole("button", { name: "Delete Goblin" }));
  expect(room.tokenUsage).toHaveBeenCalledWith("1", undefined);
  expect(screen.getByRole("dialog", { name: "Delete Goblin?" })).toHaveTextContent("placed 3 times on 2 scenes");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  expect(room.deleteToken).toHaveBeenCalledWith("1");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("deleting a scene from the Asset Rail deletes it for everyone once confirmed", () => {
  render(<RoomView />);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
  fireEvent.submit(screen.getByLabelText("Name"));
  roomSays((r) => r.onScenes([{ id: "1", name: "Town", mapId: "aa", collections: [] }], "1"));
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  fireEvent.click(screen.getByRole("button", { name: "Scenes" }));

  fireEvent.click(screen.getByRole("button", { name: "Delete Town" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(room.deleteScene).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Delete Town" }));
  expect(screen.getByRole("dialog", { name: "Delete Town?" })).toHaveTextContent("Its map is kept");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(room.deleteScene).toHaveBeenCalledWith("1");
});

test("a map dropped on the canvas makes a scene from it for everyone", () => {
  render(<RoomView />);
  act(() => map.onSceneFromMap?.("aa"));
  expect(room.sceneFromMap).toHaveBeenCalledWith("aa");
});

test("the Asset Rail lists the room's maps, and deleting one reaches the room", () => {
  render(<RoomView />);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
  fireEvent.submit(screen.getByLabelText("Name"));
  roomSays((r) => r.onMaps([{ id: "aa", name: "Town map", grid: { transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" }, collections: [] }]));
  fireEvent.click(screen.getByRole("button", { name: "Expand Asset Rail" }));
  fireEvent.click(screen.getByRole("button", { name: "Maps" }));

  expect(screen.getByRole("listitem", { name: "Town map" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Delete Town map" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(room.deleteMap).toHaveBeenCalledWith("aa");
});

test("pressing / opens asset search across all tokens, scenes, and maps when joined", () => {
  render(<RoomView />);

  fireEvent.keyDown(window, { key: "/" });
  expect(screen.queryByRole("textbox", { name: "Search assets" })).toBeNull();

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
  fireEvent.submit(screen.getByLabelText("Name"));

  roomSays((r) => {
    r.onMaps([{ id: "aa", name: "Town map", grid: { transform: [1, 0, 0, 0, 1, 0, 0, 0, 1], show: false, distance: 5, unit: "ft" }, collections: [] }]);
    r.onScenes([{ id: "1", name: "Town", mapId: "aa", collections: [] }], "1");
    r.onTokens([
      {
        id: "2",
        name: "Goblin",
        width: 1,
        height: 1,
        variants: [{ id: "v1", imageId: "bb", transform: [...TOKEN_SQUARES] }],
        collections: ["Monsters"],
      },
    ]);
  });

  fireEvent.keyDown(window, { key: "/" });
  const input = screen.getByRole("textbox", { name: "Search assets" });
  expect(input).toBeInTheDocument();
  expect(screen.getByText("Goblin")).toBeInTheDocument();
  expect(screen.getByText("Town")).toBeInTheDocument();
  expect(screen.getByText("Town map")).toBeInTheDocument();

  fireEvent.change(input, { target: { value: "monsters" } });
  expect(screen.getByText("Goblin")).toBeInTheDocument();
  expect(screen.queryByText("Town")).toBeNull();

  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByRole("textbox", { name: "Search assets" })).toBeNull();
});

test("joining as GM enables hidden token visibility and forwards toggles to the room", () => {
  render(<RoomView />);
  expect(map.canSeeHidden).toBe(false);

  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ana" } });
  fireEvent.submit(screen.getByLabelText("Name"));

  expect(map.canSeeHidden).toBe(true);
  act(() => map.onSetTokensHidden?.(["7"], true));
  expect(room.setTokensHidden).toHaveBeenCalledWith(["7"], true);
});

test("holding F enters temporary fog reveal, Shift+F covers, and first-pressed wins with R", () => {
  render(<RoomView />);
  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  joinAs("Ana");

  expect(map.tool).toBe("move");

  // Hold F -> reveal fog until released.
  fireEvent.keyDown(window, { key: "f" });
  expect(map.tool).toBe("fog");
  expect(map.fogReveal).toBe(true);
  // Pressing R while F is held is ignored (first-pressed wins).
  fireEvent.keyDown(window, { key: "r" });
  expect(map.tool).toBe("fog");
  fireEvent.keyUp(window, { key: "r" });
  expect(map.tool).toBe("fog");
  fireEvent.keyUp(window, { key: "f" });
  expect(map.tool).toBe("move");

  // Hold Shift+F -> cover fog, even if Shift is released before F.
  fireEvent.keyDown(window, { key: "F", shiftKey: true });
  expect(map.tool).toBe("fog");
  expect(map.fogReveal).toBe(false);
  fireEvent.keyUp(window, { key: "f" });
  expect(map.tool).toBe("move");

  // Holding R ignores F until R is released.
  fireEvent.keyDown(window, { key: "r" });
  expect(map.tool).toBe("ruler");
  fireEvent.keyDown(window, { key: "f" });
  expect(map.tool).toBe("ruler");
  fireEvent.keyUp(window, { key: "f" });
  expect(map.tool).toBe("ruler");
  fireEvent.keyUp(window, { key: "r" });
  expect(map.tool).toBe("move");
});

test("pressing Q and A adjusts the fog brush size when GM and flashes preview outside fog mode", () => {
  vi.useFakeTimers();
  render(<RoomView />);
  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  joinAs("Ana");

  fireEvent.click(screen.getByRole("button", { name: "Fog" }));
  const slider = screen.getByRole("slider", { name: "Fog brush size" }) as HTMLInputElement;
  const initial = Number(slider.value);
  expect(map.fogPreview).toBe(false);

  fireEvent.keyDown(window, { key: "q" });
  expect(Number(slider.value)).toBeGreaterThan(initial);
  expect(map.fogPreview).toBe(true);

  fireEvent.keyDown(window, { key: "a" });
  expect(Number(slider.value)).toBe(initial);
  expect(map.fogPreview).toBe(true);

  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(map.fogPreview).toBe(false);

  fireEvent.keyDown(window, { key: "q", ctrlKey: true });
  expect(Number(slider.value)).toBe(initial);

  // Also works while holding F.
  fireEvent.keyDown(window, { key: "f" });
  expect(map.tool).toBe("fog");
  fireEvent.keyDown(window, { key: "Q", shiftKey: true });
  expect(Number(slider.value)).toBeGreaterThan(initial);
  fireEvent.keyUp(window, { key: "f" });
  expect(map.tool).toBe("move");
  vi.useRealTimers();
});

test("holding C in GM view temporarily previews full player view without changing ToolDock", () => {
  render(<RoomView />);
  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  joinAs("Ana");

  expect(map.canSeeHidden).toBe(true);
  expect(map.canEditFog).toBe(true);
  expect(screen.getByRole("button", { name: "Fog" })).toBeInTheDocument();

  fireEvent.keyDown(window, { key: "c" });
  expect(map.canSeeHidden).toBe(false);
  expect(map.canEditFog).toBe(false);
  expect(screen.getByRole("button", { name: "Fog" })).toBeInTheDocument();

  fireEvent.keyUp(window, { key: "c" });
  expect(map.canSeeHidden).toBe(true);
  expect(map.canEditFog).toBe(true);

  fireEvent.keyDown(window, { key: "C", shiftKey: true });
  expect(map.canSeeHidden).toBe(false);
  fireEvent.blur(window);
  expect(map.canSeeHidden).toBe(true);
});

test("pressing ? toggles the controls dialog when joined and not typing", () => {
  render(<RoomView />);

  fireEvent.keyDown(window, { key: "?", shiftKey: true });
  expect(screen.queryByRole("dialog", { name: "Controls" })).toBeNull();

  joinAs("Ana");

  // Typing ? inside search input should not open controls.
  fireEvent.keyDown(window, { key: "/" });
  const search = screen.getByRole("textbox", { name: "Search assets" });
  fireEvent.keyDown(search, { key: "?", shiftKey: true });
  expect(screen.queryByRole("dialog", { name: "Controls" })).toBeNull();
  fireEvent.keyDown(search, { key: "Escape" });

  // Pressing ? outside inputs toggles the controls dialog open and closed.
  fireEvent.keyDown(window, { key: "?", shiftKey: true });
  const dialog = screen.getByRole("dialog", { name: "Controls" });
  expect(dialog).toHaveTextContent("Fit map");
  expect(dialog).toHaveTextContent("Double-click map");

  fireEvent.keyDown(window, { key: "?", shiftKey: true });
  expect(screen.queryByRole("dialog", { name: "Controls" })).toBeNull();
});

test("shows a diagnostic alert to report or copy debug info when an uncaught error occurs", async () => {
  clearDebugState();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "1735-ef01" }), { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);

  const { unmount } = render(<RoomView />);
  fireEvent.click(screen.getByRole("checkbox", { name: "GM" }));
  joinAs("Ana");

  act(() => {
    recordDebugError(new Error("render boom"), "window.error");
  });

  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("Something went wrong rendering the map.");
  await act(async () => {
    fireEvent.click(within(alert).getByRole("button", { name: "Report issue" }));
  });
  expect(within(alert).getByRole("button", { name: "Saved (1735-ef01)" })).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith("/api/report", expect.objectContaining({ method: "POST" }));

  await act(async () => {
    fireEvent.click(within(alert).getByRole("button", { name: "Copy debug info" }));
  });
  expect(writeText).toHaveBeenCalledTimes(1);
  const report = JSON.parse(writeText.mock.calls[0][0]);
  expect(report.state.room).toMatchObject({ joined: true, view: "gm", peeking: false });
  expect(report.errors[0].message).toBe("render boom");

  fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(/Something went wrong rendering the map/)).toBeNull();

  unmount();
  clearDebugState();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
