import { useEffect, useRef, useState } from "react";

import { assetName } from "../rail/assets";
import { recordDebugEvent } from "../debug";
import { hasFiles } from "../drop/file-drag";
import { type Alignment } from "./align";
import { type Grid } from "./grid";
import { IMAGE_TYPES, MAX_MAP_BYTES, type UploadError, fetchMap, uploadMap } from "./upload";

export type NewScene = { mapId: Uint8Array; grid: Grid | null; current: boolean; name: string };

const uploadMessages: Record<UploadError, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

const nameOf = (image: Blob) => (image instanceof File ? assetName(image.name) : "");

type Dropped = { images: Blob[]; ids: Map<Blob, Uint8Array> };

/** Fetches and caches the active map image blob, resetting load failures on map changes or aborts. */
export function useMapImage(mapId: string | null | undefined) {
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  useEffect(() => {
    if (!mapId) return;
    const controller = new AbortController();
    fetchMap(mapId, controller.signal)
      .then((blob) => {
        setImage({ id: mapId, blob });
        setFailedId(null);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          recordDebugEvent("map:fetch-failed", { mapId, message: String(error) });
          setFailedId(mapId);
        }
      });
    return () => {
      controller.abort();
      setFailedId(null);
    };
  }, [mapId]);

  return {
    image,
    failedId,
    shown: !!mapId && image?.id === mapId,
  };
}

/** Handles window-level map image drops, uploads, and alignment dialog confirmation. */
export function useMapDropUpload({
  locked,
  onCreateScenes,
}: {
  locked: boolean;
  onCreateScenes?: (scenes: NewScene[]) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const busy = useRef(false);
  const createScenes = useRef(onCreateScenes);

  useEffect(() => {
    createScenes.current = onCreateScenes;
  }, [onCreateScenes]);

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

  return { uploading, uploadError, dropped, finishAligning, confirm };
}
