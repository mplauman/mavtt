"use client";

import { useEffect, useState } from "react";

import { MapCanvas } from "./map-canvas";
import { type RoomStatus, connectRoom, roomUrl } from "./room";
import { type UploadResult, fetchMap, uploadMap } from "./upload";

const uploadMessages: Record<Exclude<UploadResult, "ok">, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

const RELOADED_KEY = "mavtt:reloaded-for-protocol";

/**
 * Reloads to pick up a frontend that speaks `serverVersion`, unless this tab
 * already tried that once (a reload that changes nothing would loop forever).
 */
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
  /** Reloads the page; replaceable for tests. */
  reload?: () => void;
};

/**
 * The room's map, filling the page and following changes live. Dropping an
 * image anywhere replaces it for everyone.
 */
export function MapView({ reload = reloadPage }: Props) {
  // `undefined` until the first snapshot arrives.
  const [mapId, setMapId] = useState<string | null>();
  const [image, setImage] = useState<{ id: string; blob: Blob } | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [status, setStatus] = useState<RoomStatus>("connecting");
  const [outdated, setOutdated] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(
    () =>
      connectRoom(roomUrl(), {
        onMap: setMapId,
        onStatus: setStatus,
        onIncompatible: (serverVersion) => {
          if (!reloadForProtocol(serverVersion, reload)) {
            setOutdated(true);
          }
        },
      }),
    [reload],
  );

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
    <div style={{ position: "fixed", inset: 0, background: "#1e1e1e", color: "#ddd" }}>
      {mapId && image && <MapCanvas image={image.blob} />}
      {mapId === null && <Notice>Drop an image anywhere to use it as the map.</Notice>}
      {mapId && failedId === mapId && <Notice alert>Could not load the map.</Notice>}
      {status === "reconnecting" && <Notice corner>Reconnecting…</Notice>}
      {outdated && <Notice alert>This page is out of date. Refresh to update it.</Notice>}
      {dragging && <Notice>Drop to replace the map</Notice>}
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
    </div>
  );
}

type NoticeProps = {
  children: React.ReactNode;
  alert?: boolean;
  /** Out of the way in the top corner, rather than centred. */
  corner?: boolean;
};

function Notice({ children, alert = false, corner = false }: NoticeProps) {
  const position: React.CSSProperties = corner
    ? { right: 12, top: 12 }
    : { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  return (
    <p
      role={alert ? "alert" : "status"}
      style={{
        position: "absolute",
        ...position,
        margin: 0,
        padding: "0.75em 1.25em",
        borderRadius: 8,
        background: "rgba(0, 0, 0, 0.7)",
        fontFamily: "system-ui, sans-serif",
        pointerEvents: "none",
      }}
    >
      {children}
    </p>
  );
}
