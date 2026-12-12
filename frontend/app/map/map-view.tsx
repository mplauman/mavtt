"use client";

import { useEffect, useState } from "react";

import { MapCanvas } from "./map-canvas";
import { type UploadResult, fetchMap, uploadMap } from "./upload";

type MapState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "ready"; image: Blob }
  | { status: "error" };

const uploadMessages: Record<Exclude<UploadResult, "ok">, string> = {
  "too-large": "That image is larger than 50 MiB.",
  unsupported: "Only PNG, JPEG and WebP images can be used as maps.",
  error: "Could not upload the map.",
};

const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

/** The room's map, filling the page. Dropping an image anywhere replaces it. */
export function MapView() {
  const [version, setVersion] = useState(0);
  const [map, setMap] = useState<MapState>({ status: "loading" });
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchMap(controller.signal)
      .then((image) => setMap(image ? { status: "ready", image } : { status: "empty" }))
      .catch(() => {
        if (!controller.signal.aborted) {
          setMap({ status: "error" });
        }
      });
    return () => controller.abort();
  }, [version]);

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
      if (result === "ok") {
        setVersion((v) => v + 1);
      } else {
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
      {map.status === "ready" && <MapCanvas image={map.image} />}
      {map.status === "empty" && <Notice>Drop an image anywhere to use it as the map.</Notice>}
      {map.status === "error" && <Notice alert>Could not load the map.</Notice>}
      {dragging && <Notice>Drop to replace the map</Notice>}
      {uploading && <Notice>Uploading…</Notice>}
      {uploadError && <Notice alert>{uploadError}</Notice>}
    </div>
  );
}

function Notice({ children, alert = false }: { children: React.ReactNode; alert?: boolean }) {
  return (
    <p
      role={alert ? "alert" : "status"}
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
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
