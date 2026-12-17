"use client";

import { useEffect, useState } from "react";

import { type Point } from "./camera";
import { type Grid } from "./grid";
import { MapCanvas } from "./map-canvas";
import { Notice } from "./notice";
import { type Ripple } from "./ripple";
import { type UploadResult, fetchMap, uploadMap } from "./upload";

const uploadMessages: Record<Exclude<UploadResult, "ok">, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

type Props = {
  /** The room's map id, `null` if it has none, `undefined` until known. */
  mapId: string | null | undefined;
  /** The grid of map `mapId`. */
  grid?: Grid | null;
  ripples?: Ripple[];
  onRipple?: (point: Point) => void;
  onExpireRipples?: (now: number) => void;
};

/**
 * The room's map, filling the page. Dropping an image anywhere replaces it
 * for everyone.
 */
export function MapView({ mapId, grid = null, ripples, onRipple, onExpireRipples }: Props) {
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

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
      const file = event.dataTransfer?.files[0];
      if (!file) return;

      setUploading(true);
      setUploadError(null);
      const result = await uploadMap(file);
      setUploading(false);
      // On success the room announces the new map to everyone, this page too.
      if (result !== "ok") {
        setUploadError(uploadMessages[result]);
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

  return (
    <div className="fixed inset-0 bg-background text-foreground">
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
      {dragging && <Notice>Drop to replace the map</Notice>}
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
    </div>
  );
}
