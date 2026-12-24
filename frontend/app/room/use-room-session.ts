"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { roomUrl } from "../api";
import { type Camera, type Point } from "../map/camera";
import {
  DEFAULT_FOG_RADIUS,
  EMPTY_FOG,
  type FogPoint,
  type FogState,
  clampFogRadius,
  stepFogRadius,
} from "../map/fog";
import { type Grid } from "../map/grid";
import { type NewScene } from "../map/map-view";
import { type Ripple, activeRipples } from "../map/ripple";
import { FOG_GROW_KEY, FOG_SHRINK_KEY, typing, useTool } from "../tools/tools";
import {
  type MapSummary,
  type NewToken,
  type NewVariant,
  type Placed,
  type Player,
  type Room,
  type RoomStatus,
  type SceneSummary,
  type TokenFit,
  type TokenMove,
  type TokenSummary,
  connectRoom,
} from "./room";
import { canEditFog, DEFAULT_VIEW, type View } from "./view";

const RELOADED_KEY = "mavtt:reloaded-for-protocol";

export const TOGGLE_GRID_KEY = "g";

export const UNDO_KEY = "z";

export const SEARCH_KEY = "/";

function reloadForProtocol(serverVersion: number, reload: () => void): boolean {
  if (sessionStorage.getItem(RELOADED_KEY) === String(serverVersion)) {
    return false;
  }
  sessionStorage.setItem(RELOADED_KEY, String(serverVersion));
  reload();
  return true;
}

/**
 * Manages the WebSocket room connection, authoritative room state, global room
 * keyboard shortcuts, and command callbacks for `RoomView`.
 */
export function useRoomSession(reload: () => void) {
  const room = useRef<Room | null>(null);
  const currentMap = useRef<string | null | undefined>(undefined);
  const nextRipple = useRef(1);
  const nextPull = useRef(1);
  const currentView = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const [mapId, setMapId] = useState<string | null>();
  const [grid, setGrid] = useState<Grid | null>(null);
  const [ownGrid, setOwnGrid] = useState<{ base: boolean; show: boolean } | null>(null);
  const [scenes, setScenes] = useState<{ all: SceneSummary[]; current: string | null }>({ all: [], current: null });
  const [tokens, setTokens] = useState<TokenSummary[]>([]);
  const [maps, setMaps] = useState<MapSummary[]>([]);
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [fog, setFog] = useState<FogState>(EMPTY_FOG);
  const [fogReveal, setFogReveal] = useState(false);
  const [fogRadius, setFogRadius] = useState(DEFAULT_FOG_RADIUS);
  const [players, setPlayers] = useState<Player[]>([]);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [pull, setPull] = useState<(Camera & { id: number }) | null>(null);
  const [pullHere, setPullHere] = useState(false);
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [outdated, setOutdated] = useState(false);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [searchOpen, setSearchOpen] = useState(false);
  const [joined, setJoined] = useState(false);
  const [view, setView] = useState<View>(DEFAULT_VIEW);
  const fogEnabled = canEditFog(view);
  const tool = useTool(joined, fogEnabled);

  const addRipple = useCallback((point: Point) => {
    const now = performance.now();
    setRipples((prev) => [
      ...activeRipples(prev, now),
      { id: nextRipple.current++, x: point.x, y: point.y, startedAt: now },
    ]);
  }, []);

  useEffect(() => {
    const connected = connectRoom(roomUrl(), {
      onMap: (id) => {
        if (currentMap.current !== id) {
          currentMap.current = id;
          setMapId(id);
          setOwnGrid(null);
          setRipples([]);
          setPull(null);
          setPullHere(false);
        }
      },
      onGrid: setGrid,
      onScenes: (all, current) => setScenes({ all, current }),
      onTokens: setTokens,
      onMaps: setMaps,
      onPlaced: setPlaced,
      onFog: setFog,
      onPlayers: setPlayers,
      onHistory: (canUndo, canRedo) => setHistory({ canUndo, canRedo }),
      onRipple: addRipple,
      onPull: (target) => setPull({ id: nextPull.current++, ...target }),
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
  }, [reload, addRipple]);

  const shownGrid = useMemo(() => {
    if (!grid) return null;
    const own = ownGrid && ownGrid.base === grid.show;
    return own && ownGrid.show !== grid.show ? { ...grid, show: ownGrid.show } : grid;
  }, [grid, ownGrid]);

  useEffect(() => {
    if (!joined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event)) return;
      if (event.key.toLowerCase() === UNDO_KEY) {
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
        event.preventDefault();
        if (event.shiftKey) room.current?.redo();
        else room.current?.undo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() === TOGGLE_GRID_KEY && !event.repeat && grid && shownGrid) {
        setOwnGrid({ base: grid.show, show: !shownGrid.show });
      } else if (event.key === SEARCH_KEY && !event.repeat) {
        event.preventDefault();
        setSearchOpen(true);
      } else if (fogEnabled && tool.active === "fog") {
        if (event.key === FOG_SHRINK_KEY) {
          event.preventDefault();
          setFogRadius((r) => stepFogRadius(r, -1));
        } else if (event.key === FOG_GROW_KEY) {
          event.preventDefault();
          setFogRadius((r) => stepFogRadius(r, 1));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [joined, grid, shownGrid, fogEnabled, tool.active]);

  const removeTokens = useCallback((placedIds: string[]) => room.current?.removeTokens(placedIds), []);
  const setTokensHidden = useCallback(
    (placedIds: string[], hidden: boolean) => room.current?.setTokensHidden(placedIds, hidden),
    [],
  );
  const addFogStroke = useCallback(
    (stroke: { reveal: boolean; radius: number; points: FogPoint[] }) => room.current?.addFogStroke(stroke),
    [],
  );
  const undo = useCallback(() => room.current?.undo(), []);
  const redo = useCallback(() => room.current?.redo(), []);

  const join = useCallback((name: string, nextView: View) => {
    setView(nextView);
    setJoined(true);
    room.current?.join(name);
  }, []);

  const sendRipple = useCallback(
    (point: Point) => {
      if (mapId === undefined) return;
      addRipple(point);
      room.current?.ripple(point);
    },
    [mapId, addRipple],
  );

  const sendPullHere = useCallback(
    (at: Point, scale: number) => {
      setPullHere(false);
      if (mapId === undefined) return;
      room.current?.pull({ x: at.x, y: at.y, scale });
    },
    [mapId],
  );

  const pullPlayer = useCallback(
    (playerId: string) => {
      if (mapId === undefined) return;
      room.current?.pull(currentView.current, playerId);
    },
    [mapId],
  );

  const onViewChange = useCallback((next: Camera) => {
    currentView.current = next;
  }, []);

  const createScenes = useCallback((newScenes: NewScene[]) => {
    for (const { mapId: id, grid: sceneGrid, current, name } of newScenes) {
      room.current?.createScene(id, sceneGrid, current, name);
    }
  }, []);

  const showScene = useCallback((id: string) => room.current?.showScene(id), []);
  const sceneFromMap = useCallback((id: string) => room.current?.sceneFromMap(id), []);
  const setMapGrid = useCallback((id: string, next: Grid) => room.current?.setMapGrid(id, next), []);
  const deleteMap = useCallback((id: string) => room.current?.deleteMap(id), []);
  const createToken = useCallback((token: NewToken) => room.current?.createToken(token), []);
  const sceneGrid = useCallback((sceneId: string) => room.current?.sceneGrid(sceneId) ?? null, []);
  const setSceneGrid = useCallback((sceneId: string, next: Grid) => room.current?.setGrid(next, sceneId), []);
  const resetSceneGrid = useCallback((sceneId: string) => room.current?.setGrid(null, sceneId), []);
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
    (tokenId: string, variantId?: string) => room.current?.tokenUsage(tokenId, variantId) ?? { placements: 0, scenes: 0 },
    [],
  );
  const deleteScene = useCallback((sceneId: string) => room.current?.deleteScene(sceneId), []);
  const deleteToken = useCallback((tokenId: string) => room.current?.deleteToken(tokenId), []);
  const placeToken = useCallback((tokenId: string, at: Point) => room.current?.placeToken(tokenId, at), []);
  const moveTokens = useCallback(
    (moves: TokenMove[], done: boolean) => room.current?.moveTokens(moves, done),
    [],
  );

  const inSceneTokenIds = useMemo(() => new Set(placed.map((p) => p.tokenId)), [placed]);

  const pruneRipples = useCallback((now: number) => {
    setRipples((prev) => {
      const next = activeRipples(prev, now);
      return next.length === prev.length ? prev : next;
    });
  }, []);

  const requestPullHere = useCallback(() => {
    tool.choose("ping");
    setPullHere(true);
  }, [tool]);

  const setClampedFogRadius = useCallback((r: number) => setFogRadius(clampFogRadius(r)), []);
  const coverAllFog = useCallback(() => room.current?.resetFog(true), []);
  const revealAllFog = useCallback(() => room.current?.resetFog(false), []);

  const isPullHere = pullHere && tool.active === "ping";

  return {
    joined,
    view,
    status,
    outdated,
    mapId,
    shownGrid,
    ripples,
    pull,
    isPullHere,
    tokens,
    placed,
    fog,
    fogReveal,
    fogRadius,
    fogEnabled,
    tool,
    players,
    history,
    scenes,
    maps,
    searchOpen,
    inSceneTokenIds,
    join,
    sendRipple,
    pruneRipples,
    sendPullHere,
    onViewChange,
    createScenes,
    showScene,
    sceneFromMap,
    placeToken,
    moveTokens,
    removeTokens,
    setTokensHidden,
    addFogStroke,
    pullPlayer,
    undo,
    redo,
    setSearchOpen,
    requestPullHere,
    setFogReveal,
    setClampedFogRadius,
    coverAllFog,
    revealAllFog,
    createToken,
    sceneGrid,
    setSceneGrid,
    resetSceneGrid,
    sizeToken,
    renameToken,
    setTokenCollections,
    setSceneCollections,
    setMapCollections,
    addVariants,
    removeVariant,
    tokenUsage,
    deleteScene,
    deleteToken,
    setMapGrid,
    deleteMap,
  };
}
