"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type DragEvent as ReactDragEvent, useCallback, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useFileDrag } from "../drop/file-drag";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, droppedId, droppedMapId, isDrag } from "../rail/assets";
import type { Placed, TokenMove, TokenSummary } from "../room/room";
import { DEFAULT_TOOL, type Tool } from "../tools/tools";
import { AlignDialog } from "./align-dialog";
import { type Camera, type Point, type Size, cameraCenter, screenToMap } from "./camera";
import { DEFAULT_FOG_RADIUS, EMPTY_FOG, type FogPoint, type FogState } from "./fog";
import { type Grid } from "./grid";
import { MapCanvas } from "./map-canvas";
import { Notice } from "./notice";
import { type Ripple } from "./ripple";
import { useMapInteraction } from "./use-map-interaction";
import { type NewScene, useMapDropUpload, useMapImage } from "./use-map-upload";

export type { NewScene } from "./use-map-upload";
export { DELETE_KEYS, TOGGLE_HIDDEN_KEY } from "./use-map-interaction";

type Props = {
  mapId: string | null | undefined;
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  pull?: (Camera & { id: number }) | null;
  onViewChange?: (view: Camera) => void;
  onCreateScenes?: (scenes: NewScene[]) => void;
  onShowScene?: (id: string) => void;
  onSceneFromMap?: (mapId: string) => void;
  tokens?: TokenSummary[];
  placed?: Placed[];
  onPlaceToken?: (tokenId: string, at: Point) => void;
  onMoveTokens?: (moves: TokenMove[], done: boolean) => void;
  onRemoveTokens?: (placedIds: string[]) => void;
  onSetTokensHidden?: (placedIds: string[], hidden: boolean) => void;
  canSeeHidden?: boolean;
  fog?: FogState;
  fogReveal?: boolean;
  fogRadius?: number;
  fogPreview?: boolean;
  canEditFog?: boolean;
  onAddFogStroke?: (stroke: { reveal: boolean; radius: number; points: FogPoint[] }) => void;
  tool?: Tool;
  locked?: boolean;
};

export function MapView({
  mapId,
  grid = null,
  ripples,
  onRipple,
  onExpireRipples,
  pull = null,
  onViewChange,
  onCreateScenes,
  onShowScene,
  onSceneFromMap,
  tokens = [],
  placed = [],
  onPlaceToken,
  onMoveTokens,
  onRemoveTokens,
  onSetTokensHidden,
  canSeeHidden = false,
  fog = EMPTY_FOG,
  fogReveal = true,
  fogRadius = DEFAULT_FOG_RADIUS,
  fogPreview = false,
  canEditFog = false,
  onAddFogStroke,
  tool = DEFAULT_TOOL,
  locked = false,
}: Props) {
  const { image, failedId, shown } = useMapImage(mapId);
  const dragging = useFileDrag(!locked);
  const { uploading, uploadError, dropped, finishAligning, confirm } = useMapDropUpload({
    locked,
    onCreateScenes,
  });

  const camera = useRef<Camera | null>(null);
  const [cameraState, setCameraState] = useState<Camera | null>(null);
  const viewSize = useRef<Size>({ width: 0, height: 0 });
  const [viewSizeState, setViewSizeState] = useState<Size | null>(null);
  const reportView = useCallback(() => {
    if (camera.current && viewSize.current.width > 0 && viewSize.current.height > 0) {
      onViewChange?.(cameraCenter(camera.current, viewSize.current));
    }
  }, [onViewChange]);
  const onCamera = useCallback(
    (next: Camera) => {
      camera.current = next;
      setCameraState(next);
      reportView();
    },
    [reportView],
  );
  const onViewSize = useCallback(
    (size: Size) => {
      viewSize.current = size;
      setViewSizeState(size);
      reportView();
    },
    [reportView],
  );
  const viewportCenter = useMemo(() => {
    if (!cameraState || !viewSizeState || viewSizeState.width <= 0 || viewSizeState.height <= 0) return null;
    return screenToMap(cameraState, {
      x: viewSizeState.width / 2,
      y: viewSizeState.height / 2,
    });
  }, [cameraState, viewSizeState]);

  const {
    grab,
    drag,
    release,
    hover,
    tap,
    marquee,
    outlines,
    measured,
    drawn,
    tokenActions,
    renderedFog,
    fogBrush,
    clearHovered,
    toggleTokenHidden,
  } = useMapInteraction({
    mapId,
    shown,
    grid,
    tokens,
    placed,
    viewportCenter,
    cameraState,
    tool,
    locked,
    dragging,
    canSeeHidden,
    canEditFog,
    fog,
    fogReveal,
    fogRadius,
    fogPreview,
    onMoveTokens,
    onRemoveTokens,
    onSetTokensHidden,
    onAddFogStroke,
  });

  const accepts = (event: ReactDragEvent) =>
    isDrag(event.dataTransfer, SCENE_DRAG_TYPE) ||
    isDrag(event.dataTransfer, MAP_DRAG_TYPE) ||
    (shown && isDrag(event.dataTransfer, TOKEN_DRAG_TYPE));

  const onAssetDragOver = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = isDrag(event.dataTransfer, SCENE_DRAG_TYPE) ? "move" : "copy";
  };

  const onAssetDrop = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    const sceneId = droppedId(event.dataTransfer, SCENE_DRAG_TYPE);
    if (sceneId) onShowScene?.(sceneId);
    const droppedMap = droppedMapId(event.dataTransfer);
    if (droppedMap) onSceneFromMap?.(droppedMap);
    const tokenId = droppedId(event.dataTransfer, TOKEN_DRAG_TYPE);
    if (tokenId && camera.current) {
      const rect = event.currentTarget.getBoundingClientRect();
      const at = screenToMap(camera.current, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      onPlaceToken?.(tokenId, at);
    }
  };

  return (
    <div
      data-testid="map-view"
      className="fixed inset-0 bg-background text-foreground"
      onDragOver={onAssetDragOver}
      onDrop={onAssetDrop}
    >
      {mapId !== undefined && (
        <MapCanvas
          image={mapId && image ? image.blob : null}
          grid={shown ? grid : null}
          tokens={drawn}
          ripples={ripples}
          onRipple={onRipple}
          onExpireRipples={onExpireRipples}
          onCameraChange={onCamera}
          onViewSizeChange={onViewSize}
          pull={pull}
          onGrab={grab}
          onGrabMove={drag}
          onGrabEnd={release}
          onTap={tap}
          onHover={hover}
          ruler={measured}
          crosshair={tool === "ruler" || tool === "fog"}
          outlines={outlines}
          marquee={marquee}
          fog={renderedFog}
          fogAlpha={canSeeHidden ? 0.55 : 1}
          fogBrush={fogBrush}
          locked={locked}
        />
      )}
      {tokenActions.map(({ id, hidden, left, top }) => (
        <div
          key={id}
          data-token-action
          className="absolute -translate-x-full -translate-y-full pb-1"
          style={{ left, top }}
          onPointerLeave={() => clearHovered(id)}
        >
          <Button
            variant="secondary"
            size="icon-xs"
            aria-label={hidden ? "Show token" : "Hide token"}
            aria-pressed={hidden}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              toggleTokenHidden(id, hidden);
            }}
          >
            {hidden ? <EyeOffIcon /> : <EyeIcon />}
          </Button>
        </div>
      ))}
      {mapId === null && <Notice>Drop an image anywhere to use it as the map.</Notice>}
      {mapId && failedId === mapId && <Notice alert>Could not load the map.</Notice>}
      {dragging && !dropped && <Notice>Drop to add a map</Notice>}
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
      {dropped && <AlignDialog images={dropped.images} onConfirm={confirm} onCancel={finishAligning} />}
    </div>
  );
}
