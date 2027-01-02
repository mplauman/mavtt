"use client";

import { cn } from "cn";
import { type Key, type ReactNode, useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { type Camera, type Point, type Size } from "./camera";
import { gridOverlay } from "./grid-overlay";
import { MapCanvas } from "./map-canvas";

export type AlignmentGridOverlay = {
  corner?: Point;
  squarePx?: number;
  testId?: string;
};

export type AlignmentFootprintOverlay = {
  rect: Point & Size;
  testId?: string;
};

type Props = {
  title: ReactNode;
  description: ReactNode;
  image: Blob;
  canvasKey?: Key;
  startCamera?: Camera | null;
  fitInside?: Point & Size;
  previewSize?: number;
  previewClassName?: string;
  contentClassName?: string;
  headerControls?: ReactNode;
  previewOverlay?: ReactNode;
  footprint?: AlignmentFootprintOverlay;
  grid?: AlignmentGridOverlay;
  children?: ReactNode;
  error?: string | null;
  footerStart?: ReactNode;
  confirmLabel: string;
  canConfirm?: boolean;
  busy?: boolean;
  onCameraChange?: (camera: Camera) => void;
  onSkip?: () => void;
  onConfirm: (camera: Camera) => void;
  onCancel: () => void;
};

/** Shared dialog shell and preview canvas for aligning maps, tokens, and borders. */
export function AlignmentDialog({
  title,
  description,
  image,
  canvasKey = "single",
  startCamera = null,
  fitInside,
  previewSize,
  previewClassName,
  contentClassName = "w-auto max-w-none sm:max-w-none",
  headerControls,
  previewOverlay,
  footprint,
  grid,
  children,
  error = null,
  footerStart,
  confirmLabel,
  canConfirm = true,
  busy = false,
  onCameraChange,
  onSkip,
  onConfirm,
  onCancel,
}: Props) {
  const camera = useRef<Camera | null>(null);
  const [loadedKey, setLoadedKey] = useState<Key | null>(null);
  const loaded = loadedKey === canvasKey;

  const handleCameraChange = useCallback(
    (next: Camera) => {
      camera.current = next;
      setLoadedKey(canvasKey);
      onCameraChange?.(next);
    },
    [canvasKey, onCameraChange],
  );

  const handleConfirm = () => {
    if (!loaded || !camera.current || busy || !canConfirm) return;
    onConfirm(camera.current);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className={contentClassName}>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pr-8">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {headerControls}
        </div>
        <div
          className={cn("relative overflow-hidden rounded-md", previewSize !== undefined && "mx-auto", previewClassName)}
          style={previewSize !== undefined ? { width: previewSize, height: previewSize } : undefined}
        >
          <MapCanvas
            key={canvasKey}
            image={image}
            fitInside={fitInside}
            startCamera={startCamera}
            zoomControls
            onCameraChange={handleCameraChange}
          />
          {previewOverlay}
          {footprint && (
            <div
              aria-hidden
              data-testid={footprint.testId}
              className="pointer-events-none absolute outline-2 -outline-offset-1 outline-primary outline-solid"
              style={{
                left: footprint.rect.x,
                top: footprint.rect.y,
                width: footprint.rect.width,
                height: footprint.rect.height,
                boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.3)",
              }}
            />
          )}
          {grid && (
            <div
              aria-hidden
              data-testid={grid.testId}
              className="pointer-events-none absolute inset-0"
              style={gridOverlay(grid.corner, grid.squarePx)}
            />
          )}
        </div>
        {children}
        {error && (
          <p role="alert" className="rounded-md bg-destructive/15 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter className={footerStart !== undefined ? "sm:justify-between" : undefined}>
          {footerStart}
          <div className="flex gap-2">
            <Button variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            {onSkip && (
              <Button variant="outline" disabled={busy} onClick={onSkip}>
                Skip
              </Button>
            )}
            <Button disabled={!loaded || busy || !canConfirm} onClick={handleConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
