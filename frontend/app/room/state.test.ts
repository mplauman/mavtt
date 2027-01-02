import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FakeSocket, makeRoomEvents, serverMessage } from "@/test/room-socket";
import {
  BorderAssetSchema,
  ClientMessageSchema,
  FogStrokeSchema,
  PlacedTokenSchema,
  ProtocolVersion,
  SceneSchema,
  type ServerMessage,
  TokenSchema,
  VariantSchema,
} from "../../gen/mavtt/v1/room_pb";
import { applyServerMessage, createInitialState, replayOutcome } from "./state";
import {
  ACTIVITY_WINDOW_MS,
  IDLE_CLOSE_CODE,
  KEEPALIVE_INTERVAL_MS,
  createTransport,
} from "./transport";
import { EMPTY, record, recordFogStroke, undo } from "./undo";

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

beforeEach(() => {
  FakeSocket.reset();
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(() => {
  vi.useRealTimers();
});

test("transport deduplicates by seq, resets lastSeq on snapshot, and passes seq 0", () => {
  const onGreeted = vi.fn();
  const onMessage = vi.fn<(message: ServerMessage) => void>();
  const onStatus = vi.fn();
  const onIncompatible = vi.fn();

  const transport = createTransport("ws://example/ws", { onGreeted, onMessage, onStatus, onIncompatible });
  const first = FakeSocket.all[0];
  expect(onStatus).toHaveBeenCalledWith("connecting");

  first.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
  expect(onGreeted).toHaveBeenCalledTimes(1);

  first.receive({ case: "snapshot", value: { players: [], scenes: [], currentScene: BigInt(0), tokens: [], maps: [] } }, BigInt(10));
  first.receive({ case: "ripple", value: { x: 1, y: 2 } }, BigInt(10));
  first.receive({ case: "ripple", value: { x: 3, y: 4 } }, BigInt(9));
  first.receive({ case: "ripple", value: { x: 5, y: 6 } }, BigInt(11));
  first.receive({ case: "ripple", value: { x: 7, y: 8 } }, BigInt(0));
  expect(onMessage).toHaveBeenCalledTimes(3);

  // Drop and reconnect: a new snapshot resets lastSeq down to 2.
  first.onclose?.();
  expect(onStatus).toHaveBeenCalledWith("reconnecting");
  vi.runOnlyPendingTimers();
  const second = FakeSocket.all[1];
  second.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
  second.receive({ case: "snapshot", value: { players: [], scenes: [], currentScene: BigInt(0), tokens: [], maps: [] } }, BigInt(2));
  second.receive({ case: "ripple", value: { x: 9, y: 9 } }, BigInt(3));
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

  const socket = FakeSocket.all[0];
  socket.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT + 1 } });

  expect(socket.closed).toBe(true);
  expect(onGreeted).not.toHaveBeenCalled();
  expect(onIncompatible).toHaveBeenCalledWith(ProtocolVersion.CURRENT + 1);
});

test("applyServerMessage suppresses server moves for held tokens", () => {
  const state = createInitialState();
  const events = makeRoomEvents();
  state.scenes = [sceneWithPlaced()];
  state.currentScene = BigInt(1);
  state.held.set(BigInt(10), { x: 5, y: 6, hidden: false });

  applyServerMessage(
    state,
    serverMessage({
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
  const events = makeRoomEvents();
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
    serverMessage({ case: "tokenPlaced", value: { sceneId: BigInt(1), placed, requestId: BigInt(999) } }),
    events,
  );
  expect(state.history).toEqual(EMPTY);

  // Matching requestId in current scene records and consumes the requestId.
  applyServerMessage(
    state,
    serverMessage({ case: "tokenPlaced", value: { sceneId: BigInt(1), placed, requestId: BigInt(77) } }),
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
    serverMessage({ case: "fogStrokeAdded", value: { sceneId: BigInt(1), stroke, requestId: BigInt(88) } }),
    events,
  );
  expect(state.requests.has(BigInt(88))).toBe(false);
  expect(state.history.undo).toHaveLength(2);
});

test("replayOutcome applies optimistic state and sends undo/redo commands", () => {
  const state = createInitialState();
  const events = makeRoomEvents();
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

test("applyServerMessage handles snapshot borders, borderAdded, borderChanged, borderDeleted", () => {
  const state = createInitialState();
  const events = makeRoomEvents();
  const img = new Uint8Array(32).fill(0xaa);
  const mask = new Uint8Array(32).fill(0xbb);
  const src = new Uint8Array(32).fill(0xcc);
  const transform = [10, 0, 1, 0, 10, 2, 0, 0, 1];
  const sourceTransform = [20, 0, 3, 0, 20, 4, 0, 0, 1];

  const b1 = create(BorderAssetSchema, {
    id: BigInt(1),
    name: "Gold",
    imageId: img,
    maskImageId: mask,
    transform,
    sourceImageId: src,
    sourceTransform,
    maskMode: "flood",
  });
  const b2 = create(BorderAssetSchema, {
    id: BigInt(2),
    name: "Silver",
    imageId: img,
    maskImageId: mask,
    transform,
    sourceImageId: src,
    sourceTransform,
    maskMode: "circle",
  });

  applyServerMessage(
    state,
    serverMessage({
      case: "snapshot",
      value: { players: [], scenes: [], currentScene: BigInt(0), tokens: [], maps: [], borders: [b1] },
    }),
    events,
  );
  expect(events.onBorders).toHaveBeenLastCalledWith([
    {
      id: "1",
      name: "Gold",
      imageId: "aa".repeat(32),
      maskImageId: "bb".repeat(32),
      transform,
      sourceImageId: "cc".repeat(32),
      sourceTransform,
      maskMode: "flood",
    },
  ]);

  // Duplicate borderAdded is ignored.
  applyServerMessage(state, serverMessage({ case: "borderAdded", value: { border: b1 } }), events);
  expect(events.onBorders).toHaveBeenCalledTimes(1);

  applyServerMessage(state, serverMessage({ case: "borderAdded", value: { border: b2 } }), events);
  expect(events.onBorders).toHaveBeenCalledTimes(2);
  expect(events.onBorders).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: "1", name: "Gold", maskMode: "flood" }),
    expect.objectContaining({ id: "2", name: "Silver", maskMode: "circle" }),
  ]);

  const b2Updated = create(BorderAssetSchema, { ...b2, name: "Platinum", maskMode: "flood" });
  applyServerMessage(state, serverMessage({ case: "borderChanged", value: { border: b2Updated } }), events);
  expect(events.onBorders).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: "1", name: "Gold" }),
    expect.objectContaining({ id: "2", name: "Platinum", maskMode: "flood" }),
  ]);

  applyServerMessage(state, serverMessage({ case: "borderDeleted", value: { borderId: BigInt(1) } }), events);
  expect(events.onBorders).toHaveBeenLastCalledWith([expect.objectContaining({ id: "2", name: "Platinum" })]);
});

test("applyServerMessage populates variant border and source fields when present", () => {
  const state = createInitialState();
  const events = makeRoomEvents();
  const img = new Uint8Array(32).fill(0x11);
  const src = new Uint8Array(32).fill(0x22);
  const transform = [10, 0, 0, 0, 10, 0, 0, 0, 1];
  const sourceTransform = [20, 0, 5, 0, 20, 6, 0, 0, 1];

  const t = create(TokenSchema, {
    id: BigInt(42),
    name: "Knight",
    width: 1,
    height: 1,
    variants: [
      create(VariantSchema, {
        id: BigInt(7),
        imageId: img,
        transform,
        sourceImageId: src,
        sourceTransform,
        borderId: BigInt(9),
        framingEdited: true,
      }),
    ],
  });

  applyServerMessage(state, serverMessage({ case: "tokenAdded", value: { token: t } }), events);
  expect(events.onTokens).toHaveBeenLastCalledWith([
    {
      id: "42",
      name: "Knight",
      width: 1,
      height: 1,
      variants: [
        {
          id: "7",
          imageId: "11".repeat(32),
          transform,
          sourceImageId: "22".repeat(32),
          sourceTransform,
          borderId: "9",
          framingEdited: true,
        },
      ],
      collections: [],
    },
  ]);
});

test("transport sends keepalives only while visible and recently active", () => {
  let visibility: DocumentVisibilityState = "visible";
  const visibilitySpy = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);

  const transport = createTransport("ws://example/ws", {
    onGreeted: vi.fn(),
    onMessage: vi.fn(),
    onStatus: vi.fn(),
    onIncompatible: vi.fn(),
  });
  const socket = FakeSocket.latest();
  socket.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });

  // Visible + freshly opened: sends periodic keepalives within the activity window.
  vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
  expect(socket.keepalives).toBe(1);

  // Hidden tab suppresses keepalives even with recent local input.
  visibility = "hidden";
  window.dispatchEvent(new Event("pointerdown"));
  vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
  expect(socket.keepalives).toBe(1);

  // Becoming visible again within the activity window resumes keepalives.
  visibility = "visible";
  vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
  expect(socket.keepalives).toBe(2);

  // Going past the activity window stops keepalives until new input arrives.
  vi.advanceTimersByTime(ACTIVITY_WINDOW_MS);
  const countAtIdle = socket.keepalives;
  vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS * 2);
  expect(socket.keepalives).toBe(countAtIdle);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
  vi.advanceTimersByTime(KEEPALIVE_INTERVAL_MS);
  expect(socket.keepalives).toBe(countAtIdle + 1);

  transport.stop();
  visibilitySpy.mockRestore();
});

test("transport stops reconnecting and reports idle on close code 4000", () => {
  const onStatus = vi.fn();
  createTransport("ws://example/ws", {
    onGreeted: vi.fn(),
    onMessage: vi.fn(),
    onStatus,
    onIncompatible: vi.fn(),
  });

  const socket = FakeSocket.latest();
  socket.receive({ case: "hello", value: { protocolVersion: ProtocolVersion.CURRENT } });
  socket.drop(IDLE_CLOSE_CODE, "idle");

  expect(onStatus).toHaveBeenLastCalledWith("idle");
  expect(socket.closed).toBe(true);
  vi.runAllTimers();
  expect(FakeSocket.all).toHaveLength(1);
});
