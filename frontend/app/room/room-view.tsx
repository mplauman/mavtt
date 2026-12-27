"use client";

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
        </div>
      </div>
      <NamePrompt onName={session.join} />
    </>
  );
}
