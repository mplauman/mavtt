import { type FogState, sameFogState } from "../map/fog";
import {
  applyChange,
  applyServerMessage,
  createInitialState,
  fogOf,
  fromGrid,
  fromHex,
  mapOf,
  placedOf,
  replayOutcome,
  sendMoves,
  sendSetHidden,
  setHistory,
  setSceneFog,
  spot,
  toGrid,
  toHex,
} from "./state";
import { createTransport, reconnectDelay } from "./transport";
import type { Room, RoomEvents } from "./types";
import { record, recordFogReset, redo, undo } from "./undo";

export { fromHex, reconnectDelay, toHex };
export type {
  BorderMaskMode,
  BorderSummary,
  MapSummary,
  NewBorder,
  NewToken,
  NewVariant,
  Placed,
  Player,
  Room,
  RoomEvents,
  RoomStatus,
  SceneSummary,
  TokenFit,
  TokenMove,
  TokenSummary,
  TokenUsage,
  UpdateBorder,
  VariantSummary,
} from "./types";

const requestId = (): bigint => crypto.getRandomValues(new BigUint64Array(1))[0] || BigInt(1);

export function connectRoom(url: string, events: RoomEvents, random: () => number = Math.random): Room {
  const sessionId = crypto.getRandomValues(new Uint8Array(16));
  const state = createInitialState();
  let name: string | null = null;

  const transport = createTransport(url, {
    onGreeted: () => {
      if (name !== null) transport.send({ body: { case: "join", value: { name, sessionId } } });
    },
    onMessage: (message) => applyServerMessage(state, message, events),
    onStatus: events.onStatus,
    onIncompatible: events.onIncompatible,
  });

  const spotOf = (placedId: string) => spot(state, BigInt(placedId));
  const currentFog = () => fogOf(state);

  return {
    join: (newName) => {
      name = newName;
      if (name !== null) transport.send({ body: { case: "join", value: { name, sessionId } } });
    },
    ripple: (point) => transport.send({ body: { case: "ripple", value: point } }),
    pull: (target, targetPlayerId) =>
      transport.send({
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
        const scene = state.scenes.find((s) => String(s.id) === sceneId);
        if (!scene?.map?.id) return;
        transport.send({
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
      if (!state.currentMap || !grid) return;
      transport.send({
        body: {
          case: "setGrid",
          value: { mapId: state.currentMap, grid: fromGrid(grid) },
        },
      });
    },
    sceneGrid: (sceneId) => {
      const scene = state.scenes.find((s) => String(s.id) === sceneId);
      return scene ? toGrid(scene.grid) : null;
    },
    createScene: (mapId, grid, current, sceneName) =>
      transport.send({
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
      const map = mapOf(state, mapId);
      if (!map) return;
      transport.send({ body: { case: "createScene", value: { mapId: map.id, current: true, name: map.name } } });
    },
    setMapGrid: (mapId, grid) => {
      const map = mapOf(state, mapId);
      if (map) transport.send({ body: { case: "setGrid", value: { mapId: map.id, grid: fromGrid(grid) } } });
    },
    deleteMap: (mapId) => {
      const map = mapOf(state, mapId);
      if (map) transport.send({ body: { case: "deleteMap", value: { mapId: map.id } } });
    },
    createToken: (token) =>
      transport.send({
        body: {
          case: "createToken",
          value: {
            imageId: token.imageId,
            name: token.name,
            estimatedName: token.estimatedName ?? "",
            width: token.width,
            height: token.height,
            transform: [...token.transform],
            collections: token.collections ?? [],
            ...(token.sourceImageId !== undefined ? { sourceImageId: token.sourceImageId } : {}),
            ...(token.sourceTransform !== undefined ? { sourceTransform: [...token.sourceTransform] } : {}),
            borderId: token.borderId ? BigInt(token.borderId) : BigInt(0),
            framingEdited: token.framingEdited ?? false,
          },
        },
      }),
    sizeToken: (tokenId, { width, height, fits }) =>
      transport.send({
        body: {
          case: "sizeToken",
          value: {
            tokenId: BigInt(tokenId),
            width,
            height,
            fits: fits.map((fit) => ({
              variantId: BigInt(fit.variantId),
              transform: [...fit.transform],
              ...(fit.imageId !== undefined ? { imageId: fit.imageId } : {}),
              ...(fit.sourceTransform !== undefined ? { sourceTransform: [...fit.sourceTransform] } : {}),
              ...(fit.borderId !== undefined
                ? {
                    borderId:
                      fit.borderId === null || fit.borderId === "" || fit.borderId === "0"
                        ? BigInt(0)
                        : BigInt(fit.borderId),
                  }
                : {}),
              ...(fit.framingEdited !== undefined ? { framingEdited: fit.framingEdited } : {}),
            })),
          },
        },
      }),
    renameToken: (tokenId, newName) =>
      transport.send({
        body: {
          case: "renameToken",
          value: { tokenId: BigInt(tokenId), name: newName },
        },
      }),
    setTokenCollections: (tokenIds, collections) =>
      transport.send({
        body: {
          case: "setTokenCollections",
          value: { tokenIds: tokenIds.map((id) => BigInt(id)), collections },
        },
      }),
    setSceneCollections: (sceneId, collections) =>
      transport.send({
        body: {
          case: "setSceneCollections",
          value: { sceneId: BigInt(sceneId), collections },
        },
      }),
    setMapCollections: (mapId, collections) => {
      const map = mapOf(state, mapId);
      if (map) {
        transport.send({
          body: {
            case: "setMapCollections",
            value: { mapId: map.id, collections },
          },
        });
      }
    },
    addVariants: (tokenId, variants) =>
      transport.send({
        body: {
          case: "addVariants",
          value: {
            tokenId: BigInt(tokenId),
            variants: variants.map((v) => ({
              imageId: v.imageId,
              transform: [...v.transform],
              ...(v.sourceImageId !== undefined ? { sourceImageId: v.sourceImageId } : {}),
              ...(v.sourceTransform !== undefined ? { sourceTransform: [...v.sourceTransform] } : {}),
              borderId: v.borderId ? BigInt(v.borderId) : BigInt(0),
              framingEdited: v.framingEdited ?? false,
            })),
          },
        },
      }),
    removeVariant: (tokenId, variantId) =>
      transport.send({
        body: { case: "removeVariant", value: { tokenId: BigInt(tokenId), variantId: BigInt(variantId) } },
      }),
    tokenUsage: (tokenId, variantId) => {
      const id = BigInt(tokenId);
      const counts = state.scenes
        .map((s) =>
          s.placed.filter((p) => p.tokenId === id && (variantId === undefined || String(p.variantId) === variantId))
            .length,
        )
        .filter((n) => n > 0);
      return { placements: counts.reduce((a, b) => a + b, 0), scenes: counts.length };
    },
    deleteToken: (tokenId) => transport.send({ body: { case: "deleteToken", value: { tokenId: BigInt(tokenId) } } }),
    createBorder: (border) =>
      transport.send({
        body: {
          case: "createBorder",
          value: {
            name: border.name,
            imageId: border.imageId,
            maskImageId: border.maskImageId,
            transform: [...border.transform],
            sourceImageId: border.sourceImageId,
            sourceTransform: [...border.sourceTransform],
            maskMode: border.maskMode,
          },
        },
      }),
    updateBorder: (border) =>
      transport.send({
        body: {
          case: "updateBorder",
          value: {
            borderId: BigInt(border.borderId),
            name: border.name,
            imageId: border.imageId,
            maskImageId: border.maskImageId,
            transform: [...border.transform],
            sourceTransform: [...border.sourceTransform],
            maskMode: border.maskMode,
          },
        },
      }),
    deleteBorder: (borderId) =>
      transport.send({ body: { case: "deleteBorder", value: { borderId: BigInt(borderId) } } }),
    deleteScene: (sceneId) => transport.send({ body: { case: "deleteScene", value: { sceneId: BigInt(sceneId) } } }),
    placeToken: (tokenId, at) => {
      const token = state.tokens.find((t) => String(t.id) === tokenId);
      if (!state.currentScene || !token || token.variants.length === 0) return;
      const variant = token.variants[Math.min(Math.floor(random() * token.variants.length), token.variants.length - 1)];
      const request = requestId();
      state.requests.add(request);
      transport.send({
        body: {
          case: "placeToken",
          value: {
            sceneId: state.currentScene,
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
      if (!state.currentScene) return;
      for (const { placedId } of moves) {
        const id = BigInt(placedId);
        if (!state.held.has(id)) state.held.set(id, spot(state, id));
      }
      sendMoves(
        state,
        moves.map(({ placedId, at }) => ({ placedId: BigInt(placedId), x: at.x, y: at.y })),
        events,
        transport.send,
      );
      if (!done) return;
      const edits = [...state.held].flatMap(([id, before]) => {
        const placed = placedOf(state, id);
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
      state.held.clear();
      setHistory(state, record(state.history, edits), events);
    },
    removeTokens: (placedIds) => {
      if (!state.currentScene || state.held.size > 0) return;
      const edits = placedIds.flatMap((placedId) => {
        const placed = placedOf(state, BigInt(placedId));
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
      setHistory(state, record(state.history, edits), events);
      for (const { before, ...edit } of edits) applyChange(state, { ...edit, from: before, to: null }, events, transport.send);
    },
    setTokensHidden: (placedIds, hidden) => {
      if (!state.currentScene || state.held.size > 0) return;
      const seen = new Set<string>();
      const edits = placedIds.flatMap((placedId) => {
        if (seen.has(placedId)) return [];
        seen.add(placedId);
        const placed = placedOf(state, BigInt(placedId));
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
      setHistory(state, record(state.history, edits), events);
      sendSetHidden(
        state,
        edits.map((e) => BigInt(e.placedId)),
        hidden,
        events,
        transport.send,
      );
    },
    addFogStroke: ({ reveal, radius, points }) => {
      if (!state.currentScene || points.length === 0) return;
      const request = requestId();
      state.requests.add(request);
      transport.send({
        body: {
          case: "addFogStroke",
          value: {
            sceneId: state.currentScene,
            reveal,
            radius,
            points: points.map((p) => ({ x: p.x, y: p.y })),
            requestId: request,
          },
        },
      });
    },
    resetFog: (filled) => {
      if (!state.currentScene) return;
      const before = fogOf(state);
      const after: FogState = { filled, strokes: [] };
      if (sameFogState(before, after)) return;
      setHistory(state, recordFogReset(state.history, before, after), events);
      setSceneFog(state, state.currentScene, filled, [], events);
      transport.send({
        body: {
          case: "resetFog",
          value: { sceneId: state.currentScene, fogFilled: filled, restoreStrokes: [] },
        },
      });
    },
    undo: () => {
      if (state.held.size === 0) replayOutcome(state, undo(state.history, spotOf, currentFog), events, transport.send);
    },
    redo: () => {
      if (state.held.size === 0) replayOutcome(state, redo(state.history, spotOf, currentFog), events, transport.send);
    },
    showScene: (id) => transport.send({ body: { case: "setCurrentScene", value: { sceneId: BigInt(id) } } }),
    stop: transport.stop,
  };
}
