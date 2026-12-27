"use client";

import { cn } from "cn";
import { ImagesIcon, PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import { mapThumbUrl, tokenThumbUrl } from "../api";
import { useFileDrag } from "../drop/file-drag";
import type { Grid } from "../map/grid";
import type {
  BorderSummary,
  MapSummary,
  NewBorder,
  NewToken,
  NewVariant,
  SceneSummary,
  TokenFit,
  TokenSummary,
  TokenUsage,
} from "../room/room";
import { AssetDialogs } from "./asset-dialogs";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE } from "./assets";
import {
  type RailFocus,
  availableCollections,
  filterByCollection,
  filterTokens,
  loadFocus,
  resolveFocus,
  saveFocus,
} from "./focus";
import { FocusMenu } from "./focus-menu";
import { Asset, AssetCollections, RailSection, TOKEN_ID_ATTRIBUTE, Variants } from "./rail-asset";
import { type OpenSections, type Section, loadSections, saveSections } from "./sections";
import { useAssetActions } from "./use-asset-actions";

type Props = {
  scenes: SceneSummary[];
  current: string | null;
  maps?: MapSummary[];
  tokens?: TokenSummary[];
  borders?: BorderSummary[];
  inSceneTokenIds?: ReadonlySet<string>;
  onCreateToken?: (token: NewToken) => void;
  onCreateBorder?: (border: NewBorder) => void;
  sceneGrid?: (sceneId: string) => Grid | null;
  onSetGrid?: (sceneId: string, grid: Grid) => void;
  onResetGrid?: (sceneId: string) => void;
  onSizeToken?: (tokenId: string, fit: TokenFit) => void;
  onRenameToken?: (tokenId: string, name: string) => void;
  onSetTokenCollections?: (tokenIds: string[], collections: string[]) => void;
  onSetSceneCollections?: (sceneId: string, collections: string[]) => void;
  onSetMapCollections?: (mapId: string, collections: string[]) => void;
  onAddVariants?: (tokenId: string, variants: NewVariant[]) => void;
  onRemoveVariant?: (tokenId: string, variantId: string) => void;
  tokenUsage?: (tokenId: string, variantId?: string) => TokenUsage;
  onDeleteScene?: (sceneId: string) => void;
  onDeleteToken?: (tokenId: string) => void;
  onSetMapGrid?: (mapId: string, grid: Grid) => void;
  onDeleteMap?: (mapId: string) => void;
  locked?: boolean;
};

const EMPTY_TOKEN_IDS: ReadonlySet<string> = new Set();

function EmptyFocus({ label, onReset }: { label: string; onReset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 py-2 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <Button variant="outline" size="xs" onClick={onReset}>
        Show all
      </Button>
    </div>
  );
}

export function AssetRail({
  scenes,
  current,
  maps = [],
  tokens = [],
  borders = [],
  inSceneTokenIds = EMPTY_TOKEN_IDS,
  onCreateToken,
  onCreateBorder,
  sceneGrid,
  onSetGrid,
  onResetGrid,
  onSizeToken,
  onRenameToken,
  onSetTokenCollections,
  onSetSceneCollections,
  onSetMapCollections,
  onAddVariants,
  onRemoveVariant,
  tokenUsage,
  onDeleteScene,
  onDeleteToken,
  onSetMapGrid,
  onDeleteMap,
  locked = false,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [sections, setSections] = useState<OpenSections>(() => loadSections());
  const [focus, setFocus] = useState<RailFocus>(() => loadFocus());
  const [focusOpen, setFocusOpen] = useState(false);
  const [focusQuery, setFocusQuery] = useState("");
  const importing = useFileDrag(!locked);

  const actions = useAssetActions({
    tokens,
    locked,
    sceneGrid,
    onCreateToken,
    onAddVariants,
    onRemoveVariant,
    onDeleteScene,
    onDeleteToken,
    onDeleteMap,
  });

  const open = expanded || importing;
  const listClass = open ? "grid grid-cols-4 gap-2" : "grid grid-cols-2 gap-2";
  const effectiveFocus = resolveFocus(focus, tokens, scenes, maps);
  const collections = availableCollections(tokens, scenes, maps);
  const collectionNames = collections.map((c) => c.name);
  const inSceneCount = tokens.filter((t) => inSceneTokenIds.has(t.id)).length;
  const visibleScenes = filterByCollection(scenes, effectiveFocus);
  const visibleMaps = filterByCollection(maps, effectiveFocus);
  const visibleTokens = filterTokens(tokens, effectiveFocus, inSceneTokenIds, scenes, maps);

  const chooseFocus = (next: RailFocus) => {
    setFocus(next);
    saveFocus(next);
    setFocusOpen(false);
    setFocusQuery("");
  };

  const toggle = (section: Section) => {
    const next = { ...sections, [section]: !sections[section] };
    setSections(next);
    saveSections(next);
  };

  return (
    <TooltipProvider>
      <aside
        aria-label="Asset Rail"
        className={cn(
          "pointer-events-auto absolute top-0 right-0 bottom-0 flex flex-col items-end gap-2 bg-background/80 p-2 shadow-md ring-1 ring-foreground/10 backdrop-blur-sm",
          open ? "w-64" : "w-32",
          actions.over && "ring-2 ring-primary",
        )}
        onDragOver={actions.onDragOver}
        onDragLeave={actions.onDragLeave}
        onDrop={actions.onDrop}
      >
        <div className="flex w-full items-center justify-between gap-1">
          <FocusMenu
            focus={effectiveFocus}
            open={open}
            popoverOpen={focusOpen}
            onPopoverOpenChange={(next) => {
              setFocusOpen(next);
              if (!next) setFocusQuery("");
            }}
            query={focusQuery}
            onQueryChange={setFocusQuery}
            totalCount={tokens.length + scenes.length + maps.length}
            inSceneCount={inSceneCount}
            collections={collections}
            onSelect={chooseFocus}
          />
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  href="/assets/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open Asset Manager"
                  className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                >
                  <ImagesIcon />
                </a>
              </TooltipTrigger>
              <TooltipContent side="left">Manage assets</TooltipContent>
            </Tooltip>
            <Button
              variant="ghost"
              size="icon"
              aria-label={expanded ? "Collapse Asset Rail" : "Expand Asset Rail"}
              aria-expanded={expanded}
              className="shrink-0"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
            </Button>
          </div>
        </div>
        {importing && (
          <p
            className={cn(
              "w-full rounded-md border border-dashed p-3 text-center text-sm text-muted-foreground",
              actions.over && "border-primary text-foreground",
            )}
          >
            {actions.overToken ? "Drop to add variants to this token" : "Drop images here to add tokens"}
          </p>
        )}
        <div className="flex min-h-0 w-full flex-col gap-2 overflow-y-auto">
          {scenes.length > 0 && (
            <RailSection name="Scenes" open={sections.scenes} onToggle={() => toggle("scenes")}>
              {visibleScenes.length > 0 ? (
                <ul aria-label="Scenes" className={listClass}>
                  {visibleScenes.map((scene) => {
                    const sceneName = scene.name || "Untitled scene";
                    return (
                      <Asset
                        key={scene.id}
                        name={sceneName}
                        onEdit={onSetGrid && (() => actions.editScene(scene))}
                        onDelete={
                          onDeleteScene &&
                          (() => actions.setDeleting({ kind: "scene", id: scene.id, name: sceneName, usage: null }))
                        }
                        extra={
                          open &&
                          onSetSceneCollections && (
                            <AssetCollections
                              name={sceneName}
                              collections={scene.collections}
                              suggestions={collectionNames}
                              onChange={(next) => onSetSceneCollections(scene.id, next)}
                            />
                          )
                        }
                        draggable
                        aria-current={scene.id === current ? "true" : undefined}
                        className="cursor-grab active:cursor-grabbing"
                        onDragStart={(event) => {
                          event.dataTransfer.setData(SCENE_DRAG_TYPE, scene.id);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setExpanded(false)}
                      >
                        <Image
                          src={mapThumbUrl(scene.mapId)}
                          alt=""
                          width={40}
                          height={40}
                          unoptimized
                          draggable={false}
                          className={cn(
                            "size-10 shrink-0 rounded object-cover ring-1 ring-foreground/10",
                            scene.id === current && "ring-2 ring-primary",
                          )}
                        />
                      </Asset>
                    );
                  })}
                </ul>
              ) : (
                <EmptyFocus label="No matching scenes" onReset={() => chooseFocus({ kind: "all" })} />
              )}
            </RailSection>
          )}
          {maps.length > 0 && (
            <RailSection name="Maps" open={sections.maps} onToggle={() => toggle("maps")}>
              {visibleMaps.length > 0 ? (
                <ul aria-label="Maps" className={listClass}>
                  {visibleMaps.map((map) => {
                    const mapName = map.name || "Untitled map";
                    return (
                      <Asset
                        key={map.id}
                        name={mapName}
                        onEdit={onSetMapGrid && (() => actions.editMap(map))}
                        onDelete={
                          onDeleteMap &&
                          (() =>
                            actions.setDeleting({
                              kind: "map",
                              id: map.id,
                              name: mapName,
                              scenes: scenes.filter((scene) => scene.mapId === map.id).length,
                            }))
                        }
                        extra={
                          open &&
                          onSetMapCollections && (
                            <AssetCollections
                              name={mapName}
                              collections={map.collections}
                              suggestions={collectionNames}
                              onChange={(next) => onSetMapCollections(map.id, next)}
                            />
                          )
                        }
                        draggable
                        className="cursor-grab active:cursor-grabbing"
                        onDragStart={(event) => {
                          event.dataTransfer.setData(MAP_DRAG_TYPE, map.id);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                        onDragEnd={() => setExpanded(false)}
                      >
                        <Image
                          src={mapThumbUrl(map.id)}
                          alt=""
                          width={40}
                          height={40}
                          unoptimized
                          draggable={false}
                          className="size-10 shrink-0 rounded object-cover ring-1 ring-foreground/10"
                        />
                      </Asset>
                    );
                  })}
                </ul>
              ) : (
                <EmptyFocus label="No matching maps" onReset={() => chooseFocus({ kind: "all" })} />
              )}
            </RailSection>
          )}
          {tokens.length > 0 && (
            <RailSection
              name="Tokens"
              open={sections.tokens || importing}
              onToggle={() => toggle("tokens")}
            >
              {visibleTokens.length > 0 ? (
                <ul aria-label="Tokens" className={listClass}>
                  {visibleTokens.map((token) => (
                    <Asset
                      key={token.id}
                      name={token.name || "Untitled token"}
                      onEdit={onSizeToken && (() => actions.editToken(token))}
                      onDelete={
                        onDeleteToken &&
                        (() =>
                          actions.setDeleting({
                            kind: "token",
                            id: token.id,
                            name: token.name || "Untitled token",
                            usage: tokenUsage?.(token.id) ?? null,
                          }))
                      }
                      extra={
                        <>
                          {open && onSetTokenCollections && (
                            <AssetCollections
                              name={token.name || "Untitled token"}
                              collections={token.collections}
                              suggestions={collectionNames}
                              onChange={(next) => onSetTokenCollections([token.id], next)}
                            />
                          )}
                          {token.variants.length > 1 && (
                            <Variants
                              token={token}
                              onRemove={
                                onRemoveVariant &&
                                ((variantId) =>
                                  actions.setDeleting({
                                    kind: "variant",
                                    id: variantId,
                                    tokenId: token.id,
                                    name: token.name || "Untitled token",
                                    usage: tokenUsage?.(token.id, variantId) ?? null,
                                  }))
                              }
                            />
                          )}
                        </>
                      }
                      {...{ [TOKEN_ID_ATTRIBUTE]: token.id }}
                      draggable
                      className={cn(
                        "cursor-grab active:cursor-grabbing",
                        actions.overToken === token.id && "ring-2 ring-primary",
                      )}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(TOKEN_DRAG_TYPE, token.id);
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      onDragEnd={() => setExpanded(false)}
                    >
                      <Image
                        src={tokenThumbUrl(token.variants[0]?.imageId ?? "")}
                        alt=""
                        width={40}
                        height={40}
                        unoptimized
                        draggable={false}
                        className="size-10 shrink-0 object-contain"
                      />
                    </Asset>
                  ))}
                </ul>
              ) : (
                <EmptyFocus label="No matching tokens" onReset={() => chooseFocus({ kind: "all" })} />
              )}
            </RailSection>
          )}
        </div>
      </aside>
      <AssetDialogs
        uploading={actions.uploading}
        uploadError={actions.uploadError}
        loadError={actions.loadError}
        editing={actions.editing}
        onCancelEdit={() => actions.setEditing(null)}
        deleting={actions.deleting}
        onCancelDelete={() => actions.setDeleting(null)}
        onConfirmDelete={actions.confirmDelete}
        sizing={actions.sizing}
        onCancelSizing={() => actions.setSizing(null)}
        onConfirmSizing={actions.confirmSizing}
        collections={collectionNames}
        effectiveFocus={effectiveFocus}
        borders={borders}
        onCreateBorder={onCreateBorder}
        onResetGrid={onResetGrid}
        onSetGrid={onSetGrid}
        onSetMapGrid={onSetMapGrid}
        onSizeToken={onSizeToken}
        onRenameToken={onRenameToken}
        onSetTokenCollections={onSetTokenCollections}
      />
    </TooltipProvider>
  );
}
