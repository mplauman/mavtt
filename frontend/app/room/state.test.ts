import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  ClientMessageSchema,
  FogStrokeSchema,
  PlacedTokenSchema,
  ProtocolVersion,
  SceneSchema,
  type ServerMessage,
  ServerMessageSchema,
} from "../../gen/mavtt/v1/room_pb";
import { applyServerMessage, createInitialState, replayOutcome } from "./state";
import { createTransport } from "./transport";
import type { RoomEvents } from "./types";
import { EMPTY, record, recordFogStroke, undo } from "./undo";

const makeEvents = (): RoomEvents => ({
  onMap: vi.fn<RoomEvents["onMap"]>(),
  onGrid: vi.fn<RoomEvents["onGrid"]>(),
  onScenes: vi.fn<RoomEvents["onScenes"]>(),
  onMaps: vi.fn<RoomEvents["onMaps"]>(),
  onTokens: vi.fn<RoomEvents["onTokens"]>(),
  onPlaced: vi.fn<RoomEvents["onPlaced"]>(),
  onFog: vi.fn<RoomEvents["onFog"]>(),
  onPlayers: vi.fn<RoomEvents["onPlayers"]>(),
  onHistory: vi.fn<RoomEvents["onHistory"]>(),
  onRipple: vi.fn<RoomEvents["onRipple"]>(),
  onPull: vi.fn<RoomEvents["onPull"]>(),
  onStatus: vi.fn<RoomEvents["onStatus"]>(),
  onIncompatible: vi.fn<RoomEvents["onIncompatible"]>(),
});

const sceneWithPlaced = (id = BigInt(1)) =>
  create(SceneSchema, {
    id,
    name: "Arena",
    map: { id: new Uint8Array(32).fill(0x11) },
    placed: [
      create(PlacedTokenSchema, {
        id: BigInt(10),
        tokenId: BigInt(2),
        variantId: BigInt(3),
        x: 5,
        y: 6,
        hidden: false,
      }),
      create(PlacedTokenSchema, {
        id: BigInt(11),
        tokenId: BigInt(2),
        variantId: BigInt(3),
        x: 1,
        y: 2,
        hidden: false,
      }),
    ],
  });

type ServerBody = MessageInitShape<typeof ServerMessageSchema>["body"];

const msg = (body: ServerBody, seq = BigInt(0)) => create(ServerMessageSchema, { body, seq });

class FakeWebSocket {
  static all: FakeWebSocket[] = [];
  binaryType = "blob";
  onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;

  constructor(readonly url: string) {
    FakeWebSocket.all.push(this);
  }

  close() {
    this.closed = true;
  }

  send() {}

  emit(body: ServerBody, seq = BigInt(0)) {
    const bytes = toBinary(ServerMessageSchema, msg(body, seq));
    this.onmessage?.({ data: bytes.slice().buffer });
  }
}

beforeEach(() => {
  FakeWebSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("transport deduplicates by seq, resets lastSeq on snapshot, and passes seq 0", () => {
  const onGreeted = vi.fn();
  const onMessage = vi.fn<(message: ServerMessage) => void>();
  const onStatus = vi.fn();
  const onIncompatible = vi.fn();

  const transport = createTransport("ws://example/ws", { onGreeted, onMessage, onStatus, onIncompatible });
  const first = FakeWebSocket.all[0];
  expect(onStatus).toHaveBeenCalledWith("connecting");

  first.emit({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
  expect(onGreeted).toHaveBeenCalledTimes(1);

  first.emit({ case: "snapshot", value: { players: [], scenes: [], currentScene: BigInt(0), tokens: [], maps: [] } }, BigInt(10));
  first.emit({ case: "ripple", value: { x: 1, y: 2 } }, BigInt(10));
  first.emit({ case: "ripple", value: { x: 3, y: 4 } }, BigInt(9));
  first.emit({ case: "ripple", value: { x: 5, y: 6 } }, BigInt(11));
  first.emit({ case: "ripple", value: { x: 7, y: 8 } }, BigInt(0));
  expect(onMessage).toHaveBeenCalledTimes(3);

  // Drop and reconnect: a new snapshot resets lastSeq down to 2.
  first.onclose?.();
  expect(onStatus).toHaveBeenCalledWith("reconnecting");
  vi.runOnlyPendingTimers();
  const second = FakeWebSocket.all[1];
  second.emit({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
  second.emit({ case: "snapshot", value: { players: [], scenes: [], currentScene: BigInt(0), tokens: [], maps: [] } }, BigInt(2));
  second.emit({ case: "ripple", value: { x: 9, y: 9 } }, BigInt(3));
  expect(onMessage).toHaveBeenCalledTimes(5);

  transport.stop();
  expect(second.closed).toBe(true);
});

test("transport stops and reports incompatible protocol version", () => {
  const onGreeted = vi.fn();
  const onIncompatible = vi.fn();
  createTransport("ws://example/ws", {
    onGreeted,
    onMessage: vi.fn(),
    onStatus: vi.fn(),
    onIncompatible,
  });

  const socket = FakeWebSocket.all[0];
  socket.emit({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT + 1 } });

  expect(socket.closed).toBe(true);
  expect(onGreeted).not.toHaveBeenCalled();
  expect(onIncompatible).toHaveBeenCalledWith(ProtocolVersion.CURRENT + 1);
});

test("applyServerMessage suppresses server moves for held tokens", () => {
  const state = createInitialState();
  const events = makeEvents();
  state.scenes = [sceneWithPlaced()];
  state.currentScene = BigInt(1);
  state.held.set(BigInt(10), { x: 5, y: 6, hidden: false });

  applyServerMessage(
    state,
    msg({
      case: "tokensMoved",
      value: {
        sceneId: BigInt(1),
        moves: [
          { placedId: BigInt(10), x: 99, y: 99 },
          { placedId: BigInt(11), x: 20, y: 30 },
        ],
      },
    }),
    events,
  );

  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "10", tokenId: "2", variantId: "3", x: 5, y: 6, hidden: false },
    { id: "11", tokenId: "2", variantId: "3", x: 20, y: 30, hidden: false },
  ]);
});

test("applyServerMessage tracks undo history only for matching requestId in current scene", () => {
  const state = createInitialState();
  const events = makeEvents();
  state.scenes = [sceneWithPlaced(BigInt(1)), sceneWithPlaced(BigInt(2))];
  state.currentScene = BigInt(1);
  state.requests.add(BigInt(77));
  state.requests.add(BigInt(88));

  const placed = create(PlacedTokenSchema, {
    id: BigInt(50),
    tokenId: BigInt(2),
    variantId: BigInt(3),
    x: 12,
    y: 14,
    hidden: false,
  });

  // Unknown requestId does not record history.
  applyServerMessage(
    state,
    msg({ case: "tokenPlaced", value: { sceneId: BigInt(1), placed, requestId: BigInt(999) } }),
    events,
  );
  expect(state.history).toEqual(EMPTY);

  // Matching requestId in current scene records and consumes the requestId.
  applyServerMessage(
    state,
    msg({ case: "tokenPlaced", value: { sceneId: BigInt(1), placed, requestId: BigInt(77) } }),
    events,
  );
  expect(state.requests.has(BigInt(77))).toBe(false);
  expect(state.history.undo).toHaveLength(1);
  expect(events.onHistory).toHaveBeenLastCalledWith(true, false);

  // Matching requestId for fogStrokeAdded records fog undo history.
  const stroke = create(FogStrokeSchema, {
    id: BigInt(60),
    reveal: true,
    radius: 24,
    points: [{ x: 1, y: 2 }],
  });
  applyServerMessage(
    state,
    msg({ case: "fogStrokeAdded", value: { sceneId: BigInt(1), stroke, requestId: BigInt(88) } }),
    events,
  );
  expect(state.requests.has(BigInt(88))).toBe(false);
  expect(state.history.undo).toHaveLength(2);
});

test("replayOutcome applies optimistic state and sends undo/redo commands", () => {
  const state = createInitialState();
  const events = makeEvents();
  state.scenes = [sceneWithPlaced()];
  state.currentScene = BigInt(1);

  const sent: string[] = [];
  const send = vi.fn((message: Parameters<typeof create<typeof ClientMessageSchema>>[1]) => {
    const encoded = toBinary(ClientMessageSchema, create(ClientMessageSchema, message));
    const decoded = fromBinary(ClientMessageSchema, encoded);
    sent.push(decoded.body.case ?? "");
  });

  const history = record(EMPTY, [
    { placedId: "10", tokenId: "2", variantId: "3", before: { x: 0, y: 0, hidden: false }, after: { x: 5, y: 6, hidden: false } },
  ]);
  const outcome = undo(history, (id) => (id === "10" ? { x: 5, y: 6, hidden: false } : null));
  replayOutcome(state, outcome, events, send);

  expect(sent).toEqual(["moveTokens"]);
  expect(events.onPlaced).toHaveBeenLastCalledWith([
    { id: "10", tokenId: "2", variantId: "3", x: 0, y: 0, hidden: false },
    { id: "11", tokenId: "2", variantId: "3", x: 1, y: 2, hidden: false },
  ]);

  const stroke = { id: "60", reveal: true, radius: 24, points: [{ x: 1, y: 2 }] };
  state.scenes[0].fogStrokes = [create(FogStrokeSchema, { ...stroke, id: BigInt(60) })];
  const fogHistory = recordFogStroke(EMPTY, stroke);
  const fogOutcome = undo(
    fogHistory,
    () => null,
    () => ({ filled: false, strokes: [stroke] }),
  );
  replayOutcome(state, fogOutcome, events, send);

  expect(sent).toEqual(["moveTokens", "removeFogStroke"]);
  expect(events.onFog).toHaveBeenLastCalledWith({ filled: false, strokes: [] });
});
