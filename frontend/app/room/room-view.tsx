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
import { MapView, type NewScene } from "../map/map-view";
import { Notice } from "../map/notice";
import { type Ripple, activeRipples } from "../map/ripple";
import { NamePrompt } from "../name/name-prompt";
import { PartyPill } from "../party/party-pill";
import { AssetRail } from "../rail/asset-rail";
import { ToolDock } from "../tools/tool-dock";
import { FOG_GROW_KEY, FOG_SHRINK_KEY, typing, useTool } from "../tools/tools";
import {
  type Player,
  type NewToken,
  type NewVariant,
  type Placed,
  type TokenFit,
  type TokenMove,
  type Room,
  type RoomStatus,
  type MapSummary,
  type SceneSummary,
  type TokenSummary,
  connectRoom,
} from "./room";
import { canEditFog, canSeeHidden, DEFAULT_VIEW, type View } from "./view";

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

const reloadPage = () => window.location.reload();

type Props = {
  reload?: () => void;
};

export function RoomView({ reload = reloadPage }: Props) {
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
    if (!joined || !grid || !shownGrid) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== TOGGLE_GRID_KEY || event.repeat || typing(event)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      setOwnGrid({ base: grid.show, show: !shownGrid.show });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [joined, grid, shownGrid]);

  useEffect(() => {
    if (!joined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== UNDO_KEY || typing(event)) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (event.shiftKey) room.current?.redo();
      else room.current?.undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [joined]);

  useEffect(() => {
    if (!joined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== SEARCH_KEY || event.repeat || typing(event)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [joined]);

  useEffect(() => {
    if (!joined || !fogEnabled || tool.active !== "fog") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === FOG_SHRINK_KEY) {
        event.preventDefault();
        setFogRadius((r) => stepFogRadius(r, -1));
      } else if (event.key === FOG_GROW_KEY) {
        event.preventDefault();
        setFogRadius((r) => stepFogRadius(r, 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [joined, fogEnabled, tool.active]);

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

  const onViewChange = useCallback((view: Camera) => {
    currentView.current = view;
  }, []);

  const createScenes = useCallback((scenes: NewScene[]) => {
    for (const { mapId: id, grid: sceneGrid, current, name } of scenes) {
      room.current?.createScene(id, sceneGrid, current, name);
    }
  }, []);

  const showScene = useCallback((id: string) => room.current?.showScene(id), []);
  const sceneFromMap = useCallback((mapId: string) => room.current?.sceneFromMap(mapId), []);
  const setMapGrid = useCallback((mapId: string, next: Grid) => room.current?.setMapGrid(mapId, next), []);
  const deleteMap = useCallback((mapId: string) => room.current?.deleteMap(mapId), []);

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
    (mapId: string, collections: string[]) => room.current?.setMapCollections(mapId, collections),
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

  const isPullHere = pullHere && tool.active === "ping";

  return (
    <>
      <div inert={!joined} data-view={view}>
        <MapView
          mapId={mapId}
          grid={shownGrid}
          ripples={ripples}
          onRipple={sendRipple}
          onExpireRipples={pruneRipples}
          pull={pull}
          pullHere={isPullHere}
          onPullHere={sendPullHere}
          onViewChange={onViewChange}
          onCreateScenes={createScenes}
          onShowScene={showScene}
          onSceneFromMap={sceneFromMap}
          tokens={tokens}
          placed={placed}
          onPlaceToken={placeToken}
          onMoveTokens={moveTokens}
          onRemoveTokens={removeTokens}
          onSetTokensHidden={setTokensHidden}
          canSeeHidden={canSeeHidden(view)}
          fog={fog}
          fogReveal={fogReveal}
          fogRadius={fogRadius}
          canEditFog={fogEnabled}
          onAddFogStroke={addFogStroke}
          tool={tool.active}
          locked={!joined}
        />
        <div className="pointer-events-none fixed inset-0">
          <div className="pointer-events-auto absolute top-3 left-3 flex flex-col items-start gap-2">
            <PartyPill players={players} onPullPlayer={pullPlayer} />
            <ToolDock
              active={tool.active}
              onChoose={tool.choose}
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              onUndo={undo}
              onRedo={redo}
              scenes={scenes.all}
              maps={maps}
              tokens={tokens}
              currentSceneId={scenes.current}
              searchOpen={searchOpen}
              onSearchOpenChange={setSearchOpen}
              pullHere={isPullHere}
              onPullHere={() => {
                tool.choose("ping");
                setPullHere(true);
              }}
              fogEnabled={fogEnabled}
              fogReveal={fogReveal}
              onFogRevealChange={setFogReveal}
              fogRadius={fogRadius}
              onFogRadiusChange={(r) => setFogRadius(clampFogRadius(r))}
              onFogCoverAll={() => room.current?.resetFog(true)}
              onFogRevealAll={() => room.current?.resetFog(false)}
            />
          </div>
          <AssetRail
            scenes={scenes.all}
            current={scenes.current}
            maps={maps}
            tokens={tokens}
            inSceneTokenIds={inSceneTokenIds}
            onCreateToken={createToken}
            sceneGrid={sceneGrid}
            onSetGrid={setSceneGrid}
            onResetGrid={resetSceneGrid}
            onSizeToken={sizeToken}
            onRenameToken={renameToken}
            onSetTokenCollections={setTokenCollections}
            onSetSceneCollections={setSceneCollections}
            onSetMapCollections={setMapCollections}
            onAddVariants={addVariants}
            onRemoveVariant={removeVariant}
            tokenUsage={tokenUsage}
            onDeleteScene={deleteScene}
            onDeleteToken={deleteToken}
            onSetMapGrid={setMapGrid}
            onDeleteMap={deleteMap}
            locked={!joined}
          />
          {status === "reconnecting" && <Notice top>Reconnecting…</Notice>}
          {outdated && <Notice alert>This page is out of date. Refresh to update it.</Notice>}
        </div>
      </div>
      <NamePrompt onName={join} />
    </>
  );
}
