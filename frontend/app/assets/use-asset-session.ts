"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { roomUrl } from "../api";
import type { Grid } from "../map/grid";
import { reloadForProtocol } from "../room/protocol";
import {
  type BorderSummary,
  type MapSummary,
  type NewBorder,
  type NewToken,
  type NewVariant,
  type Room,
  type RoomStatus,
  type SceneSummary,
  type TokenFit,
  type TokenSummary,
  type UpdateBorder,
  connectRoom,
} from "../room/room";

/**
 * Connects to the room WebSocket for library management without joining as a
 * player in the Party Pill.
 */
export function useAssetSession(reload: () => void) {
  const room = useRef<Room | null>(null);
  const [scenes, setScenes] = useState<SceneSummary[]>([]);
  const [tokens, setTokens] = useState<TokenSummary[]>([]);
  const [borders, setBorders] = useState<BorderSummary[]>([]);
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [outdated, setOutdated] = useState(false);

  useEffect(() => {
    const connected = connectRoom(roomUrl(), {
      onMap: () => {},
      onGrid: () => {},
      onScenes: (all) => setScenes(all),
      onTokens: setTokens,
      onBorders: setBorders,
      onMaps: setMaps,
      onPlaced: () => {},
      onFog: () => {},
      onPlayers: () => {},
      onHistory: () => {},
      onRipple: () => {},
      onPull: () => {},
      onStatus: setStatus,
      onIncompatible: (serverVersion) => {
        if (!reloadForProtocol(serverVersion, reload)) {
          setOutdated(true);
        }
      },
    });
    room.current = connected;
    return () => {
      connected.stop();
      room.current = null;
    };
  }, [reload]);

  const createScene = useCallback(
    (mapId: Uint8Array, grid: Grid | null, current: boolean, name: string) =>
      room.current?.createScene(mapId, grid, current, name),
    [],
  );
  const setMapGrid = useCallback((id: string, grid: Grid) => room.current?.setMapGrid(id, grid), []);
  const deleteMap = useCallback((id: string) => room.current?.deleteMap(id), []);
  const sceneGrid = useCallback((sceneId: string) => room.current?.sceneGrid(sceneId) ?? null, []);
  const setSceneGrid = useCallback((sceneId: string, grid: Grid) => room.current?.setGrid(grid, sceneId), []);
  const resetSceneGrid = useCallback((sceneId: string) => room.current?.setGrid(null, sceneId), []);
  const deleteScene = useCallback((sceneId: string) => room.current?.deleteScene(sceneId), []);
  const createToken = useCallback((token: NewToken) => room.current?.createToken(token), []);
  const sizeToken = useCallback((tokenId: string, fit: TokenFit) => room.current?.sizeToken(tokenId, fit), []);
  const renameToken = useCallback((tokenId: string, name: string) => room.current?.renameToken(tokenId, name), []);
  const setTokenCollections = useCallback(
    (tokenIds: string[], collections: string[]) => room.current?.setTokenCollections(tokenIds, collections),
    [],
  );
  const setSceneCollections = useCallback(
    (sceneId: string, collections: string[]) => room.current?.setSceneCollections(sceneId, collections),
    [],
  );
  const setMapCollections = useCallback(
    (id: string, collections: string[]) => room.current?.setMapCollections(id, collections),
    [],
  );
  const addVariants = useCallback(
    (tokenId: string, variants: NewVariant[]) => room.current?.addVariants(tokenId, variants),
    [],
  );
  const removeVariant = useCallback(
    (tokenId: string, variantId: string) => room.current?.removeVariant(tokenId, variantId),
    [],
  );
  const tokenUsage = useCallback(
    (tokenId: string, variantId?: string) =>
      room.current?.tokenUsage(tokenId, variantId) ?? { placements: 0, scenes: 0 },
    [],
  );
  const deleteToken = useCallback((tokenId: string) => room.current?.deleteToken(tokenId), []);
  const createBorder = useCallback((border: NewBorder) => room.current?.createBorder(border), []);
  const updateBorder = useCallback((border: UpdateBorder) => room.current?.updateBorder(border), []);
  const deleteBorder = useCallback((borderId: string) => room.current?.deleteBorder(borderId), []);

  return {
    status,
    outdated,
    scenes,
    maps,
    tokens,
    borders,
    createScene,
    setMapGrid,
    deleteMap,
    sceneGrid,
    setSceneGrid,
    resetSceneGrid,
    deleteScene,
    createToken,
    sizeToken,
    renameToken,
    setTokenCollections,
    setSceneCollections,
    setMapCollections,
    addVariants,
    removeVariant,
    tokenUsage,
    deleteToken,
    createBorder,
    updateBorder,
    deleteBorder,
  };
}
