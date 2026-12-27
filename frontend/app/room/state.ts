import { create } from "@bufbuild/protobuf";

import {
  type BorderAsset,
  type FogStroke as ProtoFogStroke,
  FogStrokeSchema,
  type Grid as ProtoGrid,
  type MapAsset,
  type PlacedToken,
  PlacedTokenSchema,
  type Player as ProtoPlayer,
  type Scene,
  type ServerMessage,
  type Token,
} from "../../gen/mavtt/v1/room_pb";
import { EMPTY_FOG, type FogState, type FogStroke } from "../map/fog";
import { DEFAULT_GRID, type Grid, toMatrix } from "../map/grid";
import type { ClientMessageInit } from "./transport";
import type { BorderSummary, MapSummary, Placed, Player, RoomEvents, SceneSummary, TokenSummary } from "./types";
import { type Change, EMPTY, type FogChange, type History, type Outcome, type Spot, record, recordFogStroke } from "./undo";

export type SendClient = (message: ClientMessageInit) => void;

export type RoomState = {
  players: Player[];
  scenes: Scene[];
  currentScene: bigint;
  tokens: Token[];
  maps: MapAsset[];
  borders: BorderAsset[];
  held: Map<bigint, Spot>;
  history: History;
  requests: Set<bigint>;
  currentMap: Uint8Array | null;
};

export function createInitialState(): RoomState {
  return {
    players: [],
    scenes: [],
    currentScene: BigInt(0),
    tokens: [],
    maps: [],
    borders: [],
    held: new Map<bigint, Spot>(),
    history: EMPTY,
    requests: new Set<bigint>(),
    currentMap: null,
  };
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

export const toGrid = (grid: ProtoGrid | undefined): Grid =>
  grid
    ? { transform: toMatrix(grid.transform), show: grid.show, distance: grid.distance, unit: grid.unit }
    : DEFAULT_GRID;

export const fromGrid = (grid: Grid) => ({
  transform: [...grid.transform],
  show: grid.show,
  distance: grid.distance,
  unit: grid.unit,
});

const toPlayer = (p: ProtoPlayer): Player => ({ id: String(p.id), name: p.name });

const toTokenSummary = (token: Token): TokenSummary => ({
  id: String(token.id),
  name: token.name,
  width: token.width,
  height: token.height,
  variants: token.variants.map((v) => ({
    id: String(v.id),
    imageId: toHex(v.imageId),
    transform: toMatrix(v.transform),
    ...(v.sourceImageId.length > 0 ? { sourceImageId: toHex(v.sourceImageId) } : {}),
    ...(v.sourceTransform.length === 9 ? { sourceTransform: toMatrix(v.sourceTransform) } : {}),
    ...(v.borderId !== BigInt(0) ? { borderId: String(v.borderId) } : {}),
    ...(v.framingEdited ? { framingEdited: true } : {}),
  })),
  collections: [...token.collections],
});

const toBorderSummary = (border: BorderAsset): BorderSummary => ({
  id: String(border.id),
  name: border.name,
  imageId: toHex(border.imageId),
  maskImageId: toHex(border.maskImageId),
  transform: toMatrix(border.transform),
  sourceImageId: toHex(border.sourceImageId),
  sourceTransform: toMatrix(border.sourceTransform),
  maskMode: border.maskMode === "circle" ? "circle" : "flood",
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
  placedCount: scene.placed.length,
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

export const currentSceneOf = (state: RoomState) => state.scenes.find((s) => s.id === state.currentScene && s.map);

export const mapOf = (state: RoomState, mapId: string) => state.maps.find((m) => toHex(m.id) === mapId);

export const placedOf = (state: RoomState, placedId: bigint) =>
  currentSceneOf(state)?.placed.find((p) => p.id === placedId);

export const fogOf = (state: RoomState): FogState => {
  const scene = currentSceneOf(state);
  return scene ? toFog(scene) : EMPTY_FOG;
};

export const spot = (state: RoomState, placedId: bigint): Spot => {
  const placed = placedOf(state, placedId);
  return placed ? { x: placed.x, y: placed.y, hidden: placed.hidden } : null;
};

const reportScenes = (state: RoomState, events: RoomEvents) => {
  events.onScenes(state.scenes.map(toSummary), state.currentScene ? String(state.currentScene) : null);
};

const reportTokens = (state: RoomState, events: RoomEvents) => events.onTokens(state.tokens.map(toTokenSummary));

const reportMaps = (state: RoomState, events: RoomEvents) => events.onMaps(state.maps.map(toMapSummary));

const reportBorders = (state: RoomState, events: RoomEvents) =>
  events.onBorders?.(state.borders.map(toBorderSummary));

const reportPlaced = (state: RoomState, events: RoomEvents) =>
  events.onPlaced(currentSceneOf(state)?.placed.map(toPlaced) ?? []);

const reportFog = (state: RoomState, events: RoomEvents) => {
  const scene = currentSceneOf(state);
  events.onFog(scene ? toFog(scene) : EMPTY_FOG);
};

export const setHistory = (state: RoomState, next: History, events: RoomEvents) => {
  const before = [state.history.undo.length > 0, state.history.redo.length > 0];
  state.history = next;
  const after = [state.history.undo.length > 0, state.history.redo.length > 0];
  if (before[0] !== after[0] || before[1] !== after[1]) events.onHistory(after[0], after[1]);
};

export const enterScene = (state: RoomState, sceneId: bigint, events: RoomEvents) => {
  if (sceneId !== state.currentScene) setHistory(state, EMPTY, events);
  state.currentScene = sceneId;
};

export const movePlaced = (
  state: RoomState,
  sceneId: bigint,
  moves: { placedId: bigint; x: number; y: number }[],
  events: RoomEvents,
) => {
  const to = new Map(moves.map((m) => [m.placedId, m]));
  state.scenes = state.scenes.map((s) =>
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
  if (sceneId === state.currentScene) reportPlaced(state, events);
};

export const setHiddenPlaced = (
  state: RoomState,
  sceneId: bigint,
  placedIds: bigint[],
  hidden: boolean,
  events: RoomEvents,
) => {
  const ids = new Set(placedIds);
  state.scenes = state.scenes.map((s) =>
    s.id === sceneId ? { ...s, placed: s.placed.map((p) => (ids.has(p.id) ? { ...p, hidden } : p)) } : s,
  );
  if (sceneId === state.currentScene) reportPlaced(state, events);
};

export const addPlaced = (state: RoomState, sceneId: bigint, placed: PlacedToken, events: RoomEvents) => {
  state.scenes = state.scenes.map((s) =>
    s.id === sceneId && !s.placed.some((p) => p.id === placed.id) ? { ...s, placed: [...s.placed, placed] } : s,
  );
  if (sceneId === state.currentScene) reportPlaced(state, events);
};

export const removePlaced = (state: RoomState, sceneId: bigint, placedId: bigint, events: RoomEvents) => {
  state.scenes = state.scenes.map((s) =>
    s.id === sceneId ? { ...s, placed: s.placed.filter((p) => p.id !== placedId) } : s,
  );
  if (sceneId === state.currentScene) reportPlaced(state, events);
};

export const addFogStrokeToScene = (
  state: RoomState,
  sceneId: bigint,
  stroke: ProtoFogStroke,
  events: RoomEvents,
) => {
  state.scenes = state.scenes.map((s) =>
    s.id === sceneId && !s.fogStrokes.some((st) => st.id === stroke.id)
      ? { ...s, fogStrokes: [...s.fogStrokes, stroke] }
      : s,
  );
  if (sceneId === state.currentScene) reportFog(state, events);
};

export const removeFogStrokeFromScene = (state: RoomState, sceneId: bigint, strokeId: bigint, events: RoomEvents) => {
  state.scenes = state.scenes.map((s) =>
    s.id === sceneId ? { ...s, fogStrokes: s.fogStrokes.filter((st) => st.id !== strokeId) } : s,
  );
  if (sceneId === state.currentScene) reportFog(state, events);
};

export const setSceneFog = (
  state: RoomState,
  sceneId: bigint,
  fogFilled: boolean,
  fogStrokes: ProtoFogStroke[],
  events: RoomEvents,
) => {
  state.scenes = state.scenes.map((s) => (s.id === sceneId ? { ...s, fogFilled, fogStrokes } : s));
  if (sceneId === state.currentScene) reportFog(state, events);
};

export const showCurrent = (state: RoomState, events: RoomEvents) => {
  const scene = currentSceneOf(state);
  state.currentMap = scene?.map?.id ?? null;
  events.onMap(state.currentMap ? toHex(state.currentMap) : null);
  events.onGrid(scene ? toGrid(scene.grid) : null);
  reportPlaced(state, events);
  reportFog(state, events);
};

export function applyServerMessage(state: RoomState, message: ServerMessage, events: RoomEvents): void {
  switch (message.body.case) {
    case "snapshot":
      state.players = message.body.value.players.map(toPlayer);
      state.scenes = message.body.value.scenes;
      enterScene(state, message.body.value.currentScene, events);
      state.tokens = message.body.value.tokens;
      state.maps = [...message.body.value.maps].sort(byName);
      state.borders = [...message.body.value.borders];
      events.onStatus("connected");
      reportScenes(state, events);
      reportMaps(state, events);
      reportTokens(state, events);
      reportBorders(state, events);
      showCurrent(state, events);
      events.onPlayers(state.players);
      break;
    case "sceneAdded": {
      const added = message.body.value.scene;
      if (added && !state.scenes.some((s) => s.id === added.id)) {
        state.scenes = [...state.scenes, added];
        reportScenes(state, events);
      }
      break;
    }
    case "mapAdded": {
      const added = message.body.value.map;
      if (added && !state.maps.some((m) => sameBytes(m.id, added.id))) {
        state.maps = [...state.maps, added].sort(byName);
        reportMaps(state, events);
      }
      break;
    }
    case "mapDeleted": {
      const { mapId } = message.body.value;
      state.maps = state.maps.filter((m) => !sameBytes(m.id, mapId));
      reportMaps(state, events);
      break;
    }
    case "tokenAdded": {
      const added = message.body.value.token;
      if (added && !state.tokens.some((t) => t.id === added.id)) {
        state.tokens = [...state.tokens, added];
        reportTokens(state, events);
      }
      break;
    }
    case "tokenChanged": {
      const changed = message.body.value.token;
      if (changed && state.tokens.some((t) => t.id === changed.id)) {
        state.tokens = state.tokens.map((t) => (t.id === changed.id ? changed : t));
        const kept = new Set(changed.variants.map((v) => v.id));
        const gone = (tokenId: bigint, variantId: bigint) => tokenId === changed.id && !kept.has(variantId);
        state.scenes = state.scenes.map((s) => ({
          ...s,
          placed: s.placed.filter((p) => !gone(p.tokenId, p.variantId)),
        }));
        const steps = [...state.history.undo, ...state.history.redo];
        if (
          steps.some(
            (step) => Array.isArray(step) && step.some((edit) => gone(BigInt(edit.tokenId), BigInt(edit.variantId))),
          )
        ) {
          setHistory(state, EMPTY, events);
        }
        reportTokens(state, events);
        reportPlaced(state, events);
      }
      break;
    }
    case "tokenDeleted": {
      const { tokenId } = message.body.value;
      state.tokens = state.tokens.filter((t) => t.id !== tokenId);
      state.scenes = state.scenes.map((s) => ({ ...s, placed: s.placed.filter((p) => p.tokenId !== tokenId) }));
      const id = String(tokenId);
      if (
        [...state.history.undo, ...state.history.redo].some(
          (step) => Array.isArray(step) && step.some((edit) => edit.tokenId === id),
        )
      ) {
        setHistory(state, EMPTY, events);
      }
      reportTokens(state, events);
      reportPlaced(state, events);
      break;
    }
    case "borderAdded": {
      const added = message.body.value.border;
      if (added && !state.borders.some((b) => b.id === added.id)) {
        state.borders = [...state.borders, added];
        reportBorders(state, events);
      }
      break;
    }
    case "borderChanged": {
      const changed = message.body.value.border;
      if (changed && state.borders.some((b) => b.id === changed.id)) {
        state.borders = state.borders.map((b) => (b.id === changed.id ? changed : b));
        reportBorders(state, events);
      }
      break;
    }
    case "borderDeleted": {
      const { borderId } = message.body.value;
      state.borders = state.borders.filter((b) => b.id !== borderId);
      reportBorders(state, events);
      break;
    }
    case "sceneDeleted": {
      const { sceneId } = message.body.value;
      state.scenes = state.scenes.filter((s) => s.id !== sceneId);
      if (sceneId === state.currentScene) {
        enterScene(state, BigInt(0), events);
        showCurrent(state, events);
      }
      reportScenes(state, events);
      break;
    }
    case "tokenPlaced": {
      const { sceneId, placed, requestId } = message.body.value;
      if (!placed) break;
      addPlaced(state, sceneId, placed, events);
      if (state.requests.delete(requestId) && sceneId === state.currentScene) {
        setHistory(
          state,
          record(state.history, [
            {
              placedId: String(placed.id),
              tokenId: String(placed.tokenId),
              variantId: String(placed.variantId),
              before: null,
              after: { x: placed.x, y: placed.y },
            },
          ]),
          events,
        );
      }
      break;
    }
    case "tokenRemoved": {
      const { sceneId, placedId } = message.body.value;
      removePlaced(state, sceneId, placedId, events);
      break;
    }
    case "tokensMoved": {
      const { sceneId, moves } = message.body.value;
      movePlaced(
        state,
        sceneId,
        moves.filter((m) => !state.held.has(m.placedId)),
        events,
      );
      break;
    }
    case "tokensHiddenChanged": {
      const { sceneId, placedIds, hidden } = message.body.value;
      setHiddenPlaced(state, sceneId, placedIds, hidden, events);
      break;
    }
    case "fogStrokeAdded": {
      const { sceneId, stroke, requestId } = message.body.value;
      if (!stroke) break;
      addFogStrokeToScene(state, sceneId, stroke, events);
      if (state.requests.delete(requestId) && sceneId === state.currentScene) {
        setHistory(state, recordFogStroke(state.history, toFogStroke(stroke)), events);
      }
      break;
    }
    case "fogStrokeRemoved": {
      const { sceneId, strokeId } = message.body.value;
      removeFogStrokeFromScene(state, sceneId, strokeId, events);
      break;
    }
    case "fogReset": {
      const { sceneId, fogFilled, strokes } = message.body.value;
      setSceneFog(state, sceneId, fogFilled, strokes, events);
      break;
    }
    case "sceneChanged":
      enterScene(state, message.body.value.sceneId, events);
      reportScenes(state, events);
      showCurrent(state, events);
      break;
    case "gridChanged": {
      const { mapId, grid, sceneId, gridOverride } = message.body.value;
      if (sceneId !== undefined) {
        state.scenes = state.scenes.map((s) => (s.id === sceneId ? { ...s, grid, gridOverride } : s));
        reportScenes(state, events);
        if (sceneId === state.currentScene) {
          events.onGrid(toGrid(grid));
        }
      } else {
        state.scenes = state.scenes.map((s) =>
          s.map && sameBytes(s.map.id, mapId) && !s.gridOverride ? { ...s, grid } : s,
        );
        state.maps = state.maps.map((m) => (sameBytes(m.id, mapId) ? { ...m, grid } : m));
        reportMaps(state, events);
        const active = currentSceneOf(state);
        if (active?.map && sameBytes(active.map.id, mapId) && !active.gridOverride) {
          events.onGrid(toGrid(grid));
        }
      }
      break;
    }
    case "sceneCollectionsChanged": {
      const { sceneId, collections } = message.body.value;
      if (state.scenes.some((s) => s.id === sceneId)) {
        state.scenes = state.scenes.map((s) => (s.id === sceneId ? { ...s, collections: [...collections] } : s));
        reportScenes(state, events);
      }
      break;
    }
    case "mapCollectionsChanged": {
      const { mapId, collections } = message.body.value;
      if (state.maps.some((m) => sameBytes(m.id, mapId))) {
        state.maps = state.maps.map((m) => (sameBytes(m.id, mapId) ? { ...m, collections: [...collections] } : m));
        reportMaps(state, events);
      }
      break;
    }
    case "playerJoined":
      if (message.body.value.player) {
        state.players = upsertPlayer(state.players, toPlayer(message.body.value.player));
        events.onPlayers(state.players);
      }
      break;
    case "playerLeft": {
      const leftId = String(message.body.value.id);
      const next = state.players.filter((p) => p.id !== leftId);
      if (next.length !== state.players.length) {
        state.players = next;
        events.onPlayers(state.players);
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
}

export const sendMoves = (
  state: RoomState,
  moves: { placedId: bigint; x: number; y: number }[],
  events: RoomEvents,
  send: SendClient,
) => {
  if (!state.currentScene || moves.length === 0) return;
  movePlaced(state, state.currentScene, moves, events);
  send({ body: { case: "moveTokens", value: { sceneId: state.currentScene, moves } } });
};

export const sendSetHidden = (
  state: RoomState,
  placedIds: bigint[],
  hidden: boolean,
  events: RoomEvents,
  send: SendClient,
) => {
  if (!state.currentScene || placedIds.length === 0) return;
  setHiddenPlaced(state, state.currentScene, placedIds, hidden, events);
  send({ body: { case: "setTokensHidden", value: { sceneId: state.currentScene, placedIds, hidden } } });
};

export const applyChange = (state: RoomState, change: Change, events: RoomEvents, send: SendClient) => {
  if (!state.currentScene) return;
  const sceneId = state.currentScene;
  const placedId = BigInt(change.placedId);
  const { from, to } = change;
  if (!to) {
    removePlaced(state, sceneId, placedId, events);
    send({ body: { case: "removeToken", value: { sceneId, placedId } } });
  } else if (!from) {
    const tokenId = BigInt(change.tokenId);
    const variantId = BigInt(change.variantId);
    addPlaced(
      state,
      sceneId,
      create(PlacedTokenSchema, { id: placedId, tokenId, variantId, x: to.x, y: to.y, hidden: to.hidden ?? false }),
      events,
    );
    send({
      body: {
        case: "placeToken",
        value: { sceneId, tokenId, variantId, x: to.x, y: to.y, restoreId: placedId, hidden: to.hidden ?? false },
      },
    });
  }
};

const applyFogChange = (state: RoomState, fog: FogChange, events: RoomEvents, send: SendClient) => {
  if (!state.currentScene) return;
  const sceneId = state.currentScene;
  if (fog.kind === "fog-stroke") {
    const strokeId = BigInt(fog.stroke.id);
    if (fog.present) {
      addFogStrokeToScene(state, sceneId, fromFogStroke(fog.stroke), events);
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
      removeFogStrokeFromScene(state, sceneId, strokeId, events);
      send({ body: { case: "removeFogStroke", value: { sceneId, strokeId } } });
    }
    return;
  }
  const strokes = fog.to.strokes.map(fromFogStroke);
  setSceneFog(state, sceneId, fog.to.filled, strokes, events);
  send({
    body: {
      case: "resetFog",
      value: { sceneId, fogFilled: fog.to.filled, restoreStrokes: strokes },
    },
  });
};

export function replayOutcome(
  state: RoomState,
  { history: next, changes, fog }: Outcome,
  events: RoomEvents,
  send: SendClient,
): void {
  setHistory(state, next, events);
  const moves = changes.flatMap(({ placedId, from, to }) =>
    from && to && (from.x !== to.x || from.y !== to.y) ? [{ placedId: BigInt(placedId), x: to.x, y: to.y }] : [],
  );
  const hideIds = changes.flatMap(({ placedId, from, to }) =>
    from && to && (from.hidden ?? false) !== (to.hidden ?? false) && to.hidden ? [BigInt(placedId)] : [],
  );
  const showIds = changes.flatMap(({ placedId, from, to }) =>
    from && to && (from.hidden ?? false) !== (to.hidden ?? false) && !to.hidden ? [BigInt(placedId)] : [],
  );
  changes.filter(({ from, to }) => !(from && to)).forEach((change) => applyChange(state, change, events, send));
  sendMoves(state, moves, events, send);
  sendSetHidden(state, hideIds, true, events, send);
  sendSetHidden(state, showIds, false, events, send);
  if (fog) applyFogChange(state, fog, events, send);
}
