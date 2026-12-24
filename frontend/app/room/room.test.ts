import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { type Mock, afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  ClientMessageSchema,
  type Grid as ProtoGrid,
  type MapAsset,
  type PlacedToken,
  type Player,
  type Scene,
  type ServerMessage,
  type Token,
  type Variant,
  ProtocolVersion,
  ServerMessageSchema,
} from "../../gen/mavtt/v1/room_pb";

import { DEFAULT_GRID, type Matrix } from "../map/grid";
import { type RoomEvents, connectRoom, reconnectDelay, toHex } from "./room";

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = "blob";
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  joins: string[] = [];
  sessions: Uint8Array[] = [];
  ripples: { x: number; y: number }[] = [];
  pulls: { x: number; y: number; scale: number; targetPlayerId?: bigint }[] = [];
  grids: { mapId: Uint8Array; sceneId?: bigint; grid?: ProtoGrid }[] = [];
  scenes: { mapId: Uint8Array; grid?: ProtoGrid; current: boolean; name: string }[] = [];
  shown: bigint[] = [];
  placements: { sceneId: bigint; tokenId: bigint; variantId: bigint; x: number; y: number; restoreId: bigint }[] = [];
  requests: bigint[] = [];
  removals: { sceneId: bigint; placedId: bigint }[] = [];
  moves: { sceneId: bigint; placedId: bigint; x: number; y: number }[] = [];
  batches: number[] = [];
  tokens: { imageId: Uint8Array; name: string; width: number; height: number; transform: number[]; collections: string[] }[] = [];
  library: unknown[] = [];

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  close() {
    this.closed = true;
  }

  send(bytes: Uint8Array) {
    const message = fromBinary(ClientMessageSchema, bytes);
    if (message.body.case === "join") {
      this.joins.push(message.body.value.name);
      this.sessions.push(message.body.value.sessionId);
    } else if (message.body.case === "ripple") {
      this.ripples.push({ x: message.body.value.x, y: message.body.value.y });
    } else if (message.body.case === "pull") {
      const { x, y, scale, targetPlayerId } = message.body.value;
      this.pulls.push({ x, y, scale, ...(targetPlayerId !== undefined ? { targetPlayerId } : {}) });
    } else if (message.body.case === "setGrid") {
      const { mapId, sceneId, grid } = message.body.value;
      this.grids.push({ mapId, ...(sceneId !== undefined ? { sceneId } : {}), grid });
    } else if (message.body.case === "createScene") {
      const { mapId, grid, current, name } = message.body.value;
      this.scenes.push({ mapId, grid, current, name });
    } else if (message.body.case === "placeToken") {
      const { sceneId, tokenId, variantId, x, y, restoreId, requestId } = message.body.value;
      this.placements.push({ sceneId, tokenId, variantId, x, y, restoreId });
      this.requests.push(requestId);
    } else if (message.body.case === "removeToken") {
      const { sceneId, placedId } = message.body.value;
      this.removals.push({ sceneId, placedId });
    } else if (message.body.case === "moveTokens") {
      const { sceneId, moves } = message.body.value;
      this.batches.push(moves.length);
      for (const { placedId, x, y } of moves) this.moves.push({ sceneId, placedId, x, y });
    } else if (message.body.case === "createToken") {
      const { imageId, name, width, height, transform, collections } = message.body.value;
      this.tokens.push({ imageId, name, width, height, transform, collections });
    } else if (
      message.body.case === "sizeToken" ||
      message.body.case === "renameToken" ||
      message.body.case === "setTokenCollections" ||
      message.body.case === "setSceneCollections" ||
      message.body.case === "setMapCollections" ||
      message.body.case === "addVariants" ||
      message.body.case === "removeVariant" ||
      message.body.case === "deleteToken" ||
      message.body.case === "deleteScene" ||
      message.body.case === "deleteMap" ||
      message.body.case === "setTokensHidden" ||
      message.body.case === "addFogStroke" ||
      message.body.case === "removeFogStroke" ||
      message.body.case === "resetFog"
    ) {
      const value: Record<string, unknown> = { ...message.body.value };
      delete value.$typeName;
      this.library.push({ case: message.body.case, ...value });
    } else if (message.body.case === "setCurrentScene") {
      this.shown.push(message.body.value.sceneId);
    }
  }

  receive(body: ServerMessage["body"], seq = BigInt(0)) {
    const bytes = toBinary(ServerMessageSchema, create(ServerMessageSchema, { body, seq }));
    this.onmessage?.({ data: bytes.slice().buffer });
  }

  drop() {
    this.onclose?.();
  }
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

const ID = new Uint8Array(32).fill(0xab);
const HEX = "ab".repeat(32);

const hello = (protocolVersion = ProtocolVersion.CURRENT): ServerMessage["body"] => ({
  case: "hello",
  value: { $typeName: "mavtt.v1.Hello", protocolVersion },
});
const SQUARES: Matrix = [50, 0, 10, 0, 50, 20, 0, 0, 1];
const OTHER_ID = new Uint8Array(32).fill(0xcd);

const protoGrid = (transform: readonly number[], show: boolean): ProtoGrid => ({
  $typeName: "mavtt.v1.Grid",
  transform: [...transform],
  show,
  distance: 5,
  unit: "ft",
});
const scene = (
  mapId: Uint8Array,
  grid?: ProtoGrid,
  id = BigInt(1),
  name = "",
  placed: PlacedToken[] = [],
  gridOverride = false,
  collections: string[] = [],
): Scene => ({
  $typeName: "mavtt.v1.Scene",
  id,
  map: { $typeName: "mavtt.v1.MapRef", id: mapId },
  grid,
  name,
  placed,
  gridOverride,
  collections,
  fogFilled: false,
  fogStrokes: [],
});
const placedToken = (id: bigint, tokenId: bigint, x: number, y: number, variantId = tokenId, hidden = false): PlacedToken => ({
  $typeName: "mavtt.v1.PlacedToken",
  id,
  tokenId,
  x,
  y,
  variantId,
  hidden,
});
const tokenPlaced = (sceneId: bigint, placed: PlacedToken, requestId = BigInt(0)): ServerMessage["body"] => ({
  case: "tokenPlaced",
  value: { $typeName: "mavtt.v1.TokenPlaced", sceneId, placed, requestId },
});

const tokenRemoved = (sceneId: bigint, placedId: bigint): ServerMessage["body"] => ({
  case: "tokenRemoved",
  value: { $typeName: "mavtt.v1.TokenRemoved", sceneId, placedId },
});
const tokenMoved = (sceneId: bigint, placedId: bigint, x: number, y: number): ServerMessage["body"] => ({
  case: "tokensMoved",
  value: { $typeName: "mavtt.v1.TokensMoved", sceneId, moves: [{ $typeName: "mavtt.v1.Move", placedId, x, y }] },
});
const player = (id: bigint, name: string): Player => ({ $typeName: "mavtt.v1.Player", id, name });
const snapshot = (id?: Uint8Array, players: Player[] = []): ServerMessage["body"] =>
  snapshotOf(id ? [scene(id)] : [], BigInt(id ? 1 : 0), players);
const snapshotOf = (
  scenes: Scene[],
  currentScene: bigint,
  players: Player[] = [],
  tokens: Token[] = [],
  maps: MapAsset[] = [],
): ServerMessage["body"] => ({
  case: "snapshot",
  value: { $typeName: "mavtt.v1.Snapshot", scenes, currentScene, players, tokens, maps },
});
const mapAsset = (id: Uint8Array, name: string, grid?: ProtoGrid, collections: string[] = []): MapAsset => ({
  $typeName: "mavtt.v1.MapAsset",
  id,
  name,
  grid,
  collections,
});
const variant = (id: bigint, imageId: Uint8Array): Variant => ({
  $typeName: "mavtt.v1.Variant",
  id,
  imageId,
  transform: [...SQUARES],
});
const token = (
  id: bigint,
  imageId: Uint8Array,
  name: string,
  width = 1,
  variants = [variant(id, imageId)],
  collections: string[] = [],
): Token => ({
  $typeName: "mavtt.v1.Token",
  id,
  name,
  width,
  height: width,
  variants,
  collections,
});
const tokenAdded = (added: Token): ServerMessage["body"] => ({
  case: "tokenAdded",
  value: { $typeName: "mavtt.v1.TokenAdded", token: added },
});
const sceneAdded = (added: Scene): ServerMessage["body"] => ({
  case: "sceneAdded",
  value: { $typeName: "mavtt.v1.SceneAdded", scene: added },
});
const sceneChanged = (sceneId: bigint): ServerMessage["body"] => ({
  case: "sceneChanged",
  value: { $typeName: "mavtt.v1.SceneChanged", sceneId },
});
let nextScene = 100;
const showNew = (mapId: Uint8Array, grid?: ProtoGrid) => {
  const id = BigInt(nextScene++);
  latest().receive(sceneAdded(scene(mapId, grid, id)));
  latest().receive(sceneChanged(id));
};
const gridChanged = (
  mapId: Uint8Array,
  grid: ProtoGrid,
  sceneId?: bigint,
  gridOverride = false,
): ServerMessage["body"] => ({
  case: "gridChanged",
  value: {
    $typeName: "mavtt.v1.GridChanged",
    mapId,
    grid,
    ...(sceneId !== undefined ? { sceneId } : {}),
    gridOverride,
  },
});
const playerJoined = (p: Player): ServerMessage["body"] => ({
  case: "playerJoined",
  value: { $typeName: "mavtt.v1.PlayerJoined", player: p },
});
const playerLeft = (id: bigint): ServerMessage["body"] => ({
  case: "playerLeft",
  value: { $typeName: "mavtt.v1.PlayerLeft", id },
});
const rippleMsg = (x: number, y: number): ServerMessage["body"] => ({
  case: "ripple",
  value: { $typeName: "mavtt.v1.Ripple", x, y },
});
const pullMsg = (x: number, y: number, scale: number): ServerMessage["body"] => ({
  case: "pull",
  value: { $typeName: "mavtt.v1.Pull", x, y, scale },
});

let events: { [K in keyof RoomEvents]: Mock<RoomEvents[K]> };

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.useFakeTimers();
  events = {
    onMap: vi.fn<RoomEvents["onMap"]>(),
    onGrid: vi.fn<RoomEvents["onGrid"]>(),
    onScenes: vi.fn<RoomEvents["onScenes"]>(),
    onTokens: vi.fn<RoomEvents["onTokens"]>(),
    onMaps: vi.fn<RoomEvents["onMaps"]>(),
    onPlaced: vi.fn<RoomEvents["onPlaced"]>(),
    onFog: vi.fn<RoomEvents["onFog"]>(),
    onPlayers: vi.fn<RoomEvents["onPlayers"]>(),
    onHistory: vi.fn<RoomEvents["onHistory"]>(),
    onRipple: vi.fn<RoomEvents["onRipple"]>(),
    onPull: vi.fn<RoomEvents["onPull"]>(),
    onStatus: vi.fn<RoomEvents["onStatus"]>(),
    onIncompatible: vi.fn<RoomEvents["onIncompatible"]>(),
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("reports the snapshot's map once connected", () => {
  connectRoom("ws://x/api/ws", events);
  expect(events.onStatus).toHaveBeenLastCalledWith("connecting");
  expect(latest().binaryType).toBe("arraybuffer");

  latest().receive(hello());
  latest().receive(snapshot(ID));

  expect(events.onStatus).toHaveBeenLastCalledWith("connected");
  expect(events.onMap).toHaveBeenCalledWith(HEX);
});

test("reports an empty room as no map", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  expect(events.onMap).toHaveBeenCalledWith(null);
});

test("follows scene changes", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  showNew(ID);
  expect(events.onMap).toHaveBeenLastCalledWith(HEX);
});

test("reconnects after a dropped connection and resyncs from the snapshot", () => {
  connectRoom("ws://x/api/ws", events);
  const first = latest();
  first.receive(hello());
  first.receive(snapshot());

  first.drop();
  expect(events.onStatus).toHaveBeenLastCalledWith("reconnecting");
  expect(FakeSocket.all).toHaveLength(1);

  vi.advanceTimersByTime(500);
  expect(FakeSocket.all).toHaveLength(2);
  latest().receive(hello());
  latest().receive(snapshot(ID));

  expect(events.onStatus).toHaveBeenLastCalledWith("connected");
  expect(events.onMap).toHaveBeenLastCalledWith(HEX);
});

test("reports the snapshot's players", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(undefined, [player(BigInt(3), "Vex"), player(BigInt(1), "Grog")]));
  expect(events.onPlayers).toHaveBeenCalledWith([
    { id: "3", name: "Vex" },
    { id: "1", name: "Grog" },
  ]);
});

test("ignores changes a snapshot already includes", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(undefined, [player(BigInt(1), "Vex")]), BigInt(5));
  events.onPlayers.mockClear();

  latest().receive(playerJoined(player(BigInt(2), "Grog")), BigInt(4));
  latest().receive(playerJoined(player(BigInt(3), "Pike")), BigInt(5));
  expect(events.onPlayers).not.toHaveBeenCalled();

  latest().receive(playerJoined(player(BigInt(2), "Grog")), BigInt(6));
  latest().receive(playerJoined(player(BigInt(3), "Pike")), BigInt(6));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog" },
  ]);
});

test("unnumbered messages are always applied", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(), BigInt(5));

  latest().receive(rippleMsg(1, 2));
  expect(events.onRipple).toHaveBeenCalledWith({ x: 1, y: 2 });
});

test("a snapshot from a restarted server starts the count again", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(), BigInt(9));
  latest().drop();
  vi.runOnlyPendingTimers();
  latest().receive(hello());
  latest().receive(snapshot(undefined, [player(BigInt(1), "Vex")]));

  latest().receive(playerJoined(player(BigInt(2), "Grog")), BigInt(1));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog" },
  ]);
});

test("applies playerJoined and playerLeft updates", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(undefined, [player(BigInt(1), "Vex")]));

  latest().receive(playerJoined(player(BigInt(2), "Grog")));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog" },
  ]);

  latest().receive(playerJoined(player(BigInt(2), "Grog Strongjaw")));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog Strongjaw" },
  ]);

  latest().receive(playerLeft(BigInt(1)));
  expect(events.onPlayers).toHaveBeenLastCalledWith([{ id: "2", name: "Grog Strongjaw" }]);

  const calls = events.onPlayers.mock.calls.length;
  latest().receive(playerLeft(BigInt(99)));
  expect(events.onPlayers).toHaveBeenCalledTimes(calls);
});

test("sends and receives ripples once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.ripple({ x: 1, y: 2 });
  expect(latest().ripples).toEqual([]);

  latest().receive(hello());
  room.ripple({ x: 12.5, y: -34 });
  expect(latest().ripples).toEqual([{ x: 12.5, y: -34 }]);

  latest().receive(rippleMsg(55, 66));
  expect(events.onRipple).toHaveBeenCalledWith({ x: 55, y: 66 });
});

test("sends and receives pulls once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.pull({ x: 1, y: 2, scale: 1 });
  expect(latest().pulls).toEqual([]);

  latest().receive(hello());
  room.pull({ x: 12.5, y: -34, scale: 2 });
  room.pull({ x: 50, y: 60, scale: 1.5 }, "7");
  expect(latest().pulls).toEqual([
    { x: 12.5, y: -34, scale: 2 },
    { x: 50, y: 60, scale: 1.5, targetPlayerId: BigInt(7) },
  ]);

  latest().receive(pullMsg(55, 66, 0.75));
  expect(events.onPull).toHaveBeenCalledWith({ x: 55, y: 66, scale: 0.75 });
});

test("joins once named", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  expect(latest().joins).toEqual([]);

  room.join("Pike");
  expect(latest().joins).toEqual(["Pike"]);
});

test("a name chosen before the server says hello waits for it", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.join("Pike");
  expect(latest().joins).toEqual([]);

  latest().receive(hello());
  expect(latest().joins).toEqual(["Pike"]);
});

test("joins again after reconnecting with the same session id", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  room.join("Pike");

  latest().drop();
  room.join("Pike");
  vi.advanceTimersByTime(500);
  expect(latest().joins).toEqual([]);
  latest().receive(hello());

  expect(FakeSocket.all.map((s) => s.joins)).toEqual([["Pike"], ["Pike"]]);
  const [firstSession] = FakeSocket.all[0].sessions;
  const [secondSession] = FakeSocket.all[1].sessions;
  expect(firstSession).toHaveLength(16);
  expect(secondSession).toEqual(firstSession);
});

test("doesn't join a server that speaks another protocol", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.join("Pike");
  latest().receive(hello(ProtocolVersion.CURRENT + 1));
  expect(latest().joins).toEqual([]);
});

test("waits longer after each failed attempt", () => {
  connectRoom("ws://x/api/ws", events);
  latest().drop();
  vi.advanceTimersByTime(500);
  latest().drop();
  vi.advanceTimersByTime(499);
  expect(FakeSocket.all).toHaveLength(2);
  vi.advanceTimersByTime(501);
  expect(FakeSocket.all).toHaveLength(3);
});

test("stops for good on a protocol mismatch", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello(ProtocolVersion.CURRENT + 1));

  expect(events.onIncompatible).toHaveBeenCalledWith(ProtocolVersion.CURRENT + 1);
  expect(latest().closed).toBe(true);
  latest().drop();
  vi.runAllTimers();
  expect(FakeSocket.all).toHaveLength(1);
});

test("stopping closes the socket and cancels reconnects", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().drop();
  room.stop();
  vi.runAllTimers();
  expect(FakeSocket.all).toHaveLength(1);
  expect(latest().closed).toBe(true);
});

test("reconnectDelay doubles up to ten seconds, with jitter", () => {
  const low = () => 0;
  const high = () => 1;
  expect([0, 1, 2, 3, 4, 5, 10].map((n) => reconnectDelay(n, high))).toEqual([
    500, 1000, 2000, 4000, 8000, 10000, 10000,
  ]);
  expect(reconnectDelay(0, low)).toBe(250);
  expect(reconnectDelay(10, low)).toBe(5000);
});

test("toHex pads every byte", () => {
  expect(toHex(new Uint8Array([0, 1, 0xff]))).toBe("0001ff");
});

test("reports each scene's grid, or none without a scene", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  expect(events.onGrid).toHaveBeenLastCalledWith(null);

  showNew(ID, protoGrid(SQUARES, true));
  expect(events.onGrid).toHaveBeenLastCalledWith({ transform: SQUARES, show: true, distance: 5, unit: "ft" });

  showNew(OTHER_ID);
  expect(events.onGrid).toHaveBeenLastCalledWith(DEFAULT_GRID);
  showNew(ID, protoGrid([1, 2], true));
  expect(events.onGrid).toHaveBeenLastCalledWith({ ...DEFAULT_GRID, show: true });
});

test("follows grid changes to the current map only", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(ID));
  events.onGrid.mockClear();

  latest().receive(gridChanged(OTHER_ID, protoGrid(SQUARES, true)));
  expect(events.onGrid).not.toHaveBeenCalled();

  latest().receive(gridChanged(ID, protoGrid(SQUARES, true)));
  expect(events.onGrid).toHaveBeenCalledWith({ transform: SQUARES, show: true, distance: 5, unit: "ft" });
});

test("sets the current map's grid once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" });
  latest().receive(hello());
  latest().receive(snapshot());
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" });
  expect(latest().grids).toEqual([]);

  showNew(ID);
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" });

  expect(latest().grids).toEqual([{ mapId: ID, grid: protoGrid(SQUARES, true) }]);
});

test("creates scenes for uploaded maps once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.createScene(ID, { transform: SQUARES, show: true, distance: 5, unit: "ft" }, true, "Early");
  latest().receive(hello());
  latest().receive(snapshot());

  room.createScene(OTHER_ID, { transform: SQUARES, show: false, distance: 10, unit: "leagues" }, false, "Caves");
  room.createScene(ID, null, true, "");

  expect(latest().scenes).toEqual([
    {
      mapId: OTHER_ID,
      grid: { ...protoGrid(SQUARES, false), distance: 10, unit: "leagues" },
      current: false,
      name: "Caves",
    },
    { mapId: ID, grid: undefined, current: true, name: "" },
  ]);
});

test("reports a grid's scale as sent", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());

  latest().receive(snapshot());
  showNew(ID, { ...protoGrid(SQUARES, true), distance: 10, unit: "leagues" });

  expect(events.onGrid).toHaveBeenLastCalledWith({ transform: SQUARES, show: true, distance: 10, unit: "leagues" });
});

test("reports the snapshot's scenes and which is current", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  expect(events.onScenes).toHaveBeenLastCalledWith([], null);

  latest().receive(
    snapshotOf([scene(ID, undefined, BigInt(1), "Town"), scene(OTHER_ID, undefined, BigInt(2), "Caves")], BigInt(2)),
  );

  expect(events.onScenes).toHaveBeenLastCalledWith(
    [
      { id: "1", name: "Town", mapId: HEX, gridOverride: false, collections: [] },
      { id: "2", name: "Caves", mapId: "cd".repeat(32), gridOverride: false, collections: [] },
    ],
    "2",
  );
  expect(events.onMap).toHaveBeenLastCalledWith("cd".repeat(32));
});

test("adds new scenes without changing the map", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(ID));
  events.onMap.mockClear();

  latest().receive(sceneAdded(scene(OTHER_ID, undefined, BigInt(2), "Caves")));
  latest().receive(sceneAdded(scene(OTHER_ID, undefined, BigInt(2), "Caves")));

  expect(events.onScenes).toHaveBeenCalledTimes(2);
  expect(events.onScenes).toHaveBeenLastCalledWith(
    [
      { id: "1", name: "", mapId: HEX, gridOverride: false, collections: [] },
      { id: "2", name: "Caves", mapId: "cd".repeat(32), gridOverride: false, collections: [] },
    ],
    "1",
  );
  expect(events.onMap).not.toHaveBeenCalled();
});

test("switching back to a scene brings back its map and latest grid", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshotOf([scene(ID, undefined, BigInt(1)), scene(OTHER_ID, undefined, BigInt(2))], BigInt(2)));

  latest().receive(gridChanged(ID, protoGrid(SQUARES, true)));
  latest().receive(sceneChanged(BigInt(1)));

  expect(events.onScenes).toHaveBeenLastCalledWith(expect.any(Array), "1");
  expect(events.onMap).toHaveBeenLastCalledWith(HEX);
  expect(events.onGrid).toHaveBeenLastCalledWith({ transform: SQUARES, show: true, distance: 5, unit: "ft" });
});

test("shows scenes once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.showScene("1");
  latest().receive(hello());

  room.showScene("2");

  expect(latest().shown).toEqual([BigInt(2)]);
});

test("reports the snapshot's tokens, and adds new ones", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshotOf([], BigInt(0), [], [token(BigInt(1), ID, "Goblin")]));
  expect(events.onTokens).toHaveBeenLastCalledWith([{ id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: HEX, transform: SQUARES }], collections: [] }]);

  latest().receive(tokenAdded(token(BigInt(2), OTHER_ID, "Owlbear", 2)));
  latest().receive(tokenAdded(token(BigInt(2), OTHER_ID, "Owlbear", 2)));

  expect(events.onTokens).toHaveBeenCalledTimes(2);
  expect(events.onTokens).toHaveBeenLastCalledWith([
    { id: "1", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: HEX, transform: SQUARES }], collections: [] },
    { id: "2", name: "Owlbear", width: 2, height: 2, variants: [{ id: "2", imageId: "cd".repeat(32), transform: SQUARES }], collections: [] },
  ]);
});

test("creates tokens once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.createToken({ imageId: ID, name: "Early", width: 1, height: 1, transform: SQUARES });
  latest().receive(hello());

  room.createToken({ imageId: OTHER_ID, name: "Owlbear", width: 2, height: 2, transform: SQUARES, collections: ["Beasts"] });

  expect(latest().tokens).toEqual([
    { imageId: OTHER_ID, name: "Owlbear", width: 2, height: 2, transform: [...SQUARES], collections: ["Beasts"] },
  ]);
});

test("reports the current scene's placed tokens, following placements and scene changes", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(
    snapshotOf(
      [scene(ID, undefined, BigInt(1), "", [placedToken(BigInt(1), BigInt(7), 10, 20)]), scene(OTHER_ID, undefined, BigInt(2))],
      BigInt(1),
    ),
  );
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);

  latest().receive(tokenPlaced(BigInt(1), placedToken(BigInt(2), BigInt(7), 30, 40)));
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false },
  ]);

  events.onPlaced.mockClear();
  latest().receive(tokenPlaced(BigInt(2), placedToken(BigInt(3), BigInt(7), 5, 6)));
  expect(events.onPlaced).not.toHaveBeenCalled();
  latest().receive(sceneChanged(BigInt(2)));
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "3", tokenId: "7", variantId: "7", x: 5, y: 6, hidden: false }]);
});

test("places tokens on the current scene once there is one", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  room.placeToken("7", { x: 1, y: 2 });
  expect(latest().placements).toEqual([]);

  latest().receive(snapshotOf([scene(ID)], BigInt(1), [], [token(BigInt(7), ID, "Goblin")]));
  room.placeToken("7", { x: 12.5, y: -3 });

  expect(latest().placements).toEqual([
    { sceneId: BigInt(1), tokenId: BigInt(7), variantId: BigInt(7), x: 12.5, y: -3, restoreId: BigInt(0) },
  ]);
  expect(latest().requests[0]).not.toBe(BigInt(0));
});

const moveOne = (room: ReturnType<typeof connectRoom>, placedId: string, at: { x: number; y: number }, done: boolean) =>
  room.moveTokens([{ placedId, at }], done);

const placedSnapshot = () =>
  snapshotOf(
    [scene(ID, undefined, BigInt(1), "", [placedToken(BigInt(1), BigInt(7), 10, 20)]), scene(OTHER_ID, undefined, BigInt(2))],
    BigInt(1),
    [],
    [token(BigInt(7), ID, "Goblin")],
  );

test("follows placed tokens as they move", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  latest().receive(tokenMoved(BigInt(1), BigInt(1), 15, 25));
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 15, y: 25, hidden: false }]);

  events.onPlaced.mockClear();
  latest().receive(tokenMoved(BigInt(2), BigInt(1), 0, 0));
  expect(events.onPlaced).not.toHaveBeenCalled();
});

test("moves a token here at once, holding it against other moves until it is dropped", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  moveOne(room, "1", { x: 11, y: 21 }, false);
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 11, y: 21, hidden: false }]);
  latest().receive(tokenMoved(BigInt(1), BigInt(1), 50, 50));
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 11, y: 21, hidden: false }]);

  moveOne(room, "1", { x: 12, y: 22 }, true);
  expect(latest().moves).toEqual([
    { sceneId: BigInt(1), placedId: BigInt(1), x: 11, y: 21 },
    { sceneId: BigInt(1), placedId: BigInt(1), x: 12, y: 22 },
  ]);

  latest().receive(tokenMoved(BigInt(1), BigInt(1), 60, 70));
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 60, y: 70, hidden: false }]);
});

test("moves nothing before there is a current scene", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  moveOne(room, "1", { x: 1, y: 2 }, true);
  expect(latest().moves).toEqual([]);
});

const drag = (room: ReturnType<typeof connectRoom>, to: { x: number; y: number }) => {
  moveOne(room, "1", { x: to.x - 1, y: to.y - 1 }, false);
  moveOne(room, "1", to, false);
  moveOne(room, "1", to, true);
};

test("undoes and redoes whole drags, for everyone", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  drag(room, { x: 50, y: 60 });
  latest().moves = [];

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false }]);
  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
  room.undo();
  room.redo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false }]);

  expect(latest().moves).toEqual([
    { sceneId: BigInt(1), placedId: BigInt(1), x: 30, y: 40 },
    { sceneId: BigInt(1), placedId: BigInt(1), x: 10, y: 20 },
    { sceneId: BigInt(1), placedId: BigInt(1), x: 30, y: 40 },
  ]);
});

test("undo stops at a token someone else has moved since", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  drag(room, { x: 50, y: 60 });
  latest().receive(tokenMoved(BigInt(1), BigInt(1), 0, 0));
  latest().moves = [];

  room.undo();
  latest().receive(tokenMoved(BigInt(1), BigInt(1), 50, 60));
  room.undo();

  expect(latest().moves).toEqual([]);
});

test("a new drag forgets what could be redone", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  room.undo();
  drag(room, { x: 70, y: 80 });
  latest().moves = [];

  room.redo();
  expect(latest().moves).toEqual([]);
});

test("nothing is undone while a token is held", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  moveOne(room, "1", { x: 31, y: 41 }, false);
  latest().moves = [];

  room.undo();
  expect(latest().moves).toEqual([]);
});

test("changing scenes forgets every move", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  latest().receive(sceneChanged(BigInt(2)));
  latest().receive(sceneChanged(BigInt(1)));
  latest().moves = [];

  room.undo();
  expect(latest().moves).toEqual([]);
});

test("a fresh snapshot of the same scene keeps what can be undone", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  drag(room, { x: 30, y: 40 });
  latest().receive(
    snapshotOf([scene(ID, undefined, BigInt(1), "", [placedToken(BigInt(1), BigInt(7), 30, 40)])], BigInt(1)),
  );
  latest().moves = [];

  room.undo();
  expect(latest().moves).toEqual([{ sceneId: BigInt(1), placedId: BigInt(1), x: 10, y: 20 }]);
});

test("reports whether there is anything to undo or redo", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  expect(events.onHistory).not.toHaveBeenCalled();

  drag(room, { x: 30, y: 40 });
  expect(events.onHistory).toHaveBeenLastCalledWith(true, false);
  drag(room, { x: 50, y: 60 });
  room.undo();
  expect(events.onHistory).toHaveBeenLastCalledWith(true, true);
  room.undo();
  expect(events.onHistory).toHaveBeenLastCalledWith(false, true);

  latest().receive(sceneChanged(BigInt(2)));
  expect(events.onHistory).toHaveBeenLastCalledWith(false, false);
  expect(events.onHistory).toHaveBeenCalledTimes(4);
});

const placeOwn = (room: ReturnType<typeof connectRoom>, id: bigint, at: { x: number; y: number }) => {
  room.placeToken("7", at);
  latest().receive(tokenPlaced(BigInt(1), placedToken(id, BigInt(7), at.x, at.y), latest().requests.at(-1)));
};

test("follows placed tokens as they are removed", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  latest().receive(tokenRemoved(BigInt(1), BigInt(1)));
  expect(events.onPlaced).toHaveBeenLastCalledWith([]);
});

test("undoing a placement removes it for everyone, and redoing puts it back with its id", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });
  expect(events.onHistory).toHaveBeenLastCalledWith(true, false);

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
  expect(latest().removals).toEqual([{ sceneId: BigInt(1), placedId: BigInt(2) }]);

  room.redo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false },
  ]);
  expect(latest().placements.at(-1)).toEqual({
    sceneId: BigInt(1),
    tokenId: BigInt(7),
    variantId: BigInt(7),
    x: 30,
    y: 40,
    restoreId: BigInt(2),
  });
  latest().receive(tokenPlaced(BigInt(1), placedToken(BigInt(2), BigInt(7), 30, 40)));
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false },
  ]);
});

const twoFaced = () =>
  token(BigInt(7), ID, "Goblin", 1, [variant(BigInt(1), ID), variant(BigInt(2), OTHER_ID)]);

test("places a random variant of the token", () => {
  const rolls = [0.2, 0.7];
  const room = connectRoom("ws://x/api/ws", events, () => rolls.shift() ?? 0);
  latest().receive(hello());
  latest().receive(snapshotOf([scene(ID)], BigInt(1), [], [twoFaced()]));

  room.placeToken("7", { x: 0, y: 0 });
  room.placeToken("7", { x: 0, y: 0 });
  room.placeToken("9", { x: 0, y: 0 });

  expect(latest().placements.map((p) => p.variantId)).toEqual([BigInt(1), BigInt(2)]);
});

test("adds and removes variants, and drops a removed variant's placements and undo steps", () => {
  const room = connectRoom("ws://x/api/ws", events, () => 0.9);
  latest().receive(hello());
  latest().receive(
    snapshotOf(
      [scene(ID, undefined, BigInt(1), "", [placedToken(BigInt(1), BigInt(7), 0, 0, BigInt(1))])],
      BigInt(1),
      [],
      [twoFaced()],
    ),
  );
  placeOwn(room, BigInt(2), { x: 5, y: 5 });
  latest().placements.length = 0;
  expect(room.tokenUsage("7", "1")).toEqual({ placements: 1, scenes: 1 });

  room.addVariants("7", [{ imageId: OTHER_ID, transform: SQUARES }]);
  room.removeVariant("7", "2");
  expect(latest().library).toEqual([
    {
      case: "addVariants",
      tokenId: BigInt(7),
      variants: [expect.objectContaining({ imageId: OTHER_ID, transform: [...SQUARES] })],
    },
    { case: "removeVariant", tokenId: BigInt(7), variantId: BigInt(2) },
  ]);

  latest().receive({
    case: "tokenChanged",
    value: {
      $typeName: "mavtt.v1.TokenChanged",
      token: token(BigInt(7), ID, "Goblin", 1, [variant(BigInt(1), ID)]),
    },
  });
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "1", x: 0, y: 0, hidden: false }]);
  expect(events.onTokens).toHaveBeenLastCalledWith([
    { id: "7", name: "Goblin", width: 1, height: 1, variants: [{ id: "1", imageId: HEX, transform: SQUARES }], collections: [] },
  ]);
  expect(events.onHistory).toHaveBeenLastCalledWith(false, false);
});

test("moves of a placement still undo after it is put back", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });
  moveOne(room, "2", { x: 50, y: 60 }, false);
  moveOne(room, "2", { x: 50, y: 60 }, true);

  room.undo();
  room.undo();
  room.redo();
  room.redo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 50, y: 60, hidden: false },
  ]);
  room.undo();
  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
});

test("someone else's placements aren't this page's to undo", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  room.placeToken("7", { x: 30, y: 40 });
  latest().receive(tokenPlaced(BigInt(1), placedToken(BigInt(2), BigInt(7), 5, 5), BigInt(12345)));

  room.undo();
  expect(latest().removals).toEqual([]);
  expect(events.onHistory).not.toHaveBeenCalled();
});

test("a placement someone has moved since isn't removed", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });
  latest().receive(tokenMoved(BigInt(1), BigInt(2), 0, 0));

  room.undo();
  expect(latest().removals).toEqual([]);
});

test("removes several tokens for everyone as one undo step", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });

  room.removeTokens(["1", "2", "9"]);
  expect(events.onPlaced).toHaveBeenLastCalledWith([]);
  expect(latest().removals).toEqual([
    { sceneId: BigInt(1), placedId: BigInt(1) },
    { sceneId: BigInt(1), placedId: BigInt(2) },
  ]);

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false },
  ]);
  expect(latest().placements.slice(-2).map((p) => p.restoreId)).toEqual([BigInt(1), BigInt(2)]);

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
});

test("moves several tokens in one message, and undoes them as one step", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });

  room.moveTokens(
    [
      { placedId: "1", at: { x: 15, y: 25 } },
      { placedId: "2", at: { x: 35, y: 45 } },
    ],
    false,
  );
  latest().receive(tokenMoved(BigInt(1), BigInt(2), 0, 0));
  room.moveTokens(
    [
      { placedId: "1", at: { x: 20, y: 30 } },
      { placedId: "2", at: { x: 40, y: 50 } },
    ],
    true,
  );
  expect(latest().batches).toEqual([2, 2]);
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 20, y: 30, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 40, y: 50, hidden: false },
  ]);
  latest().moves = [];
  latest().batches = [];

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false },
    { id: "2", tokenId: "7", variantId: "7", x: 30, y: 40, hidden: false },
  ]);
  expect(latest().batches).toEqual([2]);

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
});

test("sets and resets the grid of any scene by its id without affecting map defaults", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(
    snapshotOf(
      [scene(ID, undefined, BigInt(1), "Day"), scene(ID, undefined, BigInt(2), "Night")],
      BigInt(1),
    ),
  );

  expect(room.sceneGrid("2")).toEqual(DEFAULT_GRID);
  expect(room.sceneGrid("9")).toBeNull();
  room.setGrid({ transform: SQUARES, show: true, distance: 10, unit: "'" }, "2");
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" }, "9");

  expect(latest().grids).toEqual([
    {
      mapId: ID,
      sceneId: BigInt(2),
      grid: { ...protoGrid(SQUARES, true), distance: 10, unit: "'" },
    },
  ]);

  // Receiving a scene-scoped GridChanged updates only that scene and leaves scene 1 on the map grid.
  latest().receive(
    gridChanged(ID, { ...protoGrid(SQUARES, true), distance: 10, unit: "'" }, BigInt(2), true),
  );
  expect(room.sceneGrid("1")).toEqual(DEFAULT_GRID);
  expect(room.sceneGrid("2")).toEqual({ transform: SQUARES, show: true, distance: 10, unit: "'" });

  // Updating the map grid updates scene 1 (no override) but not scene 2 (has override).
  latest().receive(gridChanged(ID, { ...protoGrid(SQUARES, false), distance: 1, unit: "m" }));
  expect(room.sceneGrid("1")).toEqual({ transform: SQUARES, show: false, distance: 1, unit: "m" });
  expect(room.sceneGrid("2")).toEqual({ transform: SQUARES, show: true, distance: 10, unit: "'" });

  // Resetting scene 2 sends sceneId with grid: undefined and restores the map grid on broadcast.
  room.setGrid(null, "2");
  expect(latest().grids[1]).toEqual({ mapId: ID, sceneId: BigInt(2), grid: undefined });
  latest().receive(
    gridChanged(ID, { ...protoGrid(SQUARES, false), distance: 1, unit: "m" }, BigInt(2), false),
  );
  expect(room.sceneGrid("2")).toEqual({ transform: SQUARES, show: false, distance: 1, unit: "m" });
});

test("resizes tokens and follows them as they change", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshotOf([], BigInt(0), [], [token(BigInt(7), ID, "Goblin")]));

  room.sizeToken("7", { width: 2, height: 2, fits: [{ variantId: "7", transform: SQUARES }] });
  expect(latest().library).toEqual([
    {
      case: "sizeToken",
      tokenId: BigInt(7),
      width: 2,
      height: 2,
      fits: [expect.objectContaining({ variantId: BigInt(7), transform: [...SQUARES] })],
    },
  ]);

  latest().receive({
    case: "tokenChanged",
    value: { $typeName: "mavtt.v1.TokenChanged", token: token(BigInt(7), ID, "Goblin", 2) },
  });
  expect(events.onTokens).toHaveBeenLastCalledWith([expect.objectContaining({ id: "7", width: 2, height: 2 })]);

  room.setTokenCollections(["7"], ["Beasts", "Undead"]);
  expect(latest().library.at(-1)).toEqual({
    case: "setTokenCollections",
    tokenIds: [BigInt(7)],
    collections: ["Beasts", "Undead"],
  });

  room.renameToken("7", "Goblin Boss");
  expect(latest().library.at(-1)).toEqual({
    case: "renameToken",
    tokenId: BigInt(7),
    name: "Goblin Boss",
  });

  latest().receive({
    case: "tokenChanged",
    value: {
      $typeName: "mavtt.v1.TokenChanged",
      token: { ...token(BigInt(7), ID, "Goblin", 2), collections: ["Beasts", "Undead"] },
    },
  });
  expect(events.onTokens).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: "7", collections: ["Beasts", "Undead"] }),
  ]);
});

const tokenDeleted = (tokenId: bigint): ServerMessage["body"] => ({
  case: "tokenDeleted",
  value: { $typeName: "mavtt.v1.TokenDeleted", tokenId },
});

test("counts a token's placements across scenes, and deletes it with them", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(
    snapshotOf(
      [
        scene(ID, undefined, BigInt(1), "", [placedToken(BigInt(1), BigInt(7), 0, 0), placedToken(BigInt(2), BigInt(8), 0, 0)]),
        scene(OTHER_ID, undefined, BigInt(2), "", [placedToken(BigInt(3), BigInt(7), 0, 0), placedToken(BigInt(4), BigInt(7), 0, 0)]),
      ],
      BigInt(1),
      [],
      [token(BigInt(7), ID, "Goblin"), token(BigInt(8), OTHER_ID, "Orc")],
    ),
  );
  expect(room.tokenUsage("7")).toEqual({ placements: 3, scenes: 2 });
  expect(room.tokenUsage("9")).toEqual({ placements: 0, scenes: 0 });

  room.deleteToken("7");
  expect(latest().library).toEqual([{ case: "deleteToken", tokenId: BigInt(7) }]);

  latest().receive(tokenDeleted(BigInt(7)));
  expect(events.onTokens).toHaveBeenLastCalledWith([expect.objectContaining({ id: "8" })]);
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "2", tokenId: "8", variantId: "8", x: 0, y: 0, hidden: false }]);
  expect(room.tokenUsage("7")).toEqual({ placements: 0, scenes: 0 });
});

test("forgets undo steps for a deleted token", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());
  placeOwn(room, BigInt(2), { x: 30, y: 40 });
  expect(events.onHistory).toHaveBeenLastCalledWith(true, false);

  latest().receive(tokenDeleted(BigInt(7)));
  expect(events.onHistory).toHaveBeenLastCalledWith(false, false);
  room.undo();
  expect(latest().placements).toHaveLength(1);
  expect(latest().removals).toEqual([]);
});

const sceneDeleted = (sceneId: bigint): ServerMessage["body"] => ({
  case: "sceneDeleted",
  value: { $typeName: "mavtt.v1.SceneDeleted", sceneId },
});

test("deletes scenes, leaving no scene when the current one goes", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  room.deleteScene("2");
  expect(latest().library).toEqual([{ case: "deleteScene", sceneId: BigInt(2) }]);

  latest().receive(sceneDeleted(BigInt(2)));
  expect(events.onScenes).toHaveBeenLastCalledWith([{ id: "1", name: "", mapId: toHex(ID), gridOverride: false, collections: [] }], "1");

  events.onMap.mockClear();
  latest().receive(sceneDeleted(BigInt(1)));
  expect(events.onScenes).toHaveBeenLastCalledWith([], null);
  expect(events.onMap).toHaveBeenLastCalledWith(null);
  expect(events.onPlaced).toHaveBeenLastCalledWith([]);
});

const THIRD_ID = new Uint8Array(32).fill(0x01);

test("reports the room's maps sorted by name, and keeps them up to date", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshotOf([], BigInt(0), [], [], [mapAsset(ID, "town"), mapAsset(OTHER_ID, "Caves", protoGrid(SQUARES, true))]));
  expect(events.onMaps).toHaveBeenLastCalledWith([
    { id: "cd".repeat(32), name: "Caves", grid: { transform: SQUARES, show: true, distance: 5, unit: "ft" }, collections: [] },
    { id: HEX, name: "town", grid: DEFAULT_GRID, collections: [] },
  ]);

  latest().receive({ case: "mapAdded", value: { $typeName: "mavtt.v1.MapAdded", map: mapAsset(THIRD_ID, "Dungeon") } });
  expect(events.onMaps.mock.lastCall?.[0].map((m) => m.name)).toEqual(["Caves", "Dungeon", "town"]);

  latest().receive(gridChanged(ID, protoGrid(SQUARES, false)));
  expect(events.onMaps.mock.lastCall?.[0][2].grid.transform).toEqual(SQUARES);

  latest().receive({ case: "mapDeleted", value: { $typeName: "mavtt.v1.MapDeleted", mapId: OTHER_ID } });
  expect(events.onMaps.mock.lastCall?.[0].map((m) => m.name)).toEqual(["Dungeon", "town"]);
});

test("a map makes a new current scene named after it, and can be realigned or deleted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshotOf([], BigInt(0), [], [], [mapAsset(ID, "Town map")]));

  room.sceneFromMap(HEX);
  room.sceneFromMap("ff".repeat(32));
  expect(latest().scenes).toEqual([{ mapId: ID, grid: undefined, current: true, name: "Town map" }]);

  room.setMapGrid(HEX, { transform: SQUARES, show: true, distance: 5, unit: "ft" });
  expect(latest().grids).toEqual([{ mapId: ID, grid: protoGrid(SQUARES, true) }]);

  room.deleteMap(HEX);
  expect(latest().library).toEqual([{ case: "deleteMap", mapId: ID }]);
});

test("updates scene and map collections on the wire and in snapshots", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(
    snapshotOf(
      [scene(ID, undefined, BigInt(1), "Town", [], false, ["Act 1"])],
      BigInt(1),
      [],
      [],
      [mapAsset(ID, "Town map", undefined, ["Towns"])],
    ),
  );

  expect(events.onScenes.mock.lastCall?.[0][0].collections).toEqual(["Act 1"]);
  expect(events.onMaps.mock.lastCall?.[0][0].collections).toEqual(["Towns"]);

  room.setSceneCollections("1", ["Act 1", "Boss"]);
  room.setMapCollections(HEX, ["Towns", "Outdoors"]);
  expect(latest().library).toEqual([
    { case: "setSceneCollections", sceneId: BigInt(1), collections: ["Act 1", "Boss"] },
    { case: "setMapCollections", mapId: ID, collections: ["Towns", "Outdoors"] },
  ]);

  latest().receive({
    case: "sceneCollectionsChanged",
    value: { $typeName: "mavtt.v1.SceneCollectionsChanged", sceneId: BigInt(1), collections: ["Act 1", "Boss"] },
  });
  expect(events.onScenes.mock.lastCall?.[0][0].collections).toEqual(["Act 1", "Boss"]);

  latest().receive({
    case: "mapCollectionsChanged",
    value: { $typeName: "mavtt.v1.MapCollectionsChanged", mapId: ID, collections: ["Outdoors", "Towns"] },
  });
  expect(events.onMaps.mock.lastCall?.[0][0].collections).toEqual(["Outdoors", "Towns"]);
});

test("toggles hidden on placed tokens, broadcasts, and undoes/redoes", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  room.setTokensHidden(["1"], true);
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: true }]);
  expect(latest().library).toEqual([
    { case: "setTokensHidden", sceneId: BigInt(1), placedIds: [BigInt(1)], hidden: true },
  ]);

  room.undo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
  expect(latest().library).toEqual([
    { case: "setTokensHidden", sceneId: BigInt(1), placedIds: [BigInt(1)], hidden: true },
    { case: "setTokensHidden", sceneId: BigInt(1), placedIds: [BigInt(1)], hidden: false },
  ]);

  room.redo();
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: true }]);

  latest().receive({
    case: "tokensHiddenChanged",
    value: { $typeName: "mavtt.v1.TokensHiddenChanged", sceneId: BigInt(1), placedIds: [BigInt(1)], hidden: false },
  });
  expect(events.onPlaced).toHaveBeenLastCalledWith([{ id: "1", tokenId: "7", variantId: "7", x: 10, y: 20, hidden: false }]);
});

test("adds fog strokes, resets fog, and undoes/redoes both", () => {
  const room = connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(placedSnapshot());

  room.addFogStroke({ reveal: false, radius: 40, points: [{ x: 10, y: 20 }, { x: 30, y: 40 }] });
  const sentAdd = (latest().library as Record<string, unknown>[]).find((m) => m.case === "addFogStroke");
  expect(sentAdd).toBeDefined();
  const reqId = sentAdd!.requestId as bigint;

  const stroke = {
    $typeName: "mavtt.v1.FogStroke" as const,
    id: BigInt(1),
    reveal: false,
    radius: 40,
    points: [
      { $typeName: "mavtt.v1.FogPoint" as const, x: 10, y: 20 },
      { $typeName: "mavtt.v1.FogPoint" as const, x: 30, y: 40 },
    ],
  };
  latest().receive({
    case: "fogStrokeAdded",
    value: {
      $typeName: "mavtt.v1.FogStrokeAdded",
      sceneId: BigInt(1),
      stroke,
      requestId: reqId,
    },
  });
  expect(events.onFog).toHaveBeenLastCalledWith({
    filled: false,
    strokes: [{ id: "1", reveal: false, radius: 40, points: [{ x: 10, y: 20 }, { x: 30, y: 40 }] }],
  });

  room.resetFog(true);
  expect(events.onFog).toHaveBeenLastCalledWith({ filled: true, strokes: [] });

  room.undo();
  expect(events.onFog).toHaveBeenLastCalledWith({
    filled: false,
    strokes: [{ id: "1", reveal: false, radius: 40, points: [{ x: 10, y: 20 }, { x: 30, y: 40 }] }],
  });

  room.undo();
  expect(events.onFog).toHaveBeenLastCalledWith({ filled: false, strokes: [] });

  room.redo();
  expect(events.onFog).toHaveBeenLastCalledWith({
    filled: false,
    strokes: [{ id: "1", reveal: false, radius: 40, points: [{ x: 10, y: 20 }, { x: 30, y: 40 }] }],
  });

  room.redo();
  expect(events.onFog).toHaveBeenLastCalledWith({ filled: true, strokes: [] });
});
