import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";

import {
  ClientMessageSchema,
  type Grid as ProtoGrid,
  type PlacedToken,
  PlacedTokenSchema,
  type Player as ProtoPlayer,
  ProtocolVersion,
  type Scene,
  ServerMessageSchema,
  type Token,
} from "../../gen/mavtt/v1/room_pb";
import type { Point } from "../map/camera";
import { DEFAULT_GRID, type Grid, type Matrix, toMatrix } from "../map/grid";
import { EMPTY, type History, type Outcome, type Spot, record, redo, undo } from "./undo";

/** See docs/decisions/2026-12-12-websocket-protocol.md. */
export type RoomStatus = "connecting" | "connected" | "reconnecting";

/** Someone in the room. `id` tells apart players with the same name. */
export type Player = { id: string; name: string };

/** A scene the room holds, as the Asset Rail lists it. `mapId` is lowercase hex. */
export type SceneSummary = { id: string; name: string; mapId: string };

/**
 * A token in the asset library: `imageId` is lowercase hex, its footprint is
 * `width` × `height` squares, and `transform` takes footprint points to image
 * pixels.
 */
export type TokenSummary = {
  id: string;
  name: string;
  imageId: string;
  width: number;
  height: number;
  transform: Matrix;
};

/** A token placed on the current scene, the middle of its footprint at (`x`, `y`) in map pixels. */
export type Placed = { id: string; tokenId: string; x: number; y: number };

/**
 * A token to make for an uploaded image: its footprint in squares, and how the
 * image fits it (`transform`, from footprint points to image pixels).
 */
export type NewToken = { imageId: Uint8Array; name: string; width: number; height: number; transform: Matrix };

export type RoomEvents = {
  /** The active scene's map id (lowercase hex), or `null` if there is none. */
  onMap(id: string | null): void;
  /** The active scene's map's grid, or `null` if there is no scene. Follows `onMap`. */
  onGrid(grid: Grid | null): void;
  /**
   * Every scene, in the order they were made, and the current one's id, or
   * `null` if there is none.
   */
  onScenes(scenes: SceneSummary[], current: string | null): void;
  /** Every token, in the order they were made. */
  onTokens(tokens: TokenSummary[]): void;
  /** The tokens placed on the current scene, in the order they were placed. */
  onPlaced(placed: Placed[]): void;
  /** Everyone who has joined, in the order they joined. */
  onPlayers(players: Player[]): void;
  /** Whether this page has a change to undo, and one to redo. Starts with neither. */
  onHistory(canUndo: boolean, canRedo: boolean): void;
  /** Another player triggered a "look here" ripple at `point`. */
  onRipple(point: Point): void;
  onStatus(status: RoomStatus): void;
  /** The server speaks another protocol version; this page is out of date. */
  onIncompatible(serverVersion: number): void;
};

export type Room = {
  /** Joins the room as `name`, now and after every reconnect. */
  join(name: string): void;
  /** Broadcasts a "look here" ripple at `point`. */
  ripple(point: Point): void;
  /** Sets the grid of the map last reported by `onMap`, for everyone. */
  setGrid(grid: Grid): void;
  /**
   * Makes a scene named `name` for the uploaded map `mapId` (or reuses the
   * one it has) with `grid`, or the map's own grid if `null`, switching
   * everyone to it if `current`.
   */
  createScene(mapId: Uint8Array, grid: Grid | null, current: boolean, name: string): void;
  /** Switches everyone to scene `id`, as reported by `onScenes`. */
  showScene(id: string): void;
  /** Makes `token`, unless its image has a token already. */
  createToken(token: NewToken): void;
  /** Places token `tokenId` on the current scene, the middle of its footprint at `at` in map pixels. */
  placeToken(tokenId: string, at: Point): void;
  /**
   * Moves placed token `placedId` on the current scene so the middle of its
   * footprint is at `at` in map pixels, here at once and for everyone. Call
   * it as the token is dragged, with `done` on the last move: until then,
   * other moves of that token are ignored so it stays under the pointer.
   */
  moveToken(placedId: string, at: Point, done: boolean): void;
  /**
   * Takes back this page's latest token placement or move, for everyone,
   * unless someone else has moved that token since; then this page's older
   * changes can't be undone either. Changing scenes forgets every change.
   */
  undo(): void;
  /** Puts back the latest change undone, like `undo`. A new change forgets what could be redone. */
  redo(): void;
  /** Disconnects for good. */
  stop(): void;
};

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;

/**
 * How long to wait before reconnect attempt `attempt` (from 0): doubling from
 * half a second up to ten, randomised so clients don't all retry at once.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
  return ceiling / 2 + (random() * ceiling) / 2;
}

/** The room WebSocket's URL on the page's own origin. */
export function roomUrl(location: Location = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/api/ws`;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const toGrid = (grid: ProtoGrid | undefined): Grid =>
  grid
    ? { transform: toMatrix(grid.transform), show: grid.show, distance: grid.distance, unit: grid.unit }
    : DEFAULT_GRID;

const fromGrid = (grid: Grid) => ({
  transform: [...grid.transform],
  show: grid.show,
  distance: grid.distance,
  unit: grid.unit,
});

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

const toPlayer = (p: ProtoPlayer): Player => ({ id: String(p.id), name: p.name });

const toTokenSummary = (token: Token): TokenSummary => ({
  id: String(token.id),
  name: token.name,
  imageId: toHex(token.imageId),
  width: token.width,
  height: token.height,
  transform: toMatrix(token.transform),
});

const toPlaced = (placed: PlacedToken): Placed => ({
  id: String(placed.id),
  tokenId: String(placed.tokenId),
  x: placed.x,
  y: placed.y,
});

const toSummary = (scene: Scene): SceneSummary => ({
  id: String(scene.id),
  name: scene.name,
  mapId: scene.map ? toHex(scene.map.id) : "",
});

function upsertPlayer(list: Player[], player: Player): Player[] {
  const index = list.findIndex((p) => p.id === player.id);
  if (index === -1) return [...list, player];
  return list.map((p, i) => (i === index ? player : p));
}

/**
 * Connects to the room and keeps reconnecting until stopped. Every connection
 * starts with a snapshot, so nothing missed while disconnected is lost.
 */
export function connectRoom(url: string, events: RoomEvents): Room {
  const sessionId = crypto.getRandomValues(new Uint8Array(16));
  let socket: WebSocket | null = null;
  // Whether `socket` has said hello in a protocol this page speaks.
  let greeted = false;
  let name: string | null = null;
  let currentPlayers: Player[] = [];
  // Every scene, as the server sent them, and the current one's id (0 for none).
  let scenes: Scene[] = [];
  let currentScene = BigInt(0);
  let tokens: Token[] = [];
  // The placed token this page is dragging, whose moves from the server wait until it is dropped.
  let held: bigint | null = null;
  // Where the held token was when its drag began.
  let dragStart: Point | null = null;
  // This page's own changes to the current scene, to undo and redo.
  let history: History = EMPTY;
  // The `request_id`s of this page's placements the server hasn't announced yet.
  const requests = new Set<bigint>();
  // The active scene's map id, as the server sent it.
  let currentMap: Uint8Array | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
  };

  const send = (message: MessageInitShape<typeof ClientMessageSchema>) => {
    if (!socket || !greeted) return;
    socket.send(toBinary(ClientMessageSchema, create(ClientMessageSchema, message)));
  };

  const sendJoin = () => {
    if (name !== null) send({ body: { case: "join", value: { name, sessionId } } });
  };

  const reportScenes = () => {
    events.onScenes(scenes.map(toSummary), currentScene ? String(currentScene) : null);
  };

  const reportTokens = () => events.onTokens(tokens.map(toTokenSummary));

  const current = () => scenes.find((s) => s.id === currentScene && s.map);

  const reportPlaced = () => events.onPlaced(current()?.placed.map(toPlaced) ?? []);

  const placedOf = (placedId: bigint) => current()?.placed.find((p) => p.id === placedId);

  // Where placed token `placedId` is on the current scene, or `null` if it isn't there.
  const spot = (placedId: bigint): Spot => {
    const placed = placedOf(placedId);
    return placed ? { x: placed.x, y: placed.y } : null;
  };

  const setHistory = (next: History) => {
    const before = [history.undo.length > 0, history.redo.length > 0];
    history = next;
    const after = [history.undo.length > 0, history.redo.length > 0];
    if (before[0] !== after[0] || before[1] !== after[1]) events.onHistory(after[0], after[1]);
  };

  // Undo and redo are for the scene they were made on.
  const enterScene = (sceneId: bigint) => {
    if (sceneId !== currentScene) setHistory(EMPTY);
    currentScene = sceneId;
  };

  // Moves placed token `placedId` on scene `sceneId`, reporting it if that scene is current.
  const movePlaced = (sceneId: bigint, placedId: bigint, x: number, y: number) => {
    scenes = scenes.map((s) =>
      s.id === sceneId ? { ...s, placed: s.placed.map((p) => (p.id === placedId ? { ...p, x, y } : p)) } : s,
    );
    if (sceneId === currentScene) reportPlaced();
  };

  // Adds `placed` to scene `sceneId` unless it is there already, reporting it if that scene is current.
  const addPlaced = (sceneId: bigint, placed: PlacedToken) => {
    scenes = scenes.map((s) =>
      s.id === sceneId && !s.placed.some((p) => p.id === placed.id) ? { ...s, placed: [...s.placed, placed] } : s,
    );
    if (sceneId === currentScene) reportPlaced();
  };

  // Takes placed token `placedId` off scene `sceneId`, reporting it if that scene is current.
  const removePlaced = (sceneId: bigint, placedId: bigint) => {
    scenes = scenes.map((s) => (s.id === sceneId ? { ...s, placed: s.placed.filter((p) => p.id !== placedId) } : s));
    if (sceneId === currentScene) reportPlaced();
  };

  const showCurrent = () => {
    const scene = current();
    currentMap = scene?.map?.id ?? null;
    events.onMap(currentMap ? toHex(currentMap) : null);
    events.onGrid(scene ? toGrid(scene.grid) : null);
    reportPlaced();
  };

  const open = () => {
    socket = new WebSocket(url);
    greeted = false;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const message = fromBinary(ServerMessageSchema, new Uint8Array(event.data));
      switch (message.body.case) {
        case "hello":
          if (message.body.value.protocolVersion !== ProtocolVersion.CURRENT) {
            stop();
            events.onIncompatible(message.body.value.protocolVersion);
            return;
          }
          greeted = true;
          sendJoin();
          break;
        case "snapshot":
          attempt = 0;
          currentPlayers = message.body.value.players.map(toPlayer);
          scenes = message.body.value.scenes;
          enterScene(message.body.value.currentScene);
          tokens = message.body.value.tokens;
          events.onStatus("connected");
          reportScenes();
          reportTokens();
          showCurrent();
          events.onPlayers(currentPlayers);
          break;
        case "sceneAdded": {
          const added = message.body.value.scene;
          if (added && !scenes.some((s) => s.id === added.id)) {
            scenes = [...scenes, added];
            reportScenes();
          }
          break;
        }
        case "tokenAdded": {
          const added = message.body.value.token;
          if (added && !tokens.some((t) => t.id === added.id)) {
            tokens = [...tokens, added];
            reportTokens();
          }
          break;
        }
        case "tokenPlaced": {
          const { sceneId, placed, requestId } = message.body.value;
          if (!placed) break;
          addPlaced(sceneId, placed);
          // This page's own placement, now that it has an id to undo it by.
          if (requests.delete(requestId) && sceneId === currentScene) {
            setHistory(
              record(history, {
                placedId: String(placed.id),
                tokenId: String(placed.tokenId),
                before: null,
                after: { x: placed.x, y: placed.y },
              }),
            );
          }
          break;
        }
        case "tokenRemoved": {
          const { sceneId, placedId } = message.body.value;
          removePlaced(sceneId, placedId);
          break;
        }
        case "tokenMoved": {
          const { sceneId, placedId, x, y } = message.body.value;
          // The server's order wins once the drag here ends: the last move
          // sent then comes back after any it overtook.
          if (placedId !== held) movePlaced(sceneId, placedId, x, y);
          break;
        }
        case "sceneChanged":
          enterScene(message.body.value.sceneId);
          reportScenes();
          showCurrent();
          break;
        case "gridChanged": {
          const { mapId, grid } = message.body.value;
          scenes = scenes.map((s) => (s.map && sameBytes(s.map.id, mapId) ? { ...s, grid } : s));
          if (currentMap && sameBytes(mapId, currentMap)) {
            events.onGrid(toGrid(grid));
          }
          break;
        }
        case "playerJoined":
          if (message.body.value.player) {
            currentPlayers = upsertPlayer(currentPlayers, toPlayer(message.body.value.player));
            events.onPlayers(currentPlayers);
          }
          break;
        case "playerLeft": {
          const leftId = String(message.body.value.id);
          const next = currentPlayers.filter((p) => p.id !== leftId);
          if (next.length !== currentPlayers.length) {
            currentPlayers = next;
            events.onPlayers(currentPlayers);
          }
          break;
        }
        case "ripple":
          events.onRipple({ x: message.body.value.x, y: message.body.value.y });
          break;
      }
    };
    socket.onclose = () => {
      if (stopped) return;
      greeted = false;
      events.onStatus("reconnecting");
      retry = setTimeout(open, reconnectDelay(attempt));
      attempt += 1;
    };
  };

  // Makes a change from undo or redo, here at once and for everyone.
  const replay = ({ history: next, change }: Outcome) => {
    setHistory(next);
    if (!change || !currentScene) return;
    const sceneId = currentScene;
    const placedId = BigInt(change.placedId);
    const { from, to } = change;
    if (!to) {
      removePlaced(sceneId, placedId);
      send({ body: { case: "removeToken", value: { sceneId, placedId } } });
    } else if (!from) {
      // Back with the id it had, so older steps naming it still work.
      const tokenId = BigInt(change.tokenId);
      addPlaced(sceneId, create(PlacedTokenSchema, { id: placedId, tokenId, x: to.x, y: to.y }));
      send({ body: { case: "placeToken", value: { sceneId, tokenId, x: to.x, y: to.y, restoreId: placedId } } });
    } else {
      movePlaced(sceneId, placedId, to.x, to.y);
      send({ body: { case: "moveToken", value: { sceneId, placedId, x: to.x, y: to.y } } });
    }
  };

  const spotOf = (placedId: string) => spot(BigInt(placedId));

  // A random, non-zero id for a placement request, unlikely to match another page's.
  const requestId = (): bigint => crypto.getRandomValues(new BigUint64Array(1))[0] || BigInt(1);

  events.onStatus("connecting");
  open();
  return {
    join: (newName) => {
      name = newName;
      sendJoin();
    },
    ripple: (point) => send({ body: { case: "ripple", value: point } }),
    setGrid: (grid) => {
      if (!currentMap) return;
      send({
        body: {
          case: "setGrid",
          value: { mapId: currentMap, grid: fromGrid(grid) },
        },
      });
    },
    createScene: (mapId, grid, current, sceneName) =>
      send({
        body: {
          case: "createScene",
          value: {
            mapId,
            grid: grid ? fromGrid(grid) : undefined,
            current,
            name: sceneName,
          },
        },
      }),
    createToken: (token) =>
      send({ body: { case: "createToken", value: { ...token, transform: [...token.transform] } } }),
    placeToken: (tokenId, at) => {
      if (!currentScene) return;
      const request = requestId();
      requests.add(request);
      send({
        body: {
          case: "placeToken",
          value: { sceneId: currentScene, tokenId: BigInt(tokenId), x: at.x, y: at.y, requestId: request },
        },
      });
    },
    moveToken: (placedId, at, done) => {
      if (!currentScene) return;
      const id = BigInt(placedId);
      if (held !== id) dragStart = spot(id);
      held = done ? null : id;
      const tokenId = placedOf(id)?.tokenId;
      movePlaced(currentScene, id, at.x, at.y);
      if (done && dragStart && tokenId !== undefined) {
        setHistory(record(history, { placedId, tokenId: String(tokenId), before: dragStart, after: at }));
      }
      if (done) dragStart = null;
      send({ body: { case: "moveToken", value: { sceneId: currentScene, placedId: id, x: at.x, y: at.y } } });
    },
    // Not while a token is held: its drag isn't a step yet.
    undo: () => {
      if (held === null) replay(undo(history, spotOf));
    },
    redo: () => {
      if (held === null) replay(redo(history, spotOf));
    },
    showScene: (id) => send({ body: { case: "setCurrentScene", value: { sceneId: BigInt(id) } } }),
    stop,
  };
}
