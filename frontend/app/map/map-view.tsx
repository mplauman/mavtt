"use client";

import { type DragEvent as ReactDragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { hasFiles, useFileDrag } from "../drop/file-drag";
import { SCENE_DRAG_TYPE, TOKEN_DRAG_TYPE, assetName, droppedId, isDrag } from "../rail/assets";
import type { Placed, TokenSummary } from "../room/room";
import { type Alignment } from "./align";
import { AlignDialog } from "./align-dialog";
import { type Camera, type Point, screenToMap } from "./camera";
import { type Grid } from "./grid";
import { type DrawnToken, MapCanvas } from "./map-canvas";
import { onFootprint, placedMatrix } from "./placed";
import { Notice } from "./notice";
import { type Ripple } from "./ripple";
import { type Ruler, rulerLabel } from "./ruler";
import { DEFAULT_TOOL, type Tool } from "../tools/tools";
import { IMAGE_TYPES, MAX_MAP_BYTES, type UploadError, fetchMap, uploadMap } from "./upload";

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

/**
 * An uploaded map to make (or reuse) a scene for, with its aligned grid, or
 * `null` to keep the grid it has, and the name a new scene gets.
 */
export type NewScene = { mapId: Uint8Array; grid: Grid | null; current: boolean; name: string };

const nameOf = (image: Blob) => (image instanceof File ? assetName(image.name) : "");

/** New images being aligned, and the ids the room gave them. */
type Dropped = { images: Blob[]; ids: Map<Blob, Uint8Array> };

type Props = {
  /** The room's map id, `null` if it has none, `undefined` until known. */
  mapId: string | null | undefined;
  /** The grid of map `mapId`. */
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
  /** Called with the scenes to make or switch to once a drop is handled. */
  onCreateScenes?: (scenes: NewScene[]) => void;
  /** Called with the id of a scene dragged from the Asset Rail onto the map. */
  onShowScene?: (id: string) => void;
  /** Every token, to draw the placed ones. */
  tokens?: TokenSummary[];
  /** The tokens placed on map `mapId`'s scene. */
  placed?: Placed[];
  /** Called when a token is dragged from the Asset Rail onto the map, with where it landed in map pixels. */
  onPlaceToken?: (tokenId: string, at: Point) => void;
  /**
   * Called as a placed token is dragged, with where the middle of its
   * footprint is now in map pixels, and `done` on the last move.
   */
  onMoveToken?: (placedId: string, at: Point, done: boolean) => void;
  /** What dragging the map does: pan and move tokens, or measure with a ruler only this page sees. */
  tool?: Tool;
};

/**
 * The room's map, filling the page. Images dropped anywhere are uploaded; a
 * map the room already has switches everyone to its scene, and new ones open
 * the alignment dialog, becoming scenes once it is confirmed. Drops another
 * surface has handled (e.g. the Asset Rail's) are left alone. A scene dragged
 * from the Asset Rail onto the map is shown to everyone, and a token dragged
 * onto it is placed where it lands, drawn to the map's grid. Placed tokens are
 * dragged by their footprints; elsewhere, dragging pans. With the ruler,
 * dragging measures instead, until released.
 */
export function MapView({
  mapId,
  grid = null,
  ripples,
  onRipple,
  onExpireRipples,
  onCreateScenes,
  onShowScene,
  tokens = [],
  placed = [],
  onPlaceToken,
  onMoveToken,
  tool = DEFAULT_TOOL,
}: Props) {
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const dragging = useFileDrag();
  const [dropped, setDropped] = useState<Dropped | null>(null);
  // Read by the window's drop listener, which is registered once: whether a
  // drop is still being uploaded or aligned.
  const busy = useRef(false);
  const createScenes = useRef(onCreateScenes);
  // The view onto the map, once its image is shown, to place dropped tokens.
  const camera = useRef<Camera | null>(null);
  const onCamera = useCallback((next: Camera) => {
    camera.current = next;
  }, []);
  // Whether map `mapId`'s own image is up, so its grid and tokens can be drawn over it.
  const shown = !!mapId && image?.id === mapId;

  // The placed token being dragged: how far its middle is from the pointer,
  // and where it was last moved to.
  const held = useRef<{ id: string; offset: Point; last: Point | null } | null>(null);

  // The ruler being dragged, in map pixels.
  const [ruler, setRuler] = useState<Ruler | null>(null);

  const grab = (at: Point) => {
    if (tool !== "ruler") return grabToken(at);
    if (!shown || !grid) return false;
    setRuler({ from: at, to: at });
    return true;
  };

  // Only one of the ruler and a token is ever grabbed.
  const drag = (at: Point) => {
    dragToken(at);
    setRuler((r) => r && { from: r.from, to: at });
  };

  const release = () => {
    dropToken();
    setRuler(null);
  };

  const grabToken = (at: Point) => {
    if (!shown || !grid || !onMoveToken) return false;
    // The topmost token, drawn last, is grabbed first.
    const hit = placed.findLast((p) => {
      const token = tokens.find((t) => t.id === p.tokenId);
      return token && placedMatrix(grid.transform, token, p) && onFootprint(grid.transform, token, p, at);
    });
    if (!hit) return false;
    held.current = { id: hit.id, offset: { x: hit.x - at.x, y: hit.y - at.y }, last: null };
    return true;
  };

  const dragToken = (at: Point) => {
    const token = held.current;
    if (!token) return;
    token.last = { x: at.x + token.offset.x, y: at.y + token.offset.y };
    onMoveToken?.(token.id, token.last, false);
  };

  const dropToken = () => {
    const token = held.current;
    held.current = null;
    // A token pressed without moving stays put, and sends nothing.
    if (token?.last) onMoveToken?.(token.id, token.last, true);
  };

  const measured = useMemo(() => {
    const label = shown && grid && ruler && rulerLabel(grid, ruler);
    return label && ruler ? { ...ruler, label } : null;
  }, [shown, grid, ruler]);

  const drawn = useMemo<DrawnToken[]>(() => {
    if (!shown || !grid) return [];
    return placed.flatMap((p) => {
      const token = tokens.find((t) => t.id === p.tokenId);
      const matrix = token && placedMatrix(grid.transform, token, p);
      return token && matrix ? [{ id: p.id, src: `/api/token/${token.imageId}`, matrix }] : [];
    });
  }, [shown, grid, placed, tokens]);

  useEffect(() => {
    createScenes.current = onCreateScenes;
  }, [onCreateScenes]);

  useEffect(() => {
    if (!mapId) return;
    const controller = new AbortController();
    fetchMap(mapId, controller.signal)
      .then((blob) => setImage({ id: mapId, blob }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailedId(mapId);
        }
      });
    return () => controller.abort();
  }, [mapId]);

  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = async (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Already handled by a surface the files were dropped on.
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
      const known: Uint8Array[] = [];
      for (const image of images) {
        const result = await uploadMap(image);
        if (!result.ok) {
          busy.current = false;
          setUploading(false);
          setUploadError(uploadMessages[result.error]);
          return;
        }
        if (result.hasScene) known.push(result.id);
        else ids.set(image, result.id);
      }
      setUploading(false);

      const fresh = images.filter((image) => ids.has(image));
      if (fresh.length > 0) {
        // Maps the room already has stay as they are; only new ones are aligned.
        setDropped({ images: fresh, ids });
      } else {
        busy.current = false;
        // Switch to the first map's existing scene, keeping its grid. The
        // room announces it, to this page too.
        createScenes.current?.([{ mapId: known[0], grid: null, current: true, name: "" }]);
      }
    };

    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const finishAligning = () => {
    busy.current = false;
    setDropped(null);
  };

  const confirm = (aligned: Alignment<Blob>[]) => {
    const ids = dropped?.ids;
    finishAligning();
    if (!ids || aligned.length === 0) return;
    // The room announces whichever scene became current, to this page too.
    createScenes.current?.(
      aligned.flatMap(({ image, grid: alignedGrid, current }) => {
        const id = ids.get(image);
        return id ? [{ mapId: id, grid: alignedGrid, current, name: nameOf(image) }] : [];
      }),
    );
  };

  // Tokens can only land on a map that is shown.
  const accepts = (event: ReactDragEvent) =>
    isDrag(event.dataTransfer, SCENE_DRAG_TYPE) || (shown && isDrag(event.dataTransfer, TOKEN_DRAG_TYPE));

  const onAssetDragOver = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = isDrag(event.dataTransfer, TOKEN_DRAG_TYPE) ? "copy" : "move";
  };

  const onAssetDrop = (event: ReactDragEvent) => {
    if (!accepts(event)) return;
    event.preventDefault();
    // The room announces the change, to this page too.
    const sceneId = droppedId(event.dataTransfer, SCENE_DRAG_TYPE);
    if (sceneId) onShowScene?.(sceneId);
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
          // Until the new map's image arrives the old one stays up; don't
          // draw the new map's grid or tokens over it.
          grid={shown ? grid : null}
          tokens={drawn}
          ripples={ripples}
          onRipple={onRipple}
          onExpireRipples={onExpireRipples}
          onCameraChange={onCamera}
          onGrab={grab}
          onGrabMove={drag}
          onGrabEnd={release}
          ruler={measured}
          crosshair={tool === "ruler"}
        />
      )}
      {mapId === null && <Notice>Drop an image anywhere to use it as the map.</Notice>}
      {mapId && failedId === mapId && <Notice alert>Could not load the map.</Notice>}
      {dragging && !dropped && <Notice>Drop to add a map</Notice>}
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
      {dropped && <AlignDialog images={dropped.images} onConfirm={confirm} onCancel={finishAligning} />}
    </div>
  );
}
