import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";

import {
  ClientMessageSchema,
  type FogStroke as ProtoFogStroke,
  FogStrokeSchema,
  type Grid as ProtoGrid,
  type MapAsset,
  type PlacedToken,
  PlacedTokenSchema,
  type Player as ProtoPlayer,
  ProtocolVersion,
  type Scene,
  ServerMessageSchema,
  type Token,
} from "../../gen/mavtt/v1/room_pb";
import type { Camera, Point } from "../map/camera";
import { EMPTY_FOG, type FogPoint, type FogState, type FogStroke, sameFogState } from "../map/fog";
import { DEFAULT_GRID, type Grid, type Matrix, toMatrix } from "../map/grid";
import {
  type Change,
  EMPTY,
  type FogChange,
  type History,
  type Outcome,
  type Spot,
  record,
  recordFogReset,
  recordFogStroke,
  redo,
  undo,
} from "./undo";

export type RoomStatus = "connecting" | "connected" | "reconnecting";

export type Player = { id: string; name: string };

export type SceneSummary = { id: string; name: string; mapId: string; gridOverride?: boolean; collections: string[] };

export type MapSummary = { id: string; name: string; grid: Grid; collections: string[] };

export type VariantSummary = { id: string; imageId: string; transform: Matrix };

export type TokenSummary = {
  id: string;
  name: string;
  width: number;
  height: number;
  variants: VariantSummary[];
  collections: string[];
};

export type Placed = { id: string; tokenId: string; variantId: string; x: number; y: number; hidden: boolean };

export type NewToken = {
  imageId: Uint8Array;
  name: string;
  estimatedName?: string;
  width: number;
  height: number;
  transform: Matrix;
  collections?: string[];
};

export type NewVariant = { imageId: Uint8Array; transform: Matrix };

export type TokenMove = { placedId: string; at: Point };

export type TokenFit = { width: number; height: number; fits: { variantId: string; transform: Matrix }[] };

export type TokenUsage = { placements: number; scenes: number };

export type RoomEvents = {
  onMap(id: string | null): void;
  onGrid(grid: Grid | null): void;
  onScenes(scenes: SceneSummary[], current: string | null): void;
  onMaps(maps: MapSummary[]): void;
  onTokens(tokens: TokenSummary[]): void;
  onPlaced(placed: Placed[]): void;
  onFog(fog: FogState): void;
  onPlayers(players: Player[]): void;
  onHistory(canUndo: boolean, canRedo: boolean): void;
  onRipple(point: Point): void;
  onPull(target: Camera): void;
  onStatus(status: RoomStatus): void;
  onIncompatible(serverVersion: number): void;
};

export type Room = {
  join(name: string): void;
  ripple(point: Point): void;
  pull(target: Camera, targetPlayerId?: string): void;
  setGrid(grid: Grid | null, sceneId?: string): void;
  sceneGrid(sceneId: string): Grid | null;
  createScene(mapId: Uint8Array, grid: Grid | null, current: boolean, name: string): void;
  sceneFromMap(mapId: string): void;
  setMapGrid(mapId: string, grid: Grid): void;
  deleteMap(mapId: string): void;
  showScene(id: string): void;
  createToken(token: NewToken): void;
  sizeToken(tokenId: string, fit: TokenFit): void;
  renameToken(tokenId: string, name: string): void;
  setTokenCollections(tokenIds: string[], collections: string[]): void;
  setSceneCollections(sceneId: string, collections: string[]): void;
  setMapCollections(mapId: string, collections: string[]): void;
  addVariants(tokenId: string, variants: NewVariant[]): void;
  removeVariant(tokenId: string, variantId: string): void;
  tokenUsage(tokenId: string, variantId?: string): TokenUsage;
  deleteToken(tokenId: string): void;
  deleteScene(sceneId: string): void;
  placeToken(tokenId: string, at: Point): void;
  moveTokens(moves: TokenMove[], done: boolean): void;
  removeTokens(placedIds: string[]): void;
  setTokensHidden(placedIds: string[], hidden: boolean): void;
  addFogStroke(stroke: { reveal: boolean; radius: number; points: FogPoint[] }): void;
  resetFog(filled: boolean): void;
  undo(): void;
  redo(): void;
  stop(): void;
};

const FIRST_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** attempt);
  return ceiling / 2 + (random() * ceiling) / 2;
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

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

const toPlayer = (p: ProtoPlayer): Player => ({ id: String(p.id), name: p.name });

const toTokenSummary = (token: Token): TokenSummary => ({
  id: String(token.id),
  name: token.name,
  width: token.width,
  height: token.height,
  variants: token.variants.map((v) => ({ id: String(v.id), imageId: toHex(v.imageId), transform: toMatrix(v.transform) })),
  collections: [...token.collections],
});

const toPlaced = (placed: PlacedToken): Placed => ({
  id: String(placed.id),
  tokenId: String(placed.tokenId),
  variantId: String(placed.variantId),
  x: placed.x,
  y: placed.y,
  hidden: placed.hidden,
});

const toFogStroke = (stroke: ProtoFogStroke): FogStroke => ({
  id: String(stroke.id),
  reveal: stroke.reveal,
  radius: stroke.radius,
  points: stroke.points.map((p) => ({ x: p.x, y: p.y })),
});

const fromFogStroke = (stroke: FogStroke) =>
  create(FogStrokeSchema, {
    id: BigInt(stroke.id),
    reveal: stroke.reveal,
    radius: stroke.radius,
    points: stroke.points.map((p) => ({ x: p.x, y: p.y })),
  });

const toFog = (scene: Scene): FogState => ({
  filled: scene.fogFilled,
  strokes: scene.fogStrokes.map(toFogStroke),
});

const toSummary = (scene: Scene): SceneSummary => ({
  id: String(scene.id),
  name: scene.name,
  mapId: scene.map ? toHex(scene.map.id) : "",
  gridOverride: scene.gridOverride,
  collections: [...scene.collections],
});

const toMapSummary = (map: MapAsset): MapSummary => ({
  id: toHex(map.id),
  name: map.name,
  grid: toGrid(map.grid),
  collections: [...map.collections],
});

const byName = (a: MapAsset, b: MapAsset) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || toHex(a.id).localeCompare(toHex(b.id));

function upsertPlayer(list: Player[], player: Player): Player[] {
  const index = list.findIndex((p) => p.id === player.id);
  if (index === -1) return [...list, player];
  return list.map((p, i) => (i === index ? player : p));
}

export function connectRoom(url: string, events: RoomEvents, random: () => number = Math.random): Room {
  const sessionId = crypto.getRandomValues(new Uint8Array(16));
  let socket: WebSocket | null = null;
  let greeted = false;
  let name: string | null = null;
  let currentPlayers: Player[] = [];
  let scenes: Scene[] = [];
  let currentScene = BigInt(0);
  let tokens: Token[] = [];
  let maps: MapAsset[] = [];
  const held = new Map<bigint, Spot>();
  let history: History = EMPTY;
  const requests = new Set<bigint>();
  let currentMap: Uint8Array | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;
  let lastSeq = BigInt(0);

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

  const reportMaps = () => events.onMaps(maps.map(toMapSummary));

  const mapOf = (mapId: string) => maps.find((m) => toHex(m.id) === mapId);

  const current = () => scenes.find((s) => s.id === currentScene && s.map);

  const reportPlaced = () => events.onPlaced(current()?.placed.map(toPlaced) ?? []);

  const reportFog = () => {
    const scene = current();
    events.onFog?.(scene ? toFog(scene) : EMPTY_FOG);
  };

  const placedOf = (placedId: bigint) => current()?.placed.find((p) => p.id === placedId);

  const fogOf = (): FogState => {
    const scene = current();
    return scene ? toFog(scene) : EMPTY_FOG;
  };

  const spot = (placedId: bigint): Spot => {
    const placed = placedOf(placedId);
    return placed ? { x: placed.x, y: placed.y, hidden: placed.hidden } : null;
  };

  const setHistory = (next: History) => {
    const before = [history.undo.length > 0, history.redo.length > 0];
    history = next;
    const after = [history.undo.length > 0, history.redo.length > 0];
    if (before[0] !== after[0] || before[1] !== after[1]) events.onHistory(after[0], after[1]);
  };

  const enterScene = (sceneId: bigint) => {
    if (sceneId !== currentScene) setHistory(EMPTY);
    currentScene = sceneId;
  };

  const movePlaced = (sceneId: bigint, moves: { placedId: bigint; x: number; y: number }[]) => {
    const to = new Map(moves.map((m) => [m.placedId, m]));
    scenes = scenes.map((s) =>
      s.id === sceneId
        ? {
            ...s,
            placed: s.placed.map((p) => {
              const m = to.get(p.id);
              return m ? { ...p, x: m.x, y: m.y } : p;
            }),
          }
        : s,
    );
    if (sceneId === currentScene) reportPlaced();
  };

  const sendMoves = (moves: { placedId: bigint; x: number; y: number }[]) => {
    if (!currentScene || moves.length === 0) return;
    movePlaced(currentScene, moves);
    send({ body: { case: "moveTokens", value: { sceneId: currentScene, moves } } });
  };

  const setHiddenPlaced = (sceneId: bigint, placedIds: bigint[], hidden: boolean) => {
    const ids = new Set(placedIds);
    scenes = scenes.map((s) =>
      s.id === sceneId
        ? { ...s, placed: s.placed.map((p) => (ids.has(p.id) ? { ...p, hidden } : p)) }
        : s,
    );
    if (sceneId === currentScene) reportPlaced();
  };

  const sendSetHidden = (placedIds: bigint[], hidden: boolean) => {
    if (!currentScene || placedIds.length === 0) return;
    setHiddenPlaced(currentScene, placedIds, hidden);
    send({ body: { case: "setTokensHidden", value: { sceneId: currentScene, placedIds, hidden } } });
  };

  const addPlaced = (sceneId: bigint, placed: PlacedToken) => {
    scenes = scenes.map((s) =>
      s.id === sceneId && !s.placed.some((p) => p.id === placed.id) ? { ...s, placed: [...s.placed, placed] } : s,
    );
    if (sceneId === currentScene) reportPlaced();
  };

  const removePlaced = (sceneId: bigint, placedId: bigint) => {
    scenes = scenes.map((s) => (s.id === sceneId ? { ...s, placed: s.placed.filter((p) => p.id !== placedId) } : s));
    if (sceneId === currentScene) reportPlaced();
  };

  const addFogStrokeToScene = (sceneId: bigint, stroke: ProtoFogStroke) => {
    scenes = scenes.map((s) =>
      s.id === sceneId && !s.fogStrokes.some((st) => st.id === stroke.id)
        ? { ...s, fogStrokes: [...s.fogStrokes, stroke] }
        : s,
    );
    if (sceneId === currentScene) reportFog();
  };

  const removeFogStrokeFromScene = (sceneId: bigint, strokeId: bigint) => {
    scenes = scenes.map((s) =>
      s.id === sceneId ? { ...s, fogStrokes: s.fogStrokes.filter((st) => st.id !== strokeId) } : s,
    );
    if (sceneId === currentScene) reportFog();
  };

  const setSceneFog = (sceneId: bigint, fogFilled: boolean, fogStrokes: ProtoFogStroke[]) => {
    scenes = scenes.map((s) => (s.id === sceneId ? { ...s, fogFilled, fogStrokes } : s));
    if (sceneId === currentScene) reportFog();
  };

  const showCurrent = () => {
    const scene = current();
    currentMap = scene?.map?.id ?? null;
    events.onMap(currentMap ? toHex(currentMap) : null);
    events.onGrid(scene ? toGrid(scene.grid) : null);
    reportPlaced();
    reportFog();
  };

  const open = () => {
    socket = new WebSocket(url);
    greeted = false;
    socket.binaryType = "arraybuffer";
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      const message = fromBinary(ServerMessageSchema, new Uint8Array(event.data));
      if (message.body.case === "snapshot") {
        lastSeq = message.seq;
      } else if (message.seq !== BigInt(0)) {
        if (message.seq <= lastSeq) return;
        lastSeq = message.seq;
      }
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
          maps = [...message.body.value.maps].sort(byName);
          events.onStatus("connected");
          reportScenes();
          reportMaps();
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
        case "mapAdded": {
          const added = message.body.value.map;
          if (added && !maps.some((m) => sameBytes(m.id, added.id))) {
            maps = [...maps, added].sort(byName);
            reportMaps();
          }
          break;
        }
        case "mapDeleted": {
          const { mapId } = message.body.value;
          maps = maps.filter((m) => !sameBytes(m.id, mapId));
          reportMaps();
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
        case "tokenChanged": {
          const changed = message.body.value.token;
          if (changed && tokens.some((t) => t.id === changed.id)) {
            tokens = tokens.map((t) => (t.id === changed.id ? changed : t));
            const kept = new Set(changed.variants.map((v) => v.id));
            const gone = (tokenId: bigint, variantId: bigint) => tokenId === changed.id && !kept.has(variantId);
            scenes = scenes.map((s) => ({ ...s, placed: s.placed.filter((p) => !gone(p.tokenId, p.variantId)) }));
            const steps = [...history.undo, ...history.redo];
            if (steps.some((step) => Array.isArray(step) && step.some((edit) => gone(BigInt(edit.tokenId), BigInt(edit.variantId))))) {
              setHistory(EMPTY);
            }
            reportTokens();
            reportPlaced();
          }
          break;
        }
        case "tokenDeleted": {
          const { tokenId } = message.body.value;
          tokens = tokens.filter((t) => t.id !== tokenId);
          scenes = scenes.map((s) => ({ ...s, placed: s.placed.filter((p) => p.tokenId !== tokenId) }));
          const id = String(tokenId);
          if ([...history.undo, ...history.redo].some((step) => Array.isArray(step) && step.some((edit) => edit.tokenId === id))) {
            setHistory(EMPTY);
          }
          reportTokens();
          reportPlaced();
          break;
        }
        case "sceneDeleted": {
          const { sceneId } = message.body.value;
          scenes = scenes.filter((s) => s.id !== sceneId);
          if (sceneId === currentScene) {
            enterScene(BigInt(0));
            showCurrent();
          }
          reportScenes();
          break;
        }
        case "tokenPlaced": {
          const { sceneId, placed, requestId } = message.body.value;
          if (!placed) break;
          addPlaced(sceneId, placed);
          if (requests.delete(requestId) && sceneId === currentScene) {
            setHistory(
              record(history, [
                {
                  placedId: String(placed.id),
                  tokenId: String(placed.tokenId),
                  variantId: String(placed.variantId),
                  before: null,
                  after: { x: placed.x, y: placed.y },
                },
              ]),
            );
          }
          break;
        }
        case "tokenRemoved": {
          const { sceneId, placedId } = message.body.value;
          removePlaced(sceneId, placedId);
          break;
        }
        case "tokensMoved": {
          const { sceneId, moves } = message.body.value;
          movePlaced(
            sceneId,
            moves.filter((m) => !held.has(m.placedId)),
          );
          break;
        }
        case "tokensHiddenChanged": {
          const { sceneId, placedIds, hidden } = message.body.value;
          setHiddenPlaced(sceneId, placedIds, hidden);
          break;
        }
        case "fogStrokeAdded": {
          const { sceneId, stroke, requestId } = message.body.value;
          if (!stroke) break;
          addFogStrokeToScene(sceneId, stroke);
          if (requests.delete(requestId) && sceneId === currentScene) {
            setHistory(recordFogStroke(history, toFogStroke(stroke)));
          }
          break;
        }
        case "fogStrokeRemoved": {
          const { sceneId, strokeId } = message.body.value;
          removeFogStrokeFromScene(sceneId, strokeId);
          break;
        }
        case "fogReset": {
          const { sceneId, fogFilled, strokes } = message.body.value;
          setSceneFog(sceneId, fogFilled, strokes);
          break;
        }
        case "sceneChanged":
          enterScene(message.body.value.sceneId);
          reportScenes();
          showCurrent();
          break;
        case "gridChanged": {
          const { mapId, grid, sceneId, gridOverride } = message.body.value;
          if (sceneId !== undefined) {
            scenes = scenes.map((s) => (s.id === sceneId ? { ...s, grid, gridOverride } : s));
            reportScenes();
            if (sceneId === currentScene) {
              events.onGrid(toGrid(grid));
            }
          } else {
            scenes = scenes.map((s) =>
              s.map && sameBytes(s.map.id, mapId) && !s.gridOverride ? { ...s, grid } : s,
            );
            maps = maps.map((m) => (sameBytes(m.id, mapId) ? { ...m, grid } : m));
            reportMaps();
            const active = current();
            if (active?.map && sameBytes(active.map.id, mapId) && !active.gridOverride) {
              events.onGrid(toGrid(grid));
            }
          }
          break;
        }
        case "sceneCollectionsChanged": {
          const { sceneId, collections } = message.body.value;
          if (scenes.some((s) => s.id === sceneId)) {
            scenes = scenes.map((s) => (s.id === sceneId ? { ...s, collections: [...collections] } : s));
            reportScenes();
          }
          break;
        }
        case "mapCollectionsChanged": {
          const { mapId, collections } = message.body.value;
          if (maps.some((m) => sameBytes(m.id, mapId))) {
            maps = maps.map((m) => (sameBytes(m.id, mapId) ? { ...m, collections: [...collections] } : m));
            reportMaps();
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
        case "pull":
          events.onPull({
            x: message.body.value.x,
            y: message.body.value.y,
            scale: message.body.value.scale,
          });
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

  const apply = (change: Change) => {
    if (!currentScene) return;
    const sceneId = currentScene;
    const placedId = BigInt(change.placedId);
    const { from, to } = change;
    if (!to) {
      removePlaced(sceneId, placedId);
      send({ body: { case: "removeToken", value: { sceneId, placedId } } });
    } else if (!from) {
      const tokenId = BigInt(change.tokenId);
      const variantId = BigInt(change.variantId);
      addPlaced(
        sceneId,
        create(PlacedTokenSchema, { id: placedId, tokenId, variantId, x: to.x, y: to.y, hidden: to.hidden ?? false }),
      );
      send({
        body: {
          case: "placeToken",
          value: { sceneId, tokenId, variantId, x: to.x, y: to.y, restoreId: placedId, hidden: to.hidden ?? false },
        },
      });
    }
  };

  const applyFog = (fog: FogChange) => {
    if (!currentScene) return;
    const sceneId = currentScene;
    if (fog.kind === "fog-stroke") {
      const strokeId = BigInt(fog.stroke.id);
      if (fog.present) {
        addFogStrokeToScene(sceneId, fromFogStroke(fog.stroke));
        send({
          body: {
            case: "addFogStroke",
            value: {
              sceneId,
              reveal: fog.stroke.reveal,
              radius: fog.stroke.radius,
              points: fog.stroke.points.map((p) => ({ x: p.x, y: p.y })),
              restoreId: strokeId,
            },
          },
        });
      } else {
        removeFogStrokeFromScene(sceneId, strokeId);
        send({ body: { case: "removeFogStroke", value: { sceneId, strokeId } } });
      }
      return;
    }
    const strokes = fog.to.strokes.map(fromFogStroke);
    setSceneFog(sceneId, fog.to.filled, strokes);
    send({
      body: {
        case: "resetFog",
        value: { sceneId, fogFilled: fog.to.filled, restoreStrokes: strokes },
      },
    });
  };

  const replay = ({ history: next, changes, fog }: Outcome) => {
    setHistory(next);
    const moves = changes.flatMap(({ placedId, from, to }) =>
      from && to && (from.x !== to.x || from.y !== to.y)
        ? [{ placedId: BigInt(placedId), x: to.x, y: to.y }]
        : [],
    );
    const hideIds = changes.flatMap(({ placedId, from, to }) =>
      from && to && (from.hidden ?? false) !== (to.hidden ?? false) && to.hidden ? [BigInt(placedId)] : [],
    );
    const showIds = changes.flatMap(({ placedId, from, to }) =>
      from && to && (from.hidden ?? false) !== (to.hidden ?? false) && !to.hidden ? [BigInt(placedId)] : [],
    );
    changes.filter(({ from, to }) => !(from && to)).forEach(apply);
    sendMoves(moves);
    sendSetHidden(hideIds, true);
    sendSetHidden(showIds, false);
    if (fog) applyFog(fog);
  };

  const spotOf = (placedId: string) => spot(BigInt(placedId));

  const requestId = (): bigint => crypto.getRandomValues(new BigUint64Array(1))[0] || BigInt(1);

  events.onStatus("connecting");
  open();
  return {
    join: (newName) => {
      name = newName;
      sendJoin();
    },
    ripple: (point) => send({ body: { case: "ripple", value: point } }),
    pull: (target, targetPlayerId) =>
      send({
        body: {
          case: "pull",
          value: {
            x: target.x,
            y: target.y,
            scale: target.scale,
            ...(targetPlayerId !== undefined ? { targetPlayerId: BigInt(targetPlayerId) } : {}),
          },
        },
      }),
    setGrid: (grid, sceneId) => {
      if (sceneId !== undefined) {
        const scene = scenes.find((s) => String(s.id) === sceneId);
        if (!scene?.map?.id) return;
        send({
          body: {
            case: "setGrid",
            value: {
              mapId: scene.map.id,
              sceneId: scene.id,
              grid: grid ? fromGrid(grid) : undefined,
            },
          },
        });
        return;
      }
      if (!currentMap || !grid) return;
      send({
        body: {
          case: "setGrid",
          value: { mapId: currentMap, grid: fromGrid(grid) },
        },
      });
    },
    sceneGrid: (sceneId) => {
      const scene = scenes.find((s) => String(s.id) === sceneId);
      return scene ? toGrid(scene.grid) : null;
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
    sceneFromMap: (mapId) => {
      const map = mapOf(mapId);
      if (!map) return;
      send({ body: { case: "createScene", value: { mapId: map.id, current: true, name: map.name } } });
    },
    setMapGrid: (mapId, grid) => {
      const map = mapOf(mapId);
      if (map) send({ body: { case: "setGrid", value: { mapId: map.id, grid: fromGrid(grid) } } });
    },
    deleteMap: (mapId) => {
      const map = mapOf(mapId);
      if (map) send({ body: { case: "deleteMap", value: { mapId: map.id } } });
    },
    createToken: (token) =>
      send({
        body: {
          case: "createToken",
          value: {
            ...token,
            estimatedName: token.estimatedName ?? "",
            transform: [...token.transform],
            collections: token.collections ?? [],
          },
        },
      }),
    sizeToken: (tokenId, { width, height, fits }) =>
      send({
        body: {
          case: "sizeToken",
          value: {
            tokenId: BigInt(tokenId),
            width,
            height,
            fits: fits.map((fit) => ({ variantId: BigInt(fit.variantId), transform: [...fit.transform] })),
          },
        },
      }),
    renameToken: (tokenId, name) =>
      send({
        body: {
          case: "renameToken",
          value: { tokenId: BigInt(tokenId), name },
        },
      }),
    setTokenCollections: (tokenIds, collections) =>
      send({
        body: {
          case: "setTokenCollections",
          value: { tokenIds: tokenIds.map((id) => BigInt(id)), collections },
        },
      }),
    setSceneCollections: (sceneId, collections) =>
      send({
        body: {
          case: "setSceneCollections",
          value: { sceneId: BigInt(sceneId), collections },
        },
      }),
    setMapCollections: (mapId, collections) => {
      const map = mapOf(mapId);
      if (map) {
        send({
          body: {
            case: "setMapCollections",
            value: { mapId: map.id, collections },
          },
        });
      }
    },
    addVariants: (tokenId, variants) =>
      send({
        body: {
          case: "addVariants",
          value: {
            tokenId: BigInt(tokenId),
            variants: variants.map((v) => ({ imageId: v.imageId, transform: [...v.transform] })),
          },
        },
      }),
    removeVariant: (tokenId, variantId) =>
      send({
        body: { case: "removeVariant", value: { tokenId: BigInt(tokenId), variantId: BigInt(variantId) } },
      }),
    tokenUsage: (tokenId, variantId) => {
      const id = BigInt(tokenId);
      const counts = scenes
        .map((s) =>
          s.placed.filter((p) => p.tokenId === id && (variantId === undefined || String(p.variantId) === variantId))
            .length,
        )
        .filter((n) => n > 0);
      return { placements: counts.reduce((a, b) => a + b, 0), scenes: counts.length };
    },
    deleteToken: (tokenId) => send({ body: { case: "deleteToken", value: { tokenId: BigInt(tokenId) } } }),
    deleteScene: (sceneId) => send({ body: { case: "deleteScene", value: { sceneId: BigInt(sceneId) } } }),
    placeToken: (tokenId, at) => {
      const token = tokens.find((t) => String(t.id) === tokenId);
      if (!currentScene || !token || token.variants.length === 0) return;
      const variant = token.variants[Math.min(Math.floor(random() * token.variants.length), token.variants.length - 1)];
      const request = requestId();
      requests.add(request);
      send({
        body: {
          case: "placeToken",
          value: {
            sceneId: currentScene,
            tokenId: token.id,
            variantId: variant.id,
            x: at.x,
            y: at.y,
            requestId: request,
          },
        },
      });
    },
    moveTokens: (moves, done) => {
      if (!currentScene) return;
      for (const { placedId } of moves) {
        const id = BigInt(placedId);
        if (!held.has(id)) held.set(id, spot(id));
      }
      sendMoves(moves.map(({ placedId, at }) => ({ placedId: BigInt(placedId), x: at.x, y: at.y })));
      if (!done) return;
      const edits = [...held].flatMap(([id, before]) => {
        const placed = placedOf(id);
        return placed && before
          ? [
              {
                placedId: String(id),
                tokenId: String(placed.tokenId),
                variantId: String(placed.variantId),
                before,
                after: { x: placed.x, y: placed.y, hidden: placed.hidden },
              },
            ]
          : [];
      });
      held.clear();
      setHistory(record(history, edits));
    },
    removeTokens: (placedIds) => {
      if (!currentScene || held.size > 0) return;
      const edits = placedIds.flatMap((placedId) => {
        const placed = placedOf(BigInt(placedId));
        return placed
          ? [
              {
                placedId,
                tokenId: String(placed.tokenId),
                variantId: String(placed.variantId),
                before: { x: placed.x, y: placed.y, hidden: placed.hidden },
                after: null,
              },
            ]
          : [];
      });
      setHistory(record(history, edits));
      for (const { before, ...edit } of edits) apply({ ...edit, from: before, to: null });
    },
    setTokensHidden: (placedIds, hidden) => {
      if (!currentScene || held.size > 0) return;
      const seen = new Set<string>();
      const edits = placedIds.flatMap((placedId) => {
        if (seen.has(placedId)) return [];
        seen.add(placedId);
        const placed = placedOf(BigInt(placedId));
        if (!placed || placed.hidden === hidden) return [];
        return [
          {
            placedId,
            tokenId: String(placed.tokenId),
            variantId: String(placed.variantId),
            before: { x: placed.x, y: placed.y, hidden: placed.hidden },
            after: { x: placed.x, y: placed.y, hidden },
          },
        ];
      });
      if (edits.length === 0) return;
      setHistory(record(history, edits));
      sendSetHidden(
        edits.map((e) => BigInt(e.placedId)),
        hidden,
      );
    },
    addFogStroke: ({ reveal, radius, points }) => {
      if (!currentScene || points.length === 0) return;
      const request = requestId();
      requests.add(request);
      send({
        body: {
          case: "addFogStroke",
          value: {
            sceneId: currentScene,
            reveal,
            radius,
            points: points.map((p) => ({ x: p.x, y: p.y })),
            requestId: request,
          },
        },
      });
    },
    resetFog: (filled) => {
      if (!currentScene) return;
      const before = fogOf();
      const after: FogState = { filled, strokes: [] };
      if (sameFogState(before, after)) return;
      setHistory(recordFogReset(history, before, after));
      setSceneFog(currentScene, filled, []);
      send({
        body: {
          case: "resetFog",
          value: { sceneId: currentScene, fogFilled: filled, restoreStrokes: [] },
        },
      });
    },
    undo: () => {
      if (held.size === 0) replay(undo(history, spotOf, fogOf));
    },
    redo: () => {
      if (held.size === 0) replay(redo(history, spotOf, fogOf));
    },
    showScene: (id) => send({ body: { case: "setCurrentScene", value: { sceneId: BigInt(id) } } }),
    stop,
  };
}
