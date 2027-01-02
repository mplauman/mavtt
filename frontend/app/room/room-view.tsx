"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { recordDebugEvent, setDebugContext, useDebugDiagnostics } from "../debug";
import { MapView } from "../map/map-view";
import { Notice } from "../map/notice";
import { NamePrompt } from "../name/name-prompt";
import { PartyPill } from "../party/party-pill";
import { AssetRail } from "../rail/asset-rail";
import { ToolDock } from "../tools/tool-dock";
import { CONTROLS_KEY, SEARCH_KEY, TOGGLE_GRID_KEY, UNDO_KEY, useRoomSession } from "./use-room-session";
import { canSeeHidden } from "./view";

export { CONTROLS_KEY, SEARCH_KEY, TOGGLE_GRID_KEY, UNDO_KEY };

const reloadPage = () => window.location.reload();

type Props = {
  reload?: () => void;
};

export function RoomView({ reload = reloadPage }: Props) {
  const session = useRoomSession(reload);
  const debug = useDebugDiagnostics();
  const prevRef = useRef<{
    mapId: string | null | undefined;
    sceneId: string | null;
    tool: string;
    peeking: boolean;
    fogFilled: boolean;
    fogStrokes: number;
  } | null>(null);

  const sceneId = session.scenes.current;

  useEffect(() => {
    const next = {
      mapId: session.mapId,
      sceneId,
      tool: session.tool.active,
      peeking: session.peeking,
      fogFilled: session.fog.filled,
      fogStrokes: session.fog.strokes.length,
    };
    setDebugContext("room", {
      joined: session.joined,
      view: session.view,
      status: session.status,
      ...next,
      placedCount: session.placed.length,
      tokenCount: session.tokens.length,
    });
    const prev = prevRef.current;
    if (prev) {
      if (prev.mapId !== next.mapId || prev.sceneId !== next.sceneId) {
        recordDebugEvent("scene", { mapId: next.mapId, sceneId: next.sceneId });
      }
      if (prev.peeking !== next.peeking) {
        recordDebugEvent("peek", { peeking: next.peeking });
      }
      if (prev.tool !== next.tool) {
        recordDebugEvent("tool", { tool: next.tool });
      }
      if (prev.fogFilled !== next.fogFilled || prev.fogStrokes !== next.fogStrokes) {
        recordDebugEvent("fog", { filled: next.fogFilled, strokes: next.fogStrokes });
      }
    }
    prevRef.current = next;
  }, [
    session.joined,
    session.view,
    session.status,
    session.mapId,
    sceneId,
    session.tool.active,
    session.peeking,
    session.fog.filled,
    session.fog.strokes.length,
    session.placed.length,
    session.tokens.length,
  ]);

  return (
    <>
      <div inert={!session.joined} data-view={session.view}>
        <MapView
          mapId={session.mapId}
          grid={session.shownGrid}
          ripples={session.ripples}
          onRipple={session.sendRipple}
          onExpireRipples={session.pruneRipples}
          pull={session.pull}
          onViewChange={session.onViewChange}
          onCreateScenes={session.createScenes}
          onShowScene={session.showScene}
          onSceneFromMap={session.sceneFromMap}
          tokens={session.tokens}
          placed={session.placed}
          onPlaceToken={session.placeToken}
          onMoveTokens={session.moveTokens}
          onRemoveTokens={session.removeTokens}
          onSetTokensHidden={session.setTokensHidden}
          canSeeHidden={canSeeHidden(session.view) && !session.peeking}
          fog={session.fog}
          fogReveal={session.fogReveal}
          fogRadius={session.fogRadius}
          fogPreview={session.fogPreview}
          canEditFog={session.fogEnabled && !session.peeking}
          onAddFogStroke={session.addFogStroke}
          tool={session.tool.active}
          locked={!session.joined}
        />
        <div className="pointer-events-none fixed inset-0">
          <div className="pointer-events-auto absolute top-3 left-3 flex flex-col items-start gap-2">
            <PartyPill players={session.players} onPullPlayer={session.pullPlayer} />
            <ToolDock
              active={session.tool.active}
              onChoose={session.tool.choose}
              canUndo={session.history.canUndo}
              canRedo={session.history.canRedo}
              onUndo={session.undo}
              onRedo={session.redo}
              scenes={session.scenes.all}
              maps={session.maps}
              tokens={session.tokens}
              currentSceneId={session.scenes.current}
              searchOpen={session.searchOpen}
              onSearchOpenChange={session.setSearchOpen}
              controlsOpen={session.controlsOpen}
              onControlsOpenChange={session.setControlsOpen}
              fogEnabled={session.fogEnabled}
              fogRadius={session.fogRadius}
              onFogRadiusChange={session.setClampedFogRadius}
              onFogCoverAll={session.coverAllFog}
              onFogRevealAll={session.revealAllFog}
            />
          </div>
          <AssetRail
            scenes={session.scenes.all}
            current={session.scenes.current}
            maps={session.maps}
            tokens={session.tokens}
            borders={session.borders}
            inSceneTokenIds={session.inSceneTokenIds}
            onCreateToken={session.createToken}
            onCreateBorder={session.createBorder}
            sceneGrid={session.sceneGrid}
            onSetGrid={session.setSceneGrid}
            onResetGrid={session.resetSceneGrid}
            onSizeToken={session.sizeToken}
            onRenameToken={session.renameToken}
            onSetTokenCollections={session.setTokenCollections}
            onSetSceneCollections={session.setSceneCollections}
            onSetMapCollections={session.setMapCollections}
            onAddVariants={session.addVariants}
            onRemoveVariant={session.removeVariant}
            tokenUsage={session.tokenUsage}
            onDeleteScene={session.deleteScene}
            onDeleteToken={session.deleteToken}
            onSetMapGrid={session.setMapGrid}
            onDeleteMap={session.deleteMap}
            locked={!session.joined}
          />
          {session.status === "reconnecting" && <Notice top>Reconnecting…</Notice>}
          {session.outdated && <Notice alert>This page is out of date. Refresh to update it.</Notice>}
          {debug.hasError && !session.outdated && (
            <Notice top alert interactive>
              <span className="flex flex-wrap items-center gap-2">
                <span>Something went wrong rendering the map.</span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={debug.reportStatus === "sending"}
                  onClick={() => void debug.submitReport()}
                >
                  {debug.reportStatus === "sending"
                    ? "Saving…"
                    : typeof debug.reportStatus === "object" && "savedId" in debug.reportStatus
                      ? `Saved (${debug.reportStatus.savedId})`
                      : typeof debug.reportStatus === "object" && "error" in debug.reportStatus
                        ? "Retry report"
                        : "Report issue"}
                </Button>
                <Button size="xs" variant="outline" onClick={debug.copyReport}>
                  {debug.copied ? "Copied" : "Copy debug info"}
                </Button>
                <Button size="xs" variant="ghost" onClick={debug.dismissError}>
                  Dismiss
                </Button>
              </span>
            </Notice>
          )}
        </div>
      </div>
      {session.status !== "idle" && <NamePrompt onName={session.join} />}
      {session.status === "idle" && (
        <div className="pointer-events-none fixed inset-0">
          <Notice alert interactive>
            <span className="flex flex-wrap items-center gap-3">
              <span>Disconnected due to inactivity.</span>
              <Button size="xs" variant="outline" onClick={reload}>
                Reload
              </Button>
            </span>
          </Notice>
        </div>
      )}
    </>
  );
}
