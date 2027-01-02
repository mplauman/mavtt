"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { alignedTransform, cameraFor } from "../map/align";
import { type Camera } from "../map/camera";
import { type Matrix } from "../map/grid";
import { gridOverlay } from "../map/grid-overlay";
import { MapCanvas } from "../map/map-canvas";
import { type BorderMaskMode } from "../room/types";
import { MAX_ASSET_NAME_CHARS } from "./assets";
import { DEFAULT_BAKE_MAX_DIM, bakeBorder, deriveFloodFillMask } from "./borders";
import { PREVIEW_PX } from "./token-size";

export const BORDER_PREVIEW_SQUARE_PX = PREVIEW_PX / 2;

export const BORDER_FOOTPRINT_RECT = {
  x: (PREVIEW_PX - BORDER_PREVIEW_SQUARE_PX) / 2,
  y: (PREVIEW_PX - BORDER_PREVIEW_SQUARE_PX) / 2,
  width: BORDER_PREVIEW_SQUARE_PX,
  height: BORDER_PREVIEW_SQUARE_PX,
};

const MASK_TINT_RGBA = "rgba(16, 185, 129, 0.28)";
const MASK_TINT_ALPHA = Math.round(0.28 * 255);

type FloodMaskPreview = {
  canvas: HTMLCanvasElement;
  srcWidth: number;
  srcHeight: number;
};

type Props = {
  image: Blob;
  initialName?: string;
  initialTransform?: Matrix;
  initialMaskMode?: BorderMaskMode;
  editing?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (result: {
    name: string;
    overlay: Blob;
    mask: Blob;
    transform: Matrix;
    sourceTransform: Matrix;
    maskMode: BorderMaskMode;
  }) => void | Promise<void>;
  onCancel: () => void;
};

async function buildFloodMaskPreview(image: Blob): Promise<FloodMaskPreview | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  const probe = document.createElement("canvas");
  if (!probe.getContext("2d")) return null;

  const bitmap = await createImageBitmap(image);
  try {
    const srcWidth = Math.max(1, bitmap.width);
    const srcHeight = Math.max(1, bitmap.height);
    const scale = Math.min(1, DEFAULT_BAKE_MAX_DIM / Math.max(srcWidth, srcHeight));
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const work = document.createElement("canvas");
    work.width = width;
    work.height = height;
    const workCtx = work.getContext("2d");
    if (!workCtx) return null;

    workCtx.drawImage(bitmap, 0, 0, width, height);
    const pixels = workCtx.getImageData(0, 0, width, height);
    const mask = deriveFloodFillMask(pixels);

    const tinted = new ImageData(width, height);
    for (let i = 0; i < mask.data.length; i += 4) {
      if (mask.data[i + 3] > 0) {
        tinted.data[i] = 16;
        tinted.data[i + 1] = 185;
        tinted.data[i + 2] = 129;
        tinted.data[i + 3] = MASK_TINT_ALPHA;
      }
    }

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = width;
    maskCanvas.height = height;
    const maskCtx = maskCanvas.getContext("2d");
    if (!maskCtx) return null;
    maskCtx.putImageData(tinted, 0, 0);

    return { canvas: maskCanvas, srcWidth, srcHeight };
  } finally {
    bitmap.close();
  }
}

export function BorderDialog({
  image,
  initialName = "",
  initialTransform,
  initialMaskMode = "flood",
  editing = false,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: Props) {
  const [name, setName] = useState(initialName);
  const [maskMode, setMaskMode] = useState<BorderMaskMode>(initialMaskMode);
  const [loaded, setLoaded] = useState(false);
  const [baking, setBaking] = useState(false);
  const [bakeError, setBakeError] = useState<string | null>(null);

  const camera = useRef<Camera | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const floodMaskRef = useRef<FloodMaskPreview | null>(null);

  const startCamera = useMemo(
    () => (initialTransform ? cameraFor(initialTransform, BORDER_PREVIEW_SQUARE_PX, BORDER_FOOTPRINT_RECT) : null),
    [initialTransform],
  );

  const drawMaskPreview = useCallback(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, PREVIEW_PX, PREVIEW_PX);

    if (maskMode === "circle") {
      ctx.fillStyle = MASK_TINT_RGBA;
      ctx.beginPath();
      ctx.arc(
        BORDER_FOOTPRINT_RECT.x + BORDER_FOOTPRINT_RECT.width / 2,
        BORDER_FOOTPRINT_RECT.y + BORDER_FOOTPRINT_RECT.height / 2,
        BORDER_FOOTPRINT_RECT.width / 2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      return;
    }

    const cam = camera.current;
    const floodMask = floodMaskRef.current;
    if (floodMask && cam) {
      ctx.setTransform(cam.scale, 0, 0, cam.scale, cam.x, cam.y);
      ctx.drawImage(floodMask.canvas, 0, 0, floodMask.srcWidth, floodMask.srcHeight);
    }
  }, [maskMode]);

  useEffect(() => {
    let cancelled = false;
    floodMaskRef.current = null;
    drawMaskPreview();
    buildFloodMaskPreview(image)
      .then((preview) => {
        if (!cancelled) {
          floodMaskRef.current = preview;
          drawMaskPreview();
        }
      })
      .catch(() => {
        if (!cancelled) {
          floodMaskRef.current = null;
          drawMaskPreview();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [image, drawMaskPreview]);

  useEffect(() => {
    drawMaskPreview();
  }, [drawMaskPreview]);

  const onCameraChange = useCallback(
    (next: Camera) => {
      camera.current = next;
      setLoaded(true);
      drawMaskPreview();
    },
    [drawMaskPreview],
  );

  const handleConfirm = async () => {
    if (!camera.current || baking || busy) return;
    const sourceTransform = alignedTransform(camera.current, BORDER_PREVIEW_SQUARE_PX, BORDER_FOOTPRINT_RECT);
    setBaking(true);
    setBakeError(null);
    try {
      const { overlay, mask, transform } = await bakeBorder(image, sourceTransform, maskMode);
      await onConfirm({
        name: name.trim() || "Untitled border",
        overlay,
        mask,
        transform,
        sourceTransform,
        maskMode,
      });
    } catch (err) {
      setBakeError(err instanceof Error ? err.message : "Could not bake border image.");
    } finally {
      setBaking(false);
    }
  };

  const displayError = error ?? bakeError;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="w-auto max-w-none sm:max-w-none">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pr-8">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit border" : "Align border"}</DialogTitle>
            <DialogDescription>
              Pan and zoom until the border sits on its square, then choose how to mask the portrait.
            </DialogDescription>
          </DialogHeader>
          <Select value={maskMode} onValueChange={(value) => setMaskMode(value as BorderMaskMode)}>
            <SelectTrigger size="sm" aria-label="Mask mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="flood">Auto mask</SelectItem>
              <SelectItem value="circle">Circle mask</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="relative mx-auto overflow-hidden rounded-md" style={{ width: PREVIEW_PX, height: PREVIEW_PX }}>
          <MapCanvas
            image={image}
            fitInside={BORDER_FOOTPRINT_RECT}
            startCamera={startCamera}
            zoomControls
            onCameraChange={onCameraChange}
          />
          <canvas
            ref={previewCanvasRef}
            data-testid="mask-preview"
            width={PREVIEW_PX}
            height={PREVIEW_PX}
            className="pointer-events-none absolute inset-0"
          />
          <div
            aria-hidden
            data-testid="border-footprint"
            className="pointer-events-none absolute outline-2 -outline-offset-1 outline-primary outline-solid"
            style={{
              left: BORDER_FOOTPRINT_RECT.x,
              top: BORDER_FOOTPRINT_RECT.y,
              width: BORDER_FOOTPRINT_RECT.width,
              height: BORDER_FOOTPRINT_RECT.height,
              boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.3)",
            }}
          />
          <div
            aria-hidden
            data-testid="border-sizing-grid"
            className="pointer-events-none absolute inset-0"
            style={gridOverlay(BORDER_FOOTPRINT_RECT, BORDER_PREVIEW_SQUARE_PX)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="border-name">Name</Label>
          <Input
            id="border-name"
            aria-label="Border name"
            value={name}
            maxLength={MAX_ASSET_NAME_CHARS}
            placeholder="Untitled border"
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        {displayError && (
          <p role="alert" className="rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive">
            {displayError}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={!loaded || baking || busy} onClick={handleConfirm}>
            {editing ? "Save" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
