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
import { IDENTITY } from "../map/grid";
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
  startSizing,
} from "./token-size";

type Props = {
  /** The dropped images, in the order they are sized. */
  images: Blob[];
  /** Called with the images that weren't skipped, once the last is done. */
  onConfirm: (sized: Sizing<Blob>[]) => void;
  /** Called when the dialog is closed or cancelled; nothing is shared. */
  onCancel: () => void;
};

/**
 * A modal dialog that steps through images dropped on the Asset Rail: pick
 * each token's footprint, then pan and zoom its image until it sits in those
 * squares. Loosely like the alignment dialog for maps.
 */
export function TokenDialog({ images, onConfirm, onCancel }: Props) {
  const [drop, setDrop] = useState(() => startSizing(images));
  const camera = useRef<Camera | null>(null);
  // Whether the preview has loaded the image: until then there is no camera
  // to read the transform from.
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
    // A skipped image's transform is never used.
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
        {/* Room on the right for the close button. */}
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
          <MapCanvas key={drop.index} image={item.image} fitInside={rect} onCameraChange={onCamera} />
          {/* The footprint, outlined, with everything around it dimmed a little. */}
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
          {/* The whole grid, lined up with the footprint, to judge art that spills past it. */}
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
