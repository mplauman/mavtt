"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { type DragEvent as ReactDragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { tokenImageUrl } from "../api";
import { hasFiles, useFileDrag } from "../drop/file-drag";
import { MAP_DRAG_TYPE, SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName, droppedId, droppedMapId, isDrag } from "../rail/assets";
import type { Placed, TokenMove, TokenSummary } from "../room/room";
import { type Alignment } from "./align";
import { AlignDialog } from "./align-dialog";
import { type Camera, type Point, type Size, cameraCenter, mapToScreen, screenToMap } from "./camera";
import {
  DEFAULT_FOG_RADIUS,
  EMPTY_FOG,
  type FogPoint,
  type FogState,
  type FogStroke,
  isFootprintCovered,
  simplifyPath,
} from "./fog";
import { type Grid } from "./grid";
import { type DrawnToken, type Keys, MapCanvas } from "./map-canvas";
import { type TokenShape, footprintCorners, onFootprint, placedMatrix, touchesRect } from "./placed";
import { Notice } from "./notice";
import { type Ripple } from "./ripple";
import { type Ruler, rulerLabel } from "./ruler";
import { DEFAULT_TOOL, type Tool, typing } from "../tools/tools";
import { IMAGE_TYPES, MAX_MAP_BYTES, type UploadError, fetchMap, uploadMap } from "./upload";

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

export type NewScene = { mapId: Uint8Array; grid: Grid | null; current: boolean; name: string };

export const DELETE_KEYS = ["Delete", "Backspace"];
export const TOGGLE_HIDDEN_KEY = "h";

const nameOf = (image: Blob) => (image instanceof File ? assetName(image.name) : "");

type Dropped = { images: Blob[]; ids: Map<Blob, Uint8Array> };

type Props = {
  mapId: string | null | undefined;
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  pull?: (Camera & { id: number }) | null;
  pullHere?: boolean;
  onPullHere?: (at: Point, scale: number) => void;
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
  pullHere = false,
  onPullHere,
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
  fogReveal = false,
  fogRadius = DEFAULT_FOG_RADIUS,
  canEditFog = false,
  onAddFogStroke,
  tool = DEFAULT_TOOL,
  locked = false,
}: Props) {
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dragging = useFileDrag(!locked);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const busy = useRef(false);
  const createScenes = useRef(onCreateScenes);
  const camera = useRef<Camera | null>(null);
  const [cameraState, setCameraState] = useState<Camera | null>(null);
  const viewSize = useRef<Size>({ width: 0, height: 0 });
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
      reportView();
    },
    [reportView],
  );
  const shown = !!mapId && image?.id === mapId;

  const held = useRef<{
    id: string;
    start: Point;
    grip: Point;
    shift: boolean;
    group: { id: string; from: Point }[];
    moves: TokenMove[] | null;
  } | null>(null);

  const [ruler, setRuler] = useState<Ruler | null>(null);
  const [marquee, setMarquee] = useState<Ruler | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [draftStroke, setDraftStroke] = useState<FogStroke | null>(null);
  const [brushAt, setBrushAt] = useState<Point | null>(null);

  const look = useCallback(
    (p: Placed): { shape: TokenShape; imageId: string } | null => {
      const token = tokens.find((t) => t.id === p.tokenId);
      const variant = token?.variants.find((v) => v.id === p.variantId);
      if (!token || !variant) return null;
      return { shape: { width: token.width, height: token.height, transform: variant.transform }, imageId: variant.imageId };
    },
    [tokens],
  );

  const tokenShape = useCallback(
    (p: Placed) => {
      const shape = look(p)?.shape;
      return grid && shape && placedMatrix(grid.transform, shape, p) ? shape : null;
    },
    [grid, look],
  );

  const visiblePlaced = useMemo(() => {
    if (canSeeHidden) return placed;
    return placed.filter((p) => {
      if (p.hidden) return false;
      if (!fog.filled && fog.strokes.length === 0) return true;
      const shape = tokenShape(p);
      if (!shape || !grid) return true;
      const corners = footprintCorners(grid.transform, shape, p);
      return !corners || !isFootprintCovered(fog, corners);
    });
  }, [canSeeHidden, placed, fog, tokenShape, grid]);

  const [selection, setSelection] = useState<{ mapId: string | null | undefined; ids: string[] }>({
    mapId,
    ids: [],
  });
  const selected = useMemo(
    () => (selection.mapId === mapId ? selection.ids.filter((id) => visiblePlaced.some((p) => p.id === id)) : []),
    [selection, mapId, visiblePlaced],
  );
  const select = (ids: string[]) => setSelection({ mapId, ids });

  const grab = (at: Point, keys: Keys) => {
    if (!shown || !grid) return false;
    if (tool === "ping" || pullHere) return false;
    if (tool === "fog" && canEditFog) {
      setBrushAt(at);
      setDraftStroke({
        id: "draft",
        reveal: keys.shift ? !fogReveal : fogReveal,
        radius: fogRadius,
        points: [at],
      });
      return true;
    }
    if (tool === "ruler") {
      setRuler({ from: at, to: at });
      return true;
    }
    const hit = visiblePlaced.findLast((p) => {
      const token = tokenShape(p);
      return token && onFootprint(grid.transform, token, p, at);
    });
    if (hit) {
      held.current = { id: hit.id, start: { x: hit.x, y: hit.y }, grip: at, shift: keys.shift, group: [], moves: null };
      return true;
    }
    if (keys.shift) {
      setMarquee({ from: at, to: at });
      return true;
    }
    return false;
  };

  const drag = (at: Point) => {
    if (draftStroke) {
      setBrushAt(at);
      setDraftStroke((prev) => {
        if (!prev) return null;
        const last = prev.points[prev.points.length - 1];
        const minStep = Math.max(2, prev.radius * 0.15);
        if (last && Math.hypot(at.x - last.x, at.y - last.y) < minStep) return prev;
        return { ...prev, points: [...prev.points, at] };
      });
      return;
    }
    const token = held.current;
    if (token) {
      if (!token.moves) {
        const ids = selected.includes(token.id) ? selected : token.shift ? [...selected, token.id] : [token.id];
        if (ids !== selected) select(ids);
        token.group = visiblePlaced.filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, from: { x: p.x, y: p.y } }));
      }
      const dx = at.x - token.grip.x;
      const dy = at.y - token.grip.y;
      token.moves = token.group.map((g) => ({ placedId: g.id, at: { x: g.from.x + dx, y: g.from.y + dy } }));
      setRuler({ from: token.start, to: { x: token.start.x + dx, y: token.start.y + dy } });
      onMoveTokens?.(token.moves, false);
      return;
    }
    setMarquee((m) => m && { from: m.from, to: at });
    setRuler((r) => r && { from: r.from, to: at });
  };

  const release = () => {
    if (draftStroke) {
      const points = simplifyPath(draftStroke.points, Math.max(1, draftStroke.radius * 0.08));
      onAddFogStroke?.({ reveal: draftStroke.reveal, radius: draftStroke.radius, points });
      setDraftStroke(null);
      return;
    }
    const token = held.current;
    held.current = null;
    if (token?.moves) onMoveTokens?.(token.moves, true);
    else if (token && token.shift) {
      select(selected.includes(token.id) ? selected.filter((id) => id !== token.id) : [...selected, token.id]);
    } else if (token) select([token.id]);
    if (marquee && grid) {
      const touched = visiblePlaced.filter((p) => {
        const shape = tokenShape(p);
        const corners = shape && footprintCorners(grid.transform, shape, p);
        return corners && touchesRect(corners, marquee.from, marquee.to);
      });
      select([...new Set([...selected, ...touched.map((p) => p.id)])]);
    }
    setMarquee(null);
    setRuler(null);
  };

  const hover = useCallback(
    (at: Point | null) => {
      if (tool === "fog" && canEditFog && shown && !locked && !dragging) {
        setBrushAt(at);
      } else {
        setBrushAt(null);
      }
      if (!at || !canSeeHidden || !shown || !grid || locked || dragging || tool !== "move") {
        setHoveredId(null);
        return;
      }
      const hit = visiblePlaced.findLast((p) => {
        const token = tokenShape(p);
        return token && onFootprint(grid.transform, token, p, at);
      });
      setHoveredId(hit?.id ?? null);
    },
    [canEditFog, canSeeHidden, shown, grid, locked, dragging, tool, visiblePlaced, tokenShape],
  );

  useEffect(() => {
    if (locked || selected.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (typing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (DELETE_KEYS.includes(event.key)) {
        event.preventDefault();
        onRemoveTokens?.(selected);
        return;
      }
      if (canSeeHidden && event.key.toLowerCase() === TOGGLE_HIDDEN_KEY && !event.repeat) {
        event.preventDefault();
        const targets = visiblePlaced.filter((p) => selected.includes(p.id));
        if (targets.length === 0) return;
        onSetTokensHidden?.(
          targets.map((p) => p.id),
          targets.some((p) => !p.hidden),
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [locked, selected, canSeeHidden, visiblePlaced, onRemoveTokens, onSetTokensHidden]);

  const tap = (at: Point, keys: Keys) => {
    if (pullHere) {
      onPullHere?.(at, camera.current?.scale ?? 1);
      return;
    }
    if (tool === "ping") {
      onRipple?.(at);
      return;
    }
    if (tool === "fog") return;
    if (!keys.shift) select([]);
  };

  const outlines = useMemo(() => {
    if (!shown || !grid) return [];
    return selected.flatMap((id) => {
      const p = visiblePlaced.find((q) => q.id === id);
      const shape = p && look(p)?.shape;
      const corners = p && shape && footprintCorners(grid.transform, shape, p);
      return corners ? [corners] : [];
    });
  }, [shown, grid, selected, visiblePlaced, look]);

  const measured = useMemo(() => {
    const label = shown && grid && ruler && rulerLabel(grid, ruler);
    return label && ruler ? { ...ruler, label } : null;
  }, [shown, grid, ruler]);

  const drawn = useMemo<DrawnToken[]>(() => {
    if (!shown || !grid) return [];
    return visiblePlaced.flatMap((p) => {
      const found = look(p);
      const matrix = found && placedMatrix(grid.transform, found.shape, p);
      return found && matrix ? [{ id: p.id, src: tokenImageUrl(found.imageId), matrix, hidden: p.hidden }] : [];
    });
  }, [shown, grid, visiblePlaced, look]);

  const tokenActions = useMemo(() => {
    if (!canSeeHidden || !shown || !grid || !cameraState || locked || dragging || tool !== "move") return [];
    const ids = [...new Set([...(hoveredId ? [hoveredId] : []), ...selected])];
    return ids.flatMap((id) => {
      const p = visiblePlaced.find((q) => q.id === id);
      const shape = p && look(p)?.shape;
      const corners = p && shape && footprintCorners(grid.transform, shape, p);
      if (!p || !corners) return [];
      const screen = corners.map((c) => mapToScreen(cameraState, c));
      return [
        {
          id: p.id,
          hidden: p.hidden,
          left: Math.max(...screen.map((c) => c.x)),
          top: Math.min(...screen.map((c) => c.y)),
        },
      ];
    });
  }, [canSeeHidden, shown, grid, cameraState, locked, dragging, tool, hoveredId, selected, visiblePlaced, look]);

  useEffect(() => {
    createScenes.current = onCreateScenes;
  }, [onCreateScenes]);

  useEffect(() => {
    if (!mapId) return;
    const controller = new AbortController();
    fetchMap(mapId, controller.signal)
      .then((blob) => {
        setImage({ id: mapId, blob });
        setFailedId(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailedId(mapId);
        }
      });
    return () => {
      controller.abort();
      setFailedId(null);
    };
  }, [mapId]);

  useEffect(() => {
    if (locked) return;
    const onDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = async (event: DragEvent) => {
      if (!hasFiles(event)) return;
      const claimed = event.defaultPrevented;
      event.preventDefault();
      if (claimed || busy.current) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      const images = files.filter((f) => IMAGE_TYPES.includes(f.type) && f.size <= MAX_MAP_BYTES);
      if (images.length === 0) {
        if (files.length > 0) {
          const tooLarge = files.some((f) => IMAGE_TYPES.includes(f.type));
          setUploadError(uploadMessages[tooLarge ? "too-large" : "unsupported"]);
        }
        return;
      }

      busy.current = true;
      setUploadError(null);
      setUploading(true);
      const ids = new Map<Blob, Uint8Array>();
      const known: { id: Uint8Array; image: Blob }[] = [];
      for (const image of images) {
        const result = await uploadMap(image, nameOf(image));
        if (!result.ok) {
          busy.current = false;
          setUploading(false);
          setUploadError(uploadMessages[result.error]);
          return;
        }
        if (result.hasScene) known.push({ id: result.id, image });
        else ids.set(image, result.id);
      }
      setUploading(false);

      const fresh = images.filter((image) => ids.has(image));
      if (known.length > 0) {
        createScenes.current?.(
          known.map(({ id, image }, i) => ({
            mapId: id,
            grid: null,
            current: fresh.length === 0 && i === 0,
            name: nameOf(image),
          })),
        );
      }
      if (fresh.length > 0) {
        setDropped({ images: fresh, ids });
      } else {
        busy.current = false;
      }
    };

    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [locked]);

  const finishAligning = () => {
    busy.current = false;
    setDropped(null);
  };

  const confirm = (aligned: Alignment<Blob>[]) => {
    const ids = dropped?.ids;
    finishAligning();
    if (!ids || aligned.length === 0) return;
    createScenes.current?.(
      aligned.flatMap(({ image, grid: alignedGrid, current }) => {
        const id = ids.get(image);
        return id ? [{ mapId: id, grid: alignedGrid, current, name: nameOf(image) }] : [];
      }),
    );
  };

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
    const mapId = droppedMapId(event.dataTransfer);
    if (mapId) onSceneFromMap?.(mapId);
    const tokenId = droppedId(event.dataTransfer, TOKEN_DRAG_TYPE);
    if (tokenId && camera.current) {
      const rect = event.currentTarget.getBoundingClientRect();
      const at = screenToMap(camera.current, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      onPlaceToken?.(tokenId, at);
    }
  };

  const renderedFog = useMemo(
    () => (draftStroke ? { filled: fog.filled, strokes: [...fog.strokes, draftStroke] } : fog),
    [fog, draftStroke],
  );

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
          crosshair={tool === "ruler" || tool === "ping" || tool === "fog" || pullHere}
          outlines={outlines}
          marquee={marquee}
          fog={renderedFog}
          fogAlpha={canSeeHidden ? 0.55 : 1}
          fogBrush={
            tool === "fog" && canEditFog && shown
              ? { radius: fogRadius, reveal: draftStroke?.reveal ?? fogReveal, at: brushAt }
              : null
          }
          locked={locked}
        />
      )}
      {tokenActions.map(({ id, hidden, left, top }) => (
        <div
          key={id}
          data-token-action
          className="absolute -translate-x-full -translate-y-full pb-1"
          style={{ left, top }}
          onPointerLeave={() => {
            if (hoveredId === id) setHoveredId(null);
          }}
        >
          <Button
            variant="secondary"
            size="icon-xs"
            aria-label={hidden ? "Show token" : "Hide token"}
            aria-pressed={hidden}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const targets = selected.includes(id) ? selected : [id];
              onSetTokensHidden?.(targets, !hidden);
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
