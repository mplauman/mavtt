"use client";

import { useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { type Camera } from "../map/camera";
import { SQUARE_PX, cameraFor } from "../map/align";
import { IDENTITY, type Matrix } from "../map/grid";
import { gridOverlay } from "../map/grid-overlay";
import { MapCanvas } from "../map/map-canvas";
import {
  PREVIEW_PX,
  SIZES,
  type Sizing,
  advanceSizing,
  fittedTransform,
  footprintRect,
  isLastToken,
  isSized,
  keptTokens,
  setSize,
  startResizing,
  startSizing,
} from "./token-size";

type Props = {
  images: Blob[];
  fit?: { squares: number; transform: Matrix };
  onConfirm: (sized: Sizing<Blob>[]) => void;
  onCancel: () => void;
};

export function TokenDialog({ images, fit, onConfirm, onCancel }: Props) {
  const [drop, setDrop] = useState(() =>
    fit && images[0] ? startResizing(images[0], fit.squares, fit.transform) : startSizing(images),
  );
  const [startCamera] = useState(() =>
    fit ? cameraFor(fit.transform, SQUARE_PX, footprintRect(fit.squares)) : null,
  );
  const camera = useRef<Camera | null>(null);
  const [loaded, setLoaded] = useState(false);
  const item = drop.items[drop.index];
  const several = drop.items.length > 1;
  const rect = footprintRect(item?.squares ?? 1);

  const onCamera = useCallback((next: Camera) => {
    camera.current = next;
    setLoaded(true);
  }, []);

  const step = (skip: boolean) => {
    if (!item || (!skip && !camera.current)) return;
    const transform = camera.current ? fittedTransform(camera.current, item.squares) : IDENTITY;
    camera.current = null;
    setLoaded(false);
    const next = advanceSizing(drop, transform, skip);
    if (isSized(next)) {
      onConfirm(keptTokens(next));
    } else {
      setDrop(next);
    }
  };

  if (!item) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="w-auto max-w-none sm:max-w-none">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pr-8">
          <DialogHeader>
            <DialogTitle>Size token{several && ` ${drop.index + 1} of ${drop.items.length}`}</DialogTitle>
            <DialogDescription>Pick its size, then pan and zoom until it sits in its squares.</DialogDescription>
          </DialogHeader>
          <Select
            value={String(item.squares)}
            onValueChange={(value) => setDrop((d) => setSize(d, Number(value)))}
          >
            <SelectTrigger size="sm" aria-label="Token size">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SIZES.map((size) => (
                <SelectItem key={size.label} value={String(size.squares)}>
                  {size.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="relative mx-auto overflow-hidden rounded-md" style={{ width: PREVIEW_PX, height: PREVIEW_PX }}>
          <MapCanvas
            key={drop.index}
            image={item.image}
            fitInside={rect}
            startCamera={startCamera}
            onCameraChange={onCamera}
          />
          <div
            aria-hidden
            data-testid="footprint"
            className="pointer-events-none absolute outline-2 -outline-offset-1 outline-primary outline-solid"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.3)",
            }}
          />
          <div aria-hidden data-testid="sizing-grid" className="pointer-events-none absolute inset-0" style={gridOverlay(rect)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          {several && (
            <Button variant="outline" onClick={() => step(true)}>
              Skip
            </Button>
          )}
          <Button disabled={!loaded} onClick={() => step(false)}>
            {isLastToken(drop) ? "Confirm" : "Next"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
