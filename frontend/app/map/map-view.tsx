"use client";

import { type DragEvent as ReactDragEvent, useEffect, useRef, useState } from "react";

import { droppedScene, isSceneDrag, sceneName } from "../rail/scenes";
import { type Alignment } from "./align";
import { AlignDialog } from "./align-dialog";
import { type Point } from "./camera";
import { type Grid } from "./grid";
import { MapCanvas } from "./map-canvas";
import { Notice } from "./notice";
import { type Ripple } from "./ripple";
import { MAX_MAP_BYTES, type UploadError, fetchMap, uploadMap } from "./upload";

/** Image types the backend accepts as maps. */
const MAP_TYPES = ["image/png", "image/jpeg", "image/webp"];

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/**
 * An uploaded map to make (or reuse) a scene for, with its aligned grid, or
 * `null` to keep the grid it has, and the name a new scene gets.
 */
export type NewScene = { mapId: Uint8Array; grid: Grid | null; current: boolean; name: string };

const nameOf = (image: Blob) => (image instanceof File ? sceneName(image.name) : "");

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
};

/**
 * The room's map, filling the page. Images dropped anywhere are uploaded; a
 * map the room already has switches everyone to its scene, and new ones open
 * the alignment dialog, becoming scenes once it is confirmed. A scene dragged
 * from the Asset Rail onto the map is shown to everyone.
 */
export function MapView({
  mapId,
  grid = null,
  ripples,
  onRipple,
  onExpireRipples,
  onCreateScenes,
  onShowScene,
}: Props) {
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  // Read by the window's drop listener, which is registered once: whether a
  // drop is still being uploaded or aligned.
  const busy = useRef(false);
  const createScenes = useRef(onCreateScenes);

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
    // dragenter/dragleave fire for every child element; count them so the
    // overlay only hides when the drag leaves the window.
    let depth = 0;
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDragOver = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const onDrop = async (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      if (busy.current) return;
      const files = Array.from(event.dataTransfer?.files ?? []);
      const images = files.filter((f) => MAP_TYPES.includes(f.type) && f.size <= MAX_MAP_BYTES);
      if (images.length === 0) {
        if (files.length > 0) {
          const tooLarge = files.some((f) => MAP_TYPES.includes(f.type));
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

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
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

  const onSceneDragOver = (event: ReactDragEvent) => {
    if (!isSceneDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };

  const onSceneDrop = (event: ReactDragEvent) => {
    if (!isSceneDrag(event.dataTransfer)) return;
    event.preventDefault();
    const id = droppedScene(event.dataTransfer);
    // The room announces the change, to this page too.
    if (id) onShowScene?.(id);
  };

  return (
    <div
      data-testid="map-view"
      className="fixed inset-0 bg-background text-foreground"
      onDragOver={onSceneDragOver}
      onDrop={onSceneDrop}
    >
      {mapId !== undefined && (
        <MapCanvas
          image={mapId && image ? image.blob : null}
          // Until the new map's image arrives the old one stays up; don't
          // draw the new map's grid over it.
          grid={image?.id === mapId ? grid : null}
          ripples={ripples}
          onRipple={onRipple}
          onExpireRipples={onExpireRipples}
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
