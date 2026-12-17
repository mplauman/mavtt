import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { type Mock, afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  ClientMessageSchema,
  type Grid as ProtoGrid,
  type Player,
  type Scene,
  type ServerMessage,
  ProtocolVersion,
  ServerMessageSchema,
} from "../../gen/mavtt/v1/room_pb";

import { DEFAULT_GRID, type Matrix } from "../map/grid";
import { type RoomEvents, connectRoom, reconnectDelay, roomUrl, toHex } from "./room";

class FakeSocket {
  static all: FakeSocket[] = [];
  binaryType = "blob";
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  /** Names sent in `Join` messages, in order. */
  joins: string[] = [];
  /** Session ids sent in `Join` messages, in order. */
  sessions: Uint8Array[] = [];
  /** Ripples sent in `Ripple` messages, in order. */
  ripples: { x: number; y: number }[] = [];
  /** `SetGrid` messages, in order. */
  grids: { mapId: Uint8Array; grid?: ProtoGrid }[] = [];
  scenes: { mapId: Uint8Array; grid?: ProtoGrid; current: boolean }[] = [];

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
    } else if (message.body.case === "setGrid") {
      const { mapId, grid } = message.body.value;
      this.grids.push({ mapId, grid });
    } else if (message.body.case === "createScene") {
      const { mapId, grid, current } = message.body.value;
      this.scenes.push({ mapId, grid, current });
    }
  }

  receive(body: ServerMessage["body"]) {
    const bytes = toBinary(ServerMessageSchema, create(ServerMessageSchema, { body }));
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
const scene = (id: Uint8Array, grid?: ProtoGrid): Scene => ({
  $typeName: "mavtt.v1.Scene",
  id: BigInt(1),
  map: { $typeName: "mavtt.v1.MapRef", id },
  grid,
});
const player = (id: bigint, name: string): Player => ({ $typeName: "mavtt.v1.Player", id, name });
const snapshot = (id?: Uint8Array, players: Player[] = []): ServerMessage["body"] => ({
  case: "snapshot",
  value: { $typeName: "mavtt.v1.Snapshot", scene: id && scene(id), players },
});
const sceneChanged = (id: Uint8Array, grid?: ProtoGrid): ServerMessage["body"] => ({
  case: "sceneChanged",
  value: { $typeName: "mavtt.v1.SceneChanged", scene: scene(id, grid) },
});
const gridChanged = (mapId: Uint8Array, grid: ProtoGrid): ServerMessage["body"] => ({
  case: "gridChanged",
  value: { $typeName: "mavtt.v1.GridChanged", mapId, grid },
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

let events: { [K in keyof RoomEvents]: Mock<RoomEvents[K]> };

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.useFakeTimers();
  events = {
    onMap: vi.fn<RoomEvents["onMap"]>(),
    onGrid: vi.fn<RoomEvents["onGrid"]>(),
    onPlayers: vi.fn<RoomEvents["onPlayers"]>(),
    onRipple: vi.fn<RoomEvents["onRipple"]>(),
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
  latest().receive(sceneChanged(ID));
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

test("applies playerJoined and playerLeft updates", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot(undefined, [player(BigInt(1), "Vex")]));

  latest().receive(playerJoined(player(BigInt(2), "Grog")));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog" },
  ]);

  // Re-joining with the same id updates the name in place instead of duplicating.
  latest().receive(playerJoined(player(BigInt(2), "Grog Strongjaw")));
  expect(events.onPlayers).toHaveBeenLastCalledWith([
    { id: "1", name: "Vex" },
    { id: "2", name: "Grog Strongjaw" },
  ]);

  latest().receive(playerLeft(BigInt(1)));
  expect(events.onPlayers).toHaveBeenLastCalledWith([{ id: "2", name: "Grog Strongjaw" }]);

  // Leaving an unknown id is a no-op.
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
  room.join("Pike"); // while disconnected: nothing to send it on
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
  latest().drop(); // attempt 0: at most 500 ms
  vi.advanceTimersByTime(500);
  latest().drop(); // attempt 1: at most 1000 ms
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

test("roomUrl uses wss on https pages", () => {
  expect(roomUrl({ protocol: "https:", host: "vtt.example" } as Location)).toBe(
    "wss://vtt.example/api/ws",
  );
  expect(roomUrl({ protocol: "http:", host: "localhost:8080" } as Location)).toBe(
    "ws://localhost:8080/api/ws",
  );
});

test("toHex pads every byte", () => {
  expect(toHex(new Uint8Array([0, 1, 0xff]))).toBe("0001ff");
});

test("reports each scene's grid, or none without a scene", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());
  latest().receive(snapshot());
  expect(events.onGrid).toHaveBeenLastCalledWith(null);

  latest().receive(sceneChanged(ID, protoGrid(SQUARES, true)));
  expect(events.onGrid).toHaveBeenLastCalledWith({ transform: SQUARES, show: true, distance: 5, unit: "ft" });

  // A scene without a grid, or with a malformed one, gets the default.
  latest().receive(sceneChanged(OTHER_ID));
  expect(events.onGrid).toHaveBeenLastCalledWith(DEFAULT_GRID);
  latest().receive(sceneChanged(ID, protoGrid([1, 2], true)));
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
  // No map, so no grid to set.
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" });
  expect(latest().grids).toEqual([]);

  latest().receive(sceneChanged(ID));
  room.setGrid({ transform: SQUARES, show: true, distance: 5, unit: "ft" });

  expect(latest().grids).toEqual([{ mapId: ID, grid: protoGrid(SQUARES, true) }]);
});

test("creates scenes for uploaded maps once greeted", () => {
  const room = connectRoom("ws://x/api/ws", events);
  room.createScene(ID, { transform: SQUARES, show: true, distance: 5, unit: "ft" }, true);
  latest().receive(hello());
  latest().receive(snapshot());

  room.createScene(OTHER_ID, { transform: SQUARES, show: false, distance: 10, unit: "leagues" }, false);
  room.createScene(ID, null, true);

  expect(latest().scenes).toEqual([
    { mapId: OTHER_ID, grid: { ...protoGrid(SQUARES, false), distance: 10, unit: "leagues" }, current: false },
    { mapId: ID, grid: undefined, current: true },
  ]);
});

test("reports a grid's scale as sent", () => {
  connectRoom("ws://x/api/ws", events);
  latest().receive(hello());

  latest().receive(snapshot());
  latest().receive(sceneChanged(ID, { ...protoGrid(SQUARES, true), distance: 10, unit: "leagues" }));

  expect(events.onGrid).toHaveBeenLastCalledWith({ transform: SQUARES, show: true, distance: 10, unit: "leagues" });
});
